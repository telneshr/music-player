using System.IO;
using System.Text;
using System.Text.Json;
using Microsoft.ML.OnnxRuntime;
using Microsoft.ML.OnnxRuntime.Tensors;

namespace YTMusicDesktop;

/// <summary>
/// Word timing by AI, on this PC only. Given a song's sound and its lyrics' lines (each with LRCLIB's
/// start time), says when each word starts:
///   1. Mel-Band RoFormer takes the vocals out of the song (8 s pieces every 4 s, on the graphics card);
///   2. the MMS forced aligner says, every 20 ms, how likely each letter is;
///   3. each line's letters are placed in order (CTC Viterbi), inside that line's own window: from
///      half a second before its LRCLIB time to half a second after the next line's.
/// The sound is only ever in memory here: nothing is saved, sent or downloaded. Lyrics are never logged.
/// The models are in %LOCALAPPDATA%\YTMusicDesktop\ai. Without the vocal separator it still works,
/// less well (the words are found in the whole song's sound).
/// </summary>
public static class AiTiming
{
    public static string ModelsDir => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "YTMusicDesktop", "ai");
    const string AlignerFile = "mms_300m_fa_fp16.onnx", VocabFile = "mms-vocab.json", SeparatorFile = "mel-roformer.half.onnx";

    /// <summary>One line of the lyrics: when LRCLIB says it starts (null: not known) and its words.</summary>
    public sealed record LineIn(double? T, string[] Words);

    /// <summary>Per line, per word: when it starts (seconds), or null (not placed). A line is null when
    /// none of it was placed (no time, too little sound captured for it, or no letters the model knows).</summary>
    public sealed record Result(double?[]?[] Starts, bool Separated, string Device, Dictionary<string, double> Seconds);

    /// <summary>Whether the aligner is here (needed), and whether the vocal separator is (better results).</summary>
    public static (bool aligner, bool separator) ModelsPresent() =>
        (File.Exists(Path.Combine(ModelsDir, AlignerFile)) && File.Exists(Path.Combine(ModelsDir, VocabFile)),
         File.Exists(Path.Combine(ModelsDir, SeparatorFile)));

    /// <summary>
    /// Times the words. <paramref name="left"/> and <paramref name="right"/> are the song's sound from its
    /// start at <paramref name="rate"/> samples a second. <paramref name="covered"/>: the stretches (seconds)
    /// that were really captured; a line whose window isn't inside one is left out. Null: all of it.
    /// </summary>
    public static Result Time(float[] left, float[] right, int rate, IReadOnlyList<LineIn> lines,
        IReadOnlyList<(double from, double to)>? covered = null, bool separate = true, double length = 0, Action<string>? progress = null, CancellationToken ct = default)
    {
        var seconds = new Dictionary<string, double>();
        var clock = System.Diagnostics.Stopwatch.StartNew();
        void Lap(string name) { seconds[name] = Math.Round(clock.Elapsed.TotalSeconds, 2); clock.Restart(); }

        if (rate != SepRate) { left = Resample(left, rate, SepRate); right = Resample(right, rate, SepRate); }
        Lap("resample");
        string device = "directml";
        float[] voice;
        bool separated = separate && ModelsPresent().separator;
        if (separated)
        {
            progress?.Invoke("separating");
            voice = SeparateVocals(left, right, ref device, ct);
            Lap("separate vocals");
        }
        else
        {
            voice = new float[left.Length];
            for (int i = 0; i < voice.Length; i++) voice[i] = 0.5f * (left[i] + right[i]);
        }
        var voice16 = Resample(voice, SepRate, AlignRate);
        Lap("resample vocals");
        progress?.Invoke("listening");
        var vocab = LoadVocab();
        var em = Emissions(voice16, ref device, ct);
        Lap("letter model");
        var starts = PlaceLines(em, lines, vocab, covered, length);
        Lap("place words");
        return new Result(starts, separated, device, seconds);
    }

    // ---------- 1. the vocals ----------
    const int SepRate = 44100, NFft = 2048, Hop = 441, Piece = 352800, Bins = NFft / 2 + 1, Frames = Piece / Hop + 1;

    static SessionOptions Options(ref string device)
    {
        var so = new SessionOptions { EnableMemoryPattern = false, ExecutionMode = ExecutionMode.ORT_SEQUENTIAL, LogSeverityLevel = OrtLoggingLevel.ORT_LOGGING_LEVEL_ERROR };
        if (device == "directml")
        {
            try { so.AppendExecutionProvider_DML(0); }
            catch { device = "cpu"; } // no DirectX 12 graphics card: the processor (much slower)
        }
        return so;
    }

    static InferenceSession Open(string file, ref string device)
    {
        var path = Path.Combine(ModelsDir, file);
        try { return new InferenceSession(path, Options(ref device)); }
        catch when (device == "directml")
        {
            device = "cpu";
            return new InferenceSession(path, Options(ref device));
        }
    }

    static float[] SeparateVocals(float[] left, float[] right, ref string device, CancellationToken ct)
    {
        int n = left.Length;
        // Faint noise (-80 dB, never heard): a frequency band that's fully silent would otherwise be divided
        // by zero in the model's half-precision maths.
        var rng = new Random(1);
        var l = new float[n]; var r = new float[n];
        for (int i = 0; i < n; i++) { l[i] = left[i] + 1e-4f * Gauss(rng); r[i] = right[i] + 1e-4f * Gauss(rng); }
        // As Music-Source-Separation-Training's demix(): pieces every half piece, faded in and out over a
        // tenth of one, the song reflected out at both ends.
        int step = Piece / 2, fade = Piece / 10, border = Piece - step;
        bool padded = n > 2 * border;
        if (padded) { l = ReflectPad(l, border); r = ReflectPad(r, border); }
        int len = l.Length;
        var accL = new float[len]; var accR = new float[len]; var count = new float[len];
        using var session = Open(SeparatorFile, ref device);
        var spec = new float[4 * Bins * Frames];
        var pl = new float[Piece]; var pr = new float[Piece];
        for (int start = 0; start < len; start += step)
        {
            ct.ThrowIfCancellationRequested();
            int have = Math.Min(Piece, len - start);
            Array.Copy(l, start, pl, 0, have); Array.Copy(r, start, pr, 0, have);
            if (have < Piece)
            {
                bool reflect = have > Piece / 2 + 1;
                for (int i = have; i < Piece; i++)
                {
                    int m = reflect ? Mirror(i, have) : -1;
                    pl[i] = m >= 0 ? pl[m] : 0; pr[i] = m >= 0 ? pr[m] : 0;
                }
            }
            Stft(pl, spec, 0); Stft(pr, spec, 2);
            var input = new DenseTensor<float>(spec, new[] { 1, 4, Bins, Frames });
            using var outputs = session.Run(new[] { NamedOnnxValue.CreateFromTensor("mix_spec", input) });
            var stems = outputs.First().AsEnumerable<float>().ToArray();
            var yl = Istft(stems, 0); var yr = Istft(stems, 2);
            for (int i = 0; i < have; i++)
            {
                float w = 1;
                if (start > 0 && i < fade) w = i / (float)(fade - 1);
                if (start + step < len && i >= Piece - fade) w = (Piece - 1 - i) / (float)(fade - 1);
                accL[start + i] += yl[i] * w; accR[start + i] += yr[i] * w; count[start + i] += w;
            }
        }
        var voice = new float[n];
        int off = padded ? border : 0;
        for (int i = 0; i < n; i++)
        {
            float c = Math.Max(count[i + off], 1e-8f);
            voice[i] = 0.5f * (accL[i + off] + accR[i + off]) / c;
        }
        return voice;
    }

    static float Gauss(Random rng)
    {
        double u = 1 - rng.NextDouble(), v = rng.NextDouble();
        return (float)(Math.Sqrt(-2 * Math.Log(u)) * Math.Cos(2 * Math.PI * v));
    }

    // Index into a reflection of x[0..len) (numpy's "reflect": the edge sample isn't repeated).
    static int Mirror(int i, int len)
    {
        if (len < 2) return 0;
        int period = 2 * (len - 1);
        i %= period; if (i < 0) i += period;
        return i < len ? i : period - i;
    }

    static float[] ReflectPad(float[] x, int pad)
    {
        var y = new float[x.Length + 2 * pad];
        for (int i = 0; i < y.Length; i++) y[i] = x[Mirror(i - pad, x.Length)];
        return y;
    }

    static readonly float[] Hann = Enumerable.Range(0, NFft).Select(i => (float)(0.5 - 0.5 * Math.Cos(2 * Math.PI * i / NFft))).ToArray();
    static readonly Fft Fft2048 = new(NFft);

    // One channel's STFT into channels ch (real) and ch+1 (imaginary) of spec[4, Bins, Frames]:
    // window 2048 (Hann), hop 441, centred with reflection, unnormalised (torch.stft's defaults).
    static void Stft(float[] x, float[] spec, int ch)
    {
        int half = NFft / 2;
        Parallel.For(0, Frames, () => (new double[NFft], new double[NFft]), (t, _, buf) =>
        {
            var (re, im) = buf;
            int s0 = t * Hop - half;
            for (int k = 0; k < NFft; k++) { re[k] = x[Mirror(s0 + k, x.Length)] * Hann[k]; im[k] = 0; }
            Fft2048.Run(re, im, false);
            for (int f = 0; f < Bins; f++)
            {
                spec[(ch * Bins + f) * Frames + t] = (float)re[f];
                spec[((ch + 1) * Bins + f) * Frames + t] = (float)im[f];
            }
            return buf;
        }, _ => { });
    }

    // The inverse: overlap-add of the windowed frames, divided by the windows' overlap, centre cut off.
    static float[] Istft(float[] spec, int ch)
    {
        int half = NFft / 2, total = NFft + Hop * (Frames - 1);
        var frames = new float[Frames][];
        Parallel.For(0, Frames, () => (new double[NFft], new double[NFft]), (t, _, buf) =>
        {
            var (re, im) = buf;
            for (int f = 0; f < Bins; f++)
            {
                re[f] = spec[(ch * Bins + f) * Frames + t];
                im[f] = spec[((ch + 1) * Bins + f) * Frames + t];
            }
            im[0] = 0; im[Bins - 1] = 0;
            for (int f = Bins; f < NFft; f++) { re[f] = re[NFft - f]; im[f] = -im[NFft - f]; }
            Fft2048.Run(re, im, true);
            var fr = new float[NFft];
            for (int k = 0; k < NFft; k++) fr[k] = (float)(re[k] / NFft) * Hann[k];
            frames[t] = fr;
            return buf;
        }, _ => { });
        var y = new float[total]; var w = new float[total];
        for (int t = 0; t < Frames; t++)
        {
            int s = t * Hop; var fr = frames[t];
            for (int k = 0; k < NFft; k++) { y[s + k] += fr[k]; w[s + k] += Hann[k] * Hann[k]; }
        }
        var outp = new float[Piece];
        for (int i = 0; i < Piece; i++) outp[i] = y[i + half] / Math.Max(w[i + half], 1e-8f);
        return outp;
    }

    // ---------- 2. how likely each letter is, every 20 ms ----------
    const int AlignRate = 16000, Fps = 50, Blank = 0;

    static Dictionary<char, int> LoadVocab()
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(ModelsDir, VocabFile)));
        var map = new Dictionary<char, int>();
        foreach (var p in doc.RootElement.GetProperty("vocab").EnumerateObject())
            if (p.Name.Length == 1 && p.Value.GetInt32() >= 4) map[p.Name[0]] = p.Value.GetInt32();
        return map;
    }

    static float[,] Emissions(float[] x, ref string device, CancellationToken ct)
    {
        int win = 30 * AlignRate, hop = 25 * AlignRate, n = x.Length;
        int total = (int)Math.Ceiling(n / (double)AlignRate * Fps);
        float[,]? em = null;
        using var session = Open(AlignerFile, ref device);
        var parts = new List<(int s0, float[,] lg)>();
        for (int s0 = 0; s0 < n; s0 += hop)
        {
            ct.ThrowIfCancellationRequested();
            int len = Math.Min(win, n - s0);
            if (len < 1600) break;
            double mean = 0, sq = 0;
            for (int i = 0; i < len; i++) mean += x[s0 + i];
            mean /= len;
            for (int i = 0; i < len; i++) { double d = x[s0 + i] - mean; sq += d * d; }
            float sd = (float)Math.Sqrt(sq / len) + 1e-7f;
            var inp = new float[len];
            for (int i = 0; i < len; i++) inp[i] = (float)((x[s0 + i] - mean) / sd);
            using var outputs = session.Run(new[] { NamedOnnxValue.CreateFromTensor("input_values", new DenseTensor<float>(inp, new[] { 1, len })) });
            var t = outputs.First().AsTensor<float>();
            int T = t.Dimensions[1], V = t.Dimensions[2];
            var lg = new float[T, V];
            for (int f = 0; f < T; f++)
            {
                float mx = float.NegativeInfinity;
                for (int v = 0; v < V; v++) mx = Math.Max(mx, t[0, f, v]);
                double sum = 0;
                for (int v = 0; v < V; v++) sum += Math.Exp(t[0, f, v] - mx);
                float lse = mx + (float)Math.Log(sum);
                for (int v = 0; v < V; v++) lg[f, v] = t[0, f, v] - lse;
            }
            parts.Add((s0, lg));
            if (s0 + win >= n) break;
        }
        int vocabSize = parts.Count > 0 ? parts[0].lg.GetLength(1) : 31;
        em = new float[total, vocabSize];
        for (int f = 0; f < total; f++) for (int v = 0; v < vocabSize; v++) em[f, v] = -1e4f;
        // Pieces overlap by 5 s: each keeps its middle, the first its start and the last its end.
        for (int k = 0; k < parts.Count; k++)
        {
            var (s0, lg) = parts[k];
            int f0 = (int)Math.Round(s0 / (double)AlignRate * Fps), T = lg.GetLength(0);
            int lo = k == 0 ? 0 : (int)(2.5 * Fps), hi = k == parts.Count - 1 ? T : T - (int)(2.5 * Fps);
            for (int f = lo; f < hi && f0 + f < total; f++)
                for (int v = 0; v < vocabSize; v++) em[f0 + f, v] = lg[f, v];
        }
        return em;
    }

    // ---------- 3. the words, a line at a time ----------
    static int[] Letters(string word, Dictionary<char, int> vocab)
    {
        var s = word.ToLowerInvariant().Replace('’', '\'').Normalize(NormalizationForm.FormD);
        var ids = new List<int>();
        foreach (var c in s) if (vocab.TryGetValue(c, out var id)) ids.Add(id);
        return ids.ToArray();
    }

    /// <summary>Where a line's words are looked for: from half a second before its LRCLIB time to half a
    /// second after the next line's (at most 15 s), and not past the song's end (<paramref name="length"/>,
    /// when known). Null: the line has no time.</summary>
    public static (double from, double to)? Window(IReadOnlyList<LineIn> lines, int k, double length = 0)
    {
        if (lines[k].T is not double t0) return null;
        double? next = null;
        for (int j = k + 1; j < lines.Count; j++) if (lines[j].T is double tj && tj > t0) { next = tj; break; }
        double from = Math.Max(0, t0 - 0.5);
        double to = Math.Min(next is double nx ? nx + 0.5 : from + 12, from + 15);
        if (length > 0) to = Math.Min(to, length);
        return to > from ? (from, to) : null;
    }

    /// <summary>Every timed line's window, in order: the stretches of the song that must be heard.</summary>
    public static List<(double from, double to)> Windows(IReadOnlyList<LineIn> lines, double length = 0) =>
        Enumerable.Range(0, lines.Count).Select(k => Window(lines, k, length)).OfType<(double, double)>().ToList();

    static double?[]?[] PlaceLines(float[,] em, IReadOnlyList<LineIn> lines, Dictionary<char, int> vocab, IReadOnlyList<(double from, double to)>? covered, double length)
    {
        int frames = em.GetLength(0);
        var result = new double?[]?[lines.Count];
        for (int k = 0; k < lines.Count; k++)
        {
            var line = lines[k];
            if (Window(lines, k, length) is not var (from, to)) continue;
            if (covered != null && !covered.Any(c => c.from <= from + 0.05 && c.to >= Math.Min(to, frames / (double)Fps) - 0.05)) continue;
            int f0 = (int)(from * Fps), f1 = Math.Min(frames, (int)(to * Fps));
            var tok = new List<int>(); var owner = new List<int>();
            for (int w = 0; w < line.Words.Length; w++)
                foreach (var id in Letters(line.Words[w], vocab)) { tok.Add(id); owner.Add(w); }
            if (tok.Count == 0 || f1 - f0 < tok.Count) continue;
            var path = Viterbi(em, f0, f1, tok);
            var starts = new double?[line.Words.Length];
            for (int f = 0; f < path.Length; f++)
            {
                int s = path[f];
                if (s % 2 == 1) { int w = owner[s / 2]; starts[w] ??= Math.Round((f0 + f) / (double)Fps, 2); }
            }
            result[k] = starts;
        }
        return result;
    }

    // CTC forced alignment: the letters in order with blanks between, the likeliest path through frames f0..f1.
    static int[] Viterbi(float[,] em, int f0, int f1, List<int> tok)
    {
        int T = f1 - f0, S = 2 * tok.Count + 1;
        var lab = new int[S];
        for (int s = 0; s < S; s++) lab[s] = s % 2 == 1 ? tok[s / 2] : Blank;
        var skip = new bool[S];
        for (int s = 3; s < S; s += 2) skip[s] = tok[s / 2] != tok[s / 2 - 1];
        const double Neg = -1e30;
        var dp = new double[S]; var nd = new double[S];
        Array.Fill(dp, Neg);
        dp[0] = em[f0, Blank]; if (S > 1) dp[1] = em[f0, lab[1]];
        var back = new byte[T, S];
        for (int t = 1; t < T; t++)
        {
            for (int s = 0; s < S; s++)
            {
                double best = dp[s]; byte b = 0;
                if (s >= 1 && dp[s - 1] > best) { best = dp[s - 1]; b = 1; }
                if (s >= 2 && skip[s] && dp[s - 2] > best) { best = dp[s - 2]; b = 2; }
                back[t, s] = b;
                nd[s] = best + em[f0 + t, lab[s]];
            }
            (dp, nd) = (nd, dp);
        }
        int cur = S > 1 && dp[S - 2] > dp[S - 1] ? S - 2 : S - 1;
        var path = new int[T];
        for (int t = T - 1; t >= 0; t--) { path[t] = cur; cur -= back[t, cur]; }
        return path;
    }

    // ---------- sample-rate changes (windowed sinc) ----------
    public static float[] Resample(float[] x, int from, int to)
    {
        if (from == to) return x;
        long n = (long)x.Length * to / from;
        var y = new float[n];
        double ratio = (double)from / to, cut = Math.Min(1.0, (double)to / from);
        const int Zeros = 16; // zero crossings each side
        double halfW = Zeros / cut;
        Parallel.For(0, (int)n, i =>
        {
            double c = i * ratio, sum = 0, wsum = 0;
            int j0 = (int)Math.Ceiling(c - halfW), j1 = (int)Math.Floor(c + halfW);
            for (int j = j0; j <= j1; j++)
            {
                if (j < 0 || j >= x.Length) continue;
                double d = c - j, a = Math.PI * d * cut;
                double sinc = Math.Abs(a) < 1e-9 ? 1 : Math.Sin(a) / a;
                double z = d / halfW; // Blackman window over [-1, 1]
                double win = 0.42 + 0.5 * Math.Cos(Math.PI * z) + 0.08 * Math.Cos(2 * Math.PI * z);
                double k = sinc * win;
                sum += x[j] * k; wsum += k;
            }
            y[i] = wsum > 0 ? (float)(sum / wsum) : 0;
        });
        return y;
    }

    // ---------- the check from the command line (no window) ----------
    // telnes.exe --ai-check <song.wav> <lines.json> <out.json> [--no-separate]
    // lines.json: {"lines":[{"t":12.3,"words":["..."]}]}. Writes the starts and the time each step took.
    public static int RunCheck(string[] args)
    {
        try
        {
            var (l, r, rate) = ReadWav(args[0]);
            using var doc = JsonDocument.Parse(File.ReadAllText(args[1]));
            var lines = doc.RootElement.GetProperty("lines").EnumerateArray().Select(e => new LineIn(
                e.TryGetProperty("t", out var t) && t.ValueKind == JsonValueKind.Number ? t.GetDouble() : null,
                e.GetProperty("words").EnumerateArray().Select(w => w.GetString() ?? "").ToArray())).ToList();
            var res = Time(l, r, rate, lines, null, !args.Contains("--no-separate"));
            File.WriteAllText(args[2], JsonSerializer.Serialize(new { res.Device, res.Separated, res.Seconds, res.Starts }));
            return 0;
        }
        catch (Exception e)
        {
            try { File.WriteAllText(args.Length > 2 ? args[2] : "ai-check-error.txt", JsonSerializer.Serialize(new { error = e.GetType().Name + ": " + e.Message })); } catch { }
            return 1;
        }
    }

    static (float[] l, float[] r, int rate) ReadWav(string path)
    {
        using var br = new BinaryReader(File.OpenRead(path));
        if (new string(br.ReadChars(4)) != "RIFF") throw new InvalidDataException("not a WAV file");
        br.ReadInt32();
        if (new string(br.ReadChars(4)) != "WAVE") throw new InvalidDataException("not a WAV file");
        int fmt = 0, ch = 0, rate = 0, bits = 0;
        while (br.BaseStream.Position < br.BaseStream.Length)
        {
            var id = new string(br.ReadChars(4)); int size = br.ReadInt32();
            if (id == "fmt ")
            {
                fmt = br.ReadInt16(); ch = br.ReadInt16(); rate = br.ReadInt32(); br.ReadInt32(); br.ReadInt16(); bits = br.ReadInt16();
                br.ReadBytes(size - 16);
            }
            else if (id == "data")
            {
                int frames = size / (bits / 8) / ch;
                var l = new float[frames]; var r = new float[frames];
                for (int i = 0; i < frames; i++)
                    for (int c = 0; c < ch; c++)
                    {
                        float v = fmt == 3 ? br.ReadSingle() : br.ReadInt16() / 32768f;
                        if (c == 0) l[i] = v; else if (c == 1) r[i] = v;
                    }
                if (ch == 1) Array.Copy(l, r, frames);
                return (l, r, rate);
            }
            else br.ReadBytes(size + (size & 1));
        }
        throw new InvalidDataException("no sound in the WAV file");
    }
}

