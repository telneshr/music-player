using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;

namespace YTMusicDesktop;

/// <summary>Updates: asks telnes' GitHub page for the newest release, downloads its setup file quietly, and
/// hands over to it (telnes-setup.exe --update) at a moment that never cuts off a song: when telnes is closed,
/// when it starts with Windows, or when the person clicks "Restart and update" in Settings.
/// Nothing personal is sent; GitHub only sees a plain request from "telnes-updater".</summary>
static class Updater
{
    const string LatestUrl = "https://api.github.com/repos/telneshr/music-player/releases/latest";
    const string SetupAsset = "telnes-setup.exe";

    public static Version Current { get; } = Normal(Assembly.GetEntryAssembly()?.GetName().Version ?? new Version(0, 0));

    public sealed record Ready(Version Version, string File);

    static Version Normal(Version v) => new(v.Major, v.Minor, Math.Max(0, v.Build));

    internal static string Folder(string dataDir) => Path.Combine(dataDir, "updates");

    /// <summary>A newer telnes, downloaded and checked, or null when this is the newest (or it couldn't tell).
    /// feed: for testing, a release description read from a file instead of from GitHub.</summary>
    public static async Task<Ready?> Check(string dataDir, string? feed, Action<string> log)
    {
        using var http = new HttpClient { Timeout = TimeSpan.FromMinutes(15) };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("telnes-updater");
        http.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");
        var json = feed != null ? await File.ReadAllTextAsync(feed) : await http.GetStringAsync(LatestUrl);
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        if (root.TryGetProperty("draft", out var d) && d.GetBoolean()) return null;
        if (root.TryGetProperty("prerelease", out var p) && p.GetBoolean()) return null;
        var tag = root.GetProperty("tag_name").GetString() ?? "";
        if (!Version.TryParse(tag.TrimStart('v', 'V'), out var latest)) { log("update: odd tag " + tag); return null; }
        latest = Normal(latest);
        if (latest <= Current) { Clean(dataDir, null); return null; }

        string? url = null, sha = null;
        foreach (var a in root.GetProperty("assets").EnumerateArray())
        {
            if (!string.Equals(a.GetProperty("name").GetString(), SetupAsset, StringComparison.OrdinalIgnoreCase)) continue;
            url = a.GetProperty("browser_download_url").GetString();
            if (a.TryGetProperty("digest", out var dg) && dg.GetString() is string s && s.StartsWith("sha256:", StringComparison.Ordinal))
                sha = s[7..];
        }
        if (url == null) throw new IOException("release " + latest + " has no setup file"); // (not "you have the newest")
        // Only from GitHub itself (or a file, when testing).
        if (feed == null && !url.StartsWith("https://github.com/telneshr/music-player/releases/download/", StringComparison.Ordinal))
            throw new IOException("unexpected download place");

        var folder = Folder(dataDir);
        Directory.CreateDirectory(folder);
        var file = Path.Combine(folder, $"telnes-setup-{latest}.exe");
        if (!File.Exists(file))
        {
            var part = file + ".part";
            if (url.StartsWith("file:", StringComparison.Ordinal)) File.Copy(new Uri(url).LocalPath, part, true);
            else
            {
                // (The client's own time limit ends with the headers: a download that stalls would be waited for for ever.)
                using var limit = new CancellationTokenSource(TimeSpan.FromMinutes(30));
                using var response = await http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, limit.Token);
                response.EnsureSuccessStatusCode();
                await using var output = File.Create(part);
                await response.Content.CopyToAsync(output, limit.Token);
            }
            if (sha != null)
            {
                await using var input = File.OpenRead(part);
                var got = Convert.ToHexString(await SHA256.HashDataAsync(input));
                if (!got.Equals(sha, StringComparison.OrdinalIgnoreCase))
                {
                    input.Close();
                    File.Delete(part);
                    throw new IOException("download didn't match, dropped");
                }
            }
            File.Move(part, file, true);
            log("update: " + latest + " downloaded");
        }
        Clean(dataDir, file);
        return new Ready(latest, file);
    }

    /// <summary>Removes older downloads (all but keep).</summary>
    static void Clean(string dataDir, string? keep)
    {
        try
        {
            var folder = Folder(dataDir);
            if (!Directory.Exists(folder)) return;
            foreach (var f in Directory.GetFiles(folder))
                if (!string.Equals(f, keep, StringComparison.OrdinalIgnoreCase) && !(keep != null && Path.GetFileName(f).StartsWith("tried-", StringComparison.Ordinal))) File.Delete(f);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }

    /// <summary>Starts the setup file to update telnes; telnes must close right after. then: how telnes starts
    /// again ("" normally, "--tray" in the tray), or null to not start it.</summary>
    public static bool Apply(Ready ready, string? then)
    {
        if (!File.Exists(ready.File)) return false;
        var args = "--update --then " + (then == null ? "none" : then.Length == 0 ? "\"\"" : then);
        Process.Start(new ProcessStartInfo(ready.File, args) { UseShellExecute = false });
        return true;
    }
}
