using System.Text.Json;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Wpf;

namespace YTMusicDesktop;

// The sleep timer. The time is kept here, so it goes on while the interface is restarting (a game
// started) or telnes is minimized or in the tray. Both player pages are told, and whichever is playing
// when the time comes fades, pauses and puts the volume back (bridge/sleeper.js).
public partial class MainWindow
{
    const int LongestSleep = 600; // minutes

    string sleepMode = "off"; // "time" or "song" (end of this song)
    long sleepAt; // ms since 1970: when to pause, or for "song" when it was asked
    DispatcherTimer? sleepWatch;

    string SleepWanted => sleepMode == "off" ? "off" : $"{sleepMode}:{sleepAt}";

    void SleepAsked(string? what, double minutes)
    {
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var length = minutes is >= 1 and <= LongestSleep ? (long)(minutes * 60000) : 0;
        switch (what)
        {
            case "time" when length > 0: sleepMode = "time"; sleepAt = now + length; break;
            case "add" when length > 0 && sleepMode == "time":
                sleepAt = Math.Min(Math.Max(sleepAt, now) + length, now + LongestSleep * 60000L);
                break;
            case "song": sleepMode = "song"; sleepAt = now; break;
            case "off": sleepMode = "off"; sleepAt = 0; break;
            default: return;
        }
        Log("sleep timer " + sleepMode + (sleepMode == "time" ? $" {(sleepAt - now) / 60000.0:0} min" : ""));
        SendSleep(Player);
        SendSleep(Spotify);
        TellSleep();
        if (sleepWatch == null)
        {
            sleepWatch = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
            sleepWatch.Tick += (_, _) =>
            {
                // (The pages have paused by now; they're left to it.)
                if (sleepMode == "time" && DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() > sleepAt + 1000) SleepOver();
            };
        }
        if (sleepMode == "time") sleepWatch.Start(); else sleepWatch.Stop();
    }

    void SleepOver()
    {
        // "End of this song" happened on one page: the other one is still waiting for its own, so both are
        // told. (A timed one needs nothing: both know the time, and give up by themselves.)
        var song = sleepMode == "song";
        sleepMode = "off";
        sleepAt = 0;
        sleepWatch?.Stop();
        Log("sleep timer over");
        if (song) { SendSleep(Player); SendSleep(Spotify); }
        TellSleep();
    }

    void SendSleep(WebView2 page) =>
        page.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { cmd = "sleep", id = sleepMode, value = sleepAt }));

    void TellSleep()
    {
        if (uiReady) Ui.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "sleep", mode = sleepMode, at = sleepAt }));
    }

    // With each report of the page playing: "end of this song" has happened, or the page doesn't know of
    // the timer (it was loaded again, or Spotify's was only now started).
    void CheckSleep(JsonElement state)
    {
        if (sleepMode == "off") return;
        string Str(string name) => state.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
        if (Str("slept") == SleepWanted) { if (sleepMode == "song") SleepOver(); }
        else if (Str("sleep") != SleepWanted && (sleepMode == "song" || DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() < sleepAt))
            SendSleep(SpotifyPlays ? Spotify : Player);
    }
}
