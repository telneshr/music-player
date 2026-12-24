using System.IO;
using System.Net.Http;
using System.Text.Json;

namespace YTMusicDesktop;

/// <summary>
/// The person's uploads to LRCLIB, so each can be opened there afterwards (lrclib.net/tracks/ and its
/// number). LRCLIB's publish answers without a number: it puts the lyrics under the entry with the same
/// song name, artist, album and length (rounded), made then if there was none. So that entry is asked
/// for by those four (its /api/get, which finds an entry exactly by them; its search is cached for up to
/// a day and lags behind uploads), a few seconds after the upload, and later again while it isn't there
/// yet. Kept: the names, the length, when it went and the number once found, never the lyrics. In
/// lrclib-uploads.json beside the app's other data.
/// </summary>
/// <remarks>LRCLIB's rules: one request at a time from here, with gaps between them, and Retry-After
/// respected.</remarks>
static class LrclibUploads
{
    public sealed class Upload
    {
        public string Track { get; set; } = "";
        public string Artist { get; set; } = "";
        public string Album { get; set; } = "";
        public double Duration { get; set; }
        public DateTime At { get; set; }
        public long? Id { get; set; }
        public int Tries { get; set; }
    }

    static string file = "";
    static HttpClient http = null!;
    static Action<string> log = _ => { };
    static Action changed = () => { };
    static List<Upload> list = [];
    static readonly object lk = new();
    static readonly SemaphoreSlim gate = new(1, 1);
    static DateTime pauseUntil = DateTime.MinValue;
    // After an upload: looked for this long after it, then again, and so on (seconds).
    static readonly int[] After = [5, 30, 120, 600];
    // Not found in that time (LRCLIB's search can show a new upload up to a day late): looked for again
    // each time the app starts and every few hours while it runs, for a week, this many times at most.
    const int MostTries = 40;
    static readonly TimeSpan LookFor = TimeSpan.FromDays(7), Every = TimeSpan.FromHours(3);
    const int Keep = 300;

    public static void Init(string dataDir, HttpClient client, Action<string> logTo, Action onChange)
    {
        http = client; log = logTo; changed = onChange;
        file = Path.Combine(dataDir, "lrclib-uploads.json");
        Read();
        // (Ones not found yet: looked for again, one at a time, a little after the app has started.)
        _ = Task.Run(async () =>
        {
            await Task.Delay(TimeSpan.FromSeconds(20));
            while (true)
            {
                if (unread && TakeUnread()) changed();
                foreach (var u in Open()) await Find(u);
                await Task.Delay(Every);
            }
        });
    }

    static void Read()
    {
        lock (lk)
        {
            list = [];
            unread = true;
            TakeUnread();
        }
    }

    // The file couldn't be read yet (in use for a moment, by a virus scanner say): what's in it isn't known, so it's
    // never written over. (Before, the next upload replaced the whole list. 2026-12-24)
    static bool unread;

