using System;
using System.IO;
using System.IO.Compression;
using System.Text;

namespace TelnesSetup;

/// <summary>The ready-built telnes, carried at the end of the setup file itself, so the download is one file.
/// release.ps1 writes: [this program][telnes as a zip][the zip's length, 8 bytes][the mark "TLNSPAY1"].
/// The same program without the zip is kept in the install folder, to remove telnes later.</summary>
sealed class Payload : IDisposable
{
    const string Mark = "TLNSPAY1";
    readonly FileStream file;
    public long Start { get; }
    public long Length { get; }
    public string? Version { get; }

    Payload(FileStream file, long start, long length)
    {
        this.file = file;
        Start = start;
        Length = length;
        using var zip = Open();
        var entry = zip.GetEntry("version.txt");
        if (entry != null)
            using (var r = new StreamReader(entry.Open())) Version = r.ReadToEnd().Trim();
    }

    /// <summary>The telnes inside this file (or the zip given with --payload, for testing), or null when
    /// this copy has none (the one kept for removing telnes).</summary>
    public static Payload? Find(string exe, string? zipForTest)
    {
        if (zipForTest != null)
        {
            var z = new FileStream(zipForTest, FileMode.Open, FileAccess.Read, FileShare.Read);
            return new Payload(z, 0, z.Length);
        }
        var f = new FileStream(exe, FileMode.Open, FileAccess.Read, FileShare.Read);
        try
        {
            if (f.Length < 16) { f.Dispose(); return null; }
            var tail = new byte[16];
            f.Seek(-16, SeekOrigin.End);
            ReadAll(f, tail);
            if (Encoding.ASCII.GetString(tail, 8, 8) != Mark) { f.Dispose(); return null; }
            var length = BitConverter.ToInt64(tail, 0);
            var start = f.Length - 16 - length;
            if (length <= 0 || start <= 0) { f.Dispose(); return null; }
            return new Payload(f, start, length);
        }
        catch { f.Dispose(); throw; }
    }

    /// <summary>How long the program part is, without telnes: what gets copied for removing it later.</summary>
    public static long ProgramLength(string exe)
    {
        using var f = new FileStream(exe, FileMode.Open, FileAccess.Read, FileShare.Read);
        if (f.Length < 16) return f.Length;
        var tail = new byte[16];
        f.Seek(-16, SeekOrigin.End);
        ReadAll(f, tail);
        if (Encoding.ASCII.GetString(tail, 8, 8) != Mark) return f.Length;
        return f.Length - 16 - BitConverter.ToInt64(tail, 0);
    }

    public ZipArchive Open() => new(new Window(file, Start, Length), ZipArchiveMode.Read, leaveOpen: true);

    public void Dispose() => file.Dispose();

    static void ReadAll(Stream s, byte[] buffer)
    {
        var at = 0;
        while (at < buffer.Length)
        {
            var n = s.Read(buffer, at, buffer.Length - at);
            if (n == 0) throw new EndOfStreamException();
            at += n;
        }
    }

    /// <summary>A part of a file, read as if it were a file of its own.</summary>
    sealed class Window(Stream inner, long start, long length) : Stream
    {
        long position;
        public override bool CanRead => true;
        public override bool CanSeek => true;
        public override bool CanWrite => false;
        public override long Length => length;
        public override long Position { get => position; set => position = value; }

        public override int Read(byte[] buffer, int offset, int count)
        {
            var left = length - position;
            if (left <= 0) return 0;
            if (count > left) count = (int)left;
            lock (inner)
            {
                inner.Seek(start + position, SeekOrigin.Begin);
                var n = inner.Read(buffer, offset, count);
                position += n;
                return n;
            }
        }

        public override long Seek(long offset, SeekOrigin origin)
        {
            position = origin switch
            {
                SeekOrigin.Begin => offset,
                SeekOrigin.Current => position + offset,
                _ => length + offset,
            };
            return position;
        }

        public override void Flush() { }
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }
}
