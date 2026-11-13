// Lyrics wallpaper helper (compiled version of lyrics-helper.ps1, same behaviour, much lighter).
//
// A small background helper for the Lyrics wallpaper. It reads what Windows itself knows about the
// music that's playing (the exact playback position, and which app or browser is playing it) and
// hands that to the wallpaper over http://127.0.0.1 - only on this PC, and only to a caller that
// knows the key in token.js (which only the wallpaper reads).
// It sends nothing anywhere else, except: a lyrics report to LRCLIB when you confirm one on the
// wallpaper, and a song's name, artist, album and length to the Better Lyrics API when the wallpaper
// looks for its lyrics there (that API answers apps, not web pages). It can also open the page of
// the lyrics shown, on Unison or Better Lyrics, in your browser when you click their credit.
// It stores nothing except token.js next to this file.
//
// Built with the C# compiler that comes with Windows (.NET Framework 4.x), see build-helper.ps1.
// Written for that compiler's C# 5, so no newer syntax.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

static class LyricsHelper
{
    static readonly System.Globalization.CultureInfo Inv = System.Globalization.CultureInfo.InvariantCulture;

    // ---------- Windows media session (WinRT, reached by reflection like PowerShell does) ----------
    static MethodInfo asTask;
    static Type mgrType, propsType;
    static object mgr;

    static object Await(object op, Type resultType)
    {
        var task = (Task)asTask.MakeGenericMethod(resultType).Invoke(null, new object[] { op });
        if (!task.Wait(2000)) return null;
        return task.GetType().GetProperty("Result").GetValue(task, null);
    }
    // WinRT objects only answer through their own (projected) type, not through o.GetType().
    static object Call(Type t, object o, string name) { return t.GetMethod(name, Type.EmptyTypes).Invoke(o, null); }
    static object Get(Type t, object o, string name) { return t.GetProperty(name).GetValue(o, null); }
    static Type WinRT(string name) { return Type.GetType("Windows.Media.Control." + name + ", Windows.Media.Control, ContentType=WindowsRuntime"); }
    static Type sessionType, timelineType, playbackType;

    static bool InitMedia()
    {
        var ext = Type.GetType("System.WindowsRuntimeSystemExtensions, System.Runtime.WindowsRuntime, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089");
        asTask = ext.GetMethods().First(m => m.Name == "AsTask" && m.GetParameters().Length == 1 &&
            m.GetParameters()[0].ParameterType.Name == "IAsyncOperation`1");
        mgrType = WinRT("GlobalSystemMediaTransportControlsSessionManager");
        propsType = WinRT("GlobalSystemMediaTransportControlsSessionMediaProperties");
        sessionType = WinRT("GlobalSystemMediaTransportControlsSession");
        timelineType = WinRT("GlobalSystemMediaTransportControlsSessionTimelineProperties");
        playbackType = WinRT("GlobalSystemMediaTransportControlsSessionPlaybackInfo");
        for (int i = 0; i < 30 && mgr == null; i++)
        {
            try
            {
                var op = mgrType.InvokeMember("RequestAsync", BindingFlags.InvokeMethod | BindingFlags.Public | BindingFlags.Static, null, null, null);
                mgr = Await(op, mgrType);
            }
            catch { }
            if (mgr == null) Thread.Sleep(2000);
        }
        return mgr != null;
    }