    /// <summary>Reads the file if that's still to be done, and puts what's in it with what came since. False: not yet.</summary>
    static bool TakeUnread()
    {
        lock (lk)
        {
            if (!unread) return true;
            try
            {
                var had = File.Exists(file) ? JsonSerializer.Deserialize<List<Upload>>(File.ReadAllText(file)) ?? [] : [];
                list = had.Where(h => h != null && !list.Any(u => Same(h, u))).Concat(list).OrderByDescending(u => u.At).Take(Keep).Reverse().ToList();
            }
            catch (JsonException)
            {
                // (Damaged: put aside, so nothing in it is lost for good.)
                log("lrclib uploads: damaged, put aside");
                try { File.Copy(file, Path.ChangeExtension(file, ".damaged.json"), true); }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { log("lrclib uploads: not put aside, " + ex.GetType().Name); return false; }
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { log("lrclib uploads: not read, " + ex.GetType().Name); return false; }
            unread = false;
            return true;
        }
    }

    /// <summary>The file was replaced (a restore, see Backup.cs): read again.</summary>
    public static void Reload() { Read(); changed(); }

    /// <summary>The list for the settings, newest first: names, when, and the number once known.</summary>
    public static object[] ForPage() => Snapshot().OrderByDescending(u => u.At)
        .Select(u => (object)new { track = u.Track, artist = u.Artist, album = u.Album, at = new DateTimeOffset(u.At).ToUnixTimeMilliseconds(), id = u.Id?.ToString() }).ToArray();

    static List<Upload> Open() => Snapshot().Where(u => u.Id == null && u.Tries < MostTries && DateTime.Now - u.At < LookFor).ToList();

    static List<Upload> Snapshot() { lock (lk) return list.ToList(); }

    /// <summary>An upload LRCLIB took (its publish body, as sent): kept, then looked for there.</summary>
    public static void Uploaded(string body)
    {
        Upload u;
        try
        {
            using var doc = JsonDocument.Parse(body);
            var r = doc.RootElement;
            string S(string n) => r.TryGetProperty(n, out var v) && v.ValueKind == JsonValueKind.String ? (v.GetString() ?? "").Trim() : "";
            u = new Upload
            {
                Track = S("trackName"), Artist = S("artistName"), Album = S("albumName"),
                Duration = r.TryGetProperty("duration", out var d) && d.ValueKind == JsonValueKind.Number ? Math.Round(d.GetDouble()) : 0,
                At = DateTime.Now,
            };
        }
        catch (JsonException) { return; }
        lock (lk)
        {
            // (Uploaded again under the same names: the same entry, listed once, as of now.)
            list.RemoveAll(x => Same(x, u));
            list.Add(u);
            if (list.Count > Keep) list = list.OrderByDescending(x => x.At).Take(Keep).ToList();
        }
        Save();
        _ = Task.Run(async () =>
        {
            int waited = 0;
            foreach (var s in After)
            {
                await Task.Delay(TimeSpan.FromSeconds(s - waited)); waited = s;
                if (await Find(u)) return;
            }
        });
    }

    static bool Same(Upload a, Upload b) => a.Duration == b.Duration && Eq(a.Track, b.Track) && Eq(a.Artist, b.Artist) && Eq(a.Album, b.Album);
    static bool Eq(string? a, string? b) => string.Equals((a ?? "").Trim(), (b ?? "").Trim(), StringComparison.OrdinalIgnoreCase);

    // LRCLIB's entry for the upload, asked for once; true when found (or there's no use asking again).
    static async Task<bool> Find(Upload u)
    {
        if (u.Id != null) return true;
        if (u.Track.Length == 0 || u.Artist.Length == 0 || u.Duration <= 0) return true;
        await gate.WaitAsync();
        try
        {
            if (DateTime.Now < pauseUntil) return false;
            u.Tries++;
            var url = "https://lrclib.net/api/get?track_name=" + Uri.EscapeDataString(u.Track) + "&artist_name=" + Uri.EscapeDataString(u.Artist)
                + "&album_name=" + Uri.EscapeDataString(u.Album) + "&duration=" + u.Duration.ToString(System.Globalization.CultureInfo.InvariantCulture);
            using var res = await http.GetAsync(url);
            if ((int)res.StatusCode is 429 or 503)
            {
                var wait = res.Headers.RetryAfter?.Delta?.TotalSeconds ?? (res.Headers.RetryAfter?.Date is DateTimeOffset at ? (at - DateTimeOffset.UtcNow).TotalSeconds : 60);
                pauseUntil = DateTime.Now.AddSeconds(Math.Max(1, wait));
                log("lrclib uploads: busy, waiting " + Math.Round(wait) + " s");
                return false;
            }
            long? found = null;
            if (res.IsSuccessStatusCode)
            {
                using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync());
                found = Exact(doc.RootElement, u);
            }
            else if ((int)res.StatusCode != 404) { log("lrclib uploads: HTTP " + (int)res.StatusCode); return false; }
            // (Not it, or none: LRCLIB's get matches names exactly but for accents, so an entry written
            // without them, "Beslic" for "Bešlić", is only found by searching. Looked for among the
            // song's entries, after a gap.)
            if (found == null)
            {
                await Task.Delay(TimeSpan.FromSeconds(3));
                using var res2 = await http.GetAsync("https://lrclib.net/api/search?q=" + Uri.EscapeDataString(NoAccents(u.Track + " " + u.Artist)));
                if (res2.IsSuccessStatusCode)
                {
                    using var doc2 = JsonDocument.Parse(await res2.Content.ReadAsStringAsync());
                    if (doc2.RootElement.ValueKind == JsonValueKind.Array)
                        foreach (var e in doc2.RootElement.EnumerateArray()) if (Exact(e, u) is long id2) { found = id2; break; }
                }
            }
            log("lrclib uploads: " + (found != null ? "found" : "not there yet") + ", try " + u.Tries);
            if (found != null) u.Id = found;
            Save();
            if (found != null) changed();
            return found != null || u.Tries >= MostTries || DateTime.Now - u.At >= LookFor;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            log("lrclib uploads: failed, " + ex.GetType().Name);
            return false;
        }
        finally
        {
            // (A gap before the next request to LRCLIB from here.)
            await Task.Delay(TimeSpan.FromSeconds(3));
            gate.Release();
        }
    }

