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
    public const string Api = "https://telnes-de.telnes-plan-worker.workers.dev";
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
        var timing = Text("timing", 200_000); var source = Text("source", 40);
        if (key == null || title == null || artists == null || timing == null || !timing.StartsWith("telnes timing 2", StringComparison.Ordinal)) return null;
        if (!r.TryGetProperty("lrclib", out var id) || id.ValueKind != JsonValueKind.Number || !id.TryGetInt64(out var lrclib) || lrclib <= 0) return null;
        return JsonSerializer.Serialize(new { key, title, artists, album, lrclib, timing, source });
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
