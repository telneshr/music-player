// Tests for backup files on the disk (src/YTMusicDesktop/BackupFiles.cs), in a made-up folder that's deleted afterwards.
// Run: dotnet run --project tests/backupfiles
using System.Text;
using YTMusicDesktop;

var root = Path.Combine(Path.GetTempPath(), "telnes-backupfiles-" + Guid.NewGuid().ToString("N"));
Directory.CreateDirectory(root);
int passed = 0, failed = 0;
void Check(bool ok, string what) { if (ok) passed++; else { failed++; Console.WriteLine("FAILED: " + what); } }
string At(string name) => Path.Combine(root, name);
const string Head = "{\"telnes\":\"backup\",\"format\":1}";
var text = Head + "\n{\"things\":{\"mixes\":\"Čaša 🎵\"}}\n";

try
{
    // written whole, and read as it was
    Check(BackupFiles.Write(At("a.telnes-backup"), text) == null, "a backup is written");
    Check(BackupFiles.Read(At("a.telnes-backup")) == (text, null), "and read back the same");
    Check(!File.Exists(At("a.telnes-backup.part")), "nothing is left beside it");
    Check(BackupFiles.Write(Path.Combine(root, "new", "folder", "b.telnes-backup"), text) == null, "a folder that isn't there is made");
    Check(BackupFiles.Write(At("a.telnes-backup"), text + " ") == null && BackupFiles.Read(At("a.telnes-backup")).text == text + " ", "a newer one takes its place");

    // a key in it: nothing is written, and what was there stays
    const string key = "made-up-key-0123456789";
    Check(BackupFiles.Write(At("k.telnes-backup"), text + key, [key]) == "secret", "one that holds a key is refused");
    Check(!File.Exists(At("k.telnes-backup")) && !File.Exists(At("k.telnes-backup.part")), "and not written at all");
    Check(BackupFiles.Write(At("a.telnes-backup"), key, [key]) == "secret" && BackupFiles.Read(At("a.telnes-backup")).text == text + " ", "the old one stays");
    Check(BackupFiles.Write(At("e.telnes-backup"), text, ["", "abc"]) == null, "an empty or tiny key stops nothing");

    foreach (var file in new[] { key, key + "\r\n", "telnes.de write key: " + key + "\nkeep it safe", "{\"access\":\"" + key + "\",\"until\":1}" })
        Check(BackupFiles.Write(At("l.telnes-backup"), "{\"x\":\"" + key + "\"}", BackupFiles.KeysIn(file)) == "secret", "a key is known whatever stands around it in its file");
    Check(BackupFiles.Write(At("l.telnes-backup"), "https://telnes.de/some/place/2 user-library-modify", BackupFiles.KeysIn("https://telnes.de/some/place/2 user-library-modify and more")) == null, "an address or a word beside a key is no key");

    // it can't be written: the old file stays whole
    using (new FileStream(At("a.telnes-backup"), FileMode.Open, FileAccess.Read, FileShare.Read))
    {
        Check(BackupFiles.Write(At("a.telnes-backup"), "x") == "write", "a file in use isn't replaced");
        Check(BackupFiles.Says(At("a.telnes-backup"), text + " ") && !BackupFiles.Says(At("a.telnes-backup"), "x"), "what it says can still be told");
    }
    Check(!BackupFiles.Says(At("gone.telnes-backup"), ""), "a file that isn't there says nothing");
    Check(BackupFiles.Read(At("a.telnes-backup")).text == text + " " && !File.Exists(At("a.telnes-backup.part")), "it stays as it was, and nothing is left beside it");
    Check(BackupFiles.Write(At("no\0name"), "x") == "write", "an impossible name is an answer, not a crash");

    // what can't be a backup
    File.WriteAllText(At("photo.jpg"), "not a backup");
    File.WriteAllText(At("empty.telnes-backup"), "");
    File.WriteAllBytes(At("noise.telnes-backup"), [0, 255, 3, 200, 7]);
    foreach (var f in new[] { "photo.jpg", "empty.telnes-backup", "noise.telnes-backup" }) Check(BackupFiles.Read(At(f)) == (null, "foreign"), f + " is foreign");
    Check(BackupFiles.Read(At("gone.telnes-backup")) == (null, "open"), "a file that isn't there");
    Check(BackupFiles.Read(root) == (null, "open"), "a folder");
    Check(BackupFiles.Read(At("a.telnes-backup"), 10) == (null, "big"), "one too big isn't read");
    using (var f = new FileStream(At("huge.telnes-backup"), FileMode.Create)) { f.Write(Encoding.UTF8.GetBytes(Head + "\n")); f.SetLength(BackupFiles.MostBytes + 1); }
    var before = GC.GetTotalAllocatedBytes();
    Check(BackupFiles.Read(At("huge.telnes-backup")) == (null, "big") && GC.GetTotalAllocatedBytes() - before < 1_000_000, "a huge one is refused without reading it");
    File.WriteAllText(At("bom.telnes-backup"), text, new UTF8Encoding(true));
    Check(BackupFiles.Read(At("bom.telnes-backup")).text?.TrimStart('\uFEFF') == text, "one saved again by an editor still opens");

    // telnes' own copies
    var dir = At("backups");
    var now = new DateTime(2026, 12, 24, 14, 3, 5);
    var auto = BackupFiles.NameFor("auto", now); var pre = BackupFiles.NameFor("before", now); var hand = BackupFiles.NameFor("hand", now);
    Check(BackupFiles.IsOwnName(auto) && BackupFiles.IsOwnName(pre) && !BackupFiles.IsOwnName(hand), "its own names, and not one saved by hand");
    foreach (var n in new[] { "..\\" + auto, "x" + auto, auto + ".x", auto + "\n", "", BackupFiles.UndoName }) Check(!BackupFiles.IsOwnName(n), "not its own: " + n.Trim());
    Check(BackupFiles.List(dir).Count == 0, "no folder, no copies");
    foreach (var n in new[] { auto, pre, hand }) BackupFiles.Write(Path.Combine(dir, n), text);
    File.WriteAllText(Path.Combine(dir, BackupFiles.UndoName), "{}");
    File.WriteAllText(Path.Combine(dir, BackupFiles.NameFor("auto", now.AddDays(1))), "cut before its first line ended");
    var list = BackupFiles.List(dir);
    Check(list.Count == 3 && list.Single(c => c.Name == auto).Head == Head && list.Count(c => c.Head == "") == 1, "the list has each copy with its first line");
    Check(BackupFiles.Drop(dir, [auto, hand, BackupFiles.UndoName, "..\\a.telnes-backup", "telnes copy 2020-01-01 000000.telnes-backup"]) == 1, "only its own copies are deleted");
    Check(!File.Exists(Path.Combine(dir, auto)) && File.Exists(Path.Combine(dir, hand)) && File.Exists(Path.Combine(dir, BackupFiles.UndoName)) && File.Exists(At("a.telnes-backup")), "everything else is still there");

    // the list of lyrics sent to LRCLIB (LrclibUploads.cs; nothing goes online here)
    var sent = At("lrclib-uploads.json");
    string Song(string name) => "{\"trackName\":\"" + name + "\",\"artistName\":\"Demo\",\"albumName\":\"\",\"duration\":100}";
    int InFile() { using var d = System.Text.Json.JsonDocument.Parse(File.ReadAllText(sent)); return d.RootElement.GetArrayLength(); }
    File.WriteAllText(sent, "[{\"Track\":\"One\",\"Artist\":\"Demo\",\"Duration\":100,\"At\":\"2026-12-01T10:00:00\",\"Id\":5},{\"Track\":\"Two\",\"Artist\":\"Demo\",\"Duration\":100,\"At\":\"2026-12-02T10:00:00\"}]");
    using (new FileStream(sent, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
        LrclibUploads.Init(root, new HttpClient(new Nobody()), _ => { }, () => { });
    LrclibUploads.Uploaded(Song("Three"));
    Check(InFile() == 3 && LrclibUploads.ForPage().Length == 3, "a list in use at the start isn't replaced by the next upload");
    using (new FileStream(sent, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) LrclibUploads.Reload();
    using (new FileStream(sent, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) LrclibUploads.Uploaded(Song("Four"));
    LrclibUploads.Uploaded(Song("One"));
    Check(InFile() == 4, "still in use at the upload: it waits for the next one, and a song sent again is listed once");
    File.WriteAllText(sent, "[{\"Track\":\"One\"");
    LrclibUploads.Reload();
    LrclibUploads.Uploaded(Song("Five"));
    Check(InFile() == 1 && File.ReadAllText(At("lrclib-uploads.damaged.json")) == "[{\"Track\":\"One\"", "a damaged list is put aside");
}
finally { Directory.Delete(root, true); }
Console.WriteLine($"{passed} passed, {failed} failed");
return failed == 0 ? 0 : 1;

class Nobody : HttpMessageHandler
{
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage r, CancellationToken c) => Task.FromResult(new HttpResponseMessage(System.Net.HttpStatusCode.NotFound));
}
