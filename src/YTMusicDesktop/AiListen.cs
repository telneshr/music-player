using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;

namespace YTMusicDesktop;

/// <summary>
/// Timing a song's words by AI (or writing them down, for a song with no lyrics), from the interface's
/// ask to its answer. The interface sends the song's video and LRCLIB's lines; the YouTube page then
/// passes that song's sound here as it plays (see player-bridge.js), keyed by where in the song it is;
/// once every line's stretch has been heard (or the song is left part-heard), AiTiming times the words
/// and the interface gets when each word starts.
/// The sound is held in memory only, never saved or sent anywhere. What the AI heard of the last song
/// it worked on (the vocals, and the letters it heard in them) is kept a while, so asking again (with
/// extra words, say) needn't play the song again: until another song is heard, or 15 minutes. The
/// letters it heard (how likely each letter is, every 20 ms, and how loud the voice is: no sound) are
/// also kept on this PC for the last songs it heard (see Heard), so timing a song again needs no
/// listening after the app was closed either. Asked again with lines marked and nothing of the song
/// kept, only the lines marked are listened to: the song moves to them and plays.
/// The automatic timing waits while a game runs (or anything full screen); asked from the menu, it doesn't.
/// </summary>
sealed class AiListen
{
    readonly Action<string> toUi, toPlayer, log;
    readonly Action<Action> toUiThread;
    readonly Func<bool> gameRunning;
    readonly SemaphoreSlim one = new(1, 1); // the models, one song at a time
    Job? job;
    Kept? kept;
    readonly List<Ask_> running = []; // (asks being worked on or waiting their turn: Stop reaches them)
    static readonly TimeSpan KeptFor = TimeSpan.FromMinutes(15);

    /// <summary>What's wanted of a song: its lines timed, or (Lines null) its words written down.</summary>
    sealed class Ask_
    {
        public required string Video, Key;
        public required bool Auto;
        public List<AiTiming.LineIn>? Lines;
        public string? Hint;
        /// <summary>Some of the song's lyrics shown (for a song that has some), for Whisper to see; never logged.</summary>
        public string? Known;
        /// <summary>A note the person wrote about the timing (marking lines timed wrong): kept with the run, never logged.</summary>
        public string? Note;
        /// <summary>The song's title, only for naming its picture (see AiPicture).</summary>
        public string Title = "";
        public required List<(double from, double to)> Needed;
        public double Length;
        /// <summary>Stopped by the person: nothing more is done for it, and its answer is dropped.</summary>
        public volatile bool Stopped;
        public bool Whole => Lines == null || Lines.All(l => l.T == null);
        /// <summary>Only some lines are wanted (lines marked): the song is moved to each in turn.</summary>
        public bool Jump;
        /// <summary>Asked again with nothing marked: heard again, not from what was heard before (which
        /// would give the very same timing).</summary>
        public bool Fresh;
        /// <summary>Lines marked "Just time it again": their stretches are heard again (what was heard
        /// before would give the same timing), then put in place of the old in what was kept (Base).</summary>
        public bool Again;
        public Kept? Base;
        /// <summary>Timed by ElevenLabs instead (the person's pick for this song): what is sent to it.</summary>
        public AiCloud.Send? Cloud;
        /// <summary>The model that hears the letters (the person's pick in Settings, see AiTiming.Mms).</summary>
        public string Model = AiTiming.Mms;
    }

    sealed class Job
    {
        public required Ask_ Want;
        public int Rate;
        public float[] L = [], R = [];
        public bool Ending; // (the song is over: its last pieces are awaited)
        public readonly List<(double from, double to)> Heard = [];
        public double JumpedTo = -1; // (where the song was last moved to)
    }

    sealed record Kept(string Video, AiTiming.Voice Voice, List<(double from, double to)> Heard, DateTime At);

    readonly Func<string?> elevenKey;

