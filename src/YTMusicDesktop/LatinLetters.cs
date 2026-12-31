using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;

namespace YTMusicDesktop;

// What the Latin letters in the lyrics need from the PC: which simplified character each traditional Chinese one is
// (Windows knows: nothing to download), and the offline dictionary for Japanese (JapaneseDictionary.cs).
public partial class MainWindow
{
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern int LCMapStringEx(string locale, uint flags, string src, int srcLen, [Out] char[] dest, int destLen, IntPtr version, IntPtr reserved, IntPtr sort);

    /// <summary>Each traditional character and its simplified one, in turn.</summary>
    static string SimplifiedPairs()
    {
        var all = string.Concat(Enumerable.Range(0x4e00, 0x9fff - 0x4e00 + 1).Select(c => (char)c));
        var to = new char[all.Length];
        if (LCMapStringEx("zh-CN", 0x02000000 /* LCMAP_SIMPLIFIED_CHINESE */, all, all.Length, to, to.Length, 0, 0, 0) != all.Length) return "";
        var pairs = new StringBuilder();
        for (var i = 0; i < to.Length; i++) if (to[i] != all[i]) pairs.Append(all[i]).Append(to[i]);
        return pairs.ToString();
    }

    JapaneseDictionary? jaDict;
    JapaneseDictionary JaDict => jaDict ??= new JapaneseDictionary(dataDir, Log);
    CancellationTokenSource? jaDictGetting;
    int jaDictPart; // how much of it is here, in percent

    void Tell(object message)
    {
        var json = JsonSerializer.Serialize(message);
        Dispatcher.BeginInvoke(() => Ui.CoreWebView2?.PostWebMessageAsJson(json));
    }

    void SendLatin()
    {
        SendJaDict();
        _ = Task.Run(() => Tell(new { type = "latinPairs", pairs = SimplifiedPairs() }));
    }

    void SendJaDict(string? why = null) =>
        Tell(new { type = "jaDict", state = jaDictGetting != null ? "getting" : JaDict.Have ? "have" : "none", part = jaDictPart, size = JaDict.Size, why });

    async Task GetJaDict()
    {
        if (jaDictGetting != null || JaDict.Have) { SendJaDict(); return; }
        using var stop = jaDictGetting = new CancellationTokenSource();
        jaDictPart = 0;
        SendJaDict();
        var why = await Task.Run(() => JaDict.Get(done => Dispatcher.BeginInvoke(() => { jaDictPart = (int)(done * 100 / JaDict.Size); if (jaDictGetting != null) SendJaDict(); }), stop.Token));
        jaDictGetting = null;
        SendJaDict(why == "stopped" ? null : why);
    }

    void RemoveJaDict()
    {
        jaDictGetting?.Cancel();
        if (jaDictGetting != null) return; // (the download says so itself when it has stopped)
        _ = Task.Run(() => { var gone = JaDict.Remove(); Dispatcher.BeginInvoke(() => SendJaDict(gone ? null : "kept")); });
    }

    // How these lines are read: { ask, lines: ["…"] }. Never logged: they're lyrics.
    void ReadJapanese(string? json)
    {
        int ask; string[] lines;
        try
        {
            using var doc = JsonDocument.Parse(json ?? "");
            ask = doc.RootElement.GetProperty("ask").GetInt32();
            lines = [.. doc.RootElement.GetProperty("lines").EnumerateArray().Select(l => l.GetString() ?? "").Where(l => l.Length <= 1000).Take(1000)];
        }
        catch (Exception e) when (e is JsonException or KeyNotFoundException or InvalidOperationException or FormatException) { return; }
        _ = Task.Run(() =>
        {
            string[][][]? words = null;
            var damaged = false;
            if (JaDict.Have)
                try { words = JaDict.Read(lines); }
                catch (InvalidDataException) { damaged = true; Log("japanese dictionary: damaged"); }
                catch (Exception e) when (e is UnauthorizedAccessException or OutOfMemoryException) { Log("japanese dictionary: " + e.GetType().Name); }
            Tell(new { type = "jaWords", ask, words });
            if (damaged) { JaDict.Remove(); Dispatcher.BeginInvoke(() => SendJaDict("damaged")); }
        });
    }
}
