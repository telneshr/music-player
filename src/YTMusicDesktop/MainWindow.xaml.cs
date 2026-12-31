using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Windows.Media;
using Windows.Media.Control;
using Windows.Storage.Streams;
using Forms = System.Windows.Forms;
using MediaPlayer = Windows.Media.Playback.MediaPlayer;
using Wpf = System.Windows.Media;

namespace YTMusicDesktop;

// Two views in one window: the official YouTube Music page does the playing, normally hidden,
// and the telnes interface sits in front. They only talk through this class. No port is opened:
// the interface loads from local files through a hostname that never touches the network.
public partial class MainWindow : Window
{
    const string Home = "https://music.youtube.com/";
    const string UiHost = "telnes-music.example";

    record WindowPlace(double Left, double Top, double Width, double Height, bool Maximized);

    readonly bool testLog;
    readonly string dataDir = DataDir();
    internal static string DataDir()
    {
#if DEBUG
        // A graphics test runs apart from the real app, with its own (signed-out) browser data.
        if (GfxTest != null) return Path.Combine(Path.GetTempPath(), "telnes-gfx");
        if (FreshDir != null && Environment.GetCommandLineArgs().Contains("--probe")) return Path.GetFullPath(FreshDir);
#endif
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "YTMusicDesktop");
    }
#if DEBUG
    // "--gfx <browser switches>": the test copy started with other graphics settings, to compare them.
    static readonly string? GfxTest = Environment.GetCommandLineArgs().SkipWhile(a => a != "--gfx").Skip(1).FirstOrDefault();
