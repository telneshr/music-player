using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace YTMusicDesktop;

// Animated album covers, the moving pictures some albums have on Apple Music. Apple's public album
// pages carry them with no sign-in: the iTunes Search API finds the album, its track list checks it is
// the same album, and the album's page names the video. Only the video's address is kept (per album,
// in motion-covers.json); the video itself is only ever played, by the interface, never saved.
//
// The album has to match closely, or nothing shows: the same name, the first artist named, and the
// song playing (or most of the album's songs, and as many of them) on Apple's track list.
public static partial class MotionCovers
{
    /// <summary>What the interface knows about the album: its name, its artist, songs on it (the one
    /// playing, or the album's list), how many songs it has and its year (0: not known).</summary>
    public record Ask(string Artist, string Album, string[] Songs, int Count, int Year);

    record Kept(string Url, DateTime At);

    // Apple's search allows about 20 requests a minute: one at a time, this far apart, is well under.
    static readonly TimeSpan Gap = TimeSpan.FromSeconds(3);
    // An album without one is looked up again after this long (labels add them later, now and then).
    static readonly TimeSpan NoneFor = TimeSpan.FromDays(30);
    // Albums found without one before the lookup got better are looked up again (2026-12-04: by the
    // song playing, on its first album; "7" and Thriller 25 were saved as none that day; and at 19:35, as
    // the still check had taken real animations with a cut or a fast start for stills: THINK LATER, THE E.N.D.).
    static readonly DateTime NoneBefore = new(2026, 12, 4, 19, 35, 0, DateTimeKind.Utc);
    // After Apple says to slow down (or refuses), nothing is asked for this long.
    static readonly TimeSpan PauseFor = TimeSpan.FromMinutes(15);
    // The picture's width wanted: the smallest at least this wide (the covers show at most ~680 px).
    const int WantWidth = 900;
    const string VideoHost = "mvod.itunes.apple.com";

    static readonly HttpClient http = CreateHttp();
    static readonly SemaphoreSlim one = new(1, 1);
    static readonly Dictionary<string, Task<string?>> asking = new();
    static Dictionary<string, Kept>? kept;
    static DateTime lastAsk = DateTime.MinValue, pausedUntil = DateTime.MinValue;
    static string file = "";

    static HttpClient CreateHttp()
    {
        var h = new HttpClient(new HttpClientHandler { AutomaticDecompression = DecompressionMethods.All })
        { Timeout = TimeSpan.FromSeconds(12), MaxResponseContentBufferSize = 6_000_000 };
        h.DefaultRequestHeaders.UserAgent.ParseAdd("telnes/1.0");
        return h;
    }

    public static void Init(string dataDir) => file = Path.Combine(dataDir, "motion-covers.json");

    /// <summary>The video's address for this album, "" when it has none or can't be matched, or null
    /// when that isn't known this time (Apple unreachable, or asked to slow down).</summary>
    /// <remarks>For the song playing (one song, no count) on an album without one, the song's own first
    /// album's is looked for: "Beat It" on "HIStory" (not on Apple) or "Thriller 25 Super Deluxe Edition"
    /// (named otherwise there) gets "Thriller"'s (2026-12-04). Kept by song, as a collection's songs come
    /// from different albums; never for an album's page, which shows that album.</remarks>
    public static async Task<string?> Find(Ask a, Action<string> log)
    {
        var url = await Cached(Key(a.Artist, a.Album), () => MatchAlbum(a, log), log);
        if (url != "" || !IsSongAsk(a)) return url;
        return await Cached(SongKey(a), () => MatchSong(a, log), log);
    }

    /// <summary>Whether the interface asked for the song playing (its album, its one song), not an album page.</summary>
    public static bool IsSongAsk(Ask a) => a.Songs.Length == 1 && a.Count == 0;
    static string SongKey(Ask a) => "song|" + Key(a.Artist, a.Songs[0]);

    static Task<string?> Cached(string key, Func<Task<string?>> look, Action<string> log)
    {
        if (key.Length < 3 || key.EndsWith('|')) return Task.FromResult<string?>("");
        lock (asking)
        {
            var k = Load();
            if (k.TryGetValue(key, out var have) && (have.Url.Length > 0 || (DateTime.UtcNow - have.At < NoneFor && have.At > NoneBefore)))
                return Task.FromResult<string?>(have.Url);
            if (asking.TryGetValue(key, out var running)) return running;
            var task = Look(look, key, log);
            asking[key] = task;
            return task;
        }
    }

