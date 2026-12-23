using System.Runtime.InteropServices;
using System.Text.Json;

namespace YTMusicDesktop;

/// <summary>
/// The visualizers' levels from telnes' own sound, for when Spotify plays (its protected sound can't be
/// measured in its page, as YouTube Music's is). Windows hands over only what telnes and the processes it
/// started play (process loopback, Windows 10 2004 and later); no other app is heard. Only levels leave
/// here, worked out the same way as on the YouTube Music page (player-bridge.js: 32 bands from 40 Hz to
/// 14 kHz, and six bars measured over the time between readings). The sound itself is held for a moment
/// in memory only: never saved, never sent anywhere.
/// </summary>
sealed class OwnSound : IDisposable
{
    const int Rate = 48000, Fft = 1024, Bands = 32;
    static readonly double[] MeterHz = [40, 69, 144, 360, 1080, 3900, 14000];

    readonly Action<string> send, log;
    readonly object gate = new();
    readonly float[] ring = new float[Fft];
    int ringAt;
    readonly double[] sums = new double[6];
    long counted;
    readonly Biquad[] above = new Biquad[6], below = new Biquad[6];
    readonly int[] edges = new int[Bands + 1];
    readonly double[] window = new double[Fft];
    Thread? thread;
    volatile bool running;
    int fps;
    System.Threading.Timer? timer;
    bool failed;
    readonly uint target = (uint)Environment.ProcessId;

    /// <summary>What the levels are multiplied by, so the bars move the same at any volume (as volume.js does).</summary>
    public double EvenOut { get => Volatile.Read(ref evenOut); set => Volatile.Write(ref evenOut, value); }
    double evenOut = 1;

    /// <summary>--own-sound-check out.txt [pid]: three seconds of the levels of that process's sound
    /// (telnes' own by default), a line of numbers every 100 ms. Levels only: no sound is written.</summary>
    public static int RunCheck(string[] args)
    {
        if (args.Length < 1) return 2;
        var lines = new List<string>();
        var own = new OwnSound(json => { lock (lines) lines.Add(json); }, line => { lock (lines) lines.Add(line); },
            args.Length > 1 && uint.TryParse(args[1], out var pid) ? pid : (uint)Environment.ProcessId);
        own.Set(10);
        Thread.Sleep(3000);
        own.Dispose();
        lock (lines) System.IO.File.WriteAllLines(args[0], lines);
        return 0;
    }

    public OwnSound(Action<string> send, Action<string> log, uint? target = null)
    {
        this.send = send; this.log = log;
        if (target is uint t) this.target = t;
        double hz = Rate / (double)Fft;
        int edge = 0;
        for (int i = 0; i <= Bands; i++)
        {
            edge = Math.Max(edge + 1, (int)Math.Round(40 * Math.Pow(350, i / (double)Bands) / hz));
            edges[i] = Math.Min(edge, Fft / 2);
        }
        // (Blackman, as the page's analyser uses.)
        for (int n = 0; n < Fft; n++)
            window[n] = 0.42 - 0.5 * Math.Cos(2 * Math.PI * n / Fft) + 0.08 * Math.Cos(4 * Math.PI * n / Fft);
        for (int i = 0; i < 6; i++) { above[i] = Biquad.High(MeterHz[i]); below[i] = Biquad.Low(MeterHz[i + 1]); }
    }

    /// <summary>On (at so many readings a second) or off (0). Hears only while on.</summary>
    public void Set(int wanted)
    {
        wanted = Math.Clamp(wanted, 0, 60);
        if (wanted == fps) return;
        fps = wanted;
        timer?.Dispose(); timer = null;
        if (fps == 0) { Stop(); return; }
        if (failed) return;
        Start();
        timer = new System.Threading.Timer(_ => Report(), null, 0, 1000 / fps);
    }

    void Start()
    {
        if (running) return;
        running = true;
        thread = new Thread(Capture) { IsBackground = true, Name = "own sound", Priority = ThreadPriority.BelowNormal };
        thread.Start();
    }

    void Stop()
    {
        running = false;
        thread?.Join(500);
        thread = null;
    }

    public void Dispose() { timer?.Dispose(); Stop(); }