#endif
    readonly string logFile, placeFile;
    readonly Forms.NotifyIcon tray;
    bool quitting, uiReady, signedIn, hasSong, keysHeld, pageOpen = true;
    GlobalSystemMediaTransportControlsSessionManager? media;
    string lastSessionLine = "";
    int audioBatches;
    CoreWebView2Environment? environment;
    MiniWindow? mini;
    string lastState = "", lastLine = "", repeatMode = "NONE";
    bool shuffled;
    DiscordPresence? discord;
    // The visualizers' levels from telnes' own sound while Spotify plays (see OwnSound.cs).
    OwnSound? ownSound;
    int visFps;
    void UpdateOwnSound()
    {
        int want = SpotifyPlays ? visFps : 0;
        if (want == 0 && ownSound == null) return;
        ownSound ??= new OwnSound(json => Dispatcher.BeginInvoke(() => { if (uiReady && SpotifyPlays) Ui.CoreWebView2?.PostWebMessageAsJson(json); }), Log);
        ownSound.EvenOut = EvenOut;
        ownSound.Set(want);
    }
    // SkipSpotify: nothing while Spotify plays (it shows itself on Discord when the account is connected
    // there). Show: what follows "Listening to" in the member list. Button: others get one that opens the song.
    record DiscordSettings(bool Enabled, string AppId, bool SkipSpotify = false, string Show = "song", bool Button = false);
    DiscordSettings discordSettings = new(false, "");
    DateTime lastStateLog = DateTime.MinValue;

    public MainWindow(bool testLog)
    {
        this.testLog = testLog;
        InitializeComponent();
        Directory.CreateDirectory(dataDir);
        Lang.Load(dataDir);
        logFile = Path.Combine(dataDir, "test-log.txt");
        placeFile = Path.Combine(dataDir, "window.json");
        if (testLog) File.WriteAllText(logFile, "");
        UndoFiles(false); // (a restore that was cut off: see Backup.cs)
        LrclibUploads.Init(dataDir, lrclibHttp, Log, () => Dispatcher.BeginInvoke(SendUploads));
        RestorePlace();
        Icon = BitmapFrame.Create(new Uri(Path.Combine(AppContext.BaseDirectory, "ui", "icon.png")));
        tray = MakeTray();
        MakeTaskbarButtons();
#if DEBUG
        probeDir = Environment.GetCommandLineArgs().SkipWhile(a => a != "--probe").Skip(1).FirstOrDefault();
        if (probeDir != null && Environment.GetCommandLineArgs().Contains("--visible"))
        {
            WindowStartupLocation = WindowStartupLocation.CenterScreen;
            WindowState = WindowState.Normal;
            Width = 1200; Height = 800;
            Title = "telnes (test copy)";
            // "--at <x>,<y>": there, and without taking the keyboard from what the person is doing.
            if (Environment.GetCommandLineArgs().SkipWhile(a => a != "--at").Skip(1).FirstOrDefault()?.Split(',') is [var x, var y] && double.TryParse(x, out var left) && double.TryParse(y, out var top))
                (ShowActivated, WindowStartupLocation, Left, Top) = (false, WindowStartupLocation.Manual, left, top);
        }
        else if (probeDir != null)
        {
            ShowActivated = false;
            ShowInTaskbar = false;
            tray.Visible = false;
            WindowStartupLocation = WindowStartupLocation.Manual;
            WindowState = WindowState.Normal;
            Left = SystemParameters.VirtualScreenLeft - 3000;
            Width = 1400; Height = 860;
        }
#endif
        ReadContinue();
        SourceInitialized += (_, _) => { DarkTitleBar(); StartOwnBar(); };
        Closing += OnClosing;
        PreviewKeyDown += OnPreviewKey;
        Loaded += async (_, _) => await Start();
    }

    async Task Start()
    {
        // The page starts songs because of clicks made in the interface, which it cannot see.
        // The app reports to Windows' media controls itself (see StartMediaControls), not the page.
        var hadData = Directory.Exists(Path.Combine(dataDir, "WebView2"));
        // Cleanup: the removed ElevenLabs feature's stored key (and the plain-text key file once used for testing).
        try { File.Delete(Path.Combine(dataDir, "elevenlabs.key")); File.Delete(Path.Combine(AiTiming.ModelsDir, "elevenlabs key.txt")); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        baseArgs = "--autoplay-policy=no-user-gesture-required --disable-features=HardwareMediaKeyHandling"
            + " --disable-background-timer-throttling --disable-renderer-backgrounding";
#if DEBUG
        // Cuts the test copy off from the internet, to see how it behaves without any.
        if (Environment.GetCommandLineArgs().Contains("--offline")) baseArgs += " --proxy-server=http://127.0.0.1:9";
        if (GfxTest != null) baseArgs += " " + GfxTest;
#endif
        // The YouTube page has this browser to itself; the interface has its own (see LightDrawing.cs).
        CoreWebView2Environment env;
        try
        {
            env = environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(dataDir, "WebView2"), new CoreWebView2EnvironmentOptions(baseArgs) { AreBrowserExtensionsEnabled = true });
            await Player.EnsureCoreWebView2Async(env);
            await ApplyAdblock();
            // (Until it answers: started without internet, as with Windows, there was no ad blocker until the next start. 2026-12-24)
            _ = Dispatcher.BeginInvoke(async () =>
            {
                int[] waits = [20, 60, 300, 1800]; // seconds
                for (var i = 0; !quitting; i++) { await Task.Delay(TimeSpan.FromSeconds(waits[Math.Min(i, 3)])); if (await UpdateAdblock()) return; }
            });
        }
        catch (WebView2RuntimeNotFoundException)
        {
            ExplainMissingWebView2();
            return;
        }
        Log("webview2 " + env.BrowserVersionString);

        var player = Player.CoreWebView2;
        SetUpCore(player);
        player.NavigationStarting += OnPlayerNavigationStarting;
        player.NewWindowRequested += OnPlayerNewWindowRequested;
        player.PermissionRequested += OnPermissionRequested;
        player.WebMessageReceived += OnPlayerMessage;
        player.DOMContentLoaded += (_, _) => TellShown();
        await player.AddScriptToExecuteOnDocumentCreatedAsync(BridgeScript("player-bridge.js"));

        LoadDrawMode();
        uiLight = drawMode == "on";
        if (!hadData) MarkMoved();
        ReadFirstStart(hadData);
        var moving = File.Exists(MovedFile) ? null : await ReadOldUiData(env);
        player.NavigationCompleted += (_, e) => OnPageLoaded(player, e); // (Google may ask about cookies first)
        player.SourceChanged += (_, _) => ShowSignBar();
        await StartUi(moving);
        // (If the interface never says it's there, a newer telnes still comes: it may be what puts that right.)
        _ = Dispatcher.BeginInvoke(async () =>
        {
            await Task.Delay(TimeSpan.FromSeconds(90));
            if (updateTimerOn || quitting) return;
            NoteProblem("the interface never said it was ready");
            StartUpdateChecks();
        });
        player.Navigate(Home);
        if (OwnScreensFirst) ShowPage(false);
        await StartSpotify(env);
        if (!OwnScreensFirst) ShowPage(true);
#if DEBUG
        if (GfxTest != null) { signedIn = true; ShowPage(false); }
#endif

#if DEBUG
        if (probeDir != null) { _ = RunProbe(probeDir); if (GfxTest == null || !Environment.GetCommandLineArgs().Contains("--full")) return; }
#endif
        StartMediaControls();
        StartDiscord();
        StartGameWatch();
        HwndSource.FromHwnd(new WindowInteropHelper(this).Handle)?.AddHook(OnWindowMessage);
        if (Environment.GetCommandLineArgs().Contains("--shots")) _ = TakeScreenshots();
        var timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
        timer.Tick += (_, _) => UpdateMediaKeys();
        timer.Start();
        Log("media key timer started");
        try
        {
            media = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync().AsTask().ConfigureAwait(true);
            Log("media sessions ready");
        }
        catch (Exception e) { Log("media sessions failed " + e.GetType().Name); }
    }

    // A player page's script, with the sleep timer's, the volume's and the resting animations' parts
    // (bridge/sleeper.js, volume.js, still.js) in front of it, in a block of their own so nothing is added to the page's names.
    static string BridgeScript(string bridge) => "{\n" + File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "bridge", "sleeper.js"))
        + "\n" + File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "bridge", "volume.js"))
        + "\n" + File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "bridge", "still.js"))
        + "\n" + File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "bridge", bridge)) + "\n}";

    // ---------- Windows media controls: the overlay, headphones and other apps reading the song ----------
    MediaPlayer? mediaOwner; // plays nothing: it only gives the app its own entry in Windows' media controls
    SystemMediaTransportControls? controls;
    string shownSong = "";
    DateTime lastTimeline = DateTime.MinValue;
    bool shownPlaying;

    void StartMediaControls()
    {
        mediaOwner = new MediaPlayer();
        mediaOwner.CommandManager.IsEnabled = false;
        controls = mediaOwner.SystemMediaTransportControls;
        controls.IsEnabled = true;
        controls.IsPlayEnabled = controls.IsPauseEnabled = controls.IsNextEnabled = controls.IsPreviousEnabled = true;
        controls.ButtonPressed += (_, e) =>
        {
            var cmd = e.Button switch
            {
                SystemMediaTransportControlsButton.Play or SystemMediaTransportControlsButton.Pause => "toggle",
                SystemMediaTransportControlsButton.Next => "next",
                SystemMediaTransportControlsButton.Previous => "prev",
                _ => null,
            };
            if (cmd == null) return;
            Dispatcher.BeginInvoke(() =>
            {
                Log("windows button " + e.Button);
                PlayerCommand(cmd);
            });
        };
        controls.PlaybackPositionChangeRequested += (_, e) =>
        {
            var value = e.RequestedPlaybackPosition.TotalSeconds;
            Dispatcher.BeginInvoke(() => SendToSource(JsonSerializer.Serialize(new { cmd = "seek", value })));
        };
    }

    void UpdateMediaControls(JsonElement s)
    {
        if (controls == null) return;
        var title = s.GetProperty("title").GetString() ?? "";
        var artist = s.GetProperty("artist").GetString() ?? "";
        var album = s.GetProperty("album").GetString() ?? "";
        var art = s.GetProperty("art").GetString() ?? "";
        var playing = s.GetProperty("playing").GetBoolean();
        var pos = s.GetProperty("pos").GetDouble();
        var dur = s.GetProperty("dur").GetDouble();

        var song = string.Join('\n', title, artist, album, art);
        if (song != shownSong)
        {
            shownSong = song;
            ShowSongInfo(title, artist, album, art);
        }

        var changed = playing != shownPlaying;
        if (changed || title.Length == 0)
        {
            shownPlaying = playing;
            controls.PlaybackStatus = title.Length == 0 ? MediaPlaybackStatus.Closed
                : playing ? MediaPlaybackStatus.Playing : MediaPlaybackStatus.Paused;
        }

        if (changed || (DateTime.UtcNow - lastTimeline).TotalSeconds >= 1)
        {
            lastTimeline = DateTime.UtcNow;
            var end = TimeSpan.FromSeconds(Math.Max(0, dur));
            controls.UpdateTimelineProperties(new SystemMediaTransportControlsTimelineProperties
            {
                StartTime = TimeSpan.Zero, MinSeekTime = TimeSpan.Zero, EndTime = end, MaxSeekTime = end,
                Position = TimeSpan.FromSeconds(Math.Clamp(pos, 0, Math.Max(0, dur))),
            });
        }
    }

    // The cover goes to Windows as the picture itself, not its address: apps that show what's playing
    // (such as a lyrics wallpaper) then get it at once, instead of Windows fetching it some time later.
    // The title goes at once (with the song's position, which follows right after), and the cover
    // as soon as it's downloaded. Without internet, the address is handed over as before.
    static readonly HttpClient artHttp = new() { Timeout = TimeSpan.FromSeconds(6), MaxResponseContentBufferSize = 8_000_000 };
    int artSeq;

    async void ShowSongInfo(string title, string artist, string album, string art)
    {
        var seq = ++artSeq;
        SetSongInfo(title, artist, album, null);
        if (!Uri.TryCreate(art, UriKind.Absolute, out var u) || u.Scheme != Uri.UriSchemeHttps) return;
        var pic = await LoadArt(u);
        if (seq != artSeq || controls == null) return;
        SetSongInfo(title, artist, album, CoverOf(pic, u));
    }

    void SetSongInfo(string title, string artist, string album, RandomAccessStreamReference? cover)
    {
        var d = controls!.DisplayUpdater;
        d.Type = MediaPlaybackType.Music;
        d.MusicProperties.Title = title;
        d.MusicProperties.Artist = artist;
        d.MusicProperties.AlbumTitle = album;
        d.Thumbnail = cover;
        d.Update();
    }

    static RandomAccessStreamReference CoverOf(InMemoryRandomAccessStream? pic, Uri u) => pic != null
        ? RandomAccessStreamReference.CreateFromStream(pic)
        : RandomAccessStreamReference.CreateFromUri(u);

    // (Windows' own in-memory stream: Windows makes copies of it to read, which a .NET stream can't give.)
    static async Task<InMemoryRandomAccessStream?> LoadArt(Uri u)
    {
        try
        {
            var b = await artHttp.GetByteArrayAsync(u);
            if (b.Length == 0) return null;
            var pic = new InMemoryRandomAccessStream();
            using (var w = new DataWriter(pic.GetOutputStreamAt(0)))
            {
                w.WriteBytes(b);
                await w.StoreAsync();
                await w.FlushAsync();
                w.DetachStream();
            }
            pic.Seek(0);
            return pic;
        }
        catch { return null; }
    }

    // ---------- media keys ----------
    // Keyboard keys go to whichever player Windows considers current, and once everything is paused
    // that can be a browser tab. So the app claims them, except while another player is playing.
    const int WM_HOTKEY = 0x0312, KeyNext = 1, KeyPrev = 2, KeyPlayPause = 3;
    const uint VK_MEDIA_NEXT_TRACK = 0xB0, VK_MEDIA_PREV_TRACK = 0xB1, VK_MEDIA_PLAY_PAUSE = 0xB3;

    [DllImport("user32.dll", SetLastError = true)] static extern bool RegisterHotKey(IntPtr hwnd, int id, uint modifiers, uint key);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr hwnd, int id);

    void UpdateMediaKeys()
    {
        if (media == null || quitting) return;
        var otherPlaying = false;
        try
        {
            var sessions = media.GetSessions();
            otherPlaying = sessions.Any(s =>
                !s.SourceAppUserModelId.Contains("webview", StringComparison.OrdinalIgnoreCase)
                && !s.SourceAppUserModelId.Contains(App.AppId, StringComparison.OrdinalIgnoreCase)
                && s.GetPlaybackInfo().PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing);
            if (testLog)
            {
                var line = "windows current=" + (media.GetCurrentSession()?.SourceAppUserModelId ?? "none") + " sessions="
                    + string.Join(", ", sessions.Select(s => s.SourceAppUserModelId + ":" + s.GetPlaybackInfo().PlaybackStatus));
                if (line != lastSessionLine) { lastSessionLine = line; Log(line); }
            }
        }
        catch (COMException e) { Log("media sessions read failed " + e.HResult); return; }

        var want = hasSong && !otherPlaying;
        if (want == keysHeld) return;
        keysHeld = want;
        var hwnd = new WindowInteropHelper(this).Handle;
        if (want)
        {
            var ok = RegisterHotKey(hwnd, KeyNext, 0, VK_MEDIA_NEXT_TRACK)
                & RegisterHotKey(hwnd, KeyPrev, 0, VK_MEDIA_PREV_TRACK)
                & RegisterHotKey(hwnd, KeyPlayPause, 0, VK_MEDIA_PLAY_PAUSE);
            Log("media keys claimed ok=" + ok);
        }
        else
        {
            UnregisterHotKey(hwnd, KeyNext);
            UnregisterHotKey(hwnd, KeyPrev);
            UnregisterHotKey(hwnd, KeyPlayPause);
            Log("media keys released");
        }
    }

    IntPtr OnWindowMessage(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (msg != WM_HOTKEY) return IntPtr.Zero;
        var cmd = wParam.ToInt32() switch { KeyNext => "next", KeyPrev => "prev", KeyPlayPause => "toggle", _ => null };
        if (cmd != null)
        {
            Log("media key " + cmd);
            PlayerCommand(cmd);
            handled = true;
        }
        return IntPtr.Zero;
    }

    // ---------- which view is on screen ----------
    void ShowPage(bool open, bool spotify = false)
    {
        pageOpen = open;
        spotifyPage = open && spotify && spotifyOn;
        if (open && uiReady) stateKnown = true; // (a page asked for has Windows' own title bar: see UpdateOwnBar)
        ShowSignBar(); // (and which way back there is)
        YouTubeMark.Visibility = spotifyPage ? Visibility.Collapsed : Visibility.Visible;
        SpotifyMark.Visibility = spotifyPage ? Visibility.Visible : Visibility.Collapsed;
        // The pages move off-screen rather than being hidden, so they keep running like visible pages.
        Place(Player, open && !spotifyPage);
        if (spotifyOn) Place(Spotify, spotifyPage);
        SpRoomOnScreen();
        TellShown();
        // (While the interface starts again, it stays hidden until it's ready: see LightDrawing.cs.)
        Ui.Visibility = open || switching ? Visibility.Hidden : Visibility.Visible;
        // Keys must reach what's on screen, not the page that just moved away. Only if the app is
        // what you're using: starting up in the background must not take the keyboard from anything.
        if (!open && IsActive) Ui.Focus();
        UpdateOwnBar();
    }

    // Each player page hears whether it's on screen: off it, its endless animations stand still (bridge/still.js).
    void TellShown()
    {
        Tell(Player.CoreWebView2, pageOpen && !spotifyPage);
        Tell(Spotify.CoreWebView2, spotifyPage);
        static void Tell(CoreWebView2? page, bool shown) =>
            page?.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd = "shown", value = shown ? 1 : 0 }));
    }

    void OnBackClick(object sender, RoutedEventArgs e) => LeavePage();

    // From the first moment the interface can be shown, signed in or not (see FirstStart.cs).
    bool BackWorks => uiReady && (signedIn || spotifyPage || accountKnown || OwnScreensFirst);
    void LeavePage()
    {
        if (!signedIn && accountKnown && !welcomeWaits) GoWithout(true);
        LeaveSignIn();
        ShowPage(false);
        SendAccount();
    }

    // Esc on the official page returns to the interface.
    void OnPreviewKey(object sender, KeyEventArgs e)
    {
        if (e.Key != Key.Escape || !pageOpen || !BackWorks) return;
        e.Handled = true;
        LeavePage();
    }

    // ---------- timing the words by AI (AiListen.cs, AiTiming.cs) ----------
    AiListen? aiListen;
    AiListen Ai => aiListen ??= new AiListen(
        json => Dispatcher.BeginInvoke(() => { if (uiReady) Ui.CoreWebView2?.PostWebMessageAsJson(json); }),
        json => Dispatcher.BeginInvoke(() => Player.CoreWebView2?.PostWebMessageAsJson(json)),
        line => Dispatcher.BeginInvoke(() => Log(line)),
        () => gamePid != 0 || AiListen.FullScreenNow(),
        act => Dispatcher.BeginInvoke(act));

    // ---------- messages between the two views ----------
    void OnPlayerMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (HostOf(e.Source) != "music.youtube.com") return;
        var json = e.WebMessageAsJson;
        // The song's sound for the AI word timing (only while asked): kept here, in memory, never passed on.
        if (json.StartsWith("{\"type\":\"aiAudio\"", StringComparison.Ordinal))
        {
            aiListen?.AddAudio(json);
            return;
        }
        // Visualizer levels come many times a second, so they skip everything below.
        if (json.StartsWith("{\"type\":\"vis\"", StringComparison.Ordinal))
        {
            if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(json);
            return;
        }
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        var type = root.TryGetProperty("type", out var t) ? t.GetString() : null;

        if (type == "volume") { PageVolume(root, "youtube"); return; }
        if (type == "state")
        {
            if (pageComing) PageCame();
            AskedVolume(root, "youtube");
            var now = root.GetProperty("signedIn").GetBoolean();
#if DEBUG
            if (GfxTest != null) now = true; // (the interface must show, though nobody is signed in there)
#endif
            var news = now != signedIn;
            if (news)
            {
                Log("signedIn " + now);
                signedIn = now;
                if (!spotifyPage && !(OwnScreensFirst && !now)) ShowPage(!signedIn);
            }
            if (news || !accountKnown || askedPage.Length > 0) OnAccount(news);
            // A song started here takes over from Spotify's page; until then, this page's state isn't shown.
            if (Started(ref youTubePlayed, root.GetProperty("playing").GetBoolean()))
            {
                if (SpotifyPlays) UseSource("youtube");
                else SpotifyWaits(false);
            }
            if (SpotifyPlays) return;
            aiListen?.OnSong(root.TryGetProperty("id", out var vid) ? vid.GetString() ?? "" : "", root.GetProperty("playing").GetBoolean(),
                root.TryGetProperty("playerState", out var ps) && ps.ValueKind == JsonValueKind.Number && ps.GetInt32() == 0, // (over)
                root.TryGetProperty("page", out var pg) && pg.ValueKind == JsonValueKind.Object && pg.TryGetProperty("ad", out var ad) && ad.ValueKind == JsonValueKind.True);
            OnSongState(json, root);
            return;
        }
        else if (type == "queue")
        {
            Log("queue length " + root.GetProperty("items").GetArrayLength());
            // While Spotify plays, Up next is Spotify's; this one shows again when YouTube Music plays.
            youTubeQueue = json;
            if (SpotifyPlays || upNextSpotify) return;
        }
        else if (type == "data")
        {
            var shelves = root.GetProperty("shelves");
            Log($"data ok={root.GetProperty("ok").GetBoolean()} shelves={shelves.GetArrayLength()} items={shelves.EnumerateArray().Sum(x => x.GetProperty("items").GetArrayLength())}");
        }
        else if (type == "downloads")
        {
            Log($"downloads songs={root.GetProperty("songs").GetArrayLength()} lists={root.GetProperty("lists").GetArrayLength()}");
        }
        else if (type == "actResult")
        {
            Log("account action ok=" + root.GetProperty("ok").GetBoolean());
        }
        else if (type == "audio")
        {
            if (++audioBatches % 10 == 1) Log($"audio batch {audioBatches} loudest={root.GetProperty("e").EnumerateArray().Max(x => x.GetDouble()):0.000}");
        }
        else if (type == "audioOff")
        {
            Log("audio levels turned off");
        }
        else if (type == "aiListen")
        {
            aiListen?.NoSound();
            return;
        }
        else if (type == "error")
        {
            Log("command failed " + json);
            return;
        }
        else return;

        if (type is "queue" or "downloads") lastFromPage[type] = json;
        if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(json);
    }

    // What is playing, from whichever page plays it: to Windows, the mini player, Discord and the interface.
    void OnSongState(string json, JsonElement root)
    {
        if (!stateKnown) { stateKnown = true; UpdateOwnBar(); }
        if (testLog && (DateTime.UtcNow - lastStateLog).TotalSeconds >= 5)
        {
            lastStateLog = DateTime.UtcNow;
            Log("state " + json);
        }
        // Until something starts, Windows and the mini player show the song waiting to continue.
        var waiting = resumeSong != null && !SpotifyPlays;
        var shown = waiting ? resumeSong!.RootElement : root;
        hasSong = shown.GetProperty("title").GetString() is { Length: > 0 };
        UpdateMediaControls(shown);
        UpdateTaskbarButtons(shown.GetProperty("playing").GetBoolean());
        lastState = waiting ? shown.GetRawText() : json;
        mini?.Post(lastState);
        repeatMode = root.TryGetProperty("repeat", out var rm) ? rm.GetString() ?? "NONE" : "NONE";
        shuffled = root.TryGetProperty("shuffle", out var sh) && sh.ValueKind == JsonValueKind.True;
        var fromSpotify = root.TryGetProperty("source", out var srcEl) && srcEl.ValueKind == JsonValueKind.String && srcEl.GetString() == "spotify";
        var songIdNow = root.TryGetProperty("id", out var idEl) && idEl.ValueKind == JsonValueKind.String ? idEl.GetString() ?? "" : "";
        discord?.SetSong(fromSpotify && discordSettings.SkipSpotify ? null : new DiscordPresence.Song(
            root.GetProperty("title").GetString() ?? "", root.GetProperty("artist").GetString() ?? "",
            root.GetProperty("album").GetString() ?? "", root.GetProperty("art").GetString() ?? "",
            root.GetProperty("playing").GetBoolean(), root.GetProperty("pos").GetDouble(), root.GetProperty("dur").GetDouble(),
            SongLink(songIdNow, fromSpotify), fromSpotify));
        lastFromPage["state"] = json;
        if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(json);
        CheckSleep(root);
    }

    void OnUiMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (HostOf(e.Source) != UiHost) return;
        using var doc = JsonDocument.Parse(e.WebMessageAsJson);
        var root = doc.RootElement;
        var cmd = root.TryGetProperty("cmd", out var c) ? c.GetString() : null;
        var value = root.TryGetProperty("value", out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDouble() : 0;
        var id = root.TryGetProperty("id", out var i) && i.ValueKind == JsonValueKind.String ? i.GetString() : null;

        if (OnBackupMessage(cmd, value, id)) return;
        switch (cmd)
        {
            case "ready":
                uiReady = true;
#if DEBUG
                // (A test copy shares the real data folder: its interface then saves nothing there, such as
                // the song to continue after a restart.)
                if (probeDir != null) Ui.CoreWebView2.PostWebMessageAsJson("{\"type\":\"testCopy\"}");
#endif
                mixOn = false; // (a mixed playlist playing ends with the interface that played it)
                MotionCovers.Init(dataDir);
                if (switching) AfterSwitch();
                UpdateOwnBar();
                SendSize(always: true); // (the page chose before it was ready, when nothing could be sent back)
                SendGeminiKey();
                foreach (var ai in ChatAis) SendChatKey(ai);
                Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "telnesDeKey", has = TelnesDe.ReadKey(dataDir, Log) != null }));
                Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "lang", code = Lang.Code }));
                SendAdblock();
                SendDevMode();
                SendUpdate();
                StartUpdateChecks();
                SendStartup();
                SendSpotify();
                SendAccount();
                Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "volume", value = Volume }));
                if (pageOpen && accountKnown) ShowPage(true); // (it can go back now)
                SendAiDev();
                SendLatin();
                SendDiscord();
                SendDrawMode();
                SendUploads();
                TellSleep();
                SendContinue();
                AfterRestore();
                return;
            case "setSize":
                SetSize(id);
                return;
            case "setDrawMode":
                SetDrawMode(id);
                return;
            case "ignoreGame":
                SetGameIgnored(id, value != 0);
                return;
            case "forgetGame":
                ForgetGame(id);
                return;
            case "openMini":
                OpenMini();
                return;
            case "miniLine":
                // Lyrics pass through here for the mini player and are never logged.
                lastLine = id ?? "";
                if (lastLine.Length > 0) mini?.Post(lastLine);
                return;
            case "setDiscord":
                SaveDiscord(id);
                SendDiscord();
                return;
            case "openSpotifyDashboard": // where the person makes their own Spotify app (for linking playlists)
                Process.Start(new ProcessStartInfo("https://developer.spotify.com/dashboard") { UseShellExecute = true });
                return;
            // Another company's website that copies playlists: its public page for that direction, in the person's own browser.
            // Nothing of theirs is in the address.
            case "openTuneMyMusic":
                Process.Start(new ProcessStartInfo(id == "yt" ? "https://www.tunemymusic.com/transfer/spotify-to-youtube-music"
                    : "https://www.tunemymusic.com/transfer/youtube-music-to-spotify") { UseShellExecute = true });
                return;
            case "openAiTerms": // what each AI company says about using what it's sent
                if (id switch
                {
                    "gemini" => "https://ai.google.dev/gemini-api/terms",
                    "mistral" => "https://help.mistral.ai/en/articles/347617-do-you-use-my-user-data-to-train-your-artificial-intelligence-models",
                    "deepseek" => "https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html",
                    _ => null,
                } is { } terms) OpenInBrowser(new Uri(terms));
                return;
            case "openDiscordPortal":
                Process.Start(new ProcessStartInfo("https://discord.com/developers/applications") { UseShellExecute = true });
                return;
            case "openDiscordGuide": // telnes.de's step-by-step page for the Discord status
                Process.Start(new ProcessStartInfo("https://telnes.de/discord/") { UseShellExecute = true });
                return;
            case "openGenius":
                // Always Genius's own search page: only the song's name is passed, as the search words.
                var words = (id ?? "").Trim();
                if (words.Length is > 0 and <= 300)
                    OpenInBrowser(new Uri("https://genius.com/search?q=" + Uri.EscapeDataString(words)));
                return;
            case "openLrclib":
                // Always LRCLIB's own page for one upload: only its number is passed.
                var track = (id ?? "").Trim();
                if (track.Length is > 0 and <= 12 && track.All(char.IsAsciiDigit))
                    OpenInBrowser(new Uri("https://lrclib.net/tracks/" + track));
                return;
            case "openUnison":
                // Always one of Unison's own pages: a song (with its version) or the person who submitted it.
                var unisonPage = (id ?? "").Trim();
                if (System.Text.RegularExpressions.Regex.IsMatch(unisonPage, @"\A(song/[A-Za-z0-9_-]{6,20}(\?variantId=\d{1,12})?|curator/[0-9a-fA-F]{16,128})\z"))
                    OpenInBrowser(new Uri("https://unison.betterlyrics.org/" + unisonPage));
                return;
            case "betterLyrics":
                _ = AskBetterLyrics(id ?? "");
                return;
            case "motionCover":
                // Only the album's name, its first artist and its songs' names go to Apple.
                if (MotionCovers.Read(id ?? "") is { } ask) _ = SendMotionCover(ask);
                return;
            case "motionCoverFailed":
                if (MotionCovers.Read(id ?? "") is { } failed) MotionCovers.Forget(failed);
                return;
            case "motionCoverStill":
                if (MotionCovers.Read(id ?? "") is { } still) MotionCovers.KeepStill(still);
                return;
            case "openBetterLyrics":
                OpenInBrowser(new Uri("https://betterlyrics.org"));
                return;
            case "lrcRed":
                _ = AskLrcRed(id ?? "");
                return;
            case "savePicture":
                // (After this message is done with: a window to choose a file in would hold up the browser otherwise.)
                Dispatcher.BeginInvoke(() => SavePicture(id ?? ""));
                return;
            case "saveTiming":
                Dispatcher.BeginInvoke(() => SaveTimingFile(id ?? "")); // (the same)
                return;
            case "aiTime":
                if (!AiDev) return;
                try { Ai.Ask(id ?? "", value == 1); } catch (Exception ex) when (ex is JsonException or InvalidOperationException or KeyNotFoundException) { }
                return;
            case "aiStop":
                Ai.Stop(id ?? "");
                return;
            case "aiForget":
                Ai.Forget(id ?? "");
                return;
            case "aiWrite":
                if (!AiDev) return;
                try { Ai.AskWrite(id ?? ""); } catch (Exception ex) when (ex is JsonException or InvalidOperationException or KeyNotFoundException) { }
                return;
            case "openLrcRed":
                // Always one song's page there, by its ISRC.
                var isrc = (id ?? "").Trim();
                if (System.Text.RegularExpressions.Regex.IsMatch(isrc, @"\A[A-Z]{2}[A-Z0-9]{3}[0-9]{7}\z"))
                    OpenInBrowser(new Uri("https://lrc.red/s/" + isrc));
                return;
            case "openAmll":
                // Always AMLL TTML DB's own page, or the GitHub page of whoever timed the lyrics shown.
                var login = (id ?? "").Trim();
                if (login.Length == 0)
                    OpenInBrowser(new Uri("https://github.com/amll-dev/amll-ttml-db"));
                else if (System.Text.RegularExpressions.Regex.IsMatch(login, @"\A[A-Za-z0-9][A-Za-z0-9-]{0,38}\z"))
                    OpenInBrowser(new Uri("https://github.com/" + login));
                return;
            case "jaDictGet":
                _ = GetJaDict();
                return;
            case "jaDictRemove": // (or stops the download)
                RemoveJaDict();
                return;
            case "jaRead":
                ReadJapanese(id);
                return;
            case "setAiDev":
                SetAiDev(value != 0);
                SendAiDev();
                return;
            case "setStartup":
