using System.Diagnostics;
using System.IO;
using System.Windows;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Windows.Media.Control;

namespace YTMusicDesktop;

// Test build: answers whether sign-in, Premium playback and Windows media controls work in WebView2.
public partial class MainWindow : Window
{
    const string Home = "https://music.youtube.com/";

    // Only runs on the top-level YouTube Music page, never on Google's sign-in pages. It only reads.
    const string Probe = """
        (() => {
          if (window.top !== window || location.origin !== 'https://music.youtube.com') return;
          const send = (o) => window.chrome.webview.postMessage(o);
          navigator.requestMediaKeySystemAccess('com.widevine.alpha', [{
            initDataTypes: ['cenc'],
            audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"' }],
          }]).then(() => send({ widevine: true }), (e) => send({ widevine: false, why: e.name }));
          setInterval(() => {
            const m = navigator.mediaSession.metadata, v = document.querySelector('video');
            send({
              title: m ? m.title : '', artist: m ? m.artist : '', album: m ? m.album : '',
              art: !!(m && m.artwork && m.artwork.length),
              state: navigator.mediaSession.playbackState,
              pos: v ? v.currentTime : -1, dur: v ? v.duration : -1, paused: v ? v.paused : true,
            });
          }, 5000);
        })();
        """;

    readonly string dataDir = System.IO.Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "YTMusicDesktop");
    readonly string logFile;
    GlobalSystemMediaTransportControlsSessionManager? media;

    public MainWindow()
    {
        InitializeComponent();
        Directory.CreateDirectory(dataDir);
        logFile = System.IO.Path.Combine(dataDir, "test-log.txt");
        File.WriteAllText(logFile, "");
        Loaded += async (_, _) => await Start();
    }

    async Task Start()
    {
        var env = await CoreWebView2Environment.CreateAsync(null, System.IO.Path.Combine(dataDir, "WebView2"));
        await Web.EnsureCoreWebView2Async(env);
        var core = Web.CoreWebView2;
        Log("webview2 " + env.BrowserVersionString);

        core.Settings.AreHostObjectsAllowed = false;
        core.Settings.AreDevToolsEnabled = false;
        core.Settings.IsPasswordAutosaveEnabled = false;
        core.Settings.IsGeneralAutofillEnabled = false;

        core.NavigationStarting += OnNavigationStarting;
        core.NavigationCompleted += (_, e) => Log($"loaded {HostOf(core.Source)} ok={e.IsSuccess} status={e.HttpStatusCode}");
        core.NewWindowRequested += OnNewWindowRequested;
        core.DownloadStarting += (_, e) => { e.Cancel = true; Log("download blocked"); };
        core.PermissionRequested += OnPermissionRequested;
        core.WebMessageReceived += OnWebMessage;
        await core.AddScriptToExecuteOnDocumentCreatedAsync(Probe);

        media = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
        var timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(5) };
        timer.Tick += async (_, _) => await LogMediaSessions();
        timer.Start();

        core.Navigate(Home);
    }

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
            var sessions = media.GetSessions();
            Log($"windows sessions={sessions.Count} current={media.GetCurrentSession()?.SourceAppUserModelId ?? "none"}");
            foreach (var s in sessions)
            {
                var p = await s.TryGetMediaPropertiesAsync();
                var t = s.GetTimelineProperties();
                Log($"  {s.SourceAppUserModelId} | {s.GetPlaybackInfo().PlaybackStatus} | {p.Title} | {p.Artist} | art={p.Thumbnail != null} | {t.Position.TotalSeconds:0.0}/{t.EndTime.TotalSeconds:0.0}");
            }
        }
        catch (Exception ex) { Log("windows sessions failed: " + ex.GetType().Name); }
    }

    void Log(string line)
    {
        try { File.AppendAllText(logFile, DateTime.Now.ToString("HH:mm:ss ") + line + Environment.NewLine); }
        catch (IOException) { }
    }
}