    // The levels since the last reading: what the page sends as {type: "vis", b, s}.
    void Report()
    {
        var re = new double[Fft]; var im = new double[Fft];
        long n; var s = new int[6];
        lock (gate)
        {
            for (int k = 0; k < Fft; k++) re[k] = ring[(ringAt + k) % Fft] * window[k];
            n = counted;
            for (int i = 0; i < 6; i++) { s[i] = n > 0 ? (int)Math.Round(Math.Sqrt(sums[i] / n) * EvenOut * 100000) : 0; sums[i] = 0; }
            counted = 0;
        }
        if (n == 0) return; // (nothing played since: the bars sink by themselves)
        FftInPlace(re, im);
        var b = new int[Bands];
        for (int i = 0; i < Bands; i++)
        {
            int from = edges[i], to = Math.Max(from + 1, edges[i + 1]);
            double sum = 0;
            for (int k = from; k < to; k++) sum += Math.Sqrt(re[k] * re[k] + im[k] * im[k]) / Fft;
            b[i] = (int)Math.Round(sum / (to - from) * EvenOut * 100000);
        }
        send(JsonSerializer.Serialize(new { type = "vis", b, s }));
    }

    void Add(float mono)
    {
        ring[ringAt] = mono;
        ringAt = (ringAt + 1) % Fft;
        double x = mono;
        for (int i = 0; i < 6; i++) { double y = below[i].Run(above[i].Run(x)); sums[i] += y * y; }
        counted++;
    }

    // ---------- Windows' process loopback ----------

    // Windows' "this process and the ones it started" stopped taking in the web view's audio process
    // (2026-12-04: telnes' tree heard nothing while its AudioService child played), so that process is
    // heard by itself; telnes' tree only when none is found. It's looked for again every 2 s, as the web
    // view can start a new one.
    const int LookAgainMs = 2000;

    void Capture()
    {
        while (running && !failed)
        {
            var services = AudioServices(target);
            var pid = services.Count > 0 ? services[0] : target;
            CaptureFrom(pid, () =>
            {
                var now = AudioServices(target);
                return now.Count > 0 ? now[0] : target;
            });
        }
        running = false;
    }

    // Hears this process until it's no longer the one wanted (`wanted()`, asked every 2 s) or off.
    void CaptureFrom(uint pid, Func<uint> wanted)
    {
        IAudioClient? client = null;
        try
        {
            client = Activate(pid);
            var format = new WaveFormatEx { Tag = 3, Channels = 2, Rate = Rate, BytesPerSecond = Rate * 8, BlockAlign = 8, Bits = 32, Size = 0 };
            const uint Loopback = 0x00020000, EventCallback = 0x00040000, AutoConvert = 0x80000000, GoodQuality = 0x08000000;
            client.Initialize(0, Loopback | EventCallback | AutoConvert | GoodQuality, 2_000_000, 0, ref format, IntPtr.Zero);
            using var ready = new AutoResetEvent(false);
            client.SetEventHandle(ready.SafeWaitHandle.DangerousGetHandle());
            var iid = typeof(IAudioCaptureClient).GUID;
            client.GetService(ref iid, out var service);
            var capture = (IAudioCaptureClient)service;
            client.Start();
            log(pid == target ? "own sound: hearing telnes for the visualizer" : "own sound: hearing telnes' audio process for the visualizer");
            var buffer = new float[4096];
            var looked = Environment.TickCount64;
            while (running)
            {
                ready.WaitOne(100);
                if (Environment.TickCount64 - looked > LookAgainMs)
                {
                    looked = Environment.TickCount64;
                    if (wanted() != pid) break;
                }
                while (running && capture.GetNextPacketSize(out var size) == 0 && size > 0)
                {
                    capture.GetBuffer(out var data, out var frames, out var flags, out _, out _);
                    bool silent = (flags & 2) != 0;
                    if (buffer.Length < frames * 2) buffer = new float[frames * 2];
                    if (!silent) Marshal.Copy(data, buffer, 0, (int)frames * 2);
                    lock (gate)
                        for (int i = 0; i < frames; i++) Add(silent ? 0f : (buffer[2 * i] + buffer[2 * i + 1]) * 0.5f);
                    capture.ReleaseBuffer(frames);
                }
            }
            client.Stop();
            Marshal.ReleaseComObject(capture);
        }
        catch (Exception ex) when (ex is COMException or InvalidCastException or EntryPointNotFoundException or TimeoutException or DllNotFoundException)
        {
            // (An older Windows: the visualizer stays as it was with Spotify. An audio process that just
            // ended: looked for again in a moment.)
            if (pid == target) failed = true; else Thread.Sleep(1000);
            log("own sound: not available (" + ex.GetType().Name + " " + ex.HResult.ToString("X8") + ")");
        }
        finally
        {
            if (client != null) Marshal.ReleaseComObject(client);
        }
    }

    // ---------- finding the web view's audio process ----------

