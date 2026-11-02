using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Windows.Media.Control;
using Forms = System.Windows.Forms;

namespace YTMusicDesktop;

public partial class MainWindow : Window
{
    const string Home = "https://music.youtube.com/";

    // --test-log only. Runs on the top-level YouTube Music page, never on Google's sign-in pages. It only reads.
    const string Probe = """
        (() => {
          if (window.top !== window || location.origin !== 'https://music.youtube.com') return;
          const send = (o) => window.chrome.webview.postMessage(o);
          setInterval(() => {
            const m = navigator.mediaSession.metadata, v = document.querySelector('video');
            send({
              title: m ? m.title : '', artist: m ? m.artist : '',
              state: navigator.mediaSession.playbackState,
              pos: v ? v.currentTime : -1, dur: v ? v.duration : -1, paused: v ? v.paused : true,
            });
          }, 5000);
        })();
        """;

    record WindowPlace(double Left, double Top, double Width, double Height, bool Maximized);

    readonly bool testLog;
    readonly string dataDir = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "YTMusicDesktop");
    readonly string logFile, placeFile;
    readonly Forms.NotifyIcon tray;
    GlobalSystemMediaTransportControlsSessionManager? media;
    bool quitting;

    public MainWindow(bool testLog)
    {
        this.testLog = testLog;
        InitializeComponent();
        Directory.CreateDirectory(dataDir);
        logFile = Path.Combine(dataDir, "test-log.txt");
        placeFile = Path.Combine(dataDir, "window.json");
        if (testLog) File.WriteAllText(logFile, "");
        RestorePlace();
        tray = MakeTray();
        Closing += OnClosing;
        Loaded += async (_, _) => await Start();
    }

    async Task Start()
    {
        var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(dataDir, "WebView2"));
        await Web.EnsureCoreWebView2Async(env);
        var core = Web.CoreWebView2;
        Log("webview2 " + env.BrowserVersionString);

        core.Settings.AreHostObjectsAllowed = false;
        core.Settings.AreDevToolsEnabled = false;
        core.Settings.IsPasswordAutosaveEnabled = false;
        core.Settings.IsGeneralAutofillEnabled = false;

        core.NavigationStarting += OnNavigationStarting;
        core.NewWindowRequested += OnNewWindowRequested;
        core.DownloadStarting += (_, e) => { e.Cancel = true; Log("download blocked"); };
        core.PermissionRequested += OnPermissionRequested;
        core.DocumentTitleChanged += (_, _) => UpdateTitle(core.DocumentTitle);

        if (testLog)
        {
            core.WebMessageReceived += OnWebMessage;
            await core.AddScriptToExecuteOnDocumentCreatedAsync(Probe);
            media = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
            var timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(5) };
            timer.Tick += async (_, _) => await LogMediaSessions();
            timer.Start();
        }

        core.Navigate(Home);
    }

    void UpdateTitle(string title)
    {
        Title = string.IsNullOrWhiteSpace(title) ? "YouTube Music" : title;
        // A tray tooltip can hold at most 127 characters.
        tray.Text = Title.Length > 127 ? Title[..127] : Title;
    }

    // ---------- tray: closing the window keeps the music playing ----------
    Forms.NotifyIcon MakeTray()
    {
        var menu = new Forms.ContextMenuStrip();
        menu.Items.Add("Open", null, (_, _) => ShowFromTray());
        menu.Items.Add("Quit", null, (_, _) => Quit());
        var icon = new Forms.NotifyIcon
        {
            Icon = System.Drawing.SystemIcons.Application,
            Text = "YouTube Music",
            ContextMenuStrip = menu,
            Visible = true,
        };
        icon.MouseClick += (_, e) => { if (e.Button == Forms.MouseButtons.Left) ShowFromTray(); };
        return icon;
    }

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

    void OnNavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs e)
    {
        if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var u) || u.Scheme == "about") return;
        if (Allowed(u)) { Log("go " + u.Host); return; }
        e.Cancel = true;
        Log("sent to browser " + u.Host);
        OpenInBrowser(u);
    }

    void OnNewWindowRequested(object? sender, CoreWebView2NewWindowRequestedEventArgs e)
    {
        if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var u)) { e.Handled = true; return; }
        if (Allowed(u)) { e.NewWindow = Web.CoreWebView2; Log("popup kept " + u.Host); return; }
        e.Handled = true;
        Log("popup sent to browser " + u.Host);
        OpenInBrowser(u);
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

    // ---------- --test-log: what the page and Windows each report ----------
    void OnWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (HostOf(e.Source) != "music.youtube.com") return;
        Log("page " + e.WebMessageAsJson);
    }

    async Task LogMediaSessions()
    {
        if (media == null) return;
        try
        {
            foreach (var s in media.GetSessions())
            {
                if (!s.SourceAppUserModelId.Contains("webview", StringComparison.OrdinalIgnoreCase)) continue;
                var p = await s.TryGetMediaPropertiesAsync();
                var t = s.GetTimelineProperties();
                Log($"windows {s.SourceAppUserModelId} | {s.GetPlaybackInfo().PlaybackStatus} | {p.Title} | {p.Artist} | {t.Position.TotalSeconds:0.0}/{t.EndTime.TotalSeconds:0.0}");
            }
        }
        catch (Exception ex) { Log("windows sessions failed: " + ex.GetType().Name); }
    }

    void Log(string line)
    {
        if (!testLog) return;
        try { File.AppendAllText(logFile, DateTime.Now.ToString("HH:mm:ss ") + line + Environment.NewLine); }
        catch (IOException) { }
    }
}
