using System.IO;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace YTMusicDesktop;

/// <summary>
/// What the AI heard in the last songs it listened to, kept on this PC so a song can be timed again
/// without playing it again, after the app was closed too: per song (its video), the letters it heard
/// (how likely each letter is every 20 ms) and how loud the voice was, with the stretches heard. No
/// sound: the song can't be played or rebuilt from it, and it's never sent anywhere. The newest
/// <see cref="Most"/> songs stay, for <see cref="Days"/> days at most.
/// </summary>
static partial class Heard
{
    const int Most = 20, Days = 60;
    static string Dir => Path.Combine(AiTiming.ModelsDir, "heard");

    [GeneratedRegex("^[A-Za-z0-9_-]{6,20}$")]
    private static partial Regex VideoId();

    public static void Save(string video, AiTiming.Voice voice, List<(double from, double to)> heard)
    {
        if (!VideoId().IsMatch(video)) return;
        Directory.CreateDirectory(Dir);
        var at = Path.Combine(Dir, video);
        AiTiming.WriteVoice(at + ".bin", voice);
        File.WriteAllText(at + ".json", JsonSerializer.Serialize(heard.Select(h => new[] { h.from, h.to })));
        // (The oldest go.)
        var all = new DirectoryInfo(Dir).GetFiles("*.bin").OrderByDescending(f => f.LastWriteTimeUtc).ToList();
        foreach (var f in all.Skip(Most).Concat(all.Take(Most).Where(f => DateTime.UtcNow - f.LastWriteTimeUtc > TimeSpan.FromDays(Days))))
        {
            try { f.Delete(); File.Delete(Path.ChangeExtension(f.FullName, ".json")); } catch (IOException) { }
        }
    }

    /// <summary>Forgets what was heard of a song (its AI timing deleted).</summary>
    public static void Delete(string video)
    {
        if (!VideoId().IsMatch(video)) return;
        var at = Path.Combine(Dir, video);
        try { File.Delete(at + ".bin"); File.Delete(at + ".json"); } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }

    public static (AiTiming.Voice voice, List<(double from, double to)> heard)? Load(string video)
    {
        if (!VideoId().IsMatch(video)) return null;
        var at = Path.Combine(Dir, video);
        try
        {
            if (!File.Exists(at + ".bin") || !File.Exists(at + ".json")) return null;
            if (DateTime.UtcNow - File.GetLastWriteTimeUtc(at + ".bin") > TimeSpan.FromDays(Days)) return null;
            var heard = JsonSerializer.Deserialize<double[][]>(File.ReadAllText(at + ".json"))!
                .Where(h => h.Length == 2 && h[1] > h[0]).Select(h => (h[0], h[1])).ToList();
            var voice = AiTiming.ReadVoice(at + ".bin");
            return heard.Count > 0 && voice.Letters.GetLength(0) > 0 ? (voice, heard) : null;
        }
        catch (Exception e) when (e is IOException or JsonException or EndOfStreamException or UnauthorizedAccessException) { return null; }
    }
}
