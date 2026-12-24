// Tests for the size the interface is drawn at (src/YTMusicDesktop/UiSize.cs).
// Run: dotnet run --project tests/uisize
using YTMusicDesktop;

int passed = 0, failed = 0;
void Is(double got, double want, string what) { if (Math.Abs(got - want) < 1e-9) passed++; else { failed++; Console.WriteLine($"FAILED: {what}: {got}, not {want}"); } }
void Check(bool ok, string what) { if (ok) passed++; else { failed++; Console.WriteLine("FAILED: " + what); } }
double Size(string choice, double w, double h) => UiSize.Of(choice, w, h, UiSize.Automatic(w, h));

// ordinary windows: nothing grows by itself
foreach (var (w, h) in new[] { (1920.0, 1080.0), (1920, 1040), (1920, 1200), (1366, 768), (1200, 800), (900, 700), (2560, 1080), (1080, 1920), (300, 200) })
    Is(UiSize.Automatic(w, h), 1, $"automatic in {w}x{h}");
// large ones, with the taskbar and without it (full-screen lyrics)
foreach (var (w, h, want) in new[] { (2560.0, 1392.0, 1.25), (2560, 1440, 1.25), (3440, 1392, 1.25), (3440, 1440, 1.25), (3840, 2112, 1.75), (3840, 2160, 1.75), (3840, 1600, 1.375), (7680, 4320, 3) })
    Is(UiSize.Automatic(w, h), want, $"automatic in {w}x{h}");
// Windows' scaling is in the units already: 3840x2160 at 200 % is a 1920x1080 window
Is(UiSize.Automatic(3840 / 2.0, 2160 / 2.0), 1, "automatic on a screen Windows enlarges itself");
// a small window on a large screen stays as it was
Is(UiSize.Automatic(1400, 900), 1, "automatic in a small window");

// pulling the edge back and forth over the point where it changes doesn't make it jump each time
var edge = Enumerable.Range(1920, 1920).First(w => UiSize.Automatic(w, 4000) > 1);
Is(UiSize.Automatic(edge - 20, 4000, UiSize.Automatic(edge, 4000)), UiSize.Automatic(edge, 4000), "kept just under the edge");
Is(UiSize.Automatic(1920, 4000, 1.125), 1, "and let go further down");
Is(UiSize.Automatic(1200, 800, 1.75), 1, "a window made small at once");

// the choices, in order, in every window: each as large as the one before it, or larger
foreach (var (w, h) in new[] { (900.0, 700.0), (1920, 1040), (2560, 1392), (3440, 1392), (3840, 2112), (640, 480) })
{
    var sizes = UiSize.Choices.Select(c => Size(c, w, h)).ToArray();
    Check(sizes.Zip(sizes.Skip(1), (a, b) => a <= b).All(x => x), $"in order at {w}x{h}: {string.Join(", ", sizes)}");
    Check(w / sizes[^1] >= Math.Min(w, 640) - 1 && h / sizes[^1] >= Math.Min(h, 560) - 1, $"the largest leaves room at {w}x{h}");
}
Is(Size("smaller", 3840, 2112), .85, "smaller is the same everywhere");
Is(Size("normal", 3840, 2112), 1, "normal is the same everywhere");
Is(Size("larger", 1920, 1040), 1.2, "larger on an ordinary screen");
Is(Size("largest", 1920, 1040), 1.5, "largest on an ordinary screen");
Is(Size("larger", 3840, 2112), 2.1, "larger on a very large one");
Check(Size("largest", 900, 700) is > 1.2 and <= 1.25, "largest in a small window stops where the page still fits");
Is(Size("largest", 400, 300), 1, "and never goes under the normal size for it");

Check(UiSize.Known("largest") == "largest" && UiSize.Known("huge") == "auto" && UiSize.Known(null) == "auto" && UiSize.Known("") == "auto", "an unknown choice is the automatic one");

Console.WriteLine($"{passed} passed, {failed} failed");
return failed == 0 ? 0 : 1;
