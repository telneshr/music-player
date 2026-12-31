using System.Formats.Tar;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

namespace YTMusicDesktop;

/// <summary>The offline dictionary that says how Japanese kanji are read, for the Latin letters in the lyrics: optional,
/// downloaded with a button in Settings. It's the one in kuromoji 0.1.2 (the IPADIC dictionary), taken from where that is
/// published. Only that one file, at one address and with one checksum, is ever accepted; from it only the
/// dictionary's own data files and its licence notices are kept, under names given here. None of its code is kept or run.
/// The reading itself (JapaneseReader) is telnes' own.</summary>
sealed class JapaneseDictionary(string dataDir, Action<string> log)
{
    const string Version = "0.1.2";
    internal string Url { get; init; } = "https://registry.npmjs.org/kuromoji/-/kuromoji-0.1.2.tgz";
    internal string Sha256 { get; init; } = "ccf8778839df92ae3a3d64a93998ac92d1e92c7f73fe6193295a5258c98308b4";
    public long Size { get; init; } = 21_834_991;
    /// <summary>For testing: what answers instead of the internet.</summary>
    internal Func<HttpMessageHandler>? Handler { get; init; }

    static readonly string[] Data = ["base", "check", "tid", "tid_pos", "tid_map", "cc", "unk", "unk_pos", "unk_map", "unk_char", "unk_invoke"];
    static readonly string[] Notices = ["NOTICE.md", "LICENSE-2.0.txt"];
    static readonly TimeSpan KeepLoaded = TimeSpan.FromMinutes(3);

    string Home => Path.Combine(dataDir, "ja-dictionary");
    internal string Folder => Path.Combine(Home, Version);
    static string FileOf(string name) => name + ".dat.gz";

    public bool Have => Data.Select(FileOf).Concat(Notices).All(f => File.Exists(Path.Combine(Folder, f)));