    // Which kept entry gave the interface its video: the album's, else the song's.
    static string? FoundUnder(Ask a)
    {
        var album = Key(a.Artist, a.Album);
        if (Load().TryGetValue(album, out var have) && have.Url.Length > 0) return album;
        return IsSongAsk(a) ? SongKey(a) : null;
    }

    /// <summary>The interface couldn't play it: looked up afresh next time.</summary>
    public static void Forget(Ask a)
    {
        lock (asking) { if (FoundUnder(a) is { } key && Load().Remove(key)) Save(); }
    }

    /// <summary>The interface found the video hardly moves but jumps (a still that flickers): kept as
    /// none, and looked up again only when others without one are.</summary>
    public static void KeepStill(Ask a)
    {
        lock (asking) { if (FoundUnder(a) is { } key && key.Length >= 3) { Load()[key] = new Kept("", DateTime.UtcNow); Save(); } }
    }

    // The song's first album on Apple (the earliest out, by the same artist, this one too under another
    // name; not a collection of various artists), and that album's video. Albums go before singles, which
    // come out first but rarely have one ("Goodbye" before "7"). At most three albums' pages are asked.
    static async Task<string?> MatchSong(Ask a, Action<string> log)
    {
        var song = Plain(Bare(a.Songs[0]));
        var artist = Plain(FirstArtist(a.Artist));
        if (song.Length == 0) return "";
        var term = (FirstArtist(a.Artist) + " " + Bare(a.Songs[0])).Trim();
        if (term.Length > 200) term = term[..200];
        using var found = await Json("https://itunes.apple.com/search?entity=song&limit=25&country=us&term=" + Uri.EscapeDataString(term));
        if (found == null) return null;
        var albums = found.RootElement.GetProperty("results").EnumerateArray()
            .Where(r => Str(r, "wrapperType") == "track" && r.TryGetProperty("collectionId", out _)
                && Plain(Bare(Str(r, "trackName"))) == song
                && ContainsWords(Plain(Str(r, "artistName")), artist)
                && !Plain(Str(r, "collectionArtistName")).Contains("various", StringComparison.Ordinal))
            .Select(r => (id: r.GetProperty("collectionId").GetInt64(), date: Str(r, "releaseDate"), single: Int(r, "trackCount") is > 0 and < 5))
            .Where(c => c.date.Length >= 10)
            .OrderBy(c => c.single).ThenBy(c => c.date, StringComparer.Ordinal)
            .Select(c => c.id).Distinct().Take(3).ToList();
        if (albums.Count == 0) { log("motion cover: song not on Apple Music"); return ""; }
        foreach (var id in albums)
        {
            var video = await AlbumVideo(id, log);
            if (video != "") return video;
        }
        return "";
    }

    // The album page's video, "" for none, null when Apple didn't answer.
    static async Task<string?> AlbumVideo(long id, Action<string> log)
    {
        var page = await Text("https://music.apple.com/us/album/" + id.ToString(CultureInfo.InvariantCulture), paced: true);
        if (page == null) return null;
        var at = page.IndexOf("\"motionDetailSquare\"", StringComparison.Ordinal);
        var m = at < 0 ? System.Text.RegularExpressions.Match.Empty : VideoLink().Match(page, at, Math.Min(4000, page.Length - at));
        if (!m.Success) { log("motion cover: none for this album"); return ""; }
        var video = await PlayableOf(Regex.Unescape(m.Groups[1].Value));
        log(video == null ? "motion cover: no answer" : video.Length > 0 ? "motion cover: found" : "motion cover: no playable kind");
        return video;
    }

