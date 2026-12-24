namespace YTMusicDesktop;

// ---------- how large the interface is drawn ----------
// Only decides, and is given everything, so it can be tested (tests/uisize). UiZoom.cs carries it out.
//
// Widths and heights are the window's own, in Windows' units: Windows' scaling is already in them, so a
// screen set to 150 % isn't enlarged for the same pixels twice. "auto" is 1 up to 1920x1200 and grows
// with a larger window from there: 1.25 at 2560x1440 and 3440x1440, 1.75 at 3840x2160. It grows by three
// quarters of what the window does, so a large window shows larger things and a little more of them.
public static class UiSize
{
    public const string Auto = "auto";
    // "smaller" and "normal" are the same in every window; the two above "auto" start from it, so they are
    // always larger than what it gives.
    public static readonly string[] Choices = ["smaller", "normal", Auto, "larger", "largest"];

    const double OrdinaryWidth = 1920, OrdinaryHeight = 1040; // (1080 less the taskbar)
    const double Step = .125, Largest = 3;
    // The page is never left with less room than this: its layout for small windows ends about there.
    const double LeastWidth = 640, LeastHeight = 560;

    /// <summary>What "auto" is for a window. `now`: what it is at the moment, kept while the window's edge
    /// is pulled back and forth over the point where it changes.</summary>
    public static double Automatic(double width, double height, double now = 1)
    {
        var grown = Math.Min(width / OrdinaryWidth, height / OrdinaryHeight);
        var want = Math.Clamp(1 + .75 * (grown - 1), 1, Largest);
        var size = Math.Clamp(Math.Floor((want + .02) / Step) * Step, 1, Largest);
        return now > size && want > now - .05 ? now : size;
    }

    public static double Of(string choice, double width, double height, double automatic)
    {
        var size = choice switch
        {
            "smaller" => .85,
            "normal" => 1,
            "larger" => automatic * 1.2,
            "largest" => automatic * 1.5,
            _ => automatic,
        };
        var most = Math.Max(1, Math.Min(width / LeastWidth, height / LeastHeight));
        return Math.Round(Math.Min(size, most), 3);
    }

    public static string Known(string? choice) => Choices.Contains(choice) ? choice! : Auto;
}
