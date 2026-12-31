// Tests for the offline dictionary for Japanese (src/YTMusicDesktop/JapaneseDictionary.cs), with a tiny dictionary made here.
// Run: dotnet run --project tests/jadictionary
// With a telnes data folder and a text file after it, it instead prints how the dictionary downloaded there cuts each line.
using System.Formats.Tar;
using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using YTMusicDesktop;

if (args.Length == 2)
{
    var real = new JapaneseDictionary(args[0], _ => { });
    var clock = System.Diagnostics.Stopwatch.StartNew();
    var all = real.Read(File.ReadAllLines(args[1]));
    Console.Error.WriteLine($"{all.Length} lines in {clock.ElapsedMilliseconds} ms");
    var json = new JsonSerializerOptions { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
    using var o = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
    foreach (var line in all) o.WriteLine(JsonSerializer.Serialize(line, json));
    return 0;
}

int passed = 0, failed = 0;
void Check(bool ok, string what) { if (ok) passed++; else { failed++; Console.WriteLine("FAILED: " + what); } }

var home = Path.Combine(Path.GetTempPath(), "telnes-ja-test-" + Guid.NewGuid().ToString("N"));
var good = Archive(MiniDictionary.Files());
JapaneseDictionary Make(byte[] sent, byte[]? expected = null, HttpStatusCode code = HttpStatusCode.OK, bool saysLength = true, string url = "https://example.test/file.tgz") => new(home, _ => { })
{
    Url = url,
    Size = (expected ?? sent).Length,
    Sha256 = Convert.ToHexStringLower(SHA256.HashData(expected ?? sent)),
    Handler = () => new Answers(sent, code, saysLength),
};
try
{
    // The one file it accepts, written into the app.
    var shipped = new JapaneseDictionary(home, _ => { });
    Check(shipped.Url == "https://registry.npmjs.org/kuromoji/-/kuromoji-0.1.2.tgz" && shipped.Size == 21834991 && shipped.Sha256.Length == 64, "the fixed address, size and checksum");
    Check(!shipped.Have, "not there before it's downloaded");

    // Anything but that file is dropped, and nothing of it stays.
    var bad = (byte[])good.Clone(); bad[^20] ^= 1;
    Check(await Make(bad, good).Get(_ => { }, default) == "odd", "one byte changed");
    Check(await Make([.. good, 0], good).Get(_ => { }, default) == "odd", "longer than it should be, and saying so");
    Check(await Make([.. good, 0], good, saysLength: false).Get(_ => { }, default) == "odd", "longer than it should be");
    Check(await Make(good[..^1], good, saysLength: false).Get(_ => { }, default) == "odd", "cut short");
    Check(await Make(good, good, HttpStatusCode.Redirect).Get(_ => { }, default) == "net", "sent on to another address");
    Check(await Make(good, good, HttpStatusCode.NotFound).Get(_ => { }, default) == "net", "not there any more");
    var cut = new JapaneseDictionary(home, _ => { }) { Url = "https://example.test/file.tgz", Size = good.Length, Sha256 = "", Handler = () => new Answers(good, HttpStatusCode.OK, true, good.Length / 2) };
    Check(await cut.Get(_ => { }, default) == "net", "the connection lost half way");
    Check(await Make(good, url: "http://example.test/file.tgz").Get(_ => { }, default) == "net", "only over https");
    Check(await Make(Archive(MiniDictionary.Files().Where(f => f.Name != "package/NOTICE.md"))).Get(_ => { }, default) == "odd", "without its notice");
    using (var stop = new CancellationTokenSource()) Check(await Make(good).Get(_ => stop.Cancel(), stop.Token) == "stopped", "stopped by the person");
    Check(!shipped.Have && (!Directory.Exists(Path.Combine(home, "ja-dictionary")) || !Directory.EnumerateFileSystemEntries(Path.Combine(home, "ja-dictionary")).Any()), "nothing left of those");

    // The right one: only the data and the notices are kept, whatever else is in the archive.
    var told = new List<long>();
    var d = Make(Archive([.. MiniDictionary.Files(), ("package/src/kuromoji.js", "code"u8.ToArray()), ("../../outside.txt", "x"u8.ToArray()), ("package/dict/../../up.dat.gz", "x"u8.ToArray())]));
    Check(await d.Get(told.Add, default) == null && d.Have, "downloaded");
    Check(told.Count > 0 && told[^1] == d.Size && told.SequenceEqual(told.Order()), "says how far it is");
    var kept = Directory.GetFiles(home, "*", SearchOption.AllDirectories).Select(f => Path.GetRelativePath(d.Folder, f)).ToArray();
    Check(kept.Length == 13 && kept.All(f => f.EndsWith(".dat.gz") || f is "NOTICE.md" or "LICENSE-2.0.txt"), "nothing but the data and notices: " + string.Join(", ", kept));

    // Reading: the cheapest way through the words, not the longest word or the first.
    string Cut(string line) => string.Join("|", d.Read([line])[0].Select(t => t[0] + (t[1] == "*" ? "" : "=" + t[1])));
    Check(Cut("今日は花") == "今日=キョウ|は=ハ|花=ハナ", "words of the dictionary: " + Cut("今日は花"));
    Check(Cut("今は") == "今=イマ|は=ハ", "one inside a longer one: " + Cut("今は"));
    Check(Cut("花ABC花") == "花=ハナ|ABC|花=ハナ", "words it doesn't know, together by kind: " + Cut("花ABC花"));
    Check(Cut("花、今日。") == "花=ハナ|、|今日=キョウ|。", "signs: " + Cut("花、今日。"));
    Check(Cut("花𠮷") == "花=ハナ|𠮷", "a rare character: " + Cut("花𠮷"));
    Check(Cut("") == "", "an empty line");
    Check(d.Read(["花"])[0][0] is ["花", "ハナ", "名詞", "一般"], "each with its kind");

    // Damaged later: said so, never a crash.
    File.WriteAllBytes(Path.Combine(d.Folder, "check.dat.gz"), [1, 2, 3]);
    var again = Make(good);
    var odd = false;
    try { again.Read(["花"]); } catch (InvalidDataException) { odd = true; }
    Check(odd, "a damaged file is noticed");
    Check(again.Remove() && !again.Have && !Directory.Exists(Path.Combine(home, "ja-dictionary")), "removed");
}
finally { if (Directory.Exists(home)) Directory.Delete(home, true); }

Console.WriteLine($"{passed} passed, {failed} failed");
return failed > 0 ? 1 : 0;

static byte[] Archive(IEnumerable<(string Name, byte[] Bytes)> files)
{
    using var to = new MemoryStream();
    using (var gz = new GZipStream(to, CompressionLevel.Fastest, true))
    using (var tar = new TarWriter(gz, TarEntryFormat.Ustar))
        foreach (var (name, bytes) in files) tar.WriteEntry(new UstarTarEntry(TarEntryType.RegularFile, name) { DataStream = new MemoryStream(bytes) });
    return to.ToArray();
}

sealed class Answers(byte[] sent, HttpStatusCode code, bool saysLength, int breaksAt = int.MaxValue) : HttpMessageHandler
{
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken stop)
    {
        var body = new StreamContent(breaksAt < sent.Length ? new Breaking(sent, breaksAt) : new MemoryStream(sent));
        body.Headers.ContentLength = saysLength ? sent.Length : null;
        return Task.FromResult(new HttpResponseMessage(code) { Content = saysLength ? body : new Unsaid(sent) });
    }
    sealed class Breaking(byte[] sent, int at) : MemoryStream(sent)
    {
        public override ValueTask<int> ReadAsync(Memory<byte> to, CancellationToken stop = default) =>
            Position >= at ? throw new IOException("reset") : base.ReadAsync(to[..Math.Min(to.Length, at - (int)Position)], stop);
    }
    sealed class Unsaid(byte[] sent) : HttpContent
    {
        protected override Task SerializeToStreamAsync(Stream to, TransportContext? c) => to.WriteAsync(sent).AsTask();
        protected override Task<Stream> CreateContentReadStreamAsync() => Task.FromResult<Stream>(new MemoryStream(sent));
        protected override bool TryComputeLength(out long length) { length = 0; return false; }
    }
}

