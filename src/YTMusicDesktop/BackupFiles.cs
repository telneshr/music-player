using System.IO;
using System.Text;
using System.Text.RegularExpressions;

namespace YTMusicDesktop;

/// <summary>
/// Backup files on the disk: written whole or not at all, read with a limit, listed and tidied. What's in them is
/// decided by the interface (ui/backupmodel.js); here only the first line's beginning is looked at. No part of the
/// window is used, so it's tested on its own (tests/backupfiles).
/// </summary>
static class BackupFiles
{
    public const string Extension = ".telnes-backup", UndoName = "restore-undo.json";
    /// <summary>A telnes backup is a few MB: anything past this isn't one, and isn't read.</summary>
    public const long MostBytes = 200_000_000;
    const string Start = "{\"telnes\":\"backup\"";
    static readonly UTF8Encoding Utf8 = new(false);
    // The names telnes gives its own copies. Only files called this are ever deleted.
    static readonly Regex OwnName = new(@"\Atelnes (?:copy|before a restore) \d{4}-\d\d-\d\d \d{6}\.telnes-backup\z", RegexOptions.CultureInvariant);

    public static string NameFor(string kind, DateTime now) => kind switch
    {
        "auto" => $"telnes copy {now:yyyy-MM-dd HHmmss}{Extension}",
        "before" => $"telnes before a restore {now:yyyy-MM-dd HHmmss}{Extension}",
        _ => $"telnes backup {now:yyyy-MM-dd}{Extension}",
    };

    public static bool IsOwnName(string name) => OwnName.IsMatch(name);

    /// <summary>
    /// Writes a file so that the name only ever stands for a whole one: beside it first, down to the disk, read back,
    /// and only then in its place (the old one, if any, stays until then). Null when it worked, else why not:
    /// "secret" (it holds one of the texts in <paramref name="secrets"/>; nothing is written) or "write".
    /// </summary>
    public static string? Write(string path, string text, IEnumerable<string>? secrets = null)
    {
        foreach (var s in secrets ?? [])
            if (s.Length >= 8 && text.Contains(s, StringComparison.Ordinal)) return "secret";
        var part = path + ".part";
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
            var bytes = Utf8.GetBytes(text);
            using (var f = new FileStream(part, FileMode.Create, FileAccess.Write, FileShare.None))
            {
                f.Write(bytes);
                f.Flush(true);
            }
            if (!File.ReadAllBytes(part).AsSpan().SequenceEqual(bytes)) throw new IOException("read back differently");
            File.Move(part, path, true);
            return null;
        }
        catch (Exception e) when (Disk(e))
        {
            try { File.Delete(part); } catch (Exception x) when (Disk(x)) { }
            return "write";
        }
    }

    /// <summary>What can be a key in a key file's text: all of it, and each long piece of it, for one that also has a
    /// name, a second line or JSON around it. (With a digit in it, and no address: those aren't keys.)</summary>
    public static IEnumerable<string> KeysIn(string text) =>
        Regex.Split(text, @"[\s""'`,;:{}\[\]()<>=]+").Where(p => p.Length >= 16 && p.Any(char.IsAsciiDigit) && !p.Contains("//")).Prepend(text.Trim()).Distinct();

    /// <summary>A backup file's text, or why it can't be one: "big", "foreign" (another kind of file) or "open".</summary>
    public static (string? text, string? why) Read(string path, long most = MostBytes)
    {
        try
        {
            using var f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
            var head = new byte[64];
            var n = f.ReadAtLeast(head, head.Length, false);
            if (!Utf8.GetString(head, 0, n).TrimStart('\uFEFF').StartsWith(Start, StringComparison.Ordinal)) return (null, "foreign");
            if (f.Length > most) return (null, "big");
            f.Position = 0;
            using var r = new StreamReader(f, Utf8);
            return (r.ReadToEnd(), null);
        }
        catch (Exception e) when (Disk(e)) { return (null, "open"); }
    }

    public record Copy(string Name, string Head);

    /// <summary>The copies in telnes' own folder, each with its first line ("" when it can't be read).</summary>
    public static List<Copy> List(string dir)
    {
        var list = new List<Copy>();
        try
        {
            if (!Directory.Exists(dir)) return list;
            foreach (var path in Directory.EnumerateFiles(dir, "*" + Extension))
            {
                var name = Path.GetFileName(path);
                if (IsOwnName(name)) list.Add(new Copy(name, FirstLine(path)));
            }
        }
        catch (Exception e) when (Disk(e)) { }
        return list;
    }

    static string FirstLine(string path)
    {
        try
        {
            using var f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            var b = new byte[8192];
            var n = f.ReadAtLeast(b, b.Length, false);
            var end = Array.IndexOf(b, (byte)'\n', 0, n);
            return end > 0 ? Utf8.GetString(b, 0, end).TrimStart('\uFEFF') : "";
        }
        catch (Exception e) when (Disk(e)) { return ""; }
    }

    /// <summary>Deletes copies telnes made itself, by name; anything else stays, whatever the name says.</summary>
    public static int Drop(string dir, IEnumerable<string> names)
    {
        var n = 0;
        foreach (var name in names)
            if (IsOwnName(name))
                try { var p = Path.Combine(dir, name); if (File.Exists(p)) { File.Delete(p); n++; } } catch (Exception e) when (Disk(e)) { }
        return n;
    }

    /// <summary>True when the file is there and holds exactly this text.</summary>
    public static bool Says(string path, string text)
    {
        try { return File.Exists(path) && File.ReadAllText(path) == text; }
        catch (Exception e) when (Disk(e)) { return false; }
    }

    public static bool Disk(Exception e) => e is IOException or UnauthorizedAccessException or NotSupportedException or ArgumentException or System.Security.SecurityException;
}
