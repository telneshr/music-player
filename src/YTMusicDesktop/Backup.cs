using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;

namespace YTMusicDesktop;

// Backup and restore, the app's part: files, and the order things happen in. What's in a backup and what a restore
// changes is decided in ui/backupmodel.js, which also lists everything telnes keeps and where. Nothing here goes online.
//
// A restore never runs inside the interface, which holds much of its data in memory and would write the old over the
// new. The interface is closed, and ui/restore.html takes its place for a moment:
//   1. it reads what's here now, and sends a backup of that and the undo: each thing it's about to change, as it is;
//   2. both are written to the disk here (and the app's own files), and only then may it start;
//   3. it writes, reads back, and says how it went; what failed it has put back itself;
//   4. the interface's browser is closed and opened again: it writes its storage to the disk minutes late, but always
//      when it closes. Only then is the undo deleted.
// If telnes is stopped in between, the undo is still there at the next start, and is carried out before anything
// else reads the data: so a restore is done whole, or not at all.
public partial class MainWindow
{
    const int PartSize = 512 * 1024; // letters in one message (as move.js)
    static readonly Dictionary<string, string> PcFiles = new() { ["discord"] = "discord.json", ["drawing"] = "drawing.json", ["uploads"] = "lrclib-uploads.json" };

    // A test copy shares the real data folder: its copies go into its own, and its restores change nothing (restore.js).
    // (One with "--gfx" has a data folder of its own, so there everything is for real.)
#if DEBUG
    static string? BackupTestDir => GfxTest != null ? null : Environment.GetCommandLineArgs().SkipWhile(a => a != "--probe").Skip(1).FirstOrDefault();
#else
    const string? BackupTestDir = null;
#endif
    static bool BackupTest => BackupTestDir != null;
    string BackupDir => Path.Combine(BackupTestDir ?? dataDir, "backups");
    string UndoFile => Path.Combine(BackupDir, BackupFiles.UndoName);

    readonly List<string> backupParts = [];
    string? openedBackup;      // the file looked at in the interface: the very text that's restored
    // undoOld: what's here is whole (the new or the old), and the undo on the disk only waits to be deleted.
    bool restoring, undoOld;
    int undoTurn;
    string? placeAfterRestore; // where the interface was, with the song being counted (as in SwitchUi)
    object? restoreSaid;       // told to the interface once it's there again
    System.Threading.Channels.Channel<(string cmd, string id, int n)>? restoreAnswers;

    void TellBackup(object message)
    {
        if (Ui.CoreWebView2 is { } core) core.PostWebMessageAsJson(JsonSerializer.Serialize(message));
    }

    // Messages of the backup settings and of the page that restores. True when it was one.
    bool OnBackupMessage(string? cmd, double value, string? id)
    {
        if (cmd == null || !(cmd.StartsWith("backup", StringComparison.Ordinal) || cmd.StartsWith("restore", StringComparison.Ordinal))) return false;
        if (cmd.StartsWith("restore", StringComparison.Ordinal))
        {
            restoreAnswers?.Writer.TryWrite((cmd, id ?? "", (int)value));
            return true;
        }
        if (restoring) return true;
        switch (cmd)
        {
            case "backupAsk": SendBackupState(); break;
            case "backupPart":
                if (value == 0) backupParts.Clear();
                backupParts.Add(id ?? "");
                break;
            // (After this message is done with: a window to choose a file in would hold up the browser otherwise.)
            case "backupSave": Dispatcher.BeginInvoke(() => SaveBackup(id == "auto" ? "auto" : "hand", (int)value)); break;
            case "backupDrop":
                try { Log("backup copies deleted: " + BackupFiles.Drop(BackupDir, JsonSerializer.Deserialize<string[]>(id ?? "[]") ?? [])); } catch (JsonException) { }
                SendBackupState();
                break;
            case "backupOpen": Dispatcher.BeginInvoke(() => OpenBackup(id)); break;
            case "backupClose": openedBackup = null; break;
            case "backupRestore": _ = RestoreBackup(id == "back" ? "back" : "add"); break;
        }
        return true;
    }

