using System.IO;
using System.Text.Json;
using System.Windows;

namespace YTMusicDesktop;

// Somebody's first minutes with telnes. Its own screens show from the start, with the welcome (ui/welcome.js)
// in front; the two services' pages come up only to sign in, with a line above them that says so, and telnes
// comes back by itself. Before 2026-12-24 a new person met YouTube Music's bare page and no telnes at all:
// without an account there was no way in. This also has the note, said once, that the window's X leaves telnes
// running by the clock (TrayNote.cs).
public partial class MainWindow
{
#if DEBUG
    // "--fresh <folder>" with --probe: a test copy with a data folder of its own, as on a PC telnes was never on.
    static readonly string? FreshDir = Environment.GetCommandLineArgs().SkipWhile(a => a != "--fresh").Skip(1).FirstOrDefault();
    // (Any other test copy shares the real data folder: nothing is written there.)
    bool KeepsNothing => TestCopy && FreshDir == null;
    bool TestCopy => probeDir != null;
#else
    const bool KeepsNothing = false, TestCopy = false;
#endif

    /// <summary>There from the first start until the welcome is finished or closed, so one cut short comes back.</summary>
    string WelcomeFile => Path.Combine(dataDir, "welcome-waiting");
    /// <summary>The person goes without a YouTube account: telnes' own screens show although nobody is signed in.</summary>
    string NoAccountFile => Path.Combine(dataDir, "without-account");
    string TrayToldFile => Path.Combine(dataDir, "tray-told");

    bool welcomeWaits, withoutAccount, accountKnown;
    /// <summary>The page brought up to sign in or to answer Google's question about cookies ("youtube", "consent",
    /// "spotify"), or "". telnes comes back by itself once that's done.</summary>
    string askedPage = "";

    /// <summary>telnes' own screens stand in front even though nobody is signed in to YouTube Music.</summary>
    bool OwnScreensFirst => welcomeWaits || withoutAccount;

    void ReadFirstStart(bool hadData)
    {
        if (!hadData) Mark(WelcomeFile, true);
        welcomeWaits = File.Exists(WelcomeFile);
        withoutAccount = File.Exists(NoAccountFile);
        pageComing = OwnScreensFirst;
    }

