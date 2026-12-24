using System.IO;
using System.Runtime.InteropServices;
using System.Windows;

namespace YTMusicDesktop;

public partial class App : Application
{
    public const string AppId = "telnes.Music";
    const string InstanceName = @"Local\YTMusicDesktop";
    Mutex? instance;

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern int SetCurrentProcessExplicitAppUserModelID(string id);

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        // The AI word timing's check from the command line: no window, and beside a running copy.
        var aiCheck = Array.IndexOf(e.Args, "--ai-check");
        if (aiCheck >= 0)
        {
            Shutdown(AiTiming.RunCheck(e.Args.Skip(aiCheck + 1).ToArray()));
            return;
        }
        var motionCheck = Array.IndexOf(e.Args, "--motion-check");
        if (motionCheck >= 0)
        {
            Shutdown(MotionCovers.RunCheck(e.Args.Skip(motionCheck + 1).ToArray()));
            return;
        }
        var ownCheck = Array.IndexOf(e.Args, "--own-sound-check");
        if (ownCheck >= 0)
        {
            Shutdown(OwnSound.RunCheck(e.Args.Skip(ownCheck + 1).ToArray()));
            return;
        }
        var aiWrite = Array.IndexOf(e.Args, "--ai-write");
        if (aiWrite >= 0)
        {
            Shutdown(AiWords.RunCheck(e.Args.Skip(aiWrite + 1).ToArray()));
            return;
        }
        SetCurrentProcessExplicitAppUserModelID(AppId);
        var name = InstanceName;
#if DEBUG
        // A test copy runs beside the real one, so checking something needn't close the music.
        if (e.Args.Contains("--probe")) name += ".Probe";
#endif
        var show = new EventWaitHandle(false, EventResetMode.AutoReset, name + ".Show");

        // Only one copy at a time: a second start just brings the first one back. Unless that is an older telnes
        // from another folder: then this one takes its place (OlderCopy.cs).
        instance = new Mutex(true, name, out var first);
#if !DEBUG
        if (!first && OlderCopy.Close(name, Environment.ProcessPath ?? "", Updater.Current) && OlderCopy.TakeOver(instance))
        {
            first = true;
            OlderCopy.WaitForBrowser(YTMusicDesktop.MainWindow.DataDir());
        }
#endif
        if (!first)
        {
            show.Set();
            Shutdown();
            return;
        }

#if !DEBUG
        // An update downloaded before that never went in goes in now, before anything plays; setup then opens telnes again.
        var data = YTMusicDesktop.MainWindow.DataDir();
        if (!File.Exists(Path.Combine(data, "auto-update-off")) && WaitingUpdate.Take(Updater.Folder(data), Updater.Current) is { } waiting)
        {
            var then = e.Args.FirstOrDefault(a => a is YTMusicDesktop.MainWindow.StartHiddenArg or YTMusicDesktop.MainWindow.StartMinimizedArg) ?? "";
            try
            {
                if (Updater.Apply(new Updater.Ready(waiting.Version, waiting.File), then)) { Shutdown(); return; }
            }
            catch (Exception x) when (x is IOException or System.ComponentModel.Win32Exception) { } // (it's tried again when telnes is quit)
        }
#endif

        var window = new MainWindow(e.Args.Contains("--test-log"));
        if (e.Args.Contains(YTMusicDesktop.MainWindow.StartMinimizedArg)) window.StartMinimized();
        window.Show();
        if (e.Args.Contains(YTMusicDesktop.MainWindow.StartHiddenArg)) window.Hide(); // started with Windows: tray only

        var waiter = new Thread(() =>
        {
            while (show.WaitOne())
                Dispatcher.BeginInvoke(window.ShowFromTray);
        }) { IsBackground = true };
        waiter.Start();

        // An installer asks telnes to close by itself, so the song playing goes on after the update
        // (install.ps1 and src\TelnesSetup\Installer.cs use this name).
        var update = new EventWaitHandle(false, EventResetMode.AutoReset, name + ".Update");
        new Thread(() =>
        {
            update.WaitOne();
            Dispatcher.BeginInvoke(() => _ = window.CloseForUpdate());
        }) { IsBackground = true }.Start();
    }
}
