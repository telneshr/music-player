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
        /// <summary>Which words its lines are (a check the lyrics page made, not the words): the answer names it,
        /// as another source's words can be asked for the same song meanwhile.</summary>
        public string Text = "";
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
        /// <summary>The model that hears the letters (the person's pick in Settings, see AiTiming.Mms).</summary>
        public string Model = AiTiming.Mms;
        /// <summary>The characters it listens for beside the Latin letters (see AiTiming.ExtraFor).</summary>
        public string Extra = "";
    }

    sealed class Job
    {
        public required Ask_ Want;
        public int Rate;
        public float[] L = [], R = [];
        public bool Ending; // (the song is over: its last pieces are awaited)
        public readonly List<(double from, double to)> Heard = [];
        public double JumpedTo = -1; // (where the song was last moved to)
        public bool Played; // (the page has said the song plays since it was asked)
        public long EndedAt = -1, QuietAt = -1; // (since when the song is over; since when it plays and no sound came. Milliseconds)
        public bool AskedAgain; // (the page was asked for its sound a second time)
        public int Waits; // (pieces come in while the song's last seconds are waited for; see AddAudio)
    }

    sealed record Kept(string Video, AiTiming.Voice Voice, List<(double from, double to)> Heard, DateTime At);

    public AiListen(Action<string> toUi, Action<string> toPlayer, Action<string> log, Func<bool> gameRunning, Action<Action> toUiThread)
    {
        this.toUi = toUi; this.toPlayer = toPlayer; this.log = log; this.gameRunning = gameRunning; this.toUiThread = toUiThread;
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

    static string TextOf(JsonElement root) =>
        root.TryGetProperty("text", out var t) && t.ValueKind == JsonValueKind.String ? t.GetString() ?? "" : "";

    /// <summary>The interface asks for a song's words to be timed: {video, key, length, text, lines:[{t, words}]}.</summary>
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
        lines = AiTiming.ToNoteTimes(AiTiming.ByShownTiming(lines, auto));
        var needed = AiTiming.Windows(lines, length);
        if (needed.Count == 0) { if (!auto) Say(key, "failed", false); return; }
        // Asked again with lines marked: only theirs need hearing (with a little around each, as the AI
        // may find a line a second or so off LRCLIB's time); the other lines keep their timing.
        var marked = auto ? [] : Enumerable.Range(0, lines.Count).Where(k => lines[k].Fix != null)
            .Select(k => AiTiming.Window(lines, k, length) is var (f, t) && (lines[k].Wrong("again") || lines[k].Guess) && AiTiming.Gap(lines, k, length) is var (gf, gt)
                // (Timed again, or with no time of its own: the whole stretch between the lines around it
                // that aren't asked about, a minute at most, as it may be sung anywhere in it.)
                ? (Math.Min(f, Math.Max(gf - 0.5, t - 60)), Math.Max(t, Math.Min(gt + 0.5, f + 60)))
                : AiTiming.Window(lines, k, length)).OfType<(double from, double to)>().ToList();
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
        Start(new Ask_ { Video = video, Key = key, Auto = auto, Lines = lines, Needed = needed, Length = length, Title = TitleOf(root), Text = TextOf(root), Note = NoteOf(root), Jump = some, Fresh = !auto && !some, Again = again, Model = model, Extra = AiTiming.ExtraFor(model, lines) });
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
        // (Heard by the other model, or without some of the lyrics' characters listened for: its letters aren't
        // the ones needed, so the song is heard again.)
        bool Fits(AiTiming.Voice v) => v.Model == want.Model && v.Knows(want.Extra);
        if (k != null && k.Video == want.Video && !Fits(k.Voice)) kept = k = null;
        // (Heard before the app was closed: what it heard is on this PC. Writing words needs the sound.)
        if (!want.Fresh && (k == null || k.Video != want.Video) && want.Lines != null && Heard.Load(want.Video) is var (voice, heardThen) && Fits(voice))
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
            // (Other words asked for now: what's heard goes for them.)
            else if (want.Text != job.Want.Text) { log("ai: other lyrics of the song asked for"); job.Want = want; }
            Say(want.Key, want.Whole ? "listeningWhole" : "listening", want.Auto);
            return;
        }
        if (job != null) Finish(job); // (the one before, with what was heard of it)
        job = new Job { Want = want };
        log($"ai listening ({(want.Auto ? "auto" : "asked")}, {(want.Lines == null ? "to write the words" : want.Lines.Count + " lines")}{(want.Jump ? ", " + want.Needed.Count + " stretch(es) only" : "")})"); // (no lyrics, no title)
        Listen(want.Video);
        Say(want.Key, want.Jump ? "listeningLines" : want.Whole ? "listeningWhole" : "listening", want.Auto); // (the page shows it while it lasts; a toast only when asked)
        if (want.Jump) JumpTo(job, -1);
        // (The whole song is needed, so it plays from its start: asked in the middle of it, or a few seconds in
        // after moving here from Spotify, it was listened to until its end for nothing. 2026-12-31.)
        else if (want.Whole && !want.Auto) toPlayer(JsonSerializer.Serialize(new { cmd = "seek", value = 0 }));
    }

    /// <summary>A few seconds of the song: {id, at, rate, data} (16-bit stereo, base64).</summary>
    public void AddAudio(string json)
    {
        var j = job;
        if (j == null) return;
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        if (root.GetProperty("id").GetString() != j.Want.Video) return;
        j.QuietAt = -1; j.AskedAgain = false;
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
        AddRange(j.Heard, (at, at + n / (double)rate), j.Want.Whole ? WholeJoin : Join);
        if (j.Want.Needed.All(w => Covers(j.Heard, w, j.Want.Jump)))
        {
            // What's needed reaches the song's last seconds (heard only as far as they surely come, see
            // AiTiming.Hearable): the rest is listened to as it comes, until the song ends, another starts,
            // or no more comes for a while. (In Corpore Sano, 2026-12-13: heard to 2:56 of 2:59, its last
            // four lines, sung to the end, were squeezed into what was heard.)
            double heardTo = j.Heard.Max(h => h.to), len = j.Want.Length;
            bool toEnd = len > 0 && j.Want.Needed.Any(w => w.to >= len - AiTiming.EndUnheard - 0.1);
            if (!toEnd || j.Ending || heardTo >= len - 0.75) { Finish(j); return; }
            int mark = ++j.Waits;
            _ = Task.Delay(TimeSpan.FromSeconds(TailWait)).ContinueWith(_ => toUiThread(() => { if (job == j && j.Waits == mark) Finish(j); }));
            return;
        }
        if (j.Want.Jump) JumpTo(j, at + n / (double)rate);
    }

    // Around each line marked, this much more is heard (seconds).
    // (3.5: a line marked late, or to be timed again, is looked for up to 3 s before where it was shown;
    // see AiTiming.Reached.)
    const double Around = 3.5;
    // (Waiting for the song's last seconds: this long after the last piece came, it's taken as all.)
    const double TailWait = 10;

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
    /// still on their way from the page (it sends every few seconds), so they're waited for first.
    /// The same song: listening ends too when it's over and nothing follows it, or when it plays but no
    /// sound comes from the page (asked for once more first).</summary>
    public void OnSong(string video, bool playing = false, bool ended = false, bool ad = false)
    {
        var j = job;
        if (j == null || video.Length == 0 || j.Ending) return;
        if (video == j.Want.Video)
        {
            long now = Environment.TickCount64;
            if (playing && !ended) j.Played = true;
            // (Over before it was asked about: it's about to play again. Over for a moment only: it repeats, or
            // is moved to a line marked.)
            if (!ended || !j.Played) j.EndedAt = -1;
            else if (j.EndedAt < 0) j.EndedAt = now;
            else if (now - j.EndedAt >= EndedFor) { log("ai: the song is over"); Finish(j); return; }
            if (!playing || ended || ad) { j.QuietAt = -1; return; }
            if (j.QuietAt < 0) { j.QuietAt = now; return; }
            if (now - j.QuietAt < QuietFor) return;
            j.QuietAt = -1;
            if (!j.AskedAgain) { j.AskedAgain = true; log("ai: no sound came, asked for again"); Listen(j.Want.Video); return; }
            log("ai: no sound came"); Finish(j);
            return;
        }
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
    // (The whole song wanted, a longer hiccup counts as heard too: one of half a second anywhere in it made all of
    // the song count as not heard.)
    const double WholeJoin = 1.5;
    const long EndedFor = 1500, QuietFor = 12000; // (milliseconds; see OnSong)

    static void AddRange(List<(double from, double to)> list, (double from, double to) r, double join = Join)
    {
        list.Add(r);
        list.Sort((a, b) => a.from.CompareTo(b.from));
        for (int i = list.Count - 1; i > 0; i--)
            if (list[i].from <= list[i - 1].to + join)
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
        log($"ai: listening ended, {j.Heard.Count} stretch(es) heard, {j.Want.Needed.Count(w => Covers(j.Heard, w, j.Want.Jump))} of {j.Want.Needed.Count} wanted fully{Where(j)}");
        if (!any) { log("ai: not enough heard"); Say(j.Want.Key, j.Want.Whole ? "partlyWhole" : "partly", j.Want.Auto); return; }
        Say(j.Want.Key, "working", j.Want.Auto);
        Go(j.Want, null, j);
    }

    // Where in the song it heard, for the log (times only).
    static string Where(Job j) => $" ({string.Join(", ", j.Heard.Take(8).Select(h => $"{h.from:0.0}-{h.to:0.0}"))} of {j.Want.Length:0.0} s)";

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
            log("ai: listening stopped" + Where(j));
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
        if (o.Model != now.Model || o.Extra != now.Extra || o.Separated != now.Separated || o.Letters.GetLength(0) != T || o.Letters.GetLength(1) != V || o.Level.Length != now.Level.Length)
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
        return (new AiTiming.Voice { Samples = samples, Letters = letters, Level = level, Separated = now.Separated, Device = now.Device, Model = now.Model, Extra = now.Extra }, heard);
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
            if (k == null)
            {
                // Nothing heard (the sound off): no use timing silence.
                double sum = 0; long count = 0;
                foreach (var (from, to) in j!.Heard)
                    for (long i = (long)(from * j.Rate); i < Math.Min(j.L.Length, (long)(to * j.Rate)); i += 7) { sum += j.L[i] * j.L[i] + j.R[i] * j.R[i]; count += 2; }
                if (count == 0 || Math.Sqrt(sum / count) < 1e-4) { Say(want.Key, "silent", want.Auto); return; }
                var voice = AiTiming.Listen(j.L, j.R, j.Rate, true, seconds, model: want.Model, extra: want.Extra);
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
            toUi(JsonSerializer.Serialize(new { type = "aiTimed", key = want.Key, auto = want.Auto, text = want.Text, partly, starts = res.Starts, ends = res.Ends, letters = res.Letters }));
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
            lines = lines.Select((x, i) => new { t = x.Start, end = x.End, text = x.Text, starts = res?.Starts[i], ends = res?.Ends[i], letters = res?.Letters[i] }),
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
