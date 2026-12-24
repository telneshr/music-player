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
        removeBtn.Visibility = installed != null ? Visibility.Visible : Visibility.Collapsed;
        var version = payload?.Version;
        mode = installed == null ? "Install" : version != null && IsNewer(version, installed) ? "Update" : "Reinstall";
        L.Pick();
        SetTexts();
        Activated += (_, _) => { if (!busy && welcome.Visibility == Visibility.Visible) CheckRunning(); };

        Loaded += async (_, _) =>
        {
            if (App.Arg("--shot") is string shot) { await Shot(shot); return; }
            if (uninstalling)
            {
                if (App.Has("--quiet")) await Remove(keepData: true);
                else Show(remove);
            }
            else if (payload == null) Fail(L.T("This setup file is incomplete"), L.T("Download telnes again from its GitHub page and run the new file."), retry: false);
            else if (updating) await Install();
        };
    }

    static bool IsNewer(string a, string b) => Version.TryParse(a, out var x) && Version.TryParse(b, out var y) && x > y;

    // ---------- the language: every text of the window in English or Croatian ----------
    readonly string mode; // Install, Update or Reinstall

    void SetTexts()
    {
        L.Apply(this);
        var version = payload?.Version;
        heading.Text = L.T(mode + " telnes");
        subheading.Text = installed == null
            ? L.T("A music player for YouTube Music, with lyrics timed word by word.") + (version != null ? L.T(" Version {0}.", version) : "")
            : L.T("You have version {0}.", installed) + (version != null ? L.T(" This is version {0}.", version) : "");
        whereText.Text = L.T("Installs to {0}, for you only. No administrator rights needed. Your sign-in and settings are kept.", target);
        langBtn.Content = L.Code == "hr" ? "English" : "Hrvatski";
        langBtn.ToolTip = L.Code == "hr" ? "Show setup in English" : "Prikaži instalaciju na hrvatskom";
        CheckWebView2();
        CheckRunning();
    }

    void OnLanguage(object sender, RoutedEventArgs e)
    {
        L.Code = L.Code == "hr" ? "en" : "hr";
        SetTexts();
    }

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
            ? L.T("Installed (version {0}). telnes uses it to show its window.", v!)
            : L.T("Not installed. telnes needs it to show its window.");
        wvInstallRow.Visibility = ok ? Visibility.Collapsed : Visibility.Visible;
    }

    void CheckRunning()
    {
        var running = Installer.TelnesRunning(target, test);
        runningNote.Visibility = running && !updating ? Visibility.Visible : Visibility.Collapsed;
        installBtn.Content = L.T(running ? "Close telnes and " + mode.ToLowerInvariant() : mode);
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
        workTitle.Text = L.T($"{word} telnes");
        langBtn.Visibility = Visibility.Collapsed;
        Show(working);
        busy = true;
        closeX.IsEnabled = false;
        string? webView2Problem = null;
        var oldCopies = new System.Collections.Generic.List<OldCopies.Copy>();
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
            oldCopies = await Task.Run(() => Installer.Install(payload, target, choices, test, updating, exe,
                (share, what) => Dispatcher.BeginInvoke(new Action(() => SetProgress(start + (1 - start) * share, what)))));
        }
        catch (Exception ex)
        {
            busy = false;
            closeX.IsEnabled = true;
            Fail(L.T(word == "Updating" ? "telnes couldn't be updated" : "telnes couldn't be installed"),
                L.T("{0} Nothing was changed: the telnes you had still works.", Explain(ex)), retry: true);
            return;
        }
        busy = false;
        closeX.IsEnabled = true;

        if (updating)
        {
            // Straight back to the music player, as it was.
            var then = App.Arg("--then");
            if (then != "none") StartTelnes(then);
            else if (Installer.OpenedMeanwhile) StartTelnes(null); // (closed, and opened again before the update was in)
            Close();
            return;
        }
        Show(finished);
        SetDone(ok: true);
        doneTitle.Text = L.T(word == "Updating" ? "telnes is up to date" : "telnes is installed");
        doneDesc.Text = webView2Problem != null
            ? L.T("{0} Run setup again later, or get it from Microsoft's WebView2 page.", L.T(webView2Problem))
            : L.T(choices.DesktopShortcut ? "You'll find it in the Start menu and on your desktop." : "You'll find it in the Start menu.");
        ShowOldCopy(oldCopies, Installer.Removed);
        doneMain.Content = L.T("Open telnes");
        doneClose.Content = L.T("Close");
        doneMain.Tag = "open";
    }

    // The newest is named when there are several (one folder at a time: it says so again after the next setup).
    void ShowOldCopy(System.Collections.Generic.List<OldCopies.Copy> copies, int removed)
    {
        doneOld.Visibility = copies.Count + removed > 0 ? Visibility.Visible : Visibility.Collapsed;
        doneOld.Text = removed == 0 ? "" : removed == 1 ? L.T("Removed 1 older copy of telnes. It's in the Recycle Bin.") : L.T("Removed {0} older copies of telnes. They're in the Recycle Bin.", removed);
        if (copies.Count == 0) return;
        doneOld.Text += (removed > 0 ? "\n" : "") + L.T("An older telnes ({0}) is still in {1}. Opening or installing it again brings the old version back, so you can delete that folder. Your sign-in and settings are not in it.",
            copies[0].Version, copies[0].Folder);
    }

    static string Explain(Exception ex) => ex switch
    {
        UnauthorizedAccessException => L.T("A file of telnes was still in use."),
        IOException => L.T("A file couldn't be written: {0}", ex.Message),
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
            case "retry": Show(welcome); langBtn.Visibility = Visibility.Visible; CheckRunning(); break;
            default: Close(); break;
        }
    }

    void Fail(string title, string text, bool retry)
    {
        Show(finished);
        SetDone(ok: false);
        doneOld.Visibility = Visibility.Collapsed;
        doneTitle.Text = title;
        doneDesc.Text = text;
        doneMain.Content = L.T(retry ? "Try again" : "Close");
        doneClose.Content = L.T("Close");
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
        workTitle.Text = L.T("Removing telnes");
        langBtn.Visibility = Visibility.Collapsed;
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
            Fail(L.T("telnes couldn't be fully removed"), Explain(ex), retry: false);
            return;
        }
        busy = false;
        closeX.IsEnabled = true;
        if (App.Has("--quiet")) { Close(); return; }
        Show(finished);
        SetDone(ok: true);
        doneTitle.Text = L.T("telnes was removed");
        doneDesc.Text = L.T(keepData
            ? "Your sign-in and settings are kept, for when you install it again."
            : "Your sign-in, settings and downloads were removed too.");
        doneMain.Content = L.T("Close");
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
        workStatus.Text = L.T(what);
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
            case "working": workTitle.Text = L.T("Installing telnes"); langBtn.Visibility = Visibility.Collapsed; Show(working); SetProgress(0.58, "Unpacking telnes"); break;
            case "done": Show(finished); SetDone(true); break;
            case "old": Show(finished); SetDone(true); ShowOldCopy([new OldCopies.Copy(@"C:\Users\Ana\Downloads\telnes-windows-x64\telnes\app", "1.0.0")], 0); break;
            case "removed": Show(finished); SetDone(true); ShowOldCopy([], 1); break;
            case "fail": Fail(L.T("telnes couldn't be installed"), L.T("{0} Nothing was changed: the telnes you had still works.", L.T("A file of telnes was still in use.")), true); break;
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