    public AiListen(Action<string> toUi, Action<string> toPlayer, Action<string> log, Func<bool> gameRunning, Action<Action> toUiThread, Func<string?> elevenKey)
    {
        this.toUi = toUi; this.toPlayer = toPlayer; this.log = log; this.gameRunning = gameRunning; this.toUiThread = toUiThread; this.elevenKey = elevenKey;
    }

    void Say(string key, string state, bool auto) => toUi(JsonSerializer.Serialize(new { type = "aiStatus", key, state, auto }));
    void Listen(string video) => toPlayer(JsonSerializer.Serialize(new { cmd = "aiListen", value = 0, id = video }));

    // (Listening to lines marked, the song is moved to each stretch, and the player can land a little after
    // where it was sent: a stretch heard from up to Landing after its start counts, as a second or two
    // around each line is heard anyway. Missing that, it was listened for until the song ended.)
    static bool Covers(List<(double from, double to)> heard, (double from, double to) w, bool jump = false) => heard.Any(h => h.from <= w.from + (jump ? Landing : 0.05) && h.to >= w.to - 0.05);
    const double Landing = 1.0;
    // Some of the stretch heard (at least a second of it): enough to time what's in it.
    static bool Some(List<(double from, double to)> heard, (double from, double to) w) => heard.Any(h => Math.Min(h.to, w.to) - Math.Max(h.from, w.from) >= 1.0);

    static string? NoteOf(JsonElement root) =>
        root.TryGetProperty("note", out var n) && n.ValueKind == JsonValueKind.String && n.GetString() is { Length: > 0 } s ? (s.Length > 400 ? s[..400] : s) : null;

    static string TitleOf(JsonElement root) =>
        root.TryGetProperty("title", out var t) && t.ValueKind == JsonValueKind.String ? t.GetString() ?? "" : "";

    /// <summary>The interface asks for a song's words to be timed: {video, key, length, lines:[{t, words}]}.</summary>
    public void Ask(string json, bool auto)
    {
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        var video = root.GetProperty("video").GetString() ?? "";
        var key = root.GetProperty("key").GetString() ?? "";
        if (video.Length is < 6 or > 20 || key.Length == 0) return;
        var model = AiTiming.ModelOf(root.TryGetProperty("model", out var md) && md.ValueKind == JsonValueKind.String ? md.GetString() : null);
        if (!AiTiming.ModelsPresent(model).aligner) { Say(key, "missing", auto); return; }
        var lines = root.GetProperty("lines").EnumerateArray().Select(AiTiming.ReadLine).ToList();
        var length = root.TryGetProperty("length", out var l) && l.ValueKind == JsonValueKind.Number ? l.GetDouble() : 0;
        lines = AiTiming.ByShownTiming(lines, auto);
        var needed = AiTiming.Windows(lines, length);
        if (needed.Count == 0) { if (!auto) Say(key, "failed", false); return; }
        // Asked again with lines marked: only theirs need hearing (with a little around each, as the AI
        // may find a line a second or so off LRCLIB's time); the other lines keep their timing.
        var marked = auto ? [] : Enumerable.Range(0, lines.Count).Where(k => lines[k].Fix != null)
            .Select(k => AiTiming.Window(lines, k, length)).OfType<(double from, double to)>().ToList();
        // (Timed by ElevenLabs: the whole song is heard again, fresh, and sent; lines marked don't matter to it.)
        AiCloud.Send? cloud = auto || !root.TryGetProperty("cloud", out var c) || c.ValueKind != JsonValueKind.String ? null
            : c.GetString() switch { "vocals" => AiCloud.Send.Vocals, "song" => AiCloud.Send.Song, "isolated" => AiCloud.Send.Isolated, _ => null };
        if (cloud != null) marked.Clear();
        bool some = marked.Count > 0;
        bool again = some && lines.Any(x => x.AnyWrong("again"));
        if (some)
        {
            var near = new List<(double from, double to)>();
            foreach (var (from, to) in marked) AddRange(near, (Math.Max(0, from - Around), length > 0 ? Math.Min(length, to + Around) : to + Around));
            needed = near;
        }
        // (The song's last seconds may never come: they're needed only as far as they can be heard.)
        needed = needed.Select(w => AiTiming.Hearable(w, length)).ToList();
        Start(new Ask_ { Video = video, Key = key, Auto = auto, Lines = lines, Needed = needed, Length = length, Title = TitleOf(root), Note = NoteOf(root), Jump = some, Fresh = !auto && !some, Again = again, Cloud = cloud, Model = model });
    }

