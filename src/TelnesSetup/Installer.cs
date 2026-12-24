using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Threading;
using Microsoft.Win32;

namespace TelnesSetup;

sealed class Choices
{
    public bool DesktopShortcut = true;
    public bool StartWithWindows;
    public bool AutoUpdate = true;
}

/// <summary>What setup does: puts telnes in place, adds its shortcuts and its entry in Windows' app list, and
/// removes all of that again. Only for this Windows user, so no administrator rights are needed.
/// The sign-in, settings and downloads live in a separate folder and are kept unless removing asks otherwise.</summary>
static class Installer
{
    static readonly string LocalAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    public static readonly string DefaultTarget = Path.Combine(LocalAppData, "Programs", "telnes");
    public static readonly string DataDir = Path.Combine(LocalAppData, "YTMusicDesktop");
    public const string SetupName = "telnes-setup.exe";

    const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\telnes";
    const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    const string AppIdKey = @"Software\Classes\AppUserModelId\telnes.Music";
    // (These must match telnes itself: MainWindow.StartHiddenArg, App.InstanceName and the auto-update file.)
    public const string TrayArg = "--tray";
    const string InstanceName = @"Local\YTMusicDesktop";
    static string AutoUpdateOffFile => Path.Combine(DataDir, "auto-update-off");