/// <summary>A dictionary of a few words, in the files the real one has.</summary>
static class MiniDictionary
{
    static readonly (string Word, short Cost, string Text)[] Known =
    [
        ("今日", 100, "名詞,副詞可能,*,*,*,*,今日,キョウ,キョー"), ("今", 200, "名詞,副詞可能,*,*,*,*,今,イマ,イマ"), ("日", 200, "名詞,接尾,*,*,*,*,日,ニチ,ニチ"),
        ("日は花", 900, "名詞,一般,*,*,*,*,日は花,マチガイ,マチガイ"), ("は", 50, "助詞,係助詞,*,*,*,*,は,ハ,ワ"), ("花", 100, "名詞,一般,*,*,*,*,花,ハナ,ハナ"),
    ];
    // (0: DEFAULT, 1: kanji, 2: letters, which are always taken together, 3: signs)
    static readonly (string Name, byte Always, byte Group)[] Classes = [("DEFAULT", 0, 0), ("KANJI", 0, 0), ("ALPHA", 1, 1), ("SYMBOL", 1, 0)];

    public static (string Name, byte[] Bytes)[] Files()
    {
        var (b, c) = Trie(Known.Select(k => k.Word).ToArray());
        var (info, texts, map) = Words(Known.Select((k, i) => (i, k.Cost, k.Word + "," + k.Text)));
        var (uInfo, uTexts, uMap) = Words(Classes.Select((k, i) => (i, (short)3000, k.Name + ",名詞,一般,*,*,*,*,*")));
        var classOf = new byte[65536];
        for (var i = 0; i < classOf.Length; i++) classOf[i] = (byte)(i is >= 'A' and <= 'z' ? 2 : i is '、' or '。' ? 3 : i is >= 0x4e00 and <= 0x9fff ? 1 : 0);
        var invoke = Classes.SelectMany(k => new byte[] { k.Always, k.Group, 0, 0, 0, 0 }.Concat(Encoding.UTF8.GetBytes(k.Name)).Append((byte)0)).ToArray();
        var costs = new short[] { 1, 1, 0 }.SelectMany(BitConverter.GetBytes).ToArray();
        (string, byte[])[] data = [("base", Ints(b)), ("check", Ints(c)), ("tid", info), ("tid_pos", texts), ("tid_map", map), ("cc", costs),
            ("unk", uInfo), ("unk_pos", uTexts), ("unk_map", uMap), ("unk_char", classOf), ("unk_invoke", invoke)];
        return [.. data.Select(f => ("package/dict/" + f.Item1 + ".dat.gz", Gz(f.Item2))), ("package/NOTICE.md", "notice"u8.ToArray()), ("package/LICENSE-2.0.txt", "licence"u8.ToArray())];
    }