    /// <summary>The interface asks for a song's words to be written down (it has no lyrics):
    /// {video, key, length, hint}. Never automatic.</summary>
    public void AskWrite(string json)
    {
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        var video = root.GetProperty("video").GetString() ?? "";
        var key = root.GetProperty("key").GetString() ?? "";
        if (video.Length is < 6 or > 20 || key.Length == 0) return;
        if (!AiTiming.ModelsPresent().aligner || !AiWords.Present()) { Say(key, "missing", false); return; }
        var length = root.TryGetProperty("length", out var l) && l.ValueKind == JsonValueKind.Number ? l.GetDouble() : 0;
        var hint = root.TryGetProperty("hint", out var h) && h.ValueKind == JsonValueKind.String ? h.GetString() : null;
        var known = root.TryGetProperty("known", out var kn) && kn.ValueKind == JsonValueKind.String ? kn.GetString() : null;
        var needed = AiTiming.Windows([new AiTiming.LineIn(null, [])], length);
        if (needed.Count == 0) { Say(key, "failed", false); return; }
        Start(new Ask_ { Video = video, Key = key, Auto = false, Hint = hint, Known = known, Needed = needed, Length = length, Title = TitleOf(root) });
    }

    void Start(Ask_ want)
    {
        // Heard already (asked again): no need to play it again.
        var k = kept;
        if (k != null && (DateTime.Now - k.At > KeptFor || (want.Fresh && k.Video == want.Video))) kept = k = null;
        // (Heard by the other model: its letters aren't this one's, so the song is heard again.)
        if (k != null && k.Video == want.Video && k.Voice.Model != want.Model) kept = k = null;
        // (Heard before the app was closed: what it heard is on this PC. Writing words needs the sound.)
        if (!want.Fresh && (k == null || k.Video != want.Video) && want.Lines != null && Heard.Load(want.Video) is var (voice, heardThen) && voice.Model == want.Model)
        {
            kept = k = new Kept(want.Video, voice, heardThen, DateTime.Now);
            var mine = k;
            _ = Task.Delay(KeptFor).ContinueWith(_ => { if (kept == mine) kept = null; });
        }
        log($"ai: asked, {want.Needed.Count} stretch(es) wanted{(want.Jump ? " (lines marked)" : "")}, kept: {(k == null ? "none" : k.Video != want.Video ? "another song" : k.Heard.Count + " stretch(es) heard")}");
        // What was asked of each line marked: numbers and the names of the fixes only, never words.
        var asked = want.Lines ?? [];
        for (int i = 0; i < asked.Count; i++)
            if (asked[i] is { Fix: { Length: > 0 } fx } l)
                log($"ai: line {i + 1} marked {string.Join("+", fx)}{(l.Was is double w ? $" from {w:0.00}" : "")}{(l.Start is double s ? $" to {s:0.00}" : "")}"
                    + string.Concat((l.WordFixes ?? []).Select(x => $", word {x.Word + 1} {string.Join("+", x.Fix)} from {x.Was:0.00}{(x.Start is double xs ? $" to {xs:0.00}" : "")}"))
                    + (l.WordFixes == null && l.Word is int lw ? $" (word {lw + 1})" : ""));
        // (Lines marked to be timed again: heard again, and what was heard before is kept to put them in.)
        if (want.Again && k != null && k.Video == want.Video) { want.Base = k; log("ai: lines marked to time again, so they're heard again"); }
        else if (k != null && k.Video == want.Video && want.Needed.All(w => Covers(k.Heard, w, want.Jump)) && (want.Lines != null || k.Voice.Samples.Length > 0))
        {
            log($"ai: {(want.Lines == null ? "writing" : "timing")} again from what was heard");
            Say(want.Key, "working", want.Auto);
            Go(want, k, null);
            return;
        }
        if (job != null && job.Want.Video == want.Video && job.Want.Key == want.Key && (job.Want.Lines == null) == (want.Lines == null))
        {
            if (want.Lines == null) { job.Want.Hint = want.Hint; job.Want.Known = want.Known; }
            Say(want.Key, want.Whole ? "listeningWhole" : "listening", want.Auto);
            return;
        }
        if (job != null) Finish(job); // (the one before, with what was heard of it)
        job = new Job { Want = want };
        log($"ai listening ({(want.Auto ? "auto" : "asked")}, {(want.Lines == null ? "to write the words" : want.Lines.Count + " lines")}{(want.Jump ? ", " + want.Needed.Count + " stretch(es) only" : "")})"); // (no lyrics, no title)
        Listen(want.Video);
        Say(want.Key, want.Jump ? "listeningLines" : want.Whole ? "listeningWhole" : "listening", want.Auto); // (the page shows it while it lasts; a toast only when asked)
        if (want.Jump) JumpTo(job, -1);
    }

