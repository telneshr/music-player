using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;

namespace TelnesSetup;

public partial class MainWindow : Window
{
    readonly string exe, target;
    readonly bool test, updating, uninstalling;
    readonly Payload? payload;
    readonly string? installed;
    bool busy;
    const int DotCount = 24;

    public MainWindow(string exe, string target)
    {
        InitializeComponent();
        this.exe = exe;
        this.target = target;
        test = App.Arg("--target") != null;
        updating = App.Has("--update");
        uninstalling = App.Has("--uninstall");
        try { payload = Payload.Find(exe, App.Arg("--payload")); }
        catch (Exception e) when (e is IOException or InvalidDataException) { payload = null; }
        installed = Installer.InstalledVersion(target);
        MakeDots();

        var c = Installer.Current(test);
        optDesktop.IsChecked = c.DesktopShortcut;
        optStartup.IsChecked = c.StartWithWindows;
        optUpdate.IsChecked = c.AutoUpdate;
        whereText.Text = $"Installs to {target}, for you only. No administrator rights needed. "
            + "Your sign-in and settings are kept.";
        removeBtn.Visibility = installed != null ? Visibility.Visible : Visibility.Collapsed;

        var version = payload?.Version;
        if (installed == null) heading.Text = "Install telnes";
        else if (version != null && IsNewer(version, installed)) { heading.Text = "Update telnes"; installBtn.Content = "Update"; }
        else { heading.Text = "Reinstall telnes"; installBtn.Content = "Reinstall"; }
        subheading.Text = installed == null
            ? "A music player for YouTube Music, with lyrics timed word by word." + (version != null ? $" Version {version}." : "")
            : $"You have version {installed}." + (version != null ? $" This is version {version}." : "");
        CheckWebView2();
        CheckRunning();
        Activated += (_, _) => { if (!busy && welcome.Visibility == Visibility.Visible) CheckRunning(); };

        Loaded += async (_, _) =>
        {
            if (App.Arg("--shot") is string shot) { await Shot(shot); return; }
            if (uninstalling)
            {
                if (App.Has("--quiet")) await Remove(keepData: true);
                else Show(remove);
            }
            else if (payload == null) Fail("This setup file is incomplete", "Download telnes again from its GitHub page and run the new file.", retry: false);
            else if (updating) await Install();
        };
    }

    static bool IsNewer(string a, string b) => Version.TryParse(a, out var x) && Version.TryParse(b, out var y) && x > y;

    // ---------- the pages ----------
    void Show(FrameworkElement page)
    {
        foreach (var p in new FrameworkElement[] { welcome, working, finished, remove })
            p.Visibility = p == page ? Visibility.Visible : Visibility.Collapsed;
    }

    void CheckWebView2()
    {
        var v = WebView2.InstalledVersion();
        var ok = v != null;
        wvDot.Fill = (Brush)FindResource(ok ? "Success" : "Warn");
        wvTick.Visibility = ok ? Visibility.Visible : Visibility.Collapsed;
        wvBang.Visibility = ok ? Visibility.Collapsed : Visibility.Visible;
        wvDesc.Text = ok
            ? $"Installed (version {v}). telnes uses it to show its window."
            : "Not installed. telnes needs it to show its window.";
        wvInstallRow.Visibility = ok ? Visibility.Collapsed : Visibility.Visible;
    }

    void CheckRunning()
    {
        var running = Installer.TelnesRunning(target, test);
        runningNote.Visibility = running && !updating ? Visibility.Visible : Visibility.Collapsed;
        if (installBtn.Content is string s && !s.StartsWith("Close"))
            installBtn.Tag = s;
        installBtn.Content = running ? "Close telnes and " + ((string)installBtn.Tag).ToLowerInvariant() : (string)installBtn.Tag;
    }

