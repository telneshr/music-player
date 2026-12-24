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
/// shortcuts are led to the telnes just installed, the unpacked download goes to the Recycle Bin (Remove), and of any
/// other old copy setup says where it lies.</summary>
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
        string[] broad = [.. DownloadPlaces(), Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), Path.GetTempPath()];
        for (var d = new DirectoryInfo(folder); d?.Parent != null; d = d.Parent)
        {
            if (broad.Any(b => b.Length > 0 && SameFolder(b, d.FullName))) continue;
            var git = Path.Combine(d.FullName, ".git");
            if (Directory.Exists(git) || File.Exists(git) || Safe(() => Directory.GetFiles(d.FullName, "*.csproj")).Length > 0) return true;
        }
        return false;
    }

    // What the 1.0 download held beside its "app" folder.
    static readonly string[] Beside = ["Install telnes.cmd", "Uninstall telnes.cmd", "install.ps1"];

    /// <summary>Whether this folder is the "app" of an unpacked 1.0 download, and nothing else.</summary>
    static bool IsDownload(string app, string target, string version)
    {
        var info = new DirectoryInfo(app);
        return string.Equals(info.Name, "app", StringComparison.OrdinalIgnoreCase) && info.Parent != null
            && (info.Attributes & FileAttributes.ReparsePoint) == 0
            && File.Exists(Path.Combine(app, "ui", "index.html")) && File.Exists(Path.Combine(info.Parent.FullName, Beside[0]))
            && OlderVersion(Path.Combine(app, "telnes.exe"), version) != null
            && !(Path.GetFullPath(target).TrimEnd('\\') + "\\").StartsWith(info.FullName.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>Takes the unpacked 1.0 downloads among these off the PC, once the new telnes stands in target. Only what
    /// the download held, and only by `recycle` (to the Recycle Bin; false when it can't): what can't go stays, and
    /// stays in the list. Never fails.</summary>
    /// <returns>How many went.</returns>
    public static int Remove(List<Copy> copies, string target, string version, Func<string, bool> recycle)
    {
        var gone = 0;
        if (version.Length == 0 || Installer.InstalledVersion(target) != version) return gone;
        foreach (var copy in copies.ToArray())
        {
            try
            {
                if (!IsDownload(copy.Folder, target, version)) continue;
                var top = Path.GetDirectoryName(Path.GetFullPath(copy.Folder).TrimEnd('\\'))!;
                if (!recycle(copy.Folder)) continue;
                copies.Remove(copy);
                gone++;
                foreach (var file in Beside.Select(n => Path.Combine(top, n)))
                    if (File.Exists(file) && File.ReadAllText(file).Contains("telnes")) recycle(file); // (another program's install.ps1 can lie there)
                // The folders it was unpacked to, when nothing is left in them. (Never one like Downloads.)
                for (var d = new DirectoryInfo(top); d != null && d.Name.IndexOf("telnes", StringComparison.OrdinalIgnoreCase) >= 0
                     && !d.EnumerateFileSystemInfos().Any(); d = d.Parent) d.Delete();
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException or System.Security.SecurityException) { }
        }
        return gone;
    }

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
