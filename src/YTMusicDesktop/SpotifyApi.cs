using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Windows;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace YTMusicDesktop;

// Spotify's official Web API, for linking playlists (2026-12-10): reading a playlist's songs, adding and taking
// songs away, finding a song. It goes through the person's OWN Spotify developer app (its Client ID, given in
// Settings; Spotify asks the app's owner to have Premium). Sign-in is Spotify's own page in a small window of
// its own (the hidden Spotify page keeps playing undisturbed); its answer comes back on a 127.0.0.1 address
// that is caught here before anything is sent there, so no local server runs. The sign-in token never leaves
// this side: the interface only asks for playlists and songs, and gets names, ids and lengths back.
public partial class MainWindow
{
    const string SpApiRedirect = "http://127.0.0.1:43117/callback";
    const string SpApiScopes = "playlist-read-private playlist-read-collaborative playlist-modify-private playlist-modify-public";
    const string SpApiBase = "https://api.spotify.com/v1/";
    // (While telnes is being made, songs are only ever added or taken away in playlists named like this.)
    const string SpTestPrefix = "telnes link test";
    static readonly Regex SpClientIdShape = new(@"\A[0-9a-f]{32}\z");
    static readonly HttpClient spApiHttp = new() { Timeout = TimeSpan.FromSeconds(20), MaxResponseContentBufferSize = 8_000_000 };
    readonly SemaphoreSlim spApiTurn = new(1, 1); // (one request at a time)

    string SpApiIdFile => Path.Combine(dataDir, "spotify-api.json");
    string SpApiTokenFile => Path.Combine(dataDir, "spotify-api.key");
    string? spAccess; DateTime spAccessUntil; string? spMe;
    readonly Dictionary<string, (string name, bool mine)> spLists = new();
    Window? spSignInWindow;

