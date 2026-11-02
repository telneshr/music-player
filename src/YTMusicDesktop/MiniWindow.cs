using System.ComponentModel;
using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace YTMusicDesktop;

// The small always-on-top player. It shows what the main window sends it and asks the main window
// to do things; closing it only hides it, and the music keeps playing.
public sealed class MiniWindow : Window
{
    record Place(double Left, double Top, double Width, double Height);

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
        Title = "telnes";
        WindowStyle = WindowStyle.ToolWindow;
        Topmost = true;
        ShowInTaskbar = false;
        MinWidth = 280;
        MinHeight = 190;
        Width = 360;
        Height = 240;
        Background = new SolidColorBrush(Color.FromRgb(0x12, 0x12, 0x12));
        Content = web;
        RestorePlace();
        SourceInitialized += (_, _) => MainWindow.DarkTitleBar(new WindowInteropHelper(this).Handle);
        Loaded += async (_, _) => await Start();
        Closing += (_, e) => { SavePlace(); e.Cancel = !closingForGood; if (e.Cancel) Hide(); };
    }

    bool closingForGood;
    public void CloseForGood() { closingForGood = true; Close(); }

    async Task Start()
    {
        await web.EnsureCoreWebView2Async(environment);
        var core = web.CoreWebView2;
        core.Settings.AreHostObjectsAllowed = false;
        core.Settings.AreDevToolsEnabled = false;
        core.Settings.AreDefaultContextMenusEnabled = false;
        core.Settings.AreBrowserAcceleratorKeysEnabled = false;
        core.Settings.IsPasswordAutosaveEnabled = false;
        core.Settings.IsGeneralAutofillEnabled = false;
        core.SetVirtualHostNameToFolderMapping(uiHost, Path.Combine(AppContext.BaseDirectory, "ui"), CoreWebView2HostResourceAccessKind.DenyCors);
        core.NavigationStarting += (_, e) => { if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var u) || u.Host != uiHost) e.Cancel = true; };
        core.NewWindowRequested += (_, e) => e.Handled = true;
        core.DownloadStarting += (_, e) => e.Cancel = true;
        core.WebMessageReceived += (_, e) => onMessage(e);
        core.Navigate($"https://{uiHost}/mini.html");
    }

    public void Post(string json) => web.CoreWebView2?.PostWebMessageAsJson(json);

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
            if (p == null || p.Width < MinWidth || p.Height < MinHeight) return;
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
        try { File.WriteAllText(placeFile, JsonSerializer.Serialize(new Place(Left, Top, Width, Height))); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }
}