#if DEBUG
                // (A test copy only answers: the real switch is the PC's own, and would start the test copy with Windows.)
                if (probeDir != null) { Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "startup", on = value != 0 })); return; }
#endif
                SetStartup(value != 0);
                SendStartup();
                return;
            case "setSpotify":
                _ = SetSpotify(value != 0);
                return;
            case "setKey":
                SaveGeminiKey(id);
                SendGeminiKey();
                return;
            case "setAutoUpdate":
                try { if (value == 1) File.Delete(AutoUpdateOffFile); else File.WriteAllText(AutoUpdateOffFile, "Automatic updates are turned off."); }
                catch (Exception x) when (x is IOException or UnauthorizedAccessException) { Log("update setting " + x.GetType().Name); }
                SendUpdate();
                return;
            case "checkUpdate":
                _ = CheckUpdate(byHand: true);
                return;
            case "applyUpdate":
                _ = ApplyUpdate();
                return;
            case "setAdblock":
                try { if (value == 1) File.Delete(AdblockOffFile); else File.WriteAllText(AdblockOffFile, ""); }
                catch (Exception x) when (x is IOException or UnauthorizedAccessException) { Log("ad blocker setting " + x.GetType().Name); }
                _ = Dispatcher.BeginInvoke(async () => { await ApplyAdblock(); SendAdblock(); await UpdateAdblock(); });
                return;
            case "setMistralKey":
            case "setDeepseekKey":
                var chatAi = cmd == "setMistralKey" ? "mistral" : "deepseek";
                SaveChatKey(chatAi, id);
                SendChatKey(chatAi);
                return;
            case "showPage":
                ShowPage(true);
                return;
            case "showSpotify":
                ShowPage(true, true);
                return;
            case "signIn": // on the service's own page: "youtube", "spotify", or "consent" (see FirstStart.cs)
                _ = AskOnPage(id);
                return;
            case "setupStep":
                SetupStep(id);
                return;
            case "welcomeDone":
                EndWelcome();
                return;
            case "setResume":
                resumeSong?.Dispose();
                resumeSong = string.IsNullOrEmpty(id) ? null : JsonDocument.Parse(id);
                return;
            case "setTheme":
                ApplyTheme(id);
                return;
            case "winMin":
                WindowState = WindowState.Minimized;
                return;
            case "winMax":
                ToggleMaximize();
                return;
            case "winClose":
                Close();
                return;
            case "fullscreen":
                SetFullScreen(value != 0);
                return;
            case "log":
                Log(id ?? "");
                return;
            case "uiProblem":
                // The song's name found unseen on screen (2026-12-12, twice before): how it looked, never the
                // name itself, kept small in the data folder so the cause can be found.
                NoteProblem(id ?? "");
                return;
            case "lrclibFlag":
                // Only from the lyrics' Report button, after the person confirmed it.
                if (value >= 1 && value < 1e12 && value == Math.Floor(value) && id is { Length: > 1 and < 20 } && id[0] == 'r' && id.Skip(1).All(char.IsAsciiDigit))
                    _ = ReportLyrics((long)value, id);
                return;
            case "lrclibPublish":
                // Only from the lyrics' "Upload to LRCLIB" button, after the person checked what goes
                // (and only in developer mode).
                if (DevMode) _ = PublishLyrics(id ?? "");
                return;
            case "telnesDeSend":
                // Only from the lyrics' "Send to telnes.de" (times only); it waits there to be approved.
                if (DevMode) _ = SendToTelnesDe(id ?? "");
                return;
            case "telnesDeFill":
                // Facts missing on a song already on telnes.de (its Spotify track, animated cover, timing type).
                if (DevMode) _ = FillTelnesDe(id ?? "");
                return;
            case "telnesDeList":
                if (DevMode) _ = ListTelnesDe();
                return;
            case "setLang":
