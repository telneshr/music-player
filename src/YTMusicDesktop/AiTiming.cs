using System.IO;
using System.Text;
using System.Text.Json;
using Microsoft.ML.OnnxRuntime;
using Microsoft.ML.OnnxRuntime.Tensors;

namespace YTMusicDesktop;

/// <summary>
/// Word timing by AI, on this PC only. Given a song's sound and its lyrics' lines (each with LRCLIB's
/// start time, or none), says when each word starts and when each line's last word ends:
///   1. Mel-Band RoFormer takes the vocals out of the song (8 s pieces every 4 s, on the graphics card);
///   2. the MMS forced aligner says, every 20 ms, how likely each letter is;
///   3. lyrics with no line times are first placed whole through the song, for rough line times;
///   4. each line's letters are placed in order (CTC Viterbi), inside that line's own window: from
///      half a second before its time to half a second after the next line's;
///   5. a line's last word ends where the voice stops (its level, in the vocals).
/// The sound is only ever in memory here: nothing is saved, sent or downloaded. Lyrics are never logged.
/// The models are in %LOCALAPPDATA%\YTMusicDesktop\ai. Without the vocal separator it still works,
/// less well (the words are found in the whole song's sound).
/// </summary>
public static class AiTiming
{
    public static string ModelsDir => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "YTMusicDesktop", "ai");
    const string AlignerFile = "mms_300m_fa_fp16.onnx", VocabFile = "mms-vocab.json", SeparatorFile = "mel-roformer.half.onnx";

    /// <summary>The model that hears the letters: MMS (300 million parts, a-z only: accents are dropped) or
    /// Meta's Omnilingual (1 billion parts, slower; it knows č, ß and the other Latin letters as they are, and
    /// most other scripts' characters: see AiLetters).</summary>
    public const string Mms = "mms", Omni = "omni";
    public static string ModelOf(string? name) => name == Omni ? Omni : Mms;
    static (string onnx, string vocab) Files(string model) => model == Omni ? ("omni_1b_fp16.onnx", "omni-vocab.json") : (AlignerFile, VocabFile);

    /// <summary>One line of the lyrics: when LRCLIB says it starts (null: not known), its words, and when
    /// the singing stops after it, if LRCLIB marks that (an empty timed line before an instrumental part).</summary>
    /// <remarks>Fix: what the person marked wrong with the line as the AI timed it before ("early": it starts
    /// too early, "late": too late, "long": a word stays lit too long, "fast": words go too fast, "again":
    /// nothing in particular, just heard again; dropped, the line wasn't marked at all and the whole song
    /// was heard again, fresh: Say My Name, 2026-12-02), and Was:
    /// where that timing started it (seconds). Word: the fix is about that word of the line only (by
    /// Words), "early" / "late" then being where it starts, and Was where it started. At: where the AI's
    /// timing shown starts the line (asked again with lines marked): what the song's other lines say
    /// of LRCLIB's times when only the lines marked are heard. WordFixes: several words of the line, each
    /// with what's wrong with it and where it started (a note about more than one word); Fix then holds
    /// all of them (the line is marked) and LineFix what's about the line itself. Start: when a note says
    /// the line (or the one Word) starts, in the song. LookFrom: looked for from there, not from its time
    /// (set here, see Reached). Shown, ShownEnd: per word (by Words), where it started and went out as
    /// shown, for a line marked as a whole (null where not known), so the mark changes it from that.</remarks>
    public sealed record LineIn(double? T, string[] Words, double? Stop = null, string[]? Fix = null, double? Was = null, int? Word = null, double? At = null,
        WordFix[]? WordFixes = null, string[]? LineFix = null, double? Start = null, double? WasEnd = null, double? LookFrom = null,
        double?[]? Shown = null, double?[]? ShownEnd = null, bool Guess = false)
    {
        /// <summary>Marked as a whole as that ("long", "fast"), with no word of it named.</summary>
        public bool WholeWrong(string what) => Word == null && WordFixes == null && Wrong(what);
        /// <summary>What's wrong with the line itself (not one of its words given in WordFixes).</summary>
        public bool Wrong(string what) => (WordFixes is { Length: > 0 } ? LineFix : Fix) is { } f && Array.IndexOf(f, what) >= 0;
        /// <summary>That, about the line or any word of it.</summary>
        public bool AnyWrong(string what) => Fix != null && Array.IndexOf(Fix, what) >= 0;
        /// <summary>That, about this word (by WordFixes, or the one Word).</summary>
        public bool WordWrong(int w, string what) =>
            WordFixes is { Length: > 0 } ? WordFixes.Any(x => x.Word == w && Array.IndexOf(x.Fix, what) >= 0) : Word == w && Wrong(what);
    }
    /// <summary>One word of a line marked: its place among the line's Words, what's wrong, where it started,
    /// and when a note says it starts (in the song), if it does. WasEnd: where it went out as shown (its
    /// end, or the next word's start), so a mark changes it from that each time (see Longer, Shorter).</summary>
    public sealed record WordFix(int Word, string[] Fix, double Was, double? Start = null, double? WasEnd = null);

    /// <summary>A line as the interface (or a kept run) gives it: {t, words, stop?, fix?, was?}.</summary>
    public static LineIn ReadLine(JsonElement e)
    {
        static double? Num(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDouble() : null;
        static string[]? Fixes(JsonElement e, string name) => e.TryGetProperty(name, out var f) && f.ValueKind == JsonValueKind.Array
            ? f.EnumerateArray().Select(x => x.ValueKind == JsonValueKind.String ? x.GetString() ?? "" : "").Where(x => x is "early" or "late" or "long" or "fast" or "again").Distinct().ToArray()
            : null;
        string[]? fix = Fixes(e, "fix");
        var words = e.GetProperty("words").EnumerateArray().Select(w => w.GetString() ?? "").ToArray();
        int? word = Num(e, "word") is double wd && wd >= 0 && wd < words.Length && wd == Math.Floor(wd) ? (int)wd : null;
        WordFix[]? wordFixes = null;
        if (fix is { Length: > 0 } && e.TryGetProperty("wordFixes", out var wf) && wf.ValueKind == JsonValueKind.Array)
            wordFixes = wf.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.Object)
                .Select(x => (w: Num(x, "word"), f: Fixes(x, "fix"), was: Num(x, "was"), start: Num(x, "start"), end: Num(x, "wasEnd")))
                .Where(x => x.w is double i && i >= 0 && i < words.Length && i == Math.Floor(i) && x.f is { Length: > 0 } && x.was != null)
                .Select(x => new WordFix((int)x.w!.Value, x.f!, x.was!.Value, x.start is >= 0 ? x.start : null, x.end > x.was ? x.end : null)).Take(64).ToArray();
        if (wordFixes is { Length: 0 }) wordFixes = null;
        double?[]? Times(string name) => fix is { Length: > 0 } && e.TryGetProperty(name, out var a) && a.ValueKind == JsonValueKind.Array && a.GetArrayLength() == words.Length
            ? a.EnumerateArray().Select(x => x.ValueKind == JsonValueKind.Number && x.GetDouble() is var d && d >= 0 && double.IsFinite(d) ? d : (double?)null).ToArray()
            : null;
        var shown = Times("shown");
        var shownEnd = shown != null ? Times("shownEnd") : null;
        return new LineIn(Num(e, "t"), words, Num(e, "stop"), fix is { Length: > 0 } ? fix : null, Num(e, "was"),
            fix is { Length: > 0 } && wordFixes == null ? word : null, Num(e, "at"), wordFixes, wordFixes != null ? Fixes(e, "lineFix") ?? [] : null,
            fix is { Length: > 0 } && Num(e, "start") is >= 0 and var st ? st : null,
            fix is { Length: > 0 } && wordFixes == null && Num(e, "wasEnd") is double we && we > (Num(e, "was") ?? double.MaxValue) ? we : null,
            null, shown, shownEnd,
            e.TryGetProperty("guess", out var g) && g.ValueKind == JsonValueKind.True);
    }

    /// <summary>Per line, per word: when it starts (seconds), or null (not placed). A line is null when
    /// none of it was placed (no time, too little sound captured for it, or no letters the model knows).
    /// Ends: per line, per word, when it ends (where the voice stops), or null (it lasts until the next).
    /// Lines: per line, the numbers behind it (for the AI's picture of the song, see AiPicture).</summary>
    public sealed record Result(double?[]?[] Starts, double?[]?[] Ends, bool Separated, string Device, Dictionary<string, double> Seconds, LineReport[] Lines, double Shift)
    {
        /// <summary>Per word, when each of its characters was heard (as the word is written with its accents
        /// joined on, NFC; null: not a letter the model knows, or not heard surely). Null for a word moved after
        /// it was heard: its letters are no longer where the word is. For timing by syllable.</summary>
        public double?[]?[]?[] Letters { get; init; } = [];
    }

    /// <summary>How a line was placed: its time as given (LRCLIB's), where the whole-song pass found it,
    /// the time it was looked for at, and how sure the model was (mean log-likelihood a frame).</summary>
    public sealed record LineReport(double? Given, double? Found, double? Used, double? Score);

    /// <summary>A song's voice, ready to have words placed in it: kept (in memory, for that song only) so
    /// the words can be timed again without hearing the song again.</summary>
    public sealed class Voice
    {
        public required float[] Samples; // the vocals (or the whole sound), 16 kHz mono
        public required float[,] Letters; // per 20 ms, how likely each letter is (log)
        public required float[] Level; // per 20 ms, how loud the voice is
        public required bool Separated;
        public required string Device;
        /// <summary>The model that heard it (its letters are that model's).</summary>
        public string Model = Mms;
        /// <summary>The characters listened for beside the Latin letters, for a song in another script (see
        /// AiLetters): each has a column after the Latin ones, in this order, and then one for any other character.</summary>
        public string Extra = "";
        /// <summary>Whether these characters were listened for (else the song has to be heard again).</summary>
        public bool Knows(string extra) => extra.All(c => Extra.Contains(c));
    }

    /// <summary>The characters of the lines the model has to listen for beside the Latin letters, sorted: none
    /// for MMS, or lyrics in Latin letters.</summary>
    public static string ExtraFor(string model, IEnumerable<LineIn>? lines) =>
        model != Omni || lines == null ? "" : new string(lines.SelectMany(l => l.Words).SelectMany(w => Plain(w)).Where(AiLetters.Hears).Distinct().Order().ToArray());

    /// <summary>Whether the aligner is here (needed), and whether the vocal separator is (better results).</summary>
    public static (bool aligner, bool separator) ModelsPresent(string model = Mms)
    {
        var (onnx, vocab) = Files(model);
        // (Omnilingual's weights are in a file of their own beside it: over 2 GB.)
        return (File.Exists(Path.Combine(ModelsDir, onnx)) && File.Exists(Path.Combine(ModelsDir, vocab))
                && (model != Omni || File.Exists(Path.Combine(ModelsDir, onnx + ".data"))),
                File.Exists(Path.Combine(ModelsDir, SeparatorFile)));
    }

    /// <summary>
    /// Times the words. <paramref name="left"/> and <paramref name="right"/> are the song's sound from its
    /// start at <paramref name="rate"/> samples a second. <paramref name="covered"/>: the stretches (seconds)
    /// that were really captured; a line whose window isn't inside one is left out. Null: all of it.
    /// </summary>
    public static Result Time(float[] left, float[] right, int rate, IReadOnlyList<LineIn> lines,
        IReadOnlyList<(double from, double to)>? covered = null, bool separate = true, double length = 0, Action<string>? progress = null, CancellationToken ct = default)
    {
        var seconds = new Dictionary<string, double>();
        var voice = Listen(left, right, rate, separate, seconds, progress, ct);
        return Place(voice, lines, covered, length, seconds);
    }

    /// <summary>Places the lines' words in a song's voice (see <see cref="Time"/>). Lines that none has a
    /// time (lyrics not timed by line) are first found roughly in the whole of what was heard.</summary>
    public static Result Place(Voice voice, IReadOnlyList<LineIn> lines, IReadOnlyList<(double from, double to)>? covered, double length, Dictionary<string, double>? seconds = null)
    {
        seconds ??= [];
        var clock = System.Diagnostics.Stopwatch.StartNew();
        var vocab = LoadVocab(voice.Model);
        for (int i = 0; i < voice.Extra.Length; i++) vocab[voice.Extra[i]] = voice.Letters.GetLength(1) - 1 - voice.Extra.Length + i;
        FillSeams(voice.Letters);
        var given = lines.Select(l => l.T).ToArray();
        double?[]? rough = null;
        double shift = 0;
        if (lines.Count > 0 && lines.All(l => l.T == null))
        {
            rough = RoughTimes(voice.Letters, lines, vocab, covered);
            if (rough != null) lines = lines.Select((l, k) => l with { T = rough[k] }).ToList();
            seconds["find lines"] = Math.Round(clock.Elapsed.TotalSeconds, 2); clock.Restart();
        }
        else if (lines.Count(l => l.T != null) >= 6)
        {
            // LRCLIB's line times can all be off by the same few seconds (timed to another release, or
            // carelessly), more than a line's window allows. The whole-song pass says by how much: when
            // most lines agree on it, every time is moved by it.
            rough = RoughTimes(voice.Letters, lines, vocab, covered);
            // (Only the lines marked heard: where the AI's timing shown starts the song's lines says it.)
            var d = rough == null ? [] : lines.Select((l, k) => l.T is double t && rough[k] is double r ? r - t : double.NaN).Where(x => !double.IsNaN(x)).Order().ToList();
            if (d.Count < 6) d = lines.Where(l => l.T != null && l.At != null).Select(l => l.At!.Value - l.T!.Value).Order().ToList();
            if (d.Count >= 6)
            {
                double mid = d[d.Count / 2];
                int agree = d.Count(x => Math.Abs(x - mid) <= 0.6);
                if (Math.Abs(mid) >= 0.4 && agree >= d.Count * 0.6) { shift = Math.Round(mid, 2); lines = lines.Select(l => l.T is double t ? l with { T = t + shift, Stop = l.Stop + shift } : l).ToList(); }
            }
            if (rough != null)
            {
                // And line by line: where the whole-song pass found a line near its time (within 1.5 s),
                // it's looked for from there (LRCLIB's times can be a second off here and there); farther
                // off, the pass went astray (an echo of the line elsewhere), and LRCLIB's time is kept.
                var r = rough;
                lines = lines.Select((l, k) => !l.Guess && l.T is double t && r[k] is double f && Math.Abs(f - t) <= 1.5 ? l with { T = f } : l).ToList();
            }
            seconds["find lines"] = Math.Round(clock.Elapsed.TotalSeconds, 2); clock.Restart();
        }
        // (A guess isn't a time it's expected at: free anywhere in its gap.)
        var expect = given.Select((g, k) => g is double x && !lines[k].Guess ? x + shift : (double?)null).ToArray();
        // Lines marked starting too late, or to be timed again, are looked for farther back (see Reached).
        var moved = lines.ToList();
        // (Found there: it's looked for and expected from there. Else it keeps its time, which the line
        // before is looked for up to, and is looked for from farther back, free to start there: only
        // where it was shown says by when, see PlaceLines. Its time moved, the line before it, Don't
        // Worry's 101, was squeezed into a second.)
        for (int k = 0; k < moved.Count; k++)
            if (Reached(moved, k, rough, covered, length) is double t2 && moved[k].T is double t0 && Math.Abs(t2 - t0) > 0.05)
            {
                bool found = rough?[k] is double r && Math.Abs(r - t2) < 0.01;
                moved[k] = found ? moved[k] with { T = t2 } : moved[k] with { LookFrom = t2 };
                expect[k] = found ? t2 : null;
            }
        lines = moved;
        var (starts, ends, score, letters, again) = PlaceRuns(voice.Letters, lines, vocab, covered, length, voice.Separated ? voice.Level : null, expect);
        PlacedAgain = again;
        seconds["place words"] = Math.Round(clock.Elapsed.TotalSeconds, 2);
        var report = lines.Select((l, k) => new LineReport(given[k], rough?[k], l.T, score[k])).ToArray();
        return new Result(starts, ends, voice.Separated, voice.Device, seconds, report, shift) { Letters = letters };
    }

    /// <summary>Hears a song: the vocals taken out (when the separator is here and <paramref name="separate"/>),
    /// then how likely each letter is every 20 ms. The slow part (about half a minute a song). extra: characters
    /// to listen for beside the Latin letters (see ExtraFor).</summary>
    public static Voice Listen(float[] left, float[] right, int rate, bool separate, Dictionary<string, double> seconds, Action<string>? progress = null, CancellationToken ct = default, string model = Mms, string extra = "")
    {
        var clock = System.Diagnostics.Stopwatch.StartNew();
        // Each step's time, and for the AI's models how much processor time they took (the graphics card
        // doing the work, it's little; a lot means the processor did it).
        var me = System.Diagnostics.Process.GetCurrentProcess();
        var cpu = me.TotalProcessorTime;
        void Lap(string name)
        {
            seconds[name] = Math.Round(clock.Elapsed.TotalSeconds, 2); clock.Restart();
            me.Refresh();
            if (name is "separate vocals" or "letter model") seconds[name + " (processor)"] = Math.Round((me.TotalProcessorTime - cpu).TotalSeconds, 1);
            cpu = me.TotalProcessorTime;
        }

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
        var em = Emissions(voice16, model, extra, ref device, ct);
        Lap("letter model");
        int frames = em.GetLength(0);
        var level = new float[frames];
        for (int f = 0; f < frames; f++)
        {
            int a = f * (AlignRate / Fps), b = Math.Min(voice16.Length, a + AlignRate / Fps);
            double sum = 0;
            for (int i = a; i < b; i++) sum += voice16[i] * voice16[i];
            level[f] = b > a ? (float)Math.Sqrt(sum / (b - a)) : 0;
        }
        return new Voice { Samples = voice16, Letters = em, Level = level, Separated = separated, Device = device, Model = model, Extra = extra };
    }

    // ---------- 1. the vocals ----------
    const int SepRate = 44100, NFft = 2048, Hop = 441, Piece = 352800, Bins = NFft / 2 + 1, Frames = Piece / Hop + 1;

    static SessionOptions Options(ref string device)
    {
        // A few of the processor's threads at most, which don't spin while waiting: whatever of the models
        // runs on the processor (all of it without a DirectX 12 graphics card) mustn't take the whole PC
        // (it took 16 threads for minutes once, the music and everything else slowing down).
        var so = new SessionOptions
        {
            EnableMemoryPattern = false, ExecutionMode = ExecutionMode.ORT_SEQUENTIAL, LogSeverityLevel = OrtLoggingLevel.ORT_LOGGING_LEVEL_ERROR,
            IntraOpNumThreads = Math.Clamp(Environment.ProcessorCount / 4, 2, 6), InterOpNumThreads = 1,
        };
        so.AddSessionConfigEntry("session.intra_op.allow_spinning", "0");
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

    // Which blocks of a sound have any sound in them: when a line or two are timed again only those are heard, and the
    // rest of the song is plain silence (one line of Kaja took as long as the whole song, 2027-01-01).
    const int Block = 1024;
    static bool[] Sounds(float[] x)
    {
        var s = new bool[x.Length / Block + 1];
        for (int i = 0; i < x.Length; i++) if (x[i] != 0) { s[i / Block] = true; i = (i / Block + 1) * Block - 1; }
        return s;
    }
    static bool AnySound(bool[] s, int from, int to) // (to: not included)
    {
        for (int b = Math.Max(0, from) / Block; b < s.Length && b * Block < to; b++) if (s[b]) return true;
        return false;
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
        bool[] inL = Sounds(padded ? ReflectPad(left, border) : left), inR = Sounds(padded ? ReflectPad(right, border) : right);
        int len = l.Length;
        var accL = new float[len]; var accR = new float[len]; var count = new float[len];
        using var session = Open(SeparatorFile, ref device);
        var spec = new float[4 * Bins * Frames];
        var pl = new float[Piece]; var pr = new float[Piece];
        for (int start = 0; start < len; start += step)
        {
            ct.ThrowIfCancellationRequested();
            int have = Math.Min(Piece, len - start);
            bool silent = !AnySound(inL, start, start + have) && !AnySound(inR, start, start + have); // (no voice in it)
            Array.Copy(l, start, pl, 0, have); Array.Copy(r, start, pr, 0, have);
            if (have < Piece && !silent)
            {
                bool reflect = have > Piece / 2 + 1;
                for (int i = have; i < Piece; i++)
                {
                    int m = reflect ? Mirror(i, have) : -1;
                    pl[i] = m >= 0 ? pl[m] : 0; pr[i] = m >= 0 ? pr[m] : 0;
                }
            }
            float[]? yl = null, yr = null;
            if (!silent)
            {
                Stft(pl, spec, 0); Stft(pr, spec, 2);
                var input = new DenseTensor<float>(spec, new[] { 1, 4, Bins, Frames });
                using var outputs = session.Run(new[] { NamedOnnxValue.CreateFromTensor("mix_spec", input) });
                var stems = outputs.First().AsEnumerable<float>().ToArray();
                yl = Istft(stems, 0); yr = Istft(stems, 2);
            }
            for (int i = 0; i < have; i++)
            {
                float w = 1;
                if (start > 0 && i < fade) w = i / (float)(fade - 1);
                if (start + step < len && i >= Piece - fade) w = (Piece - 1 - i) / (float)(fade - 1);
                if (yl != null) { accL[start + i] += yl[i] * w; accR[start + i] += yr![i] * w; }
                count[start + i] += w;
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

    static Dictionary<char, int> LoadVocab(string model = Mms)
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(ModelsDir, Files(model).vocab)));
        var map = new Dictionary<char, int>();
        foreach (var p in doc.RootElement.GetProperty("vocab").EnumerateObject())
            if (p.Name.Length == 1 && p.Value.GetInt32() >= 4) map[p.Name[0]] = p.Value.GetInt32();
        return map;
    }

    // Omnilingual knows 10,288 characters of every script; only the Latin letters are kept (each a column,
    // as in the vocab file's "columns": the model's characters added up into it), so what's heard of a song
    // stays small. Null: every one the model has (MMS's 31).
    static int[][]? LoadColumns(string model)
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(ModelsDir, Files(model).vocab)));
        return doc.RootElement.TryGetProperty("columns", out var c)
            ? c.EnumerateArray().Select(x => x.EnumerateArray().Select(i => i.GetInt32()).ToArray()).ToArray()
            : null;
    }

    /// <summary>The number of each Latin letter in Omnilingual's answer (none without its vocab file).</summary>
    internal static Dictionary<char, int> LatinIds()
    {
        try { return LoadColumns(Omni) is { } cols ? LoadVocab(Omni).Where(p => p.Value < cols.Length && cols[p.Value].Length == 1).ToDictionary(p => p.Key, p => cols[p.Value][0]) : []; }
        catch (Exception e) when (e is IOException or JsonException or KeyNotFoundException or UnauthorizedAccessException) { return []; }
    }

    const float SilentLetter = -12; // how likely (log) each letter is where there's no sound at all; "no letter" is certain
    static float[,] Emissions(float[] x, string model, string extra, ref string device, CancellationToken ct)
    {
        int win = 30 * AlignRate, hop = 25 * AlignRate, n = x.Length;
        int total = (int)Math.Ceiling(n / (double)AlignRate * Fps);
        float[,]? em = null;
        var columns = LoadColumns(model);
        // (A song in another script: a column for each of its characters, and one for whatever other character
        // is likeliest, so singing the lyrics leave out isn't taken for silence.)
        HashSet<int>? named = null;
        if (extra.Length > 0 && columns != null)
        {
            columns = [.. columns, .. extra.Select(AiLetters.IdsOf), []];
            named = columns.SelectMany(c => c).ToHashSet();
        }
        using var session = Open(Files(model).onnx, ref device);
        var parts = new List<(int s0, float[,]? lg)>(); // (null: silence, nothing sung in it)
        var sounds = Sounds(x);
        for (int s0 = 0; s0 < n; s0 += hop)
        {
            ct.ThrowIfCancellationRequested();
            int len = Math.Min(win, n - s0);
            if (len < 1600) break;
            if (!AnySound(sounds, s0, s0 + len))
            {
                parts.Add((s0, null));
                if (s0 + win >= n) break;
                continue;
            }
            double mean = 0, sq = 0;
            for (int i = 0; i < len; i++) mean += x[s0 + i];
            mean /= len;
            for (int i = 0; i < len; i++) { double d = x[s0 + i] - mean; sq += d * d; }
            float sd = (float)Math.Sqrt(sq / len) + 1e-7f;
            var inp = new float[len];
            for (int i = 0; i < len; i++) inp[i] = (float)((x[s0 + i] - mean) / sd);
            using var outputs = session.Run(new[] { NamedOnnxValue.CreateFromTensor("input_values", new DenseTensor<float>(inp, new[] { 1, len })) });
            var t = outputs.First().AsTensor<float>();
            int T = t.Dimensions[1], V = t.Dimensions[2], W = columns?.Length ?? V;
            var all = t.ToDenseTensor().Buffer.Span;
            var lg = new float[T, W];
            for (int f = 0; f < T; f++)
            {
                var row = all.Slice(f * V, V);
                float mx = float.NegativeInfinity;
                for (int v = 0; v < V; v++) mx = Math.Max(mx, row[v]);
                double sum = 0;
                for (int v = 0; v < V; v++) sum += Math.Exp(row[v] - mx);
                float lse = mx + (float)Math.Log(sum);
                // (Half-precision maths that overflowed gives no numbers at all: better no timing than one
                // guessed from nothing. Omnilingual's first layer is kept in full precision for that.)
                if (!float.IsFinite(lse)) throw new InvalidDataException("the letter model gave no numbers");
                if (columns == null) { for (int v = 0; v < V; v++) lg[f, v] = row[v] - lse; continue; }
                for (int k = 0; k < W; k++)
                {
                    var ids = columns[k];
                    if (ids.Length == 0) { lg[f, k] = -1e4f; continue; }
                    double m = float.NegativeInfinity;
                    foreach (var id in ids) m = Math.Max(m, row[id]);
                    double s = 0;
                    foreach (var id in ids) s += Math.Exp(row[id] - m);
                    lg[f, k] = (float)(m + Math.Log(s)) - lse;
                }
                if (named == null) continue;
                float other = float.NegativeInfinity;
                for (int v = 4; v < V; v++) if (row[v] > other && !named.Contains(v)) other = row[v];
                lg[f, W - 1] = other - lse;
            }
            parts.Add((s0, lg));
            if (s0 + win >= n) break;
        }
        int vocabSize = parts.Select(p => p.lg).FirstOrDefault(g => g != null)?.GetLength(1) ?? columns?.Length ?? 31;
        em = new float[total, vocabSize];
        for (int f = 0; f < total; f++) for (int v = 0; v < vocabSize; v++) em[f, v] = -1e4f;
        // Pieces overlap by 5 s: each keeps its middle, the first its start and the last its end.
        for (int k = 0; k < parts.Count; k++)
        {
            var (s0, lg) = parts[k];
            int f0 = (int)Math.Round(s0 / (double)AlignRate * Fps), T = lg?.GetLength(0) ?? Math.Min(win, n - s0) / (AlignRate / Fps);
            int lo = k == 0 ? 0 : (int)(2.5 * Fps), hi = k == parts.Count - 1 ? T : T - (int)(2.5 * Fps);
            for (int f = lo; f < hi && f0 + f < total; f++)
                for (int v = 0; v < vocabSize; v++) em[f0 + f, v] = lg != null ? lg[f, v] : v == 0 ? 0 : SilentLetter;
        }
        return em;
    }

    // The song is heard in 30 s pieces: where two meet, a moment (20 ms) could be left out, with no letter
    // likely at all (-1e4); a line's search then started its first word there (Das Sägewerk Bad
    // Segeberg, 2026-11-30). Such a moment, between two heard ones, is heard as the one before it.
    // (Kept runs and voices heard before have them too: they're filled when the words are placed.)
    static void FillSeams(float[,] em)
    {
        int T = em.GetLength(0), V = em.GetLength(1);
        bool Missing(int t) { for (int v = 0; v < V; v++) if (em[t, v] > -1e3f) return false; return true; }
        for (int t = 1; t < T - 1; t++)
            if (Missing(t) && !Missing(t - 1) && !Missing(t + 1))
                for (int v = 0; v < V; v++) em[t, v] = em[t - 1, v];
    }

    // ---------- 3. the words, a line at a time ----------
    // A word's letters as the model knows them. A letter it doesn't know (MMS knows a-z only) loses its
    // accent (č is c), and the letters of Latin alphabets that don't come apart that way are spelled out
    // (đ is d, ß is ss, æ is ae).
    // of: which character of the word (accents joined on, NFC) each letter is.
    static string Plain(string word) => word.ToLowerInvariant().Replace('’', '\'').Normalize(NormalizationForm.FormC);
    static int[] Letters(string word, Dictionary<char, int> vocab, List<int>? of = null)
    {
        var ids = new List<int>(); var at = new List<int>(); int ci = -1;
        var plainWord = Plain(word);
        foreach (var c in plainWord)
        {
            ci++;
            if (vocab.TryGetValue(c, out var id) && id > 3) { ids.Add(id); at.Add(ci); continue; }
            var plain = c switch { 'đ' or 'ð' => "d", 'ß' => "ss", 'æ' => "ae", 'œ' => "oe", 'ø' => "o", 'ł' => "l", 'þ' => "th", 'ı' => "i", _ => c.ToString() };
            foreach (var d in plain.Normalize(NormalizationForm.FormD)) if (vocab.TryGetValue(d, out var j) && j > 3) { ids.Add(j); at.Add(ci); }
        }
        // A letter written three times or more in a row is one sound held ("Iiiiiiiii", "ooooh"): the model
        // hears it as one letter, and fourteen asked for had to be found in one long note, which put the
        // word and the words around it off (Roll with the Wind, 2026-12-04). Two stay two ("see", "all").
        // (Chinese, Japanese and Korean characters are a syllable each: "哈哈哈" is sung three times.)
        var one = new List<int>(ids.Count);
        for (int i = 0; i < ids.Count; i++)
        {
            int run = 1;
            of?.Add(at[i]);
            while (i + run < ids.Count && ids[i + run] == ids[i]) run++;
            if (run >= 3 && !AiLetters.Syllable(plainWord[at[i]])) { one.Add(ids[i]); i += run - 1; } else one.Add(ids[i]);
        }
        return one.ToArray();
    }

    // When each character of a line's words was heard: the first moment the path is on its letter. One the
    // model hardly heard there (never LetterSure likely while the path is on it) is left out, but for the
    // word's first, which is where the word starts. (A character that is a whole syllable is kept however
    // unsure: it's one of thousands, so the model is seldom sure of it, and it was in the right place all the
    // same. Three Korean songs people timed, 2026-12-31: 63% to 85% of syllables within 0.1 s.)
    const float LetterSure = 0.05f;
    static double?[]?[] LettersAt(float[,] em, int f0, int[] path, List<int> tok, int P, int L, List<int> owner, List<int> chars, string[] words)
    {
        var at = new int[L]; Array.Fill(at, -1);
        var best = new float[L]; Array.Fill(best, float.NegativeInfinity);
        for (int f = 0; f < path.Length; f++)
        {
            int i = path[f] % 2 == 1 ? path[f] / 2 - P : -1;
            if (i < 0 || i >= L) continue;
            if (at[i] < 0) at[i] = f0 + f;
            best[i] = Math.Max(best[i], em[f0 + f, tok[P + i]]);
        }
        var res = new double?[]?[words.Length];
        for (int i = 0; i < L; i++)
        {
            int w = owner[i];
            bool first = res[w] == null;
            var word = words[w].Normalize(NormalizationForm.FormC);
            res[w] ??= new double?[word.Length];
            if (at[i] < 0 || chars[i] >= res[w]!.Length || !first && !AiLetters.Syllable(word[chars[i]]) && MathF.Exp(best[i]) < LetterSure) continue;
            res[w]![chars[i]] ??= Math.Round(at[i] / (double)Fps, 2);
        }
        return res;
    }

    // How many letters a word is written with (a held "Iiiiiiii" is long, though heard as one letter).
    static int Written(string word) => word.Count(char.IsLetter);

    /// <summary>Where a line's words are looked for: from half a second before its LRCLIB time to half a
    /// second after the next line's (at most 15 s), and not past the song's end (<paramref name="length"/>,
    /// when known, less a second and a half: YouTube's length can run a little past the sound). Null: the
    /// line has no time.</summary>
    /// <summary>A line marked starting too late, or to be timed again, is looked for up to MarkedReach
    /// before where it was shown (not into the line before): from where the whole-song pass found it, when
    /// that's there, else from that far back. Null: looked for where its time says.</summary>
    /// <remarks>(Don't Worry, 2026-12-02: its last lines were shown at LRCLIB's times, 2 s late. The
    /// whole-song pass found the first 2.2 s earlier, too far off its time to be used, and a line's window
    /// began half a second before its time: marked late, it moved 0.3 s once, then not at all, and "time
    /// again" changed nothing.)</remarks>
    static double? Reached(IReadOnlyList<LineIn> lines, int k, double?[]? rough, IReadOnlyList<(double from, double to)>? covered, double length = 0)
    {
        var l = lines[k];
        if (l.T is not double t || l.Fix == null || l.Start != null || (l.Word != null && l.WordFixes == null)) return null;
        bool late = l.Wrong("late"), again = l.Wrong("again");
        // Timed again, or with no time of its own: where the whole-song pass found it anywhere between the
        // lines around it that aren't asked about, in order. (Catch Me If You Can, 2026-12-13: lines added
        // to the lyrics took the old last line's timing and guesses past the song's end; the pass found
        // all three where they're sung, 6 to 13 s off, and it was thrown away as more than 3 s off.)
        if ((again || l.Guess) && !l.Wrong("early") && rough?[k] is double rk && InGap(lines, k, rk, rough, length)) return Math.Abs(rk - t) > 0.05 ? rk : null;
        if (!(late || again) || l.Wrong("early")) return null;
        double was = l.Was ?? t;
        double floor = 0;
        // (Not before the line before could be sung, 0.3 s a word: Don't Worry's 102, marked late too, took
        // the sound of the line before, much like it, and that one was squeezed into a third of a second.)
        for (int j = k - 1; j >= 0; j--) if (lines[j].T is double tj) { floor = tj + Math.Max(0.5, 0.3 * lines[j].Words.Length); break; }
        // (Only as far back as it was heard.)
        if (covered != null && covered.Where(c => c.from <= t - 0.45 && c.to >= t).Select(c => (double?)c.from).FirstOrDefault() is double cf) floor = Math.Max(floor, cf + 0.55);
        double lo = Math.Max(floor, Math.Min(t, was) - MarkedReach);
        double? f = rough?[k] is double r && r >= lo && r <= t + MarkedReach ? r : null;
        // Late: before where it was shown. Again: where the pass found it, when that's farther off than
        // a line is moved to otherwise (found at its time, its window isn't opened: Don't Worry's line 98
        // was then put on the line before's sound).
        if (late) return f is double a && a < was - 0.1 ? Math.Min(t, a) : lo < t - 0.05 ? lo : null;
        return f is double b && Math.Abs(b - t) > 0.05 ? b : null;
    }
    const double MarkedReach = 3.0;

    /// <summary>The stretch between the lines around line k that aren't asked about (marked, or a guess):
    /// from the end of the one before to the start of the one after (the song's end).</summary>
    public static (double from, double to) Gap(IReadOnlyList<LineIn> lines, int k, double length)
    {
        static bool Asked(LineIn x) => x.Fix != null || x.Guess;
        double from = 0, to = length > 0 ? length : double.MaxValue;
        for (int j = k - 1; j >= 0; j--) if (!Asked(lines[j]) && lines[j].T is double tj) { from = tj + Math.Max(0.5, 0.3 * lines[j].Words.Length); break; }
        for (int j = k + 1; j < lines.Count; j++) if (!Asked(lines[j]) && lines[j].T is double tj) { to = tj; break; }
        return (from, to);
    }

    /// <summary>Is r, where the whole-song pass found line k, inside its Gap and after where it found the
    /// asked-about lines before it in that gap (so lines alike keep their order)?</summary>
    static bool InGap(IReadOnlyList<LineIn> lines, int k, double r, double?[]? rough, double length)
    {
        var (from, to) = Gap(lines, k, length);
        if (r < from || r >= to) return false;
        for (int j = k - 1; j >= 0 && (lines[j].Fix != null || lines[j].Guess); j--)
            if (rough?[j] is double rj) return rj >= from && r > rj + 0.3 * lines[j].Words.Length;
        return true;
    }

    /// <summary>Lines with no time of their own next to each other (Guess, a line with words, the same
    /// start): placed as one line, so they keep their order in their gap. Placed one by one, two alike
    /// ("Catch me if you can" twice) could each take the same sound, or swap. Then split back.</summary>
    static (double?[]?[] starts, double?[]?[] ends, double?[] score, double?[]?[]?[] letters, int again) PlaceRuns(float[,] em, IReadOnlyList<LineIn> lines, Dictionary<char, int> vocab,
        IReadOnlyList<(double from, double to)>? covered, double length, float[]? level, double?[] expect)
    {
        var runs = new List<(int a, int b)>();
        for (int k = 0; k < lines.Count; k++)
        {
            if (!lines[k].Guess || lines[k].T == null || lines[k].Words.Length == 0) continue;
            int b = k;
            while (b + 1 < lines.Count && lines[b + 1].Guess && lines[b + 1].T == lines[k].T && lines[b + 1].Words.Length > 0 && lines[b + 1].Start == null) b++;
            if (b > k && lines[k].Start == null) runs.Add((k, b));
            k = b;
        }
        if (runs.Count == 0)
        {
            var (s0, e0, sc0) = PlaceLines(em, lines, vocab, covered, length, level, expect, out int ag0, out var le0);
            return (s0, e0, sc0, le0, ag0);
        }
        // One line for each run (its words one after another, marked as the first is, any of them marked).
        var joined = new List<LineIn>(); var ex = new List<double?>(); var map = new List<(int a, int b)>();
        for (int k = 0; k < lines.Count; k++)
        {
            var run = runs.FirstOrDefault(r => r.a == k);
            if (run.b > run.a)
            {
                var part = lines.Skip(run.a).Take(run.b - run.a + 1).ToList();
                var fix = part.Where(l => l.Fix != null).SelectMany(l => l.Fix!).Distinct().ToArray();
                joined.Add(lines[k] with { Words = part.SelectMany(l => l.Words).ToArray(), Fix = fix.Length > 0 ? fix : null, Word = null, WordFixes = null, LineFix = null, Shown = null, ShownEnd = null, Stop = part[^1].Stop });
                ex.Add(null); map.Add(run); k = run.b;
            }
            else { joined.Add(lines[k]); ex.Add(expect[k]); map.Add((k, k)); }
        }
        var (s, e, sc) = PlaceLines(em, joined, vocab, covered, length, level, ex.ToArray(), out int again, out var le);
        var starts = new double?[]?[lines.Count]; var ends = new double?[]?[lines.Count]; var score = new double?[lines.Count]; var letters = new double?[]?[]?[lines.Count];
        for (int j = 0; j < joined.Count; j++)
        {
            var (a, b) = map[j];
            int at = 0;
            for (int k = a; k <= b; k++)
            {
                int n = lines[k].Words.Length;
                starts[k] = s[j] is { } js && js.Length >= at + n ? js[at..(at + n)] : null;
                ends[k] = e[j] is { } je && je.Length >= at + n ? je[at..(at + n)] : null;
                letters[k] = le[j] is { } jl && jl.Length >= at + n ? jl[at..(at + n)] : null;
                if (starts[k] != null && starts[k]!.All(x => x == null)) { starts[k] = null; ends[k] = null; }
                score[k] = sc[j];
                at += n;
            }
        }
        return (starts, ends, score, letters, again);
    }

    public static (double from, double to)? Window(IReadOnlyList<LineIn> lines, int k, double length = 0)
    {
        if (lines[k].T is not double t0) return null;
        double? next = null;
        // (A line with no time of its own, Guess: from where the line before ends, to the next line that has
        // a time, past any other such lines after it: see Runs.)
        for (int j = k + 1; j < lines.Count; j++) if (lines[j].T is double tj && (lines[k].Guess ? !lines[j].Guess && tj >= t0 : tj > t0)) { next = tj; break; }
        double from = Math.Max(0, Math.Min(t0, lines[k].LookFrom ?? t0) - 0.5);
        // (A line sung several times over, sent with its words that many times, gets longer: about a
        // second a word.)
        double most = Math.Max(15, 0.9 * lines[k].Words.Length);
        if (lines[k].Guess) for (int j = k + 1; j < lines.Count && lines[j].Guess; j++) most += 0.9 * lines[j].Words.Length;
        double to = Math.Min(next is double nx ? nx + 0.5 : from + 12, from + most);
        // (Where LRCLIB marks the singing stopping after the line, it isn't looked for in what follows: an
        // instrumental part can carry sounds the model takes for words, a sax in the vocals.)
        if (lines[k].Stop is double stop && stop > t0 + 0.5) to = Math.Min(to, stop + 0.5);
        if (length > 0) to = Math.Min(to, Math.Max(from + 1, length - 1.5));
        return to > from ? (from, to) : null;
    }

    /// <summary>The song's last EndUnheard seconds may never be heard: the page sends its sound every few
    /// seconds, and the last of it can be lost as the song ends (YouTube's length can also run past the
    /// sound). A stretch reaching into them needs hearing only up to there (half a second of it at least).
    /// (MILION by Marko Kofs, 2026-12-02: heard to 4 s before the end, its last line's window reached 1.5 s
    /// before it, so the line was never timed, and marked, it was listened for again and still not heard.)</summary>
    public static (double from, double to) Hearable((double from, double to) w, double length) =>
        length > 0 && w.to > length - EndUnheard ? (w.from, Math.Max(w.from + 0.5, length - EndUnheard)) : w;
    public const double EndUnheard = 4.0;

    /// <summary>The person's own lyrics (no line times) asked again with lines marked: where the timing
    /// shown starts each line stands in for the line times, as LRCLIB's do, so only the marked lines'
    /// stretches are heard again (not the whole song) and the words are looked for near where they were.</summary>
    public static List<LineIn> ByShownTiming(List<LineIn> lines, bool auto)
    {
        if (auto || lines.Count == 0 || !lines.All(l => l.T == null) || !lines.Any(l => l.Fix != null)) return lines;
        int shown = lines.Count(l => l.At != null), sung = lines.Count(l => l.Words.Length > 0);
        return shown > 0 && shown >= sung * 0.8 ? lines.Select(l => l with { T = l.At }).ToList() : lines;
    }

    /// <summary>A line a note gave a start for ("make it start at 2:26, not 2:06") is looked for there: its
    /// rough time becomes that time. Before, it was looked for only near where it was, so a time further
    /// off than the line's window was out of reach, and the line stayed put (Meni Treba, 2026-12-07).</summary>
    public static List<LineIn> ToNoteTimes(List<LineIn> lines) =>
        lines.Select(l => l.Start is double s && (l.Word == null || l.WordFixes != null) ? l with { T = s, At = s } : l).ToList();

    /// <summary>Every timed line's window, in order: the stretches of the song that must be heard. Lyrics
    /// not timed by line need the whole song (from its first seconds to a few before its end).</summary>
    public static List<(double from, double to)> Windows(IReadOnlyList<LineIn> lines, double length = 0)
    {
        if (lines.Count > 0 && lines.All(l => l.T == null))
            return length > 10 ? [(Math.Min(3, length / 4), length - 4)] : [];
        return Enumerable.Range(0, lines.Count).Select(k => Window(lines, k, length)).OfType<(double, double)>().ToList();
    }

    // How many lines the last placing put again (they reached into the next line): for the check.
    [ThreadStatic] static int PlacedAgain;

    static (double?[]?[] starts, double?[]?[] ends, double?[] score) PlaceLines(float[,] em, IReadOnlyList<LineIn> lines, Dictionary<char, int> vocab,
        IReadOnlyList<(double from, double to)>? covered, double length, float[]? level, double?[] expect, out int again, out double?[]?[]?[] letters)
    {
        int frames = em.GetLength(0); again = 0;
        float songQuiet = 0;
        if (level != null) { var loud = level.Where(x => x > 0).Order().ToArray(); if (loud.Length > 0) songQuiet = loud[(int)(loud.Length * 0.75)] * 0.1f; }
        var result = new double?[]?[lines.Count];
        var ends = new double?[]?[lines.Count];
        var heardAt = letters = new double?[]?[]?[lines.Count];
        var runOn = new HashSet<int>(); // (lines whose last word goes on into the next line)
        var score = new double?[lines.Count];
        var win = new (int f0, int f1)[lines.Count];
        // (Per line: words in brackets not heard, the word before them, where it ends and the line's window does.)
        var unheard = new List<(int p, int a, int b, double pEnd, double winEnd)>?[lines.Count];
        // (Per line: words in brackets moved by a fix, where they go; see Moved.)
        var placed = new List<(int w, double s, double? e)>?[lines.Count];
        // (Per line: where each word's last letter was heard, in frames; -1 not heard.)
        var heardLast = new int[]?[lines.Count];
        for (int k = 0; k < lines.Count; k++)
        {
            if (Window(lines, k, length) is not var (from, to)) continue;
            if (covered != null)
            {
                // (Into the song's last seconds, it's heard as far as hearing ever gets: see Hearable.)
                double need = Math.Min(Hearable((from, to), length).to, frames / (double)Fps);
                var heard = covered.Where(c => c.from <= from + 0.05 && c.to >= need - 0.05).Select(c => (double?)c.to).FirstOrDefault();
                if (heard is not double heardTo) continue;
                to = Math.Min(to, Math.Max(need, heardTo));
            }
            win[k] = ((int)(from * Fps), Math.Min(frames, (int)(to * Fps)));
            if (level != null && lines[k].Stop == null && to - from > 8)
            {
                // A long way to the next line and no stop marked: the singing is taken to stop at the first
                // real silence in the vocals (a moment 20 dB under the song's singing), from a little in.
                int need = (int)(Silence * Fps), run = 0;
                int f = win[k].f0 + (int)(Math.Max(2, 0.4 * lines[k].Words.Length) * Fps);
                for (; f < win[k].f1 && f < level.Length; f++)
                {
                    if (level[f] < songQuiet) { if (++run >= need) break; }
                    else run = 0;
                }
                if (run >= need) win[k].f1 = Math.Min(win[k].f1, f - need + Fps / 2);
            }
            One(k, win[k].f0, win[k].f1);
        }
        // A line's window reaches half a second into the next line's, so its last words can be put on
        // the next line's first ones: then it's placed again, ending where the next line starts.
        for (int k = 0; k + 1 < lines.Count; k++)
        {
            if (result[k] is not { } st || st.LastOrDefault(t => t != null) is not double lastStart) continue;
            double? next = null;
            for (int j = k + 1; j < lines.Count && next == null; j++) next = result[j]?.FirstOrDefault(t => t != null);
            if (next is double nx && lastStart >= nx - 0.1 && (int)(nx * Fps) > win[k].f0) { One(k, win[k].f0, (int)(nx * Fps)); again++; }
        }
        if (level != null) SungI(em, level, lines, vocab, result, ends, heardLast, win);
        void One(int k, int f0, int f1)
        {
            var line = lines[k];
            // Words in brackets the person moved (a note: "the brackets start earlier", or when they come in):
            // the model doesn't hear a backing voice sung under the lead (Say My Name, 2026-12-02: 3 to 5 worse
            // a letter than an echo it hears clearly, and wherever it fit best jumped by seconds), so they're
            // not looked for. The line's other words are placed without them, and they go where the fix says.
            var movedGroups = MovedBrackets(line, vocab);
            var moved = new HashSet<int>(movedGroups.SelectMany(g => Enumerable.Range(g.a, g.b - g.a + 1)));
            placed[k] = null;
            var own = new List<int>(); var ownOwner = new List<int>(); var ownChar = new List<int>();
            for (int w = 0; w < line.Words.Length; w++)
            {
                if (moved.Contains(w)) continue;
                foreach (var id in Letters(line.Words[w], vocab, ownChar)) { own.Add(id); ownOwner.Add(w); }
            }
            if (own.Count == 0 || f1 - f0 < own.Count) return;
            // The words around the line (the last two of the one before, the first two of the one after) are
            // looked for too, where they reach into its window, so the line doesn't take their sound
            // for its own first or last word.
            var before = Context(lines, k, -1, vocab); var after = Context(lines, k, +1, vocab);
            var tok = new List<int>(before); tok.AddRange(own); tok.AddRange(after);
            var owner = new List<int>(Enumerable.Repeat(-1, before.Count)); owner.AddRange(ownOwner); owner.AddRange(Enumerable.Repeat(-1, after.Count));
            int P = before.Count, L = own.Count, S = 2 * tok.Count + 1;
            // A line rarely starts much before its time on LRCLIB (moved as the whole song is): from EarlyLead
            // before it, each frame of the line that much earlier costs 0.5 per frame of earliness. Where one sustained sound runs from
            // one line into the next ("my li-i-ife", "Oh"), the model can't tell where the next begins, and
            // took the end of the line before. (A line starting later than LRCLIB says isn't held back:
            // tried, it made the test songs worse.)
            (int, int, double)? early = expect[k] is double ex ? (2 * P + 1, (int)((ex - EarlyLead) * Fps), 0.5) : null;
            (int, int, int, int, double)? late = null;
            (int, int, double)? wordEarly = null;
            // A fix about one word (a note naming it): that word, not the line, starts later (earlier) than
            // where it was; the line's start is left to the model.
            int wa = line.Word is int wd ? ownOwner.IndexOf(wd) : -1, wb = line.Word is int wd2 ? ownOwner.LastIndexOf(wd2) : -1;
            if (wa >= 0 && line.Was is double wwas)
            {
                int ws = 2 * (P + wa) + 1, wl = 2 * (P + wb) + 1;
                if (line.Wrong("early")) wordEarly = (ws, (int)((wwas + MovedAtLeast) * Fps), 2.0);
                // That word goes by too fast: the word after it starts FastWord after it at the soonest (the
                // line's last word: it lasts longer, see the end of Place).
                else if (line.Wrong("fast") && line.Word is int fw)
                {
                    int na = -1;
                    for (int x = fw + 1; x < line.Words.Length && na < 0; x++) na = ownOwner.IndexOf(x);
                    if (na >= 0) wordEarly = (2 * (P + na) + 1, (int)((wwas + FastFor(line, fw)) * Fps), 2.0);
                }
                else if (line.Wrong("late"))
                {
                    int by = (int)((wwas - MovedAtLeast) * Fps);
                    late = (ws, by, wl, by + (int)(Math.Max(0.6, 0.12 * (wb - wa + 1)) * Fps), 2.0);
                }
                // That word held too long: the words after it follow soon (by HeldMarked after it started),
                // heard where they are near it, not wherever their letters fit before the next line.
                if (line.Wrong("long") && late == null && line.Word is int hw)
                {
                    int na = -1;
                    for (int x = hw + 1; x < line.Words.Length && na < 0; x++) na = ownOwner.IndexOf(x);
                    if (na >= 0)
                    {
                        int by = (int)((wwas + HeldFor(line, hw)) * Fps), rest = line.Words.Length - hw - 1;
                        late = (2 * (P + na) + 1, by, 2 * (P + L) - 1, by + (int)(Math.Max(1.0, 0.4 * rest) * Fps), 2.0);
                    }
                }
            }
            // The person marked the line as starting too early or too late where it was timed before: it pays
            // for starting before (after) that, or nearer LRCLIB's time when that's on the side they say.
            // (A word in brackets moved, see MovedBrackets: about those words only, not the line.)
            else if (line.Was is double was && !(line.Word is int mw && moved.Contains(mw)))
            {
                double? exp = expect[k];
                if (line.Wrong("early")) early = (2 * P + 1, (int)(Math.Max(was + MovedAtLeast, exp is double a && a > was ? a - 0.25 : 0) * Fps), 2.0);
                if (line.Wrong("late"))
                {
                    // (And the whole line, not only its first word: it's sung by a while after that.)
                    int by = (int)(Math.Min(was - MovedAtLeast, exp is double b && b < was ? b + 0.25 : double.MaxValue) * Fps);
                    late = (2 * P + 1, by, 2 * (P + L) - 1, by + (int)(Math.Max(1.0, 0.4 * line.Words.Length) * Fps), 2.0);
                }
            }
            // A time a note gave for the line, or its one word: it starts near there (StartNear either way).
            if (line.Start is double at0 && (line.Word == null || line.WordFixes != null))
            {
                int by = (int)((at0 + StartNear) * Fps);
                early = (2 * P + 1, (int)((at0 - StartNear) * Fps), 2.0);
                late = (2 * P + 1, by, 2 * (P + L) - 1, by + (int)(Math.Max(1.0, 0.4 * line.Words.Length) * Fps), 2.0);
            }
            else if (line.Start is double at1 && wa >= 0)
            {
                int by = (int)((at1 + StartNear) * Fps);
                wordEarly = (2 * (P + wa) + 1, (int)((at1 - StartNear) * Fps), 2.0);
                late = (2 * (P + wa) + 1, by, 2 * (P + wb) + 1, by + (int)(Math.Max(0.6, 0.12 * (wb - wa + 1)) * Fps), 2.0);
            }
            int[]? skip = null;
            var optional = new List<(int a, int b)>();
            // (A line all in brackets is a backing voice meant to be shown: it's timed as any line.)
            bool someUnbracketed = false; int depth = 0;
            foreach (var w in line.Words) { if (w.Contains('(')) depth++; if (depth == 0 && Letters(w, vocab).Length > 0) someUnbracketed = true; if (w.Contains(')')) depth = Math.Max(0, depth - 1); }
            if (someUnbracketed)
            {
                // Words in brackets (a backing voice, an echo) may not be heard at all: then they're skipped.
                int w0 = -1;
                for (int w = 0; w < line.Words.Length; w++)
                {
                    if (w0 < 0 && line.Words[w].Contains('(')) w0 = w;
                    if (w0 >= 0 && line.Words[w].Contains(')'))
                    {
                        int a = ownOwner.IndexOf(w0), b = ownOwner.LastIndexOf(w);
                        if (a >= 0 && b >= a && 2 * (b - a + 1) <= 250)
                        {
                            skip ??= Enumerable.Repeat(-1, S).ToArray();
                            int from_ = 2 * (P + a), to_ = 2 * (P + b + 1);
                            skip[to_] = from_; if (to_ + 1 < S) skip[to_ + 1] = from_;
                            optional.Add((w0, w));
                        }
                        w0 = -1;
                    }
                }
            }
            // Several words of the line marked (a note about more than one): each as one word above. Words
            // going by too fast one after another ("to, to, to"): each starts FastWord after the one before
            // at the soonest, from where the first of them started.
            var earlies = new List<(int, int, double)>(); var lates = new List<(int, int, int, int, double)>();
            double? chain = null; int chainAt = -2;
            foreach (var wf in (line.WordFixes ?? []).OrderBy(x => x.Word))
            {
                int a = ownOwner.IndexOf(wf.Word), b = ownOwner.LastIndexOf(wf.Word);
                if (a < 0) continue;
                bool Has(string what) => Array.IndexOf(wf.Fix, what) >= 0;
                int s0 = 2 * (P + a) + 1, s1 = 2 * (P + b) + 1, na = -1;
                for (int x = wf.Word + 1; x < line.Words.Length && na < 0; x++) na = ownOwner.IndexOf(x);
                if (wf.Start is double ws0)
                {
                    int by = (int)((ws0 + StartNear) * Fps);
                    earlies.Add((s0, (int)((ws0 - StartNear) * Fps), 2.0));
                    lates.Add((s0, by, s1, by + (int)(Math.Max(0.6, 0.12 * (b - a + 1)) * Fps), 2.0));
                }
                else if (Has("early")) earlies.Add((s0, (int)((wf.Was + MovedAtLeast) * Fps), 2.0));
                else if (Has("late"))
                {
                    int by = (int)((wf.Was - MovedAtLeast) * Fps);
                    lates.Add((s0, by, s1, by + (int)(Math.Max(0.6, 0.12 * (b - a + 1)) * Fps), 2.0));
                }
                if (Has("fast"))
                {
                    bool inChain = chain is double && chainAt == wf.Word;
                    // (The first of them stays where it started: the time is made after it, not by moving it on.)
                    if (!inChain && !Has("early") && !Has("late"))
                    {
                        int by = (int)((wf.Was + 0.15) * Fps);
                        lates.Add((s0, by, s1, by + (int)(Math.Max(0.6, 0.12 * (b - a + 1)) * Fps), 2.0));
                    }
                    double from = inChain ? Math.Max(chain!.Value, wf.Was) : wf.Was;
                    double fastFor = FastFor(line, wf.Word);
                    if (na >= 0) { earlies.Add((2 * (P + na) + 1, (int)((from + fastFor) * Fps), 2.0)); chain = from + fastFor; chainAt = ownOwner[na]; }
                }
                if (Has("long") && !Has("late") && na >= 0)
                {
                    int by = (int)((wf.Was + HeldFor(line, wf.Word)) * Fps), rest = line.Words.Length - wf.Word - 1;
                    lates.Add((2 * (P + na) + 1, by, 2 * (P + L) - 1, by + (int)(Math.Max(1.0, 0.4 * rest) * Fps), 2.0));
                }
            }
            var path = Viterbi(em, f0, f1, tok, null, 2 * P + 1, 2 * (P + L) - 1, skip, early, late, wordEarly, earlies, lates);
            int n = line.Words.Length;
            var starts = new double?[n];
            var lastTok = new int[n]; Array.Fill(lastTok, -1);
            for (int i = 0; i < tok.Count; i++) if (owner[i] >= 0) lastTok[owner[i]] = i;
            var firstAt = new int[n]; var lastAt = new int[n]; Array.Fill(firstAt, -1); Array.Fill(lastAt, -1);
            int first = -1, last = -1, afterAt = -1; double sum = 0;
            for (int f = 0; f < path.Length; f++)
            {
                int i = path[f] % 2 == 1 ? path[f] / 2 : -1;
                sum += em[f0 + f, i >= 0 ? tok[i] : Blank];
                if (i < 0) continue;
                if (owner[i] < 0) { if (i >= before.Count && afterAt < 0) afterAt = f0 + f; continue; }
                int w = owner[i];
                if (firstAt[w] < 0) { firstAt[w] = f0 + f; starts[w] = Math.Round((f0 + f) / (double)Fps, 2); }
                if (first < 0) first = f0 + f;
                if (i == lastTok[w] && lastAt[w] < 0) lastAt[w] = f0 + f; // (where its last letter starts: the path may stay on it)
                last = f0 + f;
            }
            result[k] = starts;
            heardLast[k] = lastAt;
            heardAt[k] = LettersAt(em, f0, path, tok, P, L, ownOwner, ownChar, line.Words);
            score[k] = Math.Round(sum / path.Length, 2);
            // Each word ends where the voice stops after its last letter, or where the next sound starts.
            var we = new double?[n];
            // (Marked as holding a word too long: a word ends sooner, at most HeldMarked after its last letter.)
            int hold = line.AnyWrong("long") ? (int)(HeldMarked * Fps) : 3 * Fps;
            // (The line's usual level, that quiet is measured from: up to a second into its last word at most.
            // Its last letter can be stretched on to where the next line starts, over the silence between
            // them, which lowered the usual level so far that an echo after the word kept it lit: U Zagrebu,
            // 2026-12-02, each "Zagrebu" a second too long.)
            int lastWord = Array.FindLastIndex(firstAt, x => x >= 0);
            int usualTo = Math.Max(first, lastWord >= 0 ? Math.Min(last, firstAt[lastWord] + Fps) : last);
            for (int w = 0; w < n; w++)
            {
                if (firstAt[w] < 0 || lastAt[w] < 0) continue;
                int nextW = -1;
                for (int x = w + 1; x < n && nextW < 0; x++) nextW = firstAt[x];
                int limit = nextW >= 0 ? nextW : afterAt >= 0 ? afterAt : Math.Min(frames, f1 + 2 * Fps);
                // (A word stretched over seconds is misplaced: look from at most a second into it.)
                int from_ = Math.Min(lastAt[w], firstAt[w] + (line.AnyWrong("long") ? Fps / 2 : Fps));
                // (Its own last letter heard on is the word still sung, a note held ("Iiiiii"), not a new sound:
                // Roll with the Wind, 2026-12-04, a lone "I" held two seconds went out after 0.2 s.)
                int same = lastTok[w] >= 0 ? tok[lastTok[w]] : -1;
                bool vowel = line.Words[w].LastOrDefault(char.IsLetter) is char lc && "aeiouyáéíóúàèìòùäöüåæøœ".Contains(char.ToLowerInvariant(lc));
                // (A character that is a whole syllable, as in Chinese, Japanese and Korean, is marked where its
                // first sound begins: see VoiceStops. Inside a line, what is heard before the next one was put is
                // still this one: a kanji's second sound, heard as another character, ended it: Lemon.)
                bool syllable = line.Words[w].LastOrDefault(char.IsLetter) is char ls && AiLetters.Syllable(ls) && !line.AnyWrong("long");
                int stop = Math.Min(VoiceStops(level, em, first, usualTo, from_, limit, hold: hold, same: same, breath: vowel && !line.AnyWrong("long"), syllable: syllable, others: syllable && nextW >= 0), limit);
                if (nextW >= 0 && stop >= nextW - 1) continue; // (it lasts until the next word: no end needed)
                // The line's last word, still sung where the next line was put: it may go on into it while the
                // voice does and no new word is heard yet (the next line put too early), a second at most. One
                // voice can't sing two lines at once, so where the next line's letters are heard it ends there.
                // (Not for characters: each is one of thousands, too seldom heard surely enough to tell that the
                // next line has begun, and the line before stayed lit over it.)
                if (nextW < 0 && afterAt >= 0 && stop >= afterAt - 1 && level != null && !syllable)
                {
                    int on = VoiceStops(level, em, first, usualTo, afterAt, Math.Min(frames, afterAt + (int)(RunOn * Fps)), grace: 0);
                    if (on - afterAt >= RunOnMin * Fps) { stop = on; runOn.Add(k); }
                }
                we[w] = Math.Round(Math.Max(stop, firstAt[w] + 5) / (double)Fps, 2);
            }
            // Words in brackets not heard light up with the word before them, and go out with it (but see
            // Unheard, once the next line is placed).
            unheard[k] = null;
            foreach (var (a, b) in optional)
            {
                int p = a - 1;
                while (p >= 0 && starts[p] == null) p--;
                if (p < 0 || Enumerable.Range(a, b - a + 1).Any(w => starts[w] != null)) continue;
                double? to = we[p];
                for (int x = b + 1; x < n && to == null; x++) to = starts[x];
                to ??= afterAt >= 0 ? Math.Round(afterAt / (double)Fps, 2) : null;
                // (Where its last letter was put, and a moment: or, where the model stretched its letters over
                // theirs, as long as a word that long is sung.)
                if (lastAt[p] >= 0 && starts[p] is double sp)
                {
                    double longest = Math.Max(BracketWordMin, BracketPerLetter * Math.Max(Letters(line.Words[p], vocab).Length, Written(line.Words[p])));
                    double pEnd = Math.Max(sp + MinWord, Math.Min(lastAt[p] / (double)Fps + BracketAfter, sp + longest));
                    (unheard[k] ??= []).Add((p, a, b, pEnd, f1 / (double)Fps));
                }
                we[p] = to;
                for (int w = a; w <= b; w++) { starts[w] = starts[p]; we[w] = to; }
            }
            if (movedGroups.Count > 0) placed[k] = Moved(movedGroups, starts, line.T, f1 / (double)Fps);
            ends[k] = we;
        }
        // A word never runs into the next line, except the line's last, at most RunOn seconds.
        for (int k = 0; k < lines.Count; k++)
        {
            if (ends[k] is not { } we || result[k] is not { } st) continue;
            double? next = null;
            for (int j = k + 1; j < lines.Count && next == null; j++) next = result[j]?.FirstOrDefault(t => t != null);
            // (Brackets ending the line with no room before the next one are left out of the spacing, and put
            // in last, over the next line.)
            var over = unheard[k] is { } groups ? Unheard(st, we, groups, next) : null;
            if (over != null) foreach (var (a, b, _) in over) for (int w = a; w <= b; w++) { st[w] = null; we[w] = null; }
            Spread(st, we, next, lines[k]);
            if (lines[k].WholeWrong("fast") && next is double nx0) next = RoomAfter(st, lines[k], k, nx0, lines.Count, result, ends) ?? next;
            if (lines[k].WholeWrong("fast")) SlowerThanShown(st, we, next, lines[k]);
            int held = lines[k].WholeWrong("long") ? HeldWord(lines[k]) : -1;
            int lastW = Array.FindLastIndex(st, t => t != null);
            // The line's last word marked as going by too fast: it lasts FastWord at least, on into the next
            // line if need be (RunOn at most). (Pushing the next line back instead crammed its first words:
            // 99 by Jala Brat, 2026-12-01, where the mark changed nothing before.)
            if (lastW >= 0 && lines[k].WordWrong(lastW, "fast") && st[lastW] is double sl)
            {
                we[lastW] = Math.Round(Math.Max(we[lastW] ?? sl, sl + FastFor(lines[k], lastW)), 2);
                runOn.Add(k);
            }
            // A word marked held too long ends sooner than it was shown (Shorter), wherever the voice was
            // heard to stop; one marked too fast with room after it (its own end before the next word's
            // start) lasts longer (Longer). Words in brackets moved are the group's own (see Moved).
            for (int w = 0; w < st.Length; w++)
            {
                if (st[w] is not double s1 || ShownOf(lines[k], w) is not (double ws, double wsEnd)) continue;
                if (placed[k] is { } pl0 && pl0.Any(p => p.w == w)) continue;
                double? nextW = null;
                for (int x = w + 1; x < st.Length && nextW == null; x++) nextW = st[x];
                double endNow = we[w] ?? nextW ?? next ?? s1 + wsEnd - ws;
                if ((lines[k].WordWrong(w, "long") || w == held) && endNow > s1 + Shorter(wsEnd - ws) + 0.02) we[w] = Math.Round(s1 + Shorter(wsEnd - ws), 2);
                if (lines[k].WordWrong(w, "fast") && nextW is double nw && we[w] is double own && own < nw - 0.05)
                    we[w] = Math.Round(Math.Min(nw - 0.05, Math.Max(own, s1 + Longer(wsEnd - ws))), 2);
            }
            for (int w = 0; w < we.Length; w++)
            {
                if (we[w] is not double e || st[w] is not double s0) continue;
                if (next is double nx) e = Math.Min(e, w == lastW && runOn.Contains(k) ? nx + RunOn : nx - 0.05);
                we[w] = e > s0 + 0.08 ? Math.Round(e, 2) : null;
            }
            if (over != null) Over(st, we, over);
            // (Moved words in brackets go on over the next line's start BracketFastLast at most.)
            if (placed[k] is { } pl) foreach (var (w, s, e) in pl) if (w < st.Length)
            {
                st[w] = s;
                we[w] = e is double e1 && next is double nx1 ? Math.Round(Math.Max(s + MinWord, Math.Min(e1, nx1 + BracketFastLast)), 2) : e;
            }
        }
        // (A word moved since, or spread over the line: its letters aren't where it is now.)
        for (int k = 0; k < lines.Count; k++)
        {
            if (letters[k] is not { } ls) continue;
            for (int w = 0; w < ls.Length; w++)
                if (ls[w]?.FirstOrDefault(t => t != null) is not double t0 || result[k]?[w] is not double s0 || Math.Abs(t0 - s0) > 0.021) ls[w] = null;
        }
        return (result, ends, score);
    }

    // The groups of words in brackets (in a line with other words) a fix moves: one of its words marked as
    // shown too late or too early, or with a time a note gave. Each with its words' fixes.
    static List<(int a, int b, List<WordFix> fx)> MovedBrackets(LineIn line, Dictionary<char, int> vocab)
    {
        var groups = new List<(int a, int b, List<WordFix> fx)>();
        var fixes = line.WordFixes?.ToList()
            ?? (line.Word is int w1 && line.Was is double was1 && line.Fix != null ? [new WordFix(w1, line.Fix, was1, line.Start, line.WasEnd)] : []);
        if (fixes.Count == 0) return groups;
        bool other = false; int depth = 0, w0 = -1;
        var found = new List<(int a, int b)>();
        for (int w = 0; w < line.Words.Length; w++)
        {
            var word = line.Words[w];
            if (word.Contains('(')) { depth++; if (w0 < 0) w0 = w; }
            if (depth == 0 && Letters(word, vocab).Length > 0) other = true;
            if (word.Contains(')')) { depth = Math.Max(0, depth - 1); if (depth == 0 && w0 >= 0) { found.Add((w0, w)); w0 = -1; } }
        }
        if (!other) return groups;
        foreach (var (a, b) in found)
        {
            var fx = fixes.Where(x => x.Word >= a && x.Word <= b).OrderBy(x => x.Word).ToList();
            // (Held too long: only where it's known how long they were shown, to shorten them from that.)
            if (fx.Any(x => x.Start != null || Array.IndexOf(x.Fix, "late") >= 0 || Array.IndexOf(x.Fix, "early") >= 0 || Array.IndexOf(x.Fix, "fast") >= 0
                || (Array.IndexOf(x.Fix, "long") >= 0 && x.WasEnd != null && x.Word == b))) groups.Add((a, b, fx));
        }
        return groups;
    }

    // Where moved brackets go: from the time a note gave; else, shown too late, halfway back to where the
    // line's first word starts (half a second at least, BracketStep at most, never before it: marked again,
    // they go on moving back), and shown too early, halfway on to the end of the line's window (the same
    // limits). This is a rule, not something heard. The group keeps the spacing it was shown with (its
    // words' starts as they were, where marked), BracketOver apart elsewhere; each word lasts until the
    // next, the last BracketMaxWord. Going by too fast (ending too soon): they start where they were shown,
    // FastWord apart at least, the last lasting BracketFastLast (on over the next line's start, as a
    // backing voice is sung).
    static List<(int w, double s, double? e)> Moved(List<(int a, int b, List<WordFix> fx)> groups, double?[] starts, double? lineT, double winEnd)
    {
        var out_ = new List<(int w, double s, double? e)>();
        double lineStart = starts.Where(t => t != null).Select(t => t!.Value).DefaultIfEmpty(lineT ?? 0).Min();
        foreach (var (a, b, fx) in groups)
        {
            bool Has(WordFix x, string what) => Array.IndexOf(x.Fix, what) >= 0;
            var first = fx.FirstOrDefault(x => x.Start != null) ?? fx.FirstOrDefault(x => Has(x, "late") || Has(x, "early")) ?? fx.First();
            bool fast = fx.Any(x => Has(x, "fast"));
            double was = first.Was, target = first.Start is double s0 ? s0
                : Has(first, "late") ? Math.Max(Math.Min(lineStart, was), was - Math.Min(BracketStep, Math.Max(0.5, (was - lineStart) / 2)))
                : Has(first, "early") ? Math.Max(was, Math.Min(winEnd - 0.3, was + Math.Min(BracketStep, Math.Max(0.5, (winEnd - was) / 2))))
                : was;
            double delta = target - was, gap = fast ? FastWord : BracketOver;
            int n = b - a + 1;
            var at = new double[n];
            for (int i = 0; i < n; i++) at[i] = fx.FirstOrDefault(x => x.Word == a + i) is { } f ? f.Was + delta : double.NaN;
            at[first.Word - a] = target;
            int k0 = Array.FindIndex(at, t => !double.IsNaN(t));
            for (int i = k0 - 1; i >= 0; i--) at[i] = at[i + 1] - gap;
            for (int i = k0 + 1; i < n; i++) if (double.IsNaN(at[i])) at[i] = at[i - 1] + gap;
            // Too fast (too short) or held too long, and it's known how long they were shown: stretched or
            // squeezed from that (see Longer, Shorter), each word keeping its place in the group, so marking
            // them again goes on changing them. (A rule that ignored what was shown gave the same timing
            // each time: Don't Worry, 2026-12-02, "bracket too short" did nothing.)
            bool shorter = fx.Any(x => Has(x, "long"));
            var last = fx[^1];
            if ((fast || shorter) && last.Word == b && last.WasEnd is double shownEnd)
            {
                var shown = new double[n];
                for (int i = 0; i < n; i++) shown[i] = fx.FirstOrDefault(x => x.Word == a + i) is { } f ? f.Was : double.NaN;
                int s0i = Array.FindIndex(shown, t => !double.IsNaN(t));
                for (int i = s0i - 1; i >= 0; i--) shown[i] = shown[i + 1] - BracketOver;
                for (int i = s0i + 1; i < n; i++) if (double.IsNaN(shown[i])) shown[i] = shown[i - 1] + BracketOver;
                double span = shownEnd - shown[0];
                if (span > 0.1)
                {
                    double from = Math.Max(0, shown[0] + delta);
                    // (Longer: on over the next line's start as a backing voice is sung, BracketFastLast at
                    // most past it; see where placed words are put in, in Place.)
                    double span2 = fast ? Longer(span) : Math.Max(n * MinWord, Shorter(span));
                    for (int i = 0; i < n; i++)
                        out_.Add((a + i, Math.Round(from + (shown[i] - shown[0]) * span2 / span, 2), i == n - 1 ? Math.Round(from + span2, 2) : null));
                    continue;
                }
            }
            for (int i = 0; i < n; i++) at[i] = Math.Max(0, i > 0 ? Math.Max(at[i], at[i - 1] + (fast ? FastWord : MinWord)) : at[i]);
            for (int i = 0; i < n; i++) out_.Add((a + i, Math.Round(at[i], 2), i == n - 1 ? Math.Round(at[i] + (fast ? BracketFastLast : BracketMaxWord), 2) : null));
        }
        return out_;
    }

    // Words in brackets the model didn't hear (an answer, an echo: "privacy (oh oh oh)") are sung after the
    // word before them, whose sound it then stretches over theirs: that word ends BracketAfter after its
    // last letter, and they go one after another in the time left before the next word or line (at most
    // BracketMaxWord each). Ending the line with less room than BracketOver each, they're a backing voice
    // sung over the next line's start: they go on into it, BracketOver each (see Over; they stayed lit with
    // the word before them, all at once: Light It Up, 2026-12-01, "goes into the next line"). Elsewhere,
    // with no room for them, they stay lit with that word. Returns the groups that go on into the next line.
    static List<(int a, int b, double pEnd)>? Unheard(double?[] st, double?[] we, List<(int p, int a, int b, double pEnd, double winEnd)> groups, double? nextLine)
    {
        List<(int a, int b, double pEnd)>? over = null;
        foreach (var (p, a, b, pEnd, winEnd) in groups)
        {
            int count = b - a + 1;
            double? t1 = null;
            for (int x = b + 1; x < st.Length && t1 == null; x++) t1 = st[x];
            bool lineEnd = t1 == null && nextLine != null;
            t1 ??= nextLine is double nx ? nx - 0.05 : winEnd;
            if (lineEnd && t1 is double e0 && e0 - pEnd < count * BracketOver) { (over ??= []).Add((a, b, pEnd)); continue; }
            if (t1 is not double end || end - pEnd < count * MinWord) continue;
            double step = Math.Min((end - pEnd) / count, BracketMaxWord);
            we[p] = Math.Round(pEnd, 2);
            for (int i = 0; i < count; i++)
            {
                st[a + i] = Math.Round(pEnd + i * step, 2);
                we[a + i] = i == count - 1 ? Math.Round(Math.Min(end, pEnd + count * step), 2) : null;
            }
        }
        return over;
    }

    // Those brackets, once the line's other words are spaced and kept out of the next line: from where the
    // word before them ends (no sooner than MinWord after it starts), BracketOver each, the last with an end
    // of its own (the line stays lit over the next one until then).
    static void Over(double?[] st, double?[] we, List<(int a, int b, double pEnd)> over)
    {
        foreach (var (a, b, pEnd) in over)
        {
            int p = a - 1;
            while (p >= 0 && st[p] == null) p--;
            if (p < 0 || st[p] is not double sp) continue;
            double from = Math.Max(pEnd, sp + MinWord);
            if (we[p] is not double pe || pe > from) we[p] = Math.Round(from, 2);
            for (int i = 0; i <= b - a; i++) { st[a + i] = Math.Round(from + i * BracketOver, 2); we[a + i] = null; }
            we[b] = Math.Round(from + (b - a + 1) * BracketOver, 2);
        }
    }

    // A word the model heard as a blip (a one- or two-letter word, sung quickly) gets at least MinWord
    // seconds: the next word starts a little later, or this one a little earlier, by at most MaxMove, and
    // only taken from a word that keeps MinWord itself. An end of its own that short is let go. (In the
    // user's ten songs 9% of words lasted under 0.12 s, in people's timing of the test songs 1% to 3%.
    // The test songs: as good or a little better, 50% to 52% of words within 0.1 s on one.)
    const double MinWord = 0.15, MaxMove = 0.15;
    // A line the person marked: it starts at least MovedAtLeast from where it was (too early / too late:
    // 0.15 s was too little to see, Kokuz 2026-11-29); its words last at least FastMarked (too fast); a
    // word held too long ends at most HeldMarked after its last letter, and one that would still last over
    // HeldAlone till the next word ends HeldMarked in.
    const double MovedAtLeast = 0.3, FastMarked = 0.3, HeldMarked = 0.8, HeldAlone = 1.2;
    // A word (or words in brackets) marked too fast / too short lasts longer than it was shown, and one
    // marked held too long shorter, by ChangeAtLeast or ChangePart of how long it was shown, whichever is
    // more: so marking it again always changes it, the way asked.
    const double ChangeAtLeast = 0.3, ChangePart = 0.35;
    static double Longer(double shown) => shown + Math.Max(ChangeAtLeast, ChangePart * shown);
    static double Shorter(double shown) => Math.Max(2 * MinWord, shown - Math.Max(ChangeAtLeast, ChangePart * shown));
    // Where a marked word was shown: its start and end (null where not known, from an older request).
    static (double was, double end)? ShownOf(LineIn line, int w)
    {
        if (line.WordFixes is { Length: > 0 } wf)
            return wf.FirstOrDefault(x => x.Word == w) is { WasEnd: double e } x && e > x.Was + 0.05 ? (x.Was, e) : null;
        if (line.Word != null) return line.Word == w && line.Was is double s && line.WasEnd is double e2 && e2 > s + 0.05 ? (s, e2) : null;
        // (A line marked as a whole: as each of its words was shown, going out where it did, or where the
        // next word shown started.)
        if (line.Shown is not { } sh || w >= sh.Length || sh[w] is not double s3) return null;
        double? e3 = line.ShownEnd is { } se && w < se.Length ? se[w] : null;
        for (int x = w + 1; x < sh.Length && e3 == null; x++) e3 = sh[x];
        return e3 is double e4 && e4 > s3 + 0.05 ? (s3, e4) : null;
    }
    // A line marked as a whole as holding a word too long: the word that was shown longest for its letters
    // (the mark doesn't say which, and that's the one seen lit on).
    static int HeldWord(LineIn line)
    {
        int best = -1; double most = double.NegativeInfinity;
        for (int w = 0; w < line.Words.Length; w++)
        {
            if (ShownOf(line, w) is not (double s, double e)) continue;
            double over = e - s - (0.15 + 0.07 * line.Words[w].Count(char.IsLetter));
            if (over > most) { most = over; best = w; }
        }
        return best;
    }
    // A line marked as a whole as going too fast: its words are spread wider than they were shown, from its
    // first word (where the AI heard it start), by ChangeAtLeast or ChangePart of the line's span, whichever
    // is more, as far as the next line leaves room. Unless the AI already spread them that much.
    // A line marked as going too fast, wedged in with no room before the next line (a rap line between two
    // others: Život bez straha line 3, marked three times on 2026-12-09, never changed): the next line moves
    // later as a whole, by FastPush at most, as far as the line after it lets it (its last word keeps
    // 2 MinWord at least). Gives the next line's new start, or null when it stays.
    const double FastPush = 0.5;
    static double? RoomAfter(double?[] st, LineIn line, int k, double next, int count, IList<double?[]?> result, IList<double?[]?> ends)
    {
        if (line.Shown is not { } sh) return null;
        var idx = Enumerable.Range(0, st.Length).Where(i => st[i] != null && i < sh.Length && sh[i] != null).ToList();
        if (idx.Count < 2) return null;
        double first = st[idx[0]]!.Value, span = sh[idx[^1]]!.Value - sh[idx[0]]!.Value;
        if (span < 0.1) return null;
        double want = span + Math.Max(ChangeAtLeast, ChangePart * span), room = next - FastMarked - first;
        if (want <= room + 0.05) return null;
        int j = k + 1;
        while (j < count && (result[j] is not { } r || r.All(t => t == null))) j++;
        if (j >= count || result[j] is not { } nst) return null;
        double? after = null;
        for (int q = j + 1; q < count && after == null; q++) after = result[q]?.FirstOrDefault(t => t != null);
        double lastStart = nst.Where(t => t != null).Max()!.Value;
        double push = Math.Min(FastPush, want - room);
        if (after is double af) push = Math.Min(push, af - 2 * MinWord - lastStart);
        if (push < 0.1) return null;
        push = Math.Round(push, 2);
        for (int w = 0; w < nst.Length; w++) if (nst[w] is double s) nst[w] = Math.Round(s + push, 2);
        if (ends[j] is { } ne)
            for (int w = 0; w < ne.Length; w++)
                if (ne[w] is double e) ne[w] = Math.Round(after is double af2 ? Math.Min(e + push, af2 - 0.02) : e + push, 2);
        return next + push;
    }

    static void SlowerThanShown(double?[] st, double?[] we, double? next, LineIn line)
    {
        if (line.Shown is not { } sh) return;
        var idx = Enumerable.Range(0, st.Length).Where(i => st[i] != null && i < sh.Length && sh[i] != null).ToList();
        if (idx.Count < 2) return;
        int a = idx[0], b = idx[^1];
        double first = st[a]!.Value, shownSpan = sh[b]!.Value - sh[a]!.Value, nowSpan = st[b]!.Value - first;
        if (shownSpan < 0.1) return;
        double want = shownSpan + Math.Max(ChangeAtLeast, ChangePart * shownSpan);
        if (next is double nx) want = Math.Min(want, nx - FastMarked - first);
        if (want < shownSpan + 0.1 || nowSpan >= want - 0.02) return; // (no room left, or spread already)
        double f = want / shownSpan;
        foreach (int i in idx.Skip(1))
        {
            double to = Math.Round(first + (sh[i]!.Value - sh[a]!.Value) * f, 2);
            double? shownEnd = ShownOf(line, i) is (double s0, double e0) ? e0 - s0 : null;
            st[i] = to;
            we[i] = we[i] != null && shownEnd is double d ? Math.Round(to + d * f, 2) : null;
        }
        // (Words the AI placed that weren't shown stay in order; a word lasts until the next one at most.)
        double? prev = null; int pw = -1;
        for (int i = 0; i < st.Length; i++)
        {
            if (st[i] is not double s) continue;
            if (prev is double p && s < p + 0.05) st[i] = s = Math.Round(p + 0.05, 2);
            if (pw >= 0 && we[pw] is double pe && pe > s - 0.02) we[pw] = null;
            prev = s; pw = i;
        }
    }
    // How long after a word marked too fast the next word starts at the soonest; one held too long, by when.
    static double FastFor(LineIn line, int w) => ShownOf(line, w) is (double s, double e) ? Math.Max(FastWord, Longer(e - s)) : FastWord;
    static double HeldFor(LineIn line, int w) => ShownOf(line, w) is (double s, double e) ? Math.Min(HeldMarked, Shorter(e - s)) : HeldMarked;
    // A line or word a note gives a time for starts this near it, either way, or pays for it.
    const double StartNear = 0.3;
    // One word marked too fast lasts at least this long (the next word starts no sooner; the line's last
    // word goes on into the next line if need be).
    const double FastWord = 0.5;
    // Words in brackets not heard: the word before them ends this long after its last letter, and each of
    // them lasts at most BracketMaxWord.
    const double BracketAfter = 0.25, BracketMaxWord = 0.6;
    // ...and ending a line with less room than this each, they go on into the next line, this long each.
    const double BracketOver = 0.3;
    // Words in brackets moved by a fix go this far at most, each time (moved by half the line, they landed on
    // the line's own words: Say My Name, 2026-12-02, 2.4 s back); marked too fast, the last lasts this long.
    const double BracketStep = 1.0, BracketFastLast = 1.2;
    // ...and lasts at most BracketPerLetter a letter (BracketWordMin for a short word).
    const double BracketPerLetter = 0.12, BracketWordMin = 0.6;
    static void Spread(double?[] st, double?[] we, double? nextLine, LineIn line)
    {
        var idx = Enumerable.Range(0, st.Length).Where(i => st[i] != null).ToList();
        double Span(int a) => (a + 1 < idx.Count ? st[idx[a + 1]]!.Value : nextLine ?? double.PositiveInfinity) - st[idx[a]]!.Value;
        // (Too fast about one word: that word is made room for; the line isn't spread.)
        bool fast = line.Wrong("fast") && line.Word == null, held = line.Wrong("long");
        double MinWord = fast ? FastMarked : AiTiming.MinWord, MaxMove = fast ? FastMarked : AiTiming.MaxMove;
        if (held && idx.Count >= 2)
        {
            // Marked as stuck on a word: the line's last words crammed in right before the next line, after
            // a word held long, are the words the model couldn't make out: they follow the held word instead.
            int b = idx.Count - 1;
            while (b > 0 && st[idx[b]]!.Value - st[idx[b - 1]]!.Value <= 0.35) b--;
            double tail = st[idx[^1]]!.Value;
            if (b > 0 && Span(b - 1) >= HeldAlone && (nextLine is not double nl || nl - tail <= 0.6))
            {
                int h = idx[b - 1];
                double from = Math.Max(st[h]!.Value + FastMarked, Math.Min(we[h] ?? double.MaxValue, st[h]!.Value + HeldMarked));
                double pace = Math.Max(FastMarked, b >= 2 ? (st[h]!.Value - st[idx[0]]!.Value) / (b - 1) : FastMarked);
                pace = Math.Min(pace, 0.6);
                for (int a = b; a < idx.Count; a++)
                {
                    double to = Math.Round(from + (a - b) * pace, 2);
                    if (to >= st[idx[a]]!.Value) continue;
                    // (Moved: an end of its own goes with it, no longer than HeldMarked.)
                    if (we[idx[a]] is double e) we[idx[a]] = Math.Round(to + Math.Min(e - st[idx[a]]!.Value, HeldMarked), 2);
                    st[idx[a]] = to;
                }
                if (we[h] is double he && he > st[idx[b]]!.Value - 0.02) we[h] = null;
            }
        }
        if (fast && idx.Count >= 2 && nextLine is double lineEnd)
        {
            // Marked as too fast: words crammed in right before the next line (after a word held long) get
            // FastMarked each, from the end back: each starts no later than FastMarked before the next one,
            // taking the time from the words before it. The first word stays where it is. (Moving words on
            // alone couldn't help there: Kokuz, 2026-11-29.) A line too short for that is shared evenly.
            double first = st[idx[0]]!.Value, step = Math.Min(FastMarked, (lineEnd - first) / idx.Count);
            double limit = lineEnd;
            for (int a = idx.Count - 1; a >= 1 && step > 0; a--)
            {
                int j = idx[a];
                double to = Math.Round(Math.Max(limit - step, first + a * step), 2);
                if (to < st[j]!.Value)
                {
                    if (we[j] is double e) we[j] = Math.Max(e, Math.Round(to + MinWord, 2));
                    st[j] = to;
                    int p = idx[a - 1];
                    if (we[p] is double pe && pe > to - 0.02) we[p] = null; // (it now lasts until this word)
                }
                limit = st[j]!.Value;
            }
        }
        for (int a = 0; a < idx.Count; a++)
        {
            int j = idx[a];
            if (a + 1 < idx.Count && Span(a) < MinWord)
            {
                double need = MinWord - Span(a);
                double move = Math.Min(Math.Min(need, MaxMove), Math.Max(0, Span(a + 1) - MinWord));
                if (move > 0) { st[idx[a + 1]] = Math.Round(st[idx[a + 1]]!.Value + move, 2); need -= move; }
                if (need > 0.005 && a > 0)
                {
                    double back = Math.Min(Math.Min(need, MaxMove - move), Math.Max(0, Span(a - 1) - MinWord));
                    if (back > 0)
                    {
                        st[j] = Math.Round(st[j]!.Value - back, 2);
                        int p = idx[a - 1];
                        if (we[p] is double pe && pe > st[j]!.Value - 0.02) we[p] = null; // (it now lasts until this word)
                    }
                }
            }
            if (we[j] is double e && e < st[j]!.Value + MinWord)
            {
                double? ns = a + 1 < idx.Count ? st[idx[a + 1]] : nextLine;
                we[j] = ns is double n && st[j]!.Value + MinWord > n - 0.05 ? null : Math.Round(st[j]!.Value + MinWord, 2);
            }
            // (Marked as holding a word too long: none stays lit on its own over HeldAlone till the next.)
            if (held && we[j] == null && a + 1 < idx.Count && Span(a) > HeldAlone) we[j] = Math.Round(st[j]!.Value + HeldMarked, 2);
        }
    }

    // Where the voice stops after a word's last letter (frames): the model marks a letter where it starts,
    // and a held note goes on after it. It ends at the next sound the model hears as a letter (another
    // word, an echo, a backing singer) and, with the vocals taken out, where the voice falls 12 dB below
    // the line's usual level (a dip of a frame or two doesn't end it); at most 3 s. (Checked against
    // people's timing of two songs.) Without the vocals (the whole sound) the level can't tell: then a
    // third of a second at most.
    // A line's last word may go on this far into the next line while the voice does (seconds). And a line
    // pays for any of it sung more than EarlyLead before its LRCLIB time: in a rap (99, Jala Brat) lines
    // started half a second early, each cutting the line before it short. (0.4 s, first letter only, let
    // them; 0.25 s over the whole line holds them. The test songs: one a little better, 94% to 95% of words
    // within a quarter second; with line times made wrong on purpose by up to a second, one 99% to 97%.)
    const double RunOn = 1.0, EarlyLead = 0.25;
    const double RunOnMin = 0.2; // (less than this: it ends where the next line starts, as other words do)

    // same: the word's own last letter, which heard on is the word still sung (a held note), not a new sound.
    // others: other letters heard don't end it either.
    static int VoiceStops(float[]? level, float[,] em, int lineFirst, int lineLast, int last, int limit, int grace = 6, int hold = 3 * Fps, int same = -1, bool breath = false, bool syllable = false, bool others = false)
    {
        int V = em.GetLength(1), frames = em.GetLength(0);
        int max = Math.Min(Math.Min(limit, frames), last + (level == null ? Math.Min(hold, (int)(0.3 * Fps)) : hold));
        float quiet = 0;
        if (level != null)
        {
            int a = Math.Max(0, lineFirst), b = Math.Min(level.Length - 1, lineLast);
            if (b >= a) { var span = level[a..(b + 1)].Order().ToArray(); quiet = span[span.Length / 2] * 0.25f; }
            max = Math.Min(max, level.Length);
        }
        const float NewSound = -0.92f; // (a letter more likely than 40%)
        int f = last + 1, below = 0;
        // (A syllable starting softly, or with a sound without voice, isn't over before its voice has come.)
        bool begun = !syllable || level == null || last < level.Length && level[Math.Max(0, last)] >= quiet;
        for (; f < max; f++)
        {
            if (f >= last + grace && !others)
            {
                float m = float.NegativeInfinity;
                for (int v = 4; v < V; v++) if (v != same) m = Math.Max(m, em[f, v]);
                if (m > NewSound) return f - below;
            }
            if (level != null && level[f] < quiet)
            {
                if (!begun && f - last <= (int)(SyllableBegins * Fps)) continue;
                if (++below < 3) continue;
                // (A breath in a held note: the same letter heard again soon after, nothing else between, and
                // it's the same word still sung.)
                if (breath && HeldOn(level, em, f + 1, Math.Min(max, f + (int)(BreathIn * Fps)), max, quiet) is int back) { f = back; below = 0; continue; }
                if (syllable && DipOver(level, em, f + 1, Math.Min(max, f - 2 + (int)(SyllableDip * Fps)), quiet, same) is int on) { f = on; below = 0; continue; }
                return f - 2;
            }
            else { below = 0; begun = true; }
        }
        return f - below;
    }

    // A character that is a whole syllable: its voice comes within SyllableBegins of where it was marked, and
    // may drop for up to SyllableDip and come back strong with no other sound heard: the same note held on.
    // (Chinese, Japanese and Korean songs people timed, 2026-12-31: held characters went out at the first
    // short dip, up to half a second early.) Where the voice is back, or null.
    const double SyllableBegins = 0.3, SyllableDip = 0.2;
    static int? DipOver(float[] level, float[,] em, int from, int to, float quiet, int same)
    {
        int V = em.GetLength(1);
        to = Math.Min(to, Math.Min(level.Length, em.GetLength(0)));
        for (int g = from; g < to; g++)
        {
            for (int v = 4; v < V; v++) if (v != same && em[g, v] > -0.92f) return null;
            if (level[g] >= quiet * 2) return g;
        }
        return null;
    }

    // How long a breath in a held note may be.
    const double BreathIn = 0.6;

    // A word ending in a vowel, a breath, and the voice back strong with no new letter for a while: the vowel
    // held on (a sung "I" is "ah-ee", which the model hardly hears as a letter at all: Roll with the Wind,
    // 2026-12-04, an "I" held two seconds after a breath went out at the breath). Where the voice is back,
    // or null.
    const double HeldAfter = 0.3;
    static int? HeldOn(float[] level, float[,] em, int from, int to, int max, float quiet)
    {
        int V = em.GetLength(1), T = Math.Min(level.Length, em.GetLength(0));
        bool Letter(int g) { for (int v = 4; v < V; v++) if (em[g, v] > -0.92f) return true; return false; }
        to = Math.Min(to, T);
        for (int g = from; g < to; g++)
        {
            if (Letter(g)) return null;
            if (level[g] < quiet * 2) continue;
            int until = Math.Min(Math.Min(max, T), g + (int)(HeldAfter * Fps));
            if (until - g < (int)(HeldAfter * Fps)) return null;
            int loud = 0;
            for (int h = g; h < until; h++) { if (Letter(h)) return null; if (level[h] >= quiet) loud++; }
            return loud * 10 >= (until - g) * 9 ? g : null;
        }
        return null;
    }

    // A sung "I" is "aaah-ee": the letter model hears no letter in the "aaah" and only the "ee" at its end,
    // so a held "I" lit up for its last moment only (Roll with the Wind, 2026-12-09: each "I" 0.4 to 1.8 s
    // late). It starts where the voice came back after a breath, with no letter heard since (up to 2 s
    // before), or else at the faint "a" the model hears where the note begins (up to 0.6 s before).
    // Only the English "I" ("I'm", "I'll"...) written with a capital, and never into the word before it.
    static bool IsSungI(string word)
    {
        var t = new string(word.Where(char.IsLetter).ToArray());
        return t == "I" || (word.Contains('\'') || word.Contains('’')) && t.Length > 1 && t[0] == 'I' && t[1..] is "m" or "ll" or "ve" or "d";
    }
    const double SungIBreath = 2.0, SungIHint = 0.6;
    static void SungI(float[,] em, float[] level, IReadOnlyList<LineIn> lines, Dictionary<char, int> vocab,
        double?[]?[] result, double?[]?[] ends, int[]?[] heardLast, (int f0, int f1)[] win)
    {
        if (!vocab.TryGetValue('a', out int aId)) return;
        // (English lyrics only: a Croatian "I" is "and", an "ee" the model hears at once: MILION by Marko
        // Kofs, a line's "I" was put a second early. English is told by its commonest little words.)
        string[] common = ["the", "you", "and", "my", "it", "your", "of", "in", "is", "that", "we", "don't", "i'm"];
        var all = lines.SelectMany(l => l.Words).Select(w => new string(w.Where(c => char.IsLetter(c) || c == '\'' || c == '’').ToArray()).Replace('’', '\'').ToLowerInvariant()).Where(w => w.Length > 0).ToList();
        if (all.Count == 0 || all.Count(w => common.Contains(w)) * 100 < all.Count * 5) return; // (English songs kept: 9 to 25 in 100 words; Croatian ones under 1)
        int V = em.GetLength(1), T = Math.Min(level.Length, em.GetLength(0));
        bool Letter(int g) { for (int v = 4; v < V; v++) if (em[g, v] > -0.92f) return true; return false; }
        float hintAt = MathF.Log(0.03f);
        int pk = -1, pw = -1; // (the word placed before, in this line or an earlier one)
        for (int k = 0; k < lines.Count; k++)
        {
            if (result[k] is not { } st) continue;
            float quiet = 0;
            {
                int a = Math.Max(0, win[k].f0), b = Math.Min(T - 1, win[k].f1);
                if (b > a) { var span = level[a..(b + 1)].Order().ToArray(); quiet = span[span.Length / 2] * 0.25f; }
            }
            for (int w = 0; w < st.Length; w++)
            {
                if (st[w] is not double s) continue;
                int ppk = pk, ppw = pw; pk = k; pw = w;
                if (!IsSungI(lines[k].Words[w]) || quiet <= 0) continue;
                int fI = (int)Math.Round(s * Fps);
                if (fI >= T) continue;
                // (Never into the word before: not before it's had MinWord, nor before 0.2 s after its last letter.)
                double? prevStart = ppk >= 0 ? result[ppk]![ppw] : null;
                int floor = 0;
                if (prevStart is double ps) floor = Math.Max(floor, (int)Math.Ceiling((ps + MinWord) * Fps));
                if (ppk >= 0 && heardLast[ppk] is { } hl && ppw < hl.Length && hl[ppw] >= 0) floor = Math.Max(floor, hl[ppw] + (int)(0.2 * Fps));
                // (Nor before where the word before was heard to stop: Stress, 2026-12-09, an "I" reached 0.9 s
                // back over the end of the line before.)
                if (ppk >= 0 && ends[ppk] is { } pe0 && pe0[ppw] is double pend) floor = Math.Max(floor, (int)Math.Ceiling(pend * Fps));
                int bound = Math.Max(floor, fI - (int)(SungIBreath * Fps));
                int? onset = null, hint = null, breathFrom = null; int below = 0;
                // (Once the breath is found, where it began is looked for further back, as far as the word before.)
                for (int g = fI - 1; g >= bound || onset != null && g >= floor; g--)
                {
                    if (Letter(g)) break;
                    if (level[g] < quiet)
                    {
                        if (++below == 2) onset = g + 2;
                        if (onset != null) breathFrom = g;
                        continue;
                    }
                    if (onset != null) break; // (the breath's start found)
                    below = 0;
                    if (hint == null && fI - g <= SungIHint * Fps && em[g, aId] > hintAt) hint = g;
                }
                // (A long way back to the breath: one note held, the voice steady all the way, never under half
                // its usual level, or it's something sung before this "I".)
                if (onset is int o && fI - o > Fps)
                {
                    bool steady = true;
                    for (int g = o + 2; g < fI - 2 && steady; g++) if (level[g] < quiet * 2) steady = false;
                    if (!steady) { onset = null; breathFrom = null; }
                }
                int? at = onset ?? hint;
                if (at is not int from || fI - from < 3) continue;
                double ns = Math.Round(from / (double)Fps, 2);
                st[w] = ns;
                // The word before goes out where the breath began (or where this one now starts).
                if (ppk >= 0 && ends[ppk] is { } pe)
                {
                    double cut = breathFrom is int bf && prevStart is double p0 && bf / (double)Fps >= p0 + MinWord ? Math.Round(bf / (double)Fps, 2) : ns;
                    if (pe[ppw] is not double old || old > cut) pe[ppw] = cut;
                }
            }
        }
    }

    // Lyrics with no line times: all their letters placed in order through the whole of what was heard,
    // only to learn roughly where each line starts (each line is then placed again in its own window).
    // Between lines (and before the first, after the last) the singing may be something the text leaves
    // out (a repeated chorus, an ad-lib): there, any letter is allowed at a cost, so it doesn't drag the
    // rest of the text off. Null when there's too much to fit in memory (a very long song).
    static double?[]? RoughTimes(float[,] em, IReadOnlyList<LineIn> lines, Dictionary<char, int> vocab, IReadOnlyList<(double from, double to)>? covered)
    {
        int frames = em.GetLength(0);
        int f0 = 0, f1 = frames;
        if (covered is { Count: > 0 })
        {
            var main = covered.MaxBy(c => c.to - c.from);
            f0 = Math.Max(0, (int)(main.from * Fps)); f1 = Math.Min(frames, (int)(main.to * Fps) + Fps);
        }
        var tok = new List<int>(); var lineOf = new List<int>();
        var firstTok = new int[lines.Count];
        for (int k = 0; k < lines.Count; k++)
        {
            firstTok[k] = -1;
            foreach (var w in lines[k].Words)
                foreach (var id in Letters(w, vocab)) { if (firstTok[k] < 0) firstTok[k] = tok.Count; tok.Add(id); lineOf.Add(k); }
        }
        int S = 2 * tok.Count + 1;
        if (tok.Count == 0 || f1 - f0 < tok.Count || (long)(f1 - f0) * S > 400_000_000) return null;
        var free = new bool[S];
        free[0] = free[S - 1] = true;
        for (int i = 1; i < tok.Count; i++) if (lineOf[i] != lineOf[i - 1]) free[2 * i] = true;
        var path = Viterbi(em, f0, f1, tok, free);
        var times = new double?[lines.Count];
        for (int f = 0; f < path.Length; f++)
        {
            int s = path[f];
            if (s % 2 == 0) continue;
            int i = s / 2, k = lineOf[i];
            if (i == firstTok[k] && times[k] == null) times[k] = Math.Round((f0 + f) / (double)Fps, 2);
        }
        return times;
    }

    // (Checked against people's timing of two songs, with each line looked for 1.5 s early: two
    // words a side took back most of what was lost; three changed nothing more.)
    const int CtxWords = 2;
    // (Half a second of silence: checked on Run Away (a sax after a line, with no stop marked) and the two
    // test songs, which it made a little better; a shorter one changed nothing more, 0.8 s missed it.)
    const double Silence = 0.5;

    // The letters of the words next to line k (dir -1: the last words of the line before; +1: the first of
    // the line after), skipping lines with nothing to sing (headings).
    static List<int> Context(IReadOnlyList<LineIn> lines, int k, int dir, Dictionary<char, int> vocab)
    {
        var res = new List<int>();
        // (Not across a stop: nothing is sung between.)
        if (dir > 0 && lines[k].Stop != null) return res;
        for (int j = k + dir; j >= 0 && j < lines.Count && Math.Abs(j - k) <= 3; j += dir)
        {
            var words = lines[j].Words.Where(w => Letters(w, vocab).Length > 0).ToArray();
            if (words.Length == 0) continue;
            if (dir < 0 && lines[j].Stop != null) break;
            var pick = dir < 0 ? words[Math.Max(0, words.Length - CtxWords)..] : words[..Math.Min(words.Length, CtxWords)];
            foreach (var w in pick) res.AddRange(Letters(w, vocab));
            break;
        }
        return res;
    }

    // CTC forced alignment: the letters in order with blanks between, the likeliest path through frames
    // f0..f1. free: blank states that may also take any letter, at a cost (see RoughTimes). The path starts
    // in a state up to startMax and ends in one from endMin (by default: at the first letter or the blank
    // before it, and at the last or the blank after it). Per frame: its state (odd: letter s / 2; even: a blank).
    static int[] Viterbi(float[,] em, int f0, int f1, List<int> tok, bool[]? free = null, int startMax = 1, int endMin = -1,
        int[]? skipFrom = null, (int state, int before, double perFrame)? early = null, (int state, int after, int endState, int endAfter, double perFrame)? late = null,
        (int state, int before, double perFrame)? early2 = null,
        List<(int state, int before, double perFrame)>? earlies = null, List<(int state, int after, int endState, int endAfter, double perFrame)>? lates = null)
    {
        int T = f1 - f0, S = 2 * tok.Count + 1, V = em.GetLength(1);
        var lab = new int[S];
        for (int s = 0; s < S; s++) lab[s] = s % 2 == 1 ? tok[s / 2] : Blank;
        var skip = new bool[S];
        for (int s = 3; s < S; s += 2) skip[s] = tok[s / 2] != tok[s / 2 - 1];
        const double Neg = -1e30; const double FreeCost = 4.0;
        double[]? anyLetter = null;
        if (free != null)
        {
            anyLetter = new double[T];
            for (int t = 0; t < T; t++)
            {
                double m = Neg;
                for (int v = 4; v < V; v++) m = Math.Max(m, em[f0 + t, v]);
                anyLetter[t] = m - FreeCost;
            }
        }
        double E(int t, int s)
        {
            double v = free != null && free[s] ? Math.Max(em[f0 + t, Blank], anyLetter![t]) : em[f0 + t, lab[s]];
            if (early is var (es, eb, ep) && s >= es && f0 + t < eb) v -= ep * (eb - f0 - t);
            if (early2 is var (es2, eb2, ep2) && s >= es2 && f0 + t < eb2) v -= ep2 * (eb2 - f0 - t);
            if (earlies != null) foreach (var (es3, eb3, ep3) in earlies) if (s >= es3 && f0 + t < eb3) v -= ep3 * (eb3 - f0 - t);
            if (lates != null)
                foreach (var (ls3, la3, le3, lea3, lp3) in lates)
                {
                    if (s < ls3 && f0 + t > la3) v -= lp3 * (f0 + t - la3);
                    if (s < le3 && f0 + t > lea3) v -= lp3 * (f0 + t - lea3);
                }
            // (Late: not started yet, still before state, after that frame costs as much per frame more; and
            // not at the last letter yet, endState, after endAfter.)
            if (late is var (ls, la, le, lea, lp))
            {
                if (s < ls && f0 + t > la) v -= lp * (f0 + t - la);
                if (s < le && f0 + t > lea) v -= lp * (f0 + t - lea);
            }
            return v;
        }
        var dp = new double[S]; var nd = new double[S];
        Array.Fill(dp, Neg);
        for (int s = 0; s <= startMax && s < S; s++) dp[s] = E(0, s);
        var back = new byte[T, S];
        for (int t = 1; t < T; t++)
        {
            for (int s = 0; s < S; s++)
            {
                double best = dp[s]; byte b = 0;
                if (s >= 1 && dp[s - 1] > best) { best = dp[s - 1]; b = 1; }
                if (s >= 2 && skip[s] && dp[s - 2] > best) { best = dp[s - 2]; b = 2; }
                if (skipFrom != null && skipFrom[s] >= 0 && dp[skipFrom[s]] > best) { best = dp[skipFrom[s]]; b = (byte)(s - skipFrom[s]); }
                back[t, s] = b;
                nd[s] = best + E(t, s);
            }
            (dp, nd) = (nd, dp);
        }
        int cur = S - 1;
        for (int s = Math.Max(0, endMin < 0 ? S - 2 : endMin); s < S; s++) if (dp[s] > dp[cur]) cur = s;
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
        var sounds = Sounds(x);
        Parallel.For(0, (int)n, i =>
        {
            double c = i * ratio, sum = 0, wsum = 0;
            int j0 = (int)Math.Ceiling(c - halfW), j1 = (int)Math.Floor(c + halfW);
            if (!AnySound(sounds, j0, j1 + 1)) return; // (silence stays silence)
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
    // telnes.exe --ai-check <song.wav> <lines.json> <out.json> [--no-separate] [--picture] [--omni]
    // lines.json: {"lines":[{"t":12.3,"words":["..."]}]}. Writes the starts and the time each step took.
    public static int RunCheck(string[] args)
    {
        try
        {
            // (A run kept by SaveReplay: <song>.voice.bin and its .lines.json, placed again.)
            bool replay = args[0].EndsWith(".voice.bin", StringComparison.OrdinalIgnoreCase);
            var (l, r, rate) = replay ? ([], [], 16000) : ReadWav(args[0]);
            using var doc = JsonDocument.Parse(File.ReadAllText(args[1]));
            var lines = ToNoteTimes(ByShownTiming(doc.RootElement.GetProperty("lines").EnumerateArray().Select(ReadLine).ToList(), false)); // (as asked from the app)
            var seconds = new Dictionary<string, double>();
            // --cache: what was heard is kept next to the song (<song>.voice.bin), so placing the words
            // can be tried again in a moment.
            string model = args.Contains("--omni") ? Omni : Mms;
            string cache = Path.ChangeExtension(Path.GetFullPath(args[0]), (args.Contains("--no-separate") ? ".plain" : "") + (model == Omni ? ".omni" : "") + ".voice.bin");
            Voice voice;
            List<(double from, double to)>? covered = null;
            double length = l.Length / (double)rate;
            if (replay)
            {
                voice = ReadVoice(args[0]);
                if (doc.RootElement.TryGetProperty("heard", out var h)) covered = h.EnumerateArray().Select(x => (x[0].GetDouble(), x[1].GetDouble())).ToList();
                length = doc.RootElement.TryGetProperty("length", out var n) ? n.GetDouble() : 0;
            }
            else if (args.Contains("--cache") && File.Exists(cache) && ReadVoice(cache) is var was && was.Knows(ExtraFor(model, lines))) voice = was;
            else
            {
                voice = Listen(l, r, rate, !args.Contains("--no-separate"), seconds, model: model, extra: ExtraFor(model, lines));
                if (args.Contains("--cache")) WriteVoice(cache, voice);
            }
            var res = Place(voice, lines, covered, length, seconds);
            if (args.Contains("--picture")) AiPicture.Save(voice, res, Path.GetDirectoryName(Path.GetFullPath(args[2]))!, Path.GetFileNameWithoutExtension(args[2]));
            File.WriteAllText(args[2], JsonSerializer.Serialize(new { res.Device, res.Separated, res.Seconds, PlacedAgain, res.Shift, res.Starts, res.Ends, res.Letters, res.Lines }));
            return 0;
        }
        catch (Exception e)
        {
            try { File.WriteAllText(args.Length > 2 ? args[2] : "ai-check-error.txt", JsonSerializer.Serialize(new { error = e.GetType().Name + ": " + e.Message })); } catch { }
            return 1;
        }
    }

    /// <summary>Keeps a run so it can be placed again on this PC (the check, given the .voice.bin): what
    /// the AI heard (how likely each letter is, how loud the voice is: no sound), and the lines it was
    /// given with the stretches heard. Only while pictures are wanted (see AiPicture).</summary>
    public static void SaveReplay(string run, Voice v, IReadOnlyList<LineIn> lines, IReadOnlyList<(double from, double to)> heard, double length)
    {
        WriteVoice(run + ".voice.bin", v);
        File.WriteAllText(run + ".lines.json", JsonSerializer.Serialize(new
        {
            lines = lines.Select(l => new { t = l.T, words = l.Words, stop = l.Stop, fix = l.Fix, was = l.Was, wasEnd = l.WasEnd, word = l.Word, at = l.At,
                wordFixes = l.WordFixes?.Select(x => new { word = x.Word, fix = x.Fix, was = x.Was, wasEnd = x.WasEnd, start = x.Start }), lineFix = l.LineFix, start = l.Start,
                shown = l.Shown, shownEnd = l.ShownEnd }),
            heard = heard.Select(h => new[] { h.from, h.to }),
            length,
        }));
    }

    internal static void WriteVoice(string path, Voice v)
    {
        using var bw = new BinaryWriter(File.Create(path));
        int T = v.Letters.GetLength(0), V = v.Letters.GetLength(1);
        bw.Write(T); bw.Write(V); bw.Write(v.Separated); bw.Write(v.Device);
        for (int t = 0; t < T; t++) for (int k = 0; k < V; k++) bw.Write(v.Letters[t, k]);
        bw.Write(v.Level.Length); foreach (var x in v.Level) bw.Write(x);
        bw.Write(v.Model);
        if (v.Extra.Length > 0) bw.Write(v.Extra); // (a song in another script only)
    }

    internal static Voice ReadVoice(string path)
    {
        using var br = new BinaryReader(File.OpenRead(path));
        int T = br.ReadInt32(), V = br.ReadInt32(); bool sep = br.ReadBoolean(); string dev = br.ReadString();
        var em = new float[T, V];
        for (int t = 0; t < T; t++) for (int k = 0; k < V; k++) em[t, k] = br.ReadSingle();
        var level = new float[br.ReadInt32()];
        for (int i = 0; i < level.Length; i++) level[i] = br.ReadSingle();
        // (Kept before there was a choice of model: MMS's.)
        var model = br.BaseStream.Position < br.BaseStream.Length ? ModelOf(br.ReadString()) : Mms;
        var extra = br.BaseStream.Position < br.BaseStream.Length ? br.ReadString() : "";
        return new Voice { Samples = [], Letters = em, Level = level, Separated = sep, Device = dev, Model = model, Extra = extra };
    }

    internal static (float[] l, float[] r, int rate) ReadWav(string path)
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