    void OnCheckWebView2(object sender, RoutedEventArgs e) => CheckWebView2();
    void OnMinimize(object sender, RoutedEventArgs e) => WindowState = WindowState.Minimized;
    void OnClose(object sender, RoutedEventArgs e) => Close();
    void OnShowRemove(object sender, RoutedEventArgs e) => Show(remove);
    void OnRemoveCancel(object sender, RoutedEventArgs e) { if (uninstalling) Close(); else Show(welcome); }
    async void OnInstall(object sender, RoutedEventArgs e) => await Install();
    async void OnRemove(object sender, RoutedEventArgs e) => await Remove(keepData: removeData.IsChecked != true);

    protected override void OnClosing(System.ComponentModel.CancelEventArgs e)
    {
        if (busy) e.Cancel = true; // (never half-installed)
        base.OnClosing(e);
    }

    // ---------- installing ----------
    async Task Install()
    {
        if (payload == null) return;
        var choices = new Choices
        {
            DesktopShortcut = optDesktop.IsChecked == true,
            StartWithWindows = optStartup.IsChecked == true,
            AutoUpdate = optUpdate.IsChecked == true,
        };
        var wantWebView2 = wvInstallRow.Visibility == Visibility.Visible && wvInstall.IsChecked == true;
        var word = updating || (installed != null && payload.Version != null && IsNewer(payload.Version, installed)) ? "Updating" : "Installing";
        workTitle.Text = $"{word} telnes";
        Show(working);
        busy = true;
        closeX.IsEnabled = false;
        string? webView2Problem = null;
        try
        {
            if (wantWebView2)
            {
                try
                {
                    SetProgress(0, "Getting WebView2");
                    var v = await WebView2.Install(s => Dispatcher.Invoke(() => SetProgress(0.02, s)), CancellationToken.None);
                    if (v == null) webView2Problem = "WebView2 didn't install.";
                }
                catch (Exception ex) when (ex is System.Net.Http.HttpRequestException or IOException or TaskCanceledException or System.ComponentModel.Win32Exception)
                {
                    webView2Problem = "WebView2 couldn't be downloaded. Check the internet connection.";
                }
            }
            var start = wantWebView2 ? 0.15 : 0;
            await Task.Run(() => Installer.Install(payload, target, choices, test, exe,
                (share, what) => Dispatcher.BeginInvoke(new Action(() => SetProgress(start + (1 - start) * share, what)))));
        }
        catch (Exception ex)
        {
            busy = false;
            closeX.IsEnabled = true;
            Fail(word == "Updating" ? "telnes couldn't be updated" : "telnes couldn't be installed",
                Explain(ex) + " Nothing was changed: the telnes you had still works.", retry: true);
            return;
        }
        busy = false;
        closeX.IsEnabled = true;

        if (updating)
        {
            // Straight back to the music player, as it was.
            var then = App.Arg("--then");
            if (then != "none") StartTelnes(then);
            Close();
            return;
        }
        Show(finished);
        SetDone(ok: true);
        doneTitle.Text = word == "Updating" ? "telnes is up to date" : "telnes is installed";
        doneDesc.Text = webView2Problem != null
            ? webView2Problem + " Run setup again later, or get it from Microsoft's WebView2 page."
            : "You'll find it in the Start menu" + (choices.DesktopShortcut ? " and on your desktop." : ".");
        doneMain.Content = "Open telnes";
        doneMain.Tag = "open";
    }

    static string Explain(Exception ex) => ex switch
    {
        UnauthorizedAccessException => "A file of telnes was still in use.",
        IOException => "A file couldn't be written: " + ex.Message,
        _ => ex.Message,
    };

    void StartTelnes(string? arg)
    {
        var app = System.IO.Path.Combine(target, "telnes.exe");
        if (File.Exists(app))
            Process.Start(new ProcessStartInfo(app, arg ?? "") { UseShellExecute = false, WorkingDirectory = target });
    }

    void OnDoneMain(object sender, RoutedEventArgs e)
    {
        switch (doneMain.Tag as string)
        {
            case "open": StartTelnes(null); Close(); break;
            case "retry": Show(welcome); CheckRunning(); break;
            default: Close(); break;
        }
    }

