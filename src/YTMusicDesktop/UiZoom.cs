using System.IO;
using System.Text.Json;
using System.Windows;
using Wpf = System.Windows.Media;

namespace YTMusicDesktop;

// ---------- the interface's size: the choice in Settings > Appearance, and the window's size ----------
// The browser's own zoom does the work: the page then simply has fewer, larger units, its rules for narrow
// and wide windows go by them, and the mouse, menus and dragged rows stay where they're drawn. (CSS zoom
// would leave vw, vh and @media as they were, and every size in the styles is in px, so rem would mean
// writing them all again.) UiSize.cs decides how large. The YouTube and Spotify pages keep their own size:
// telnes reads them as they are laid out.
public partial class MainWindow
{
    string SizeFile => Path.Combine(dataDir, "size.txt"); // the last choice, known before the interface's page is
    string sizeChoice = UiSize.Auto, lastSize = "";
    double autoSize = 1, uiSize = 1;

    void StartSize()
    {
        try { if (File.Exists(SizeFile)) sizeChoice = UiSize.Known(File.ReadAllText(SizeFile).Trim()); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        ((FrameworkElement)Content).SizeChanged += (_, _) => ApplySize();
        ApplySize();
    }

    void SetSize(string? choice)
    {
        choice = UiSize.Known(choice);
        if (choice != sizeChoice)
        {
            sizeChoice = choice;
#if DEBUG
            if (probeDir == null) // (a test copy shares the real data folder)
#endif
            try { File.WriteAllText(SizeFile, choice); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        }
        ApplySize();
        SendSize(always: true);
    }

    void ApplySize()
    {
        var room = (FrameworkElement)Content;
        double w = room.ActualWidth, h = room.ActualHeight;
        if (WindowState != WindowState.Minimized && w >= 200 && h >= 150)
        {
            autoSize = UiSize.Automatic(w, h, autoSize);
            uiSize = UiSize.Of(sizeChoice, w, h, autoSize);
        }
        // (A fresh view, after "lighter drawing" was switched, starts at 1.)
        if (Ui.ZoomFactor != uiSize) Ui.ZoomFactor = uiSize;
        if (PageBack.LayoutTransform is not Wpf.ScaleTransform t || t.ScaleX != uiSize)
            PageBack.LayoutTransform = SignBar.LayoutTransform = new Wpf.ScaleTransform(uiSize, uiSize);
        PlaceMaxSpot();
        SendSize();
    }

    // The page shows how large it is now, and with Ctrl + and Ctrl - goes to the next choice that differs.
    void SendSize(bool always = false)
    {
        if (!uiReady) return;
        var room = (FrameworkElement)Content;
        var json = JsonSerializer.Serialize(new
        {
            type = "uiSize", choice = sizeChoice, now = uiSize,
            sizes = UiSize.Choices.ToDictionary(c => c, c => UiSize.Of(c, room.ActualWidth, room.ActualHeight, autoSize)),
        });
        if (json == lastSize && !always) return;
        lastSize = json;
        Ui.CoreWebView2.PostWebMessageAsJson(json);
    }
}
