using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Threading;

namespace YTMusicDesktop;

// ---------- full-screen lyrics: over everything, the taskbar too ----------
// In one step each way, the window going straight from the place it has to the whole screen and back. (It used to be made
// small, lose its border and be maximized again, as WPF only covers the taskbar then: with Windows' own title bar and its
// minimize and maximize animations in between, that was seen as the window shrinking first. 2026-12-24)
// The page shows nothing meanwhile (goFullScreen in app.js): it's told here when the window has its new size, and the
// interface with it. Its frame is taken off and the window laid over the screen by hand, so for WPF it stays as large as it was: maximized or not.
public partial class MainWindow
{
    bool fullScreen, maximizedBeforeFullScreen;
    Rect placeBeforeFullScreen; // as WPF counts it, for window.json
    RECT rectBeforeFullScreen;
    nint styleBeforeFullScreen, exStyleBeforeFullScreen;

    void SetFullScreen(bool on)
    {
#if DEBUG
        if (probeDir != null && !Environment.GetCommandLineArgs().Contains("--visible")) { TellFullScreen(on); return; } // the test copy stays off-screen
#endif
        if (on != fullScreen)
        {
            if (on) GoFullScreen(); else LeaveFullScreen();
            UpdateOwnBar();
        }
        // (After the layout this brings, and the interface's size for it: UiZoom.cs.)
        Dispatcher.BeginInvoke(DispatcherPriority.Loaded, () => TellFullScreen(on));
    }

