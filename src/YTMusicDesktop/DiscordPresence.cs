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
    public record Song(string Title, string Artist, string Album, string Art, bool Playing, double Position, double Duration);

    const int OpHandshake = 0, OpFrame = 1, OpClose = 2;
    const int MinSendGapMs = 5000, RetryConnectMs = 15000;

    readonly object gate = new();
    readonly CancellationTokenSource stop = new();
    readonly Action<string> onStatus;
    bool enabled;
    string appId = "";
    Song? song;
    string status = "";

    NamedPipeClientStream? pipe;
    string connectedId = "", sentKey = "";
    long sentStart;
    bool rejected;
    DateTime nextConnect = DateTime.MinValue, lastSend = DateTime.MinValue;

    public DiscordPresence(Action<string> onStatus)
    {
        this.onStatus = onStatus;
        _ = Task.Run(Run);
    }

    public void Configure(bool enabled, string appId)
    {
        lock (gate)
        {
            this.enabled = enabled;
            if (this.appId != appId) { rejected = false; nextConnect = DateTime.MinValue; }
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
        bool on; string id; Song? current;
        lock (gate) { on = enabled; id = appId; current = song; }

        if (!on || id.Length == 0)
        {
            Disconnect();
            SetStatus(on ? "Add your application ID to connect." : "");
            return;
        }
        if (pipe != null && connectedId != id) Disconnect();
        if (rejected) { SetStatus("Discord didn't accept this application ID."); return; }
        if (pipe == null || !pipe.IsConnected)
        {
            if (DateTime.UtcNow < nextConnect) return;
            nextConnect = DateTime.UtcNow.AddMilliseconds(RetryConnectMs);
            if (!await Connect(id)) return;
        }

        var (key, start) = Describe(current);
        var moved = current is { Playing: true } && Math.Abs(start - sentStart) > 3000;
        if (key == sentKey && !moved) return;
        if ((DateTime.UtcNow - lastSend).TotalMilliseconds < MinSendGapMs) return;
        await SendActivity(current, start);
        sentKey = key; sentStart = start; lastSend = DateTime.UtcNow;
    }

    static (string key, long start) Describe(Song? s)
    {
        if (s == null || !s.Playing || s.Title.Length == 0) return ("", 0);
        var start = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - (long)(s.Position * 1000);
        return (string.Join('\n', s.Title, s.Artist, s.Album, s.Art), start);
    }

    async Task<bool> Connect(string id)
    {
        for (var i = 0; i < 10; i++)
        {
            var client = new NamedPipeClientStream(".", "discord-ipc-" + i, PipeDirection.InOut, PipeOptions.Asynchronous);
            try
            {
                await client.ConnectAsync(200, stop.Token);
                await Write(client, OpHandshake, JsonSerializer.Serialize(new { v = 1, client_id = id }));
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stop.Token);
                timeout.CancelAfter(4000);
                var (op, _) = await Read(client, timeout.Token);
                if (op == OpClose)
                {
                    client.Dispose();
                    rejected = true;
                    SetStatus("Discord didn't accept this application ID.");
                    return false;
                }
                pipe = client;
                connectedId = id;
                sentKey = "";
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

    // Discord's replies aren't needed, but reading them shows when it closes or refuses the ID.
    async Task Listen(NamedPipeClientStream client)
    {
        try
        {
            while (!stop.IsCancellationRequested)
            {
                var (op, _) = await Read(client, stop.Token);
                if (op == OpClose) { rejected = true; break; }
            }
        }
        catch (Exception e) when (e is IOException or OperationCanceledException or ObjectDisposedException) { }
        if (pipe == client)
        {
            Disconnect();
            if (!stop.IsCancellationRequested && !rejected) SetStatus("Discord isn't running. It'll connect when Discord opens.");
        }
    }

    Task SendActivity(Song? s, long start)
    {
        object? activity = null;
        if (s is { Playing: true } && s.Title.Length > 0)
        {
            var useArt = s.Art.StartsWith("https://", StringComparison.Ordinal) && s.Art.Length <= 256;
            activity = new
            {
                type = 2, // "Listening to"
                details = Fit(s.Title),
                state = Fit(s.Artist.Length > 0 ? s.Artist : "Unknown artist"),
                timestamps = s.Duration > 0 ? (object)new { start, end = start + (long)(s.Duration * 1000) } : new { start },
                assets = useArt
                    ? new { large_image = s.Art, large_text = Fit(s.Album.Length > 0 ? s.Album : s.Title) }
                    : null,
            };
        }
        var json = JsonSerializer.Serialize(new
        {
            cmd = "SET_ACTIVITY",
            args = new { pid = Environment.ProcessId, activity },
            nonce = Guid.NewGuid().ToString(),
        }, new JsonSerializerOptions { DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.Never });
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