    void Fail(string title, string text, bool retry)
    {
        Show(finished);
        SetDone(ok: false);
        doneTitle.Text = title;
        doneDesc.Text = text;
        doneMain.Content = retry ? "Try again" : "Close";
        doneMain.Tag = retry ? "retry" : "close";
        doneClose.Visibility = retry ? Visibility.Visible : Visibility.Collapsed;
    }

    void SetDone(bool ok)
    {
        doneDot.Fill = (Brush)FindResource(ok ? "Success" : "Danger");
        doneTick.Visibility = ok ? Visibility.Visible : Visibility.Collapsed;
        doneBang.Visibility = ok ? Visibility.Collapsed : Visibility.Visible;
        doneClose.Visibility = Visibility.Visible;
    }

    // ---------- removing ----------
    async Task Remove(bool keepData)
    {
        workTitle.Text = "Removing telnes";
        Show(working);
        busy = true;
        closeX.IsEnabled = false;
        try
        {
            await Task.Run(() => Installer.Uninstall(target, keepData, test,
                (share, what) => Dispatcher.BeginInvoke(new Action(() => SetProgress(share, what)))));
        }
        catch (Exception ex)
        {
            busy = false;
            closeX.IsEnabled = true;
            Fail("telnes couldn't be fully removed", Explain(ex), retry: false);
            return;
        }
        busy = false;
        closeX.IsEnabled = true;
        if (App.Has("--quiet")) { Close(); return; }
        Show(finished);
        SetDone(ok: true);
        doneTitle.Text = "telnes was removed";
        doneDesc.Text = keepData
            ? "Your sign-in and settings are kept, for when you install it again."
            : "Your sign-in, settings and downloads were removed too.";
        doneMain.Content = "Close";
        doneMain.Tag = "close";
        doneClose.Visibility = Visibility.Collapsed;
    }

    protected override void OnClosed(EventArgs e)
    {
        base.OnClosed(e);
        payload?.Dispose();
    }

    // ---------- the halftone progress: dots that grow, filling with yellow ----------
    void MakeDots()
    {
        for (var i = 0; i < DotCount; i++)
        {
            var size = 6 + 12.0 * i / (DotCount - 1);
            dots.Items.Add(new Ellipse
            {
                Width = size,
                Height = size,
                Margin = new Thickness(0, 0, 6, 0),
                VerticalAlignment = VerticalAlignment.Center,
                Fill = (Brush)FindResource("Raise"),
            });
        }
    }

    void SetProgress(double share, string what)
    {
        share = Math.Max(0, Math.Min(1, share));
        workStatus.Text = what;
        workPercent.Text = $"{Math.Round(share * 100)}%";
        var lit = (int)Math.Round(share * DotCount);
        var accent = (Brush)FindResource("Accent");
        var off = (Brush)FindResource("Raise");
        for (var i = 0; i < DotCount; i++) ((Ellipse)dots.Items[i]).Fill = i < lit ? accent : off;
    }

    // ---------- a picture of a page, for checking the look ----------
    async Task Shot(string file)
    {
        switch (App.Arg("--page"))
        {
            case "working": workTitle.Text = "Installing telnes"; Show(working); SetProgress(0.58, "Unpacking telnes"); break;
            case "done": Show(finished); SetDone(true); break;
            case "fail": Fail("telnes couldn't be installed", "A file of telnes was still in use. Nothing was changed: the telnes you had still works.", true); break;
            case "remove": Show(remove); break;
        }
        await Task.Delay(400);
        UpdateLayout();
        var dpi = VisualTreeHelper.GetDpi(this);
        var bmp = new RenderTargetBitmap((int)(ActualWidth * dpi.DpiScaleX), (int)(ActualHeight * dpi.DpiScaleY), dpi.PixelsPerInchX, dpi.PixelsPerInchY, PixelFormats.Pbgra32);
        bmp.Render(this);
        var enc = new PngBitmapEncoder();
        enc.Frames.Add(BitmapFrame.Create(bmp));
        using (var f = File.Create(file)) enc.Save(f);
        Close();
    }
}