#if DEBUG
                if (KeepsNothing) return; // (a test copy shares the real data folder: it never changes the language there)
#endif
                Lang.Save(dataDir, id);
                return;
            case "setDevMode":
                SetDevMode(value != 0);
                SendDevMode();
                SendAiDev();
                return;
            case "mix":
                mixOn = value != 0;
                mixShuffled = value == 2;
                return;
            case "sleep":
                SleepAsked(id, value);
                return;
            case "spotifyFind":
                FindOnSpotify(id);
                return;
            case "spotifyWaits":
                SpotifyWaits(value == 1);
                return;
            case "spotifyResume":
                if (spotifyOn) Spotify.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd = "resume" }));
                return;
            case "spotifyPlay":
                DropHeldPlay();
                PlayOnSpotify(id);
                return;
            case "spotifyPlayList":
                DropHeldPlay();
                PlayListOnSpotify(id);
                return;
            case "spotifyDj":
                DropHeldPlay();
                StartSpotifyDj(id);
                return;
            case "spotifySaved":
                SpotifySavedIn(id);
                return;
            case "spotifyQueue":
                QueueOnSpotify(id);
                return;
            case "spotifyUnqueue":
                ChangeSpotifyQueue("unqueue", id);
                return;
            case "spotifyMoveQueued":
                ChangeSpotifyQueue("moveQueued", id);
                return;
            case "spotifyBack":
                SpotifyBack(id);
                return;
            case "spotifyList": // Home: a playlist of the person's, opened on the Spotify page (nothing is played)
                OpenSpotifyList(id);
                return;
            case "spApi": // Spotify's Web API, through the person's own developer app (SpotifyApi.cs)
                SpApi(id);
                return;
            case "spPage": // the same through Spotify's hidden page, without the Web API
                SpPage(id);
                return;
            case "volume":
                SetVolume(value, "");
                return;
            case "toggle" or "next" or "prev" or "like" or "seek" or "shuffle" or "repeat" or "djNext":
                Log("cmd " + cmd);
                if (MixTakes(cmd)) return;
                // Only these fields ever reach the page; about the song playing, so to the page it plays on.
                var pauses = Pauses(cmd);
                SendToSource(JsonSerializer.Serialize(new { cmd, value, id }));
                if (pauses) DropStarting();
                return;
            case "jump" or "fetch" or "play" or "audio" or "vis" or "act" or "jumpAuto" or "autoplay" or "eq":
                Log("cmd " + cmd);
                if (cmd == "vis") { visFps = (int)Math.Round(value); UpdateOwnSound(); }
                // A song pressed in Up next is in the queue of the page playing.
                if (cmd == "jump" && SpotifyPlays) { Spotify.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd, value, id })); return; }
                if (cmd is "play" or "jump" or "jumpAuto") Spotify.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd = "playDrop" }));
                var asked = JsonSerializer.Serialize(new { cmd, value, id });
                if (cmd is "play" or "jump" or "jumpAuto") DropHeldPlay();
                if (pageComing && cmd is "fetch" or "play") { held.Add((DateTime.UtcNow, asked)); return; }
                Player.CoreWebView2.PostWebMessageAsJson(asked);
                return;
        }
    }

    // One line in ui-problems.txt: what went wrong, never a song's name. Kept small.
    void NoteProblem(string line)
    {
        try
        {
            var f = Path.Combine(dataDir, "ui-problems.txt");
            if (File.Exists(f) && new FileInfo(f).Length > 100_000) File.Delete(f);
            // (An error about a file names it, and with it the person's name on this PC.)
            var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            if (home.Length > 3) line = line.Replace(home, "~", StringComparison.OrdinalIgnoreCase);
            if (line.Length > 1500) line = line[..1500];
            File.AppendAllText(f, DateTime.Now.ToString("MM-dd HH:mm:ss ") + line.Replace('\n', ' ') + Environment.NewLine);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
    }

    // ---------- the volume: one for both player pages, kept here (see bridge/volume.js) ----------
    string VolumeFile => Path.Combine(dataDir, "volume.txt");
    double? volumeKept;
    DispatcherTimer? volumeSaver;

    double Volume => volumeKept ??= ReadVolume();

    double ReadVolume()
    {
        try
        {
            if (double.TryParse(File.ReadAllText(VolumeFile), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var v) && v is >= 0 and <= 100) return v;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        return 60;
    }

    // For the visualizers' levels while Spotify plays: as evenOut in bridge/volume.js.
    double EvenOut => Volume > 0 ? 0.5 / (Volume / 100) : 1;

    // From the interface (from: ""), or a page's own slider: the other page follows.
    void SetVolume(double v, string from)
    {
        if (!double.IsFinite(v)) return;
        volumeKept = Math.Clamp(v, 0, 100);
        if (from != "youtube") SendVolume("youtube");
        if (from != "spotify") SendVolume("spotify");
        if (ownSound != null) ownSound.EvenOut = EvenOut;
        // (Saved once the slider rests.)
        if (volumeSaver == null)
        {
            volumeSaver = new() { Interval = TimeSpan.FromMilliseconds(400) };
            volumeSaver.Tick += (_, _) => SaveVolume();
        }
        volumeSaver.Stop();
        volumeSaver.Start();
    }

    void SaveVolume()
    {
        if (volumeSaver is not { IsEnabled: true }) return;
        volumeSaver.Stop();
#if DEBUG
        if (probeDir != null) return; // (a test copy shares the real data folder)
#endif
        try { File.WriteAllText(VolumeFile, Volume.ToString(System.Globalization.CultureInfo.InvariantCulture)); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { Log("volume not saved " + e.GetType().Name); }
    }

    void SendVolume(string page) => (page == "spotify" ? Spotify : Player).CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd = "volume", value = Volume }));

    void PageVolume(JsonElement root, string page)
    {
        if (root.TryGetProperty("value", out var v) && v.ValueKind == JsonValueKind.Number) SetVolume(v.GetDouble(), page);
    }

    // A page that has just loaded doesn't know the volume yet: its reports have none.
    void AskedVolume(JsonElement root, string page)
    {
        if (!root.TryGetProperty("volume", out var v) || v.ValueKind != JsonValueKind.Number) SendVolume(page);
    }

    // ---------- animated covers (see MotionCovers.cs) ----------
    async Task SendMotionCover(MotionCovers.Ask ask)
    {
        var url = await MotionCovers.Find(ask, Log);
        if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "motionCover", artist = ask.Artist, album = ask.Album, song = MotionCovers.IsSongAsk(ask) ? ask.Songs[0] : "", url = url ?? "", unknown = url == null }));
    }

    // ---------- lyrics from the Better Lyrics API ----------
    // It takes requests from apps, and from web pages only at YouTube Music's address, so the app
    // asks, as itself. Only the song's name, artist, album and length are sent; the lyrics aren't logged.
    static readonly HttpClient betterLyricsHttp = CreateBetterLyricsHttp();

    static HttpClient CreateBetterLyricsHttp()
    {
        var http = new HttpClient { Timeout = TimeSpan.FromSeconds(7), MaxResponseContentBufferSize = 2_000_000 };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("telnes/1.0");
        return http;
    }

    async Task AskBetterLyrics(string request)
    {
        var at = request.IndexOf('?');
        if (at is < 1 or > 16) return;
        var reqId = request[..at];
        var status = 0;
        double? retryAfter = null;
        var body = "";
        try
        {
            var url = BetterLyricsUrl(request[(at + 1)..]);
            if (url != null)
            {
                using var res = await betterLyricsHttp.GetAsync(url);
                status = (int)res.StatusCode;
                retryAfter = res.Headers.RetryAfter?.Delta?.TotalSeconds;
                if (res.IsSuccessStatusCode) body = await res.Content.ReadAsStringAsync();
            }
        }
        catch (Exception ex) { status = 0; body = ""; Log("better lyrics failed: " + ex.GetType().Name); }
        if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "betterLyricsResult", reqId, status, retryAfter = retryAfter?.ToString(System.Globalization.CultureInfo.InvariantCulture), body }));
    }

    // Only these four, and rebuilt here: nothing else from the page reaches the address.
    static Uri? BetterLyricsUrl(string query)
    {
        var found = new Dictionary<string, string>();
        foreach (var part in query.Split('&'))
        {
            var eq = part.IndexOf('=');
            if (eq < 1) return null;
            var key = part[..eq];
            if (key is not ("s" or "a" or "al" or "d") || found.ContainsKey(key)) return null;
            var text = Uri.UnescapeDataString(part[(eq + 1)..].Replace('+', ' '));
            if (text.Length is 0 or > 300) return null;
            found[key] = text;
        }
        if (!found.ContainsKey("s") || !found.ContainsKey("a") || !found.TryGetValue("d", out var length) || length.Length > 5 || !length.All(char.IsAsciiDigit)) return null;
        return new Uri("https://api.betterlyrics.org/getLyrics?" + string.Join("&", found.Select(p => p.Key + "=" + Uri.EscapeDataString(p.Value))));
    }

    // ---------- saving a timing file ----------
    // Word timing tapped along in the lyrics: only numbers, tied to an LRCLIB upload, and no lyrics.
    // Saved where the person picks; nothing else is written, and only a file that is one.
    void SaveTimingFile(string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            var name = doc.RootElement.GetProperty("name").GetString() ?? "";
            var text = doc.RootElement.GetProperty("text").GetString() ?? "";
            // ("telnes timing 1" or 2: the file's format, see lyrics/src/owntiming.ts)
            if (text.Length > 200_000 || !System.Text.RegularExpressions.Regex.IsMatch(text, @"\Atelnes timing \d+\n")) { TimingSaved(null); return; }
            foreach (var c in Path.GetInvalidFileNameChars()) name = name.Replace(c, ' ');
            name = name.Trim();
            if (name.Length is 0 or > 120) name = "timing";
            var dialog = new Microsoft.Win32.SaveFileDialog
            {
                Title = "Save timing file",
                FileName = name + ".timing.txt",
                DefaultExt = ".txt",
                Filter = "Timing files (*.timing.txt)|*.timing.txt|Text files (*.txt)|*.txt",
                AddExtension = true,
                OverwritePrompt = true,
            };
            if (dialog.ShowDialog(this) != true) return; // (cancelled: nothing to say)
            File.WriteAllText(dialog.FileName, text, new System.Text.UTF8Encoding(false));
            TimingSaved(Path.GetFileName(dialog.FileName));
        }
        catch (Exception ex) { Log("saving a timing file failed: " + ex.GetType().Name); TimingSaved(null); }
    }

    // Tells the interface the file was saved (its name), or wasn't (null).
    void TimingSaved(string? file)
    {
        if (uiReady) Ui.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "timingSaved", file }));
    }

    // ---------- lyrics from lrc.red ----------
    // Its terms ask apps to name themselves, with a link and a way to reach whoever made them (the
    // project's public Issues page: no email address, 2026-12-12), and to
    // link to lrc.red wherever its lyrics show (the lyrics' credit line does). Only a search by the
    // song's name and artist, or one song's lyrics file, is asked for; the lyrics aren't logged.
    static readonly HttpClient lrcRedHttp = CreateLrcRedHttp();

    static HttpClient CreateLrcRedHttp()
    {
        var http = new HttpClient { Timeout = TimeSpan.FromSeconds(7), MaxResponseContentBufferSize = 2_000_000 };
        http.DefaultRequestHeaders.TryAddWithoutValidation("User-Agent", "telnes/1.0 (+https://github.com/telneshr/music-player/issues)");
        return http;
    }

    async Task AskLrcRed(string request)
    {
        var at = request.IndexOf('|');
        if (at is < 1 or > 16) return;
        var reqId = request[..at];
        var status = 0;
        double? retryAfter = null;
        var body = "";
        try
        {
            var url = LrcRedUrl(request[(at + 1)..]);
            if (url != null)
            {
                using var res = await lrcRedHttp.GetAsync(url);
                status = (int)res.StatusCode;
                retryAfter = res.Headers.RetryAfter?.Delta?.TotalSeconds;
                if (res.IsSuccessStatusCode) body = await res.Content.ReadAsStringAsync();
            }
        }
        catch (Exception ex) { status = 0; body = ""; Log("lrc.red failed: " + ex.GetType().Name); }
        if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "lrcRedResult", reqId, status, retryAfter = retryAfter?.ToString(System.Globalization.CultureInfo.InvariantCulture), body }));
    }

    // Only a search (rebuilt here from its words) or one song's TTML file: nothing else reaches the address.
    static Uri? LrcRedUrl(string path)
    {
        if (System.Text.RegularExpressions.Regex.IsMatch(path, @"\As/[A-Z]{2}[A-Z0-9]{3}[0-9]{7}\.ttml\z"))
            return new Uri("https://lrc.red/" + path);
        const string search = "search.json?q=";
        if (!path.StartsWith(search, StringComparison.Ordinal)) return null;
        var rest = path[search.Length..];
        if (rest.Contains('&') || rest.Contains('#')) return null;
        string words;
        try { words = Uri.UnescapeDataString(rest.Replace('+', ' ')).Trim(); } catch { return null; }
        if (words.Length is 0 or > 300) return null;
        return new Uri("https://lrc.red/" + search + Uri.EscapeDataString(words));
    }

    // ---------- reporting wrong lyrics to LRCLIB ----------
    // LRCLIB takes reports from apps, not from web pages, and first asks for a small proof of work: a
    // number that, after its prefix, hashes below its target. Sent only after the person confirmed.
    const string LrclibClient = "telnes-ytmusic-desktop";
    const string ReportText = "The lyrics don't match the song (reported from telnes, a music player).";
    static readonly HttpClient lrclibHttp = CreateLrclibHttp();

    static HttpClient CreateLrclibHttp()
    {
        var http = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("telnes/1.0");
        http.DefaultRequestHeaders.Add("Lrclib-Client", LrclibClient);
        return http;
    }

    async Task ReportLyrics(long trackId, string reqId)
    {
        var ok = false;
        try
        {
            using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(75));
            ok = await Task.Run(() => SendLyricsReport(trackId, stop.Token), stop.Token);
        }
        catch (Exception ex) { Log("lrclib report failed: " + ex.GetType().Name); }
        Log("lrclib report ok=" + ok);
        if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "flagResult", reqId, ok }));
    }

    static async Task<bool> SendLyricsReport(long trackId, CancellationToken stop)
    {
        using var challenge = await lrclibHttp.PostAsync("https://lrclib.net/api/request-challenge", null, stop);
        if (!challenge.IsSuccessStatusCode) return false;
        using var doc = JsonDocument.Parse(await challenge.Content.ReadAsStringAsync(stop));
        var prefix = doc.RootElement.GetProperty("prefix").GetString() ?? "";
        var target = Convert.FromHexString(doc.RootElement.GetProperty("target").GetString() ?? "");
        if (prefix.Length == 0 || target.Length != 32) return false;
        var nonce = SolveChallenge(prefix, target, stop);
        using var flag = new HttpRequestMessage(HttpMethod.Post, "https://lrclib.net/api/flag")
        {
            Content = new StringContent(JsonSerializer.Serialize(new { trackId, content = ReportText }), Encoding.UTF8, "application/json"),
        };
        flag.Headers.Add("X-Publish-Token", prefix + ":" + nonce);
        using var sent = await lrclibHttp.SendAsync(flag, stop);
        return sent.IsSuccessStatusCode;
    }

    // ---------- uploading lyrics to LRCLIB ----------
    // The person's own lyrics or timing, after they checked the names and pressed Upload. One at a time;
    // only LRCLIB's publish fields go, re-written here; the lyrics are never logged.
    static int publishing;

    async Task PublishLyrics(string json)
    {
        bool ok = false; double wait = 0; string? sentBody = null;
        if (Interlocked.Exchange(ref publishing, 1) == 1) return; // (one already on its way: it answers)
        try
        {
            var body = sentBody = PublishBody(json);
            if (body == null) Log("lrclib publish: not valid");
            else
            {
                using var stop = new CancellationTokenSource(TimeSpan.FromMinutes(3));
                (ok, wait) = await Task.Run(() => SendPublish(body, stop.Token), stop.Token);
            }
        }
        catch (Exception ex) { Log("lrclib publish failed: " + ex.GetType().Name); }
        finally { Interlocked.Exchange(ref publishing, 0); }
        Log("lrclib publish ok=" + ok + (wait > 0 ? ", wait " + wait + " s" : ""));
        if (uiReady) Ui.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "publishResult", ok, wait }));
        // (Kept, and looked for on LRCLIB, so it can be opened there afterwards: see LrclibUploads.)
        if (ok && sentBody != null) { LrclibUploads.Uploaded(sentBody); SendUploads(); }
    }

    async Task SendToTelnesDe(string json)
    {
        var ok = await TelnesDe.Send(dataDir, json, Log);
        if (uiReady) Ui.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "telnesDeResult", ok }));
    }

    async Task FillTelnesDe(string json)
    {
#if DEBUG
        if (probeDir != null) return; // (a test copy never sends)
#endif
        var ok = await TelnesDe.Send(dataDir, json, Log);
        if (uiReady) Ui.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "telnesDeFilled", ok }));
    }
    async Task ListTelnesDe()
    {
        var songs = await TelnesDe.List(Log);
        if (uiReady) Ui.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "telnesDeList", songs }));
    }

    // The person's uploads to LRCLIB, for the settings (names and numbers only).
    void SendUploads()
    {
        if (uiReady) Ui.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "lrclibUploads", list = LrclibUploads.ForPage() }));
    }

    // LRCLIB's publish body from the page's, checked: names and lyrics as text of sensible size.
    static string? PublishBody(string json)
    {
        if (json.Length is 0 or > 800_000) return null;
        using var doc = JsonDocument.Parse(json);
        var r = doc.RootElement;
        string? Text(string name, int max, bool needed)
        {
            if (!r.TryGetProperty(name, out var v) || v.ValueKind == JsonValueKind.Null) return needed ? null : "";
            if (v.ValueKind != JsonValueKind.String) return null;
            var s = v.GetString() ?? "";
            return s.Length > max || (needed && s.Trim().Length == 0) ? null : s;
        }
        var track = Text("trackName", 300, true); var artist = Text("artistName", 300, true); var album = Text("albumName", 300, false);
        var plain = Text("plainLyrics", 100_000, true); var synced = Text("syncedLyrics", 200_000, false); var file = Text("lyricsfile", 600_000, false);
        if (track == null || artist == null || album == null || plain == null || synced == null || file == null) return null;
        if (!r.TryGetProperty("duration", out var d) || d.ValueKind != JsonValueKind.Number || d.GetDouble() is < 1 or > 3600) return null;
        if (file.Length > 0 && !file.StartsWith("version:", StringComparison.Ordinal)) return null;
        var o = new Dictionary<string, object> { ["trackName"] = track.Trim(), ["artistName"] = artist.Trim(), ["albumName"] = album.Trim(), ["duration"] = Math.Round(d.GetDouble()), ["plainLyrics"] = plain };
        if (synced.Length > 0) o["syncedLyrics"] = synced;
        if (file.Length > 0) o["lyricsfile"] = file;
        return JsonSerializer.Serialize(o);
    }

    static async Task<(bool ok, double wait)> SendPublish(string body, CancellationToken stop)
    {
        static double WaitOf(HttpResponseMessage m) =>
            m.Headers.RetryAfter?.Delta?.TotalSeconds ?? (m.Headers.RetryAfter?.Date is DateTimeOffset at ? Math.Max(1, (at - DateTimeOffset.UtcNow).TotalSeconds) : 60);
        using var challenge = await lrclibHttp.PostAsync("https://lrclib.net/api/request-challenge", null, stop);
        if ((int)challenge.StatusCode is 429 or 503) return (false, WaitOf(challenge));
        if (!challenge.IsSuccessStatusCode) return (false, 0);
        using var doc = JsonDocument.Parse(await challenge.Content.ReadAsStringAsync(stop));
        var prefix = doc.RootElement.GetProperty("prefix").GetString() ?? "";
        var target = Convert.FromHexString(doc.RootElement.GetProperty("target").GetString() ?? "");
        if (prefix.Length == 0 || target.Length != 32) return (false, 0);
        var nonce = SolveChallenge(prefix, target, stop);
        using var publish = new HttpRequestMessage(HttpMethod.Post, "https://lrclib.net/api/publish")
        {
            Content = new StringContent(body, Encoding.UTF8, "application/json"),
        };
        publish.Headers.Add("X-Publish-Token", prefix + ":" + nonce);
        using var sent = await lrclibHttp.SendAsync(publish, stop);
        if ((int)sent.StatusCode is 429 or 503) return (false, WaitOf(sent));
        return (sent.IsSuccessStatusCode, 0);
    }

    // Tries numbers on half the processor's cores until one hashes at or below the target, at the lowest
    // priority (anything else wanting the processor goes first).
    static string SolveChallenge(string prefix, byte[] target, CancellationToken stop)
    {
        var pre = Encoding.ASCII.GetBytes(prefix);
        var threads = Math.Max(1, Environment.ProcessorCount / 2);
        long found = -1;
        Parallel.For(0, threads, (worker, state) =>
        {
            var was = Thread.CurrentThread.Priority;
            Thread.CurrentThread.Priority = ThreadPriority.Lowest;
            try { Try(worker, state); } finally { Thread.CurrentThread.Priority = was; }
        });
        stop.ThrowIfCancellationRequested();
        return found.ToString(System.Globalization.CultureInfo.InvariantCulture);

        void Try(int worker, ParallelLoopState state)
        {
            Span<byte> message = stackalloc byte[pre.Length + 20];
            Span<byte> hash = stackalloc byte[32];
            pre.CopyTo(message);
            long tries = 0;
            for (long n = worker; Interlocked.Read(ref found) < 0; n += threads)
            {
                if (++tries % 65536 == 0 && stop.IsCancellationRequested) { state.Stop(); return; }
                n.TryFormat(message[pre.Length..], out var digits, default, System.Globalization.CultureInfo.InvariantCulture);
                SHA256.HashData(message[..(pre.Length + digits)], hash);
                if (hash.SequenceCompareTo(target) <= 0) { Interlocked.CompareExchange(ref found, n, -1); state.Stop(); return; }
            }
        }
    }

    // ---------- mini player ----------
    void OpenMini(bool quietly = false)
    {
        if (uiEnvironment == null) return;
        mini ??= new MiniWindow(uiEnvironment, dataDir, UiHost, OnMiniMessage);
        mini.SetSize(uiSize);
        // Back after the interface started again: it mustn't take the keyboard from a game.
        if (quietly) { mini.ShowQuietly(); return; }
        mini.Open();
        Hide();
    }

    void OnMiniMessage(CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (HostOf(e.Source) != UiHost) return;
        using var doc = JsonDocument.Parse(e.WebMessageAsJson);
        var root = doc.RootElement;
        var cmd = root.TryGetProperty("cmd", out var c) ? c.GetString() : null;
        var value = root.TryGetProperty("value", out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDouble() : 0;
        switch (cmd)
        {
            case "ready":
                if (lastTheme.Length > 0) mini?.Post(lastTheme);
                if (lastState.Length > 0) mini?.Post(lastState);
                if (lastLine.Length > 0) mini?.Post(lastLine);
                return;
            case "expand":
                mini?.Hide();
                ShowFromTray();
                return;
            case "close":
                mini?.Hide();
                return;
            case "drag":
                mini?.StartDrag();
                return;
            case "toggle" or "next" or "prev":
                Log("mini cmd " + cmd);
                PlayerCommand(cmd);
                return;
            case "seek":
                Log("mini cmd " + cmd);
                SendToSource(JsonSerializer.Serialize(new { cmd, value, id = (string?)null }));
                return;
        }
    }

    // ---------- play, next and previous from outside the window ----------
    JsonDocument? resumeSong; // the last song, waiting to continue, while nothing is loaded yet

    void PlayerCommand(string cmd)
    {
        // Only the interface knows where the waiting song left off, so it starts it.
        if (resumeSong != null && uiReady && !SpotifyPlays) Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "resumeNow" }));
        else SendToPlayer(cmd);
    }

    System.Windows.Shell.ThumbButtonInfo? thumbToggle;
    Wpf.ImageSource? thumbPlay, thumbPause;

    void MakeTaskbarButtons()
    {
        static Wpf.ImageSource Picture(string path)
        {
            var shape = new Wpf.DrawingVisual();
            using (var g = shape.RenderOpen())
            {
                g.PushTransform(new Wpf.ScaleTransform(32 / 24.0, 32 / 24.0));
                g.DrawGeometry(Wpf.Brushes.White, null, Wpf.Geometry.Parse(path));
            }
            var bitmap = new RenderTargetBitmap(32, 32, 96, 96, Wpf.PixelFormats.Pbgra32);
            bitmap.Render(shape);
            bitmap.Freeze();
            return bitmap;
        }
        System.Windows.Shell.ThumbButtonInfo Button(Wpf.ImageSource picture, string label, string cmd)
        {
            var b = new System.Windows.Shell.ThumbButtonInfo { ImageSource = picture, Description = label };
            b.Click += (_, _) => PlayerCommand(cmd);
            return b;
        }
        thumbPlay = Picture("M8 5v14l11-7z");
        thumbPause = Picture("M7 5h4v14H7zM13 5h4v14h-4z");
        thumbToggle = Button(thumbPlay, Lang.T("Play"), "toggle");
        TaskbarItemInfo = new System.Windows.Shell.TaskbarItemInfo();
        TaskbarItemInfo.ThumbButtonInfos.Add(Button(Picture("M6 5h2v14H6zM19 5v14L9 12z"), Lang.T("Previous"), "prev"));
        TaskbarItemInfo.ThumbButtonInfos.Add(thumbToggle);
        TaskbarItemInfo.ThumbButtonInfos.Add(Button(Picture("M16 5h2v14h-2zM5 5v14l10-7z"), Lang.T("Next"), "next"));
    }

    void UpdateTaskbarButtons(bool playing)
    {
        if (thumbToggle == null || thumbToggle.ImageSource == (playing ? thumbPause : thumbPlay)) return;
        thumbToggle.ImageSource = playing ? thumbPause : thumbPlay;
        thumbToggle.Description = Lang.T(playing ? "Pause" : "Play");
    }

    // ---------- theme: the title bar and the mini player follow the interface ----------
    string lastTheme = "";

    void ApplyTheme(string? json)
    {
        if (string.IsNullOrEmpty(json)) return;
        using var doc = JsonDocument.Parse(json);
        var bg = doc.RootElement.GetProperty("bg").GetString() ?? "";
        if (bg.Length != 7 || bg[0] != '#' || !bg.Skip(1).All(char.IsAsciiHexDigit)) return;
        lastTheme = json;
        mini?.Post(json);
        var c = (Wpf.Color)Wpf.ColorConverter.ConvertFromString(bg);
        var brush = new Wpf.SolidColorBrush(c);
        Background = brush;
        PageBack.Background = brush;
        var hwnd = new WindowInteropHelper(this).Handle;
        // Colours here are written blue-green-red.
        var value = c.B << 16 | c.G << 8 | c.R;
        foreach (var attribute in new[] { 34, 35 }) DwmSetWindowAttribute(hwnd, attribute, ref value, sizeof(int));
    }