    static async Task<string?> Look(Func<Task<string?>> look, string key, Action<string> log)
    {
        string? url = null;
        try { url = await look(); }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException or IOException or UriFormatException)
        {
            log("motion cover: " + e.GetType().Name);
        }
        // An answer from Apple not shaped as expected (a field missing): kept as none, like no match. Before,
        // it went unanswered, and the album never got its cover until telnes restarted (Bijelo Dugme, 2026-12-05).
        catch (Exception e) when (e is KeyNotFoundException or InvalidOperationException or FormatException or ArgumentException or IndexOutOfRangeException)
        {
            log("motion cover: odd answer, " + e.GetType().Name);
            url = "";
        }
        lock (asking)
        {
            asking.Remove(key);
            // Not known (Apple unreachable or asked to slow down): nothing is kept, so it's asked again later.
            if (url != null) { Load()[key] = new Kept(url, DateTime.UtcNow); Save(); }
        }
        return url;
    }

    // null: no answer this time; "": the album has none, or isn't on Apple Music the same.
    static async Task<string?> MatchAlbum(Ask a, Action<string> log)
    {
        var album = Plain(Bare(a.Album));
        var artist = Plain(FirstArtist(a.Artist));
        // The song playing: a song search finds its album and shows the song is on it, in one request
        // instead of an album search and the album's song list (3 s less each, 2026-12-05).
        using var bySong = IsSongAsk(a) && Plain(Bare(a.Songs[0])).Length > 0 ? await Json(SongSearch(a.Artist, a.Songs[0], 25)) : null;
        if (bySong != null && Matching(bySong, Plain(Bare(a.Songs[0]))) is { Count: > 0 } sure) return await AlbumVideo(sure[0].id, log);
        var term = (FirstArtist(a.Artist) + " " + Bare(a.Album)).Trim();
        if (term.Length > 200) term = term[..200];
        using var found = await Json("https://itunes.apple.com/search?entity=album&limit=15&country=us&term=" + Uri.EscapeDataString(term));
        if (found == null) return null;
        List<(long id, int tracks, int year)> Matching(JsonDocument d, string? track = null) => d.RootElement.GetProperty("results").EnumerateArray()
            .Where(r => r.TryGetProperty("collectionId", out _) && Plain(Bare(Str(r, "collectionName"))) == album
                && (track == null || Plain(Bare(Str(r, "trackName"))) == track)
                && ContainsWords(Plain(Str(r, "artistName")), artist))
            .Select(r => (id: r.GetProperty("collectionId").GetInt64(), tracks: Int(r, "trackCount"), year: YearOf(Str(r, "releaseDate"))))
            .Where(c => a.Year == 0 || c.year == 0 || Math.Abs(c.year - a.Year) <= 1)
            .DistinctBy(c => c.id)
            .OrderBy(c => a.Count > 0 ? Math.Abs(c.tracks - a.Count) : 0)
            .Take(2).ToList();
        var candidates = Matching(found);
        // (Apple's album search leaves some albums out, "Currents" by Tame Impala for one: then by a song of it.)
        if (candidates.Count == 0 && bySong != null) candidates = Matching(bySong);
        else if (candidates.Count == 0 && !IsSongAsk(a) && a.Songs.FirstOrDefault(s => !string.IsNullOrWhiteSpace(s)) is { } song)
        {
            using var byOne = await Json(SongSearch(a.Artist, song, 15));
            if (byOne != null) candidates = Matching(byOne);
        }
        if (candidates.Count == 0) { log("motion cover: not on Apple Music"); return ""; }

        foreach (var c in candidates)
        {
            // (An edition has more songs than the album Apple lists: its songs decide, not how many.)
            if (a.Count > 0 && Math.Abs(c.tracks - a.Count) > 1 && !IsEdition(a.Album)) continue;
            using var list = await Json("https://itunes.apple.com/lookup?entity=song&country=us&id=" + c.id.ToString(CultureInfo.InvariantCulture));
            if (list == null) return null;
            var names = list.RootElement.GetProperty("results").EnumerateArray()
                .Where(r => Str(r, "wrapperType") == "track").Select(r => Plain(Bare(Str(r, "trackName")))).ToList();
            if (!SameSongs(a.Songs, names)) continue;

            return await AlbumVideo(c.id, log);
        }
        log("motion cover: no matching album");
        return "";
    }

    static string SongSearch(string artist, string song, int limit)
    {
        var term = (FirstArtist(artist) + " " + Bare(song)).Trim();
        if (term.Length > 200) term = term[..200];
        return $"https://itunes.apple.com/search?entity=song&limit={limit}&country=us&term=" + Uri.EscapeDataString(term);
    }

    // The album's songs: the one playing must be there; of a whole list, most of them.
    static bool SameSongs(string[] songs, List<string> apple)
    {
        var mine = songs.Select(s => Plain(Bare(s))).Where(s => s.Length > 0).Distinct().ToList();
        if (mine.Count == 0 || apple.Count == 0) return false;
        bool On(string s) => apple.Any(x => x == s || (s.Length >= 4 && x.Length >= 4 && (ContainsWords(x, s) || ContainsWords(s, x))));
        var hits = mine.Count(On);
        return mine.Count == 1 ? hits == 1 : hits >= Math.Ceiling(mine.Count * 0.7);
    }

    // From the list of versions, the plain picture in the size wanted, as one file when it is one
    // (a <video> plays that by itself), else the version's own list, which the browser plays too.
    static async Task<string?> PlayableOf(string master)
    {
        if (!IsVideoHost(master)) return "";
        var text = await Text(master, paced: false);
        if (text == null) return null;
        var lines = text.Split('\n').Select(l => l.Trim()).ToArray();
        var versions = new List<(int w, long bw, string url)>();
        for (int k = 0; k + 1 < lines.Length; k++)
        {
            if (!lines[k].StartsWith("#EXT-X-STREAM-INF:", StringComparison.Ordinal) || !lines[k].Contains("CODECS=\"avc1", StringComparison.Ordinal)) continue;
            var res = Regex.Match(lines[k], @"RESOLUTION=(\d+)x(\d+)");
            var bw = Regex.Match(lines[k], @"(?<![-_A-Z])BANDWIDTH=(\d+)");
            if (!res.Success || !bw.Success) continue;
            versions.Add((int.Parse(res.Groups[1].Value, CultureInfo.InvariantCulture), long.Parse(bw.Groups[1].Value, CultureInfo.InvariantCulture), new Uri(new Uri(master), lines[k + 1]).AbsoluteUri));
        }
        if (versions.Count == 0) return "";
        var big = versions.Where(v => v.w >= WantWidth).ToList();
        var pick = (big.Count > 0 ? big.OrderBy(v => v.w).ThenBy(v => v.bw) : versions.OrderByDescending(v => v.w).ThenBy(v => v.bw)).First();
        if (!IsVideoHost(pick.url)) return "";
        var media = await Text(pick.url, paced: false);
        if (media == null) return null;
        var files = media.Split('\n').Select(l => l.Trim()).Where(l => l.Length > 0 && !l.StartsWith('#')).Distinct().ToList();
        var map = Regex.Match(media, "#EXT-X-MAP:URI=\"([^\"]+)\"");
        if (files.Count == 1 && map.Success && map.Groups[1].Value == files[0])
        {
            var one = new Uri(new Uri(pick.url), files[0]).AbsoluteUri;
            if (IsVideoHost(one) && one.EndsWith(".mp4", StringComparison.OrdinalIgnoreCase)) return one;
        }
        return pick.url;
    }

    static bool IsVideoHost(string url) =>
        Uri.TryCreate(url, UriKind.Absolute, out var u) && u.Scheme == "https" && u.Host == VideoHost;

    static async Task<JsonDocument?> Json(string url)
    {
        var text = await Text(url, paced: true);
        return text == null ? null : JsonDocument.Parse(text);
    }

    // One request to Apple at a time, Gap apart; Apple's video server is a plain file server and isn't paced.
    static async Task<string?> Text(string url, bool paced)
    {
        if (DateTime.UtcNow < pausedUntil) return null;
        if (!paced) return await Get(url);
        await one.WaitAsync();
        try
        {
            var wait = lastAsk + Gap - DateTime.UtcNow;
            if (wait > TimeSpan.Zero) await Task.Delay(wait);
            if (DateTime.UtcNow < pausedUntil) return null;
            try { return await Get(url); }
            finally { lastAsk = DateTime.UtcNow; }
        }
        finally { one.Release(); }
    }

    static async Task<string?> Get(string url)
    {
        using var res = await http.GetAsync(url);
        if (res.StatusCode is HttpStatusCode.TooManyRequests or HttpStatusCode.Forbidden)
        {
            var after = res.Headers.RetryAfter?.Delta;
            pausedUntil = DateTime.UtcNow + (after is TimeSpan t && t > PauseFor ? t : PauseFor);
            return null;
        }
        if (!res.IsSuccessStatusCode) return res.StatusCode == HttpStatusCode.NotFound ? "" : null;
        return await res.Content.ReadAsStringAsync();
    }

    [GeneratedRegex("\"video\":\"(https:(?:\\\\u002F|/){2}mvod\\.itunes\\.apple\\.com(?:\\\\u002F|/)[^\"]+?\\.m3u8)\"")]
    private static partial Regex VideoLink();

    static string Str(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
    static int Int(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetInt32() : 0;
    static int YearOf(string date) => date.Length >= 4 && int.TryParse(date[..4], NumberStyles.None, CultureInfo.InvariantCulture, out var y) ? y : 0;

    static string Key(string artist, string album) => Plain(FirstArtist(artist)) + "|" + Plain(Bare(album));

    // The first of several artists ("A & B", "A, B", "A feat. B", "A x B").
    static string FirstArtist(string s) => Regex.Split(s ?? "", @"\s*(?:,|&|\band\b|\bx\b|\bfeat\.?|\bft\.?|\bwith\b)\s*", RegexOptions.IgnoreCase)
        .FirstOrDefault(p => p.Trim().Length > 0)?.Trim() ?? "";

    // A name without what stores add to it: " - Single", " - EP", and a bracket at the end saying
    // who features or that it's remastered ("(feat. X)", "[Remastered 2011]").
    static string Bare(string s)
    {
        s = Regex.Replace(s ?? "", @"\s+-\s+(Single|EP)\s*$", "", RegexOptions.IgnoreCase);
        s = Regex.Replace(s, @"\s*[\(\[](feat\.?|ft\.?|with|from)\b[^\)\]]*[\)\]]", "", RegexOptions.IgnoreCase);
        s = Regex.Replace(s, @"\s*[\(\[][^\)\]]*\bremaster(ed)?\b[^\)\]]*[\)\]]", "", RegexOptions.IgnoreCase);
        // (Editions share the album's cover: "Plastic Beach (Deluxe)" on YouTube is "Plastic Beach" on Apple.)
        s = EditionWords().Replace(s, "");
        return s.Trim();
    }

    [GeneratedRegex(@"\s*(?:[\(\[][^\)\]]*\b(?:deluxe|expanded|anniversary|special|bonus\s+track|edition)\b[^\)\]]*[\)\]]|[:\-–]\s*(?:the\s+)?(?:super\s+)?deluxe(?:\s+(?:edition|version))?)\s*$", RegexOptions.IgnoreCase)]
    private static partial Regex EditionWords();
    static bool IsEdition(string album) => EditionWords().IsMatch(album ?? "");

    // Lower case words without accents, so "Čeča" and "Ceca" are the same.
    internal static string Plain(string s)
    {
        var d = (s ?? "").ToLowerInvariant().Replace('đ', 'd').Normalize(NormalizationForm.FormD);
        var b = new StringBuilder(d.Length);
        foreach (var ch in d)
        {
            var cat = CharUnicodeInfo.GetUnicodeCategory(ch);
            if (cat == UnicodeCategory.NonSpacingMark) continue;
            b.Append(char.IsLetterOrDigit(ch) ? ch : ' ');
        }
        return string.Join(' ', b.ToString().Split(' ', StringSplitOptions.RemoveEmptyEntries));
    }

    static bool ContainsWords(string text, string words)
    {
        var have = text.Split(' ');
        var need = words.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        return need.Length > 0 && need.All(w => have.Contains(w));
    }

    static Dictionary<string, Kept> Load()
    {
        if (kept != null) return kept;
        kept = new();
        try
        {
            if (file.Length > 0 && File.Exists(file))
                kept = JsonSerializer.Deserialize<Dictionary<string, Kept>>(File.ReadAllText(file)) ?? new();
        }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException) { }
        // Only Apple's video server's addresses are ever used.
        foreach (var k in kept.Where(p => p.Value.Url.Length > 0 && !IsVideoHost(p.Value.Url)).Select(p => p.Key).ToList()) kept.Remove(k);
        return kept;
    }

    static void Save()
    {
        if (file.Length == 0 || kept == null) return;
        try { File.WriteAllText(file, JsonSerializer.Serialize(kept)); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }

    /// <summary>--motion-check out.txt "artist" "album" "song|song|…" [count] [year]: looks it up as the
    /// app would (no window, nothing kept), writing what happened and the address found to out.txt.</summary>
    public static int RunCheck(string[] args)
    {
        if (args.Length < 4) return 2;
        file = "";
        var lines = new List<string>();
        var a = new Ask(args[1], args[2], args[3].Split('|'), args.Length > 4 ? int.Parse(args[4], CultureInfo.InvariantCulture) : 0,
            args.Length > 5 ? int.Parse(args[5], CultureInfo.InvariantCulture) : 0);
        var url = Task.Run(() => Find(a, lines.Add)).GetAwaiter().GetResult();
        lines.Add(url == null ? "(not known this time)" : url.Length > 0 ? url : "(none)");
        File.WriteAllLines(args[0], lines);
        return 0;
    }

    /// <summary>A request from the interface (JSON): null when it isn't one.</summary>
    public static Ask? Read(string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            var r = doc.RootElement;
            var songs = r.TryGetProperty("songs", out var s) && s.ValueKind == JsonValueKind.Array
                ? s.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.String).Select(x => x.GetString() ?? "").Where(x => x.Length is > 0 and < 300).Take(60).ToArray() : [];
            var a = new Ask(Str(r, "artist"), Str(r, "album"), songs, Math.Clamp(Int(r, "count"), 0, 500), Math.Clamp(Int(r, "year"), 0, 3000));
            return a.Artist.Length is > 0 and < 300 && a.Album.Length is > 0 and < 300 && songs.Length > 0 ? a : null;
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException or FormatException) { return null; }
    }
}
