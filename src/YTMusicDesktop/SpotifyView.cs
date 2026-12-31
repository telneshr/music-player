using System.IO;
using System.Text.Json;
using System.Windows;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace YTMusicDesktop;

// Spotify's own web page, kept running off-screen beside the YouTube one, in the same browser. A song
// plays from one page or the other: whichever starts playing becomes the source, and the other is paused.
// Its page is shown in the window only to sign in or to pick music there. Nothing is copied out of it:
// it reports what it plays (spotify-bridge.js), the way the YouTube page does.
public partial class MainWindow
{
    const string SpotifyHome = "https://open.spotify.com/";
    const string SpotifyHost = "open.spotify.com";

    bool spotifyOn, spotifySignedIn, spotifyPage;
    string source = "youtube"; // which page the song now playing comes from
    // Each page's Up next, kept so the one shown follows whichever page plays.
    string? spotifyQueue, youTubeQueue;
    bool SpotifyPlays => source == "spotify";
    bool youTubePlayed, spotifyPlayed; // (each page's last report: playing or not)
    // After a restart Spotify's page holds the song last heard there, paused, with its queue. While that song
    // waits to continue, Up next is Spotify's, and play continues it there (2026-12-11: telnes started it
    // again from its album, so Spotify's queue was lost).
    string spotifyLoadedId = "";
    bool spotifyLoadedTold;
    bool upNextSpotify;

    // A page takes over only as it starts playing, not on every report that it plays: the report sent just
    // before it was paused for the other page would otherwise take it back.
    static bool Started(ref bool before, bool now)
    {
        var started = now && !before;
        before = now;
        return started;
    }

    string SpotifyFile => Path.Combine(dataDir, "spotify.json");

    async Task StartSpotify(CoreWebView2Environment env)
    {
        spotifyOn = File.Exists(SpotifyFile);
#if DEBUG
        if (Environment.GetCommandLineArgs().Contains("--spotify")) spotifyOn = true;
#endif
        if (!spotifyOn) return;
        Place(Spotify, false);
        Spotify.Visibility = Visibility.Visible;
        if (Spotify.CoreWebView2 == null)
        {
            await Spotify.EnsureCoreWebView2Async(env);
            var core = Spotify.CoreWebView2!;
            SetUpCore(core);
            core.NavigationStarting += OnSpotifyNavigationStarting;
            core.NewWindowRequested += OnSpotifyNewWindowRequested;
            core.PermissionRequested += OnPermissionRequested;
            core.WebMessageReceived += OnSpotifyMessage;
            core.DOMContentLoaded += (_, _) => TellShown();
            core.NavigationCompleted += (_, e) => OnPageLoaded(core, e);
            core.SourceChanged += (_, _) => ShowSignBar();
            await core.AddScriptToExecuteOnDocumentCreatedAsync(BridgeScript("spotify-bridge.js"));
        }
        Place(Spotify, false);
        InEnglish(Spotify.CoreWebView2!);
        Spotify.CoreWebView2!.Navigate(SpotifyHome);
        Log("spotify started");
    }

    // Spotify's page comes in Windows' language, and its buttons are told apart by their English names
    // (spotify-bridge.js): on a Croatian Windows nothing telnes asked for there played. The cookie is the one
    // Spotify's own language setting writes. (2026-12-24)
    static void InEnglish(CoreWebView2 core)
    {
        core.CookieManager.DeleteCookies("sp_locale", SpotifyHome);
        core.CookieManager.AddOrUpdateCookie(core.CookieManager.CreateCookie("sp_locale", "en", ".spotify.com", "/"));
    }
    bool spotifyLangNoted;

