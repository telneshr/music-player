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
        SetCurrentProcessExplicitAppUserModelID(AppId);
        var show = new EventWaitHandle(false, EventResetMode.AutoReset, InstanceName + ".Show");

        // Only one copy at a time: a second start just brings the first one back.
        instance = new Mutex(true, InstanceName, out var first);
        if (!first)
        {
            show.Set();
            Shutdown();
            return;
        }

        var window = new MainWindow(e.Args.Contains("--test-log"));
        window.Show();
        if (e.Args.Contains(YTMusicDesktop.MainWindow.StartHiddenArg)) window.Hide(); // started with Windows: tray only

        var waiter = new Thread(() =>
        {
            while (show.WaitOne())
                Dispatcher.BeginInvoke(window.ShowFromTray);
        }) { IsBackground = true };
        waiter.Start();
    }
}
