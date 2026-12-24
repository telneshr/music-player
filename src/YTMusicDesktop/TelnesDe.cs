using System.IO;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace YTMusicDesktop;

/// <summary>
/// Sends a song's timing (times only, never lyrics) to telnes.de, the user's own site, where it waits to be
/// approved on telnes.de/admin. Its write key is kept encrypted for this Windows account (telnesde.key beside
/// the app's other data), never logged and never given to the interface, which is only told there is one.
/// A key put once in "telnes.de write key.txt" in that folder is taken in, then that file goes.
/// </summary>
static class TelnesDe
{
    public const string Api = "https://telnes.de";
    static readonly HttpClient http = new() { Timeout = TimeSpan.FromSeconds(20) };

    static string KeyFile(string dataDir) => Path.Combine(dataDir, "telnesde.key");

    public static string? ReadKey(string dataDir, Action<string> log)
    {
        try
        {
            var plain = Path.Combine(dataDir, "telnes.de write key.txt");
            if (File.Exists(plain))
            {
                var k = File.ReadAllText(plain).Trim();
                if (k.Length is > 10 and < 200) File.WriteAllBytes(KeyFile(dataDir), ProtectedData.Protect(Encoding.UTF8.GetBytes(k), null, DataProtectionScope.CurrentUser));
                File.Delete(plain);
            }
            return File.Exists(KeyFile(dataDir)) ? Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(KeyFile(dataDir)), null, DataProtectionScope.CurrentUser)) : null;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or CryptographicException) { log("telnes.de key read failed " + e.GetType().Name); return null; }
    }

    /// <summary>What the page sent, re-written with only the site's fields (the site checks them again).</summary>
    static string? Body(string json)
    {
        if (json.Length is 0 or > 300_000) return null;
        using var doc = JsonDocument.Parse(json);
        var r = doc.RootElement;
        string? Text(string name, int max)
        {
            if (!r.TryGetProperty(name, out var v) || v.ValueKind != JsonValueKind.String) return null;
            var s = v.GetString() ?? "";
            return s.Length > max ? null : s;
        }
        var key = Text("key", 400); var title = Text("title", 200); var artists = Text("artists", 300); var album = Text("album", 200) ?? "";
        var timing = Text("timing", 200_000); var source = Text("source", 40); var video = Text("video", 11);
        if (key == null || title == null || artists == null) return null;
        var o = new Dictionary<string, object?> { ["key"] = key, ["title"] = title, ["artists"] = artists, ["album"] = album };
        // Facts the site keeps for later (not shown there yet): the song's Spotify track and whether it has an
        // animated cover.
        var spotify = Text("spotify", 22);
        if (spotify != null && System.Text.RegularExpressions.Regex.IsMatch(spotify, "^[A-Za-z0-9]{22}$")) o["spotify"] = spotify;
        if (r.TryGetProperty("cover", out var cv) && cv.ValueKind is JsonValueKind.True or JsonValueKind.False) o["cover"] = cv.GetBoolean();
        if (Text("timingType", 12) is "word" or "line" or "plain" or "instrumental") o["timingType"] = Text("timingType", 12);
        // A fill: only facts missing on a song already there (the site sets only those, never anything else).
        if (r.TryGetProperty("fill", out var fl) && fl.ValueKind == JsonValueKind.True)
        {
            o["fill"] = true;
            return o.Count > 5 ? JsonSerializer.Serialize(o) : null;
        }
        long lrclib = 0;
        if (r.TryGetProperty("lrclib", out var id) && (id.ValueKind != JsonValueKind.Number || !id.TryGetInt64(out lrclib) || lrclib <= 0)) return null;
        if (lrclib > 0) o["lrclib"] = lrclib;
        // A timing (telnes sync) goes with its LRCLIB upload; a song scored without one (t✓) sends its
        // lyrics source and the score only. (Sending checked the timing's form only: 2026-12-09, t✓
        // songs couldn't be sent at all, and the video, score and speakers were dropped from every send.)
        if (timing != null)
        {
            if (!timing.StartsWith("telnes timing 2", StringComparison.Ordinal) || lrclib <= 0) return null;
            o["timing"] = timing;
        }
        if (source != null) o["source"] = source;
        if (timing == null && source == null) return null;
        if (video != null) o["video"] = video;
        // (The score, and who sings which line by line number: plain values only, checked again by the site.)
        if (r.TryGetProperty("review", out var review) && review.ValueKind == JsonValueKind.Object) o["review"] = review.Clone();
        if (r.TryGetProperty("speakers", out var speakers) && speakers.ValueKind == JsonValueKind.Array) o["speakers"] = speakers.Clone();
        // The whole timing moved by hand: which lyrics entry (its id) and by how many ms, 0 for not moved any more.
        // (Left out until 2026-12-24, so no move ever reached the site.)
        if (r.TryGetProperty("shift", out var shift) && shift.ValueKind == JsonValueKind.Object
            && shift.TryGetProperty("entry", out var entry) && entry.ValueKind == JsonValueKind.String && entry.GetString() is { Length: > 0 and <= 180 } which
            && shift.TryGetProperty("ms", out var by) && by.ValueKind == JsonValueKind.Number && by.TryGetInt32(out var ms) && Math.Abs(ms) <= 30_000)
            o["shift"] = new Dictionary<string, object> { ["entry"] = which, ["ms"] = ms };
        return JsonSerializer.Serialize(o);
    }

    /// <summary>The same song without its moved timing, or null when it has none.</summary>
    static string? WithoutShift(string body)
    {
        var o = System.Text.Json.Nodes.JsonNode.Parse(body)!.AsObject();
        return o.Remove("shift") ? o.ToJsonString() : null;
    }

    /// <summary>A song with a Spotify track gets its album cover's image id (40 hex digits on i.scdn.co), from
    /// Spotify's public link preview. The site can't look it up itself: Spotify refuses its servers. Without it
    /// the song is sent as it is.</summary>
    static async Task<string> WithArt(string body, Action<string> log)
    {
        try
        {
            var o = System.Text.Json.Nodes.JsonNode.Parse(body)!.AsObject();
            if (o["spotify"]?.GetValue<string>() is not { } id || o.ContainsKey("art")) return body;
            using var res = await http.GetAsync("https://open.spotify.com/oembed?url=" + Uri.EscapeDataString("https://open.spotify.com/track/" + id));
            if (!res.IsSuccessStatusCode) { log("telnes.de cover lookup " + (int)res.StatusCode); return body; }
            using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync());
            var url = doc.RootElement.TryGetProperty("thumbnail_url", out var u) && u.ValueKind == JsonValueKind.String ? u.GetString() ?? "" : "";
            var m = System.Text.RegularExpressions.Regex.Match(url, "/image/([0-9a-f]{40})$");
            if (!m.Success) return body;
            o["art"] = m.Groups[1].Value;
            return o.ToJsonString();
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException or InvalidOperationException) { log("telnes.de cover lookup failed " + e.GetType().Name); return body; }
    }

    /// <summary>Every song on telnes.de with its facts (names and plain values only), as the site's search
    /// lists them; null when it can't be read.</summary>
    public static async Task<JsonElement?> List(Action<string> log)
    {
        try
        {
            using var res = await http.GetAsync(Api + "/api/search");
            if (!res.IsSuccessStatusCode) { log("telnes.de list " + (int)res.StatusCode); return null; }
            using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync());
            return doc.RootElement.ValueKind == JsonValueKind.Array ? doc.RootElement.Clone() : null;
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException) { log("telnes.de list failed " + e.GetType().Name); return null; }
    }

    static async Task<int> Post(string body, string key)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, Api + "/api/submit") { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        req.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", key);
        using var res = await http.SendAsync(req);
        return (int)res.StatusCode;
    }

    public static async Task<bool> Send(string dataDir, string json, Action<string> log)
    {
        try
        {
            var key = ReadKey(dataDir, log);
            var body = Body(json);
            if (key == null || body == null) { log("telnes.de send: " + (key == null ? "no key" : "not valid")); return false; }
            body = await WithArt(body, log);
            var status = await Post(body, key);
            log("telnes.de send " + status);
            // (An older site takes no moved timing for some Better Lyrics entries, and refuses the whole song
            // for it: then the song goes without the move.)
            if (status == 400 && WithoutShift(body) is { } rest)
            {
                status = await Post(rest, key);
                log("telnes.de send without the moved timing " + status);
            }
            return status is >= 200 and < 300;
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException or IOException) { log("telnes.de send failed " + e.GetType().Name); return false; }
    }
}
