using System.Windows;

namespace YTMusicDesktop;

public partial class App : Application
{
    const string InstanceName = @"Local\YTMusicDesktop";
    Mutex? instance;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        var show = new EventWaitHandle(false, EventResetMode.AutoReset, InstanceName + ".Show");

        // Only one copy at a time: a second start just brings the first one back.
        instance = new Mutex(true, InstanceName, out var first);
        if (!first)
        {
            show.Set();
            Shutdown();
            return;
        }

        var window = new MainWindow(e.Args.Contains("--test-log"), e.Args.Contains("--bridge-test"));
        window.Show();

        var waiter = new Thread(() =>
        {
            while (show.WaitOne())
                Dispatcher.BeginInvoke(window.ShowFromTray);
        }) { IsBackground = true };
        waiter.Start();
    }
}
