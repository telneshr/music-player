using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;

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

    static int Main()
    {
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
