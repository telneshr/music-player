using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Interop;

namespace YTMusicDesktop;

// ---------- the window's own top bar ----------
// The interface draws the title bar itself, with minimize, maximize and close at its right end
// (46 by 40 each, the same as .winbtn in styles.css, times the interface's size). Windows still does the rest: the page marks its
// bar as somewhere to drag the window by, double-click or right-click, and the edges resize as usual.
// Windows 11 shows its snap layouts while the pointer rests on a maximize button, which it finds out
// by asking the window under the pointer what's there. The interface is a browser window that can't
// answer that, so an invisible window of our own sits over its maximize button and answers instead.
// While the YouTube page or full-screen lyrics are on screen, Windows' own title bar comes back.
public partial class MainWindow
{
    const double BarButtonWidth = 46, BarButtonHeight = 40;
    bool ownBar, stateKnown, maxHover, maxDown;
    IntPtr maxSpot;
    SpotProc? maxSpotProc; // kept here so it isn't collected while Windows still calls it
    string lastBar = "";

    IntPtr Hwnd => new WindowInteropHelper(this).Handle;

    void StartOwnBar()
    {
        HwndSource.FromHwnd(Hwnd)?.AddHook(OnBarMessage);
        StateChanged += (_, _) => { PlaceMaxSpot(); PostBar(); SpRoomOnScreen(); };
        StartSize(); // (places it again whenever the window's size changes)
        DpiChanged += (_, _) => PlaceMaxSpot();
        Activated += (_, _) => PostBar();
        Deactivated += (_, _) => PostBar();
        UpdateOwnBar();
    }