    void SendBackupState() => TellBackup(new { type = "backupState", copies = BackupFiles.List(BackupDir).Select(c => new { name = c.Name, head = c.Head }), pc = PcTexts(), test = BackupTest });

    static string? Joined(List<string> parts, int n)
    {
        var text = n > 0 && parts.Count == n ? string.Concat(parts) : null;
        parts.Clear();
        return text;
    }

    void SaveBackup(string kind, int n)
    {
        var text = Joined(backupParts, n);
        string? path = null, why = text == null ? "write" : null;
        if (why == null)
        {
            path = kind == "auto" ? Path.Combine(BackupDir, BackupFiles.NameFor(kind, DateTime.Now)) : AskBackupPath(save: true);
            if (path == null) { TellBackup(new { type = "backupSaved", kind, ok = false, why = "cancelled" }); return; }
            why = BackupFiles.Write(path, text!, KnownSecrets());
        }
        Log($"backup {kind}: {why ?? "saved"}, {text?.Length ?? 0} letters");
        TellBackup(new { type = "backupSaved", kind, ok = why == null, why, file = path == null ? "" : Path.GetFileName(path) });
        if (why == null) SendBackupState();
    }

    // The keys telnes knows, read only to make sure that none of them is in a backup. (Every *.key file: a new
    // kind of key is guarded too.)
    List<string> KnownSecrets()
    {
        var all = new List<string>();
        try
        {
            foreach (var f in Directory.EnumerateFiles(dataDir, "*.key"))
                try { all.AddRange(BackupFiles.KeysIn(Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(f), null, DataProtectionScope.CurrentUser)))); }
                catch (Exception e) when (e is CryptographicException || BackupFiles.Disk(e)) { }
            foreach (var f in Directory.EnumerateFiles(dataDir, "*key*.txt")) all.AddRange(BackupFiles.KeysIn(File.ReadAllText(f)));
        }
        catch (Exception e) when (BackupFiles.Disk(e)) { Log("backup: keys not checked, " + e.GetType().Name); }
        return all;
    }

    // Windows' own windows for choosing a file. (A test copy never shows one: its folder says which.)
    string? AskBackupPath(bool save)
    {
#if DEBUG
        if (probeDir != null)
        {
            var said = Path.Combine(probeDir, save ? "save-as.txt" : "open.txt");
            return File.Exists(said) ? File.ReadAllText(said).Trim() : null;
        }
#endif
        var filter = $"{Lang.T("telnes backup")} (*{BackupFiles.Extension})|*{BackupFiles.Extension}|{Lang.T("All files")} (*.*)|*.*";
        Microsoft.Win32.FileDialog dialog = save
            ? new Microsoft.Win32.SaveFileDialog { Title = Lang.T("Save a backup"), FileName = BackupFiles.NameFor("hand", DateTime.Now), DefaultExt = BackupFiles.Extension, AddExtension = true, OverwritePrompt = true, Filter = filter }
            : new Microsoft.Win32.OpenFileDialog { Title = Lang.T("Restore from a backup"), Filter = filter, CheckFileExists = true };
        return dialog.ShowDialog(this) == true ? dialog.FileName : null;
    }

    // name: one of telnes' own copies; none: a file the person picks.
    void OpenBackup(string? name)
    {
        openedBackup = null;
        string? path;
        if (string.IsNullOrEmpty(name)) path = AskBackupPath(save: false);
        else path = BackupFiles.IsOwnName(name) ? Path.Combine(BackupDir, name) : null;
        if (path == null) { TellBackup(new { type = "backupOpened", ok = false, why = "cancelled" }); return; }
        var (text, why) = BackupFiles.Read(path);
        Log("backup opened: " + (why ?? text!.Length + " letters"));
        if (text != null) { openedBackup = text; PostParts("backupText", text); }
        TellBackup(new { type = "backupOpened", ok = text != null, why, file = Path.GetFileName(path), pc = PcTexts() });
    }

    void PostParts(string type, string text)
    {
        for (int i = 0, n = 0; i < text.Length || n == 0; i += PartSize, n++)
            TellBackup(new { type, n, text = text.Substring(i, Math.Min(PartSize, text.Length - i)) });
    }

    // ---------- the app's own files ----------
    // Each one's text, null for one that isn't there; no answer at all when one is there and can't be read, so it's
    // never taken for missing.
    Dictionary<string, string?>? PcTexts()
    {
        try
        {
            return PcFiles.ToDictionary(f => f.Key, f => Path.Combine(dataDir, f.Value) is var path && File.Exists(path) ? File.ReadAllText(path) : null);
        }
        catch (Exception e) when (BackupFiles.Disk(e)) { Log("backup: files not read, " + e.GetType().Name); return null; }
    }

    // Puts these files in place (null: there was none), and what's held in memory with them.
    bool WritePcFiles(JsonElement files, bool reload = true)
    {
        if (BackupTest || files.ValueKind != JsonValueKind.Object) return true;
        var ok = true;
        foreach (var f in files.EnumerateObject())
        {
            if (!PcFiles.TryGetValue(f.Name, out var name)) continue;
            var path = Path.Combine(dataDir, name);
            if (f.Value.ValueKind == JsonValueKind.String)
            {
                var text = f.Value.GetString()!;
                // (One that already says this is left alone: in use, it can't be written, and nothing is wrong.)
                ok &= BackupFiles.Says(path, text) || BackupFiles.Write(path, text) == null;
            }
            else try { File.Delete(path); } catch (Exception e) when (BackupFiles.Disk(e)) { ok = false; }
            if (!reload) continue;
            if (f.Name == "discord") ReloadDiscord();
            else if (f.Name == "drawing") LoadDrawMode();
            else LrclibUploads.Reload();
        }
        return ok;
    }

    // ---------- restoring ----------
    async Task<bool> OpenRestorePage()
    {
        restoreAnswers = System.Threading.Channels.Channel.CreateUnbounded<(string, string, int)>();
        Ui.CoreWebView2.Navigate($"https://{UiHost}/restore.html");
        while (await RestoreAnswer(45) is { } a) if (a.cmd == "restoreReady") return true; // (not a late word of a page before)
        return false;
    }

    async Task<(string cmd, string id, int n)?> RestoreAnswer(int seconds)
    {
        using var late = new CancellationTokenSource(TimeSpan.FromSeconds(seconds));
        try { return await restoreAnswers!.Reader.ReadAsync(late.Token); }
        catch (OperationCanceledException) { return null; }
    }

    // A text from the page, in parts, the last message saying how many there were.
    async Task<(string cmd, string id, string? text)?> RestoreText(int seconds)
    {
        var parts = new List<string>();
        while (await RestoreAnswer(seconds) is { } a)
        {
            if (a.cmd == "restorePart") { parts.Add(a.id); continue; }
            return (a.cmd, a.id, a.n > 0 ? Joined(parts, a.n) : null);
        }
        return null;
    }

    async Task RestoreBackup(string how)
    {
        if (restoring || switching || !uiReady || openedBackup is not { } text)
        {
            if (!restoring) TellBackup(new { type = "restored", ok = false, why = "page", said = "" });
            return;
        }
        restoring = true;
        openedBackup = null;
        string why = "page", said = "";
        bool ok = false, settled = true; // settled: what's here is whole, the new or the old
        try
        {
            uiReady = false; // (nothing else is sent, and the interface isn't switched, until it's back)
            ForgetUndo(); // (of an earlier one)
            // (As in SwitchUi. This also saves the stats so far, and a play already counted isn't counted again.)
            var asked = Ui.CoreWebView2.ExecuteScriptAsync("typeof placeForSwitch === 'function' ? placeForSwitch() : ''");
            if (await Task.WhenAny(asked, Task.Delay(2000)) == asked) placeAfterRestore = JsonSerializer.Deserialize<string>(await asked);
            if (!File.Exists(UndoFile) && PcTexts() is { } pcNow && await OpenRestorePage())
            {
                PostParts("restoreText", text);
                TellBackup(new { type = "restoreGo", how, test = BackupTest, pc = pcNow, version = Updater.Current.ToString() });
                while (true)
                {
                    if (await RestoreText(120) is not { } a) { why = "page"; settled = !File.Exists(UndoFile); break; }
                    if (a.cmd == "restoreKeep") // the backup of how things are now
                    {
                        why = a.text == null ? "write" : BackupFiles.Write(Path.Combine(BackupDir, BackupFiles.NameFor("before", DateTime.Now)), a.text, KnownSecrets()) ?? "";
                        TellBackup(new { type = "restoreOn", ok = why == "" });
                    }
                    else if (a.cmd == "restoreUndo") // the undo, with the app's files to write
                    {
                        why = a.text == null ? "write" : BackupFiles.Write(UndoFile, a.text) ?? "";
                        if (why == "")
                        {
                            using var files = JsonDocument.Parse(a.id);
                            if (!WritePcFiles(files.RootElement)) why = "inuse";
                        }
                        TellBackup(new { type = "restoreOn", ok = why == "" });
                    }
                    else if (a.cmd == "restoreDone")
                    {
                        using var doc = JsonDocument.Parse(a.id);
                        var r = doc.RootElement;
                        ok = r.GetProperty("ok").GetBoolean();
                        settled = ok || r.GetProperty("undone").GetBoolean();
                        said = a.id;
                        if (!ok && r.GetProperty("why").GetString() is { Length: > 0 } w) why = w;
                        break;
                    }
                }
            }
        }
        catch (Exception e) // (whatever it was: the interface has to come back, and nothing may stay half done)
        {
            Log("restore: " + e.GetType().Name);
            settled = !File.Exists(UndoFile);
        }
        Log($"restore {how}: ok={ok} settled={settled} {(ok ? "" : why)}");
        if (!ok && settled && File.Exists(UndoFile) && !UndoFiles(true)) why = "stuck";
        if (ok || settled) undoOld = true;
        else if (!await UndoRestore()) why = "stuck";
        restoreSaid = new { type = "restored", ok, why = ok ? "" : why, said };
        try
        {
            if (BackupTest) // (it shares its browser with the real telnes, and wrote nothing)
            {
                ForgetUndo();
                Ui.CoreWebView2.Navigate($"https://{UiHost}/index.html");
            }
            else
            {
                var miniShown = mini?.IsVisible == true;
                mini?.CloseForGood();
                mini = null;
                var written = await CloseUiBrowser();
                await StartUi();
                ForgetUndoLater(written);
                if (miniShown) OpenMini(quietly: true);
            }
        }
        catch (Exception e) { Log("restore: interface not back, " + e.GetType().Name); }
        restoring = false;
    }

    // The interface is there again after a restore: what the player last said, and how it went.
    void AfterRestore()
    {
        SendBackupState();
        if (restoreSaid == null) return;
        if (placeAfterRestore is { Length: > 0 }) TellBackup(new { type = "restorePlace", place = placeAfterRestore });
        placeAfterRestore = null;
        foreach (var json in lastFromPage.Values) Ui.CoreWebView2.PostWebMessageAsJson(json);
        TellBackup(restoreSaid);
        restoreSaid = null;
    }

    // Closes the interface's browser, which writes all of its storage to the disk. True when it's known to be done.
    async Task<bool> CloseUiBrowser()
    {
        var closed = new TaskCompletionSource();
        if (uiEnvironment != null) uiEnvironment.BrowserProcessExited += (_, _) => closed.TrySetResult();
        uiEnvironment = null;
        // (The new view takes the focus as it's made: handed back when telnes isn't in front, see GiveFocusBack.)
        quietFront = IsActive ? IntPtr.Zero : GetForegroundWindow();
        quietMinimized = WindowState == System.Windows.WindowState.Minimized;
        ReplaceUiView(Ui.Visibility);
        await Task.WhenAny(closed.Task, Task.Delay(TimeSpan.FromSeconds(10)));
        return closed.Task.IsCompleted;
    }

    // ---------- the undo ----------
    // written: what was changed is on the disk, so the undo can go. Else it stays a good while longer than the browser
    // can take. (Until it's really gone it's tried again: at the next start it would be carried out.)
    async void ForgetUndoLater(bool written)
    {
        _ = EndQuietSoon();
        undoOld = true;
        var turn = ++undoTurn;
        if (!written) await Task.Delay(TimeSpan.FromMinutes(15));
        for (var i = 0; i < 30 && undoOld && turn == undoTurn; i++)
        {
            ForgetUndo();
            if (undoOld) await Task.Delay(TimeSpan.FromSeconds(20));
        }
    }

    void ForgetUndo()
    {
        if (!undoOld) return;
        try { File.Delete(UndoFile); undoOld = false; }
        catch (Exception e) when (BackupFiles.Disk(e)) { Log("restore: undo not deleted, " + e.GetType().Name); }
    }

    // The app's files as they were. At the start this runs before any of them is read. False when that didn't work.
    bool UndoFiles(bool reload)
    {
        try
        {
            if (undoOld || !File.Exists(UndoFile)) return true;
            using var doc = JsonDocument.Parse(File.ReadAllText(UndoFile));
            if (!doc.RootElement.TryGetProperty("pc", out var pc)) return true;
            // (A file can be in use for a moment, by a virus scanner say.)
            for (var i = 0; i < 3; i++) { if (WritePcFiles(pc, reload)) return true; Thread.Sleep(200); }
        }
        catch (Exception e) when (e is JsonException || BackupFiles.Disk(e)) { Log("restore: files not put back, " + e.GetType().Name); }
        return false;
    }

    // A restore that was cut off: the page puts back what the undo says.
    async Task<bool> UndoRestore()
    {
        bool ok = false, files = false;
        for (var i = 0; i < 3 && !(ok && files); i++)
            try
            {
                var text = File.ReadAllText(UndoFile);
                files = files || UndoFiles(true); // (each on its own: a file in use doesn't keep the rest from going back)
                if (ok || !await OpenRestorePage()) continue;
                PostParts("restoreText", text);
                TellBackup(new { type = "restoreBack", test = BackupTest });
                ok = await RestoreAnswer(120) is { cmd: "restoreDone" } a && a.id.Contains("\"ok\":true", StringComparison.Ordinal);
            }
            catch (Exception e) when (BackupFiles.Disk(e) || e is InvalidOperationException or ObjectDisposedException or System.Runtime.InteropServices.COMException) { Log("restore: undo failed, " + e.GetType().Name); }
        Log($"restore: undone={ok} files={files}");
        // (One that can't be carried out isn't tried at every start, over what was made since. The backup from
        // before the restore is in the list.)
        undoOld = true; // (it isn't tried over and over)
        if (ok && files) return true;
        try { File.Move(UndoFile, Path.ChangeExtension(UndoFile, ".failed.json"), true); }
        catch (Exception e) when (BackupFiles.Disk(e)) { Log("restore: undo not put away, " + e.GetType().Name); }
        return false;
    }

    // Before the interface starts: a restore that telnes didn't get to finish is undone.
    // True when there was one: the interface's browser then has to be opened again (see 4. above).
    async Task<bool> FinishRestore()
    {
        if (undoOld || restoring || !File.Exists(UndoFile)) return false;
        restoring = true;
        var ok = false;
        try { ok = await UndoRestore(); } finally { restoring = false; }
        restoreSaid = new { type = "restored", ok = false, why = ok ? "cut" : "stuck", said = "" };
        return true;
    }
}
