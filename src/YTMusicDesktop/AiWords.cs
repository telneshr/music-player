using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using Whisper.net;
using Whisper.net.LibraryLoader;

namespace YTMusicDesktop;

/// <summary>
/// Writing down a song's words by AI, for a song no source has lyrics for (a test). Whisper (OpenAI's
/// speech-to-text model, large-v3-turbo, run by whisper.cpp on this PC's graphics card) listens to the
/// song's vocals and writes what it hears, a line at a time; extra words from the person (names, made-up
/// words it got wrong) can be given to it as a hint. The lines then go to AiTiming, like LRCLIB's, for
/// each word's timing. Nothing leaves this PC; what Whisper writes is never logged.
/// </summary>
public static class AiWords
{
    public const string ModelFile = "ggml-large-v3-turbo-q8_0.bin";
    public static bool Present() => File.Exists(Path.Combine(AiTiming.ModelsDir, ModelFile));

    /// <summary>A line Whisper heard: when it starts and ends (seconds) and its words.</summary>
    public sealed record Line(double Start, double End, string Text);

    const int MaxLineWords = 9; // longer pieces are split (at a comma, or in two), as lyrics' lines are
    public const int MaxHintChars = 600; // (Whisper reads about 200 tokens of hint)

    static readonly Regex Noise = new(@"\[[^\]]*\]|\([^)]*\)|[♪♫*]", RegexOptions.Compiled);

    /// <summary>
    /// Listens to <paramref name="voice"/> (16 kHz mono) and writes its lines. <paramref name="level"/>:
    /// how loud the voice is every 20 ms (AiTiming.Voice.Level); a stretch with no voice in it is a line
    /// Whisper made up (it does, on music), and goes.
    /// </summary>
    public static async Task<(List<Line> lines, string language)> Write(float[] voice, float[] level, string? hint, CancellationToken ct = default)
    {
        // (Windows also offers Vulkan through Direct3D 12, "Dozen": much slower than the card's own driver.)
        Environment.SetEnvironmentVariable("VK_LOADER_DRIVERS_DISABLE", "*dzn*");
        RuntimeOptions.RuntimeLibraryOrder = [RuntimeLibrary.Vulkan, RuntimeLibrary.Cpu];
        using var factory = WhisperFactory.FromPath(Path.Combine(AiTiming.ModelsDir, ModelFile));
        var b = factory.CreateBuilder()
            .WithLanguageDetection()
            .WithTemperature(0f)
            .WithNoSpeechThreshold(0.6f)
            .WithProbabilities()
            .WithTokenTimestamps();
        hint = (hint ?? "").Trim();
        if (hint.Length > MaxHintChars) hint = hint[..MaxHintChars];
        if (hint.Length > 0) b = b.WithPrompt(hint);
        using var proc = b.Build();

        // How loud singing is in this song: the louder half of the frames' levels, their middle.
        var sorted = level.Where(v => v > 1e-5f).Order().ToArray();
        float sung = sorted.Length > 0 ? sorted[sorted.Length * 3 / 4] : 0;

        var lines = new List<Line>();
        string language = "";
        var recent = new List<string>();
        await foreach (var seg in proc.ProcessAsync(voice, ct))
        {
            if (seg.Language is { Length: > 0 } lang) language = lang;
            var text = Noise.Replace(seg.Text ?? "", " ");
            text = Regex.Replace(text, @"\s+", " ").Trim();
            if (text.Length == 0 || !text.Any(char.IsLetter)) continue;
            double s = seg.Start.TotalSeconds, e = seg.End.TotalSeconds;
            if (e <= s || seg.Probability < 0.2f) continue;
            // A line with no voice under it is made up.
            int f0 = Math.Clamp((int)(s * 50), 0, level.Length), f1 = Math.Clamp((int)(e * 50), f0, level.Length);
            double mean = 0;
            for (int f = f0; f < f1; f++) mean += level[f];
            mean = f1 > f0 ? mean / (f1 - f0) : 0;
            if (sung > 0 && mean < sung * 0.15) continue;
            // The same line over and over, more than four times, is Whisper stuck in a loop.
            var key = new string(text.ToLowerInvariant().Where(char.IsLetter).ToArray());
            if (recent.Count >= 4 && recent.TakeLast(4).All(r => r == key)) continue;
            recent.Add(key);
            foreach (var part in Split(seg, text)) lines.Add(part);
        }
        return (lines, language);
    }

