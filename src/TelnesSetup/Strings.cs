using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.CompilerServices;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;

namespace TelnesSetup;

/// <summary>Setup in English or Croatian: Croatian when telnes was set to it before, or when Windows is in
/// Croatian; the button in the title bar switches. The texts are written in English, which is the key.</summary>
static class L
{
    public static string Code = "en";

    public static void Pick()
    {
        if (App.Arg("--lang") is string forced) { Code = forced == "hr" ? "hr" : "en"; return; }
        try
        {
            var file = Path.Combine(Installer.DataDir, "lang");
            if (File.Exists(file)) { Code = File.ReadAllText(file).Trim() == "hr" ? "hr" : "en"; return; }
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        Code = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "hr" ? "hr" : "en";
    }

    /// <summary>The text in the language chosen; {0}, {1} are filled in.</summary>
    public static string T(string en, params object[] args)
    {
        var s = Code == "hr" && Hr.TryGetValue(en, out var hr) ? hr : en;
        return args.Length > 0 ? string.Format(s, args) : s;
    }

    // ---------- the window's own texts (from MainWindow.xaml): swapped in place, and back ----------
    static readonly ConditionalWeakTable<DependencyObject, Dictionary<string, string>> originals = new();

    public static void Apply(DependencyObject root)
    {
        foreach (var child in LogicalTreeHelper.GetChildren(root))
            if (child is DependencyObject d) { Swap(d); Apply(d); }
    }

    static void Swap(DependencyObject d)
    {
        var saved = originals.GetOrCreateValue(d);
        string Get(string what, string now) => saved.TryGetValue(what, out var en) ? en : saved[what] = now;
        if (d is TextBlock tb && !string.IsNullOrEmpty(tb.Text) && BindingOperationsHasNone(tb)) tb.Text = T(Get("text", tb.Text));
        if (d is Button b && b.Content is string c) b.Content = T(Get("content", c));
        if (d is FrameworkElement fe && fe.ToolTip is string tip) fe.ToolTip = T(Get("tip", tip));
        if (AutomationProperties.GetName(d) is string name && name.Length > 0) AutomationProperties.SetName(d, T(Get("name", name)));
    }

    static bool BindingOperationsHasNone(TextBlock tb) => System.Windows.Data.BindingOperations.GetBinding(tb, TextBlock.TextProperty) == null;

    static readonly Dictionary<string, string> Hr = new()
    {
        ["telnes setup"] = "Instalacija telnesa",
        ["Minimize"] = "Smanji",
        ["Close"] = "Zatvori",
        ["Install telnes"] = "Instaliraj telnes",
        ["Update telnes"] = "Ažuriraj telnes",
        ["Reinstall telnes"] = "Ponovo instaliraj telnes",
        ["Install"] = "Instaliraj",
        ["Update"] = "Ažuriraj",
        ["Reinstall"] = "Instaliraj ponovo",
        ["Close telnes and install"] = "Zatvori telnes i instaliraj",
        ["Close telnes and update"] = "Zatvori telnes i ažuriraj",
        ["Close telnes and reinstall"] = "Zatvori telnes i instaliraj ponovo",
        ["A music player for YouTube Music, with lyrics timed word by word."] = "Glazbeni player za YouTube Music, sa stihovima usklađenima riječ po riječ.",
        [" Version {0}."] = " Verzija {0}.",
        ["You have version {0}."] = "Imaš verziju {0}.",
        [" This is version {0}."] = " Ovo je verzija {0}.",
        ["What telnes needs"] = "Što telnes treba",
        ["Microsoft Edge WebView2"] = "Microsoft Edge WebView2",
        ["Checking…"] = "Provjeravam…",
        ["Check again"] = "Provjeri ponovo",
        ["Installed (version {0}). telnes uses it to show its window."] = "Instaliran (verzija {0}). telnes ga koristi za prikaz svog prozora.",
        ["Not installed. telnes needs it to show its window."] = "Nije instaliran. telnes ga treba za prikaz svog prozora.",
        ["Install WebView2 for me"] = "Instaliraj mi WebView2",
        ["Setup downloads it from Microsoft (about 2 MB) and installs it. Needs the internet."] = "Instalacija ga preuzima od Microsofta (oko 2 MB) i instalira. Treba internet.",
        ["Options"] = "Mogućnosti",
        ["Shortcut on the desktop"] = "Prečac na radnoj površini",
        ["telnes is always added to the Start menu."] = "telnes se uvijek dodaje u izbornik Start.",
        ["Start with Windows"] = "Pokreni s Windowsima",
        ["Opens in the system tray."] = "Otvara se u traci sustava.",
        ["Update automatically"] = "Ažuriraj automatski",
        ["New versions download by themselves and install when telnes closes or starts with Windows, never during a song."] = "Nove verzije same se preuzimaju i instaliraju kad se telnes zatvori ili pokrene s Windowsima, nikad usred pjesme.",
        ["Installs to {0}, for you only. No administrator rights needed. Your sign-in and settings are kept."] = "Instalira se u {0}, samo za tebe. Ne trebaju administratorska prava. Prijava i postavke ostaju sačuvane.",
        ["telnes is open. Setup closes it to install, so the music stops."] = "telnes je otvoren. Instalacija ga zatvara, pa će glazba stati.",
        ["Remove telnes"] = "Ukloni telnes",
        ["Installing telnes"] = "Instaliram telnes",
        ["Updating telnes"] = "Ažuriram telnes",
        ["Removing telnes"] = "Uklanjam telnes",
        ["Getting ready"] = "Pripremam",
        ["Getting WebView2"] = "Dohvaćam WebView2",
        ["Downloading WebView2 from Microsoft"] = "Preuzimam WebView2 od Microsofta",
        ["Installing WebView2"] = "Instaliram WebView2",
        ["Unpacking telnes"] = "Raspakiravam telnes",
        ["Closing telnes"] = "Zatvaram telnes",
        ["Putting telnes in place"] = "Postavljam telnes",
        ["Removing your sign-in and settings"] = "Uklanjam prijavu i postavke",
        ["Done"] = "Gotovo",
        ["telnes is installed"] = "telnes je instaliran",
        ["telnes is up to date"] = "telnes je ažuran",
        ["You'll find it in the Start menu."] = "Naći ćeš ga u izborniku Start.",
        ["You'll find it in the Start menu and on your desktop."] = "Naći ćeš ga u izborniku Start i na radnoj površini.",
        ["An older telnes ({0}) is still in {1}. Opening or installing it again brings the old version back, so you can delete that folder. Your sign-in and settings are not in it."] =
            "Starija verzija telnesa ({0}) još je u mapi {1}. Ako je otvoriš ili ponovo instaliraš, vratit će se stara verzija, pa tu mapu možeš obrisati. Prijava i postavke nisu u njoj.",
        ["Is this the old telnes?"] = "Je li ovo stari telnes?",
        ["Are these old copies of telnes?"] = "Jesu li ovo stare kopije telnesa?",
        ["The new telnes is installed. This one is moved to the Recycle Bin: only telnes' own files, nothing else in that folder. Your sign-in and settings aren't in it."] =
            "Novi telnes je instaliran. Ovaj se premješta u koš za smeće: samo telnesove datoteke, ništa drugo iz te mape. Prijava i postavke nisu u njemu.",
        ["The new telnes is installed. The ones you tick are moved to the Recycle Bin: only telnes' own files, nothing else in those folders. Your sign-in and settings aren't in them."] =
            "Novi telnes je instaliran. Označene kopije premještaju se u koš za smeće: samo telnesove datoteke, ništa drugo iz tih mapa. Prijava i postavke nisu u njima.",
        ["Open folder"] = "Otvori mapu",
        ["Keep it"] = "Zadrži",
        ["Keep them"] = "Zadrži ih",
        ["Move to Recycle Bin"] = "Premjesti u koš",
        ["Moving the old telnes to the Recycle Bin"] = "Premještam stari telnes u koš",
        ["Removed 1 older copy of telnes. It's in the Recycle Bin."] = "Uklonjena je 1 starija kopija telnesa. U košu za smeće je.",
        ["Removed {0} older copies of telnes. They're in the Recycle Bin."] = "Uklonjeno starijih kopija telnesa: {0}. U košu za smeće su.",
        ["Open telnes"] = "Otvori telnes",
        ["Try again"] = "Pokušaj ponovo",
        ["WebView2 didn't install."] = "WebView2 se nije instalirao.",
        ["WebView2 couldn't be downloaded. Check the internet connection."] = "WebView2 se nije mogao preuzeti. Provjeri internetsku vezu.",
        ["{0} Run setup again later, or get it from Microsoft's WebView2 page."] = "{0} Pokreni instalaciju ponovo kasnije ili ga preuzmi s Microsoftove stranice za WebView2.",
        ["telnes couldn't be installed"] = "telnes se nije mogao instalirati",
        ["telnes couldn't be updated"] = "telnes se nije mogao ažurirati",
        ["{0} Nothing was changed: the telnes you had still works."] = "{0} Ništa nije promijenjeno: dosadašnji telnes i dalje radi.",
        ["A file of telnes was still in use."] = "Jedna datoteka telnesa još je bila u upotrebi.",
        ["A file couldn't be written: {0}"] = "Datoteka se nije mogla zapisati: {0}",
        ["This setup file is incomplete"] = "Ova instalacijska datoteka nije potpuna",
        ["Download telnes again from its GitHub page and run the new file."] = "Ponovo preuzmi telnes s njegove GitHub stranice i pokreni novu datoteku.",
        ["Remove telnes?"] = "Ukloniti telnes?",
        ["telnes and its shortcuts are removed from this PC."] = "telnes i njegovi prečaci uklanjaju se s ovog računala.",
        ["Also remove my sign-in, settings and downloads"] = "Ukloni i moju prijavu, postavke i preuzimanja",
        ["Leave this off to keep them for when you install telnes again. Removed data can't be brought back."] = "Ostavi isključeno da ih sačuvaš za ponovnu instalaciju. Uklonjeni podaci ne mogu se vratiti.",
        ["Cancel"] = "Odustani",
        ["telnes couldn't be fully removed"] = "telnes se nije mogao potpuno ukloniti",
        ["telnes was removed"] = "telnes je uklonjen",
        ["Your sign-in and settings are kept, for when you install it again."] = "Prijava i postavke ostaju sačuvane za ponovnu instalaciju.",
        ["Your sign-in, settings and downloads were removed too."] = "Uklonjeni su i prijava, postavke i preuzimanja.",
        ["Hrvatski"] = "Hrvatski",
        ["English"] = "English",
    };
}
