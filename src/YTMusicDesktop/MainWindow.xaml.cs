using System.ComponentModel;
using System.Diagnostics;
using System.IO;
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
    readonly string dataDir = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "YTMusicDesktop");
    readonly string logFile, placeFile;
    readonly Forms.NotifyIcon tray;
    bool quitting, uiReady, signedIn, hasSong, keysHeld, pageOpen = true;
    GlobalSystemMediaTransportControlsSessionManager? media;
    string lastSessionLine = "";
    int audioBatches;
    CoreWebView2Environment? environment;
    MiniWindow? mini;
    string lastState = "", lastLine = "", repeatMode = "NONE";
    DiscordPresence? discord;
    record DiscordSettings(bool Enabled, string AppId);
    DiscordSettings discordSettings = new(false, "");
    DateTime lastStateLog = DateTime.MinValue;

    public MainWindow(bool testLog)
    {
        this.testLog = testLog;
        InitializeComponent();
        Directory.CreateDirectory(dataDir);
        logFile = Path.Combine(dataDir, "test-log.txt");
        placeFile = Path.Combine(dataDir, "window.json");
        if (testLog) File.WriteAllText(logFile, "");
        RestorePlace();
        Icon = BitmapFrame.Create(new Uri(Path.Combine(AppContext.BaseDirectory, "ui", "icon.png")));
        tray = MakeTray();
        SourceInitialized += (_, _) => DarkTitleBar();
        Closing += OnClosing;
        PreviewKeyDown += OnPreviewKey;
        Loaded += async (_, _) => await Start();
    }

    async Task Start()
    {
        // The page starts songs because of clicks made in the interface, which it cannot see.
        // The app reports to Windows' media controls itself (see StartMediaControls), not the page.
        var options = new CoreWebView2EnvironmentOptions(
            "--autoplay-policy=no-user-gesture-required --disable-features=HardwareMediaKeyHandling"
            + " --disable-background-timer-throttling --disable-renderer-backgrounding");
        var env = environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(dataDir, "WebView2"), options);
        await Player.EnsureCoreWebView2Async(env);
        await Ui.EnsureCoreWebView2Async(env);
        Log("webview2 " + env.BrowserVersionString);

        foreach (var core in new[] { Player.CoreWebView2, Ui.CoreWebView2 })
        {
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;
            core.DownloadStarting += (_, e) => { e.Cancel = true; Log("download blocked"); };
        }

        var player = Player.CoreWebView2;
        player.NavigationStarting += OnPlayerNavigationStarting;
        player.NewWindowRequested += OnPlayerNewWindowRequested;
        player.PermissionRequested += OnPermissionRequested;
        player.WebMessageReceived += OnPlayerMessage;
        await player.AddScriptToExecuteOnDocumentCreatedAsync(
            File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "bridge", "player-bridge.js")));

        var ui = Ui.CoreWebView2;
        ui.Settings.AreDefaultContextMenusEnabled = false;
        ui.Settings.AreBrowserAcceleratorKeysEnabled = false;
        ui.SetVirtualHostNameToFolderMapping(UiHost, Path.Combine(AppContext.BaseDirectory, "ui"),
            CoreWebView2HostResourceAccessKind.DenyCors);
        ui.NavigationStarting += OnUiNavigationStarting;
        ui.NewWindowRequested += (_, e) => e.Handled = true;
        ui.WebMessageReceived += OnUiMessage;

        ui.Navigate($"https://{UiHost}/index.html");
        player.Navigate(Home);
        ShowPage(true);

        StartMediaControls();
        StartDiscord();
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
                Player.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd }));
            });
        };
        controls.PlaybackPositionChangeRequested += (_, e) =>
        {
            var value = e.RequestedPlaybackPosition.TotalSeconds;
            Dispatcher.BeginInvoke(() => Player.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd = "seek", value })));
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
            var d = controls.DisplayUpdater;
            d.Type = MediaPlaybackType.Music;
            d.MusicProperties.Title = title;
            d.MusicProperties.Artist = artist;
            d.MusicProperties.AlbumTitle = album;
            d.Thumbnail = Uri.TryCreate(art, UriKind.Absolute, out var u) && u.Scheme == Uri.UriSchemeHttps
                ? RandomAccessStreamReference.CreateFromUri(u) : null;
            d.Update();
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
            Player.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd }));
            handled = true;
        }
        return IntPtr.Zero;
    }

    // ---------- which view is on screen ----------
    void ShowPage(bool open)
    {
        pageOpen = open;
        // Sign-in needs the page; without an account there is nothing for the interface to show.
        var mustSignIn = !signedIn;
        PageBack.Visibility = open && !mustSignIn ? Visibility.Visible : Visibility.Collapsed;
        // The page moves off-screen rather than being hidden, so it keeps running like a visible page.
        if (open)
        {
            Player.ClearValue(WidthProperty);
            Player.HorizontalAlignment = HorizontalAlignment.Stretch;
            Player.Margin = new Thickness(0);
        }
        else
        {
            var width = Math.Max(ActualWidth, 800);
            Player.Width = width;
            Player.HorizontalAlignment = HorizontalAlignment.Left;
            Player.Margin = new Thickness(-(width + 200), 0, 0, 0);
        }
        Ui.Visibility = open ? Visibility.Hidden : Visibility.Visible;
        // Keys must reach what's on screen, not the page that just moved away.
        if (!open) Ui.Focus();
    }

    void OnBackClick(object sender, RoutedEventArgs e) => ShowPage(false);

    // Esc on the official page returns to the interface; while signing in there's nothing to return to.
    void OnPreviewKey(object sender, KeyEventArgs e)
    {
        if (e.Key != Key.Escape || !pageOpen || !signedIn) return;
        e.Handled = true;
        ShowPage(false);
    }

    // ---------- messages between the two views ----------
    void OnPlayerMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (HostOf(e.Source) != "music.youtube.com") return;
        var json = e.WebMessageAsJson;
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        var type = root.TryGetProperty("type", out var t) ? t.GetString() : null;

        if (type == "state")
        {
            var now = root.GetProperty("signedIn").GetBoolean();
            if (now != signedIn)
            {
                Log("signedIn " + now);
                signedIn = now;
                ShowPage(!signedIn);
            }
            if (testLog && (DateTime.UtcNow - lastStateLog).TotalSeconds >= 5)
            {
                lastStateLog = DateTime.UtcNow;
                Log("state " + json);
            }
            hasSong = root.GetProperty("title").GetString() is { Length: > 0 };
            UpdateMediaControls(root);
            lastState = json;
            mini?.Post(json);
            repeatMode = root.TryGetProperty("repeat", out var rm) ? rm.GetString() ?? "NONE" : "NONE";
            discord?.SetSong(new DiscordPresence.Song(
                root.GetProperty("title").GetString() ?? "", root.GetProperty("artist").GetString() ?? "",
                root.GetProperty("album").GetString() ?? "", root.GetProperty("art").GetString() ?? "",
                root.GetProperty("playing").GetBoolean(), root.GetProperty("pos").GetDouble(), root.GetProperty("dur").GetDouble()));
        }
        else if (type == "queue")
        {
            Log("queue length " + root.GetProperty("items").GetArrayLength());
        }
        else if (type == "data")
        {
            var shelves = root.GetProperty("shelves");
            Log($"data ok={root.GetProperty("ok").GetBoolean()} shelves={shelves.GetArrayLength()} items={shelves.EnumerateArray().Sum(x => x.GetProperty("items").GetArrayLength())}");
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
            return;
        }
        else if (type == "error")
        {
            Log("command failed " + json);
            return;
        }
        else return;

        if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(json);
    }

    void OnUiMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (HostOf(e.Source) != UiHost) return;
        using var doc = JsonDocument.Parse(e.WebMessageAsJson);
        var root = doc.RootElement;
        var cmd = root.TryGetProperty("cmd", out var c) ? c.GetString() : null;
        var value = root.TryGetProperty("value", out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDouble() : 0;
        var id = root.TryGetProperty("id", out var i) && i.ValueKind == JsonValueKind.String ? i.GetString() : null;

        switch (cmd)
        {
            case "ready":
                uiReady = true;
                SendGeminiKey();
                SendStartup();
                SendDiscord();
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
            case "openDiscordPortal":
                Process.Start(new ProcessStartInfo("https://discord.com/developers/applications") { UseShellExecute = true });
                return;
            case "setStartup":
                SetStartup(value != 0);
                SendStartup();
                return;
            case "setKey":
                SaveGeminiKey(id);
                SendGeminiKey();
                return;
            case "showPage":
                ShowPage(true);
                return;
            case "log":
                Log(id ?? "");
                return;
            case "toggle" or "next" or "prev" or "like" or "seek" or "volume" or "jump" or "fetch" or "play" or "shuffle" or "repeat" or "audio" or "act":
                Log("cmd " + cmd);
                // Only these fields ever reach the page.
                Player.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd, value, id }));
                return;
        }
    }

    // ---------- mini player ----------
    void OpenMini()
    {
        if (environment == null) return;
        mini ??= new MiniWindow(environment, dataDir, UiHost, OnMiniMessage);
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
            case "toggle" or "next" or "prev" or "seek":
                Log("mini cmd " + cmd);
                Player.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd, value, id = (string?)null }));
                return;
        }
    }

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
        await ui.ExecuteScriptAsync("document.getElementById('q').value='Clean Bandit'; runSearch(); showView('library');");
        await Task.Delay(3500);
        await ui.ExecuteScriptAsync("document.querySelector('#libPlaylists .grid .card').click();");
        await Task.Delay(3500);
        WindowState = WindowState.Normal;
        foreach (var (w, h, size) in new[] { (1600, 950, "wide"), (1100, 720, "normal") })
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

    void StartDiscord()
    {
        try { discordSettings = JsonSerializer.Deserialize<DiscordSettings>(File.ReadAllText(DiscordFile)) ?? discordSettings; }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException) { }
        discord = new DiscordPresence((_) => Dispatcher.BeginInvoke(SendDiscord));
        discord.Configure(discordSettings.Enabled, discordSettings.AppId);
    }

    void SaveDiscord(string? json)
    {
        if (string.IsNullOrEmpty(json)) return;
        using var doc = JsonDocument.Parse(json);
        var enabled = doc.RootElement.GetProperty("enabled").GetBoolean();
        var appId = (doc.RootElement.GetProperty("appId").GetString() ?? "").Trim();
        // Application IDs are long numbers. Anything else would only be refused by Discord.
        if (appId.Length > 0 && !(appId.Length is >= 15 and <= 25 && appId.All(char.IsAsciiDigit))) appId = discordSettings.AppId;
        discordSettings = new DiscordSettings(enabled, appId);
        try { File.WriteAllText(DiscordFile, JsonSerializer.Serialize(discordSettings)); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { Log("discord save failed " + e.GetType().Name); }
        discord?.Configure(enabled, appId);
    }

    void SendDiscord()
    {
        if (!uiReady) return;
        Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new
        {
            type = "discord", enabled = discordSettings.Enabled, appId = discordSettings.AppId, status = discord?.Status ?? "",
        }));
    }

    // ---------- Start with Windows (off unless turned on in Settings) ----------
    public const string StartHiddenArg = "--tray";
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
        menu.Items.Add("Open", null, (_, _) => ShowFromTray());
        menu.Items.Add("Mini player", null, (_, _) => OpenMini());
        menu.Items.Add(new Forms.ToolStripSeparator());
        menu.Items.Add("Shuffle queue", null, (_, _) => SendToPlayer("shuffle"));
        var repeat = new Forms.ToolStripMenuItem("Repeat: off", null, (_, _) => SendToPlayer("repeat"));
        menu.Items.Add(repeat);
        menu.Items.Add(new Forms.ToolStripSeparator());
        menu.Opening += (_, _) => repeat.Text = repeatMode switch { "ONE" => "Repeat: this song", "ALL" => "Repeat: this queue", _ => "Repeat: off" };
        menu.Items.Add("Quit", null, (_, _) => Quit());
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

    void SendToPlayer(string cmd) => Player.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd }));

    public void ShowFromTray()
    {
        Show();
        if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal;
        Activate();
    }

    void OnClosing(object? sender, CancelEventArgs e)
    {
        SavePlace();
        if (quitting) return;
        e.Cancel = true;
        Hide();
    }

    void Quit()
    {
        quitting = true;
        discord?.Dispose();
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
            var r = WindowState == WindowState.Normal ? new Rect(Left, Top, Width, Height) : RestoreBounds;
            if (r.IsEmpty) return;
            var p = new WindowPlace(r.Left, r.Top, r.Width, r.Height, WindowState == WindowState.Maximized);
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
        if (!testLog) return;
        try { File.AppendAllText(logFile, DateTime.Now.ToString("HH:mm:ss ") + line + Environment.NewLine); }
        catch (IOException) { }
    }
}
