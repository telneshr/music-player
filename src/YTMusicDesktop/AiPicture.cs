using System.IO;
using System.IO.Compression;
using System.Text;

namespace YTMusicDesktop;

/// <summary>
/// A picture of how the AI placed a song's words, to see what went wrong where (for working on telnes):
/// the voice's loudness over time (from the separated vocals), LRCLIB's line times, where the AI looked
/// for each line, and where it put each word's start and end. No sound and no words: only the loudness
/// curve and marks, and a text file of the numbers. Made only while the file "make pictures.txt" is in
/// the AI folder; each run replaces the last ("last run.png", "last run.txt").
/// </summary>
static class AiPicture
{
    public static bool Wanted => File.Exists(Path.Combine(AiTiming.ModelsDir, "make pictures.txt"));

    const int PxPerSecond = 100, RowSeconds = 20, RowHeight = 150, Width = PxPerSecond * RowSeconds;

    /// <summary>Saves the picture as "last run", and a copy named after the song (its title), so a
    /// song's can be found later; the 30 newest copies are kept.</summary>
    public static void SaveForSong(AiTiming.Voice voice, AiTiming.Result res, string dir, string title)
    {
        Save(voice, res, dir);
        if (RunPath(dir, title) is not string run) return;
        var runs = Path.GetDirectoryName(run)!;
        Directory.CreateDirectory(runs);
        foreach (var ext in new[] { ".png", ".txt" }) File.Copy(Path.Combine(dir, "last run" + ext), run + ext, true);
        foreach (var old in new DirectoryInfo(runs).GetFiles("*.png").OrderByDescending(f => f.LastWriteTimeUtc).Skip(30))
        {
            old.Delete();
            foreach (var ext in new[] { ".txt", ".voice.bin", ".lines.json", ".note.txt", ".vocals.wav" })
            {
                var other = Path.ChangeExtension(old.FullName, null) + ext;
                if (File.Exists(other)) File.Delete(other);
            }
        }
    }

    /// <summary>Where a song's run is kept (without the extension): runs<its title>. Null: no title.</summary>
    public static string? RunPath(string dir, string title)
    {
        var safe = new string((title ?? "").Where(c => !Path.GetInvalidFileNameChars().Contains(c)).ToArray()).Trim();
        if (safe.Length == 0) return null;
        if (safe.Length > 80) safe = safe[..80].Trim();
        return Path.Combine(dir, "runs", safe);
    }

