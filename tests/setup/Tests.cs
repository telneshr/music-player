using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading;
using YTMusicDesktop;

namespace TelnesSetup;

static class L { public static string Code = "en"; }

static class Tests
{
    static int failed;
    static readonly string Me = Assembly.GetExecutingAssembly().Location;

    static void Test(string name, Action<string> run)
    {
        var root = Path.Combine(Path.GetTempPath(), "telnes-tests-" + Guid.NewGuid().ToString("N").Substring(0, 8));
        Directory.CreateDirectory(root);
        try { run(root); Console.WriteLine("ok    " + name); }
        catch (Exception e) { failed++; Console.WriteLine($"FAIL  {name}: {e.GetType().Name} {e.Message}"); }
        finally { Environment.CurrentDirectory = Path.GetTempPath(); try { Directory.Delete(root, true); } catch (IOException) { } }
    }

    static void Is<T>(T expected, T actual, string what)
    {
        if (!EqualityComparer<T>.Default.Equals(expected, actual)) throw new Exception($"{what}: \"{actual}\" instead of \"{expected}\"");
    }

    static string Folder(params string[] parts) => Directory.CreateDirectory(Path.Combine(parts)).FullName;

    /// <summary>A made-up telnes 1.0 in this folder.</summary>
    static string OldTelnes(string folder)
    {
        var exe = Path.Combine(folder, "telnes.exe");
        File.Copy(Me, exe);
        return exe;
    }

    static Payload Download(string root)
    {
        var zip = Path.Combine(root, "new.zip");
        using (var z = ZipFile.Open(zip, ZipArchiveMode.Create))
        {
            foreach (var (name, text) in new[] { ("new.txt", "new"), ("version.txt", "9.9.9") })
                using (var w = new StreamWriter(z.CreateEntry(name).Open())) w.Write(text);
        }
        return Payload.Find("", zip)!;
    }

    /// <summary>Stands in for a running telnes: holds the mark, says so, and stays until ended (or asked, when it listens).</summary>
    static int Sit(string name, bool listens)
    {
        using var mark = new Mutex(true, name);
        using var ask = listens ? new EventWaitHandle(false, EventResetMode.AutoReset, name + ".Update") : null;
        using (var up = EventWaitHandle.OpenExisting(name + ".Up")) up.Set();
        if (ask == null) Thread.Sleep(30000); else ask.WaitOne(30000);
        if (listens) File.WriteAllText(Me + ".closed", "by itself");
        mark.ReleaseMutex();
        return 0;
    }

    static (Process, Mutex) Running(string exe, string name, bool listens)
    {
        using var up = new EventWaitHandle(false, EventResetMode.AutoReset, name + ".Up");
        var p = Process.Start(new ProcessStartInfo(exe, "--sit " + name + (listens ? " listens" : "")) { UseShellExecute = false })!;
        if (!up.WaitOne(15000)) throw new Exception("the made-up telnes didn't start");
        return (p, new Mutex(false, name));
    }