    // A piece Whisper heard as one, cut into lyric-sized lines: at a comma or full stop near the middle,
    // else in two; each part's start from Whisper's own word times (when it gave them).
    static IEnumerable<Line> Split(SegmentData seg, string text)
    {
        double s = seg.Start.TotalSeconds, e = seg.End.TotalSeconds;
        var words = text.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (words.Length <= MaxLineWords) { yield return new Line(s, e, text); yield break; }
        // Word starts, from the tokens (a token starting with a space starts a word).
        var starts = new List<double>();
        foreach (var t in seg.Tokens ?? [])
        {
            var tt = t.Text ?? "";
            if (tt.StartsWith("[_") || tt.StartsWith("<|")) continue;
            if (starts.Count == 0 || tt.StartsWith(' ')) starts.Add(t.Start / 100.0);
        }
        bool timed = starts.Count == words.Length;
        var parts = new List<(int from, int to)>();
        void Cut(int a, int z)
        {
            if (z - a <= MaxLineWords) { parts.Add((a, z)); return; }
            int mid = (a + z) / 2, best = -1;
            for (int d = 0; d <= (z - a) / 3 && best < 0; d++)
                foreach (int i in new[] { mid - d, mid + d })
                    if (i > a && i < z && Regex.IsMatch(words[i - 1], @"[,.;!?]$")) { best = i; break; }
            int cut = best > 0 ? best : mid;
            Cut(a, cut); Cut(cut, z);
        }
        Cut(0, words.Length);
        for (int k = 0; k < parts.Count; k++)
        {
            var (a, z) = parts[k];
            double ps = timed ? Math.Max(s, starts[a]) : s + (e - s) * a / words.Length;
            double pe = k + 1 < parts.Count ? (timed ? starts[parts[k + 1].from] : s + (e - s) * z / words.Length) : e;
            yield return new Line(Math.Round(ps, 2), Math.Round(Math.Max(pe, ps + 0.1), 2), string.Join(' ', words[a..z]));
        }
    }

    // ---------- the check from the command line (no window) ----------
    // telnes.exe --ai-write <song.wav> <out.json> [hint words]
    // Writes the lines heard (with their timing, as the app would get it) and the time each step took.
    public static int RunCheck(string[] args)
    {
        try
        {
            var (l, r, rate) = AiTiming.ReadWav(args[0]);
            var seconds = new Dictionary<string, double>();
            var voice = AiTiming.Listen(l, r, rate, true, seconds);
            var clock = System.Diagnostics.Stopwatch.StartNew();
            var (lines, language) = Task.Run(() => Write(voice.Samples, voice.Level, args.Length > 2 ? string.Join(" ", args[2..]) : null)).GetAwaiter().GetResult(); // (off the window thread: waiting on it there would lock)
            seconds["write words"] = Math.Round(clock.Elapsed.TotalSeconds, 2);
            var timed = Latin(lines)
                ? Time(voice, lines, null, l.Length / (double)rate, seconds)
                : null;
            File.WriteAllText(args[1], System.Text.Json.JsonSerializer.Serialize(new
            {
                Language = language, Runtime = RuntimeOptions.LoadedLibrary?.ToString(), Seconds = seconds,
                Lines = lines.Select(x => new { t = x.Start, end = x.End, text = x.Text }), Starts = timed?.Starts, Ends = timed?.Ends,
            }));
            return 0;
        }
        catch (Exception e)
        {
            try { File.WriteAllText(args.Length > 1 ? args[1] : "ai-write-error.txt", System.Text.Json.JsonSerializer.Serialize(new { error = e.GetType().Name + ": " + e.Message })); } catch { }
            return 1;
        }
    }

    /// <summary>Times the words Whisper wrote: placed through the whole song like lyrics with no line
    /// times (better than Whisper's own line times, checked on two songs), else from Whisper's times.</summary>
    public static AiTiming.Result Time(AiTiming.Voice voice, List<Line> lines, IReadOnlyList<(double from, double to)>? heard, double length, Dictionary<string, double> seconds)
    {
        string[] Words(Line x) => x.Text.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        var res = AiTiming.Place(voice, lines.Select(x => new AiTiming.LineIn(null, Words(x))).ToList(), heard, length, seconds);
        if (res.Starts.Any(s => s != null)) return res;
        return AiTiming.Place(voice, lines.Select(x => new AiTiming.LineIn(x.Start, Words(x))).ToList(), heard, length, seconds);
    }

    /// <summary>Whether the text is in Latin letters (what the timing model knows), like the lyrics' check.</summary>
    public static bool Latin(IEnumerable<Line> lines)
    {
        var all = string.Concat(lines.Select(l => l.Text)).Normalize(NormalizationForm.FormD).ToLowerInvariant().Where(c => !char.IsWhiteSpace(c)).ToArray();
        return all.Length > 0 && all.Count(c => c is >= 'a' and <= 'z') >= all.Length * 0.6;
    }
}