#if DEBUG
    // ---------- --probe: development builds only. Runs test scripts dropped in a folder, muted and off-screen. ----------
    readonly string? probeDir;

    async Task RunProbe(string dir)
    {
        Player.CoreWebView2.IsMuted = true;
        if (Spotify.CoreWebView2 != null && !Environment.GetCommandLineArgs().Contains("--visible")) Spotify.CoreWebView2.IsMuted = true;
        Directory.CreateDirectory(dir);
        while (true)
        {
            foreach (var file in Directory.GetFiles(dir, "*.js").Order())
            {
                var script = File.ReadAllText(file);
                File.Delete(file);
                var name = Path.GetFileName(file);
                var target = name.StartsWith("player") ? Player : name.StartsWith("spotify") ? Spotify : Ui;
                string result;
                try
                {
                    var args = JsonSerializer.Serialize(new { expression = script, awaitPromise = true, returnByValue = true });
                    result = await target.CoreWebView2.CallDevToolsProtocolMethodAsync("Runtime.evaluate", args);
                }
                catch (Exception e) { result = e.GetType().Name + ": " + e.Message; }
                File.WriteAllText(Path.ChangeExtension(file, ".out"), result);
            }
            foreach (var file in Directory.GetFiles(dir, "*.shot"))
            {
                File.Delete(file);
                using var picture = File.Create(Path.ChangeExtension(file, ".png"));
                var view = Path.GetFileName(file).StartsWith("spotify") ? Spotify : Ui;
                await view.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, picture);
            }
            // "win.wpf" or "note.wpf": the parts Windows draws itself (not the web pages in them), which no picture of an off-screen window has.
            foreach (var file in Directory.GetFiles(dir, "*.wpf"))
            {
                File.Delete(file);
                if ((Path.GetFileName(file).StartsWith("note") ? trayNote?.Content : Content) is not FrameworkElement { ActualWidth: > 0 } part) continue;
                var drawn = new RenderTargetBitmap((int)part.ActualWidth + 32, (int)part.ActualHeight + 32, 96, 96, System.Windows.Media.PixelFormats.Pbgra32);
                drawn.Render(part);
                var png = new PngBitmapEncoder { Frames = { BitmapFrame.Create(drawn) } };
                using var picture = File.Create(Path.ChangeExtension(file, ".png"));
                png.Save(picture);
            }
            foreach (var file in Directory.GetFiles(dir, "*.page"))
            {
                var which = File.ReadAllText(file).Trim();
                File.Delete(file);
                ShowPage(which != "ui", which == "spotify");
            }
            await Task.Delay(250);
        }
    }
