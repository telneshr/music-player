using System.IO;
using System.Text.Json;

namespace YTMusicDesktop;

// An update closes telnes while a song plays: afterwards the song goes on where it was, with what comes after
// it. What was playing is kept in a small file for the moment telnes is closed, and used once (ui/continue.js).
public partial class MainWindow
{
    static readonly TimeSpan ContinueWithin = TimeSpan.FromMinutes(10); // (telnes opened long after an update stays quiet)
    string ContinueFile => Path.Combine(dataDir, "continue.json");
    string? toContinue; // what was playing, until the interface has it
    bool closingForUpdate;

    void ReadContinue()
    {
#if DEBUG
        if (probeDir != null) return; // (a test copy shares the real one's folder)
#endif
        try
        {
            var file = new FileInfo(ContinueFile);
            if (!file.Exists) return;
            if (DateTime.UtcNow - file.LastWriteTimeUtc < ContinueWithin) toContinue = File.ReadAllText(file.FullName);
            file.Delete();
            if (toContinue == null) return;
            using var doc = JsonDocument.Parse(toContinue);
            // A timed sleep timer goes on too. If its time came while telnes was closed, the music stays off.
            var at = doc.RootElement.GetProperty("sleepAt").GetInt64();
            var left = (at - DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()) / 60000.0;
            if (at > 0 && left < 1) toContinue = null;
            else if (at > 0) SleepAsked("time", Math.Min(left, LongestSleep));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException or KeyNotFoundException or InvalidOperationException)
        {
            toContinue = null;
            Log("continue read " + e.GetType().Name);
        }
    }

    void SendContinue()
    {
        if (toContinue == null) return;
        Ui.CoreWebView2.PostWebMessageAsJson("{\"type\":\"continue\",\"data\":" + toContinue + "}");
        toContinue = null;
        Log("continuing after an update");
    }

    /// <summary>Keeps the song that's playing for after the update. Nothing when none is.</summary>
    async Task SaveContinue()
    {
#if DEBUG
        if (probeDir != null) return;
#endif
        try
        {
            var keep = toContinue; // (closed again before the interface was ready)
            if (keep == null && uiReady)
            {
                var asked = Ui.CoreWebView2.ExecuteScriptAsync("Continue.place()");
                if (await Task.WhenAny(asked, Task.Delay(2000)) != asked) return;
                var place = JsonSerializer.Deserialize<string>(await asked);
                if (string.IsNullOrEmpty(place)) return;
                using var doc = JsonDocument.Parse(place);
                keep = JsonSerializer.Serialize(new
                {
                    song = doc.RootElement.GetProperty("song"),
                    mix = doc.RootElement.TryGetProperty("mix", out var mix) ? mix : (JsonElement?)null,
                    sleepAt = sleepMode == "time" ? sleepAt : 0,
                    sleepSong = sleepMode == "song",
                });
            }
            if (keep != null) File.WriteAllText(ContinueFile, keep);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException or KeyNotFoundException or InvalidOperationException or System.Runtime.InteropServices.COMException)
        {
            Log("continue save " + e.GetType().Name);
        }
    }

    /// <summary>The installer asked telnes to close (App's ".Update" signal).</summary>
    public async Task CloseForUpdate()
    {
        if (closingForUpdate || quitting) return;
        closingForUpdate = true;
        Log("closing for an update");
        await SaveContinue();
        updateApplied = true; // (this update is the one going in, not one downloaded earlier)
        Quit();
    }

    async Task ApplyUpdate()
    {
        if (closingForUpdate || updateReady == null) return;
        closingForUpdate = true;
        await SaveContinue();
        var started = false;
        try { started = Updater.Apply(updateReady, IsVisible ? "" : StartHiddenArg); }
        catch (Exception e) when (e is IOException or System.ComponentModel.Win32Exception) { Log("update start failed " + e.GetType().Name); }
        if (started) { updateApplied = true; Quit(); return; }
        closingForUpdate = false;
        try { File.Delete(ContinueFile); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }
}
