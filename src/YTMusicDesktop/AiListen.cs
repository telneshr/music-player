using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;

namespace YTMusicDesktop;

/// <summary>
/// Timing a song's words by AI, from the interface's ask to its answer. The interface sends the song's
/// video and LRCLIB's lines; the YouTube page then passes that song's sound here as it plays (see
/// player-bridge.js), keyed by where in the song it is; once every line's stretch has been heard (or the
/// song is left part-heard), AiTiming times the words and the interface gets when each word starts.
/// The sound is held in memory only, for one song, and let go once timed: never saved or sent anywhere.
/// The automatic timing waits while a game runs (or anything full screen); asked from the menu, it doesn't.
/// </summary>
sealed class AiListen
{
    readonly Action<string> toUi, toPlayer, log;
    readonly Func<bool> gameRunning;
    readonly SemaphoreSlim one = new(1, 1); // the models, one song at a time
    Job? job;

    sealed class Job
    {
        public required string Video, Key;
        public required bool Auto;
        public required List<AiTiming.LineIn> Lines;
        public required List<(double from, double to)> Needed;
        public double Length;
        public int Rate;
        public float[] L = [], R = [];
        public readonly List<(double from, double to)> Heard = [];
    }

    public AiListen(Action<string> toUi, Action<string> toPlayer, Action<string> log, Func<bool> gameRunning)
    {
        this.toUi = toUi; this.toPlayer = toPlayer; this.log = log; this.gameRunning = gameRunning;
    }

    void Say(string key, string state, bool auto) => toUi(JsonSerializer.Serialize(new { type = "aiStatus", key, state, auto }));
    void Listen(string video) => toPlayer(JsonSerializer.Serialize(new { cmd = "aiListen", value = 0, id = video }));

    /// <summary>The interface asks: {video, key, length, lines:[{t, words}]}.</summary>
    public void Ask(string json, bool auto)
    {
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        var video = root.GetProperty("video").GetString() ?? "";
        var key = root.GetProperty("key").GetString() ?? "";
        if (video.Length is < 6 or > 20 || key.Length == 0) return;
        if (!AiTiming.ModelsPresent().aligner) { Say(key, "missing", auto); return; }
        var lines = root.GetProperty("lines").EnumerateArray().Select(e => new AiTiming.LineIn(
            e.TryGetProperty("t", out var t) && t.ValueKind == JsonValueKind.Number ? t.GetDouble() : null,
            e.GetProperty("words").EnumerateArray().Select(w => w.GetString() ?? "").ToArray())).ToList();
        if (job != null && job.Video == video && job.Key == key) { if (!auto) Say(key, "listening", false); return; }
        if (job != null) Finish(job); // (the one before, with what was heard of it)
        var length = root.TryGetProperty("length", out var l) && l.ValueKind == JsonValueKind.Number ? l.GetDouble() : 0;
        job = new Job { Video = video, Key = key, Auto = auto, Lines = lines, Needed = AiTiming.Windows(lines, length), Length = length };
        log($"ai listening ({(auto ? "auto" : "asked")}, {lines.Count} lines)"); // (no lyrics, no title)
        Listen(video);
        if (!auto) Say(key, "listening", false);
    }

    /// <summary>A few seconds of the song: {id, at, rate, data} (16-bit stereo, base64).</summary>
    public void AddAudio(string json)
    {
        var j = job;
        if (j == null) return;
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        if (root.GetProperty("id").GetString() != j.Video) return;
        double at = root.GetProperty("at").GetDouble();
        int rate = root.GetProperty("rate").GetInt32();
        var bytes = Convert.FromBase64String(root.GetProperty("data").GetString() ?? "");
        if (rate is < 8000 or > 192000 || at < 0 || bytes.Length < 4) return;
        if (j.Rate != rate)
        {
            // (A new sound card rate: what was heard at the old one goes.)
            double len = Math.Max(j.Length, j.Needed.Count > 0 ? j.Needed[^1].to : 0) + 15;
            if (len > 1200) return; // (twenty minutes at most: no song this long is worth the memory)
            j.Rate = rate; j.L = new float[(int)(len * rate)]; j.R = new float[j.L.Length]; j.Heard.Clear();
        }
        int frames = bytes.Length / 4, start = (int)Math.Round(at * rate);
        var pcm = MemoryMarshal.Cast<byte, short>(bytes);
        int n = Math.Min(frames, j.L.Length - start);
        if (n <= 0) return;
        for (int i = 0; i < n; i++) { j.L[start + i] = pcm[2 * i] / 32768f; j.R[start + i] = pcm[2 * i + 1] / 32768f; }
        AddRange(j.Heard, (at, at + n / (double)rate));
        if (j.Needed.All(w => j.Heard.Any(h => h.from <= w.from + 0.05 && h.to >= w.to - 0.05))) Finish(j);
    }