    /// <summary>A few seconds of the song: {id, at, rate, data} (16-bit stereo, base64).</summary>
    public void AddAudio(string json)
    {
        var j = job;
        if (j == null) return;
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        if (root.GetProperty("id").GetString() != j.Want.Video) return;
        double at = root.GetProperty("at").GetDouble();
        int rate = root.GetProperty("rate").GetInt32();
        var bytes = Convert.FromBase64String(root.GetProperty("data").GetString() ?? "");
        if (rate is < 8000 or > 192000 || at < 0 || bytes.Length < 4) return;
        if (j.Rate != rate)
        {
            // (A new sound card rate: what was heard at the old one goes.)
            double len = Math.Max(j.Want.Length, j.Want.Needed.Count > 0 ? j.Want.Needed[^1].to : 0) + 15;
            if (len > 1200) return; // (twenty minutes at most: no song this long is worth the memory)
            j.Rate = rate; j.L = new float[(int)(len * rate)]; j.R = new float[j.L.Length]; j.Heard.Clear();
        }
        int frames = bytes.Length / 4, start = (int)Math.Round(at * rate);
        var pcm = MemoryMarshal.Cast<byte, short>(bytes);
        int n = Math.Min(frames, j.L.Length - start);
        if (n <= 0) return;
        for (int i = 0; i < n; i++) { j.L[start + i] = pcm[2 * i] / 32768f; j.R[start + i] = pcm[2 * i + 1] / 32768f; }
        AddRange(j.Heard, (at, at + n / (double)rate));
        if (j.Want.Needed.All(w => Covers(j.Heard, w, j.Want.Jump))) { Finish(j); return; }
        if (j.Want.Jump) JumpTo(j, at + n / (double)rate);
    }

    // Around each line marked, this much more is heard (seconds).
    // (3.5: a line marked late, or to be timed again, is looked for up to 3 s before where it was shown;
    // see AiTiming.Reached.)
    const double Around = 3.5;

    // Listening to some lines only: the song goes to the next stretch not heard yet, when it plays
    // elsewhere (now: where it is, -1 not known), and plays.
    void JumpTo(Job j, double now)
    {
        var next = j.Want.Needed.Where(w => !Covers(j.Heard, w, j.Want.Jump)).Select(w => ((double from, double to)?)w).FirstOrDefault();
        if (next is not var (from, to)) return;
        if (now >= from - 0.5 && now < to) return; // (playing it now)
        double go = Math.Max(0, from - 0.5);
        if (Math.Abs(j.JumpedTo - go) < 0.01 && now >= 0 && now < go + 2) return; // (just moved there)
        j.JumpedTo = go;
        toPlayer(JsonSerializer.Serialize(new { cmd = "seek", value = go }));
        toPlayer(JsonSerializer.Serialize(new { cmd = "resume", value = 0 }));
    }

