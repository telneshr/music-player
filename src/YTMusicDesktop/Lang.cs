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
        ["Play"] = "Reproduciraj",
        ["Pause"] = "Pauziraj",
        ["Previous"] = "Prethodna",
        ["Next"] = "Sljedeća",
        ["Save picture"] = "Spremi sliku",
        ["WebView2 missing"] =
            "telnes se ne može pokrenuti jer na ovom računalu nedostaje Microsoftov WebView2. telnes ga koristi za prikaz YouTube Musica i svojih zaslona. "
            + "Ponekad se ukloni zajedno s aplikacijama poput Microsoft Teamsa.\n\n"
            + "Otvoriti sada Microsoftovu stranicu za WebView2? Ondje preuzmi \"Evergreen Bootstrapper\", pokreni ga, pa ponovo pokreni telnes. "
            + "Prijava i postavke ostaju sačuvane.",
    };

    static readonly Dictionary<string, string> En = new()
    {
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