#endif

    // ---------- title bar: the app's dark colour instead of the white default (Windows 11) ----------
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

    void DarkTitleBar() => DarkTitleBar(new WindowInteropHelper(this).Handle);

    public static void DarkTitleBar(IntPtr hwnd)
    {
        const int UseDarkMode = 20, BorderColor = 34, CaptionColor = 35, TextColor = 36;
        // Colours here are written blue-green-red.
        foreach (var (attribute, value) in new[] { (UseDarkMode, 1), (BorderColor, 0x121212), (CaptionColor, 0x121212), (TextColor, 0xF5F4F4) })
        {
            var v = value;
            DwmSetWindowAttribute(hwnd, attribute, ref v, sizeof(int));
        }
    }

    // ---------- --shots: pictures of the app's own screens, for checking the design ----------
    async Task TakeScreenshots()
    {
        var dir = Path.Combine(dataDir, "shots");
        Directory.CreateDirectory(dir);
        var ui = Ui.CoreWebView2;
        async Task Capture(string name)
        {
            using var file = File.Create(Path.Combine(dir, name + ".png"));
            await ui.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, file);
        }
        await Task.Delay(12000);
        await ui.ExecuteScriptAsync("Search.run('Clean Bandit'); showView('library');");
        await Task.Delay(3500);
        await ui.ExecuteScriptAsync("document.querySelector('#libPlaylists .grid .card').click();");
        await Task.Delay(3500);
        WindowState = WindowState.Normal;
        foreach (var (w, h, size) in new[] { (2000, 1100, "xwide"), (1600, 950, "wide"), (1100, 720, "normal") })
        {
            Width = w; Height = h;
            await Task.Delay(1000);
            foreach (var view in new[] { "home", "search", "library", "detail", "playing", "settings" })
            {
                await ui.ExecuteScriptAsync($"showView('{view}');");
                await Task.Delay(1500);
                await Capture(view + "-" + size);
            }
        }
        Log("screenshots done");
        Quit();
    }

    // ---------- Discord status (off unless turned on in Settings) ----------
    string DiscordFile => Path.Combine(dataDir, "discord.json");

    void ReadDiscord()
    {
        try { discordSettings = JsonSerializer.Deserialize<DiscordSettings>(File.ReadAllText(DiscordFile)) ?? discordSettings; }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException) { }
    }

    // (After a restore: see Backup.cs.)
    void ReloadDiscord()
    {
        discordSettings = new(false, "");
        ReadDiscord();
        discord?.Configure(discordSettings.Enabled, discordSettings.AppId, discordSettings.Show, discordSettings.Button);
    }

    void StartDiscord()
    {
        ReadDiscord();
        discord = new DiscordPresence((_) => Dispatcher.BeginInvoke(SendDiscord), Path.Combine(dataDir, "discord-worked.txt"));
        discord.Configure(discordSettings.Enabled, discordSettings.AppId, discordSettings.Show, discordSettings.Button);
    }

    // Where a song can be opened by others: a YouTube Music song itself, a Spotify song's album (its id there:
    // "sp:<album>:<title>", see spotify-bridge.js).
    static string SongLink(string id, bool fromSpotify)
    {
        if (fromSpotify)
            return id.Length > 25 && id.StartsWith("sp:", StringComparison.Ordinal) && id[25] == ':' && id.AsSpan(3, 22).ToString().All(char.IsAsciiLetterOrDigit)
                ? "https://open.spotify.com/album/" + id.Substring(3, 22) : "";
        return id.Length == 11 && id.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_') ? "https://music.youtube.com/watch?v=" + id : "";
    }

    void SaveDiscord(string? json)
    {
        if (string.IsNullOrEmpty(json)) return;
        using var doc = JsonDocument.Parse(json);
        var r = doc.RootElement;
        var enabled = r.GetProperty("enabled").GetBoolean();
        var appId = (r.GetProperty("appId").GetString() ?? "").Trim();
        var skipSpotify = r.TryGetProperty("skipSpotify", out var ss) ? ss.ValueKind == JsonValueKind.True : discordSettings.SkipSpotify;
        var show = r.TryGetProperty("show", out var sh) && sh.GetString() is "song" or "artist" or "app" ? sh.GetString()! : discordSettings.Show;
        var button = r.TryGetProperty("button", out var bt) ? bt.ValueKind == JsonValueKind.True : discordSettings.Button;
        // Application IDs are long numbers. Anything else would only be refused by Discord.
        if (appId.Length > 0 && !(appId.Length is >= 15 and <= 25 && appId.All(char.IsAsciiDigit))) appId = discordSettings.AppId;
        discordSettings = new DiscordSettings(enabled, appId, skipSpotify, show, button);
        try { File.WriteAllText(DiscordFile, JsonSerializer.Serialize(discordSettings)); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { Log("discord save failed " + e.GetType().Name); }
        discord?.Configure(enabled, appId, show, button);
        // (Turned off for Spotify while it plays: cleared now, not at the next song.)
        if (skipSpotify && SpotifyPlays) discord?.SetSong(null);
    }

    void SendDiscord()
    {
        if (!uiReady) return;
        Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new
        {
            type = "discord", enabled = discordSettings.Enabled, appId = discordSettings.AppId, status = discord?.Status ?? "",
            skipSpotify = discordSettings.SkipSpotify, show = discordSettings.Show, button = discordSettings.Button,
        }));
    }

    // ---------- Start with Windows (off unless turned on in Settings) ----------
    public const string StartHiddenArg = "--tray";
    /// <summary>Started minimized (after an update, say): on the taskbar, without taking the focus from
    /// whatever is in front. (WPF doesn't follow Windows' "start minimized", so it's asked this way.)</summary>
    public const string StartMinimizedArg = "--minimized";

    /// <summary>Opens minimized and inactive; a window kept maximized comes back maximized.</summary>
    public void StartMinimized()
    {
        ShowActivated = false;
        bool max = WindowState == WindowState.Maximized;
        WindowState = WindowState.Minimized;
        if (!max) return;
        EventHandler? back = null;
        back = (_, _) =>
        {
            if (WindowState == WindowState.Minimized) return;
            StateChanged -= back;
            if (WindowState == WindowState.Normal) WindowState = WindowState.Maximized;
        };
        StateChanged += back;
    }
    const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run", RunName = "telnes";

    static void SetStartup(bool on)
    {
        using var key = Microsoft.Win32.Registry.CurrentUser.CreateSubKey(RunKey);
        if (on) key.SetValue(RunName, $"\"{Environment.ProcessPath}\" {StartHiddenArg}");
        else key.DeleteValue(RunName, false);
    }

    void SendStartup()
    {
        using var key = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(RunKey);
        Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "startup", on = key?.GetValue(RunName) != null }));
    }

    // ---------- the AI word timing: still in development, so off unless turned on in Settings ----------
    // (A file, not the page's storage, so it can be turned on for a PC from outside the app too.)
    string AiDevFile => Path.Combine(dataDir, "ai-dev.txt");
    bool AiDev => DevMode && File.Exists(AiDevFile);

    // ---------- developer mode: the AI word timing, scoring, and sending to LRCLIB and telnes.de ----------
    // Off for everyone else, who see telnes.de's scores instead of giving their own. Turned on by clicking the
    // version in Settings 7 times. A file says "on" or "off"; with none, it's on where telnes.de's write key is
    // (only on the PC that sends to telnes.de).
    string DevModeFile => Path.Combine(dataDir, "dev-mode");