/// <summary>A radix-2 FFT of one size, in place on separate real and imaginary arrays.</summary>
sealed class Fft
{
    readonly int n; readonly int[] rev; readonly double[] cos, sin;
    public Fft(int n)
    {
        this.n = n; rev = new int[n]; cos = new double[n / 2]; sin = new double[n / 2];
        int bits = (int)Math.Log2(n);
        for (int i = 0; i < n; i++) { int r = 0; for (int b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; }
        for (int i = 0; i < n / 2; i++) { cos[i] = Math.Cos(2 * Math.PI * i / n); sin[i] = Math.Sin(2 * Math.PI * i / n); }
    }
    public void Run(double[] re, double[] im, bool inverse)
    {
        for (int i = 0; i < n; i++) { int j = rev[i]; if (j > i) { (re[i], re[j]) = (re[j], re[i]); (im[i], im[j]) = (im[j], im[i]); } }
        for (int size = 2; size <= n; size <<= 1)
        {
            int half = size / 2, step = n / size;
            for (int start = 0; start < n; start += size)
                for (int k = 0; k < half; k++)
                {
                    double wr = cos[k * step], wi = inverse ? sin[k * step] : -sin[k * step];
                    int a = start + k, b = a + half;
                    double tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
                    re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
                }
        }
    }
}
