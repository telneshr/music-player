using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32;

namespace TelnesSetup;

/// <summary>Puts a file or folder in the Recycle Bin, or leaves it where it is. Windows deletes for good, without a
/// word, what can't go there (a network drive, a bin that's switched off or too small), so that is asked first, and
/// Windows is stopped when it says it won't use the bin.</summary>
static class RecycleBin
{
    /// <returns>True when it's in the Recycle Bin.</returns>
    public static bool Put(string path)
    {
        if (!Takes(path)) return false;
        var done = false;
        // (The shell wants a thread of its own kind; one that never answers doesn't hold setup up.)
        var t = new Thread(() =>
        {
            try { done = Recycle(path); }
            catch (Exception e) when (e is COMException or IOException or UnauthorizedAccessException or ArgumentException or InvalidCastException) { }
        }) { IsBackground = true };
        t.SetApartmentState(ApartmentState.STA);
        t.Start();
        return t.Join(TimeSpan.FromSeconds(60)) && done && !File.Exists(path) && !Directory.Exists(path);
    }

    /// <summary>Whether the drive has a bin that is on and big enough.</summary>
    public static bool Takes(string path)
    {
        try
        {
            var root = Path.GetPathRoot(Path.GetFullPath(path));
            if (string.IsNullOrEmpty(root) || root.StartsWith(@"\\", StringComparison.Ordinal) || new DriveInfo(root).DriveType != DriveType.Fixed) return false;
            var volume = new StringBuilder(64);
            if (!GetVolumeNameForVolumeMountPoint(root, volume, volume.Capacity)) return false; // (a letter that stands for a folder)
            var name = volume.ToString();
            var id = name.Substring(name.IndexOf('{')).TrimEnd('\\');
            using var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Explorer\BitBucket\Volume\" + id);
            if (key?.GetValue("NukeOnDelete") is int off && off != 0) return false;
            return key?.GetValue("MaxCapacity") is not int megabytes || Size(path) < (uint)megabytes * 1048576L;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException or System.Security.SecurityException) { return false; }
    }

    static long Size(string path)
    {
        if (File.Exists(path)) return new FileInfo(path).Length;
        long sum = 0;
        foreach (var f in new DirectoryInfo(path).EnumerateFiles("*", SearchOption.AllDirectories)) sum += f.Length;
        return sum;
    }

    static bool Recycle(string path)
    {
        var item = SHCreateItemFromParsingName(path, IntPtr.Zero, typeof(IShellItem).GUID);
        var op = (IFileOperation)new FileOperation();
        // No windows; undo allowed; to the bin; stop at the first failure.
        op.SetOperationFlags(0x0614 | 0x0040 | 0x00080000 | 0x00100000);
        var watch = new Watch();
        op.DeleteItem(item, watch);
        op.PerformOperations();
        return !op.GetAnyOperationsAborted() && watch.InBin;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool GetVolumeNameForVolumeMountPoint(string mountPoint, StringBuilder name, int length);

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    static extern IShellItem SHCreateItemFromParsingName(string path, IntPtr context, [MarshalAs(UnmanagedType.LPStruct)] Guid id);

    [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItem { }

    [ComImport, Guid("3ad05575-8857-4850-9277-11b85bdb8e09")]
    class FileOperation { }

    // (In the order Windows has them; the ones not used only hold their place.)
    [ComImport, Guid("947aab5f-0a5c-4c13-b4d6-4bf7836fc9f8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IFileOperation
    {
        void Advise(); void Unadvise();
        void SetOperationFlags(uint flags);
        void SetProgressMessage(); void SetProgressDialog(); void SetProperties(); void SetOwnerWindow();
        void ApplyPropertiesToItem(); void ApplyPropertiesToItems();
        void RenameItem(); void RenameItems(); void MoveItem(); void MoveItems(); void CopyItem(); void CopyItems();
        void DeleteItem(IShellItem item, IFileOperationProgressSink sink);
        void DeleteItems(); void NewItem();
        void PerformOperations();
        [return: MarshalAs(UnmanagedType.Bool)] bool GetAnyOperationsAborted();
    }

    [ComImport, Guid("04b0f1a7-9490-44bc-96e1-4296a31252e2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IFileOperationProgressSink
    {
        [PreserveSig] int StartOperations();
        [PreserveSig] int FinishOperations(int result);
        [PreserveSig] int PreRenameItem(uint flags, IntPtr item, IntPtr name);
        [PreserveSig] int PostRenameItem(uint flags, IntPtr item, IntPtr name, int result, IntPtr made);
        [PreserveSig] int PreMoveItem(uint flags, IntPtr item, IntPtr to, IntPtr name);
        [PreserveSig] int PostMoveItem(uint flags, IntPtr item, IntPtr to, IntPtr name, int result, IntPtr made);
        [PreserveSig] int PreCopyItem(uint flags, IntPtr item, IntPtr to, IntPtr name);
        [PreserveSig] int PostCopyItem(uint flags, IntPtr item, IntPtr to, IntPtr name, int result, IntPtr made);
        [PreserveSig] int PreDeleteItem(uint flags, IntPtr item);
        [PreserveSig] int PostDeleteItem(uint flags, IntPtr item, int result, IntPtr made);
        [PreserveSig] int PreNewItem(uint flags, IntPtr to, IntPtr name);
        [PreserveSig] int PostNewItem(uint flags, IntPtr to, IntPtr name, IntPtr template, uint attributes, int result, IntPtr made);
        [PreserveSig] int UpdateProgress(uint total, uint done);
        [PreserveSig] int ResetTimer();
        [PreserveSig] int PauseTimer();
        [PreserveSig] int ResumeTimer();
    }

    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    sealed class Watch : IFileOperationProgressSink
    {
        const uint ToBin = 0x80; // TSF_DELETE_RECYCLE_IF_POSSIBLE
        const int Stop = unchecked((int)0x80004004); // E_ABORT
        public bool InBin { get; private set; }
        public int PreDeleteItem(uint flags, IntPtr item) => (flags & ToBin) != 0 ? 0 : Stop;
        // (`made` is the thing in the bin: there is none when it was deleted for good.)
        public int PostDeleteItem(uint flags, IntPtr item, int result, IntPtr made) { InBin = result >= 0 && made != IntPtr.Zero; return 0; }
        public int StartOperations() => 0;
        public int FinishOperations(int result) => 0;
        public int PreRenameItem(uint flags, IntPtr item, IntPtr name) => 0;
        public int PostRenameItem(uint flags, IntPtr item, IntPtr name, int result, IntPtr made) => 0;
        public int PreMoveItem(uint flags, IntPtr item, IntPtr to, IntPtr name) => 0;
        public int PostMoveItem(uint flags, IntPtr item, IntPtr to, IntPtr name, int result, IntPtr made) => 0;
        public int PreCopyItem(uint flags, IntPtr item, IntPtr to, IntPtr name) => 0;
        public int PostCopyItem(uint flags, IntPtr item, IntPtr to, IntPtr name, int result, IntPtr made) => 0;
        public int PreNewItem(uint flags, IntPtr to, IntPtr name) => 0;
        public int PostNewItem(uint flags, IntPtr to, IntPtr name, IntPtr template, uint attributes, int result, IntPtr made) => 0;
        public int UpdateProgress(uint total, uint done) => 0;
        public int ResetTimer() => 0;
        public int PauseTimer() => 0;
        public int ResumeTimer() => 0;
    }
}
