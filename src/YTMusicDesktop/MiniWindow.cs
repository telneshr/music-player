using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Shell;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace YTMusicDesktop;

// The small always-on-top player. It shows what the main window sends it and asks the main window
// to do things; closing it only hides it, and the music keeps playing.
public sealed class MiniWindow : Window
{
    record Place(double Left, double Top, double Width, double Height, double Size = 1);

    readonly WebView2 web = new();
    readonly CoreWebView2Environment environment;
    readonly string placeFile, uiHost;
    readonly Action<CoreWebView2WebMessageReceivedEventArgs> onMessage;

    public MiniWindow(CoreWebView2Environment environment, string dataDir, string uiHost, Action<CoreWebView2WebMessageReceivedEventArgs> onMessage)
    {
        this.environment = environment;
        this.uiHost = uiHost;
        this.onMessage = onMessage;
        placeFile = Path.Combine(dataDir, "mini.json");
        Title = "";
        WindowStyle = WindowStyle.None;
        // No title bar. The thin frame around the page is what the mouse resizes the window by.
        WindowChrome.SetWindowChrome(this, new WindowChrome
        {
            CaptionHeight = 0, ResizeBorderThickness = new Thickness(6),
            GlassFrameThickness = new Thickness(0), UseAeroCaptionButtons = false,
        });
        web.Margin = new Thickness(5);
        Topmost = true;
        ShowInTaskbar = false;
        MinWidth = LeastWidth;
        MinHeight = LeastHeight;
        Width = 360;
        Height = 240;
        Background = new SolidColorBrush(Color.FromRgb(0x12, 0x12, 0x12));
        Content = web;
        RestorePlace();
        SourceInitialized += (_, _) =>
        {
            var hwnd = new WindowInteropHelper(this).Handle;
            MainWindow.DarkTitleBar(hwnd);
            int round = 2; // Windows 11's rounded corners
            DwmSetWindowAttribute(hwnd, 33, ref round, sizeof(int));
        };
        Loaded += async (_, _) => await Start();
        Closing += (_, e) => { SavePlace(); e.Cancel = !closingForGood; if (e.Cancel) Hide(); };
    }

    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);
    [DllImport("user32.dll")] static extern bool ReleaseCapture();
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam);

    /// <summary>The mouse went down on an empty part of the page: move the window with it.</summary>
    public void StartDrag()
    {
        const int WM_NCLBUTTONDOWN = 0xA1, HTCAPTION = 2;
        ReleaseCapture();
        SendMessage(new WindowInteropHelper(this).Handle, WM_NCLBUTTONDOWN, HTCAPTION, IntPtr.Zero);
    }

    const double LeastWidth = 280, LeastHeight = 190;
    double size = 1;

    /// <summary>Drawn as large as the interface (UiZoom.cs): the page by the browser's zoom, and the window with it,
    /// from its corner nearest the screen's.</summary>
    public void SetSize(double to)
    {
        web.ZoomFactor = to;
        if (to == size) return;
        double was = size, w = Width * to / was, h = Height * to / was;
        var area = SystemParameters.WorkArea;
        // (On another screen than the main one there's nothing to measure the corner by: it stays where it is.)
        var onMain = area.Contains(new Point(Left + Width / 2, Top + Height / 2));
        if (onMain && Left + Width / 2 > area.Left + area.Width / 2) Left += Width - w;
        if (onMain && Top + Height / 2 > area.Top + area.Height / 2) Top += Height - h;
        size = to;
        MinWidth = 0; MinHeight = 0;
        Width = w; Height = h;
        MinWidth = LeastWidth * to; MinHeight = LeastHeight * to;
    }

    bool closingForGood;
    public void CloseForGood() { closingForGood = true; web.Dispose(); Close(); }

    async Task Start()
    {
        await web.EnsureCoreWebView2Async(environment);
        var core = web.CoreWebView2;
        core.Settings.AreHostObjectsAllowed = false;
        core.Settings.AreDevToolsEnabled = false;
        core.Settings.AreDefaultContextMenusEnabled = false;
        core.Settings.AreBrowserAcceleratorKeysEnabled = false;
        core.Settings.IsZoomControlEnabled = false; // (its size goes with the interface: SetSize)
        core.Settings.IsPasswordAutosaveEnabled = false;
        core.Settings.IsGeneralAutofillEnabled = false;
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.IsReputationCheckingRequired = false; // (it shares the interface's browser: see StartUi)
        core.SetVirtualHostNameToFolderMapping(uiHost, Path.Combine(AppContext.BaseDirectory, "ui"), CoreWebView2HostResourceAccessKind.DenyCors);
        core.NavigationStarting += (_, e) => { if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var u) || u.Host != uiHost) e.Cancel = true; };
        core.NewWindowRequested += (_, e) => e.Handled = true;
        core.DownloadStarting += (_, e) => e.Cancel = true;
        core.WebMessageReceived += (_, e) => onMessage(e);
        core.Navigate($"https://{uiHost}/mini.html");
    }

    public void Post(string json) => web.CoreWebView2?.PostWebMessageAsJson(json);

    public void ShowQuietly()
    {
        ShowActivated = false;
        Show();
    }

    public void Open()
    {
        Show();
        Activate();
    }

    void RestorePlace()
    {
        WindowStartupLocation = WindowStartupLocation.Manual;
        var area = SystemParameters.WorkArea;
        Left = area.Right - Width - 24;
        Top = area.Bottom - Height - 24;
        try
        {
            var p = JsonSerializer.Deserialize<Place>(File.ReadAllText(placeFile));
            if (p == null) return;
            if (p.Size is > .5 and < 10) size = p.Size; // (the size it was drawn at then)
            MinWidth = LeastWidth * size; MinHeight = LeastHeight * size;
            if (p.Width < MinWidth || p.Height < MinHeight) { Width = 360 * size; Height = 240 * size; return; }
            Width = p.Width;
            Height = p.Height;
            // Ignore a saved spot that is off every screen (a monitor was unplugged).
            if (p.Left + 100 > SystemParameters.VirtualScreenLeft && p.Top + 40 > SystemParameters.VirtualScreenTop
                && p.Left < SystemParameters.VirtualScreenLeft + SystemParameters.VirtualScreenWidth - 100
                && p.Top < SystemParameters.VirtualScreenTop + SystemParameters.VirtualScreenHeight - 40)
            {
                Left = p.Left;
                Top = p.Top;
            }
        }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException) { }
    }

    void SavePlace()
    {
        try { File.WriteAllText(placeFile, JsonSerializer.Serialize(new Place(Left, Top, Width, Height, size))); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }
}