    void Mark(string file, bool on)
    {
        if (KeepsNothing) return;
        try { if (on) File.WriteAllText(file, ""); else File.Delete(file); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { Log("first start " + e.GetType().Name); }
    }

    // Google's question about cookies: asked before YouTube Music opens, where the law wants it. Nothing of
    // YouTube Music is there until it's answered, and only the person answers it.
    bool AtConsent => Player.CoreWebView2 is { } p && HostOf(p.Source) is "consent.youtube.com" or "consent.google.com";
    bool AtMusic => Player.CoreWebView2 is { } p && HostOf(p.Source) == "music.youtube.com";

    void SendAccount()
    {
        if (!uiReady) return;
        Ui.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new
        {
            type = "account", welcome = welcomeWaits, without = withoutAccount, known = accountKnown, signedIn, consent = AtConsent,
            spotifyOn, spotifySignedIn = spotifyOn && spotifySignedIn,
        }));
    }

    void EndWelcome()
    {
        welcomeWaits = false;
        Mark(WelcomeFile, false);
        // (Closed without choosing: the same as going without an account, until one signs in.)
        if (!signedIn) GoWithout(true);
        SendAccount();
    }

    void GoWithout(bool on)
    {
        if (withoutAccount == on) return;
        withoutAccount = on;
        Mark(NoAccountFile, on);
    }

    /// <summary>From telnes' own screens: "youtube", "consent" or "spotify".</summary>
    async Task AskOnPage(string? which)
    {
        if (which == "spotify")
        {
            askedPage = which;
            if (!spotifyOn) await SetSpotify(true); // (turns it on and shows its page)
            else ShowPage(true, true);
            if (askedPage == which && spotifySignedIn) askedPage = "";
            // (Its sign-in page at once, instead of the front page with a small button in its corner.)
            else if (Spotify.CoreWebView2 is { } sp) sp.Navigate(SpotifySignIn);
        }
        else if (which is "youtube" or "consent" && Player.CoreWebView2 is { } p)
        {
            askedPage = which;
            if (which == "youtube" && !signedIn) p.Navigate(YouTubeSignIn);
            else if (which == "consent" && !AtConsent && !AtMusic) p.Navigate(Home);
            ShowPage(true);
        }
        ShowSignBar();
    }

    // Where the "Sign in" buttons of the two pages lead.
    const string YouTubeSignIn = "https://accounts.google.com/ServiceLogin?service=youtube&uilel=3&passive=true&continue=https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26next%3Dhttps%253A%252F%252Fmusic.youtube.com%252F";
    const string SpotifySignIn = "https://accounts.spotify.com/en/login?continue=https%3A%2F%2Fopen.spotify.com%2F";

    /// <summary>YouTube Music's page said who is (or isn't) signed in; `changed` when that's news.</summary>
    void OnAccount(bool changed)
    {
        var first = !accountKnown;
        accountKnown = true;
        if (signedIn) GoWithout(false);
        // Signed in, or the question about cookies answered: back to telnes.
        if (askedPage == "consent" || (askedPage == "youtube" && signedIn)) { askedPage = ""; if (pageOpen && !spotifyPage) ShowPage(false); }
        if (first || changed) { ShowSignBar(); SendAccount(); }
    }

    /// <summary>Back in telnes without having signed in: Google's page took the place of YouTube Music's, which
    /// does the searching and playing, so that one comes back.</summary>
    void LeaveSignIn()
    {
        if (signedIn && AtMusic) return;
        if (askedPage == "youtube" || (!AtMusic && !AtConsent)) { pageComing = true; Player.CoreWebView2?.Navigate(Home); }
    }

    // telnes' own screens stand there while YouTube Music's page is still on its way: a search or a song pressed
    // then would reach no page and be lost. It waits, as long as the screens wait for an answer (LOAD_WAIT_MS).
    bool pageComing;
    readonly List<(DateTime At, string Json)> held = [];

    /// <summary>The page's first word: it's there, and knows who is signed in.</summary>
    void PageCame()
    {
        pageComing = false;
        foreach (var (at, json) in held)
            if (DateTime.UtcNow - at < TimeSpan.FromSeconds(25)) Player.CoreWebView2?.PostWebMessageAsJson(json);
        held.Clear();
    }

    void OnSpotifyAccount()
    {
        if (askedPage == "spotify" && spotifySignedIn) { askedPage = ""; if (spotifyPage) ShowPage(false); }
        SendAccount();
    }

    // The line above a page brought up to sign in: what to do there, and that telnes comes back by itself.
    void ShowSignBar()
    {
        if (!pageOpen) askedPage = "";
        var text = !pageOpen ? "" : askedPage switch
        {
            "youtube" => "Sign in line: youtube",
            "spotify" => "Sign in line: spotify",
            "consent" => "Sign in line: consent",
            // (Somebody whose sign-in ended, with a page nobody asked for in front of them.)
            _ => !spotifyPage && accountKnown && !signedIn ? "Sign in line: again" : "",
        };
        SignBar.Visibility = text.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
        SignLine.Text = text.Length > 0 ? Lang.T(text) : "";
        PageBackButton.Content = Lang.T("Go back");
    }

    // ---------- the X leaves telnes running by the clock: said once ----------
    TrayNote? trayNote;

    void TellTray()
    {
        if (KeepsNothing || startedInTray || File.Exists(TrayToldFile)) return;
        Mark(TrayToldFile, true);
        trayNote = new TrayNote(shownPlaying, Quit) { Aside = TestCopy };
        trayNote.Closed += (_, _) => trayNote = null;
        trayNote.Show();
    }
}
