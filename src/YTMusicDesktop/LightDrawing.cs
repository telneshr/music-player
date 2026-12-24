using System.Diagnostics;
using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace YTMusicDesktop;

// Lighter drawing during games. While a game keeps the graphics card busy, the card's driver makes
// the interface wait in bursts of up to a second or more, so the lyrics, the visualizer and the time
// fall behind. With --disable-gpu-compositing the interface puts its screens together on the
// processor instead (the visualizer still draws on the card), and those waits are gone.
//
// A browser's switches are fixed while it runs, so the interface has a browser of its own, apart from
// the YouTube page: only the interface starts again when this changes, and the music keeps playing.
public partial class MainWindow
{
    const string LightSwitch = "--disable-gpu-compositing";
    // One program doing this much of the card's 3D work, on two reads in a row, counts as a game.
    // (A paused game or a video is well under it.)
    const double GameLoad = 40;
    const int GameReads = 2;

    string baseArgs = "";
    string drawMode = "auto"; // "off", "auto" (while a game runs) or "on"
    CoreWebView2Environment? uiEnvironment;
    bool uiLight, switching;
    int switches;
    string? placeToRestore;
    Image? still;
    // The page's last reports, for an interface that starts again: it only reports what changes.
    readonly Dictionary<string, string> lastFromPage = new();

    // Games seen while telnes ran, by program name; an ignored one is never taken for a game (Settings).
    record GameSeen(string Name, string Title, bool Ignore);
    record DrawSettings(string Mode, List<GameSeen>? Games = null);
    List<GameSeen> games = new();
    volatile HashSet<string> ignoredGames = new(StringComparer.OrdinalIgnoreCase);
    string DrawFile => Path.Combine(dataDir, "drawing.json");
    string MovedFile => Path.Combine(dataDir, "ui-data-moved.txt");
    string UiFolder => Path.Combine(AppContext.BaseDirectory, "ui");

    void LoadDrawMode()
    {
        try
        {
            var s = JsonSerializer.Deserialize<DrawSettings>(File.ReadAllText(DrawFile));
            if (s?.Mode is "off" or "auto" or "on") drawMode = s.Mode;
            games = (s?.Games ?? new()).Where((g) => !string.IsNullOrWhiteSpace(g.Name)).ToList();
            ignoredGames = new(games.Where((g) => g.Ignore).Select((g) => g.Name), StringComparer.OrdinalIgnoreCase);
        }
        catch { /* not chosen yet */ }
    }

    void SaveDrawSettings()
    {
        try { File.WriteAllText(DrawFile, JsonSerializer.Serialize(new DrawSettings(drawMode, games))); } catch { /* kept for now */ }
    }

    // A game found: kept in the list with its own name (Roblox, not RobloxPlayerBeta) when it's new.
    void RememberGame(int pid, string name)
    {
        if (games.Any((g) => string.Equals(g.Name, name, StringComparison.OrdinalIgnoreCase))) return;
        var title = name;
        try
        {
            using var p = Process.GetProcessById(pid);
            string? product = null;
            try { var v = p.MainModule?.FileVersionInfo; product = !string.IsNullOrWhiteSpace(v?.ProductName) ? v!.ProductName : v?.FileDescription; } catch { /* not readable */ }
            if (!string.IsNullOrWhiteSpace(product)) title = product.Trim();
            else if (!string.IsNullOrWhiteSpace(p.MainWindowTitle)) title = p.MainWindowTitle.Trim();
        }
        catch { /* closed already */ }
        if (title.Length > 60) title = title[..60];
        games.Add(new GameSeen(name, title, false));
        SaveDrawSettings();
    }

    void SetGameIgnored(string? name, bool ignore)
    {
        var at = games.FindIndex((g) => string.Equals(g.Name, name, StringComparison.OrdinalIgnoreCase));
        if (at < 0 || games[at].Ignore == ignore) return;
        games[at] = games[at] with { Ignore = ignore };
        ignoredGames = new(games.Where((g) => g.Ignore).Select((g) => g.Name), StringComparer.OrdinalIgnoreCase);
        SaveDrawSettings();
        Log((ignore ? "game ignored: " : "game watched again: ") + games[at].Name);
        if (ignore && gamePid != 0 && string.Equals(gameName, games[at].Name, StringComparison.OrdinalIgnoreCase)) gamePid = 0;
        UpdateDrawing(now: true);
    }

