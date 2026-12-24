using System;
using System.IO;
using System.Linq;

namespace YTMusicDesktop;

/// <summary>An update downloaded earlier that never went in. It installs when telnes is quit, but the window's X only
/// hides telnes, so somebody who then turns the PC off never quits it and stayed on the old version for good. Such an
/// update goes in at the next start, before anything plays. Tried once for each version: one that fails must not
/// stand in the way every time telnes is opened.</summary>
static class WaitingUpdate
{
    const string Start = "telnes-setup-", End = ".exe";

    /// <summary>The setup file waiting in this folder, newer than `current`, or null. The one returned counts as tried.</summary>
    public static (Version Version, string File)? Take(string folder, Version current)
    {
        try
        {
            if (!Directory.Exists(folder)) return null;
            var newest = Directory.GetFiles(folder, Start + "*" + End)
                .Select(f => (Version: Version.TryParse(Middle(Path.GetFileName(f)), out var v) ? v : null, File: f))
                .Where(x => x.Version != null && x.Version > current).OrderByDescending(x => x.Version).FirstOrDefault();
            if (newest.Version == null) return null;
            var tried = Path.Combine(folder, "tried-" + newest.Version);
            if (File.Exists(tried)) return null;
            File.WriteAllText(tried, "");
            return (newest.Version, newest.File);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return null; }
    }

    static string Middle(string name) => name.Substring(Start.Length, name.Length - Start.Length - End.Length);
}