    // The setting: on starts Spotify's page and shows it (to sign in, or pick something); off closes it.
    async Task SetSpotify(bool on)
    {
        try
        {
            if (on) File.WriteAllText(SpotifyFile, "{}");
            else if (File.Exists(SpotifyFile)) File.Delete(SpotifyFile);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { Log("spotify setting " + e.GetType().Name); }
        if (on && environment != null)
        {
            await StartSpotify(environment);
            ShowPage(true, true);
        }
        else if (!on && spotifyOn)
        {
            if (SpotifyPlays) UseSource("youtube");
            spotifyOn = false;
            if (spotifyPage) ShowPage(false);
            Spotify.CoreWebView2?.Navigate("about:blank");
            Spotify.Visibility = Visibility.Collapsed;
            Log("spotify stopped");
        }
        SendSpotify();
    }

    void SendSpotify()
    {
        if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "spotify", on = spotifyOn }));
        SendAccount();
    }

    // A page on screen fills the window; off it, it sits past the window's left edge, still running.
    void Place(WebView2 view, bool shown)
    {
        if (shown)
        {
            view.ClearValue(WidthProperty);
            view.HorizontalAlignment = HorizontalAlignment.Stretch;
            view.Margin = new Thickness(0);
        }
        else
        {
            var width = Math.Max(ActualWidth, 800);
            view.Width = width;
            view.HorizontalAlignment = HorizontalAlignment.Left;
            view.Margin = new Thickness(-(width + 200), 0, 0, 0);
        }
    }

    void OnSpotifyMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!spotifyOn || HostOf(e.Source) != SpotifyHost) return;
        var json = e.WebMessageAsJson;
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        var type = root.TryGetProperty("type", out var t) ? t.GetString() : null;
        if (type == "error") { Log("spotify command failed " + json); return; }
        if (type == "volume") { PageVolume(root, "spotify"); return; }
        if (type == "played") { SpotifyPlayed(root); return; }
        // (A song the page never started: the interface plays it from YouTube Music. Names and times only.)
        if (type == "stuck")
        {
            Log("spotify song never started");
            string Str(string n) => root.TryGetProperty(n, out var v) && v.ValueKind == JsonValueKind.String ? (v.GetString() ?? "")[..Math.Min(300, (v.GetString() ?? "").Length)] : "";
            double Num(string n) => root.TryGetProperty(n, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDouble() : 0;
            if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "spotifyStuck", source = "spotify", id = Str("id"), title = Str("title"), artist = Str("artist"), album = Str("album"), dur = Num("dur"), pos = Num("pos") }));
            return;
        }
        if (type == "found") { SpotifyFound(root); return; }
        if (type == "queued") { SpotifyQueued(root); return; }
        if (type == "queueChanged") { SpotifyQueueChanged(root); return; }
        if (type == "savedIn") { SpotifySavedInAnswer(root); return; }
        if (type is "plLists" or "plRead" or "plChange") { SpPageAnswer(type, root); return; }
        if (type == "queue")
        {
            spotifyQueue = json;
            if (SpotifyPlays || upNextSpotify) ShowQueue(json);
            return;
        }
        if (type != "state") return;
#if DEBUG
        if (probeDir != null) try { File.WriteAllText(Path.Combine(probeDir, "spotify-state.json"), json); } catch (IOException) { }