#if DEBUG
    // A test copy can be told (--dev-mode on|off) without touching the real setting, which it shares.
    static readonly string? DevModeTest = Environment.GetCommandLineArgs().SkipWhile(a => a != "--dev-mode").Skip(1).FirstOrDefault();
    bool? devModeTestOn = DevModeTest == null ? null : DevModeTest == "on";
#endif
    bool DevMode
    {
        get
        {
#if DEBUG
            if (devModeTestOn is bool t) return t;
#endif
            try
            {
                if (File.Exists(DevModeFile)) return File.ReadAllText(DevModeFile).Trim() == "on";
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
            return File.Exists(Path.Combine(dataDir, "telnesde.key"));
        }
    }

    void SetDevMode(bool on)
    {
#if DEBUG
        if (devModeTestOn != null) { devModeTestOn = on; return; }
#endif
        try { File.WriteAllText(DevModeFile, on ? "on" : "off"); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { Log("developer mode save failed " + e.GetType().Name); }
    }

    void SendDevMode() => Ui.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "devMode", on = DevMode }));

    void SetAiDev(bool on)
    {
        try
        {
            if (on) File.WriteAllText(AiDevFile, "The AI word timing is turned on in Settings.");
            else File.Delete(AiDevFile);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { Log("ai setting save failed " + e.GetType().Name); }
    }

    void SendAiDev()
    {
        Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "aiDev", on = AiDev }));
        if (!AiDev) return;
        // Which characters Omnilingual hears beside Latin letters: the AI is offered for lyrics in those.
        _ = Task.Run(() =>
        {
            var json = JsonSerializer.Serialize(new { type = "aiHears", omni = AiLetters.All });
            Dispatcher.BeginInvoke(() => Ui.CoreWebView2?.PostWebMessageAsJson(json));
        });
    }

    // ---------- Gemini key: encrypted for this Windows account, and never logged ----------
    string KeyFile => Path.Combine(dataDir, "gemini.key");

    void SaveGeminiKey(string? key)
    {
        try
        {
            key = key?.Trim();
            if (string.IsNullOrEmpty(key)) { File.Delete(KeyFile); return; }
            File.WriteAllBytes(KeyFile, ProtectedData.Protect(Encoding.UTF8.GetBytes(key), null, DataProtectionScope.CurrentUser));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or CryptographicException) { Log("key save failed " + e.GetType().Name); }
    }

    // The ad blocker (see AdBlock): on unless the person turns it off (a file says so).
    string AdblockOffFile => Path.Combine(dataDir, "adblock-off");

    // ---------- updates (see Updater): checked a little after start and twice a day ----------
    string AutoUpdateOffFile => Path.Combine(dataDir, "auto-update-off");
    bool AutoUpdate => !File.Exists(AutoUpdateOffFile);
    Updater.Ready? updateReady;
    string updateState = "idle"; // idle, checking, current, ready, failed
    bool updateTimerOn, updateApplied;
    readonly bool startedInTray = Environment.GetCommandLineArgs().Contains(StartHiddenArg);
#if DEBUG
    // A test copy only checks when given a pretend release (--update-feed FILE), never the real one.
    static readonly string? UpdateFeed = Environment.GetCommandLineArgs().SkipWhile(a => a != "--update-feed").Skip(1).FirstOrDefault();
#else
    const string? UpdateFeed = null;