    /// <summary>The page's state: another song means the one listened to is over. Its last seconds are
    /// still on their way from the page (it sends every few seconds), so they're waited for first.</summary>
    public void OnSong(string video)
    {
        var j = job;
        if (j == null || video.Length == 0 || video == j.Want.Video || j.Ending) return;
        j.Ending = true;
        _ = Task.Delay(TimeSpan.FromSeconds(1.5)).ContinueWith(_ => toUiThread(() => { if (job == j) Finish(j); }));
    }

    /// <summary>The page can't give its sound (it's been turned off there).</summary>
    public void NoSound()
    {
        var j = job;
        if (j == null) return;
        job = null;
        Say(j.Want.Key, "failed", j.Want.Auto);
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
        // (Lines marked, part of a stretch heard: what's in it is timed; the rest of the song keeps its timing.)
        bool any = j.Rate > 0 && j.Want.Needed.Any(w => Covers(j.Heard, w, j.Want.Jump) || (j.Want.Jump && Some(j.Heard, w)));
        log($"ai: listening ended, {j.Heard.Count} stretch(es) heard, {j.Want.Needed.Count(w => Covers(j.Heard, w, j.Want.Jump))} of {j.Want.Needed.Count} wanted fully");
        if (!any) { log("ai: not enough heard"); Say(j.Want.Key, j.Want.Whole ? "partlyWhole" : "partly", j.Want.Auto); return; }
        Say(j.Want.Key, "working", j.Want.Auto);
        Go(j.Want, null, j);
    }

    void Go(Ask_ want, Kept? k, Job? j)
    {
        lock (running) running.Add(want);
        _ = Task.Run(async () => { try { await Run(want, k, j); } finally { lock (running) running.Remove(want); } });
    }

    /// <summary>The person stops the AI on a song (key; "" for whatever it's on): listening ends now; work
    /// under way finishes its step in the background (it can't be cut short), and its answer is dropped.</summary>
    public void Stop(string key)
    {
        var keys = new HashSet<string>();
        var j = job;
        if (j != null && (key.Length == 0 || j.Want.Key == key))
        {
            job = null; Listen("");
            j.Want.Stopped = true; j.L = []; j.R = [];
            keys.Add(j.Want.Key);
        }
        lock (running) foreach (var a in running) if (key.Length == 0 || a.Key == key) { a.Stopped = true; keys.Add(a.Key); }
        if (keys.Count > 0) log("ai: stopped");
        foreach (var k in keys) Say(k, "stopped", false);
    }

    /// <summary>Forgets what was heard of a song (its AI timing deleted): asked again, it listens again.</summary>
    public void Forget(string video)
    {
        if (kept is { } k && k.Video == video) kept = null;
        Heard.Delete(video);
        log("ai: forgot what it heard of a song");
    }

    // What was heard before, with the stretches just heard again put in place of the old (the same
    // song, model and length; otherwise only what was just heard).
    static (AiTiming.Voice, List<(double from, double to)>) Merge(Kept old, AiTiming.Voice now, List<(double from, double to)> heardNow)
    {
        var o = old.Voice;
        int T = now.Letters.GetLength(0), V = now.Letters.GetLength(1);
        if (o.Model != now.Model || o.Separated != now.Separated || o.Letters.GetLength(0) != T || o.Letters.GetLength(1) != V || o.Level.Length != now.Level.Length)
            return (now, heardNow);
        var letters = (float[,])o.Letters.Clone();
        var level = (float[])o.Level.Clone();
        var samples = o.Samples.Length == now.Samples.Length ? (float[])o.Samples.Clone() : now.Samples;
        foreach (var (from, to) in heardNow)
        {
            for (int t = Math.Max(0, (int)(from / 0.02)); t < Math.Min(T, (int)Math.Ceiling(to / 0.02)); t++)
            {
                for (int v = 0; v < V; v++) letters[t, v] = now.Letters[t, v];
                if (t < level.Length) level[t] = now.Level[t];
            }
            if (samples != now.Samples)
                Array.Copy(now.Samples, Math.Max(0, (int)(from * 16000)), samples, Math.Max(0, (int)(from * 16000)),
                    Math.Max(0, Math.Min(samples.Length, (int)(to * 16000)) - Math.Max(0, (int)(from * 16000))));
        }
        var heard = old.Heard.ToList();
        foreach (var h in heardNow) AddRange(heard, h);
        return (new AiTiming.Voice { Samples = samples, Letters = letters, Level = level, Separated = now.Separated, Device = now.Device, Model = now.Model }, heard);
    }