#endif
        AskedVolume(root, "spotify");
        var now = root.TryGetProperty("signedIn", out var si) && si.ValueKind == JsonValueKind.True;
        if (now != spotifySignedIn) { spotifySignedIn = now; Log("spotify signedIn " + now); OnSpotifyAccount(); }
        if (!spotifyLangNoted && root.TryGetProperty("lang", out var lg) && lg.ValueKind == JsonValueKind.String && lg.GetString() is { Length: > 0 and < 20 } lang && !lang.StartsWith("en", StringComparison.OrdinalIgnoreCase))
        {
            spotifyLangNoted = true;
            NoteProblem("spotify's page is not in English: " + lang);
        }
        var playing = root.GetProperty("playing").GetBoolean();
        var loaded = root.TryGetProperty("id", out var lid) && lid.ValueKind == JsonValueKind.String ? lid.GetString() ?? "" : "";
        // (Told again once the interface is there: Spotify's page often reports before it is, at start.)
        if (loaded != spotifyLoadedId || !spotifyLoadedTold)
        {
            spotifyLoadedId = loaded;
            spotifyLoadedTold = uiReady && Ui.CoreWebView2 != null;
            if (spotifyLoadedTold) Ui.CoreWebView2!.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "spotifyLoaded", id = loaded }));
        }
        if (Started(ref spotifyPlayed, playing) && !SpotifyPlays) UseSource("spotify");
        if (!SpotifyPlays) return;
        aiListen?.OnSong("spotify"); // (the YouTube Music song the AI listened to is over: its sound comes from there only)
        OnSongState(json, root);
    }

    // The source changes when a song starts on the other page: the one before is paused.
    void UseSource(string which)
    {
        if (source == which) return;
        Log("source " + which);
        upNextSpotify = false;
        var before = source;
        source = which;
        UpdateOwnSound();
        if ((which == "spotify" ? spotifyQueue : youTubeQueue) is { } queue) ShowQueue(queue);
        var pause = JsonSerializer.Serialize(new { cmd = "pause" });
        if (before == "spotify") Spotify.CoreWebView2?.PostWebMessageAsJson(pause);
        else Player.CoreWebView2?.PostWebMessageAsJson(pause);
    }

    /// <summary>The AI has heard the YouTube Music twin of a Spotify song: Spotify's page plays on, at that
    /// moment (at: seconds) if it still holds that song (title), else its next song (at: -1).</summary>
    void SpotifyBack(string? ask)
    {
        if (!spotifyOn || SpotifyPlays) return;
        string title = ""; double at = -1;
        try
        {
            using var doc = JsonDocument.Parse(ask ?? "{}");
            var r = doc.RootElement;
            if (r.TryGetProperty("title", out var t) && t.ValueKind == JsonValueKind.String) title = t.GetString() ?? "";
            if (r.TryGetProperty("at", out var a) && a.ValueKind == JsonValueKind.Number) at = a.GetDouble();
        }
        catch (JsonException) { return; }
        if (title.Length > 300 || at > 7200) return;
        Log("spotify back " + (at >= 0 ? "at the same moment" : "to the next song"));
        Spotify.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd = "aiBack", title, value = Math.Round(at, 2) }));
    }

    // Commands about the song playing go to the page it plays on.
    // ---------- one song of a mixed playlist, played on Spotify's page (see mixes.js) ----------
    static readonly System.Text.RegularExpressions.Regex SpotifyIdShape = new(@"\A[A-Za-z0-9]{22}\z");
    static readonly string[] PlayedWhy = ["", "elsewhere", "notFound", "unavailable", "notStarted", "off", "otherList"];

    /// <summary>The interface asks for a song: by its album and title (and its own id, once known). radio: from the
    /// song's own radio (list, once known), and only else from its album (ui/songradio.js).</summary>
    /// <summary>The song waiting to continue is the one Spotify's page holds (on) or not any more (off).</summary>
    void SpotifyWaits(bool on)
    {
        on = on && spotifyOn && !SpotifyPlays;
        if (on == upNextSpotify) return;
        upNextSpotify = on;
        Log("up next from spotify " + on);
        if ((on ? spotifyQueue : youTubeQueue) is { } queue) ShowQueue(queue);
    }

    void PlayOnSpotify(string? ask)
    {
        string album = "", track = "", title = "", list = ""; var radio = false;
        try
        {
            using var doc = JsonDocument.Parse(ask ?? "{}");
            var r = doc.RootElement;
            radio = r.TryGetProperty("radio", out var ra) && ra.ValueKind == JsonValueKind.True;
            list = Str(r, "list");
            album = r.TryGetProperty("album", out var a) && a.ValueKind == JsonValueKind.String ? a.GetString() ?? "" : "";
            track = r.TryGetProperty("track", out var k) && k.ValueKind == JsonValueKind.String ? k.GetString() ?? "" : "";
            title = r.TryGetProperty("title", out var t) && t.ValueKind == JsonValueKind.String ? t.GetString() ?? "" : "";
        }
        catch (JsonException) { }
        if (!SpotifyIdShape.IsMatch(album) || title.Length is 0 or > 300) { TellPlayed(false, "notFound", ""); return; }
        if (!SpotifyIdShape.IsMatch(track)) track = "";
        if (!spotifyOn || Spotify.CoreWebView2 == null) { TellPlayed(false, "off", ""); return; }
        if (!radio || !SpotifyIdShape.IsMatch(list) || list.StartsWith(SpDj, StringComparison.Ordinal)) list = "";
        Log(radio ? "spotify play from the song's radio" + (list.Length > 0 ? ", known" : "") : "spotify play from its album");
        Spotify.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd = "playTrack", album, track, title, radio, list }));
    }

    /// <summary>A song of a Spotify playlist, played from that playlist (ui/sppage.js): {playlist, track, at, shuffle?, quick?}. Never the DJ.
    /// quick: its row isn't looked for long, as the song can be played without the playlist too.</summary>
    void PlayListOnSpotify(string? ask)
    {
        string playlist = "", track = ""; int at = 0; bool? shuffle = null; var quick = false;
        try
        {
            using var doc = JsonDocument.Parse(ask ?? "{}");
            var r = doc.RootElement;
            playlist = Str(r, "playlist"); track = Str(r, "track");
            if (r.TryGetProperty("at", out var a) && a.ValueKind == JsonValueKind.Number && a.TryGetInt32(out var n)) at = Math.Clamp(n, 0, 20000);
            if (r.TryGetProperty("shuffle", out var s) && s.ValueKind is JsonValueKind.True or JsonValueKind.False) shuffle = s.GetBoolean();
            quick = r.TryGetProperty("quick", out var q) && q.ValueKind == JsonValueKind.True;
        }
        catch (JsonException) { }
        if (!SpotifyIdShape.IsMatch(playlist)) return;
        if (!SpotifyIdShape.IsMatch(track) || playlist.StartsWith(SpDj, StringComparison.Ordinal)) { TellPlayed(false, "notFound", "", playlist); return; }
        if (!spotifyOn || Spotify.CoreWebView2 == null) { TellPlayed(false, "off", "", playlist); return; }
        Log("spotify play from a playlist");
        SpRoom(true); // (the song's row has to be drawn to be pressed)
        Spotify.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd = "playList", playlist, track, at, shuffle, quick }));
    }
    const string SpDj = "37i9dQZF1EYkqdzj"; // (Spotify's DJ: opening its page starts it)

    /// <summary>Spotify's DJ, clicked (ui/dj.js): started on the hidden Spotify page. Its answer comes as any playlist's (SpotifyPlayed).</summary>
    void StartSpotifyDj(string? playlist)
    {
        if (playlist == null || !SpotifyIdShape.IsMatch(playlist) || !playlist.StartsWith(SpDj, StringComparison.Ordinal)) return;
        if (!spotifyOn || !spotifySignedIn || Spotify.CoreWebView2 == null) { TellPlayed(false, "off", "", playlist); return; }
        Log("spotify dj asked for");
        SpRoom(true); // (its page has to be drawn for its play button)
        Spotify.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd = "playDj", playlist }));
    }

    /// <summary>Home: a Spotify playlist is opened on the Spotify page, {playlist}. Nothing is played.</summary>
    void OpenSpotifyList(string? ask)
    {
        var playlist = "";
        try
        {
            using var doc = JsonDocument.Parse(ask ?? "{}");
            playlist = doc.RootElement.TryGetProperty("playlist", out var p) && p.ValueKind == JsonValueKind.String ? p.GetString() ?? "" : "";
        }
        catch (JsonException) { }
        if (!SpotifyIdShape.IsMatch(playlist) || !spotifyOn || Spotify.CoreWebView2 == null) return;
        Spotify.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd = "openPlaylist", playlist }));
        ShowPage(true, true);
    }

    // ---------- finding a song on Spotify ("Play from Spotify when it has the song") ----------
    /// <summary>The interface asks what Spotify has for these words: {q, id}. Its search page is read; nothing is played.</summary>
    void FindOnSpotify(string? ask)
    {
        string q = "", id = "";
        try
        {
            using var doc = JsonDocument.Parse(ask ?? "{}");
            var r = doc.RootElement;
            q = r.TryGetProperty("q", out var a) && a.ValueKind == JsonValueKind.String ? a.GetString() ?? "" : "";
            id = r.TryGetProperty("id", out var k) && k.ValueKind == JsonValueKind.String ? k.GetString() ?? "" : "";
        }
        catch (JsonException) { }
        if (id.Length > 40) id = "";
        if (q.Trim().Length is 0 or > 200 || !spotifyOn || !spotifySignedIn || Spotify.CoreWebView2 == null)
        {
            if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "spotifyFound", id, found = Array.Empty<object>(), unavailable = !spotifyOn || !spotifySignedIn }));
            return;
        }
        Spotify.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd = "findTrack", q, id }));
    }

    // What the page found, checked: names, ids of Spotify’s shape, lengths, and covers from Spotify’s own places.
    void SpotifyFound(JsonElement root)
    {
        var id = root.TryGetProperty("id", out var i) && i.ValueKind == JsonValueKind.String ? i.GetString() ?? "" : "";
        var found = new List<object>();
        if (root.TryGetProperty("found", out var f) && f.ValueKind == JsonValueKind.Array)
            foreach (var x in f.EnumerateArray().Take(8))
            {
                string S(string n) => x.TryGetProperty(n, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
                var title = S("title"); var album = S("album"); var track = S("track");
                if (title.Length is 0 or > 300 || !SpotifyIdShape.IsMatch(album)) continue;
                var artists = x.TryGetProperty("artists", out var ar) && ar.ValueKind == JsonValueKind.Array
                    ? ar.EnumerateArray().Where(a => a.ValueKind == JsonValueKind.String).Select(a => a.GetString() ?? "").Where(a => a.Length is > 0 and <= 200).Take(6).ToArray() : [];
                var dur = x.TryGetProperty("dur", out var d) && d.ValueKind == JsonValueKind.Number ? Math.Clamp(d.GetDouble(), 0, 7200) : 0;
                var albumName = S("albumName");
                found.Add(new { title, album, albumName = albumName.Length <= 300 ? albumName : "", track = SpotifyIdShape.IsMatch(track) ? track : "", artists, dur, art = SpArt(S("art")) });
            }
        if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "spotifyFound", id = id.Length <= 40 ? id : "", found }));
    }

    // ---------- the heart: Spotify's "Add to playlist" list ----------
    // Asks for the list (no name), or to put the song in that one (on) or take it out. Without an album it's
    // the song Spotify is playing; with one (and its track) it's that song, from its row on its album's page.
    // `like` saves a song that is in nothing yet in Liked Songs. `quiet`: a song Spotify puts in Liked Songs on
    // the way is taken out again; `peek` reads the lists of a song in none of them that way.
    static readonly string[] SavedWhy = ["", "off", "signedOut", "elsewhere", "notFound", "noMenu"];

    void SpotifySavedIn(string? ask)
    {
        string name = "", album = "", track = "", title = "", rid = ""; bool on = false, like = false, quiet = false, peek = false;
        try
        {
            using var doc = JsonDocument.Parse(ask ?? "{}");
            var r = doc.RootElement;
            string S(string n) => r.TryGetProperty(n, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
            name = S("name"); album = S("album"); track = S("track"); title = S("title"); rid = S("rid");
            on = r.TryGetProperty("on", out var o) && o.ValueKind == JsonValueKind.True;
            like = r.TryGetProperty("like", out var lk) && lk.ValueKind == JsonValueKind.True;
            quiet = r.TryGetProperty("quiet", out var qt) && qt.ValueKind == JsonValueKind.True;
            peek = r.TryGetProperty("peek", out var pk) && pk.ValueKind == JsonValueKind.True;
        }
        catch (JsonException) { }
        if (rid.Length > 40) rid = "";
        if (name.Length > 150 || title.Length > 300 || (album.Length > 0 && !SpotifyIdShape.IsMatch(album)))
        { TellSaved("notFound", rid); return; }
        if (!SpotifyIdShape.IsMatch(track)) track = "";
        if (!spotifyOn) { TellSaved("off", rid); return; }
        if (!spotifySignedIn || Spotify.CoreWebView2 == null) { TellSaved("signedOut", rid); return; }
        Log(name.Length == 0 && !like ? "spotify saved-in list" : "spotify saved-in change");
        Spotify.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd = "savedIn", name, on, like, quiet, peek, album, track, title, rid }));
    }

    void TellSaved(string why, string rid)
    {
        if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "spotifySaved", ok = false, why, rid, lists = Array.Empty<object>() }));
    }

    // What the page answered, checked: names, covers and ticks only.
    void SpotifySavedInAnswer(JsonElement root)
    {
        bool ok = root.TryGetProperty("ok", out var o) && o.ValueKind == JsonValueKind.True;
        bool bare = root.TryGetProperty("bare", out var br) && br.ValueKind == JsonValueKind.True;
        bool stillLiked = root.TryGetProperty("stillLiked", out var sl) && sl.ValueKind == JsonValueKind.True;
        var why = root.TryGetProperty("why", out var w) && w.ValueKind == JsonValueKind.String ? w.GetString() ?? "" : "";
        if (Array.IndexOf(SavedWhy, why) < 0) why = "notFound";
        var rid = root.TryGetProperty("rid", out var ri) && ri.ValueKind == JsonValueKind.String ? ri.GetString() ?? "" : "";
        if (rid.Length > 40) rid = "";
        var lists = new List<object>();
        if (root.TryGetProperty("lists", out var l) && l.ValueKind == JsonValueKind.Array)
            foreach (var x in l.EnumerateArray().Take(200))
            {
                var name = x.TryGetProperty("name", out var n) && n.ValueKind == JsonValueKind.String ? n.GetString() ?? "" : "";
                if (name.Length is 0 or > 150) continue;
                var art = x.TryGetProperty("art", out var ar) && ar.ValueKind == JsonValueKind.String ? ar.GetString() ?? "" : "";
                art = SpArt(art);
                lists.Add(new { name, on = x.TryGetProperty("on", out var v) && v.ValueKind == JsonValueKind.True, art });
            }
        object? changed = null;
        if (root.TryGetProperty("changed", out var c) && c.ValueKind == JsonValueKind.Object
            && c.TryGetProperty("name", out var cn) && cn.ValueKind == JsonValueKind.String && (cn.GetString() ?? "").Length is > 0 and <= 150)
            changed = new { name = cn.GetString(), on = c.TryGetProperty("on", out var co) && co.ValueKind == JsonValueKind.True };
        if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "spotifySaved", ok, why, rid, bare, stillLiked, lists, changed }));
    }

    // ---------- "Play next" / "Add to queue" while Spotify plays ----------
    static readonly string[] QueuedWhy = ["", "elsewhere", "notFound", "unavailable", "noMenu", "off"];

    /// <summary>The interface asks to add a song to Spotify's queue: its album, title and own id, as found on Spotify.</summary>
    void QueueOnSpotify(string? ask)
    {
        string album = "", track = "", title = "", id = "";
        try
        {
            using var doc = JsonDocument.Parse(ask ?? "{}");
            var r = doc.RootElement;
            string S(string n) => r.TryGetProperty(n, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
            album = S("album"); track = S("track"); title = S("title"); id = S("id");
        }
        catch (JsonException) { }
        if (id.Length > 40) id = "";
        if (!SpotifyIdShape.IsMatch(album) || title.Length is 0 or > 300) { TellQueued(id, false, "notFound"); return; }
        if (!SpotifyIdShape.IsMatch(track)) track = "";
        if (!spotifyOn || Spotify.CoreWebView2 == null) { TellQueued(id, false, "off"); return; }
        Log("spotify add to queue");
        Spotify.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd = "queueTrack", album, track, title, id }));
    }

    void SpotifyQueued(JsonElement root)
    {
        bool ok = root.TryGetProperty("ok", out var o) && o.ValueKind == JsonValueKind.True;
        var why = root.TryGetProperty("why", out var w) && w.ValueKind == JsonValueKind.String ? w.GetString() ?? "" : "";
        var id = root.TryGetProperty("id", out var i) && i.ValueKind == JsonValueKind.String ? i.GetString() ?? "" : "";
        TellQueued(id.Length <= 40 ? id : "", ok, Array.IndexOf(QueuedWhy, why) >= 0 ? why : "notFound");
    }

    /// <summary>The interface asks to take a song out of Spotify's queue, or to move it beside another one (`at`). A song is known
    /// by its place in the list and its id there (place and title).</summary>
    void ChangeSpotifyQueue(string cmd, string? ask)
    {
        int index = 0, at = 0;
        string id = "", atId = "";
        bool below = false;
        try
        {
            using var doc = JsonDocument.Parse(ask ?? "{}");
            var r = doc.RootElement;
            int N(string n) => r.TryGetProperty(n, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out var x) ? x : 0;
            string S(string n) => r.TryGetProperty(n, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
            index = N("index"); id = S("id"); at = N("at"); atId = S("atId");
            below = r.TryGetProperty("below", out var b) && b.ValueKind == JsonValueKind.True;
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException) { }
        static bool Row(int i, string id) => i is >= 1 and <= 200 && id.Length is > 0 and <= 320;
        if (!Row(index, id) || (cmd == "moveQueued" && !Row(at, atId)) || !spotifyOn || Spotify.CoreWebView2 == null) { TellQueueChanged(false, "off"); return; }
        Spotify.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd, index, id, at, atId, below }));
    }

    void SpotifyQueueChanged(JsonElement root)
    {
        bool ok = root.TryGetProperty("ok", out var o) && o.ValueKind == JsonValueKind.True;
        var why = root.TryGetProperty("why", out var w) && w.ValueKind == JsonValueKind.String ? w.GetString() ?? "" : "";
        TellQueueChanged(ok, Array.IndexOf(QueuedWhy, why) >= 0 ? why : "notFound");
    }

    void TellQueueChanged(bool ok, string why)
    {
        Log($"spotify queue {(ok ? "changed" : "not changed: " + why)}");
        if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "spotifyQueueChanged", ok, why }));
    }

    void TellQueued(string id, bool ok, string why)
    {
        Log($"spotify queue {(ok ? "added" : "not added: " + why)}");
        if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "spotifyQueued", id, ok, why }));
    }

    void SpotifyPlayed(JsonElement root)
    {
        bool ok = root.TryGetProperty("ok", out var o) && o.ValueKind == JsonValueKind.True;
        var why = root.TryGetProperty("why", out var w) && w.ValueKind == JsonValueKind.String ? w.GetString() ?? "" : "";
        var track = root.TryGetProperty("track", out var k) && k.ValueKind == JsonValueKind.String ? k.GetString() ?? "" : "";
        var list = Str(root, "list");
        if (!SpotifyIdShape.IsMatch(list)) list = "";
        if (list.Length > 0) SpRoom(false);
        var radio = Str(root, "radio"); var radioWhy = Str(root, "radioWhy");
        if (!SpotifyIdShape.IsMatch(radio)) radio = "";
        if (radioWhy.Length > 20 || !radioWhy.All(char.IsAsciiLetter)) radioWhy = "failed";
        TellPlayed(ok, Array.IndexOf(PlayedWhy, why) >= 0 ? why : "notStarted", SpotifyIdShape.IsMatch(track) ? track : "", list, radio, radioWhy, SawShape.IsMatch(Str(root, "saw")) ? Str(root, "saw") : "");
    }
    // What the page showed when a song didn't start ("row=play sound=no ..."): words for the problem file, no names.
    static readonly System.Text.RegularExpressions.Regex SawShape = new(@"\A[a-z=\s]{1,120}\z");

    void TellPlayed(bool ok, string why, string track, string list = "", string radio = "", string radioWhy = "", string saw = "")
    {
        Log($"spotify play {(ok ? "started" : "not started: " + why)}{(radioWhy.Length > 0 ? ", no radio: " + radioWhy : "")}");
        if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "spotifyPlayed", ok, why, track, list, radio, radioWhy, saw }));
    }

    // While a mixed playlist plays, the next and previous song and shuffle are its own: the keys, Windows' controls,
    // the mini player and the interface's buttons all go to it.
    bool mixOn, mixShuffled;
    bool MixTakes(string cmd)
    {
        if (!mixOn || cmd is not ("next" or "prev" or "shuffle") || !uiReady) return false;
        Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "mix", cmd }));
        return true;
    }

    void ShowQueue(string json)
    {
        lastFromPage["queue"] = json;
        if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(json);
    }

    // The person pauses the music (telnes, the small player, a media key, the tray): a song picked before and still being
    // looked for or started doesn't come after all, into the quiet. (A mixed playlist sees to its own songs.)
    bool Pauses(string cmd) => cmd == "toggle" && !mixOn && (SpotifyPlays ? spotifyPlayed : youTubePlayed);

    // A song pressed while YouTube Music's page is still on its way waits for it (FirstStart.cs): not once something else is picked.
    void DropHeldPlay() => held.RemoveAll(h => h.Json.StartsWith("{\"cmd\":\"play\"", StringComparison.Ordinal));

    void DropStarting()
    {
        DropHeldPlay();
        Spotify.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd = "playDrop" }));
        if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "paused" }));
    }

    void SendToSource(string json)
    {
        if (SpotifyPlays) Spotify.CoreWebView2?.PostWebMessageAsJson(json);
        else Player.CoreWebView2?.PostWebMessageAsJson(json);
    }

    static bool SpotifyAllowed(Uri u)
    {
        if (u.Scheme != Uri.UriSchemeHttps) return false;
        var h = u.Host.ToLowerInvariant();
        // Spotify's pages (its sign-in and checks too), and the sign-ins it offers: Google, Apple, Facebook.
        return h == "spotify.com" || h.EndsWith(".spotify.com")
            || h is "accounts.google.com" or "appleid.apple.com" or "www.facebook.com" or "m.facebook.com"
            || h.StartsWith("accounts.google.");
    }

    void OnSpotifyNavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs e)
    {
        if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var u) || u.Scheme == "about") return;
        if (SpotifyAllowed(u)) { Log("spotify go " + u.Host); return; }
        e.Cancel = true;
        Log("spotify sent to browser " + u.Host);
        OpenInBrowser(u);
    }

    void OnSpotifyNewWindowRequested(object? sender, CoreWebView2NewWindowRequestedEventArgs e)
    {
        if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var u)) { e.Handled = true; return; }
        if (SpotifyAllowed(u)) { e.NewWindow = Spotify.CoreWebView2; Log("spotify popup kept " + u.Host); return; }
        e.Handled = true;
        Log("spotify popup sent to browser " + u.Host);
        OpenInBrowser(u);
    }
}
