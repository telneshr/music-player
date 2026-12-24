using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading;

namespace YTMusicDesktop;

/// <summary>Only one telnes runs at a time, and a second start brings the first one to the front. When that first one was
/// an older telnes from another folder (1.0 was a zip that runs from wherever it was unpacked), opening the new one
/// showed the old one (a friend's PC, 2026-12-24). So the newer one asks the older one to close and takes its place.
/// Never the other way round, never one from the same folder (an update is under way then), and never a copy in the
/// folder it was built in (the developer's, or a test copy).</summary>
static class OlderCopy
{
    /// <summary>Does the telnes at `mine` take the place of the program at `other`?</summary>
    public static bool Replaces(string mine, Version version, string other, string? product, string? otherVersion) =>
        product == "telnes" && !Built(mine) && !Built(other)
        && !string.Equals(Path.GetDirectoryName(Path.GetFullPath(mine)), Path.GetDirectoryName(Path.GetFullPath(other)), StringComparison.OrdinalIgnoreCase)
        && Version.TryParse((otherVersion ?? "").Split('+')[0], out var v) && v < version;

    static bool Built(string exe) => exe.IndexOf(@"\bin\", StringComparison.OrdinalIgnoreCase) >= 0;

    /// <summary>Closes older copies running from other folders. True when there was one and none is left.
    /// instance: the name they share (App.InstanceName). only: for tests, a folder to stay inside.</summary>
    public static bool Close(string instance, string mine, Version version, string? only = null)
    {
        var old = Process.GetProcessesByName("telnes").Where(p =>
        {
            try
            {
                if (p.SessionId != Process.GetCurrentProcess().SessionId || p.MainModule?.FileName is not { } exe) return false;
                if (only != null && !exe.StartsWith(only, StringComparison.OrdinalIgnoreCase)) return false;
                var info = FileVersionInfo.GetVersionInfo(exe);
                return Replaces(mine, version, exe, info.ProductName, info.ProductVersion);
            }
            catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException or IOException) { return false; } // (just ended, or not ours to look at)
        }).ToList();
        if (old.Count == 0) return false;
        // Asked first (1.3.0 and newer listen), so the song playing goes on in this one. Then ended.
        try
        {
            if (EventWaitHandle.TryOpenExisting(instance + ".Update", out var ask))
            {
                using (ask) ask.Set();
                var until = DateTime.UtcNow.AddSeconds(8);
                foreach (var p in old) p.WaitForExit(Math.Max(0, (int)(until - DateTime.UtcNow).TotalMilliseconds));
            }
        }
        catch (UnauthorizedAccessException) { }
        foreach (var p in old)
        {
            try { if (!p.HasExited) { p.Kill(); p.WaitForExit(5000); } }
            catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException) { }
        }
        return old.All(Gone);
    }

    static bool Gone(Process p)
    {
        try { return p.HasExited; }
        catch (System.ComponentModel.Win32Exception) { return false; }
    }

    /// <summary>Waits until the closed copy's browser let go of the sign-in and settings (it holds a file there while it
    /// runs, and a second browser on the same folder with other switches is refused).</summary>
    public static void WaitForBrowser(string dataDir, int seconds = 6)
    {
        var until = DateTime.UtcNow.AddSeconds(seconds);
        foreach (var folder in new[] { "WebView2", "WebView2-ui" })
        {
            var file = Path.Combine(dataDir, folder, "EBWebView", "lockfile");
            while (DateTime.UtcNow < until && InUse(file)) Thread.Sleep(100);
        }
    }

    static bool InUse(string file)
    {
        try { using (new FileStream(file, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) return false; }
        catch (Exception e) when (e is FileNotFoundException or DirectoryNotFoundException) { return false; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return true; }
    }

    /// <summary>Holds the "only one telnes" mark once the copy that held it is gone.</summary>
    public static bool TakeOver(Mutex mark)
    {
        try { return mark.WaitOne(3000); }
        catch (AbandonedMutexException) { return true; } // (it was ended without giving it back: it's this one's now)
    }
}