    /// <summary>The page's state: another song means the one listened to is over.</summary>
    public void OnSong(string video)
    {
        var j = job;
        if (j != null && video.Length > 0 && video != j.Video) Finish(j);
    }

    /// <summary>The page can't give its sound (it's been turned off there).</summary>
    public void NoSound()
    {
        var j = job;
        if (j == null) return;
        job = null;
        Say(j.Key, "failed", j.Auto);
    }

    // Pieces closer than this count as one stretch heard: the page re-reads the player's clock now and
    // then (after a stall, or as it drifts), and the gap that leaves is silence too short to matter.
    const double Join = 0.35;

    static void AddRange(List<(double from, double to)> list, (double from, double to) r)
    {
        list.Add(r);
        list.Sort((a, b) => a.from.CompareTo(b.from));
        for (int i = list.Count - 1; i > 0; i--)
            if (list[i].from <= list[i - 1].to + Join)
            {
                list[i - 1] = (list[i - 1].from, Math.Max(list[i - 1].to, list[i].to));
                list.RemoveAt(i);
            }
    }

    void Finish(Job j)
    {
        if (job == j) { job = null; Listen(""); }
        bool any = j.Rate > 0 && j.Needed.Any(w => j.Heard.Any(h => h.from <= w.from + 0.05 && h.to >= w.to - 0.05));
        if (!any) { log("ai: not enough heard"); if (!j.Auto) Say(j.Key, "partly", false); return; }
        _ = Task.Run(() => Run(j));
    }

    async Task Run(Job j)
    {
        await one.WaitAsync();
        try
        {
            Thread.CurrentThread.Priority = ThreadPriority.BelowNormal;
            if (j.Auto) while (gameRunning()) await Task.Delay(TimeSpan.FromSeconds(20));
            // Nothing heard (the sound off): no use timing silence.
            double sum = 0; long count = 0;
            foreach (var (from, to) in j.Heard)
                for (long i = (long)(from * j.Rate); i < Math.Min(j.L.Length, (long)(to * j.Rate)); i += 7) { sum += j.L[i] * j.L[i] + j.R[i] * j.R[i]; count += 2; }
            if (count == 0 || Math.Sqrt(sum / count) < 1e-4) { Say(j.Key, "silent", j.Auto); return; }
            var heard = j.Heard.ToList();
            var res = AiTiming.Time(j.L, j.R, j.Rate, j.Lines, heard, length: j.Length);
            j.L = []; j.R = []; // (the sound goes now)
            bool partly = j.Needed.Any(w => !heard.Any(h => h.from <= w.from + 0.05 && h.to >= w.to - 0.05));
            log($"ai timed on {res.Device}, vocals {(res.Separated ? "separated" : "not separated")}, " + string.Join(", ", res.Seconds.Select(kv => $"{kv.Key} {kv.Value:0.0} s")));
            log($"ai: {res.Starts.Count(s => s != null)} of {j.Needed.Count} lines timed, heard in {heard.Count} stretch(es)"); // (counts only)
            toUi(JsonSerializer.Serialize(new { type = "aiTimed", key = j.Key, auto = j.Auto, partly, starts = res.Starts }));
        }
        catch (Exception e)
        {
            log("ai failed: " + e.GetType().Name);
            Say(j.Key, "failed", j.Auto);
        }
        finally
        {
            j.L = []; j.R = [];
            one.Release();
        }
    }

    // ---------- a full-screen program (a game, a film, a presentation) ----------
    [DllImport("shell32.dll")]
    static extern int SHQueryUserNotificationState(out int state);

    /// <summary>Windows says something runs full screen (Direct3D, or "busy"/presentation mode).</summary>
    public static bool FullScreenNow()
    {
        try { return SHQueryUserNotificationState(out var s) == 0 && s is 2 or 3 or 4; }
        catch { return false; }
    }
}
