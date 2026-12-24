using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Security.AccessControl;
using System.Threading;
using System.Windows.Automation;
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

    const string New = "2.0.0";

    /// <summary>A made-up new telnes, installed: this program's copy with its version changed in the file.</summary>
    static string Newer(string root)
    {
        var target = Folder(root, "Programs", "telnes");
        var bytes = File.ReadAllBytes(Me);
        byte[] from = System.Text.Encoding.Unicode.GetBytes("1.0.0"), to = System.Text.Encoding.Unicode.GetBytes(New);
        for (var i = 0; i + from.Length <= bytes.Length; i++)
            if (from.Select((b, k) => bytes[i + k] == b).All(x => x)) to.CopyTo(bytes, i);
        File.WriteAllBytes(Path.Combine(target, "telnes.exe"), bytes);
        Is(New, Installer.InstalledVersion(target), "the made-up new telnes");
        return target;
    }

    /// <summary>A made-up 1.0 download, unpacked here. Returns its "app" folder.</summary>
    static string Download10(string top)
    {
        var app = Folder(top, "app");
        OldTelnes(app);
        TelnesFiles(app);
        foreach (var f in new[] { "Install telnes.cmd", "Uninstall telnes.cmd", "install.ps1" }) File.WriteAllText(Path.Combine(top, f), "rem telnes");
        return app;
    }

    static readonly HashSet<string> Known = OldCopies.Known(null);

    static void TelnesFiles(string folder)
    {
        foreach (var f in new[] { "telnes.dll", "telnes.deps.json", "System.Runtime.dll", @"ui\index.html", @"ui\app.js", @"bridge\player-bridge.js" })
        {
            Folder(folder, Path.GetDirectoryName(f)!);
            File.WriteAllText(Path.Combine(folder, f), "");
        }
    }

    static string Left(string folder) => string.Join(" ", Directory.GetFiles(folder, "*", SearchOption.AllDirectories).Select(f => f.Substring(folder.Length + 1)).OrderBy(x => x));

    static List<OldCopies.Copy> Copies(params string[] folders) => folders.Select(f => new OldCopies.Copy(f, "1.0.0")).ToList();

    /// <summary>Stands in for the Recycle Bin: a folder.</summary>
    static Func<string, bool> Bin(string root) => path => { Directory.Move(path, Path.Combine(Folder(root, "bin"), Guid.NewGuid().ToString("N"))); return true; };

    /// <summary>Checks that this made-up thing is in the Recycle Bin, and takes it out: its two entries there, found by
    /// the made-up path written in one of them.</summary>
    static void FromBin(string path, string? holds)
    {
        var sid = System.Security.Principal.WindowsIdentity.GetCurrent().User!.Value;
        var bin = Path.Combine(Path.GetPathRoot(path), "$Recycle.Bin", sid);
        var note = Directory.GetFiles(bin, "$I*").Single(f => System.Text.Encoding.Unicode.GetString(File.ReadAllBytes(f)).TrimEnd('\0').EndsWith(path));
        var kept = Path.Combine(bin, "$R" + Path.GetFileName(note).Substring(2));
        Is(true, holds == null ? File.Exists(kept) : File.Exists(Path.Combine(kept, holds)), "in the bin");
        if (holds == null) File.Delete(kept); else Directory.Delete(kept, true);
        File.Delete(note);
    }

    /// <summary>Presses this button of the program's window, once it's there.</summary>
    static void Press(Process p, string id)
    {
        for (var watch = Stopwatch.StartNew(); watch.Elapsed.TotalSeconds < 20; Thread.Sleep(100))
        {
            var button = AutomationElement.RootElement.FindFirst(TreeScope.Children, new PropertyCondition(AutomationElement.ProcessIdProperty, p.Id))
                ?.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.AutomationIdProperty, id));
            if (button == null || !button.Current.IsEnabled || button.Current.IsOffscreen) continue;
            ((InvokePattern)button.GetCurrentPattern(InvokePattern.Pattern)).Invoke();
            return;
        }
        throw new Exception("no button " + id);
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
            Is(true, File.Exists(old), "the old copy, untouched by this");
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

        // ---------- older copies taken off the PC ----------
        Test("the unpacked 1.0 download goes, with the folders around it, and once only", root =>
        {
            var target = Newer(root); var app = Download10(Path.Combine(root, "Downloads", "telnes-windows-x64", "telnes"));
            var copies = Copies(app);
            Is(1, OldCopies.Remove(copies, target, New, Known, Bin(root)).Count, "removed");
            Is(false, Directory.Exists(Path.Combine(root, "Downloads", "telnes-windows-x64")), "the folders around it");
            Is(true, Directory.Exists(Path.Combine(root, "Downloads")), "Downloads");
            Is(true, File.Exists(Path.Combine(target, "telnes.exe")), "the new one");
            Is(0, OldCopies.Remove(Copies(app), target, New, Known, Bin(root)).Count, "a second time");
            Is(0, OldCopies.Unpacked([Path.Combine(root, "Downloads")], target, New).Count, "found a second time");
        });

        Test("a person's own file beside it stays, and so does another program's install.ps1", root =>
        {
            var target = Newer(root); var top = Path.Combine(root, "telnes"); var app = Download10(top);
            File.WriteAllText(Path.Combine(top, "my notes.txt"), "mine");
            File.WriteAllText(Path.Combine(top, "install.ps1"), "another program");
            Is(1, OldCopies.Remove(Copies(app), target, New, Known, Bin(root)).Count, "removed");
            Is("install.ps1 my notes.txt", string.Join(" ", Directory.GetFileSystemEntries(top).Select(Path.GetFileName).OrderBy(x => x)), "left");
        });

        Test("unpacked straight into a folder of the person's: that folder stays, though it's empty then", root =>
        {
            var target = Newer(root); var top = Path.Combine(root, "Downloads");
            Is(1, OldCopies.Remove(Copies(Download10(top)), target, New, Known, Bin(root)).Count, "removed");
            Is(true, Directory.Exists(top), "Downloads");
        });

        Test("no Recycle Bin: the copy stays, and is still named", root =>
        {
            var target = Newer(root); var app = Download10(Path.Combine(root, "telnes")); var copies = Copies(app);
            Is(0, OldCopies.Remove(copies, target, New, Known, _ => false).Count, "removed");
            Is(0, OldCopies.Remove(copies, target, New, Known, _ => throw new IOException("in use")).Count, "removed, with an error");
            Is(true, OldCopies.CanRemove(copies[0], target, New, Known), "still offered");
            Is(true, File.Exists(Path.Combine(app, "telnes.exe")) && File.Exists(Path.Combine(root, "telnes", "Install telnes.cmd")), "all there");
            Is(false, RecycleBin.Takes(@"\\server\share\telnes\app"), "a network drive's bin");
        });

        Test("everything else stays: another folder, a source tree, another program, one as new, a new one not in place", root =>
        {
            var target = Newer(root); var asked = new List<string>();
            bool Ask(string p) { asked.Add(p); return true; }
            var plain = Folder(root, "telnes copy"); OldTelnes(plain); // (without the files that tell it's all of telnes)
            var mixed = Folder(root, "programs"); OldTelnes(mixed); TelnesFiles(mixed); File.WriteAllText(Path.Combine(mixed, "paint.exe"), ""); // (System.Runtime.dll may be its)
            var git = Download10(Path.Combine(root, "code", "telnes")); Folder(root, "code", ".git");
            var project = Download10(Path.Combine(root, "code2", "telnes")); File.WriteAllText(Path.Combine(root, "code2", "x.csproj"), "");
            var tree = Download10(Path.Combine(root, ".claude", "worktrees", "a", "telnes"));
            var other = Download10(Path.Combine(root, "other")); File.WriteAllText(Path.Combine(other, "telnes.exe"), "another program");
            Is(0, OldCopies.Remove(Copies(plain, mixed, git, project, tree, other), target, New, Known, Ask).Count, "removed");
            var same = Download10(Path.Combine(root, "telnes same")); File.Copy(Path.Combine(target, "telnes.exe"), Path.Combine(same, "telnes.exe"), true);
            Is(0, OldCopies.Remove(Copies(same), target, New, Known, Ask).Count, "one as new");
            var old = Download10(Path.Combine(root, "telnes old"));
            Is(0, OldCopies.Remove(Copies(old), target, "9.9.9", Known, Ask).Count, "the new one isn't the version it should be");
            Is(0, OldCopies.Remove(Copies(old), Path.Combine(root, "nothing here"), New, Known, Ask).Count, "no new one in place");
            Is(0, asked.Count, "asked to go");
        });

        Test("a person's own files among telnes' own stay where they are; the rest goes as one", root =>
        {
            var target = Newer(root); var app = Folder(root, "My music"); OldTelnes(app); TelnesFiles(app);
            File.WriteAllText(Path.Combine(app, "song.mp3"), "mine"); File.WriteAllText(Path.Combine(app, "ui", "holiday.jpg"), "mine"); Folder(app, "empty");
            var before = Left(app);
            Is(0, OldCopies.Remove(Copies(app), target, New, Known, _ => false).Count, "removed without a bin");
            Is(before, Left(app), "put back");
            Is(1, OldCopies.Remove(Copies(app), target, New, Known, Bin(root)).Count, "removed");
            Is(@"song.mp3 ui\holiday.jpg", Left(app), "left");
            Is("empty ui", string.Join(" ", Directory.GetDirectories(app).Select(Path.GetFileName).OrderBy(x => x)), "folders left");
            Is(1, Directory.GetDirectories(Path.Combine(root, "bin")).Length, "things in the bin");
        });

        Test("one of telnes' files in use: all of them stay", root =>
        {
            var target = Newer(root); var app = Folder(root, "My music"); OldTelnes(app); TelnesFiles(app); File.WriteAllText(Path.Combine(app, "song.mp3"), "mine");
            var before = Left(app);
            using (File.Open(Path.Combine(app, "telnes.dll"), FileMode.Open, FileAccess.Read, FileShare.None))
                Is(0, OldCopies.Remove(Copies(app), target, New, Known, Bin(root)).Count, "removed");
            Is(before, Left(app), "there");
        });

        Test("a folder nothing can be written to: the copy stays, and isn't said to be gone", root =>
        {
            var target = Newer(root); var app = Folder(root, "My music"); OldTelnes(app); TelnesFiles(app); File.WriteAllText(Path.Combine(app, "song.mp3"), "mine");
            var before = Left(app); var info = new DirectoryInfo(app); var rights = info.GetAccessControl();
            var no = new FileSystemAccessRule(System.Security.Principal.WindowsIdentity.GetCurrent().User!, FileSystemRights.CreateDirectories | FileSystemRights.CreateFiles, AccessControlType.Deny);
            rights.AddAccessRule(no); info.SetAccessControl(rights);
            try { Is(0, OldCopies.Remove(Copies(app), target, New, Known, Bin(root)).Count, "removed"); Is(before, Left(app), "there"); }
            finally { rights.RemoveAccessRule(no); info.SetAccessControl(rights); }
        });

        Test("an old telnes that is running, with the real Recycle Bin: all of it stays", root =>
        {
            var target = Newer(root); var app = Folder(root, "telnes"); var exe = OldTelnes(app); TelnesFiles(app); var before = Left(app);
            var (p, mark) = Running(exe, @"Local\telnes-test-" + Guid.NewGuid().ToString("N"), listens: false);
            using (p) using (mark)
                try
                {
                    Is(0, OldCopies.Remove(Copies(app), target, New, Known, RecycleBin.Put).Count, "removed");
                    Is(before, Left(app), "there");
                }
                finally { if (!p.HasExited) p.Kill(); p.WaitForExit(5000); }
        });

        foreach (var answer in new[] { "askKeep", "closeX", "askMove", "update" })
            Test("the setup window: " + answer switch { "askKeep" => "\"Keep it\"", "closeX" => "closing it at the question", "askMove" => "\"Move to Recycle Bin\"", _ => "an update by itself asks nothing" }, root =>
            {
                var target = Path.Combine(root, "Programs", "telnes"); var places = Folder(root, "Downloads");
                var app = Download10(Path.Combine(places, "telnes")); File.WriteAllText(Path.Combine(places, "telnes", "mine.txt"), "mine");
                if (answer == "askMove" && !RecycleBin.Takes(app)) { Console.WriteLine("      (this PC's bin is off: not tried)"); return; }
                var zip = Path.Combine(root, "new.zip");
                using (var z = ZipFile.Open(zip, ZipArchiveMode.Create))
                {
                    z.CreateEntryFromFile(Path.Combine(Newer(Folder(root, "made")), "telnes.exe"), "telnes.exe");
                    using var w = new StreamWriter(z.CreateEntry("version.txt").Open()); w.Write(New);
                }
                var setup = Path.Combine(Path.GetDirectoryName(Me)!, @"..\..\..\..\..\src\TelnesSetup\bin\Debug\net48\telnes-setup.exe");
                var before = Left(places);
                using var p = Process.Start(new ProcessStartInfo(Path.GetFullPath(setup), $"--target \"{target}\" --payload \"{zip}\" --old-in \"{places}\" --lang en" + (answer == "update" ? " --update --then none" : "")) { UseShellExecute = false })!;
                try
                {
                    if (answer != "update")
                    {
                        Press(p, "installBtn");
                        Press(p, answer);
                        if (answer != "closeX") Press(p, "doneClose");
                    }
                    Is(true, p.WaitForExit(20000), "setup closed");
                }
                finally { if (!p.HasExited) p.Kill(); }
                Is(New, Installer.InstalledVersion(target), "the new telnes");
                if (answer != "askMove") { Is(before, Left(places), "the old copy"); return; }
                Is(@"telnes\mine.txt", Left(places), "left");
                FromBin(app, "telnes.exe"); foreach (var f in new[] { "Install telnes.cmd", "Uninstall telnes.cmd", "install.ps1" }) FromBin(Path.Combine(places, "telnes", f), null);
            });

        Test("a stray project file in the temporary folder, or Downloads, doesn't keep an old copy", root =>
        {
            var stray = Path.Combine(Path.GetTempPath(), "telnes-test-" + Guid.NewGuid().ToString("N") + ".csproj");
            File.WriteAllText(stray, "");
            try { Is(1, OldCopies.Remove(Copies(Download10(Path.Combine(root, "telnes"))), Newer(root), New, Known, Bin(root)).Count, "removed"); }
            finally { File.Delete(stray); }
        });

        Test("telnes.old and telnes.new beside the installed one are gone after installing", root =>
        {
            var target = Folder(root, "telnes");
            File.WriteAllText(Path.Combine(Folder(root, "telnes.old"), "a.txt"), ""); File.WriteAllText(Path.Combine(Folder(root, "telnes.new"), "a.txt"), "");
            using var payload = Download(root);
            for (var i = 0; i < 2; i++) Installer.Install(payload, target, new Choices(), test: true, updating: false, Me, (_, _) => { });
            Is(false, Directory.Exists(target + ".old") || Directory.Exists(target + ".new"), "left over");
        });

        Test("the Recycle Bin itself: a made-up folder is in it, and can be brought back", root =>
        {
            var folder = Folder(root, "telnes-test-bin"); File.WriteAllText(Path.Combine(folder, "a.txt"), "made up");
            if (!RecycleBin.Takes(folder)) { Console.WriteLine("      (this PC's bin is off: not tried)"); return; }
            Is(true, RecycleBin.Put(folder), "put there");
            Is(false, Directory.Exists(folder), "still where it was");
            FromBin(folder, "a.txt");
        });

        Console.WriteLine(failed == 0 ? "all fine" : failed + " failed");
        return failed;
    }
}