    public static void Save(AiTiming.Voice voice, AiTiming.Result res, string dir, string name = "last run")
    {
        int frames = voice.Level.Length;
        double seconds = frames / 50.0;
        int rows = Math.Max(1, (int)Math.Ceiling(seconds / RowSeconds));
        int H = rows * RowHeight;
        var px = new byte[H * Width * 3];
        void Put(int x, int y, (byte r, byte g, byte b) c)
        {
            if (x < 0 || x >= Width || y < 0 || y >= H) return;
            int i = (y * Width + x) * 3; px[i] = c.r; px[i + 1] = c.g; px[i + 2] = c.b;
        }
        void Rect(int x0, int y0, int x1, int y1, (byte, byte, byte) c) { for (int y = y0; y < y1; y++) for (int x = x0; x < x1; x++) Put(x, y, c); }
        // A time as a place: its row, and x in it.
        (int row, int x) At(double t) { int row = (int)(t / RowSeconds); return (row, (int)Math.Round((t - row * RowSeconds) * PxPerSecond)); }
        void Tick(double t, int y0, int y1, (byte, byte, byte) c, int w = 1)
        {
            var (row, x) = At(t);
            if (row >= rows) return;
            Rect(x, row * RowHeight + y0, x + w, row * RowHeight + y1, c);
        }

        var bg = ((byte)18, (byte)18, (byte)18);
        Rect(0, 0, Width, H, bg);
        // Rows: 0-12 LRCLIB's line times (red), 12-24 where each line was looked for (orange),
        // 28-140 the voice's loudness (grey) with each word's start (yellow) and end (cyan) over it.
        const int LevelTop = 28, LevelBottom = 140;
        for (int r = 0; r < rows; r++)
        {
            Rect(0, r * RowHeight + RowHeight - 2, Width, r * RowHeight + RowHeight, ((byte)60, (byte)60, (byte)60));
            for (int s = 0; s <= RowSeconds; s++)
                Rect(s * PxPerSecond, r * RowHeight + LevelTop, s * PxPerSecond + 1, r * RowHeight + LevelBottom,
                    s % 5 == 0 ? ((byte)70, (byte)70, (byte)90) : ((byte)36, (byte)36, (byte)44));
        }
        var sorted = voice.Level.Where(v => v > 0).Order().ToArray();
        float top = sorted.Length > 0 ? sorted[(int)(sorted.Length * 0.98)] : 1;
        for (int f = 0; f < frames; f++)
        {
            double v = Math.Min(1, voice.Level[f] / Math.Max(1e-6, top));
            int h = (int)(v * (LevelBottom - LevelTop));
            var (row, x) = At(f / 50.0);
            Rect(x, row * RowHeight + LevelBottom - h, x + 2, row * RowHeight + LevelBottom, ((byte)110, (byte)110, (byte)118));
        }
        var text = new StringBuilder();
        text.AppendLine($"shift {res.Shift:0.00} s, vocals {(res.Separated ? "separated" : "not separated")}, on {res.Device}");
        text.AppendLine(string.Join(", ", res.Seconds.Select(kv => $"{kv.Key} {kv.Value:0.0} s")));
        text.AppendLine("line  lrclib   found    used     first    last end  words timed  score");
        for (int k = 0; k < res.Lines.Length; k++)
        {
            var L = res.Lines[k];
            if (L.Given is double g) Tick(g, 0, 12, ((byte)230, (byte)70, (byte)70), 2);
            if (L.Used is double u) Tick(u, 12, 24, ((byte)240, (byte)150, (byte)40), 2);
            var st = res.Starts[k]; var en = k < res.Ends.Length ? res.Ends[k] : null;
            if (st != null)
                for (int w = 0; w < st.Length; w++)
                {
                    if (st[w] is double t) Tick(t, LevelTop, LevelBottom, w == 0 ? ((byte)255, (byte)240, (byte)120) : ((byte)255, (byte)210, (byte)63), w == 0 ? 3 : 2);
                    if (en != null && w < en.Length && en[w] is double e) Tick(e, LevelBottom - 30, LevelBottom, ((byte)60, (byte)200, (byte)230), 2);
                }
            string N(double? x) => x is double d ? d.ToString("0.00").PadLeft(7) : "      -";
            double? firstT = st?.FirstOrDefault(x => x != null), lastE = en?.LastOrDefault(x => x != null);
            text.AppendLine($"{k + 1,4}  {N(L.Given)}  {N(L.Found)}  {N(L.Used)}  {N(firstT)}  {N(lastE)}  {(st == null ? "-" : $"{st.Count(x => x != null)}/{st.Length}"),11}  {(L.Score is double sc ? sc.ToString("0.00") : "-"),5}");
        }
        Directory.CreateDirectory(dir);
        File.WriteAllBytes(Path.Combine(dir, name + ".png"), Png(px, Width, H));
        File.WriteAllText(Path.Combine(dir, name + ".txt"), text.ToString());
    }

    // ---------- a plain PNG (RGB, no filtering) ----------
    static byte[] Png(byte[] rgb, int w, int h)
    {
        using var ms = new MemoryStream();
        ms.Write([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
        var ihdr = new byte[13];
        Be(ihdr, 0, w); Be(ihdr, 4, h); ihdr[8] = 8; ihdr[9] = 2;
        Chunk(ms, "IHDR", ihdr);
        using (var raw = new MemoryStream())
        {
            using (var z = new ZLibStream(raw, CompressionLevel.Fastest, true))
                for (int y = 0; y < h; y++) { z.WriteByte(0); z.Write(rgb, y * w * 3, w * 3); }
            Chunk(ms, "IDAT", raw.ToArray());
        }
        Chunk(ms, "IEND", []);
        return ms.ToArray();
    }

    static void Be(byte[] b, int o, int v) { b[o] = (byte)(v >> 24); b[o + 1] = (byte)(v >> 16); b[o + 2] = (byte)(v >> 8); b[o + 3] = (byte)v; }

    static void Chunk(Stream s, string type, byte[] data)
    {
        var len = new byte[4]; Be(len, 0, data.Length); s.Write(len);
        var td = Encoding.ASCII.GetBytes(type).Concat(data).ToArray();
        s.Write(td);
        var crc = new byte[4]; Be(crc, 0, (int)Crc(td)); s.Write(crc);
    }

    static uint[]? table;
    static uint Crc(byte[] d)
    {
        table ??= Enumerable.Range(0, 256).Select(n => { uint c = (uint)n; for (int k = 0; k < 8; k++) c = (c & 1) != 0 ? 0xEDB88320 ^ (c >> 1) : c >> 1; return c; }).ToArray();
        uint x = 0xFFFFFFFF;
        foreach (var b in d) x = table[(x ^ b) & 0xFF] ^ (x >> 8);
        return x ^ 0xFFFFFFFF;
    }
}