    // ---------- friendly app names ("F0DC299D809B9700" -> "Zen"), like Get-StartApps ----------
    static Dictionary<string, string> appNames = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
    static void RefreshAppNames()
    {
        // The Start menu's app list (shell:AppsFolder) needs a single-threaded COM apartment.
        var t = new Thread(() =>
        {
            try
            {
                var shellType = Type.GetTypeFromProgID("Shell.Application");
                var shell = Activator.CreateInstance(shellType);
                var folder = shellType.InvokeMember("NameSpace", BindingFlags.InvokeMethod, null, shell, new object[] { "shell:AppsFolder" });
                var items = folder.GetType().InvokeMember("Items", BindingFlags.InvokeMethod, null, folder, null);
                int count = (int)items.GetType().InvokeMember("Count", BindingFlags.GetProperty, null, items, null);
                for (int i = 0; i < count; i++)
                {
                    var item = items.GetType().InvokeMember("Item", BindingFlags.InvokeMethod, null, items, new object[] { i });
                    var name = (string)item.GetType().InvokeMember("Name", BindingFlags.GetProperty, null, item, null);
                    var path = (string)item.GetType().InvokeMember("Path", BindingFlags.GetProperty, null, item, null);
                    if (!string.IsNullOrEmpty(path) && !string.IsNullOrEmpty(name)) appNames[path] = name;
                }
            }
            catch { }
        });
        t.SetApartmentState(ApartmentState.STA);
        t.Start();
        t.Join(15000);
    }
    static string AppName(string id)
    {
        if (string.IsNullOrEmpty(id)) return "";
        string n;
        if (appNames.TryGetValue(id, out n)) return n;
        var b = id.Split(';')[0];
        if (appNames.TryGetValue(b, out n)) return n;
        if (id.IndexOf("AppleMusic", StringComparison.OrdinalIgnoreCase) >= 0) return "Apple Music";
        if (id.IndexOf("Spotify", StringComparison.OrdinalIgnoreCase) >= 0) return "Spotify";
        if (id.StartsWith("chrome", StringComparison.OrdinalIgnoreCase)) return "Google Chrome";
        if (id.IndexOf("msedge", StringComparison.OrdinalIgnoreCase) >= 0) return "Microsoft Edge";
        var last = id.Split('!', '\\').Last();
        return Regex.Replace(last, @"\.exe$", "", RegexOptions.IgnoreCase);
    }