    // An entry's number when it's the one the upload went under: these very names and about this length
    // (LRCLIB files an upload under an entry up to 2 s longer or shorter: Morning After Dark went under
    // one a second longer).
    static long? Exact(JsonElement e, Upload u)
    {
        if (e.ValueKind != JsonValueKind.Object) return null;
        string S(string n) => e.TryGetProperty(n, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
        double dur = e.TryGetProperty("duration", out var dv) && dv.ValueKind == JsonValueKind.Number ? dv.GetDouble() : -100;
        return e.TryGetProperty("id", out var idv) && idv.TryGetInt64(out var id) && id > 0 && Math.Abs(dur - u.Duration) <= 2
            && Loose(S("trackName"), u.Track) && Loose(S("artistName"), u.Artist) && Loose(S("albumName"), u.Album) ? id : null;
    }

    // Names as LRCLIB matches them: it keeps an upload under an entry written a little differently
    // ("Major Lazer, Nyla, Fuse ODG" went under "Major Lazer/Nyla/Fuse ODG", "Halid Bešlić" under
    // "Halid Beslic", "Don't Worry (with Ray Dalton) - Radio Edit" under "... (Radio Edit)"). So only
    // letters and digits count, without accents and case.
    static bool Loose(string? a, string? b) => Fold(a) == Fold(b);
    // Text without accents, for LRCLIB's search (which finds nothing for "Bešlić" but "Beslic" finds both).
    static string NoAccents(string s) => new(s.Replace('đ', 'd').Replace('Đ', 'D').Normalize(System.Text.NormalizationForm.FormD)
        .Where(c => System.Globalization.CharUnicodeInfo.GetUnicodeCategory(c) != System.Globalization.UnicodeCategory.NonSpacingMark).ToArray());
    static string Fold(string? s)
    {
        var sb = new System.Text.StringBuilder();
        foreach (var c in (s ?? "").Replace('đ', 'd').Replace('Đ', 'D').Replace("ß", "ss").Normalize(System.Text.NormalizationForm.FormD))
            if (char.IsLetterOrDigit(c)) sb.Append(char.ToLowerInvariant(c));
        return sb.ToString();
    }

    static void Save()
    {
        if (!TakeUnread()) return; // (saved with the next one)
        try
        {
            string json; lock (lk) json = JsonSerializer.Serialize(list);
            var tmp = file + ".tmp";
            File.WriteAllText(tmp, json);
            File.Move(tmp, file, true);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { log("lrclib uploads: not saved, " + ex.GetType().Name); }
    }
}