    static byte[] Ints(IEnumerable<int> all) => all.SelectMany(BitConverter.GetBytes).ToArray();
    static byte[] Gz(byte[] all)
    {
        using var to = new MemoryStream();
        using (var gz = new GZipStream(to, CompressionLevel.Fastest, true)) gz.Write(all);
        return to.ToArray();
    }

    static (byte[], byte[], byte[]) Words(IEnumerable<(int Key, short Cost, string Text)> words)
    {
        List<byte> info = [], texts = []; List<int> map = [0];
        foreach (var (key, cost, text) in words)
        {
            map[0]++; map.AddRange([key, 1, info.Count]);
            info.AddRange([.. BitConverter.GetBytes((short)0), .. BitConverter.GetBytes((short)0), .. BitConverter.GetBytes(cost), .. BitConverter.GetBytes(texts.Count)]);
            texts.AddRange([.. Encoding.UTF8.GetBytes(text), 0]);
        }
        return ([.. info], [.. texts], Ints(map));
    }

    // A double array: a node's children are at its base plus their byte, each knowing its parent; a word ends in a
    // child 0, whose base is the word's number.
    static (int[], int[]) Trie(string[] words)
    {
        var b = Enumerable.Repeat(1, 8192).ToArray(); var c = Enumerable.Repeat(-1, 8192).ToArray();
        void Place(int node, List<(byte[] Left, int Word)> all)
        {
            var next = all.GroupBy(w => w.Left.Length > 0 ? w.Left[0] : (byte)0).ToArray();
            var at = 1;
            while (next.Any(g => c[at + g.Key] >= 0 || at + g.Key == 0)) at++;
            b[node] = at;
            foreach (var g in next) c[at + g.Key] = node;
            foreach (var g in next)
                if (g.Key == 0) b[at] = -g.First().Word - 1; else Place(at + g.Key, [.. g.Select(w => (w.Left[1..], w.Word))]);
        }
        Place(0, [.. words.Select((w, i) => (Encoding.UTF8.GetBytes(w), i))]);
        return (b, c);
    }
}
