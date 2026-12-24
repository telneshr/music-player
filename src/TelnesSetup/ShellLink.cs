using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;

namespace TelnesSetup;

/// <summary>Windows shortcuts (.lnk), written and read through Windows' own shell. (WScript.Shell, used before,
/// can't write one when a folder's name has a letter Windows' old character set lacks, such as the "ć" of an
/// account's name on a PC that isn't set to Croatian.)</summary>
static class ShellLink
{
    [ComImport, Guid("00021401-0000-0000-C000-000000000046")] class CShellLink { }

    [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellLinkW
    {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder file, int max, IntPtr found, uint flags);
        void GetIDList(out IntPtr list);
        void SetIDList(IntPtr list);
        void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder text, int max);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string text);
        void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder folder, int max);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string folder);
        void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder args, int max);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string args);
        void GetHotkey(out short key);
        void SetHotkey(short key);
        void GetShowCmd(out int show);
        void SetShowCmd(int show);
        void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder file, int max, out int index);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string file, int index);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string path, uint reserved);
        void Resolve(IntPtr window, uint flags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string file);
    }

    const int ReadOnly = 0, ReadWrite = 2, RawPath = 4, Longest = 1024;

    static T With<T>(Func<IShellLinkW, IPersistFile, T> use)
    {
        var link = new CShellLink();
        try { return use((IShellLinkW)link, (IPersistFile)link); }
        finally { Marshal.FinalReleaseComObject(link); }
    }

    /// <summary>Makes the shortcut, or makes it anew.</summary>
    public static void Make(string path, string exe, string folder, string description) => With((link, file) =>
    {
        Lead(link, exe, folder);
        link.SetDescription(description);
        file.Save(path, true);
        return true;
    });

    /// <summary>Lets a shortcut that's there lead to another program. Its arguments and the rest stay.</summary>
    public static void Repoint(string path, string exe, string folder) => With((link, file) =>
    {
        file.Load(path, ReadWrite);
        Lead(link, exe, folder);
        file.Save(path, true);
        return true;
    });

    static void Lead(IShellLinkW link, string exe, string folder)
    {
        link.SetPath(exe);
        link.SetWorkingDirectory(folder);
        link.SetIconLocation(exe, 0);
    }

    /// <summary>The program a shortcut leads to ("" when it leads to something else, a folder of Windows say).</summary>
    public static string Target(string path) => With((link, file) =>
    {
        file.Load(path, ReadOnly);
        var text = new StringBuilder(Longest);
        link.GetPath(text, Longest, IntPtr.Zero, RawPath);
        return Environment.ExpandEnvironmentVariables(text.ToString());
    });
}
