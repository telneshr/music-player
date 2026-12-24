using System.Globalization;
using System.IO;

namespace YTMusicDesktop;

/// <summary>The language of telnes (see ui\i18n.js for the screens): kept in the "lang" file in the data folder
/// (written by setup or Settings); without one, Windows' own language when telnes has it. This holds the few
/// texts Windows draws for telnes itself: the tray menu, the taskbar buttons and the WebView2 message.</summary>
static class Lang
{
    public static string Code { get; private set; } = "en";

    static readonly Dictionary<string, string> Hr = new()
    {
        ["Open"] = "Otvori",
        ["Mini player"] = "Mini player",
        ["Shuffle: on"] = "Nasumično: uključeno",
        ["Shuffle: off"] = "Nasumično: isključeno",
        ["Repeat: this song"] = "Ponavljanje: ova pjesma",
        ["Repeat: this queue"] = "Ponavljanje: cijeli red",
        ["Repeat: off"] = "Ponavljanje: isključeno",
        ["Quit"] = "Zatvori telnes",
        ["Go back"] = "Natrag",
        ["Back to telnes"] = "Natrag u telnes",
        ["Try again"] = "Pokušaj ponovno",
        ["Sign in head: youtube"] = "Prijava na YouTube Music",
        ["Sign in line: youtube"] = "Ovo je Googleova stranica. telnes ne vidi tvoju lozinku i vraća se sam čim se prijaviš.",
        ["Sign in head: spotify"] = "Prijava na Spotify",
        ["Sign in line: spotify"] = "Ovo je Spotifyjeva stranica. telnes ne vidi tvoju lozinku i vraća se sam čim se prijaviš.",
        ["Sign in head: consent"] = "Jedno pitanje od Googlea",
        ["Sign in line: consent"] = "Google prije YouTube Musica pita za kolačiće. Odaberi što želiš i telnes se vraća sam.",
        ["Sign in head: again"] = "Nema prijave na YouTube Music",
        ["Sign in line: again"] = "Prijavi se ovdje ili se vrati u telnes i slušaj bez računa.",
        ["Sign in head: failed"] = "Stranica se nije otvorila",
        ["Sign in line: failed"] = "Provjeri internetsku vezu pa pokušaj ponovno. U telnesu se ništa nije promijenilo.",
        ["telnes is still on"] = "telnes i dalje radi",
        ["Your music keeps playing."] = "Glazba svira dalje.",
        ["It waits by the clock, ready to play."] = "Čeka pokraj sata, spreman za slušanje.",
        ["To open it, click its icon by the clock. Not there? Click the small arrow ^ first."] = "Otvori ga klikom na njegovu ikonu pokraj sata. Nije tamo? Prvo klikni malu strelicu ^.",
        ["OK"] = "U redu",
        ["Quit instead"] = "Ipak zatvori telnes",
        ["Play"] = "Reproduciraj",
        ["Pause"] = "Pauziraj",
        ["Previous"] = "Prethodna",
        ["Next"] = "Sljedeća",
        ["Save picture"] = "Spremi sliku",
        ["telnes backup"] = "Sigurnosna kopija telnesa",
        ["All files"] = "Sve datoteke",
        ["Save a backup"] = "Spremi sigurnosnu kopiju",
        ["Restore from a backup"] = "Vrati iz sigurnosne kopije",
        ["WebView2 missing"] =
            "telnes se ne može pokrenuti jer na ovom računalu nedostaje Microsoftov WebView2. telnes ga koristi za prikaz YouTube Musica i svojih zaslona. "
            + "Ponekad se ukloni zajedno s aplikacijama poput Microsoft Teamsa.\n\n"
            + "Otvoriti sada Microsoftovu stranicu za WebView2? Ondje preuzmi \"Evergreen Bootstrapper\", pokreni ga, pa ponovo pokreni telnes. "
            + "Prijava i postavke ostaju sačuvane.",
    };

    static readonly Dictionary<string, string> En = new()
    {
        ["Sign in head: youtube"] = "Sign in to YouTube Music",
        ["Sign in line: youtube"] = "This is Google's own page. telnes never sees your password, and comes back by itself once you're signed in.",
        ["Sign in head: spotify"] = "Sign in to Spotify",
        ["Sign in line: spotify"] = "This is Spotify's own page. telnes never sees your password, and comes back by itself once you're signed in.",
        ["Sign in head: consent"] = "One question from Google",
        ["Sign in line: consent"] = "Google asks about cookies before YouTube Music opens. Choose what you like, and telnes comes back by itself.",
        ["Sign in head: again"] = "You're not signed in to YouTube Music",
        ["Sign in line: again"] = "Sign in here, or go back to telnes and listen without an account.",
        ["Sign in head: failed"] = "The page didn't open",
        ["Sign in line: failed"] = "Check the internet connection, then try again. Nothing in telnes has changed.",
        ["WebView2 missing"] =
            "telnes can't start because Microsoft's WebView2 Runtime is missing from this PC. telnes uses it to show YouTube Music and its own screens. "
            + "It sometimes gets removed together with apps like Microsoft Teams.\n\n"
            + "Open Microsoft's WebView2 page now? Download the \"Evergreen Bootstrapper\" there, run it, then start telnes again. "
            + "Your sign-in and settings are kept.",
    };

    static string File(string dataDir) => Path.Combine(dataDir, "lang");

    public static void Load(string dataDir)
    {
        string? code = null;
        try { if (System.IO.File.Exists(File(dataDir))) code = System.IO.File.ReadAllText(File(dataDir)).Trim(); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        Code = Known(code ?? CultureInfo.CurrentUICulture.TwoLetterISOLanguageName);
    }

    public static void Save(string dataDir, string? code)
    {
        Code = Known(code);
        try { System.IO.File.WriteAllText(File(dataDir), Code); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }

    static string Known(string? code) => code == "hr" ? "hr" : "en";

    /// <summary>The text in telnes' language (English is the key).</summary>
    public static string T(string en) =>
        Code == "hr" && Hr.TryGetValue(en, out var hr) ? hr : En.TryGetValue(en, out var e) ? e : en;
}
