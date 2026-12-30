using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;

namespace YTMusicDesktop;

/// <summary>
/// The characters Omnilingual hears beside the Latin letters (Chinese, Japanese, Korean, Arabic...), each
/// with its number in the model's answer. The model has always had them (10,288 characters of every script),
/// but its vocab file here names only the Latin ones; the rest are in omni-letters.json, which comes with the
/// app. A song's lyrics decide which of them are listened for (see AiTiming.ExtraFor). Cyrillic and Greek
/// aren't among them: those lyrics go to the model in Latin letters.
/// </summary>
static class AiLetters
{
    const string Resource = "omni-letters.json";
    static readonly Lazy<Dictionary<char, int>> known = new(Load);
    static readonly Lazy<Dictionary<char, int[]>> heard = new(WithTwins);

    /// <summary>Whether it's a character the model hears (or the same one written the other way).</summary>
    public static bool Hears(char c) => c > 0x24F && heard.Value.ContainsKey(c);
    /// <summary>Its numbers in the model's answer: its own, and those of the same character written another way.</summary>
    public static int[] IdsOf(char c) => heard.Value.TryGetValue(c, out var ids) ? ids : [];
    /// <summary>All of them, for the interface (which offers the AI only for lyrics it can hear).</summary>
    public static string All => new(heard.Value.Keys.Order().ToArray());

    /// <summary>Whether the character is a syllable of its own (Chinese, kana, a Korean block): said again, it's
    /// sung again, never one sound held.</summary>
    public static bool Syllable(char c) => c is >= '\u3041' and <= '\u3096' or >= '\u30A1' and <= '\u30FA' or >= '\u3400' and <= '\u4DBF' or >= '\u4E00' and <= '\u9FFF' or >= '\uAC00' and <= '\uD7A3';
    static bool Han(char c) => c is >= '\u3400' and <= '\u4DBF' or >= '\u4E00' and <= '\u9FFF';

    // {"latin": {"a": 3859, ...}, "letters": {"爱": 1234, ...}}: letters are used only when the Latin ones are where
    // this PC's vocab file has them, so the numbers are surely this model's.
    static Dictionary<char, int> Load()
    {
        var map = new Dictionary<char, int>();
        try
        {
            using var stream = typeof(AiLetters).Assembly.GetManifestResourceStream(Resource);
            if (stream == null) return map;
            using var doc = JsonDocument.Parse(stream);
            var ours = AiTiming.LatinIds();
            if (ours.Count == 0) return map;
            foreach (var p in doc.RootElement.GetProperty("latin").EnumerateObject())
                if (!ours.TryGetValue(p.Name[0], out var id) || id != p.Value.GetInt32()) return map;
            foreach (var p in doc.RootElement.GetProperty("letters").EnumerateObject())
                if (p.Name.Length == 1) map[p.Name[0]] = p.Value.GetInt32();
        }
        catch (Exception e) when (e is IOException or JsonException or KeyNotFoundException or UnauthorizedAccessException) { map.Clear(); }
        return map;
    }

    // The model writes a character the way it learnt it: simplified or traditional Chinese (爱, 愛), hiragana or
    // katakana (か, カ). The lyrics may have it the other way, so both count as the one.
    static Dictionary<char, int[]> WithTwins()
    {
        var ids = known.Value;
        var all = new Dictionary<char, SortedSet<int>>();
        void Add(char c, int id) { if (!all.TryGetValue(c, out var s)) all[c] = s = []; s.Add(id); }
        foreach (var (c, id) in ids)
        {
            Add(c, id);
            if (c is >= '\u3041' and <= '\u3096') Add((char)(c + 0x60), id);
            else if (c is >= '\u30A1' and <= '\u30F6') Add((char)(c - 0x60), id);
        }
        if (ids.Count > 0) for (int i = 0x3400; i <= 0x9FFF; i++)
        {
            var c = (char)i;
            if (!Han(c)) continue;
            // (Several can share a simplified one: 發 and 髮 are both 发.)
            foreach (var to in new[] { Simplified, Traditional })
            {
                if (Mapped(c, to) is not char m || m == c) continue;
                if (ids.TryGetValue(m, out var theirs)) Add(c, theirs);
                if (ids.TryGetValue(c, out var own)) Add(m, own);
            }
        }
        return all.ToDictionary(x => x.Key, x => x.Value.ToArray());
    }

    // (Windows' own table: nothing to download.)
    const uint Simplified = 0x02000000, Traditional = 0x04000000;
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern int LCMapStringEx(string locale, uint flags, string src, int srcLen, StringBuilder? dest, int destLen, IntPtr version, IntPtr reserved, IntPtr sort);
    static char? Mapped(char c, uint to)
    {
        var sb = new StringBuilder(4);
        return LCMapStringEx("zh-CN", to, c.ToString(), 1, sb, sb.Capacity, 0, 0, 0) == 1 && sb.Length == 1 ? sb[0] : null;
    }
}
