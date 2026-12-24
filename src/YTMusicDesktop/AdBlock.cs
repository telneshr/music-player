using System.IO;
using System.IO.Compression;
using System.Net.Http;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;

namespace YTMusicDesktop;

/// <summary>The ad blocker: uBlock Origin Lite, from its own releases on GitHub (uBlockOrigin/uBOL-home), kept in
/// the data folder as extensions\uBOLite-&lt;version&gt; and loaded into the player as a browser extension. It's
/// fetched on the first start with the switch on, then a newer release is looked for once a day. Only that
/// project's own release file is taken (its Edge build), and only kept when it unpacks to that version.</summary>
static class AdBlock
{
    const string Latest = "https://api.github.com/repos/uBlockOrigin/uBOL-home/releases/latest";
    const string From = "https://github.com/uBlockOrigin/uBOL-home/releases/download/";
    static readonly HttpClient Http = CreateHttp();
    static HttpClient CreateHttp()
    {
        var h = new HttpClient { Timeout = TimeSpan.FromMinutes(3) };
        h.DefaultRequestHeaders.UserAgent.ParseAdd("telnes");
        return h;
    }

    static string Dir(string data) => Path.Combine(data, "extensions");

    /// <summary>The newest whole copy here (its folder and version), or null.</summary>
    public static (string dir, Version v)? Newest(string data)
    {
        if (!Directory.Exists(Dir(data))) return null;
        (string dir, Version v)? best = null;
        foreach (var d in Directory.GetDirectories(Dir(data), "uBOLite*"))
            if (VersionOf(d) is Version v && (best == null || v > best.Value.v)) best = (d, v);
        return best;
    }

    static Version? VersionOf(string dir)
    {
        try
        {
            var f = Path.Combine(dir, "manifest.json");
            if (!File.Exists(f)) return null;
            using var doc = JsonDocument.Parse(File.ReadAllText(f));
            var r = doc.RootElement;
            return r.GetProperty("manifest_version").GetInt32() == 3 && Version.TryParse(r.GetProperty("version").GetString(), out var v) ? v : null;
        }
        catch (Exception e) when (e is IOException or JsonException or KeyNotFoundException or InvalidOperationException) { return null; }
    }

    /// <summary>Puts the newest copy in the player (in place of an older one) and turns it on or off. Returns
    /// the version blocking ads now, or null.</summary>
    public static async Task<Version?> Apply(CoreWebView2Profile profile, string data, bool on)
    {
        var newest = Newest(data);
        var loadedFile = Path.Combine(Dir(data), "loaded.txt");
        var loaded = File.Exists(loadedFile) ? File.ReadAllText(loadedFile).Trim() : "";
        var have = (await profile.GetBrowserExtensionsAsync()).FirstOrDefault(x => x.Name.Contains("uBlock", StringComparison.OrdinalIgnoreCase));
        if (newest is { } n && on && (have == null || loaded != n.dir))
        {
            if (have != null) await have.RemoveAsync();
            have = await profile.AddBrowserExtensionAsync(n.dir);
            File.WriteAllText(loadedFile, n.dir);
            foreach (var d in Directory.GetDirectories(Dir(data), "uBOLite*"))
                if (d != n.dir) try { Directory.Delete(d, true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }
        if (have != null && have.IsEnabled != on) await have.EnableAsync(on);
        return have != null && on ? newest?.v : null;
    }

    /// <summary>Fetches the latest release when it's newer than the copy here, or there's none (at most once a
    /// day, unless there's none). True: a new copy is here, to be put in the player.</summary>
    public static async Task<bool> Update(string data, Action<string> log)
    {
        var stamp = Path.Combine(Dir(data), "checked.txt");
        var have = Newest(data);
        if (have != null && File.Exists(stamp) && DateTime.UtcNow - File.GetLastWriteTimeUtc(stamp) < TimeSpan.FromDays(1)) return false;
        Directory.CreateDirectory(Dir(data));
        using var doc = JsonDocument.Parse(await Http.GetStringAsync(Latest));
        File.WriteAllText(stamp, ""); // (only once it answered: a day without internet at the start counted as looked)
        var tag = doc.RootElement.GetProperty("tag_name").GetString() ?? "";
        if (!Version.TryParse(tag, out var v) || (have != null && v <= have.Value.v)) return false;
        var url = doc.RootElement.GetProperty("assets").EnumerateArray()
            .Select(a => a.GetProperty("browser_download_url").GetString() ?? "")
            .FirstOrDefault(u => u.StartsWith(From + tag + "/", StringComparison.Ordinal) && u.EndsWith(".edge.zip", StringComparison.Ordinal));
        if (url == null) return false;
        var zip = Path.Combine(Dir(data), "download.zip");
        var dest = Path.Combine(Dir(data), "uBOLite-" + v);
        try
        {
            await File.WriteAllBytesAsync(zip, await Http.GetByteArrayAsync(url));
            if (Directory.Exists(dest)) Directory.Delete(dest, true);
            ZipFile.ExtractToDirectory(zip, dest);
            if (VersionOf(dest) != v) { Directory.Delete(dest, true); log("ad blocker update not as expected, left out"); return false; }
            log("ad blocker fetched " + v);
            return true;
        }
        finally { File.Delete(zip); }
    }
}