    void TellFullScreen(bool on)
    {
        if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "fullScreen", on }));
    }

    // Windows takes its taskbar away once it has noticed a full-screen window by itself, up to seconds later. It's told
    // at once, and until it has listened the window lies over the taskbar: no longer than that, nor over a window the
    // person goes to meanwhile.
    ITaskbarList2? taskbar;
    DispatcherTimer? overTaskbar;

    void TellTaskbar(bool full)
    {
        try
        {
            if (taskbar == null) { taskbar = (ITaskbarList2)new TaskbarList(); taskbar.HrInit(); }
            taskbar.MarkFullscreenWindow(Hwnd, full);
        }
        catch (Exception e) when (e is COMException or InvalidCastException) { taskbar = null; Log("taskbar not told " + e.GetType().Name); }
    }

    void OverTaskbar()
    {
        if (overTaskbar == null)
        {
            overTaskbar = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
            overTaskbar.Tick += (_, _) => NotOverTaskbar();
            Deactivated += (_, _) => NotOverTaskbar();
        }
        overTaskbar.Stop();
        overTaskbar.Start();
        SetWindowPos(Hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }

    void NotOverTaskbar()
    {
        if (overTaskbar is not { IsEnabled: true }) return;
        overTaskbar.Stop();
        SetWindowPos(Hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }

    void GoFullScreen()
    {
        if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal;
        var hwnd = Hwnd;
        maximizedBeforeFullScreen = WindowState == WindowState.Maximized;
        placeBeforeFullScreen = maximizedBeforeFullScreen ? RestoreBounds : new Rect(Left, Top, Width, Height);
        GetWindowRect(hwnd, out rectBeforeFullScreen);
        styleBeforeFullScreen = GetWindowLongPtr(hwnd, GWL_STYLE);
        exStyleBeforeFullScreen = GetWindowLongPtr(hwnd, GWL_EXSTYLE);
        fullScreen = true;
        ownBar = false; // (with the frame, in the one step below: UpdateOwnBar by itself would bring Windows' title bar first)
        SetWindowLongPtr(hwnd, GWL_STYLE, styleBeforeFullScreen & ~(nint)(WS_CAPTION | WS_THICKFRAME));
        SetWindowLongPtr(hwnd, GWL_EXSTYLE, exStyleBeforeFullScreen & ~(nint)(WS_EX_DLGMODALFRAME | WS_EX_WINDOWEDGE | WS_EX_CLIENTEDGE | WS_EX_STATICEDGE));
        TellTaskbar(true);
        CoverScreen();
        OverTaskbar();
        StateChanged += CoverAgain;
        HwndSource.FromHwnd(hwnd)?.AddHook(OnFullScreenMessage);
    }

    void LeaveFullScreen()
    {
        var hwnd = Hwnd;
        StateChanged -= CoverAgain;
        HwndSource.FromHwnd(hwnd)?.RemoveHook(OnFullScreenMessage);
        fullScreen = false;
        NotOverTaskbar();
        TellTaskbar(false);
        ownBar = !(pageOpen && stateKnown); // (as UpdateOwnBar has it)
        // (Only what was taken off comes back: the window may have been maximized or minimized meanwhile.)
        const nint frame = WS_CAPTION | WS_THICKFRAME;
        SetWindowLongPtr(hwnd, GWL_STYLE, GetWindowLongPtr(hwnd, GWL_STYLE) | (styleBeforeFullScreen & frame));
        SetWindowLongPtr(hwnd, GWL_EXSTYLE, GetWindowLongPtr(hwnd, GWL_EXSTYLE) | (exStyleBeforeFullScreen & (WS_EX_DLGMODALFRAME | WS_EX_WINDOWEDGE | WS_EX_CLIENTEDGE | WS_EX_STATICEDGE)));
        var r = rectBeforeFullScreen;
        var there = MonitorFromRect(ref r, MONITOR_DEFAULTTONULL) != IntPtr.Zero; // (its screen may have been unplugged)
        var same = WindowState == (maximizedBeforeFullScreen ? WindowState.Maximized : WindowState.Normal);
        if (there && same) { SetWindowPos(hwnd, IntPtr.Zero, r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top, SWP_FRAMECHANGED | SWP_NOZORDER | SWP_NOACTIVATE); return; }
        SetWindowPos(hwnd, IntPtr.Zero, 0, 0, 0, 0, SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
        if (WindowState == WindowState.Minimized) return;
        WindowState = WindowState.Normal;
        Width = placeBeforeFullScreen.Width;
        Height = placeBeforeFullScreen.Height;
        if (there) { Left = placeBeforeFullScreen.Left; Top = placeBeforeFullScreen.Top; }
        if (maximizedBeforeFullScreen) WindowState = WindowState.Maximized;
    }

    void CoverScreen()
    {
        var hwnd = Hwnd;
        var info = new MONITORINFO { cbSize = Marshal.SizeOf<MONITORINFO>() };
        if (!GetMonitorInfo(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), ref info)) return;
        var m = info.rcMonitor;
        SetWindowPos(hwnd, HWND_TOP, m.Left, m.Top, m.Right - m.Left, m.Bottom - m.Top, SWP_FRAMECHANGED | SWP_NOACTIVATE);
    }

    // Back from the taskbar, or the screen has another size now: over all of it again.
    void CoverAgain(object? sender, EventArgs e) { if (WindowState != WindowState.Minimized) CoverSoon(); }
    void CoverSoon() => Dispatcher.BeginInvoke(() => { if (fullScreen && WindowState != WindowState.Minimized) CoverScreen(); });
    IntPtr OnFullScreenMessage(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (msg == WM_DISPLAYCHANGE) CoverSoon();
        return IntPtr.Zero;
    }

    [ComImport, Guid("56FDF344-FD6D-11d0-958A-006097C9A090")] class TaskbarList { }
    [ComImport, Guid("602D4995-B13A-429b-A66E-1935E44F4317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ITaskbarList2
    {
        void HrInit();
        void AddTab(IntPtr hwnd);
        void DeleteTab(IntPtr hwnd);
        void ActivateTab(IntPtr hwnd);
        void SetActiveAlt(IntPtr hwnd);
        void MarkFullscreenWindow(IntPtr hwnd, [MarshalAs(UnmanagedType.Bool)] bool full);
    }

    static readonly IntPtr HWND_TOPMOST = -1, HWND_NOTOPMOST = -2;
    struct MONITORINFO { public int cbSize; public RECT rcMonitor, rcWork; public int dwFlags; }

    const int GWL_STYLE = -16, GWL_EXSTYLE = -20, WM_DISPLAYCHANGE = 0x7E;
    const int WS_CAPTION = 0xC00000, WS_THICKFRAME = 0x40000, WS_EX_DLGMODALFRAME = 0x1, WS_EX_WINDOWEDGE = 0x100, WS_EX_CLIENTEDGE = 0x200, WS_EX_STATICEDGE = 0x20000;
    const uint MONITOR_DEFAULTTONULL = 0, MONITOR_DEFAULTTONEAREST = 2;

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern nint GetWindowLongPtr(IntPtr hwnd, int index);
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] static extern nint SetWindowLongPtr(IntPtr hwnd, int index, nint value);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromRect(ref RECT rect, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "GetMonitorInfoW")] static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);
}