    // ---------- which site is playing in a browser (from the browser's window titles) ----------
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);

    static List<string> Titles(HashSet<uint> pids)
    {
        var r = new List<string>();
        EnumWindows((h, l) =>
        {
            if (!IsWindowVisible(h)) return true;
            uint pid; GetWindowThreadProcessId(h, out pid);
            if (!pids.Contains(pid)) return true;
            var sb = new StringBuilder(512); GetWindowText(h, sb, 512);
            if (sb.Length > 0) r.Add(sb.ToString());
            return true;
        }, IntPtr.Zero);
        return r;
    }
    static readonly Dictionary<string, string> browserExe = new Dictionary<string, string> {
        { "Zen", "zen" }, { "Google Chrome", "chrome" }, { "Chrome", "chrome" }, { "Microsoft Edge", "msedge" }, { "Firefox", "firefox" },
        { "Mozilla Firefox", "firefox" }, { "Opera", "opera" }, { "Opera GX", "opera" }, { "Brave", "brave" }, { "Vivaldi", "vivaldi" },
        { "LibreWolf", "librewolf" }, { "Floorp", "floorp" } };
    static readonly string[][] sites = {
        new[] { "youtube music", "YouTube Music" }, new[] { "youtube", "YouTube" }, new[] { "netflix", "Netflix" }, new[] { "prime video", "Prime Video" },
        new[] { "disney+", "Disney+" }, new[] { "twitch", "Twitch" }, new[] { "nebula", "Nebula" }, new[] { "crunchyroll", "Crunchyroll" },
        new[] { "soundcloud", "SoundCloud" }, new[] { "spotify", "Spotify" }, new[] { "apple music", "Apple Music" }, new[] { "deezer", "Deezer" },
        new[] { "tidal", "TIDAL" }, new[] { "joyn", "Joyn" }, new[] { "rtl+", "RTL+" }, new[] { "zdf", "ZDF" }, new[] { "ard mediathek", "ARD Mediathek" },
        new[] { "paramount+", "Paramount+" }, new[] { "max", "Max" } };
    static string FindSite(string app, string title)
    {
        string exe;
        if (string.IsNullOrEmpty(title) || !browserExe.TryGetValue(app ?? "", out exe)) return "";
        var pids = new HashSet<uint>();
        foreach (var p in Process.GetProcessesByName(exe)) { pids.Add((uint)p.Id); p.Dispose(); }
        if (pids.Count == 0) return "";
        var t = title.ToLowerInvariant();
        foreach (var w in Titles(pids))
        {
            var wl = w.ToLowerInvariant();
            if (!wl.Contains(t)) continue;
            foreach (var s in sites)
                if (Regex.IsMatch(wl, @"[\-\u2013\u2014|:]\s*" + Regex.Escape(s[0]) + @"(\s|$)")) return s[1];
        }
        return "";
    }

    // ---------- reporting wrong lyrics to LRCLIB (with the proof-of-work LRCLIB asks for) ----------
    // SHA-256 of one short message (up to 55 bytes, so a single block): written out here because the
    // framework's hashing costs far more per call than the hash itself for inputs this small.
    static readonly uint[] K256 = {
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2 };
    static uint Rot(uint x, int n) { return (x >> n) | (x << (32 - n)); }
    // msg[0..len) -> out h[8]; w is a 64-word scratch buffer.
    static void Sha256Short(byte[] msg, int len, uint[] w, uint[] h)
    {
        for (int i = 0; i < 16; i++) w[i] = 0;
        for (int i = 0; i < len; i++) w[i >> 2] |= (uint)msg[i] << (24 - 8 * (i & 3));
        w[len >> 2] |= 0x80u << (24 - 8 * (len & 3));
        w[15] = (uint)(len * 8);
        for (int i = 16; i < 64; i++)
        {
            uint s0 = Rot(w[i - 15], 7) ^ Rot(w[i - 15], 18) ^ (w[i - 15] >> 3);
            uint s1 = Rot(w[i - 2], 17) ^ Rot(w[i - 2], 19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16] + s0 + w[i - 7] + s1;
        }
        uint a = 0x6a09e667, b = 0xbb67ae85, c = 0x3c6ef372, d = 0xa54ff53a, e = 0x510e527f, f = 0x9b05688c, g = 0x1f83d9ab, hh = 0x5be0cd19;
        for (int i = 0; i < 64; i++)
        {
            uint t1 = hh + (Rot(e, 6) ^ Rot(e, 11) ^ Rot(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + w[i];
            uint t2 = (Rot(a, 2) ^ Rot(a, 13) ^ Rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
            hh = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
        }
        h[0] = 0x6a09e667 + a; h[1] = 0xbb67ae85 + b; h[2] = 0x3c6ef372 + c; h[3] = 0xa54ff53a + d;
        h[4] = 0x510e527f + e; h[5] = 0x9b05688c + f; h[6] = 0x1f83d9ab + g; h[7] = 0x5be0cd19 + hh;
    }
    static bool AtMost(byte[] hash, byte[] target)
    {
        for (int j = 0; j < hash.Length; j++) { if (hash[j] > target[j]) return false; if (hash[j] < target[j]) return true; }
        return true;
    }
    static string Solve(string prefix, string targetHex)
    {
        var target = new byte[targetHex.Length / 2];
        for (int i = 0; i < target.Length; i++) target[i] = Convert.ToByte(targetHex.Substring(i * 2, 2), 16);
        var tw = new uint[8];
        for (int i = 0; i < 8; i++) tw[i] = (uint)(target[4 * i] << 24 | target[4 * i + 1] << 16 | target[4 * i + 2] << 8 | target[4 * i + 3]);
        var pre = Encoding.ASCII.GetBytes(prefix);
        bool fast = pre.Length + 19 <= 55 && target.Length == 32;
        long found = -1;
        int threads = Math.Max(1, Environment.ProcessorCount / 2);
        Parallel.For(0, threads, (wk, state) =>
        {
            using (var sha = new SHA256Cng())
            {
                // prefix + decimal nonce, written into one reused buffer (no strings per try)
                var buf = new byte[pre.Length + 20];
                Buffer.BlockCopy(pre, 0, buf, 0, pre.Length);
                var digits = new byte[20];
                var w = new uint[64]; var h = new uint[8];
                for (long n = wk; Interlocked.Read(ref found) < 0; n += threads)
                {
                    int k = 0; long v = n;
                    do { digits[k++] = (byte)('0' + v % 10); v /= 10; } while (v > 0);
                    for (int j = 0; j < k; j++) buf[pre.Length + j] = digits[k - 1 - j];
                    bool ok;
                    if (fast)
                    {
                        Sha256Short(buf, pre.Length + k, w, h);
                        ok = true;
                        for (int j = 0; j < 8; j++) { if (h[j] > tw[j]) { ok = false; break; } if (h[j] < tw[j]) break; }
                        // Double-check a hit with Windows' own SHA-256 before using it.
                        if (ok) ok = AtMost(sha.ComputeHash(buf, 0, pre.Length + k), target);
                    }
                    else ok = AtMost(sha.ComputeHash(buf, 0, pre.Length + k), target);
                    if (ok) { Interlocked.CompareExchange(ref found, n, -1); state.Stop(); break; }
                }
            }
        });
        return found.ToString(Inv);
    }
    static string Http(string method, string url, string body, Dictionary<string, string> headers, out int code)
    {
        var req = (HttpWebRequest)WebRequest.Create(url);
        req.Method = method; req.Timeout = 20000; req.UserAgent = "telnes-lyrics-wallpaper/1.0";
        foreach (var h in headers) req.Headers[h.Key] = h.Value;
        if (body != null)
        {
            var b = Encoding.UTF8.GetBytes(body);
            req.ContentType = "application/json"; req.ContentLength = b.Length;
            using (var s = req.GetRequestStream()) s.Write(b, 0, b.Length);
        }
        else if (method == "POST") req.ContentLength = 0;
        try
        {
            using (var r = (HttpWebResponse)req.GetResponse())
            using (var rd = new StreamReader(r.GetResponseStream())) { code = (int)r.StatusCode; return rd.ReadToEnd(); }
        }
        catch (WebException e)
        {
            var r = e.Response as HttpWebResponse;
            code = r != null ? (int)r.StatusCode : 0;
            return "";
        }
    }
    static int SendFlag(long trackId, string content)
    {
        var json = new JavaScriptSerializer();
        var h = new Dictionary<string, string> { { "Lrclib-Client", "telnes-lyrics-wallpaper/1.0" } };
        int code;
        var ch = json.Deserialize<Dictionary<string, object>>(Http("POST", "https://lrclib.net/api/request-challenge", null, h, out code));
        var prefix = (string)ch["prefix"];
        var nonce = Solve(prefix, (string)ch["target"]);
        h["X-Publish-Token"] = prefix + ":" + nonce;
        var body = json.Serialize(new Dictionary<string, object> { { "trackId", trackId }, { "content", content } });
        Http("POST", "https://lrclib.net/api/flag", body, h, out code);
        return code;
    }

    // ---------- lyrics from the Better Lyrics API ----------
    // It takes requests from apps, and from web pages only at YouTube Music's address, so the helper
    // asks, as itself, for the wallpaper. Only these four reach the address, and rebuilt here: the
    // song's name (s), artist (a), album (al) and length in seconds (d).
    static string BetterLyricsUrl(string query)
    {
        var found = new Dictionary<string, string>();
        foreach (var part in (query ?? "").Split('&'))
        {
            int eq = part.IndexOf('=');
            if (eq < 1) return null;
            var key = part.Substring(0, eq);
            if ((key != "s" && key != "a" && key != "al" && key != "d") || found.ContainsKey(key)) return null;
            string text;
            try { text = Uri.UnescapeDataString(part.Substring(eq + 1).Replace('+', ' ')); } catch { return null; }
            if (text.Length == 0 || text.Length > 300) return null;
            found[key] = text;
        }
        string d;
        if (!found.ContainsKey("s") || !found.ContainsKey("a") || !found.TryGetValue("d", out d) || d.Length > 5 || !d.All(c => c >= '0' && c <= '9')) return null;
        return "https://api.betterlyrics.org/getLyrics?" + string.Join("&", found.Select(p => p.Key + "=" + Uri.EscapeDataString(p.Value)));
    }
    // The answer as it came (JSON text), with its status; "" when there is none. Nothing is kept or logged.
    static string AskBetterLyrics(string query, out int code, out string retryAfter)
    {
        code = 0; retryAfter = "";
        var url = BetterLyricsUrl(query);
        if (url == null) return "";
        try
        {
            var req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = "GET"; req.Timeout = 7000; req.ReadWriteTimeout = 7000; req.UserAgent = "telnes-lyrics-wallpaper/1.1";
            using (var r = (HttpWebResponse)req.GetResponse())
            using (var rd = new StreamReader(r.GetResponseStream(), Encoding.UTF8))
            {
                code = (int)r.StatusCode;
                var text = rd.ReadToEnd();
                return text.Length <= 2000000 ? text : "";
            }
        }
        catch (WebException e)
        {
            var r = e.Response as HttpWebResponse;
            if (r != null) { code = (int)r.StatusCode; retryAfter = r.Headers["Retry-After"] ?? ""; }
            return "";
        }
        catch { code = 0; return ""; }
    }

    // ---------- the lyrics' own page, opened in the browser ----------
    // Only these pages, whatever is asked: a song or a submitter on Unison, Better Lyrics' front page,
    // one upload's page on LRCLIB (by its number), and Genius's own search page (the song's name as
    // the search words, percent-encoded).
    const int OpenMost = 1100;
    static readonly Regex OpenOk = new Regex(@"^https://(unison\.betterlyrics\.org/(song/[A-Za-z0-9_-]{6,20}(\?variantId=[0-9]{1,12})?|curator/[A-Za-z0-9_.~%-]{1,120})|betterlyrics\.org/?|lrclib\.net/tracks/[1-9][0-9]{0,11}|genius\.com/search\?q=[A-Za-z0-9_.~%-]{1,1000})\z");
    static bool OpenPage(string to)
    {
        if (to == null || to.Length > OpenMost || !OpenOk.IsMatch(to)) return false;
        try { Process.Start(to); return true; } catch { return false; }
    }

    // ---------- tiny local web server ----------
    static string token;
    static void Send(NetworkStream s, int code, string body, string origin)
    {
        var status = code == 200 ? "OK" : code == 204 ? "No Content" : code == 403 ? "Forbidden" : "Not Found";
        var bytes = Encoding.UTF8.GetBytes(body);
        var head = "HTTP/1.1 " + code + " " + status + "\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: " + bytes.Length +
            "\r\nCache-Control: no-store\r\nConnection: close\r\n";
        if (origin == "null" || origin.StartsWith("file:"))
            head += "Access-Control-Allow-Origin: " + origin + "\r\nAccess-Control-Allow-Headers: X-LW-Token, Content-Type\r\nAccess-Control-Allow-Methods: GET, POST\r\nAccess-Control-Max-Age: 600\r\n";
        var hb = Encoding.ASCII.GetBytes(head + "\r\n");
        s.Write(hb, 0, hb.Length);
        if (bytes.Length > 0) s.Write(bytes, 0, bytes.Length);
        s.Flush();
    }
    static string J(string v)
    {
        if (v == null) return "\"\"";
        var sb = new StringBuilder("\"");
        foreach (var c in v)
        {
            if (c == '\\') sb.Append("\\\\");
            else if (c == '"') sb.Append("\\\"");
            else if (c < 0x20) sb.Append(' ');
            else sb.Append(c);
        }
        return sb.Append('"').ToString();
    }
    static string ReadLine(Stream s)
    {
        var sb = new StringBuilder();
        while (true)
        {
            int b = s.ReadByte();
            if (b < 0) return sb.Length > 0 ? sb.ToString() : null;
            if (b == '\n') return sb.ToString().TrimEnd('\r');
            sb.Append((char)b);
            if (sb.Length > 8192) return sb.ToString();
        }
    }

    // What we last read about the song (titles change rarely; read them at most about once a second).
    static string title = "", artist = "", album = "", app = "", aumid = "", site = "";
    static DateTime infoAt = DateTime.MinValue, siteAt = DateTime.MinValue;
    static void RefreshInfo(object session)
    {
        try
        {
            var p = Await(Call(sessionType, session, "TryGetMediaPropertiesAsync"), propsType);
            if (p != null) { title = (string)Get(propsType, p, "Title") ?? ""; artist = (string)Get(propsType, p, "Artist") ?? ""; album = (string)Get(propsType, p, "AlbumTitle") ?? ""; }
        }
        catch { }
        aumid = (string)Get(sessionType, session, "SourceAppUserModelId") ?? "";
        app = AppName(aumid);
        infoAt = DateTime.UtcNow;
    }

    // ---------- your own lyrics files (public edition: "My own .lrc files") ----------
    // Reads only *.lrc files inside the folder the wallpaper names (default: Music\Lyrics), and
    // matches them by the [ar:] / [ti:] tags inside or by the file name "Artist - Title.lrc".
    static string lyricsDir = null; static DateTime lyricsIndexedAt = DateTime.MinValue;
    static Dictionary<string, string> lyricsIndex = new Dictionary<string, string>();
    static Dictionary<string, List<string>> lyricsByTitle = new Dictionary<string, List<string>>();
    static string Norm(string s)
    {
        if (string.IsNullOrEmpty(s)) return "";
        var d = s.ToLowerInvariant().Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder();
        foreach (var c in d)
        {
            var cat = System.Globalization.CharUnicodeInfo.GetUnicodeCategory(c);
            if (cat == System.Globalization.UnicodeCategory.NonSpacingMark) continue;
            sb.Append(char.IsLetterOrDigit(c) ? c : ' ');
        }
        return Regex.Replace(sb.ToString().Replace('\u0111', 'd'), @"\s+", " ").Trim();
    }
    static string Core(string s) { return Norm(Regex.Replace(s ?? "", @"\s*[\(\[][^\)\]]*[\)\]]", " ")); }
    static void IndexLyrics(string dir)
    {
        if (dir == lyricsDir && (DateTime.UtcNow - lyricsIndexedAt).TotalSeconds < 30) return;
        lyricsDir = dir; lyricsIndexedAt = DateTime.UtcNow;
        lyricsIndex = new Dictionary<string, string>(); lyricsByTitle = new Dictionary<string, List<string>>();
        int n = 0;
        foreach (var f in Directory.EnumerateFiles(dir, "*.lrc", SearchOption.AllDirectories))
        {
            if (++n > 20000) break;
            string ar = null, ti = null;
            try
            {
                using (var r = new StreamReader(f, true))
                    for (int i = 0; i < 40; i++)
                    {
                        var line = r.ReadLine(); if (line == null) break;
                        var m = Regex.Match(line, @"^\[(ar|ti):\s*(.*?)\s*\]$", RegexOptions.IgnoreCase);
                        if (m.Success) { if (m.Groups[1].Value.ToLowerInvariant() == "ar") ar = m.Groups[2].Value; else ti = m.Groups[2].Value; }
                    }
            }
            catch { continue; }
            var name = Path.GetFileNameWithoutExtension(f);
            var dm = Regex.Match(name, @"^(.+?)\s+-\s+(.+)$");
            var pairs = new List<string[]>();
            if (ti != null) pairs.Add(new[] { ar ?? "", ti });
            if (dm.Success) pairs.Add(new[] { dm.Groups[1].Value, dm.Groups[2].Value });
            pairs.Add(new[] { "", name });
            foreach (var p in pairs)
            {
                foreach (var t in new[] { Norm(p[1]), Core(p[1]) })
                {
                    if (t.Length == 0) continue;
                    if (p[0].Length > 0) { var k = Norm(p[0]) + "|" + t; if (!lyricsIndex.ContainsKey(k)) lyricsIndex[k] = f; }
                    List<string> l; if (!lyricsByTitle.TryGetValue(t, out l)) lyricsByTitle[t] = l = new List<string>();
                    if (!l.Contains(f)) l.Add(f);
                }
            }
        }
    }
    static string Lyrics(string query)
    {
        var q = new Dictionary<string, string>();
        foreach (var part in query.TrimStart('?').Split('&'))
        {
            var i = part.IndexOf('='); if (i <= 0) continue;
            q[Uri.UnescapeDataString(part.Substring(0, i).Replace('+', ' '))] = Uri.UnescapeDataString(part.Substring(i + 1).Replace('+', ' '));
        }
        string dir, artist, title;
        q.TryGetValue("dir", out dir); q.TryGetValue("artist", out artist); q.TryGetValue("title", out title);
        if (string.IsNullOrWhiteSpace(dir)) dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyMusic), "Lyrics");
        if (!Directory.Exists(dir)) return "{\"ok\":true,\"found\":false,\"error\":\"folder\"}";
        IndexLyrics(Path.GetFullPath(dir));
        // Apple Music reports "Artist \u2014 Album" as the artist: use the part before the dash.
        var a0 = Regex.Replace(artist ?? "", @"\s+\u2014\s+.*$", "");
        var artists = new List<string> { Norm(a0) };
        foreach (var x in Regex.Split(a0, @"\s*(?:,|&|\bfeat\.?|\bft\.?|\bx\b)\s*", RegexOptions.IgnoreCase)) { var nx = Norm(x); if (nx.Length > 0 && !artists.Contains(nx)) artists.Add(nx); }
        string file = null;
        foreach (var t in new[] { Norm(title), Core(title) })
        {
            foreach (var ar in artists) if (file == null && lyricsIndex.TryGetValue(ar + "|" + t, out file)) break;
            List<string> l;
            if (file == null && lyricsByTitle.TryGetValue(t, out l) && l.Count == 1) file = l[0];
            if (file != null) break;
        }
        if (file == null) return "{\"ok\":true,\"found\":false}";
        string text;
        try { text = File.ReadAllText(file); } catch { return "{\"ok\":true,\"found\":false}"; }
        if (text.Length > 200000) text = text.Substring(0, 200000);
        var sb = new StringBuilder("{\"ok\":true,\"found\":true,\"file\":");
        sb.Append(JFull(Path.GetFileName(file))).Append(",\"lrc\":").Append(JFull(text)).Append('}');
        return sb.ToString();
    }
    // JSON string that keeps line breaks (lyrics need them).
    static string JFull(string v)
    {
        var sb = new StringBuilder("\"");
        foreach (var c in v ?? "")
        {
            if (c == '\\') sb.Append("\\\\"); else if (c == '"') sb.Append("\\\"");
            else if (c == '\n') sb.Append("\\n"); else if (c == '\r') { } else if (c == '\t') sb.Append(' ');
            else if (c < 0x20) sb.Append(' '); else sb.Append(c);
        }
        return sb.Append('"').ToString();
    }

    static string State()
    {
        object session = null;
        try { session = Call(mgrType, mgr, "GetCurrentSession"); } catch { }
        if (session == null) return "{\"ok\":true,\"session\":false}";
        var now = DateTime.UtcNow;
        if ((string)Get(sessionType, session, "SourceAppUserModelId") != aumid || (now - infoAt).TotalMilliseconds > 900) RefreshInfo(session);
        if ((now - siteAt).TotalMilliseconds > 2000) { site = FindSite(app, title); siteAt = now; }
        var tl = Call(sessionType, session, "GetTimelineProperties");
        var pb = Call(sessionType, session, "GetPlaybackInfo");
        var pos = (TimeSpan)Get(timelineType, tl, "Position");
        var end = (TimeSpan)Get(timelineType, tl, "EndTime");
        var upd = (DateTimeOffset)Get(timelineType, tl, "LastUpdatedTime");
        var age = (DateTimeOffset.UtcNow - upd).TotalSeconds;
        var status = Convert.ToString(Get(playbackType, pb, "PlaybackStatus"), Inv);
        return "{\"ok\":true,\"session\":true" +
            ",\"app\":" + J(app) + ",\"aumid\":" + J(aumid) + ",\"site\":" + J(site) +
            ",\"title\":" + J(title) + ",\"artist\":" + J(artist) + ",\"album\":" + J(album) +
            ",\"status\":" + J(status) +
            ",\"pos\":" + pos.TotalSeconds.ToString("0.###", Inv) +
            ",\"end\":" + end.TotalSeconds.ToString("0.###", Inv) +
            ",\"age\":" + age.ToString("0.####", Inv) + "}";
    }

    static int Main(string[] args)
    {
        if (args.Length == 3 && args[0] == "--pow")
        {
            // Time the proof-of-work alone (nothing is sent): lyrics-helper.exe --pow <prefix> <target>
            var sw = Stopwatch.StartNew();
            var n = Solve(args[1], args[2]);
            Console.WriteLine(n + " in " + sw.ElapsedMilliseconds + " ms");
            return 0;
        }
        if (args.Length == 2 && args[0] == "--ask")
        {
            // Try the Better Lyrics request alone: lyrics-helper.exe --ask "s=Song&a=Artist&d=200"
            // (says how the API answered and how long the answer is, never the lyrics).
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            int code; string wait;
            var body = AskBetterLyrics(args[1], out code, out wait);
            Console.WriteLine(BetterLyricsUrl(args[1]) == null ? "not a request this helper sends" : "status " + code + ", " + body.Length + " characters" + (wait != "" ? ", retry after " + wait : ""));
            return 0;
        }
        if (args.Length == 2 && args[0] == "--open-check")
        {
            // Would this page be opened? (Nothing is opened.)
            Console.WriteLine(args[1].Length <= OpenMost && OpenOk.IsMatch(args[1]) ? "allowed" : "refused");
            return 0;
        }
        int port = 47613;
        if (args.Length > 0) int.TryParse(args[0], out port);
        bool test = args.Contains("--test"); // try it next to a running helper: other port, token.js untouched
        bool created;
        var mutex = new Mutex(false, @"Local\LyricsWallpaperHelper", out created);
        if (!test && !mutex.WaitOne(0)) return 0; // only one copy at a time (shared with the PowerShell version)
        ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
        if (!InitMedia()) return 1;
        RefreshAppNames();

        // Shared key, so only the wallpaper can ask.
        var dir = AppDomain.CurrentDomain.BaseDirectory;
        var tokenFile = Path.Combine(dir, "token.js");
        if (File.Exists(tokenFile))
        {
            var m = Regex.Match(File.ReadAllText(tokenFile), "token:\"([0-9a-f]{32})\",port:(\\d+)");
            if (m.Success) token = m.Groups[1].Value;
        }
        if (token == null)
        {
            var b = new byte[16];
            using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(b);
            token = string.Concat(b.Select(x => x.ToString("x2")));
        }

        TcpListener listener = null;
        for (int p = port; p <= port + 9; p++)
        {
            try { listener = new TcpListener(IPAddress.Loopback, p); listener.Start(); port = p; break; }
            catch { listener = null; }
        }
        if (listener == null) return 1;
        // Only rewrite token.js when something changed (Wallpaper Engine may reload the wallpaper on file changes).
        var tokenJs = "window.__lwHelper={token:\"" + token + "\",port:" + port + "};";
        if (test) Console.WriteLine("listening on " + port);
        else if (!File.Exists(tokenFile) || File.ReadAllText(tokenFile).Trim() != tokenJs) File.WriteAllText(tokenFile, tokenJs + "\r\n", Encoding.ASCII);

        var json = new JavaScriptSerializer();
        while (true)
        {
            TcpClient client = listener.AcceptTcpClient(); // waits without using the CPU
            try
            {
                client.ReceiveTimeout = 1000;
                var s = client.GetStream();
                var req = ReadLine(s) ?? "";
                var hdr = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                while (true)
                {
                    var line = ReadLine(s);
                    if (string.IsNullOrEmpty(line)) break;
                    int i = line.IndexOf(':');
                    if (i > 0) hdr[line.Substring(0, i).Trim()] = line.Substring(i + 1).Trim();
                }
                string origin; hdr.TryGetValue("origin", out origin); origin = origin ?? "";
                var parts = req.Split(' ');
                var method = parts[0];
                var path = parts.Length > 1 ? parts[1] : "/";
                string tk; hdr.TryGetValue("x-lw-token", out tk);
                if (method == "OPTIONS") { Send(s, 204, "", origin); continue; }
                if (tk != token) { Send(s, 403, "{\"ok\":false}", origin); continue; }
                if (path.StartsWith("/quit") && method == "POST") { Send(s, 200, "{\"ok\":true,\"bye\":true}", origin); client.Close(); break; }
                if (path.StartsWith("/flag") && method == "POST")
                {
                    string cl; hdr.TryGetValue("content-length", out cl);
                    int len = 0; int.TryParse(cl, out len); len = Math.Max(0, Math.Min(len, 4096));
                    var buf = new byte[len]; int got = 0;
                    while (got < len) { int n = s.Read(buf, got, len - got); if (n <= 0) break; got += n; }
                    bool ok = false;
                    try
                    {
                        var r = json.Deserialize<Dictionary<string, object>>(Encoding.UTF8.GetString(buf, 0, got));
                        long id = Convert.ToInt64(r["trackId"], Inv);
                        var msg = Convert.ToString(r.ContainsKey("content") ? r["content"] : "", Inv) ?? "";
                        if (msg.Length > 300) msg = msg.Substring(0, 300);
                        if (id > 0) { int code = SendFlag(id, msg); ok = code >= 200 && code < 300; }
                    }
                    catch { ok = false; }
                    Send(s, 200, ok ? "{\"ok\":true}" : "{\"ok\":false}", origin);
                    continue;
                }
                if (path.StartsWith("/betterlyrics?") && method == "GET")
                {
                    // Answered on a thread of its own: the timing reports mustn't wait for the internet.
                    var c = client; var q = path.Substring(path.IndexOf('?') + 1); var o = origin;
                    client = null;
                    ThreadPool.QueueUserWorkItem(_ =>
                    {
                        try
                        {
                            int code; string wait;
                            var body = AskBetterLyrics(q, out code, out wait);
                            Send(c.GetStream(), 200, "{\"ok\":true,\"status\":" + code.ToString(Inv) + ",\"retryAfter\":" + J(wait) + ",\"body\":" + JFull(body) + "}", o);
                        }
                        catch { }
                        finally { try { c.Close(); } catch { } }
                    });
                    continue;
                }
                if (path.StartsWith("/open?to=") && method == "POST")
                {
                    bool ok = false;
                    try { ok = OpenPage(Uri.UnescapeDataString(path.Substring(9))); } catch { ok = false; }
                    Send(s, 200, ok ? "{\"ok\":true}" : "{\"ok\":false}", origin);
                    continue;
                }
                if (path.StartsWith("/lyrics") && method == "GET")
                {
                    string body;
                    try { var qi = path.IndexOf('?'); body = Lyrics(qi >= 0 ? path.Substring(qi) : ""); }
                    catch { body = "{\"ok\":true,\"found\":false,\"error\":\"folder\"}"; }
                    Send(s, 200, body, origin);
                    continue;
                }
                if (!path.StartsWith("/state")) { Send(s, 404, "{\"ok\":false}", origin); continue; }
                Send(s, 200, State(), origin);
            }
            catch { }
            finally { try { if (client != null) client.Close(); } catch { } }
        }
        listener.Stop();
        return 0;
    }
}
