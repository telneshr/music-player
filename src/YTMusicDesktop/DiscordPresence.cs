using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Text.Json;

namespace YTMusicDesktop;

// Shows what's playing as a Discord status, by talking to the Discord app on this PC through its
// own local pipe. Off unless turned on. Runs quietly in the background and copes with Discord
// starting and closing at any time.
public sealed class DiscordPresence : IDisposable
{
    public record Song(string Title, string Artist, string Album, string Art, bool Playing, double Position, double Duration, string Link = "", bool FromSpotify = false);

    const int OpHandshake = 0, OpFrame = 1, OpClose = 2;
    const int MinSendGapMs = 5000, RetryConnectMs = 15000, LongestWaitMs = 300000;
    const int InvalidClientId = 4000;
    internal static string PipePrefix = "discord-ipc-"; // a test points this at a stand-in

    readonly object gate = new();
    readonly CancellationTokenSource stop = new();
    readonly Action<string> onStatus;
    readonly string? workedFile;
    bool enabled;
    string appId = "";
    // What the member list says after "Listening to": "song", "artist" or "app" (the application's name);
    // and whether others get a button that opens the song.
    string show = "song";
    bool button;
    Song? song;
    string status = "";

    NamedPipeClientStream? pipe;
    string connectedId = "", sentKey = "";
    long sentStart;
    // Discord also turns an ID away when it can't reach its servers to check it, so a refusal is
    // never final: telnes keeps asking, less and less often. Only an ID that has never worked is
    // reported as wrong. The last ID Discord took is remembered in workedFile.
    string workedId = "";
    int refusals;
    DateTime nextConnect = DateTime.MinValue, lastSend = DateTime.MinValue;

    public DiscordPresence(Action<string> onStatus, string? workedFile = null)
    {
        this.onStatus = onStatus;
        this.workedFile = workedFile;
        try { if (workedFile != null && File.Exists(workedFile)) workedId = File.ReadAllText(workedFile).Trim(); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        _ = Task.Run(Run);
    }

    public void Configure(bool enabled, string appId, string show = "song", bool button = false)
    {
        lock (gate)
        {
            this.enabled = enabled;
            this.show = show is "artist" or "app" ? show : "song";
            this.button = button;
            if (this.appId != appId) { refusals = 0; nextConnect = DateTime.MinValue; }
            this.appId = appId;
        }
    }

    public void SetSong(Song? value) { lock (gate) song = value; }

    public string Status { get { lock (gate) return status; } }

    void SetStatus(string text)
    {
        lock (gate)
        {
            if (status == text) return;
            status = text;
        }
        onStatus(text);
    }

    async Task Run()
    {
        while (!stop.IsCancellationRequested)
        {
            try { await Task.Delay(1000, stop.Token); } catch (OperationCanceledException) { return; }
            try { await Step(); }
            catch (Exception e) when (e is IOException or ObjectDisposedException or JsonException or InvalidOperationException)
            {
                Disconnect();
                SetStatus("Lost the connection to Discord. Trying again…");
                nextConnect = DateTime.UtcNow.AddMilliseconds(RetryConnectMs);
            }
        }
    }

    async Task Step()
    {
        bool on; string id; Song? current; string shows; bool withButton;
        lock (gate) { on = enabled; id = appId; current = song; shows = show; withButton = button; }

        if (!on || id.Length == 0)
        {
            Disconnect();
            SetStatus(on ? "Add your application ID to connect." : "");
            return;
        }
        if (pipe != null && connectedId != id) Disconnect();
        if (pipe == null || !pipe.IsConnected)
        {
            if (DateTime.UtcNow < nextConnect) return;
            nextConnect = DateTime.UtcNow.AddMilliseconds(RetryConnectMs);
            if (!await Connect(id)) return;
        }

        var (key, start) = Describe(current);
        if (key.Length > 0) key += "\n" + shows + "\n" + withButton;
        var moved = current is { Playing: true } && Math.Abs(start - sentStart) > 3000;
        if (key == sentKey && !moved) return;
        if ((DateTime.UtcNow - lastSend).TotalMilliseconds < MinSendGapMs) return;
        await SendActivity(current, start, shows, withButton);
        sentKey = key; sentStart = start; lastSend = DateTime.UtcNow;
    }

    static (string key, long start) Describe(Song? s)
    {
        if (s == null || !s.Playing || s.Title.Length == 0) return ("", 0);
        var start = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - (long)(s.Position * 1000);
        return (string.Join('\n', s.Title, s.Artist, s.Album, s.Art, s.Link), start);
    }

    async Task<bool> Connect(string id)
    {
        for (var i = 0; i < 10; i++)
        {
            var client = new NamedPipeClientStream(".", PipePrefix + i, PipeDirection.InOut, PipeOptions.Asynchronous);
            try
            {
                await client.ConnectAsync(200, stop.Token);
                await Write(client, OpHandshake, JsonSerializer.Serialize(new { v = 1, client_id = id }));
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stop.Token);
                timeout.CancelAfter(4000);
                var (op, body) = await Read(client, timeout.Token);
                if (op == OpClose)
                {
                    client.Dispose();
                    Refused(id, body);
                    return false;
                }
                pipe = client;
                connectedId = id;
                sentKey = "";
                refusals = 0;
                Remember(id);
                _ = Task.Run(() => Listen(client));
                SetStatus("Connected to Discord.");
                return true;
            }
            catch (Exception e) when (e is TimeoutException or IOException or OperationCanceledException or UnauthorizedAccessException)
            {
                client.Dispose();
            }
        }
        SetStatus("Discord isn't running. It'll connect when Discord opens.");
        return false;
    }