    string SpClientId()
    {
        try
        {
            if (!File.Exists(SpApiIdFile)) return "";
            using var doc = JsonDocument.Parse(File.ReadAllText(SpApiIdFile));
            var id = doc.RootElement.TryGetProperty("clientId", out var c) && c.ValueKind == JsonValueKind.String ? c.GetString() ?? "" : "";
            return SpClientIdShape.IsMatch(id) ? id : "";
        }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException) { return ""; }
    }
    string? SpRefresh()
    {
        try { return File.Exists(SpApiTokenFile) ? Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(SpApiTokenFile), null, DataProtectionScope.CurrentUser)) : null; }
        catch (Exception e) when (e is IOException or CryptographicException or UnauthorizedAccessException) { return null; }
    }
    void SpKeepRefresh(string? token)
    {
        try
        {
            if (string.IsNullOrEmpty(token)) { if (File.Exists(SpApiTokenFile)) File.Delete(SpApiTokenFile); }
            else File.WriteAllBytes(SpApiTokenFile, ProtectedData.Protect(Encoding.UTF8.GetBytes(token), null, DataProtectionScope.CurrentUser));
        }
        catch (Exception e) when (e is IOException or CryptographicException or UnauthorizedAccessException) { Log("spotify api token not kept " + e.GetType().Name); }
    }

    /// <summary>The interface's asks: {op, rid, ...}. Every answer is {type:'spApi', rid, ok, why?, data?}.</summary>
    async void SpApi(string? ask)
    {
        string op = "", rid = "";
        JsonElement r = default;
        JsonDocument? doc = null;
        try
        {
            doc = JsonDocument.Parse(ask ?? "{}");
            r = doc.RootElement;
            op = r.TryGetProperty("op", out var o) && o.ValueKind == JsonValueKind.String ? o.GetString() ?? "" : "";
            rid = r.TryGetProperty("rid", out var i) && i.ValueKind == JsonValueKind.String ? i.GetString() ?? "" : "";
            if (rid.Length > 40) rid = "";
            string S(string n) => r.TryGetProperty(n, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
            string[] Ids(string n) => r.TryGetProperty(n, out var v) && v.ValueKind == JsonValueKind.Array
                ? v.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.String).Select(x => x.GetString() ?? "").Where(x => SpotifyIdShape.IsMatch(x)).Distinct().Take(10000).ToArray() : []; // (all of them: past 500 they were left out, and counted as done)
            switch (op)
            {
                case "status":
                    SpTell(rid, true, "", new { clientId = SpClientId().Length > 0, signedIn = SpRefresh() != null });
                    return;
                case "setClientId":
                {
                    var id = S("clientId").Trim().ToLowerInvariant();
                    if (!SpClientIdShape.IsMatch(id)) { SpTell(rid, false, "badClientId"); return; }
                    File.WriteAllText(SpApiIdFile, JsonSerializer.Serialize(new { clientId = id }));
                    SpKeepRefresh(null); spAccess = null; spMe = null; spLists.Clear();
                    Log("spotify api client id kept");
                    SpTell(rid, true);
                    return;
                }
                case "forget":
                    SpKeepRefresh(null); spAccess = null; spMe = null; spLists.Clear();
                    try { if (File.Exists(SpApiIdFile)) File.Delete(SpApiIdFile); } catch (IOException) { }
                    Log("spotify api forgotten");
                    SpTell(rid, true);
                    return;
                case "signIn":
                    await SpSignIn(rid);
                    return;
                case "playlists":
                    await SpCall(rid, SpPlaylists);
                    return;
                case "read":
                {
                    var id = S("playlist");
                    if (!SpotifyIdShape.IsMatch(id)) { SpTell(rid, false, "notFound"); return; }
                    await SpCall(rid, () => SpRead(id));
                    return;
                }
                case "search":
                {
                    var q = S("q").Trim();
                    if (q.Length is 0 or > 200) { SpTell(rid, true, "", Array.Empty<object>()); return; }
                    await SpCall(rid, () => SpSearch(q));
                    return;
                }
                case "add" or "remove":
                {
                    var id = S("playlist");
                    var tracks = Ids("tracks");
                    if (!SpotifyIdShape.IsMatch(id) || tracks.Length == 0) { SpTell(rid, false, "notFound"); return; }
                    await SpCall(rid, () => SpChange(id, tracks, op == "add"));
                    return;
                }
            }
            SpTell(rid, false, "unknown");
        }
        catch (JsonException) { SpTell(rid, false, "failed"); }
        catch (IOException) { SpTell(rid, false, "failed"); }
        finally { doc?.Dispose(); }
    }

    void SpTell(string rid, bool ok, string why = "", object? data = null)
    {
        if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "spApi", rid, ok, why, data }));
    }

    // An answer from Spotify that wasn't what was asked: why, in a word the interface knows.
    sealed class SpFail(string why) : Exception(why) { public string Why { get; } = why; }

    async Task SpCall(string rid, Func<Task<object>> job)
    {
        await spApiTurn.WaitAsync();
        try { SpTell(rid, true, "", await job()); }
        catch (SpFail f) { Log("spotify api " + f.Why); SpTell(rid, false, f.Why); }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException or InvalidOperationException)
        { Log("spotify api failed " + e.GetType().Name); SpTell(rid, false, "failed"); }
        finally { spApiTurn.Release(); }
    }

    // ---------- signing in (authorization code with PKCE: no secret) ----------
    string? spVerifier, spState, spSignInRid;

    static string B64Url(byte[] b) => Convert.ToBase64String(b).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    async Task SpSignIn(string rid)
    {
        var client = SpClientId();
        if (client.Length == 0) { SpTell(rid, false, "noClient"); return; }
        if (environment == null) { SpTell(rid, false, "failed"); return; }
        spVerifier = B64Url(RandomNumberGenerator.GetBytes(48));
        spState = B64Url(RandomNumberGenerator.GetBytes(16));
        spSignInRid = rid;
        var challenge = B64Url(SHA256.HashData(Encoding.ASCII.GetBytes(spVerifier)));
        var url = "https://accounts.spotify.com/authorize?response_type=code&client_id=" + client
            + "&scope=" + Uri.EscapeDataString(SpApiScopes) + "&redirect_uri=" + Uri.EscapeDataString(SpApiRedirect)
            + "&code_challenge_method=S256&code_challenge=" + challenge + "&state=" + spState;
        spSignInWindow?.Close();
        var view = new WebView2();
        var w = new Window { Title = "Sign in to Spotify for telnes", Width = 520, Height = 760, Owner = this, WindowStartupLocation = WindowStartupLocation.CenterOwner, Content = view };
        spSignInWindow = w;
        w.Closed += (_, _) =>
        {
            if (spSignInWindow == w) spSignInWindow = null;
            if (spSignInRid != null) { SpTell(spSignInRid, false, "cancelled"); spSignInRid = null; }
        };
        w.Show();
        await view.EnsureCoreWebView2Async(environment);
        view.CoreWebView2.NavigationStarting += (_, e) =>
        {
            if (e.Uri.StartsWith(SpApiRedirect, StringComparison.Ordinal))
            {
                e.Cancel = true; // (nothing is sent to 127.0.0.1: the answer is read from the address)
                _ = SpSignedIn(new Uri(e.Uri), w);
                return;
            }
            if (Uri.TryCreate(e.Uri, UriKind.Absolute, out var u) && !SpotifyAllowed(u)) { e.Cancel = true; OpenInBrowser(u); }
        };
        view.CoreWebView2.NewWindowRequested += (_, e) =>
        {
            e.Handled = true;
            if (Uri.TryCreate(e.Uri, UriKind.Absolute, out var u)) { if (SpotifyAllowed(u)) view.CoreWebView2.Navigate(e.Uri); else OpenInBrowser(u); }
        };
        view.CoreWebView2.Navigate(url);
        Log("spotify api sign-in shown");
    }

    async Task SpSignedIn(Uri back, Window w)
    {
        var rid = spSignInRid ?? "";
        spSignInRid = null;
        var q = System.Web.HttpUtility.ParseQueryString(back.Query);
        string? code = q["code"], state = q["state"], error = q["error"];
        w.Close();
        if (error != null || code == null || state != spState || spVerifier == null)
        { Log("spotify api sign-in refused"); SpTell(rid, false, error == "access_denied" ? "cancelled" : "failed"); return; }
        try
        {
            var got = await SpToken(new Dictionary<string, string>
            {
                ["grant_type"] = "authorization_code", ["code"] = code, ["redirect_uri"] = SpApiRedirect,
                ["client_id"] = SpClientId(), ["code_verifier"] = spVerifier,
            });
            spVerifier = null;
            Log(got ? "spotify api signed in" : "spotify api sign-in failed");
            SpTell(rid, got, got ? "" : "failed");
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException)
        { Log("spotify api sign-in failed " + e.GetType().Name); SpTell(rid, false, "failed"); }
    }

    /// <summary>Asks Spotify's token address; keeps the access token in memory and the refresh token (encrypted) on disk.</summary>
    async Task<bool> SpToken(Dictionary<string, string> form)
    {
        using var res = await spApiHttp.PostAsync("https://accounts.spotify.com/api/token", new FormUrlEncodedContent(form));
        if (!res.IsSuccessStatusCode)
        {
            if (res.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.Unauthorized) { SpKeepRefresh(null); spAccess = null; }
            return false;
        }
        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync());
        var t = doc.RootElement;
        spAccess = t.GetProperty("access_token").GetString();
        spAccessUntil = DateTime.UtcNow.AddSeconds((t.TryGetProperty("expires_in", out var x) && x.ValueKind == JsonValueKind.Number ? x.GetInt32() : 3600) - 60);
        // (A refresh may send a new refresh token; the old one then stops working.)
        if (t.TryGetProperty("refresh_token", out var rt) && rt.ValueKind == JsonValueKind.String) SpKeepRefresh(rt.GetString());
        return !string.IsNullOrEmpty(spAccess);
    }

    async Task<string> SpAccess()
    {
        if (spAccess != null && DateTime.UtcNow < spAccessUntil) return spAccess;
        var client = SpClientId();
        if (client.Length == 0) throw new SpFail("noClient");
        var refresh = SpRefresh() ?? throw new SpFail("signedOut");
        if (!await SpToken(new Dictionary<string, string> { ["grant_type"] = "refresh_token", ["refresh_token"] = refresh, ["client_id"] = client }))
            throw new SpFail("signedOut");
        return spAccess!;
    }

    /// <summary>One Web API request; waits and tries again (twice) when Spotify says to slow down.</summary>
    async Task<JsonDocument?> SpSend(HttpMethod method, string path, object? body = null)
    {
        for (var attempt = 0; ; attempt++)
        {
            using var req = new HttpRequestMessage(method, path.StartsWith("https://", StringComparison.Ordinal) ? path : SpApiBase + path);
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", await SpAccess());
            if (body != null) req.Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");
            using var res = await spApiHttp.SendAsync(req);
            if (res.StatusCode == HttpStatusCode.TooManyRequests && attempt < 2)
            {
                var wait = res.Headers.RetryAfter?.Delta ?? TimeSpan.FromSeconds(2);
                if (wait > TimeSpan.FromSeconds(30)) throw new SpFail("busy");
                await Task.Delay(wait + TimeSpan.FromMilliseconds(300));
                continue;
            }
            if (res.StatusCode == HttpStatusCode.Unauthorized && attempt < 1) { spAccess = null; continue; }
            if (res.StatusCode == HttpStatusCode.Forbidden) throw new SpFail("denied");
            if (res.StatusCode == HttpStatusCode.NotFound) throw new SpFail("notFound");
            if (res.StatusCode == HttpStatusCode.TooManyRequests) throw new SpFail("busy");
            if (res.StatusCode == HttpStatusCode.BadRequest) throw new SpFail("badRequest");
            if (!res.IsSuccessStatusCode) throw new SpFail("failed");
            var text = await res.Content.ReadAsStringAsync();
            return text.Length == 0 ? null : JsonDocument.Parse(text);
        }
    }

    static string Str(JsonElement e, string n) => e.ValueKind == JsonValueKind.Object && e.TryGetProperty(n, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";

    // A song as the interface gets it: its id, names, album and length (seconds). Null for local files and podcasts.
    /// <summary>A cover's address, when it's one of the places Spotify keeps its pictures (a playlist's own
    /// cover, or four albums in one, isn't where albums' covers are); "" for anything else.</summary>
    static string SpArt(string url) =>
        url.Length <= 400 && Uri.TryCreate(url, UriKind.Absolute, out var u) && u.Scheme == Uri.UriSchemeHttps
        && (u.Host is "i.scdn.co" or "mosaic.scdn.co" || u.Host.EndsWith(".spotifycdn.com", StringComparison.Ordinal)) ? url : "";

    static object? SpSong(JsonElement t)
    {
        if (t.ValueKind != JsonValueKind.Object || Str(t, "type") is not ("track" or "")) return null;
        if (t.TryGetProperty("is_local", out var l) && l.ValueKind == JsonValueKind.True) return null;
        var id = Str(t, "id");
        if (!SpotifyIdShape.IsMatch(id)) return null;
        var title = Str(t, "name");
        if (title.Length is 0 or > 300) return null;
        var artists = t.TryGetProperty("artists", out var a) && a.ValueKind == JsonValueKind.Array
            ? string.Join(", ", a.EnumerateArray().Select(x => Str(x, "name")).Where(x => x.Length is > 0 and <= 200).Take(6)) : "";
        var album = t.TryGetProperty("album", out var al) ? al : default;
        var albumName = Str(album, "name");
        var albumId = Str(album, "id");
        var art = album.ValueKind == JsonValueKind.Object && album.TryGetProperty("images", out var im) && im.ValueKind == JsonValueKind.Array
            ? im.EnumerateArray().Select(x => Str(x, "url")).LastOrDefault(u => u.StartsWith("https://i.scdn.co/", StringComparison.Ordinal)) ?? "" : "";
        var dur = t.TryGetProperty("duration_ms", out var d) && d.ValueKind == JsonValueKind.Number ? Math.Round(d.GetDouble() / 1000) : 0;
        return new { id, title, artist = artists, album = albumName.Length <= 300 ? albumName : "", albumId = SpotifyIdShape.IsMatch(albumId) ? albumId : "", art = art.Length <= 400 ? art : "", dur };
    }

    async Task<object> SpPlaylists()
    {
        if (spMe == null) { using var me = await SpSend(HttpMethod.Get, "me"); spMe = me == null ? "" : Str(me.RootElement, "id"); }
        var lists = new List<object>();
        string? next = "me/playlists?limit=50";
        while (next != null && lists.Count < 1000)
        {
            using var page = await SpSend(HttpMethod.Get, next);
            if (page == null) break;
            var p = page.RootElement;
            foreach (var x in p.TryGetProperty("items", out var items) && items.ValueKind == JsonValueKind.Array ? items.EnumerateArray() : Enumerable.Empty<JsonElement>())
            {
                var id = Str(x, "id"); var name = Str(x, "name");
                if (!SpotifyIdShape.IsMatch(id) || name.Length is 0 or > 200) continue;
                var owner = x.TryGetProperty("owner", out var o) ? Str(o, "id") : "";
                var collab = x.TryGetProperty("collaborative", out var c) && c.ValueKind == JsonValueKind.True;
                var mine = owner == spMe || collab;
                // (The count sits under "items" now, "tracks" before the 2026 changes.)
                var count = 0;
                foreach (var k in new[] { "items", "tracks" })
                    if (x.TryGetProperty(k, out var t) && t.ValueKind == JsonValueKind.Object && t.TryGetProperty("total", out var tot) && tot.ValueKind == JsonValueKind.Number) count = tot.GetInt32();
                var art = x.TryGetProperty("images", out var im) && im.ValueKind == JsonValueKind.Array
                    ? im.EnumerateArray().Select(i => SpArt(Str(i, "url"))).FirstOrDefault(u => u.Length > 0) ?? "" : "";
                spLists[id] = (name, mine);
                lists.Add(new { id, name, mine, count, art });
            }
            next = Str(p, "next") is { Length: > 0 } n && n.StartsWith(SpApiBase, StringComparison.Ordinal) ? n : null;
        }
        return lists;
    }

    async Task<object> SpRead(string playlist)
    {
        var songs = new List<object>();
        int rows = 0, total = 0;
        string? next = $"playlists/{playlist}/items?limit=100&additional_types=track";
        while (next != null && songs.Count < 5000)
        {
            using var page = await SpSend(HttpMethod.Get, next);
            if (page == null) break;
            var p = page.RootElement;
            if (p.TryGetProperty("total", out var all) && all.ValueKind == JsonValueKind.Number) total = all.GetInt32();
            foreach (var x in p.TryGetProperty("items", out var items) && items.ValueKind == JsonValueKind.Array ? items.EnumerateArray() : Enumerable.Empty<JsonElement>())
            {
                rows++;
                // (The song sits under "item" now, "track" before the 2026 changes.)
                var t = x.TryGetProperty("item", out var it) && it.ValueKind == JsonValueKind.Object ? it : x.TryGetProperty("track", out var tr) ? tr : default;
                if (SpSong(t) is { } s) songs.Add(s);
            }
            next = Str(p, "next") is { Length: > 0 } n && n.StartsWith(SpApiBase, StringComparison.Ordinal) ? n : null;
        }
        // (nameless: entries that aren't a song with an id and a name: files of the person's own, and songs Spotify took
        // away. One of those mustn't look taken out of the playlist: plsync.js.)
        return new { songs, nameless = Math.Max(rows, total) - songs.Count };
    }

    async Task<object> SpSearch(string q)
    {
        using var doc = await SpSend(HttpMethod.Get, "search?type=track&limit=10&q=" + Uri.EscapeDataString(q));
        var found = new List<object>();
        if (doc != null && doc.RootElement.TryGetProperty("tracks", out var t) && t.TryGetProperty("items", out var items) && items.ValueKind == JsonValueKind.Array)
            foreach (var x in items.EnumerateArray()) if (SpSong(x) is { } s) found.Add(s);
        return found;
    }

    async Task<object> SpChange(string playlist, string[] tracks, bool add)
    {
        if (!spLists.TryGetValue(playlist, out var known))
        {
            using var d = await SpSend(HttpMethod.Get, $"playlists/{playlist}?fields=name");
            known = (d == null ? "" : Str(d.RootElement, "name"), true);
        }
#if DEBUG
        // (While telnes is being made, its test copies never change a real playlist.)
        if (!known.name.StartsWith(SpTestPrefix, StringComparison.OrdinalIgnoreCase)) throw new SpFail("test");
        if (probeDir != null && !known.name.StartsWith(SpTestPrefix, StringComparison.OrdinalIgnoreCase)) throw new SpFail("test");
#endif
        var uris = tracks.Select(t => "spotify:track:" + t).ToArray();
        for (var i = 0; i < uris.Length; i += 100)
        {
            var part = uris.Skip(i).Take(100).ToArray();
            if (add) { using var _ = await SpSend(HttpMethod.Post, $"playlists/{playlist}/items", new { uris = part }); }
            else
            {
                // (Taking away: the 2026 address wants "items"; older ones wanted "tracks".)
                try { using var _ = await SpSend(HttpMethod.Delete, $"playlists/{playlist}/items", new { items = part.Select(u => new { uri = u }) }); }
                catch (SpFail f) when (f.Why == "badRequest") { using var _ = await SpSend(HttpMethod.Delete, $"playlists/{playlist}/items", new { tracks = part.Select(u => new { uri = u }) }); }
            }
            if (i + 100 < uris.Length) await Task.Delay(400);
        }
        Log($"spotify api {(add ? "added" : "removed")} {tracks.Length}");
        return new { count = tracks.Length };
    }

    // ---------- the same without the Web API: through Spotify's hidden page (spotify-bridge.js) ----------
    /// <summary>{op: 'lists'|'read'|'change', rid, playlist?, name?, track?, album?, title?, q?, on?}; answered as {type:'spPage', op, rid, ...}.</summary>
    void SpPage(string? ask)
    {
        string op = "", rid = "", playlist = "", name = "", track = "", album = "", title = "", q = ""; bool on = false;
        try
        {
            using var doc = JsonDocument.Parse(ask ?? "{}");
            var r = doc.RootElement;
            string S(string n) => r.TryGetProperty(n, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
            op = S("op"); rid = S("rid"); playlist = S("playlist"); name = S("name"); track = S("track"); album = S("album"); title = S("title"); q = S("q");
            on = r.TryGetProperty("on", out var o) && o.ValueKind == JsonValueKind.True;
        }
        catch (JsonException) { }
        if (rid.Length > 40) rid = "";
        void No(string why) { if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "spPage", op, rid, ok = false, why })); }
        if (!spotifyOn || Spotify.CoreWebView2 == null) { No("off"); return; }
        if (!spotifySignedIn) { No("signedOut"); return; }
        switch (op)
        {
            case "lists":
                SpRoom(true);
                Spotify.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd = "plLists", rid }));
                return;
            case "read" when SpotifyIdShape.IsMatch(playlist):
                SpRoom(true);
                Spotify.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd = "plRead", rid, playlist }));
                return;
            case "change" when SpotifyIdShape.IsMatch(playlist) && SpotifyIdShape.IsMatch(track) && name.Length is > 0 and <= 150:
            {
                var test = false;
#if DEBUG
                test = true; // (while telnes is being made, its test copies never change a real playlist)
#endif
                if (test && !name.StartsWith(SpTestPrefix, StringComparison.OrdinalIgnoreCase)) { No("test"); return; }
                if (on && !SpotifyIdShape.IsMatch(album)) { No("notFound"); return; }
                Log("spotify page playlist " + (on ? "add" : "remove"));
                Spotify.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd = "plChange", rid, playlist, track, album, title = title.Length <= 300 ? title : "", q = q.Length <= 200 ? q : "", name, on }));
                return;
            }
        }
        No("notFound");
    }

    // Spotify's page draws only the rows in view, and folds its library up when it's narrow. Out of sight it's as
    // big as telnes' window: a few pixels high while that is minimized. So while its lists are read, the page is
    // told it has a screen's room (nothing on screen changes size), and then the window's own again.
    // (Put on screen meanwhile, it gets the window's size at once, else it stood there small until the reading was done:
    // ShowPage, and TopBar.cs as the window comes back. 2026-12-31)
    int spRoomTurn;
    bool spRoomy;
    void SpRoomOnScreen() { if (spRoomy && spotifyPage && WindowState != WindowState.Minimized) SpRoom(false); }
    async void SpRoom(bool roomy)
    {
        var turn = ++spRoomTurn;
        try
        {
            if (Spotify.CoreWebView2 is not { } core) return;
            spRoomy = roomy && !(spotifyPage && WindowState != WindowState.Minimized);
            if (!roomy) { await core.CallDevToolsProtocolMethodAsync("Emulation.clearDeviceMetricsOverride", "{}"); return; }
            if (spotifyPage && WindowState != WindowState.Minimized) return; // (on screen: it has room, and mustn't jump)
            await core.CallDevToolsProtocolMethodAsync("Emulation.setDeviceMetricsOverride", """{"width":1440,"height":1000,"deviceScaleFactor":0,"mobile":false}""");
            await Task.Delay(TimeSpan.FromMinutes(5)); // (an answer that never came)
            if (turn == spRoomTurn) SpRoom(false);
        }
        catch (Exception e) when (e is InvalidOperationException or System.Runtime.InteropServices.COMException or ArgumentException) { Log("spotify page room " + e.GetType().Name); }
    }

    // What the page answered, checked: ids of Spotify's shape, names, lengths and covers only.
    void SpPageAnswer(string type, JsonElement root)
    {
        var op = type switch { "plLists" => "lists", "plRead" => "read", _ => "change" };
        var rid = Str(root, "rid"); if (rid.Length > 40) rid = "";
        var ok = root.TryGetProperty("ok", out var o) && o.ValueKind == JsonValueKind.True;
        var part = root.TryGetProperty("part", out var pt) && pt.ValueKind == JsonValueKind.True; // (a long playlist's first songs, ahead of the rest)
        var sure = root.TryGetProperty("sure", out var su) && su.ValueKind == JsonValueKind.True; // (a change Spotify showed)
        var tooLong = root.TryGetProperty("long", out var tl) && tl.ValueKind == JsonValueKind.True; // (a playlist with more rows than are read)
        var nameless = root.TryGetProperty("nameless", out var nl) && nl.ValueKind == JsonValueKind.Number ? Math.Clamp(nl.GetInt32(), 0, 100000) : 0;
        var why = Str(root, "why"); if (why.Length > 20) why = "failed";
        if (op != "change" && !part && why != "replaced") SpRoom(false); // (a newer reading still needs the room)
        var lists = new List<object>(); var songs = new List<object>();
        if (root.TryGetProperty("lists", out var l) && l.ValueKind == JsonValueKind.Array)
            foreach (var x in l.EnumerateArray().Take(500))
            {
                var id = Str(x, "id"); var name = Str(x, "name");
                if (SpotifyIdShape.IsMatch(id) && name.Length is > 0 and <= 150) lists.Add(new { id, name, art = SpArt(Str(x, "art")) });
            }
        if (root.TryGetProperty("songs", out var s) && s.ValueKind == JsonValueKind.Array)
            foreach (var x in s.EnumerateArray().Take(5000))
            {
                var id = Str(x, "id"); var title = Str(x, "title");
                if (!SpotifyIdShape.IsMatch(id) || title.Length is 0 or > 300) continue;
                var artist = Str(x, "artist"); var album = Str(x, "album"); var albumId = Str(x, "albumId");
                var dur = x.TryGetProperty("dur", out var d) && d.ValueKind == JsonValueKind.Number ? Math.Clamp(d.GetDouble(), 0, 7200) : 0;
                songs.Add(new { id, title, artist = artist.Length <= 600 ? artist : "", album = album.Length <= 300 ? album : "", albumId = SpotifyIdShape.IsMatch(albumId) ? albumId : "", dur, art = SpArt(Str(x, "art")) });
            }
        if (op == "change") Log("spotify page playlist change " + (ok ? "done" : why));
        if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "spPage", op, rid, ok, part, sure, @long = tooLong, nameless, why, lists, songs }));
    }
}
