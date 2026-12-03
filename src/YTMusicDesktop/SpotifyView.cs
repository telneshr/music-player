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
    bool SpotifyPlays => source == "spotify";
    bool youTubePlayed, spotifyPlayed; // (each page's last report: playing or not)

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
            await core.AddScriptToExecuteOnDocumentCreatedAsync(
                File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "bridge", "spotify-bridge.js")));
        }
        Place(Spotify, false);
        Spotify.CoreWebView2!.Navigate(SpotifyHome);
        Log("spotify started");
    }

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
        if (type == "played") { SpotifyPlayed(root); return; }
        if (type != "state") return;
#if DEBUG
        if (probeDir != null) try { File.WriteAllText(Path.Combine(probeDir, "spotify-state.json"), json); } catch (IOException) { }
#endif
        var now = root.TryGetProperty("signedIn", out var si) && si.ValueKind == JsonValueKind.True;
        if (now != spotifySignedIn) { spotifySignedIn = now; Log("spotify signedIn " + now); }
        var playing = root.GetProperty("playing").GetBoolean();
        if (Started(ref spotifyPlayed, playing) && !SpotifyPlays) UseSource("spotify");
        if (SpotifyPlays) OnSongState(json, root);
    }

    // The source changes when a song starts on the other page: the one before is paused.
    void UseSource(string which)
    {
        if (source == which) return;
        Log("source " + which);
        var before = source;
        source = which;
        UpdateOwnSound();
        var pause = JsonSerializer.Serialize(new { cmd = "pause" });
        if (before == "spotify") Spotify.CoreWebView2?.PostWebMessageAsJson(pause);
        else Player.CoreWebView2?.PostWebMessageAsJson(pause);
    }

    // Commands about the song playing go to the page it plays on.
    // ---------- one song of a mixed playlist, played on Spotify's page (see mixes.js) ----------
    static readonly System.Text.RegularExpressions.Regex SpotifyIdShape = new(@"\A[A-Za-z0-9]{22}\z");
    static readonly string[] PlayedWhy = ["", "elsewhere", "notFound", "unavailable", "notStarted", "off"];

    /// <summary>The interface asks for a song: by its album and title (and its own id, once known).</summary>
    void PlayOnSpotify(string? ask)
    {
        string album = "", track = "", title = "";
        try
        {
            using var doc = JsonDocument.Parse(ask ?? "{}");
            var r = doc.RootElement;
            album = r.TryGetProperty("album", out var a) && a.ValueKind == JsonValueKind.String ? a.GetString() ?? "" : "";
            track = r.TryGetProperty("track", out var k) && k.ValueKind == JsonValueKind.String ? k.GetString() ?? "" : "";
            title = r.TryGetProperty("title", out var t) && t.ValueKind == JsonValueKind.String ? t.GetString() ?? "" : "";
        }
        catch (JsonException) { }
        if (!SpotifyIdShape.IsMatch(album) || title.Length is 0 or > 300) { TellPlayed(false, "notFound", ""); return; }
        if (!SpotifyIdShape.IsMatch(track)) track = "";
        if (!spotifyOn || Spotify.CoreWebView2 == null) { TellPlayed(false, "off", ""); return; }
        Log("spotify play from a mixed playlist");
        Spotify.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd = "playTrack", album, track, title }));
    }

    void SpotifyPlayed(JsonElement root)
    {
        bool ok = root.TryGetProperty("ok", out var o) && o.ValueKind == JsonValueKind.True;
        var why = root.TryGetProperty("why", out var w) && w.ValueKind == JsonValueKind.String ? w.GetString() ?? "" : "";
        var track = root.TryGetProperty("track", out var k) && k.ValueKind == JsonValueKind.String ? k.GetString() ?? "" : "";
        TellPlayed(ok, Array.IndexOf(PlayedWhy, why) >= 0 ? why : "notStarted", SpotifyIdShape.IsMatch(track) ? track : "");
    }

    void TellPlayed(bool ok, string why, string track)
    {
        Log($"spotify play {(ok ? "started" : "not started: " + why)}");
        if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "spotifyPlayed", ok, why, track }));
    }

    // While a mixed playlist plays, the next and previous song are its own: the keys, Windows' controls,
    // the mini player and the interface's buttons all go to it.
    bool mixOn;
    bool MixTakes(string cmd)
    {
        if (!mixOn || cmd is not ("next" or "prev") || !uiReady) return false;
        Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "mix", cmd }));
        return true;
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