    void Refused(string id, string body)
    {
        refusals++;
        var wait = Math.Min((long)RetryConnectMs << Math.Min(refusals - 1, 5), LongestWaitMs);
        nextConnect = DateTime.UtcNow.AddMilliseconds(wait);
        var badId = CloseCode(body) == InvalidClientId && id != workedId && refusals >= 2;
        SetStatus(badId
            ? "Discord didn't accept this application ID."
            : "Discord couldn't confirm the application ID, probably a connection problem. Trying again…");
    }

    static int CloseCode(string body)
    {
        try
        {
            using var doc = JsonDocument.Parse(body);
            return doc.RootElement.TryGetProperty("code", out var c) && c.TryGetInt32(out var n) ? n : 0;
        }
        catch (JsonException) { return 0; }
    }

    void Remember(string id)
    {
        if (id == workedId) return;
        workedId = id;
        try { if (workedFile != null) File.WriteAllText(workedFile, id); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }

    // Discord's replies aren't needed, but reading them shows when it closes the connection.
    // Discord closes it when its own connection drops, so telnes connects again shortly after.
    async Task Listen(NamedPipeClientStream client)
    {
        var closed = false;
        try
        {
            while (!stop.IsCancellationRequested)
            {
                var (op, _) = await Read(client, stop.Token);
                if (op == OpClose) { closed = true; break; }
            }
        }
        catch (Exception e) when (e is IOException or OperationCanceledException or ObjectDisposedException) { }
        if (pipe == client)
        {
            Disconnect();
            if (stop.IsCancellationRequested) return;
            nextConnect = DateTime.UtcNow.AddMilliseconds(RetryConnectMs);
            SetStatus(closed ? "Lost the connection to Discord. Trying again…" : "Discord isn't running. It'll connect when Discord opens.");
        }
    }

    Task SendActivity(Song? s, long start, string shows, bool withButton)
    {
        object? activity = null;
        if (s is { Playing: true } && s.Title.Length > 0)
        {
            var useArt = s.Art.StartsWith("https://", StringComparison.Ordinal) && s.Art.Length <= 256;
            var link = withButton && s.Link.StartsWith("https://", StringComparison.Ordinal) && s.Link.Length <= 512 ? s.Link : "";
            // (Spotify's page doesn't give the song's own address: its button opens the album.)
            var label = s.FromSpotify ? "Album on Spotify" : "Listen on YouTube Music";
            activity = new
            {
                type = 2, // "Listening to"
                // (After "Listening to" in the member list: 0 the application's name, 1 state, 2 details.)
                status_display_type = shows == "app" ? 0 : shows == "artist" ? 1 : 2,
                details = Fit(s.Title),
                state = Fit(s.Artist.Length > 0 ? s.Artist : "Unknown artist"),
                timestamps = s.Duration > 0 ? (object)new { start, end = start + (long)(s.Duration * 1000) } : new { start },
                assets = useArt
                    ? new { large_image = s.Art, large_text = Fit(s.Album.Length > 0 ? s.Album : s.Title) }
                    : null,
                buttons = link.Length > 0 ? new[] { new { label, url = link } } : null,
            };
        }
        var json = JsonSerializer.Serialize(new
        {
            cmd = "SET_ACTIVITY",
            args = new { pid = Environment.ProcessId, activity },
            nonce = Guid.NewGuid().ToString(),
        }, new JsonSerializerOptions { DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull });
        return Write(pipe!, OpFrame, json);
    }

    // Discord wants 2 to 128 characters.
    static string Fit(string s) => s.Length > 128 ? s[..127] + "…" : s.Length < 2 ? s + "​" : s;

    static async Task Write(Stream s, int op, string json)
    {
        var body = Encoding.UTF8.GetBytes(json);
        var frame = new byte[8 + body.Length];
        BitConverter.TryWriteBytes(frame.AsSpan(0, 4), op);
        BitConverter.TryWriteBytes(frame.AsSpan(4, 4), body.Length);
        body.CopyTo(frame, 8);
        await s.WriteAsync(frame);
        await s.FlushAsync();
    }

    static async Task<(int op, string body)> Read(Stream s, CancellationToken token)
    {
        var head = new byte[8];
        await s.ReadExactlyAsync(head, token);
        var length = BitConverter.ToInt32(head, 4);
        if (length < 0 || length > 1 << 20) throw new IOException("Unexpected reply size");
        var body = new byte[length];
        await s.ReadExactlyAsync(body, token);
        return (BitConverter.ToInt32(head, 0), Encoding.UTF8.GetString(body));
    }

    void Disconnect()
    {
        var old = pipe;
        pipe = null;
        connectedId = "";
        sentKey = "";
        old?.Dispose(); // closing the connection also clears the status on Discord
    }

    public void Dispose()
    {
        stop.Cancel();
        Disconnect();
    }
}
