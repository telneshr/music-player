using System.IO;
using System.Text.Json;
using System.Windows;
using Microsoft.Web.WebView2.Core;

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

    /// <summary>There from the first start until the setup is finished or closed, so one cut short comes back.
    /// In it: the step it was at ("" before it began), so it goes on there, also after restoring a backup.</summary>
    string WelcomeFile => Path.Combine(dataDir, "welcome-waiting");
    /// <summary>The person goes without a YouTube account: telnes' own screens show although nobody is signed in.</summary>
    string NoAccountFile => Path.Combine(dataDir, "without-account");
    string TrayToldFile => Path.Combine(dataDir, "tray-told");

    bool welcomeWaits, withoutAccount, accountKnown;
    string welcomeStep = "";
    /// <summary>The page brought up to sign in or to answer Google's question about cookies ("youtube", "consent",
    /// "spotify"), or "". telnes comes back by itself once that's done.</summary>
    string askedPage = "";

    /// <summary>telnes' own screens stand in front even though nobody is signed in to YouTube Music.</summary>
    bool OwnScreensFirst => welcomeWaits || withoutAccount;

    void ReadFirstStart(bool hadData)
    {
        if (!hadData) Mark(WelcomeFile, true);
        welcomeWaits = File.Exists(WelcomeFile);
        try { if (welcomeWaits) welcomeStep = StepName(File.ReadAllText(WelcomeFile)); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        withoutAccount = File.Exists(NoAccountFile);
        pageComing = OwnScreensFirst;
    }

    static string StepName(string? step) => step is { Length: > 0 and < 20 } && step.All(char.IsAsciiLetterLower) ? step : "";

    /// <summary>The setup came to this step. Opened from Settings it isn't kept: there's nothing to go on with.</summary>
    void SetupStep(string? step)
    {
        if (!welcomeWaits) return;
        welcomeStep = StepName(step);
        Mark(WelcomeFile, true, welcomeStep);
    }

    void Mark(string file, bool on, string text = "")
    {
        if (KeepsNothing) return;
        try { if (on) File.WriteAllText(file, text); else File.Delete(file); }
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
            spotifyOn, spotifySignedIn = spotifyOn && spotifySignedIn, step = welcomeStep, asking = askedPage, failed = pageFailed,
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
            pageFailed = false;
            spotifyByAsking |= !spotifyOn; // (a second try finds it on already)
            if (!spotifyOn) await SetSpotify(true); // (turns it on and shows its page)
            else ShowPage(true, true);
            if (askedPage == which && spotifySignedIn) askedPage = "";
            // (Its sign-in page at once, instead of the front page with a small button in its corner.)
            else if (Spotify.CoreWebView2 is { } sp) sp.Navigate(SpotifySignIn);
        }
        else if (which is "youtube" or "consent" && Player.CoreWebView2 is { } p)
        {
            askedPage = which;
            pageFailed = false;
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
        // (Spotify was only turned on to sign in: without that it's off again, as it was.)
        // (On its own page after signing in, its first word may still be on the way: then it stays.)
        if (askedPage == "spotify" && spotifyByAsking && !spotifySignedIn && HostOf(Spotify.CoreWebView2?.Source ?? "") != "open.spotify.com") _ = SetSpotify(false);
        spotifyByAsking = false;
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
        if (spotifySignedIn) spotifyByAsking = false;
        if (askedPage == "spotify" && spotifySignedIn) { askedPage = ""; if (spotifyPage) ShowPage(false); }
        SendAccount();
    }

    // ---------- the header above a page brought up to sign in ----------
    // Whose page it is, its address, what to do there and what telnes sees of it, and the one way back. It takes the
    // place of the strip beside the page.
    bool pageFailed, spotifyByAsking;

    void ShowSignBar()
    {
        if (!pageOpen) askedPage = "";
        var what = !pageOpen ? "" : askedPage.Length > 0 ? askedPage
            // (Somebody whose sign-in ended, with a page nobody asked for in front of them.)
            : !spotifyPage && accountKnown && !signedIn ? "again" : "";
        var on = what.Length > 0;
        SignBar.Visibility = on ? Visibility.Visible : Visibility.Collapsed;
        PageBack.Visibility = pageOpen && BackWorks && !on ? Visibility.Visible : Visibility.Collapsed;
        PageBackButton.Content = Lang.T("Go back");
        if (!on) return;
        var failed = pageFailed && askedPage.Length > 0;
        SignHead.Text = Lang.T(failed ? "Sign in head: failed" : "Sign in head: " + what);
        SignLine.Text = Lang.T(failed ? "Sign in line: failed" : "Sign in line: " + what);
        SignHost.Text = (spotifyPage ? Spotify : Player).CoreWebView2 is { } page && HostOf(page.Source) is { Length: > 1 } host ? host : "";
        SignPlace.Visibility = !failed && SignHost.Text.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
        SignAgain.Visibility = failed ? Visibility.Visible : Visibility.Collapsed;
        SignAgain.Content = Lang.T("Try again");
        SignBack.Content = Lang.T("Back to telnes");
        SignBack.Visibility = BackWorks ? Visibility.Visible : Visibility.Collapsed;
    }

    /// <summary>A page of the two services came, or didn't (no internet, for one): its header says so.</summary>
    void OnPageLoaded(CoreWebView2 page, CoreWebView2NavigationCompletedEventArgs e)
    {
        // (One page giving way to the next is no failure.)
        if (e.WebErrorStatus is CoreWebView2WebErrorStatus.OperationCanceled or CoreWebView2WebErrorStatus.ConnectionAborted) return;
        if (askedPage.Length > 0 && (askedPage == "spotify") == (page == Spotify.CoreWebView2)) pageFailed = !e.IsSuccess && e.HttpStatusCode == 0;
        ShowSignBar();
        SendAccount();
    }

    void OnSignAgain(object sender, RoutedEventArgs e)
    {
        var which = askedPage;
        if (which == "consent") { pageFailed = false; Player.CoreWebView2?.Navigate(Home); ShowSignBar(); }
        else _ = AskOnPage(which);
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
