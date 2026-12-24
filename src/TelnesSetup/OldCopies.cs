using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;

namespace TelnesSetup;

/// <summary>An older telnes in another folder. telnes 1.0 was a zip: it also runs straight from the folder it was
/// unpacked to, and a taskbar pin or a shortcut made there kept opening it after setup had installed the new one
/// (a friend's PC, 2026-12-24). Its "Install telnes.cmd" also puts 1.0 back in the place of the new one. So the
/// shortcuts are led to the telnes just installed, and setup asks whether the old copy may go to the Recycle Bin
/// (Remove). One that stays is named, with where it lies.</summary>
static class OldCopies
{
    public sealed class Copy(string folder, string version)
    {
        public string Folder { get; } = folder;
        public string Version { get; } = version;
    }

    /// <summary>The version of this telnes.exe, when it is telnes and older than `than`; else null. A copy in the
    /// folder it was built in, or anywhere in a source tree, is the developer's.</summary>
    public static string? OlderVersion(string exe, string than)
    {
        try
        {
            if (!string.Equals(Path.GetFileName(exe), "telnes.exe", StringComparison.OrdinalIgnoreCase) || !File.Exists(exe)) return null;
            if (exe.IndexOf(@"\bin\", StringComparison.OrdinalIgnoreCase) >= 0) return null;
            var info = FileVersionInfo.GetVersionInfo(exe);
            if (info.ProductName != "telnes") return null;
            var text = (info.ProductVersion ?? "").Split('+')[0];
            return Version.TryParse(text, out var v) && Version.TryParse(than, out var mine) && v < mine && !InSourceTree(Path.GetDirectoryName(Path.GetFullPath(exe))!) ? text : null;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException) { return null; }
    }

    static bool InSourceTree(string folder)
    {
        if ((folder + "\\").IndexOf(@"\.claude\worktrees\", StringComparison.OrdinalIgnoreCase) >= 0) return true;
        // (A stray project file in a folder everything lies in, like Downloads, doesn't make it all a source tree.)
        for (var d = new DirectoryInfo(folder); d?.Parent != null; d = d.Parent)
        {
            if (IsBroad(d.FullName)) continue;
            var git = Path.Combine(d.FullName, ".git");
            if (Directory.Exists(git) || File.Exists(git) || Safe(() => Directory.GetFiles(d.FullName, "*.csproj")).Length > 0) return true;
        }
        return false;
    }

    // What the 1.0 download held beside its "app" folder.
    static readonly string[] Beside = ["Install telnes.cmd", "Uninstall telnes.cmd", "install.ps1"];

    static string Slim(string path) => path.Replace('/', '\\').ToLowerInvariant();

    /// <summary>The files telnes itself brings, by their place in its folder: those of 1.0 to 1.3.0 (telnes-files.txt)
    /// and those of the telnes being installed.</summary>
    public static HashSet<string> Known(Payload? payload)
    {
        var known = new HashSet<string>();
        using (var list = typeof(OldCopies).Assembly.GetManifestResourceStream("telnes-files.txt")!)
        using (var lines = new StreamReader(list))
            while (lines.ReadLine() is { } line) if (line.Length > 0) known.Add(Slim(line));
        if (payload != null) using (var zip = payload.Open()) foreach (var e in zip.Entries) if (e.Name.Length > 0) known.Add(Slim(e.FullName));
        return known;
    }

    /// <summary>What lies in an old telnes' folder: its own files, and whether there is anything else.</summary>
    sealed class Contents { public List<string> Own = []; public bool Others; }

    /// <summary>Null when telnes' files can't be told from another program's for sure: then the copy isn't touched.</summary>
    static Contents? Look(string folder, string target, string version, HashSet<string> known)
    {
        var info = new DirectoryInfo(folder);
        if (!info.Exists || (info.Attributes & FileAttributes.ReparsePoint) != 0
            || !new[] { "telnes.dll", "telnes.deps.json", @"ui\index.html" }.All(f => File.Exists(Path.Combine(folder, f)))
            || OlderVersion(Path.Combine(folder, "telnes.exe"), version) == null
            || (Path.GetFullPath(target).TrimEnd('\\') + "\\").StartsWith(info.FullName.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase)) return null;
        var c = new Contents();
        var root = info.FullName.TrimEnd('\\') + "\\";
        void Walk(DirectoryInfo d)
        {
            var any = false;
            foreach (var e in d.EnumerateFileSystemInfos())
            {
                any = true;
                if ((e.Attributes & FileAttributes.ReparsePoint) != 0) c.Others = true;
                else if (e is DirectoryInfo sub) Walk(sub);
                else if (known.Contains(Slim(e.FullName.Substring(root.Length)))) c.Own.Add(e.FullName);
                else c.Others = true;
            }
            if (!any) c.Others = true; // (an empty folder isn't telnes')
        }
        Walk(info);
        // (Another program in the same folder may use files of the same names: .NET's.)
        var strange = info.EnumerateFiles().Any(f => (f.Extension.Equals(".exe", StringComparison.OrdinalIgnoreCase) || f.Extension.Equals(".dll", StringComparison.OrdinalIgnoreCase)
            || f.Name.EndsWith(".deps.json", StringComparison.OrdinalIgnoreCase)) && !known.Contains(Slim(f.Name)));
        return strange ? null : c;
    }

    /// <summary>Whether setup can offer to take this one off the PC.</summary>
    public static bool CanRemove(Copy copy, string target, string version, HashSet<string> known)
    {
        try { return Look(copy.Folder, target, version, known) != null; }
        catch (Exception e) when (IsFileTrouble(e)) { return false; }
    }

    static bool IsFileTrouble(Exception e) => e is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException or System.Security.SecurityException;

    /// <summary>Takes these older copies off the PC (the person said yes to each), once the new telnes stands in target.
    /// Only the files telnes brought, and only by `recycle` (to the Recycle Bin; false when it can't): a copy that
    /// can't go stays as it was. Never fails.</summary>
    /// <returns>The ones that went.</returns>
    public static List<Copy> Remove(IEnumerable<Copy> chosen, string target, string version, HashSet<string> known, Func<string, bool> recycle)
    {
        var gone = new List<Copy>();
        if (version.Length == 0 || Installer.InstalledVersion(target) != version) return gone;
        foreach (var copy in chosen)
        {
            try
            {
                var folder = Path.GetFullPath(copy.Folder).TrimEnd('\\');
                if (Look(folder, target, version, known) is not { } c) continue;
                var top = Path.GetDirectoryName(folder);
                var download = top != null && Path.GetFileName(folder).Equals("app", StringComparison.OrdinalIgnoreCase) && File.Exists(Path.Combine(top, Beside[0]));
                if (!(c.Others || IsBroad(folder) ? RecycleSome(folder, c.Own, copy.Version, recycle) : recycle(folder))) continue;
                gone.Add(copy);
                if (download)
                    foreach (var file in Beside.Select(n => Path.Combine(top!, n)))
                        if (File.Exists(file) && File.ReadAllText(file).Contains("telnes")) recycle(file); // (another program's install.ps1 can lie there)
                // The folders it was unpacked to, when nothing is left in them. (Never one like Downloads.)
                for (var d = download && top != null ? new DirectoryInfo(top) : null; d != null && d.Name.IndexOf("telnes", StringComparison.OrdinalIgnoreCase) >= 0
                     && d.Exists && !d.EnumerateFileSystemInfos().Any(); d = d.Parent) d.Delete();
            }
            catch (Exception e) when (IsFileTrouble(e)) { }
        }
        return gone;
    }

    // Something of the person's lies among telnes' files: telnes' own are put in a folder first, so they're one thing in
    // the Recycle Bin and can be brought back together. If any of it fails, they're put back.
    static bool RecycleSome(string folder, List<string> own, string version, Func<string, bool> recycle)
    {
        var aside = Path.Combine(folder, $"telnes {version} (old)");
        if (Directory.Exists(aside) || File.Exists(aside)) return false;
        var moved = new List<(string From, string To)>();
        var gone = false;
        try
        {
            foreach (var file in own)
            {
                var to = Path.Combine(aside, file.Substring(folder.TrimEnd('\\').Length + 1));
                Directory.CreateDirectory(Path.GetDirectoryName(to)!);
                File.Move(file, to);
                moved.Add((file, to));
            }
            if (gone = recycle(aside))
            {
                // (Folders of telnes' that are empty now; one with something in it stays.)
                foreach (var d in own.Select(f => Path.GetDirectoryName(f)!).Distinct().OrderByDescending(d => d.Length))
                    for (var x = d; x.Length > folder.TrimEnd('\\').Length && Directory.Exists(x) && !Directory.EnumerateFileSystemEntries(x).Any(); x = Path.GetDirectoryName(x)!)
                        Directory.Delete(x);
                return true;
            }
        }
        catch (Exception e) when (IsFileTrouble(e)) { }
        if (gone) return true;
        foreach (var (from, to) in moved)
            try { if (File.Exists(to)) File.Move(to, from); } catch (Exception e) when (IsFileTrouble(e)) { }
        try { if (Directory.Exists(aside) && !Directory.EnumerateFiles(aside, "*", SearchOption.AllDirectories).Any()) Directory.Delete(aside, true); } catch (Exception e) when (IsFileTrouble(e)) { }
        return false;
    }

    // Folders everything lies in, not one program's.
    static bool IsBroad(string folder) =>
        new[] { Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), Path.GetTempPath() }.Concat(DownloadPlaces()).Any(b => b.Length > 0 && SameFolder(b, folder));

    static bool SameFolder(string a, string b) =>
        string.Equals(Path.GetFullPath(a).TrimEnd('\\'), Path.GetFullPath(b).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase);

    /// <summary>Where shortcuts to telnes can be: the desktop, the Start menu (with its start-up folder) and what's
    /// pinned to the taskbar or, in older Windows, to Start.</summary>
    public static string[] LinkFolders()
    {
        var pinned = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), @"Microsoft\Internet Explorer\Quick Launch");
        return
        [
            Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
            Environment.GetFolderPath(Environment.SpecialFolder.StartMenu),
            Environment.GetFolderPath(Environment.SpecialFolder.Startup),
            pinned,
            Path.Combine(pinned, @"User Pinned\TaskBar"),
            Path.Combine(pinned, @"User Pinned\StartMenu"),
        ];
    }

    /// <summary>Leads every shortcut there that opens an older telnes elsewhere to the one in target. Returns those
    /// older copies.</summary>
    public static List<Copy> Repoint(IEnumerable<string> folders, string target, string version)
    {
        var found = new List<Copy>();
        foreach (var link in folders.SelectMany(Links).Distinct(StringComparer.OrdinalIgnoreCase))
        {
            try
            {
                var exe = ShellLink.Target(link);
                if (exe.Length == 0 || OlderVersion(exe, version) is not { } old) continue;
                var folder = Path.GetDirectoryName(Path.GetFullPath(exe))!;
                if (SameFolder(folder, target)) continue;
                Add(found, folder, old);
                ShellLink.Repoint(link, Path.Combine(target, "telnes.exe"), target);
            }
            catch (Exception e) when (e is COMException or IOException or UnauthorizedAccessException or ArgumentException) { } // (that one stays as it was)
        }
        return found;
    }

    // (The Start menu has folders of its own; two deep is enough, and a folder that can't be read is left out.)
    static IEnumerable<string> Links(string folder) => Under(folder, 2).SelectMany(d => Safe(() => Directory.GetFiles(d, "*.lnk")));

    static IEnumerable<string> Under(string folder, int deep)
    {
        if (string.IsNullOrEmpty(folder) || !Directory.Exists(folder)) return [];
        return deep == 0 ? [folder] : new[] { folder }.Concat(Safe(() => Directory.GetDirectories(folder)).SelectMany(d => Under(d, deep - 1)));
    }

    static string[] Safe(Func<string[]> read)
    {
        try { return read(); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return []; }
    }

    /// <summary>Unpacked downloads of 1.0 (a folder with "app\telnes.exe"), where downloads usually are: only folders
    /// named after telnes are looked into.</summary>
    public static List<Copy> Unpacked(IEnumerable<string> places, string target, string version)
    {
        var found = new List<Copy>();
        foreach (var folder in places.Where(p => !string.IsNullOrEmpty(p) && Directory.Exists(p))
                     .SelectMany(p => Safe(() => Directory.GetDirectories(p, "*telnes*"))).SelectMany(d => Under(d, 2)))
            if (!SameFolder(folder, target) && OlderVersion(Path.Combine(folder, "telnes.exe"), version) is { } old) Add(found, folder, old);
        return found;
    }

    public static string[] DownloadPlaces()
    {
        var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        return
        [
            Path.Combine(home, "Downloads"),
            Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
            Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
        ];
    }

    public static void Add(List<Copy> list, string folder, string version)
    {
        if (!list.Any(c => SameFolder(c.Folder, folder))) list.Add(new Copy(folder, version));
    }
}