    /// <summary>The web view audio processes started (at any depth) by this process, oldest first.</summary>
    static List<uint> AudioServices(uint root)
    {
        var found = new List<uint>();
        var parentOf = new Dictionary<uint, uint>();
        var names = new Dictionary<uint, string>();
        var snap = CreateToolhelp32Snapshot(2 /* processes */, 0);
        if (snap == IntPtr.Zero || snap == new IntPtr(-1)) return found;
        try
        {
            var e = new ProcessEntry { Size = (uint)Marshal.SizeOf<ProcessEntry>() };
            for (bool ok = Process32FirstW(snap, ref e); ok; ok = Process32NextW(snap, ref e))
            {
                parentOf[e.Pid] = e.ParentPid;
                names[e.Pid] = e.Exe ?? "";
            }
        }
        finally { CloseHandle(snap); }
        bool Below(uint pid)
        {
            for (int depth = 0; depth < 6 && parentOf.TryGetValue(pid, out var up) && up != 0 && up != pid; depth++, pid = up)
                if (up == root) return true;
            return false;
        }
        foreach (var (pid, name) in names)
            if (name.Equals("msedgewebview2.exe", StringComparison.OrdinalIgnoreCase) && Below(pid) && IsAudio(pid))
                found.Add(pid);
        found.Sort();
        return found;
    }

    // (What each process is doesn't change: asked once per process.)
    static readonly Dictionary<uint, bool> audioKind = [];
    static bool IsAudio(uint pid)
    {
        lock (audioKind)
        {
            if (audioKind.TryGetValue(pid, out var known)) return known;
            if (CommandLineOf(pid) is not { } line) return false;
            if (audioKind.Count > 500) audioKind.Clear();
            return audioKind[pid] = line.Contains("AudioService", StringComparison.Ordinal);
        }
    }

