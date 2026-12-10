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
        if (Text("timingType", 5) is "word" or "line" or "plain") o["timingType"] = Text("timingType", 5);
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
        return JsonSerializer.Serialize(o);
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

    public static async Task<bool> Send(string dataDir, string json, Action<string> log)
    {
        try
        {
            var key = ReadKey(dataDir, log);
            var body = Body(json);
            if (key == null || body == null) { log("telnes.de send: " + (key == null ? "no key" : "not valid")); return false; }
            using var req = new HttpRequestMessage(HttpMethod.Post, Api + "/api/submit") { Content = new StringContent(body, Encoding.UTF8, "application/json") };
            req.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", key);
            using var res = await http.SendAsync(req);
            log("telnes.de send " + (int)res.StatusCode);
            return res.IsSuccessStatusCode;
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException or IOException) { log("telnes.de send failed " + e.GetType().Name); return false; }
    }
}
