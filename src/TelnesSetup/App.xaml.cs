using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Windows;

namespace TelnesSetup;

/// <summary>What setup was asked to do.
///   (nothing)                 the install window
///   --update [--then ARG]     started by telnes to update itself: a small window, then telnes starts again
///                             (with ARG, e.g. --tray to go back to the tray), or --then none to not start it
///   --uninstall [--quiet]     remove telnes (from Settings > Apps); --quiet asks nothing and keeps the data
/// For testing, never touching the real telnes: --target DIR (installs there, no shortcuts or registry),
///   --payload ZIP (telnes from this zip instead of from the end of this file), --no-webview2 (act as if
///   WebView2 were missing), --old-in DIR (with --target: older copies are looked for there), --shot PNG [--page NAME] (save a picture of a page and quit).</summary>
public partial class App : Application
{
    public static string[] Args = [];
    public static string? Arg(string name)
    {
        var i = Array.IndexOf(Args, name);
        return i >= 0 && i + 1 < Args.Length ? Args[i + 1] : null;
    }
    public static bool Has(string name) => Args.Contains(name);

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        Args = e.Args;
        WebView2.PretendMissing = Has("--no-webview2");
        var exe = Process.GetCurrentProcess().MainModule!.FileName;
        var target = Path.GetFullPath(Arg("--target") ?? Installer.DefaultTarget);

        // Removing telnes from its own folder: run from a copy in the temporary folder instead, so this
        // program isn't in the way of deleting the folder it's in.
        if (Has("--uninstall") && !Has("--from-temp")
            && Path.GetFullPath(exe).StartsWith(Path.GetFullPath(target).TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase))
        {
            var copy = Path.Combine(Path.GetTempPath(), "telnes-uninstall.exe");
            File.Copy(exe, copy, true);
            var args = string.Join(" ", e.Args.Select(Quote)) + " --from-temp";
            Process.Start(new ProcessStartInfo(copy, args) { UseShellExecute = false });
            Shutdown();
            return;
        }

        var window = new MainWindow(exe, target);
        window.Show();
    }

    static string Quote(string a) => a.Contains(' ') ? "\"" + a + "\"" : a;
}
