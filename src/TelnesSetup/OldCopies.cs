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
/// shortcuts are led to the telnes just installed, and setup says where the old copy lies. It never deletes it.</summary>
static class OldCopies
{
    public sealed class Copy(string folder, string version)
    {
        public string Folder { get; } = folder;
        public string Version { get; } = version;
    }

    /// <summary>The version of this telnes.exe, when it is telnes and older than `than`; else null. A copy in the
    /// folder it was built in is the developer's.</summary>
    public static string? OlderVersion(string exe, string than)
    {
        try
        {
            if (!string.Equals(Path.GetFileName(exe), "telnes.exe", StringComparison.OrdinalIgnoreCase) || !File.Exists(exe)) return null;
            if (exe.IndexOf(@"\bin\", StringComparison.OrdinalIgnoreCase) >= 0) return null;
            var info = FileVersionInfo.GetVersionInfo(exe);
            if (info.ProductName != "telnes") return null;
            var text = (info.ProductVersion ?? "").Split('+')[0];
            return Version.TryParse(text, out var v) && Version.TryParse(than, out var mine) && v < mine ? text : null;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException) { return null; }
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