    // Hears the song (from the job's sound) or uses what was kept of it, then does what's wanted.
    async Task Run(Ask_ want, Kept? k, Job? j)
    {
        await one.WaitAsync();
        try
        {
            if (want.Stopped) return;
            Thread.CurrentThread.Priority = ThreadPriority.BelowNormal;
            if (want.Auto) while (gameRunning() && !want.Stopped) await Task.Delay(TimeSpan.FromSeconds(20));
            if (want.Stopped) return;
            var seconds = new Dictionary<string, double>();
            byte[]? songWav = null; // (the whole song, mono: only to send to ElevenLabs, when that's asked)
            if (k == null)
            {
                // Nothing heard (the sound off): no use timing silence.
                double sum = 0; long count = 0;
                foreach (var (from, to) in j!.Heard)
                    for (long i = (long)(from * j.Rate); i < Math.Min(j.L.Length, (long)(to * j.Rate)); i += 7) { sum += j.L[i] * j.L[i] + j.R[i] * j.R[i]; count += 2; }
                if (count == 0 || Math.Sqrt(sum / count) < 1e-4) { Say(want.Key, "silent", want.Auto); return; }
                var voice = AiTiming.Listen(j.L, j.R, j.Rate, true, seconds, model: want.Model);
                if (want.Cloud is AiCloud.Send.Song or AiCloud.Send.Isolated)
                {
                    var mono = new float[j.L.Length];
                    for (int i = 0; i < mono.Length; i++) mono[i] = (j.L[i] + j.R[i]) * 0.5f;
                    songWav = AiCloud.Wav(mono, j.Rate);
                }
                j.L = []; j.R = []; // (the sound goes now: only what the AI heard in it is kept)
                var heardNow = j.Heard.ToList();
                if (want.Base is { } b && b.Video == want.Video) (voice, heardNow) = Merge(b, voice, heardNow);
                k = kept = new Kept(want.Video, voice, heardNow, DateTime.Now);
                try { Heard.Save(want.Video, voice, k.Heard); } catch (IOException) { } catch (UnauthorizedAccessException) { }
                var mine = k;
                _ = Task.Delay(KeptFor).ContinueWith(_ => { if (kept == mine) kept = null; });
            }
            var heard = k.Heard;
            if (want.Stopped) return;
            if (want.Lines == null) { await WriteWords(want, k, seconds); return; }
            var res = AiTiming.Place(k.Voice, want.Lines, heard, want.Length, seconds);
            // ElevenLabs, when picked for this song: its timing replaces the AI's; when it fails, the AI's stays
            // and the person is told why.
            string by = "ai"; string? cloudError = null;
            if (want.Cloud is AiCloud.Send send && !want.Stopped)
            {
                if (elevenKey() is not { Length: > 0 } ek) cloudError = "No ElevenLabs key is saved.";
                else try
                {
                    var starts = await AiCloud.Time(ek, send, k.Voice.Samples, () => (songWav ?? [], songWav != null), want.Lines.Select(l => l.Words).ToList(), CancellationToken.None);
                    res = res with { Starts = starts, Ends = starts.Select(l => l?.Select(_ => (double?)null).ToArray()).ToArray() };
                    by = "elevenlabs";
                    log($"ai: timed by ElevenLabs, sent {send}");
                }
                catch (AiCloud.CloudException x) { cloudError = x.Message; log("ai: ElevenLabs didn't time it"); }
            }
            songWav = null;
            // (A run by Omnilingual is kept apart from MMS's of the same song, to compare them.)
            var runTitle = k.Voice.Model == AiTiming.Omni && want.Title.Length > 0 ? want.Title + " (Omnilingual)" : want.Title;
            if (AiPicture.Wanted) try
            {
                AiPicture.SaveForSong(k.Voice, res, AiTiming.ModelsDir, runTitle);
                if (AiPicture.RunPath(AiTiming.ModelsDir, runTitle) is string run) {
                    AiTiming.SaveReplay(run, k.Voice, want.Lines, heard, want.Length);
                    if (want.Note != null) File.WriteAllText(run + ".note.txt", want.Note); else File.Delete(run + ".note.txt");
                }
            }
            catch (IOException) { }
            if (want.Stopped) { log("ai: stopped, its timing dropped"); return; }
            bool partly = want.Needed.Any(w => !Covers(heard, w, want.Jump));
            log($"ai timed by {k.Voice.Model} on {res.Device}, vocals {(res.Separated ? "separated" : "not separated")}, " + string.Join(", ", res.Seconds.Select(kv => $"{kv.Key} {kv.Value:0.0} s")));
            log($"ai: {res.Starts.Count(s => s != null)} of {want.Lines.Count} lines timed, heard in {heard.Count} stretch(es)"); // (counts only)
            toUi(JsonSerializer.Serialize(new { type = "aiTimed", key = want.Key, auto = want.Auto, partly, starts = res.Starts, ends = res.Ends, by, cloudError }));
        }
        catch (Exception e)
        {
            log("ai failed: " + e.GetType().Name);
            if (!want.Stopped) Say(want.Key, "failed", want.Auto);
        }
        finally
        {
            if (j != null) { j.L = []; j.R = []; }
            one.Release();
        }
    }