    static int Main(string[] args)
    {
        if (args.Length > 1 && args[0] == "--sit") return Sit(args[1], args.Length > 2);

        foreach (var listens in new[] { false, true })
            Test("a newer telnes takes the place of an older one still running, which " + (listens ? "listens" : "doesn't listen (1.2.0 and older)"), root =>
            {
                var old = OldTelnes(Folder(root, "old", "app")); var mine = Path.Combine(Folder(root, "Programs", "telnes"), "telnes.exe");
                var name = @"Local\telnes-test-" + Guid.NewGuid().ToString("N");
                var (p, mark) = Running(old, name, listens);
                using (p) using (mark)
                {
                    try
                    {
                        Is(false, OlderCopy.Close(name, mine, new Version(1, 0, 0), root), "closed one that is as new");
                        Is(false, p.HasExited, "as new, and closed");
                        Is(true, OlderCopy.Close(name, mine, new Version(1, 3, 1), root), "closed");
                        Is(listens, File.Exists(old + ".closed"), "closed by itself");
                        Is(true, OlderCopy.TakeOver(mark), "took over");
                    }
                    finally { if (!p.HasExited) p.Kill(); p.WaitForExit(5000); }
                }
            });

        Test("telnes opened again during its update is opened after it", root =>
        {
            var target = Folder(root, "telnes");
            var name = @"Local\telnes-test-" + Guid.NewGuid().ToString("N");
            var (p, mark) = Running(OldTelnes(target), name, listens: false);
            using (p) using (mark)
            {
                var watch = Stopwatch.StartNew();
                Is(true, Installer.CloseTelnes(target, test: true, TimeSpan.FromSeconds(20)), "seen as opened again");
                Is(true, p.HasExited, "closed for the update");
                Is(true, watch.Elapsed.TotalSeconds < 10, "without the wait for the old one");
            }
            Is(false, Installer.CloseTelnes(target, test: true, TimeSpan.Zero), "none running");
        });

        Test("an update that never went in is taken at the next start, once", root =>
        {
            var folder = Folder(root, "updates");
            foreach (var f in new[] { "telnes-setup-1.2.0.exe", "telnes-setup-1.3.1.exe", "telnes-setup-1.3.10.exe", "telnes-setup-9.0.0.exe.part", "telnes-setup-.exe" })
                File.WriteAllText(Path.Combine(folder, f), "");
            Is(null, WaitingUpdate.Take(folder, new Version(1, 3, 10)), "when it's in already");
            Is("telnes-setup-1.3.10.exe", Path.GetFileName(WaitingUpdate.Take(folder, new Version(1, 3, 0))?.File), "the newest");
            Is(null, WaitingUpdate.Take(folder, new Version(1, 3, 0)), "a second time");
            Is(null, WaitingUpdate.Take(Path.Combine(root, "none"), new Version(1, 3, 0)), "no folder");
        });

        Test("which copy takes the other's place", _ =>
        {
            const string mine = @"C:\Programs\telnes\telnes.exe", zip = @"C:\Downloads\telnes\app\telnes.exe";
            var v = new Version(1, 3, 1);
            Is(true, OlderCopy.Replaces(mine, v, zip, "telnes", "1.0.0+abc"), "an older one elsewhere");
            Is(false, OlderCopy.Replaces(zip, new Version(1, 0, 0), mine, "telnes", "1.3.1"), "the older never the newer");
            Is(false, OlderCopy.Replaces(mine, v, zip, "telnes", "1.3.1"), "one as new");
            Is(false, OlderCopy.Replaces(mine, v, mine, "telnes", "1.0.0"), "the same folder");
            Is(false, OlderCopy.Replaces(mine, v, zip, "other", "1.0.0"), "another program");
            Is(false, OlderCopy.Replaces(mine, v, @"C:\code\bin\Debug\telnes.exe", "telnes", "1.0.0"), "a developer's build");
            Is(false, OlderCopy.Replaces(@"C:\code\bin\Debug\telnes.exe", v, zip, "telnes", "1.0.0"), "by a developer's build");
        });

        Test("an update started from telnes' own folder goes in (telnes was opened from its shortcut)", root =>
        {
            var target = Folder(root, "telnes");
            File.WriteAllText(Path.Combine(target, "old.txt"), "old");
            using var payload = Download(root);
            Environment.CurrentDirectory = target;
            Installer.Install(payload, target, new Choices(), test: true, updating: true, Me, (_, _) => { });
            Is(true, File.Exists(Path.Combine(target, "new.txt")), "new telnes in place");
            Is(false, File.Exists(Path.Combine(target, "old.txt")), "old telnes still there");
        });

        foreach (var name in new[] { "Šimić čđž", "Αθηνά 日本" })
            Test("a shortcut in an account's folder named " + name.Length + " letters outside the old character set", root =>
            {
                var folder = Folder(root, name);
                var exe = OldTelnes(folder);
                var link = Path.Combine(folder, "telnes.lnk");
                ShellLink.Make(link, exe, folder, "telnes music player");
                Is(exe, ShellLink.Target(link), "the shortcut's program");
            });

        Test("shortcuts to an older telnes elsewhere lead to the new one, others are left alone", root =>
        {
            var target = Folder(root, "Programs", "telnes");
            var mine = Path.Combine(target, "telnes.exe");
            File.WriteAllText(mine, "the new one");
            var old = OldTelnes(Folder(root, "Downloads", "telnes-windows-x64", "telnes", "app"));
            var desktop = Folder(root, "Desktop"); var start = Folder(root, "Start"); var deep = Folder(start, "Programs", "Startup");
            var other = Path.Combine(Folder(root, "Other"), "telnes.exe"); File.WriteAllText(other, "another program with that name");
            ShellLink.Make(Path.Combine(desktop, "telnes - Shortcut.lnk"), old, Path.GetDirectoryName(old)!, "");
            ShellLink.Make(Path.Combine(deep, "my music.lnk"), old, Path.GetDirectoryName(old)!, "");
            ShellLink.Make(Path.Combine(desktop, "other.lnk"), other, Path.GetDirectoryName(other)!, "");
            File.WriteAllText(Path.Combine(desktop, "broken.lnk"), "not a shortcut");
            var found = OldCopies.Repoint([desktop, start, Path.Combine(root, "not there")], target, "1.3.1");
            Is(mine, ShellLink.Target(Path.Combine(desktop, "telnes - Shortcut.lnk")), "the desktop's");
            Is(mine, ShellLink.Target(Path.Combine(deep, "my music.lnk")), "the start-up folder's");
            Is(other, ShellLink.Target(Path.Combine(desktop, "other.lnk")), "another program's");
            Is(1, found.Count, "old copies named");
            Is(Path.GetDirectoryName(old), found[0].Folder, "its folder");
            Is("1.0.0", found[0].Version, "its version");
            Is(true, File.Exists(old), "the old copy is never deleted");
        });

        Test("a telnes just as new, or a developer's build, keeps its shortcuts", root =>
        {
            var target = Folder(root, "Programs", "telnes");
            var links = Folder(root, "Desktop");
            var same = OldTelnes(Folder(root, "copy")); var built = OldTelnes(Folder(root, "code", "bin", "Debug"));
            ShellLink.Make(Path.Combine(links, "copy.lnk"), same, root, "");
            Is(0, OldCopies.Repoint([links], target, "1.0.0").Count, "as new");
            ShellLink.Make(Path.Combine(links, "copy.lnk"), built, root, "");
            Is(0, OldCopies.Repoint([links], target, "1.3.1").Count, "built");
            Is(built, ShellLink.Target(Path.Combine(links, "copy.lnk")), "the shortcut");
        });

        Test("an unpacked download of 1.0 is found, the installed telnes isn't taken for one", root =>
        {
            var downloads = Folder(root, "Downloads");
            var old = OldTelnes(Folder(downloads, "telnes-windows-x64", "telnes", "app"));
            var target = Path.GetDirectoryName(OldTelnes(Folder(downloads, "telnes installed")))!;
            OldTelnes(Folder(downloads, "holiday pictures"));
            var found = OldCopies.Unpacked([downloads, Path.Combine(root, "none")], target, "1.3.1");
            Is(1, found.Count, "found");
            Is(Path.GetDirectoryName(old), found[0].Folder, "where");
        });

        Console.WriteLine(failed == 0 ? "all fine" : failed + " failed");
        return failed;
    }
}