#endif

    void StartUpdateChecks()
    {
        if (updateTimerOn) return;
        updateTimerOn = true;
#if DEBUG
        if (UpdateFeed == null) return;
#endif
        var timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(20) };
        timer.Tick += async (_, _) =>
        {
            timer.Interval = TimeSpan.FromHours(12);
            await CheckUpdate(byHand: false);
        };
        timer.Start();
    }

    async Task CheckUpdate(bool byHand)
    {
        if (updateState == "checking") return;
#if DEBUG
        if (UpdateFeed == null) { updateState = "failed"; SendUpdate(); return; }
#endif
        updateState = "checking";
        SendUpdate();
        try
        {
            updateReady = await Updater.Check(dataDir, UpdateFeed, Log);
            updateState = updateReady != null ? "ready" : "current";
        }
        catch (Exception e) when (e is HttpRequestException or IOException or TaskCanceledException or JsonException or KeyNotFoundException or InvalidOperationException or UnauthorizedAccessException)
        {
            updateState = "failed";
            Log("update check failed " + e.GetType().Name);
            // (Without internet it's asked again in 12 hours; anything else is worth knowing.)
            if (!NoInternet(e)) NoteProblem("update check failed: " + e.GetType().Name + " " + ((e as HttpRequestException)?.StatusCode?.ToString() ?? e.Message));
        }
        SendUpdate();
        // Started with Windows and nothing playing yet: the quietest moment to update.
        if (updateReady != null && AutoUpdate && !byHand && startedInTray && !IsVisible && !shownPlaying)
        {
            try { updateApplied = Updater.Apply(updateReady, StartHiddenArg); }
            catch (Exception e) when (e is IOException or Win32Exception) { NoteProblem("update start failed: " + e.GetType().Name); }
            if (updateApplied) Quit();
        }
    }

    static bool NoInternet(Exception e) => e is TaskCanceledException || e is HttpRequestException { StatusCode: null };

    void SendUpdate() =>
        Ui.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new
        {
            type = "update",
            version = Updater.Current.ToString(),
            auto = AutoUpdate,
            state = updateState,
            ready = updateReady?.Version.ToString(),
        }));
    Version? adblockVersion;
    bool adblockFetching, adblockNoted;

    async Task ApplyAdblock()
    {
        try
        {
            if (Player.CoreWebView2 is not { } core) return;
            adblockVersion = await AdBlock.Apply(core.Profile, dataDir, !File.Exists(AdblockOffFile));
            Log(adblockVersion != null ? "ad blocker on, " + adblockVersion : "ad blocker off");
        }
        catch (Exception e) { adblockVersion = null; Log("ad blocker failed " + e.GetType().Name); }
    }

    /// <summary>Fetches uBlock Origin Lite the first time, and a newer release once a day; a new one goes in at once.
    /// False: it couldn't, so it's worth another try.</summary>
    async Task<bool> UpdateAdblock()
    {
        if (File.Exists(AdblockOffFile) || adblockFetching) return true;
        adblockFetching = true;
        SendAdblock();
        try { if (await AdBlock.Update(dataDir, Log)) await ApplyAdblock(); return true; }
        catch (Exception e) when (e is HttpRequestException or IOException or JsonException or TaskCanceledException or InvalidDataException or UnauthorizedAccessException or KeyNotFoundException or InvalidOperationException)
        {
            Log("ad blocker update failed " + e.GetType().Name);
            if (!NoInternet(e) && !adblockNoted) { adblockNoted = true; NoteProblem("ad blocker not fetched: " + e.GetType().Name); }
            return false;
        }
        finally { adblockFetching = false; SendAdblock(); }
    }

    void SendAdblock() =>
        Ui.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "adblock", on = !File.Exists(AdblockOffFile), version = adblockVersion?.ToString(), fetching = adblockFetching }));

    // Mistral's and DeepSeek's keys (the same help as Gemini's, in the lyrics view): kept encrypted the same way, never logged.
    static readonly string[] ChatAis = ["mistral", "deepseek"];
    string ChatKeyFile(string ai) => Path.Combine(dataDir, ai + ".key");

    void SaveChatKey(string ai, string? key)
    {
        try
        {
            key = key?.Trim();
            if (string.IsNullOrEmpty(key)) { File.Delete(ChatKeyFile(ai)); return; }
            if (key.Length > 200) return;
            File.WriteAllBytes(ChatKeyFile(ai), ProtectedData.Protect(Encoding.UTF8.GetBytes(key), null, DataProtectionScope.CurrentUser));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or CryptographicException) { Log("key save failed " + e.GetType().Name); }
    }

    void SendChatKey(string ai)
    {
        var key = "";
        try
        {
            if (File.Exists(ChatKeyFile(ai))) key = Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(ChatKeyFile(ai)), null, DataProtectionScope.CurrentUser));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or CryptographicException) { Log("key read failed " + e.GetType().Name); }
        Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = ai + "Key", key }));
    }

    void SendGeminiKey()
    {
        var key = "";
        try
        {
            if (File.Exists(KeyFile)) key = Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(KeyFile), null, DataProtectionScope.CurrentUser));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or CryptographicException) { Log("key read failed " + e.GetType().Name); }
        Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "geminiKey", key }));
    }

    // ---------- tray: closing the window keeps the music playing ----------
    Forms.NotifyIcon MakeTray()
    {
        var menu = new Forms.ContextMenuStrip();
        var open = menu.Items.Add("Open", null, (_, _) => ShowFromTray());
        var miniItem = menu.Items.Add("Mini player", null, (_, _) => OpenMini());
        menu.Items.Add(new Forms.ToolStripSeparator());
        var shuffle = new Forms.ToolStripMenuItem("Shuffle: off", null, (_, _) => SendToPlayer("shuffle"));
        menu.Items.Add(shuffle);
        var repeat = new Forms.ToolStripMenuItem("Repeat: off", null, (_, _) => SendToPlayer("repeat"));
        menu.Items.Add(repeat);
        menu.Items.Add(new Forms.ToolStripSeparator());
        var quit = menu.Items.Add("Quit", null, (_, _) => Quit());
        menu.Opening += (_, _) =>
        {
            // (In telnes' language, as it is when the menu opens.)
            open.Text = Lang.T("Open");
            miniItem.Text = Lang.T("Mini player");
            quit.Text = Lang.T("Quit");
            shuffle.Text = Lang.T((mixOn ? mixShuffled : shuffled) ? "Shuffle: on" : "Shuffle: off");
            repeat.Text = Lang.T(repeatMode switch { "ONE" => "Repeat: this song", "ALL" => "Repeat: this queue", _ => "Repeat: off" });
        };
        using var source = new System.Drawing.Bitmap(Path.Combine(AppContext.BaseDirectory, "ui", "icon.png"));
        using var small = new System.Drawing.Bitmap(source, 32, 32);
        var icon = new Forms.NotifyIcon
        {
            Icon = System.Drawing.Icon.FromHandle(small.GetHicon()),
            Text = "telnes",
            ContextMenuStrip = menu,
            Visible = true,
        };
        icon.MouseClick += (_, e) => { if (e.Button == Forms.MouseButtons.Left) ShowFromTray(); };
        return icon;
    }

    void SendToPlayer(string cmd)
    {
        if (MixTakes(cmd)) return;
        var pauses = Pauses(cmd);
        SendToSource(JsonSerializer.Serialize(new { cmd }));
        if (pauses) DropStarting();
    }

    public void ShowFromTray()
    {
        // Started with --minimized, ShowActivated stayed false; WPF refuses to Show a maximized window
        // that way and the app crashed when opened from the tray after closing it to the tray
        // (2026-12-15/16). Opening it here is meant to take the focus anyway.
        ShowActivated = true;
        trayNote?.Close();
        Show();
        if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal;
        Activate();
    }

    void OnClosing(object? sender, CancelEventArgs e)
    {
        SavePlace();
        if (quitting) return;
        e.Cancel = true;
        var seen = IsVisible;
        Hide();
        if (seen) TellTray();
    }

    // Without Microsoft's WebView2 Runtime there's nothing to show, so say what's missing instead of
    // closing without a word. It can disappear when apps that share it, like Teams, are removed.
    void ExplainMissingWebView2()
    {
        Log("webview2 runtime missing");
#if DEBUG
        if (probeDir != null) { Quit(); return; } // the off-screen test copy never pops up a message
#endif
        var answer = System.Windows.MessageBox.Show(this, Lang.T("WebView2 missing"), "telnes", MessageBoxButton.YesNo, MessageBoxImage.Warning, MessageBoxResult.Yes);
        if (answer == MessageBoxResult.Yes)
            Process.Start(new ProcessStartInfo("https://developer.microsoft.com/microsoft-edge/webview2/") { UseShellExecute = true });
        Quit();
    }

    void Quit()
    {
        // Closing telnes is a moment nothing plays: a downloaded update goes in now (telnes stays closed).
        if (!quitting && !updateApplied && updateReady != null && AutoUpdate)
        {
            try { updateApplied = Updater.Apply(updateReady, null); }
            catch (Exception e) when (e is IOException or System.ComponentModel.Win32Exception) { Log("update start failed " + e.GetType().Name); }
        }
        quitting = true;
        trayNote?.Close();
        ForgetUndo();
        discord?.Dispose();
        SaveVolume();
        ownSound?.Dispose();
        mini?.CloseForGood();
        tray.Visible = false;
        tray.Dispose();
        Close();
        Application.Current.Shutdown();
    }

    // ---------- window size and position ----------
    void RestorePlace()
    {
        try
        {
            var p = JsonSerializer.Deserialize<WindowPlace>(File.ReadAllText(placeFile));
            if (p == null || p.Width < 300 || p.Height < 200) return;
            // Ignore a saved spot that is off every screen (a monitor was unplugged).
            var onScreen = p.Left + 100 > SystemParameters.VirtualScreenLeft
                && p.Top + 40 > SystemParameters.VirtualScreenTop
                && p.Left < SystemParameters.VirtualScreenLeft + SystemParameters.VirtualScreenWidth - 100
                && p.Top < SystemParameters.VirtualScreenTop + SystemParameters.VirtualScreenHeight - 40;
            Width = p.Width;
            Height = p.Height;
            if (onScreen)
            {
                WindowStartupLocation = WindowStartupLocation.Manual;
                Left = p.Left;
                Top = p.Top;
            }
            if (p.Maximized) WindowState = WindowState.Maximized;
        }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException) { }
    }

    void SavePlace()
    {
        try
        {
            var r = fullScreen ? placeBeforeFullScreen : WindowState == WindowState.Normal ? new Rect(Left, Top, Width, Height) : RestoreBounds;
            if (r.IsEmpty) return;
            var p = new WindowPlace(r.Left, r.Top, r.Width, r.Height, fullScreen ? maximizedBeforeFullScreen : WindowState == WindowState.Maximized);
            File.WriteAllText(placeFile, JsonSerializer.Serialize(p));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }

    // ---------- only YouTube Music and Google's sign-in pages stay inside the app ----------
    static string HostOf(string url) => Uri.TryCreate(url, UriKind.Absolute, out var u) ? u.Host : "?";

    static bool Allowed(Uri u)
    {
        if (u.Scheme != Uri.UriSchemeHttps) return false;
        var h = u.Host.ToLowerInvariant();
        return h is "music.youtube.com" or "www.youtube.com" or "accounts.youtube.com" or "consent.youtube.com"
                 or "accounts.google.com" or "consent.google.com" or "gds.google.com"
            || h.StartsWith("accounts.google.");
    }

    void OnPlayerNavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs e)
    {
        if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var u) || u.Scheme == "about") return;
        if (Allowed(u)) { Log("go " + u.Host); return; }
        e.Cancel = true;
        Log("sent to browser " + u.Host);
        OpenInBrowser(u);
    }

    void OnPlayerNewWindowRequested(object? sender, CoreWebView2NewWindowRequestedEventArgs e)
    {
        if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var u)) { e.Handled = true; return; }
        if (Allowed(u)) { e.NewWindow = Player.CoreWebView2; Log("popup kept " + u.Host); return; }
        e.Handled = true;
        Log("popup sent to browser " + u.Host);
        OpenInBrowser(u);
    }

    void OnUiNavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs e)
    {
        if (HostOf(e.Uri) != UiHost) e.Cancel = true;
    }

    static void OpenInBrowser(Uri u)
    {
        if (u.Scheme == Uri.UriSchemeHttps || u.Scheme == Uri.UriSchemeHttp)
            Process.Start(new ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true });
    }

    void OnPermissionRequested(object? sender, CoreWebView2PermissionRequestedEventArgs e)
    {
        Log($"permission {e.PermissionKind} {HostOf(e.Uri)}");
        if (e.PermissionKind is CoreWebView2PermissionKind.Microphone or CoreWebView2PermissionKind.Camera
            or CoreWebView2PermissionKind.Geolocation)
            e.State = CoreWebView2PermissionState.Deny;
    }

    void Log(string line)
    {
        // (The AI's steps are kept anyway, in a small file of their own: counts and states only, never
        // lyrics or titles, so a timing that went nowhere can be looked into.)
        if (!testLog && line.StartsWith("ai", StringComparison.Ordinal))
        {
            try
            {
                var f = Path.Combine(AiTiming.ModelsDir, "ai-log.txt");
                if (File.Exists(f) && new FileInfo(f).Length > 200_000) File.Delete(f);
                File.AppendAllText(f, DateTime.Now.ToString("MM-dd HH:mm:ss ") + line + Environment.NewLine);
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        }
        if (!testLog) return;
        try { File.AppendAllText(logFile, DateTime.Now.ToString("HH:mm:ss ") + line + Environment.NewLine); }
        catch (IOException) { }
    }
}