    void ForgetGame(string? name)
    {
        if (games.RemoveAll((g) => string.Equals(g.Name, name, StringComparison.OrdinalIgnoreCase)) == 0) return;
        ignoredGames = new(games.Where((g) => g.Ignore).Select((g) => g.Name), StringComparer.OrdinalIgnoreCase);
        SaveDrawSettings();
        SendDrawMode();
    }

    void SetDrawMode(string? mode)
    {
        if (mode is not ("off" or "auto" or "on") || mode == drawMode) return;
        drawMode = mode;
        SaveDrawSettings();
        Log("drawing mode " + mode);
        // Chosen in Settings, so it switches at once.
        UpdateDrawing(now: true);
    }

    void SendDrawMode()
    {
        if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new
        {
            type = "drawMode", mode = drawMode, light = uiLight,
            game = gamePid != 0 ? gameName : null,
            games = games.Select((g) => new { name = g.Name, title = g.Title, ignore = g.Ignore }),
        }));
    }

    bool WantLight => drawMode == "on" || (drawMode == "auto" && gamePid != 0);

    void UpdateDrawing(bool now = false)
    {
        if (switching) return;
        if (WantLight == uiLight) { SendDrawMode(); return; }
        // Not while you're using the app: it switches once you're back in the game.
        if (!now && IsActive) return;
        _ = SwitchUi(WantLight);
    }

    // ---------- starting the interface ----------
    async Task StartUi(List<string>? moving = null)
    {
        var folder = Path.Combine(dataDir, "WebView2-ui");
        var args = baseArgs + (uiLight ? " " + LightSwitch : "");
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                uiEnvironment = await CoreWebView2Environment.CreateAsync(null, folder, new CoreWebView2EnvironmentOptions(args));
                await Ui.EnsureCoreWebView2Async(uiEnvironment);
                break;
            }
            catch (Exception e) when (attempt < 8)
            {
                // The interface's last browser can take a moment to close, and one with other switches waits for it.
                Log("interface start retry " + e.GetType().Name);
                ReplaceUiView(Ui.Visibility);
                await Task.Delay(1000);
            }
        }
        Log("interface browser " + (uiLight ? "lighter drawing" : "normal drawing"));
        var ui = Ui.CoreWebView2;
        SetUpCore(ui);
        ui.Settings.AreDefaultContextMenusEnabled = false;
        ui.Settings.AreBrowserAcceleratorKeysEnabled = false;
        ui.Settings.IsZoomControlEnabled = false; // (the size is a setting, and Ctrl + and Ctrl - are the page's: UiZoom.cs)
        // The interface's top bar stands in for the title bar: see TopBar.cs.
        ui.Settings.IsNonClientRegionSupportEnabled = true;
        // SmartScreen looked up telnes' own page, which is on this PC, before showing it: about a second at
        // most starts. Here and in the mini player only (one that has it on turns it on for this whole
        // browser); YouTube's and Spotify's pages keep it. (2026-12-24)
        ui.Settings.IsReputationCheckingRequired = false;
        ui.SetVirtualHostNameToFolderMapping(UiHost, UiFolder, CoreWebView2HostResourceAccessKind.DenyCors);
        ui.NavigationStarting += OnUiNavigationStarting;
        ui.NewWindowRequested += (_, e) => e.Handled = true;
        ui.WebMessageReceived += OnUiMessage;
        if (moving != null && await WriteUiData(moving)) MarkMoved();
        if (await FinishRestore())
        {
            var written = await CloseUiBrowser();
            await StartUi();
            ForgetUndoLater(written);
            return;
        }
        ui.Navigate($"https://{UiHost}/index.html");
    }

    void SetUpCore(CoreWebView2 core)
    {
        core.Settings.AreHostObjectsAllowed = false;
        core.Settings.AreDevToolsEnabled = false;
        core.Settings.IsPasswordAutosaveEnabled = false;
        core.Settings.IsGeneralAutofillEnabled = false;
        // No link address in the bottom corner: the YouTube page sits off the window's edge, often on
        // another screen, and its address bubble showed there with nothing else of telnes.
        core.Settings.IsStatusBarEnabled = false;
        core.DownloadStarting += (_, e) => { e.Cancel = true; Log("download blocked"); };
    }

    void ReplaceUiView(Visibility shown)
    {
        var old = Ui;
        var grid = (Grid)old.Parent;
        var index = grid.Children.IndexOf(old);
        grid.Children.Remove(old);
        old.Dispose();
        var fresh = new WebView2 { Visibility = shown, DefaultBackgroundColor = System.Drawing.Color.FromArgb(0x12, 0x12, 0x12) };
        Grid.SetColumnSpan(fresh, 2);
        grid.Children.Insert(index, fresh);
        Ui = fresh;
        ApplySize();
    }

    // ---------- switching ----------
    async Task SwitchUi(bool light)
    {
        if (switching || !uiReady || uiEnvironment == null) return;
        switching = true;
        var number = ++switches;
        Log("lighter drawing " + (light ? "on" : "off"));
        // Made while you're in another app (the game that started it, say): the new view takes the
        // focus as it's made, so it's handed back (see GiveFocusBack).
        quietFront = IsActive ? IntPtr.Zero : GetForegroundWindow();
        quietMinimized = WindowState == WindowState.Minimized;
        var old = Ui;
        var grid = (Grid)old.Parent;
        // Where you are, to go back there. This also saves the listening stats so far.
        placeToRestore = null;
        try
        {
            var asked = old.CoreWebView2.ExecuteScriptAsync("typeof placeForSwitch === 'function' ? placeForSwitch() : ''");
            if (await Task.WhenAny(asked, Task.Delay(2000)) == asked) placeToRestore = JsonSerializer.Deserialize<string>(asked.Result);
        }
        catch { /* starts from the home screen */ }
        // The screen stays as it was until the new interface is there, instead of going blank.
        if (old.Visibility == Visibility.Visible && IsVisible && WindowState != WindowState.Minimized)
        {
            try
            {
                // A window that's covered (by a game, say) doesn't draw, and then there's no picture to wait for.
                var shot = new MemoryStream();
                var taken = old.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, shot);
                if (await Task.WhenAny(taken, Task.Delay(700)) != taken) throw new TimeoutException();
                await taken;
                shot.Position = 0;
                var picture = new BitmapImage();
                picture.BeginInit();
                picture.CacheOption = BitmapCacheOption.OnLoad;
                picture.StreamSource = shot;
                picture.EndInit();
                still = new Image { Source = picture, Stretch = Stretch.Fill };
                Grid.SetColumnSpan(still, 2);
                grid.Children.Add(still);
            }
            catch { still = null; }
        }
        uiReady = false;
        var miniShown = mini?.IsVisible == true;
        mini?.CloseForGood();
        mini = null;
        var closed = new TaskCompletionSource();
        uiEnvironment.BrowserProcessExited += (_, _) => closed.TrySetResult();
        uiEnvironment = null;
        ReplaceUiView(Visibility.Hidden);
        await Task.WhenAny(closed.Task, Task.Delay(TimeSpan.FromSeconds(10)));
        uiLight = light;
        await StartUi();
        if (miniShown) OpenMini(quietly: true);
        // Shown anyway if the interface never says it's ready.
        await Task.Delay(TimeSpan.FromSeconds(15));
        if (number == switches) RevealUi();
    }

    // The new interface is ready: back to where you were, with the page's last reports.
    void AfterSwitch()
    {
        var ui = Ui.CoreWebView2;
        var place = placeToRestore;
        placeToRestore = null;
        if (place is { Length: > 0 }) ui.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "restorePlace", place }));
        if (fullScreen && (place == null || !place.Contains("\"big\":true", StringComparison.Ordinal))) SetFullScreen(false);
        foreach (var json in lastFromPage.Values) ui.PostWebMessageAsJson(json);
        _ = RevealSoon();
    }

    // (A hidden view doesn't draw: it's shown once it has had a moment to go back to the right screen.)
    async Task RevealSoon()
    {
        await Task.Delay(300);
        RevealUi();
    }

    void RevealUi()
    {
        if (!switching) return;
        switching = false;
        Ui.Visibility = pageOpen ? Visibility.Hidden : Visibility.Visible;
        if (still != null) { ((Grid)Ui.Parent).Children.Remove(still); still = null; }
        if (!pageOpen && IsActive) Ui.Focus();
        // Something may have changed in the meantime.
        UpdateDrawing();
        _ = EndQuietSoon();
    }

    // ---------- a switch doesn't take the focus ----------
    IntPtr quietFront; // the window in front when a switch started without telnes in front (else none)
    bool quietMinimized;

    async Task EndQuietSoon()
    {
        await Task.Delay(1500);
        if (!switching) quietFront = IntPtr.Zero;
    }

    // telnes became the active window during a switch it wasn't in front for: back to the window that
    // was, and minimized again if it was.
    void GiveFocusBack()
    {
        var back = quietFront;
        if (back == IntPtr.Zero) return;
        Log("switch took the focus: handed back");
        Dispatcher.BeginInvoke(() =>
        {
            if (quietMinimized) ShowWindow(Hwnd, SW_SHOWMINNOACTIVE);
            SetForegroundWindow(back);
        });
    }

    const int SW_SHOWMINNOACTIVE = 7;
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);

    // ---------- noticing a game ----------
    PerformanceCounterCategory? gpuEngines;
    InstanceDataCollection? lastRead;
    int gamePid, suspectPid, suspectReads;
    string gameName = "";
    bool reading;

    void StartGameWatch()
    {
        var timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(3) };
        timer.Tick += async (_, _) => await WatchForGames();
        timer.Start();
        // A switch that waited for you to leave the app.
        Deactivated += (_, _) => UpdateDrawing();
        Activated += (_, _) => GiveFocusBack();
    }

    async Task WatchForGames()
    {
        // Once a game is found, the app only checks that it's still open: a pause in it changes nothing.
        if (gamePid != 0)
        {
            if (StillRunning(gamePid, gameName)) { UpdateDrawing(); return; }
            Log("game closed");
            gamePid = 0;
        }
        if (drawMode != "auto" || reading)
        {
            lastRead = null;
            suspectReads = 0;
            UpdateDrawing();
            return;
        }
        reading = true;
        try
        {
            var (pid, name, load) = await Task.Run(BusiestProgram);
            if (pid != 0 && load >= GameLoad)
            {
                suspectReads = pid == suspectPid ? suspectReads + 1 : 1;
                suspectPid = pid;
                if (suspectReads >= GameReads)
                {
                    gamePid = pid;
                    gameName = name;
                    lastRead = null;
                    suspectReads = 0;
                    Log($"game found: {name} at {load:0}%");
                    RememberGame(pid, name);
                }
            }
            else suspectReads = 0;
        }
        catch (Exception e) { Log("game watch failed " + e.GetType().Name); }
        finally { reading = false; }
        UpdateDrawing();
    }

    static readonly HashSet<string> NotGames = new(StringComparer.OrdinalIgnoreCase) { "telnes", "msedgewebview2", "dwm" };

    // Which program did the most 3D work on the card since the last read, and how much (percent).
    (int Pid, string Name, double Load) BusiestProgram()
    {
        gpuEngines ??= new PerformanceCounterCategory("GPU Engine");
        var now = gpuEngines.ReadCategory()["Utilization Percentage"];
        var before = lastRead;
        lastRead = now;
        if (before == null || now == null) return (0, "", 0);
        var perProgram = new Dictionary<int, double>();
        foreach (InstanceData d in now.Values)
        {
            var name = d.InstanceName;
            if (!name.EndsWith("engtype_3d", StringComparison.OrdinalIgnoreCase) || !before.Contains(name)) continue;
            if (!name.StartsWith("pid_", StringComparison.Ordinal)) continue;
            var end = name.IndexOf('_', 4);
            if (end < 0 || !int.TryParse(name.AsSpan(4, end - 4), out var pid) || pid == Environment.ProcessId) continue;
            perProgram[pid] = perProgram.GetValueOrDefault(pid) + CounterSample.Calculate(before[name].Sample, d.Sample);
        }
        foreach (var (pid, load) in perProgram.OrderByDescending(p => p.Value))
        {
            if (load < GameLoad) break;
            string name;
            try { using var p = Process.GetProcessById(pid); name = p.ProcessName; }
            catch { continue; }
            if (!NotGames.Contains(name) && !ignoredGames.Contains(name)) return (pid, name, load);
        }
        return (0, "", 0);
    }

    static bool StillRunning(int pid, string name)
    {
        try { using var p = Process.GetProcessById(pid); return p.ProcessName == name; }
        catch { return false; }
    }

    // ---------- moving the interface's things, once ----------
    // The interface used to keep its things (settings, stats, saved lyrics, playlists, covers) in the
    // same browser data as the YouTube page. They're copied once to its own; the old copy stays.
    // Nothing else is copied: the YouTube page's data, with its sign-in, stays where it is.
    void MarkMoved()
    {
        try { File.WriteAllText(MovedFile, "The interface's saved things were copied to WebView2-ui on " + DateTime.Now.ToString("u") + ". The old copy is still in WebView2."); }
        catch { /* tried again next time */ }
    }

    async Task<List<string>?> ReadOldUiData(CoreWebView2Environment old)
    {
        var grid = (Grid)Ui.Parent;
        var temp = new WebView2 { Visibility = Visibility.Hidden };
        grid.Children.Add(temp);
        try
        {
            await temp.EnsureCoreWebView2Async(old);
            var core = temp.CoreWebView2;
            SetUpCore(core);
            core.SetVirtualHostNameToFolderMapping(UiHost, UiFolder, CoreWebView2HostResourceAccessKind.DenyCors);
            core.NavigationStarting += OnUiNavigationStarting;
            core.NewWindowRequested += (_, e) => e.Handled = true;
            var parts = new List<string>();
            var done = new TaskCompletionSource<bool>();
            core.WebMessageReceived += (_, e) =>
            {
                if (HostOf(e.Source) != UiHost) return;
                using var doc = JsonDocument.Parse(e.WebMessageAsJson);
                var r = doc.RootElement;
                var type = r.TryGetProperty("type", out var t) ? t.GetString() : null;
                if (type == "movePart") parts.Add(r.GetProperty("text").GetString() ?? "");
                else if (type == "moveOut") done.TrySetResult(r.GetProperty("n").GetInt32() == parts.Count);
                else if (type == "moveFailed") done.TrySetResult(false);
            };
            core.Navigate($"https://{UiHost}/move.html#out");
            if (await Task.WhenAny(done.Task, Task.Delay(TimeSpan.FromSeconds(60))) != done.Task || !done.Task.Result)
            {
                Log("interface data: reading the old copy failed");
                return null;
            }
            Log($"interface data: read in {parts.Count} parts");
            return parts;
        }
        catch (Exception e) { Log("interface data: reading failed " + e.GetType().Name); return null; }
        finally
        {
            grid.Children.Remove(temp);
            temp.Dispose();
        }
    }

    async Task<bool> WriteUiData(List<string> parts)
    {
        var core = Ui.CoreWebView2;
        var loaded = new TaskCompletionSource();
        var done = new TaskCompletionSource<bool>();
        void OnLoaded(object? s, CoreWebView2NavigationCompletedEventArgs e) => loaded.TrySetResult();
        void OnAnswer(object? s, CoreWebView2WebMessageReceivedEventArgs e)
        {
            if (HostOf(e.Source) != UiHost) return;
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var r = doc.RootElement;
            if (r.TryGetProperty("type", out var t) && t.GetString() == "moveIn") done.TrySetResult(r.GetProperty("ok").GetBoolean());
        }
        core.NavigationCompleted += OnLoaded;
        core.WebMessageReceived += OnAnswer;
        try
        {
            core.Navigate($"https://{UiHost}/move.html#in");
            if (await Task.WhenAny(loaded.Task, Task.Delay(TimeSpan.FromSeconds(30))) != loaded.Task) return false;
            foreach (var part in parts) core.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "movePart", text = part }));
            core.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "moveIn", n = parts.Count }));
            var ok = await Task.WhenAny(done.Task, Task.Delay(TimeSpan.FromSeconds(60))) == done.Task && done.Task.Result;
            Log("interface data: copied " + (ok ? "ok" : "failed"));
            return ok;
        }
        finally
        {
            core.NavigationCompleted -= OnLoaded;
            core.WebMessageReceived -= OnAnswer;
        }
    }
}
