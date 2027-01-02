using System.IO;
using System.Reflection;
using System.Runtime.Loader;
using System.Text.Json;

// (AiListen isn't public, so it's reached by name.)
var dir = Path.GetFullPath(args[0]);
AssemblyLoadContext.Default.Resolving += (c, n) => File.Exists(Path.Combine(dir, n.Name + ".dll")) ? c.LoadFromAssemblyPath(Path.Combine(dir, n.Name + ".dll")) : null;
var type = Assembly.LoadFrom(Path.Combine(dir, "telnes.dll")).GetTypes().Single(t => t.Name == "AiListen");
int bad = 0;
await Task.WhenAll(
    Case("Spotify takes over: listening ends", whole: false, ["partly"], async s => { s.Sound(0, 6); s.State(); s.State("spotify"); await Task.Delay(2500); }),
    Case("another song: listening ends", whole: false, ["partly"], async s => { s.Sound(0, 6); s.State("other-song1"); await Task.Delay(2500); }),
    Case("the song is over and nothing follows", whole: false, ["partly"], async s => { s.State(); s.Sound(0, 6); await s.Over(5); }),
    Case("over for a moment only (it repeats): goes on", whole: false, [], async s => { s.State(); s.Sound(0, 6); await s.Over(1); s.State(); await s.Over(1); s.State(); }),
    Case("asked while it's over: waits for it to play", whole: false, [], async s => { await s.Over(6); }),
    Case("paused in the middle: waits", whole: false, [], async s => { s.State(); s.Sound(0, 6); for (int i = 0; i < 40; i++) { s.State(playing: false); await Task.Delay(500); } }),
    Case("plays, but no sound comes: asked for again, then ends", whole: false, ["partly"], async s => { for (int i = 0; i < 52; i++) { s.State(); await Task.Delay(500); } s.Check(s.Listens == 2, "asked for twice"); }),
    Case("whole song: plays from its start, heard to its end", whole: true, ["working", "silent"], async s => { s.Check(s.SeekTo0, "moved to its start"); s.Sound(0, 60); await Task.Delay(1500); }),
    Case("whole song from 2 s, with a hiccup of a second", whole: true, ["working", "silent"], async s => { s.State(); s.Sound(2, 30); s.Sound(31, 57); await s.Over(5); }),
    Case("whole song from 20 s only: said, not timed", whole: true, ["partlyWhole"], async s => { s.State(); s.Sound(20, 60); await s.Over(5); }),
    Case("another source's words asked for while it listens: what it heard goes for them", whole: false, ["working", "silent"], async s => { s.Sound(0, 30); s.Ask("other", 2); s.Sound(30, 33); await Task.Delay(1500); }),
    Case("the same words asked for again while it listens: goes on", whole: false, [], async s => { s.Sound(0, 30); s.Ask("", 5); s.Sound(30, 33); await Task.Delay(1500); }),
    Case("whole song with 5 s missing: said, not timed", whole: true, ["partlyWhole"], async s => { s.State(); s.Sound(0, 30); s.Sound(35, 60); await s.Over(5); }));
Console.WriteLine(bad == 0 ? "All passed" : bad + " FAILED");
return bad;

async Task Case(string name, bool whole, string[] want, Func<Song, Task> play)
{
    var s = new Song(type, whole);
    await play(s);
    await Task.Delay(700);
    var said = s.Said.Where(x => !x.StartsWith("listening")).ToArray();
    s.Check(said.SequenceEqual(want), $"said [{string.Join(", ", said)}], not [{string.Join(", ", want)}]");
    if (s.Wrong.Count > 0) Interlocked.Increment(ref bad);
    Console.WriteLine((s.Wrong.Count == 0 ? "ok   " : "FAIL ") + name + string.Concat(s.Wrong.Select(w => "\n       " + w)));
}

sealed class Song
{
    const string Id = "madeup-song";
    readonly object ai; readonly Type type; readonly object gate = new();
    public readonly List<string> Said = [], Wrong = [];
    public int Listens; public bool SeekTo0;

    public Song(Type type, bool whole)
    {
        this.type = type;
        ai = Activator.CreateInstance(type,
            (Action<string>)(j => { using var d = JsonDocument.Parse(j); lock (gate) Said.Add(d.RootElement.TryGetProperty("state", out var st) ? st.GetString()! : "timed"); }),
            (Action<string>)(j => { if (j.Contains("aiListen") && j.Contains(Id)) Listens++; if (j.Contains("\"seek\"") && j.Contains("\"value\":0")) SeekTo0 = true; }),
            (Action<string>)(_ => { }), (Func<bool>)(() => false), (Action<Action>)(a => { lock (gate) a(); }))!;
        this.whole = whole;
        Ask("", 5);
    }
    readonly bool whole;
    // (text: which words the lines are; count: how many, ten seconds apart.)
    public void Ask(string text, int count)
    {
        var lines = Enumerable.Range(0, count).Select(i => new { t = whole ? (double?)null : 5 + i * 10, words = new[] { "la", "la" } });
        Call("Ask", JsonSerializer.Serialize(new { video = Id, key = "k", length = 60, text, lines }), false);
    }
    void Call(string name, params object[] with) { lock (gate) type.GetMethod(name)!.Invoke(ai, with); }
    public void State(string id = Id, bool playing = true, bool ended = false) => Call("OnSong", id, playing, ended, false);
    public async Task Over(double seconds) { for (double t = 0; t < seconds; t += 0.5) { State(playing: false, ended: true); await Task.Delay(500); } }
    public void Sound(double from, double to)
    {
        const int rate = 8000;
        for (double at = from; at < to; at += 3)
            Call("AddAudio", JsonSerializer.Serialize(new { id = Id, at, rate, data = Convert.ToBase64String(new byte[(int)(Math.Min(3, to - at) * rate) * 4]) }));
    }
    public void Check(bool ok, string what) { if (!ok) Wrong.Add(what); }
}