    // Before the first word from the page it isn't known yet whether sign-in is needed, so the
    // window starts without Windows' title bar rather than showing it for a moment.
    void UpdateOwnBar()
    {
        var hwnd = Hwnd;
        if (hwnd == IntPtr.Zero) return;
        var on = !fullScreen && !(pageOpen && stateKnown);
        if (on != ownBar)
        {
            ownBar = on;
            SetWindowPos(hwnd, IntPtr.Zero, 0, 0, 0, 0, SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
        }
        PlaceMaxSpot();
        PostBar();
    }

    bool BarShown => ownBar && uiReady && !pageOpen;

    void ToggleMaximize() => WindowState = WindowState == WindowState.Maximized ? WindowState.Normal : WindowState.Maximized;

    // Tells the interface whether to draw the buttons, and how the maximize button should look.
    void PostBar()
    {
        if (!uiReady) return;
        var json = JsonSerializer.Serialize(new
        {
            type = "winBar", own = BarShown, max = WindowState == WindowState.Maximized,
            active = IsActive, hover = maxHover, down = maxDown,
        });
        if (json == lastBar) return;
        lastBar = json;
        Ui.CoreWebView2.PostWebMessageAsJson(json);
    }

    // Without the title bar's strip at the top. The sides and bottom keep Windows' own invisible
    // edges for resizing; the page's bar handles the top edge.
    IntPtr OnBarMessage(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (msg != WM_NCCALCSIZE || wParam == IntPtr.Zero || !ownBar) return IntPtr.Zero;
        var left = Marshal.ReadInt32(lParam, 0);
        var top = Marshal.ReadInt32(lParam, 4);
        DefWindowProc(hwnd, msg, wParam, lParam);
        // A maximized window hangs its frame off the screen's edges, so the top moves in by as much as the sides.
        var inset = IsZoomed(hwnd) ? Marshal.ReadInt32(lParam, 0) - left : 0;
        Marshal.WriteInt32(lParam, 4, top + inset);
        handled = true;
        return IntPtr.Zero;
    }

    void PlaceMaxSpot()
    {
        var show = BarShown;
        if (show && maxSpot == IntPtr.Zero) MakeMaxSpot();
        if (maxSpot == IntPtr.Zero) return;
        if (!show)
        {
            ShowWindow(maxSpot, SW_HIDE);
            maxHover = maxDown = false;
            return;
        }
        GetClientRect(Hwnd, out var client);
        var scale = System.Windows.Media.VisualTreeHelper.GetDpi(this).DpiScaleX * uiSize; // (the page's buttons grow with it: UiZoom.cs)
        int x = client.Right - (int)Math.Round(2 * BarButtonWidth * scale);
        int width = client.Right - (int)Math.Round(BarButtonWidth * scale) - x;
        int height = (int)Math.Round(BarButtonHeight * scale);
        // On top of the interface, which is a window of its own.
        SetWindowPos(maxSpot, HWND_TOP, x, 0, width, height, SWP_NOACTIVATE | SWP_SHOWWINDOW);
    }

    void MakeMaxSpot()
    {
        maxSpotProc = OnMaxSpotMessage;
        var instance = GetModuleHandle(null);
        var cls = new WNDCLASSEX
        {
            cbSize = Marshal.SizeOf<WNDCLASSEX>(), lpfnWndProc = Marshal.GetFunctionPointerForDelegate(maxSpotProc),
            hInstance = instance, hCursor = LoadCursor(IntPtr.Zero, IDC_ARROW), lpszClassName = "telnesMaxSpot",
        };
        RegisterClassEx(ref cls);
        // Layered and without a surface of its own: nothing is drawn, so the page's button shows through.
        maxSpot = CreateWindowEx(WS_EX_LAYERED | WS_EX_NOREDIRECTIONBITMAP | WS_EX_NOACTIVATE, "telnesMaxSpot", "",
            WS_CHILD, 0, 0, 0, 0, Hwnd, IntPtr.Zero, instance, IntPtr.Zero);
        if (maxSpot == IntPtr.Zero) { Log("max button spot failed " + Marshal.GetLastWin32Error()); return; }
        SetLayeredWindowAttributes(maxSpot, 0, 255, LWA_ALPHA);
    }

    // Windows' own handling would draw an old-style button here, so the clicks are handled instead.
    IntPtr OnMaxSpotMessage(IntPtr h, int msg, IntPtr wParam, IntPtr lParam)
    {
        switch (msg)
        {
            case WM_NCHITTEST:
                return HTMAXBUTTON;
            case WM_NCMOUSEMOVE:
                if (!maxHover)
                {
                    var track = new TRACKMOUSEEVENT { cbSize = Marshal.SizeOf<TRACKMOUSEEVENT>(), dwFlags = TME_LEAVE | TME_NONCLIENT, hwndTrack = h };
                    TrackMouseEvent(ref track);
                    maxHover = true;
                    PostBar();
                }
                return IntPtr.Zero;
            case WM_NCMOUSELEAVE:
                maxHover = maxDown = false;
                PostBar();
                return IntPtr.Zero;
            case WM_NCLBUTTONDOWN or WM_NCLBUTTONDBLCLK:
                maxDown = true;
                PostBar();
                return IntPtr.Zero;
            case WM_NCLBUTTONUP:
                if (maxDown) { maxDown = false; ToggleMaximize(); }
                PostBar();
                return IntPtr.Zero;
            case WM_NCRBUTTONDOWN or WM_NCRBUTTONUP:
                return IntPtr.Zero;
        }
        return DefWindowProc(h, msg, wParam, lParam);
    }

    delegate IntPtr SpotProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct WNDCLASSEX
    {
        public int cbSize, style;
        public IntPtr lpfnWndProc;
        public int cbClsExtra, cbWndExtra;
        public IntPtr hInstance, hIcon, hCursor, hbrBackground;
        public string? lpszMenuName;
        public string lpszClassName;
        public IntPtr hIconSm;
    }
    struct RECT { public int Left, Top, Right, Bottom; }
    struct TRACKMOUSEEVENT { public int cbSize, dwFlags; public IntPtr hwndTrack; public int dwHoverTime; }

    const int WM_NCCALCSIZE = 0x83, WM_NCHITTEST = 0x84, WM_NCMOUSEMOVE = 0xA0, WM_NCLBUTTONDOWN = 0xA1, WM_NCLBUTTONUP = 0xA2,
        WM_NCLBUTTONDBLCLK = 0xA3, WM_NCRBUTTONDOWN = 0xA4, WM_NCRBUTTONUP = 0xA5, WM_NCMOUSELEAVE = 0x2A2;
    static readonly IntPtr HTMAXBUTTON = 9, HWND_TOP = IntPtr.Zero, IDC_ARROW = 32512;
    const int WS_CHILD = 0x40000000, WS_EX_LAYERED = 0x80000, WS_EX_NOREDIRECTIONBITMAP = 0x200000, WS_EX_NOACTIVATE = 0x8000000;
    const uint SWP_NOSIZE = 0x1, SWP_NOMOVE = 0x2, SWP_NOZORDER = 0x4, SWP_NOACTIVATE = 0x10, SWP_FRAMECHANGED = 0x20, SWP_SHOWWINDOW = 0x40;
    const int SW_HIDE = 0, TME_LEAVE = 0x2, TME_NONCLIENT = 0x10;
    const uint LWA_ALPHA = 0x2;

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern ushort RegisterClassEx(ref WNDCLASSEX cls);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateWindowEx(int exStyle, string cls, string name, int style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr param);
    [DllImport("user32.dll")] static extern IntPtr DefWindowProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr hwnd, uint key, byte alpha, uint flags);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int cmd);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool TrackMouseEvent(ref TRACKMOUSEEVENT track);
    [DllImport("user32.dll")] static extern IntPtr LoadCursor(IntPtr instance, IntPtr name);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandle(string? name);
}