    /// <summary>Downloads it. Null when it's there now, else why not: "net", "odd" (not the file it should be), "disk" or "stopped".</summary>
    public async Task<string?> Get(Action<long> progress, CancellationToken stop)
    {
        var part = Path.Combine(Home, "download.part");
        var unpacked = Folder + ".new";
        try
        {
            Directory.CreateDirectory(Home);
            // (Kept open from the first byte to the last file unpacked, so what was checked is what's unpacked.)
            await using var file = new FileStream(part, FileMode.Create, FileAccess.ReadWrite, FileShare.None);
            await Download(file, progress, stop);
            file.Position = 0;
            var got = Convert.ToHexStringLower(await SHA256.HashDataAsync(file, stop));
            if (file.Length != Size || got != Sha256) { log($"japanese dictionary: not the right file ({file.Length} bytes)"); return "odd"; }
            file.Position = 0;
            if (Directory.Exists(unpacked)) Directory.Delete(unpacked, true);
            Directory.CreateDirectory(unpacked);
            await Unpack(file, unpacked, stop);
            if (Directory.Exists(Folder)) Directory.Delete(Folder, true);
            Directory.Move(unpacked, Folder);
            log("japanese dictionary: downloaded");
            return Have ? null : "odd";
        }
        catch (OperationCanceledException) when (stop.IsCancellationRequested) { return "stopped"; }
        catch (Exception e) when (e is HttpRequestException or OperationCanceledException or HttpIOException) { log("japanese dictionary: " + e.GetType().Name); return "net"; }
        catch (InvalidDataException) { return "odd"; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { log("japanese dictionary: " + e.GetType().Name); return "disk"; }
        finally
        {
            try { File.Delete(part); if (Directory.Exists(unpacked)) Directory.Delete(unpacked, true); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        }
    }

    async Task Download(FileStream to, Action<long> progress, CancellationToken stop)
    {
        if (!Url.StartsWith("https://", StringComparison.Ordinal)) throw new HttpRequestException("not https");
        // (No redirects: the file comes from that address or not at all.)
        using var http = new HttpClient(Handler?.Invoke() ?? new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(30) };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("telnes");
        using var answer = await http.GetAsync(Url, HttpCompletionOption.ResponseHeadersRead, stop);
        if (answer.StatusCode != HttpStatusCode.OK) throw new HttpRequestException("answered " + (int)answer.StatusCode);
        if (answer.Content.Headers.ContentLength is long says && says != Size) throw new InvalidDataException();
        await using var from = await answer.Content.ReadAsStreamAsync(stop);
        var buffer = new byte[81920];
        long done = 0, told = 0;
        while (true)
        {
            // (A download that stalls is given up on.)
            using var wait = CancellationTokenSource.CreateLinkedTokenSource(stop);
            wait.CancelAfter(TimeSpan.FromSeconds(30));
            int n;
            try { n = await from.ReadAsync(buffer, wait.Token); }
            catch (IOException e) { throw new HttpRequestException("cut off", e); } // (the connection's, not the disk's)
            if (n == 0) break;
            if ((done += n) > Size) throw new InvalidDataException();
            await to.WriteAsync(buffer.AsMemory(0, n), stop);
            if (done - told >= Size / 50 || done == Size) progress(told = done);
        }
        await to.FlushAsync(stop);
    }

    // The files wanted, each by its own name in the archive, written under the name it has here: a path in the
    // archive is never used as one on this PC.
    static async Task Unpack(Stream archive, string folder, CancellationToken stop)
    {
        var wanted = Data.Select(FileOf).ToDictionary(f => "package/dict/" + f).Concat(Notices.ToDictionary(f => "package/" + f)).ToDictionary();
        await using var gz = new GZipStream(archive, CompressionMode.Decompress, leaveOpen: true);
        await using var tar = new TarReader(gz);
        while (await tar.GetNextEntryAsync(cancellationToken: stop) is TarEntry entry)
        {
            if (entry.EntryType is not (TarEntryType.RegularFile or TarEntryType.V7RegularFile) || !wanted.Remove(entry.Name, out var name)) continue;
            await using var to = new FileStream(Path.Combine(folder, name), FileMode.CreateNew);
            if (entry.DataStream != null) await entry.DataStream.CopyToAsync(to, stop);
        }
        if (wanted.Count > 0) throw new InvalidDataException();
    }

    /// <summary>Deletes it. False when Windows wouldn't let it.</summary>
    public bool Remove()
    {
        lock (gate) loaded = null;
        try { if (Directory.Exists(Home)) Directory.Delete(Home, true); return true; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { log("japanese dictionary: not removed, " + e.GetType().Name); return false; }
    }

    // It takes about 100 MB while it's loaded, so it's let go again when no song needed it for a while.
    readonly object gate = new();
    JapaneseReader? loaded;
    int uses;

    /// <summary>The words of each line, each [as written, its reading in katakana or "*", kind, sort of that kind].
    /// Throws InvalidDataException when the files here are damaged.</summary>
    public string[][][] Read(string[] lines)
    {
        lock (gate)
        {
            try
            {
                loaded ??= new JapaneseReader(name =>
                {
                    using var file = File.OpenRead(Path.Combine(Folder, FileOf(name)));
                    using var gz = new GZipStream(file, CompressionMode.Decompress);
                    using var all = new MemoryStream();
                    gz.CopyTo(all);
                    return all.ToArray();
                });
                return lines.Select(loaded.Read).ToArray();
            }
            catch (Exception e) when (e is IndexOutOfRangeException or ArgumentException or OverflowException or KeyNotFoundException or IOException)
            {
                loaded = null;
                throw new InvalidDataException("japanese dictionary", e);
            }
            finally
            {
                var now = ++uses;
                _ = Task.Delay(KeepLoaded).ContinueWith(_ => { lock (gate) if (uses == now) loaded = null; }, TaskScheduler.Default);
            }
        }
    }
}

/// <summary>Cuts Japanese into words with their readings, the way MeCab does: every word of the dictionary that fits at
/// each place, and the cheapest way through them, by how common each word is and how well each two go together.
/// The files are as kuromoji (Apache License 2.0, github.com/takuyaa/kuromoji.js) keeps them.</summary>
sealed class JapaneseReader
{
    readonly int[] trieBase, trieCheck;
    readonly Words known, unknown;
    readonly short[] costs;
    readonly int costColumns;
    readonly byte[] classOf;
    readonly List<(bool Always, bool Group)> classes = [];
    readonly int plainClass;

    // Words: what's known of each (left and right id, cost, where its text is) and which ones belong to a key.
    sealed class Words(byte[] info, byte[] texts, byte[] map)
    {
        readonly Dictionary<int, int[]> of = Map(map);
        static Dictionary<int, int[]> Map(byte[] bytes)
        {
            var n = MemoryMarshal.Cast<byte, int>(bytes);
            var all = new Dictionary<int, int[]>(n[0]);
            for (int i = 1, k = 0; k < n[0]; k++) { all[n[i]] = n.Slice(i + 2, n[i + 1]).ToArray(); i += 2 + n[i + 1]; }
            return all;
        }
        public int[] Of(int key) => of.TryGetValue(key, out var ids) ? ids : [];
        public short Left(int id) => BitConverter.ToInt16(info, id);
        public short Right(int id) => BitConverter.ToInt16(info, id + 2);
        public short Cost(int id) => BitConverter.ToInt16(info, id + 4);
        // written, kind, sort, …, basic form, reading, as pronounced
        public string[] Text(int id)
        {
            var at = BitConverter.ToInt32(info, id + 6);
            return Encoding.UTF8.GetString(texts, at, Array.IndexOf(texts, (byte)0, at) - at).Split(',');
        }
    }

    public JapaneseReader(Func<string, byte[]> file)
    {
        trieBase = MemoryMarshal.Cast<byte, int>(file("base")).ToArray();
        trieCheck = MemoryMarshal.Cast<byte, int>(file("check")).ToArray();
        known = new Words(file("tid"), file("tid_pos"), file("tid_map"));
        unknown = new Words(file("unk"), file("unk_pos"), file("unk_map"));
        costs = MemoryMarshal.Cast<byte, short>(file("cc")).ToArray();
        costColumns = costs[1];
        classOf = file("unk_char");
        // (Each kind of character: always, grouped, longest, name.)
        var b = file("unk_invoke");
        for (var i = 0; i + 6 < b.Length;)
        {
            var end = Array.IndexOf(b, (byte)0, i + 6);
            if (end <= i + 6) break;
            if (Encoding.UTF8.GetString(b, i + 6, end - i - 6) == "DEFAULT") plainClass = classes.Count;
            classes.Add((b[i] == 1, b[i + 1] == 1));
            i = end + 1;
        }
    }

    sealed record Node(Words? In, int Id, int From, int To, short Left, short Right, int Cost) { public long Total = long.MaxValue; public Node? Before; }

    public string[][] Read(string line)
    {
        var all = new List<string[]>();
        for (int from = 0, i = 0; i < line.Length; i++) if (line[i] is '、' or '。' || i == line.Length - 1) { all.AddRange(Sentence(line[from..(i + 1)])); from = i + 1; }
        return [.. all];
    }

    int ClassAt(string s, int i) => char.IsSurrogate(s[i]) ? plainClass : classOf[s[i]];

    IEnumerable<string[]> Sentence(string s)
    {
        var endingAt = new List<Node>?[s.Length + 1];
        endingAt[0] = [new Node(null, -1, 0, 0, 0, 0, 0) { Total = 0 }];
        Span<byte> utf8 = stackalloc byte[4];
        for (var at = 0; at < s.Length; at++)
        {
            if (endingAt[at] is not { } before) continue; // (no word ends here)
            var any = false;
            void Add(Words words, int id, int to)
            {
                var node = new Node(words, id, at, to, words.Left(id), words.Right(id), words.Cost(id));
                Join(node, before);
                (endingAt[to] ??= []).Add(node);
            }
            for (int parent = 0, i = at; i < s.Length;)
            {
                if (!Rune.TryGetRuneAt(s, i, out var rune)) break;
                var n = rune.EncodeToUtf8(utf8);
                for (var k = 0; k < n && parent >= 0; k++) parent = Child(parent, utf8[k]);
                if (parent < 0) break;
                i += rune.Utf16SequenceLength;
                var leaf = Child(parent, 0);
                if (leaf < 0 || trieBase[leaf] > 0) continue;
                any = true;
                foreach (var id in known.Of(-trieBase[leaf] - 1)) Add(known, id, i);
            }
            var c = ClassAt(s, at);
            if (any && !classes[c].Always) continue;
            var end = at + (char.IsSurrogatePair(s, at) ? 2 : 1);
            if (classes[c].Group) while (end < s.Length && ClassAt(s, end) == c) end++;
            foreach (var id in unknown.Of(c)) Add(unknown, id, end);
        }
        var last = new Node(null, -1, s.Length, s.Length, 0, 0, 0);
        if (endingAt[s.Length] is { } ending) Join(last, ending);
        var path = new Stack<Node>();
        for (var n = last.Before; n is { In: not null }; n = n.Before) path.Push(n);
        return path.Select(n =>
        {
            var t = n.In!.Text(n.Id);
            // (A word it doesn't know has no reading.)
            return new[] { s[n.From..n.To], n.In == known && t.Length > 8 ? t[8] : "*", t.Length > 1 ? t[1] : "", t.Length > 2 ? t[2] : "" };
        });
    }

    int Child(int parent, int code)
    {
        var i = trieBase[parent] + code;
        return (uint)i < (uint)trieCheck.Length && trieCheck[i] == parent ? i : -1;
    }

    void Join(Node node, List<Node> before)
    {
        foreach (var b in before)
        {
            if (b.Total == long.MaxValue) continue;
            var total = b.Total + costs[b.Right * costColumns + node.Left + 2] + node.Cost;
            if (total < node.Total) { node.Total = total; node.Before = b; }
        }
    }
}