    static string DesktopLink => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "telnes.lnk");
    static string StartMenuLink => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "telnes.lnk");

    /// <summary>The version installed in this folder, or null when telnes isn't there.</summary>
    public static string? InstalledVersion(string target)
    {
        var exe = Path.Combine(target, "telnes.exe");
        if (!File.Exists(exe)) return null;
        var v = FileVersionInfo.GetVersionInfo(exe).ProductVersion ?? "";
        var plus = v.IndexOf('+'); // (the build adds the code's fingerprint after a +)
        return plus > 0 ? v.Substring(0, plus) : v;
    }

    /// <summary>The choices as they are now, so an update or reinstall keeps them.</summary>
    public static Choices Current(bool test)
    {
        var c = new Choices();
        if (test) return c;
        var installed = InstalledVersion(DefaultTarget) != null;
        c.DesktopShortcut = !installed || File.Exists(DesktopLink);
        using (var run = Registry.CurrentUser.OpenSubKey(RunKey)) c.StartWithWindows = run?.GetValue("telnes") != null;
        c.AutoUpdate = !File.Exists(AutoUpdateOffFile);
        return c;
    }

    public static bool TelnesRunning(string target, bool test)
    {
        if (!test && Mutex.TryOpenExisting(InstanceName, out var m)) { m.Dispose(); return true; }
        return TelnesProcesses(target, test).Any();
    }

    /// <summary>The telnes programs running for this user. Every copy, wherever it was started from (an older
    /// telnes may run from the folder its download was unpacked to), since one telnes at a time uses the
    /// sign-in and settings. A test only looks in its own folder, so the real telnes is left alone.</summary>
    static Process[] TelnesProcesses(string target, bool test)
    {
        var full = Path.GetFullPath(target).TrimEnd('\\') + "\\";
        return Process.GetProcessesByName("telnes").Where(p =>
        {
            try
            {
                var file = p.MainModule?.FileName;
                if (file == null) return false;
                if (test) return file.StartsWith(full, StringComparison.OrdinalIgnoreCase);
                return FileVersionInfo.GetVersionInfo(file).ProductName == "telnes";
            }
            catch { return false; } // (another user's, or one that just ended)
        }).ToArray();
    }

    /// <summary>Asks a running telnes to close by itself, so the song playing goes on afterwards. False when none
    /// listens (it isn't running, or is 1.2.0 or older).</summary>
    static bool AskToClose()
    {
        try
        {
            if (!EventWaitHandle.TryOpenExisting(InstanceName + ".Update", out var ask)) return false;
            using (ask) return ask.Set();
        }
        catch (UnauthorizedAccessException) { return false; }
    }

    /// <summary>Waits for telnes to close by itself (an update it started), then closes what's left.</summary>
    /// <returns>True when telnes was opened again meanwhile: it's closed for the update, and has to be opened after it.</returns>
    public static bool CloseTelnes(string target, bool test, TimeSpan wait)
    {
        var until = DateTime.UtcNow + wait;
        var began = Process.GetCurrentProcess().StartTime;
        var again = false;
        for (; ; Thread.Sleep(300))
        {
            var running = TelnesProcesses(target, test);
            var late = running.Count(p => StartedAfter(p, began));
            again |= late > 0;
            if (running.Length == late || DateTime.UtcNow >= until) break;
        }
        foreach (var p in TelnesProcesses(target, test))
        {
            try { p.Kill(); p.WaitForExit(5000); } catch { }
        }
        Thread.Sleep(500); // (lets Windows let go of the files)
        return again;
    }

    static bool StartedAfter(Process p, DateTime time)
    {
        try { return p.StartTime > time; }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException) { return false; }
    }

    /// <summary>telnes was opened while it was being updated.</summary>
    public static bool OpenedMeanwhile { get; private set; }

    /// <summary>For testing: the only place a test looks for older copies in.</summary>
    public static string? LookIn { get; set; }

    /// <summary>Installs (or updates) telnes. progress gets a share from 0 to 1 and what's happening.</summary>
    /// <summary>updating: telnes started this and is closing by itself, so it gets a moment; otherwise it's
    /// closed at once (the button said so).</summary>
    /// <returns>Older copies of telnes still in other folders, for telling the person.</returns>
    public static List<OldCopies.Copy> Install(Payload payload, string target, Choices choices, bool test, bool updating, string setupExe, Action<double, string> progress)
    {
        StepOut();
        var parent = Path.GetDirectoryName(Path.GetFullPath(target))!;
        Directory.CreateDirectory(parent);
        var fresh = target + ".new";
        var old = target + ".old";
        DeleteFolder(fresh);

        // 1. Unpack next to the old copy first, so a failure leaves the old telnes working.
        progress(0, "Unpacking telnes");
        using (var zip = payload.Open())
        {
            var total = Math.Max(1, zip.Entries.Sum(e => e.Length));
            long done = 0;
            var root = Path.GetFullPath(fresh) + "\\";
            foreach (var entry in zip.Entries)
            {
                var path = Path.GetFullPath(Path.Combine(fresh, entry.FullName));
                if (!path.StartsWith(root, StringComparison.OrdinalIgnoreCase)) continue; // never outside the folder
                if (entry.FullName.EndsWith("/") || entry.FullName.EndsWith("\\")) { Directory.CreateDirectory(path); continue; }
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                entry.ExtractToFile(path, true);
                done += entry.Length;
                progress(0.8 * done / total, "Unpacking telnes");
            }
        }

        // 2. Swap the folders.
        progress(0.82, "Closing telnes");
        var version = payload.Version ?? InstalledVersion(fresh) ?? "";
        var oldCopies = test ? [] : RunningElsewhere(target, version);
        var closing = updating || (!test && AskToClose());
        OpenedMeanwhile = CloseTelnes(target, test, closing ? TimeSpan.FromSeconds(updating ? 20 : 8) : TimeSpan.Zero);
        progress(0.85, "Putting telnes in place");
        DeleteFolder(old);
        if (Directory.Exists(target)) Retry(() => Directory.Move(target, old));
        try { Retry(() => Directory.Move(fresh, target)); }
        catch
        {
            if (Directory.Exists(old) && !Directory.Exists(target)) Directory.Move(old, target);
            throw;
        }
        DeleteFolder(old);

        // 3. This program, without telnes inside, for removing it later.
        CopyProgram(setupExe, Path.Combine(target, SetupName));

        if (!test)
        {
            Register(target, version, choices);
            foreach (var c in OldCopies.Repoint(OldCopies.LinkFolders(), target, version)
                         .Concat(OldCopies.Unpacked(OldCopies.DownloadPlaces(), target, version)))
                OldCopies.Add(oldCopies, c.Folder, c.Version);
        }
        else if (LookIn != null) oldCopies = OldCopies.Unpacked([LookIn], target, version);
        progress(1, "Done");
        return oldCopies;
    }

    static List<OldCopies.Copy> RunningElsewhere(string target, string version)
    {
        var found = new List<OldCopies.Copy>();
        foreach (var p in TelnesProcesses(target, test: false))
        {
            try
            {
                var exe = p.MainModule!.FileName;
                var folder = Path.GetDirectoryName(exe)!;
                if (!string.Equals(folder, Path.GetFullPath(target).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase)
                    && OldCopies.OlderVersion(exe, version) is { } old) OldCopies.Add(found, folder, old);
            }
            catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException) { } // (just ended)
        }
        return found;
    }

    /// <summary>Leaves the folder setup was started in. Started by telnes, that is telnes' own folder when it was
    /// opened from its shortcut, and Windows doesn't let a folder be renamed or removed while a program is "in" it:
    /// the update failed with "A file couldn't be written" (found 2026-12-24, in 1.1.0 to 1.3.0).</summary>
    static void StepOut() => Environment.CurrentDirectory = Path.GetTempPath();

    static void CopyProgram(string from, string to)
    {
        var length = Payload.ProgramLength(from);
        using var input = new FileStream(from, FileMode.Open, FileAccess.Read, FileShare.Read);
        using var output = File.Create(to);
        var buffer = new byte[81920];
        long left = length;
        while (left > 0)
        {
            var n = input.Read(buffer, 0, (int)Math.Min(buffer.Length, left));
            if (n == 0) break;
            output.Write(buffer, 0, n);
            left -= n;
        }
    }

    static void Register(string target, string version, Choices choices)
    {
        var exe = Path.Combine(target, "telnes.exe");

        // Shortcuts: always in the Start menu; on the desktop when chosen.
        MakeShortcut(StartMenuLink, exe, target);
        if (choices.DesktopShortcut) MakeShortcut(DesktopLink, exe, target);
        else TryDelete(DesktopLink);

        // The name and icon Windows shows for telnes in its media controls.
        using (var key = Registry.CurrentUser.CreateSubKey(AppIdKey))
        {
            key.SetValue("DisplayName", "telnes");
            key.SetValue("IconUri", Path.Combine(target, "ui", "icon.png"));
        }

        using (var run = Registry.CurrentUser.CreateSubKey(RunKey))
        {
            if (choices.StartWithWindows) run.SetValue("telnes", $"\"{exe}\" {TrayArg}");
            else run.DeleteValue("telnes", false);
        }

        try
        {
            Directory.CreateDirectory(DataDir);
            if (choices.AutoUpdate) TryDelete(AutoUpdateOffFile);
            else File.WriteAllText(AutoUpdateOffFile, "Automatic updates are turned off.");
            // telnes starts in the language setup was shown in.
            File.WriteAllText(Path.Combine(DataDir, "lang"), L.Code);
        }
        catch (IOException) { }

        // telnes in Settings > Apps, where it can be removed like any app.
        using (var key = Registry.CurrentUser.CreateSubKey(UninstallKey))
        {
            var setup = Path.Combine(target, SetupName);
            key.SetValue("DisplayName", "telnes");
            key.SetValue("DisplayVersion", version);
            key.SetValue("Publisher", "telnes");
            key.SetValue("DisplayIcon", exe + ",0");
            key.SetValue("InstallLocation", target);
            key.SetValue("UninstallString", $"\"{setup}\" --uninstall");
            key.SetValue("QuietUninstallString", $"\"{setup}\" --uninstall --quiet");
            key.SetValue("URLInfoAbout", "https://github.com/telneshr/music-player");
            key.SetValue("NoModify", 1, RegistryValueKind.DWord);
            key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            key.SetValue("EstimatedSize", (int)Math.Min(int.MaxValue, FolderSize(target) / 1024), RegistryValueKind.DWord);
        }
    }

    /// <summary>Removes telnes. keepData: the sign-in, settings and downloads stay for a later install.</summary>
    public static void Uninstall(string target, bool keepData, bool test, Action<double, string> progress)
    {
        StepOut();
        progress(0.1, "Closing telnes");
        CloseTelnes(target, test, TimeSpan.Zero);
        progress(0.3, "Removing telnes");
        if (!test)
        {
            TryDelete(DesktopLink);
            TryDelete(StartMenuLink);
            Registry.CurrentUser.DeleteSubKeyTree(AppIdKey, false);
            Registry.CurrentUser.DeleteSubKeyTree(UninstallKey, false);
            using (var run = Registry.CurrentUser.OpenSubKey(RunKey, true)) run?.DeleteValue("telnes", false);
        }
        DeleteFolder(target);
        if (!keepData && !test)
        {
            progress(0.7, "Removing your sign-in and settings");
            DeleteFolder(DataDir);
        }
        progress(1, "Done");
    }

    // (Without its shortcut telnes is still installed: it isn't said to have failed.)
    static void MakeShortcut(string path, string exe, string folder)
    {
        try { ShellLink.Make(path, exe, folder, "telnes music player"); }
        catch (Exception e) when (e is System.Runtime.InteropServices.COMException or IOException or UnauthorizedAccessException) { }
    }

    static long FolderSize(string dir)
    {
        try { return new DirectoryInfo(dir).EnumerateFiles("*", SearchOption.AllDirectories).Sum(f => f.Length); }
        catch (IOException) { return 0; }
    }

    static void Retry(Action a)
    {
        for (var i = 0; ; i++)
        {
            try { a(); return; }
            catch (Exception e) when ((e is IOException or UnauthorizedAccessException) && i < 20) { Thread.Sleep(500); }
        }
    }

    static void DeleteFolder(string dir)
    {
        if (!Directory.Exists(dir)) return;
        try { Retry(() => Directory.Delete(dir, true)); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }

    static void TryDelete(string file)
    {
        try { if (File.Exists(file)) File.Delete(file); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }
}