    // What Whisper is given to read first: some of the lyrics shown (so it knows the song's words and how
    // they're written), then the person's words for it to listen for, last, as it reads those most. Within
    // what it reads (AiWords.MaxHintChars): the lyrics are cut, never the person's words.
    static string Prompt(string? hint, string? known)
    {
        hint = (hint ?? "").Trim(); known = (known ?? "").Trim();
        int room = AiWords.MaxHintChars - hint.Length - 1;
        if (known.Length > room)
        {
            int cut = room > 40 ? known.LastIndexOfAny(['\n', ' '], room - 1) : 0; // (at a line's or word's end)
            known = cut > 0 ? known[..cut] : "";
        }
        return (known + "\n" + hint).Trim();
    }

    // A song with no lyrics: Whisper writes its words down, then they're timed like LRCLIB's.
    async Task WriteWords(Ask_ want, Kept k, Dictionary<string, double> seconds)
    {
        var clock = System.Diagnostics.Stopwatch.StartNew();
        var (lines, language) = await AiWords.Write(k.Voice.Samples, k.Voice.Level, Prompt(want.Hint, want.Known));
        seconds["write words"] = Math.Round(clock.Elapsed.TotalSeconds, 2);
        if (want.Stopped) { log("ai: stopped, its words dropped"); return; }
        if (lines.Count == 0) { log("ai: no words heard"); Say(want.Key, "noWords", false); return; }
        var latin = AiWords.Latin(lines);
        var res = latin
            ? AiWords.Time(k.Voice, lines, k.Heard, want.Length, seconds)
            : null;
        if (want.Stopped) { log("ai: stopped, its words dropped"); return; }
        if (res != null && AiPicture.Wanted) try { AiPicture.SaveForSong(k.Voice, res, AiTiming.ModelsDir, want.Title); } catch (IOException) { }
        log($"ai wrote {lines.Count} lines ({language}, {(latin ? "timed" : "not Latin letters: by line only")}), " + string.Join(", ", seconds.Select(kv => $"{kv.Key} {kv.Value:0.0} s"))); // (no words)
        toUi(JsonSerializer.Serialize(new
        {
            type = "aiWritten", key = want.Key, language, hint = want.Hint ?? "",
            lines = lines.Select((x, i) => new { t = x.Start, end = x.End, text = x.Text, starts = res?.Starts[i], ends = res?.Ends[i] }),
        }));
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