    static string? CommandLineOf(uint pid)
    {
        var h = OpenProcess(0x1000 /* query limited information */, false, pid);
        if (h == IntPtr.Zero) return null;
        try
        {
            int size = 4096;
            for (int tries = 0; tries < 2; tries++)
            {
                var buffer = Marshal.AllocHGlobal(size);
                try
                {
                    int status = NtQueryInformationProcess(h, 60 /* command line */, buffer, size, out var need);
                    if (status == 0)
                    {
                        var length = (ushort)Marshal.ReadInt16(buffer);
                        var text = Marshal.ReadIntPtr(buffer, IntPtr.Size);
                        return text == IntPtr.Zero ? "" : Marshal.PtrToStringUni(text, length / 2);
                    }
                    if (need <= size || need > 1 << 20) return null;
                    size = need;
                }
                finally { Marshal.FreeHGlobal(buffer); }
            }
            return null;
        }
        finally { CloseHandle(h); }
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct ProcessEntry
    {
        public uint Size, Usage, Pid;
        public IntPtr HeapId;
        public uint ModuleId, Threads, ParentPid;
        public int PriorityBase;
        public uint Flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Exe;
    }

    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr snap, ref ProcessEntry e);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr snap, ref ProcessEntry e);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h, int cls, IntPtr info, int size, out int need);

    static IAudioClient Activate(uint pid)
    {
        var p = new ActivationParams { Type = 1, TargetProcessId = pid, Mode = 0 }; // (process loopback, with its process tree)
        int size = Marshal.SizeOf<ActivationParams>();
        var blob = Marshal.AllocHGlobal(size);
        try
        {
            Marshal.StructureToPtr(p, blob, false);
            var pv = new PropVariantBlob { Type = 65, Size = (uint)size, Data = blob }; // VT_BLOB
            var iid = typeof(IAudioClient).GUID;
            var done = new Done();
            ActivateAudioInterfaceAsync("VAD\\Process_Loopback", ref iid, ref pv, done, out _);
            if (!done.Finished.Wait(TimeSpan.FromSeconds(5))) throw new TimeoutException();
            done.Operation!.GetActivateResult(out int hr, out var iface);
            Marshal.ThrowExceptionForHR(hr);
            return (IAudioClient)iface;
        }
        finally { Marshal.FreeHGlobal(blob); }
    }

    [ComVisible(true)]
    sealed class Done : IActivateAudioInterfaceCompletionHandler, IAgileObject
    {
        public readonly ManualResetEventSlim Finished = new();
        public IActivateAudioInterfaceAsyncOperation? Operation;
        public void ActivateCompleted(IActivateAudioInterfaceAsyncOperation op) { Operation = op; Finished.Set(); }
    }

    [DllImport("Mmdevapi.dll", ExactSpelling = true, PreserveSig = false)]
    static extern void ActivateAudioInterfaceAsync([MarshalAs(UnmanagedType.LPWStr)] string path, ref Guid iid, ref PropVariantBlob p,
        IActivateAudioInterfaceCompletionHandler handler, out IActivateAudioInterfaceAsyncOperation op);

    [StructLayout(LayoutKind.Sequential)]
    struct ActivationParams { public int Type; public uint TargetProcessId; public int Mode; }

    [StructLayout(LayoutKind.Sequential)]
    struct PropVariantBlob { public ushort Type; ushort r1, r2, r3; public uint Size; public IntPtr Data; }

    [StructLayout(LayoutKind.Sequential, Pack = 2)]
    struct WaveFormatEx { public ushort Tag, Channels; public uint Rate, BytesPerSecond; public ushort BlockAlign, Bits, Size; }

    [ComImport, Guid("72A22D78-CDE4-431D-B8CC-843A71199B6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IActivateAudioInterfaceAsyncOperation
    {
        void GetActivateResult(out int hr, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
    }

    [ComImport, Guid("41D949AB-9862-444A-80F6-C261334DA5EB"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IActivateAudioInterfaceCompletionHandler
    {
        void ActivateCompleted(IActivateAudioInterfaceAsyncOperation op);
    }

    [ComImport, Guid("94ea2b94-e9cc-49e0-c0ff-ee64ca8f5b90"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAgileObject { }

    [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioClient
    {
        void Initialize(int shareMode, uint flags, long bufferDuration, long periodicity, ref WaveFormatEx format, IntPtr session);
        void GetBufferSize(out uint frames);
        void GetStreamLatency(out long latency);
        void GetCurrentPadding(out uint padding);
        [PreserveSig] int IsFormatSupported(int shareMode, IntPtr format, out IntPtr closest);
        void GetMixFormat(out IntPtr format);
        void GetDevicePeriod(out long period, out long minimum);
        void Start();
        void Stop();
        void Reset();
        void SetEventHandle(IntPtr handle);
        void GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
    }

    [ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioCaptureClient
    {
        void GetBuffer(out IntPtr data, out uint frames, out uint flags, out ulong devicePosition, out ulong qpcPosition);
        void ReleaseBuffer(uint frames);
        [PreserveSig] int GetNextPacketSize(out uint frames);
    }

    // ---------- the sums ----------

    static void FftInPlace(double[] re, double[] im)
    {
        int n = re.Length;
        for (int i = 1, j = 0; i < n; i++)
        {
            int bit = n >> 1;
            for (; (j & bit) != 0; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) { (re[i], re[j]) = (re[j], re[i]); (im[i], im[j]) = (im[j], im[i]); }
        }
        for (int len = 2; len <= n; len <<= 1)
        {
            double a = -2 * Math.PI / len, wr = Math.Cos(a), wi = Math.Sin(a);
            for (int i = 0; i < n; i += len)
            {
                double cr = 1, ci = 0;
                for (int k = 0; k < len / 2; k++)
                {
                    int p = i + k, q = p + len / 2;
                    double tr = re[q] * cr - im[q] * ci, ti = re[q] * ci + im[q] * cr;
                    re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
                    (cr, ci) = (cr * wr - ci * wi, cr * wi + ci * wr);
                }
            }
        }
    }

    // A second-order filter (RBJ's), Butterworth-like (Q 0.707), as the page's -3 dB filters.
    sealed class Biquad
    {
        double b0, b1, b2, a1, a2, x1, x2, y1, y2;
        static Biquad Make(double hz, bool high)
        {
            double w = 2 * Math.PI * Math.Min(hz, Rate * 0.45) / Rate, c = Math.Cos(w), al = Math.Sin(w) / (2 * 0.7071), a0 = 1 + al;
            var f = new Biquad();
            if (high) { f.b0 = (1 + c) / 2 / a0; f.b1 = -(1 + c) / a0; f.b2 = f.b0; }
            else { f.b0 = (1 - c) / 2 / a0; f.b1 = (1 - c) / a0; f.b2 = f.b0; }
            f.a1 = -2 * c / a0; f.a2 = (1 - al) / a0;
            return f;
        }
        public static Biquad High(double hz) => Make(hz, true);
        public static Biquad Low(double hz) => Make(hz, false);
        public double Run(double x)
        {
            double y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
            x2 = x1; x1 = x; y2 = y1; y1 = y;
            return y;
        }
    }
}
