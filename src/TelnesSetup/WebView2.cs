using System;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Win32;

namespace TelnesSetup;

/// <summary>Microsoft Edge WebView2: the part of Windows that draws telnes' window. It's usually there already;
/// when it isn't, Microsoft's own small installer (the "Evergreen Bootstrapper") fetches and installs it.
/// How to tell it's there and the switches come from Microsoft's WebView2 distribution guide.</summary>
static class WebView2
{
    const string ClientKey = @"Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
    const string BootstrapperUrl = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";

    /// <summary>For testing the installer: act as if WebView2 were missing.</summary>
    public static bool PretendMissing;

    /// <summary>The installed version, or null when it isn't installed.</summary>
    public static string? InstalledVersion()
    {
        if (PretendMissing) return null;
        return Read(RegistryHive.LocalMachine, RegistryView.Registry32, @"SOFTWARE\" + ClientKey)
            ?? Read(RegistryHive.LocalMachine, RegistryView.Registry64, @"SOFTWARE\" + ClientKey)
            ?? Read(RegistryHive.CurrentUser, RegistryView.Default, @"Software\" + ClientKey);
    }

    static string? Read(RegistryHive hive, RegistryView view, string path)
    {
        try
        {
            using var root = RegistryKey.OpenBaseKey(hive, view);
            using var key = root.OpenSubKey(path);
            var pv = key?.GetValue("pv") as string;
            return string.IsNullOrWhiteSpace(pv) || pv == "0.0.0.0" ? null : pv;
        }
        catch (Exception e) when (e is System.Security.SecurityException or UnauthorizedAccessException or IOException) { return null; }
    }

    /// <summary>Downloads Microsoft's installer and runs it without a window. Returns the installed version,
    /// or null if it didn't work.</summary>
    public static async Task<string?> Install(Action<string> status, CancellationToken cancel)
    {
        var file = Path.Combine(Path.GetTempPath(), "MicrosoftEdgeWebview2Setup.exe");
        status("Downloading WebView2 from Microsoft");
        if (PretendMissing)
        {
            // (A test on a PC that already has it: only the steps are shown, nothing is fetched or run.)
            await Task.Delay(1500, cancel);
            status("Installing WebView2");
            await Task.Delay(1500, cancel);
            return "test";
        }
        using (var http = Net.Client())
        using (var response = await http.GetAsync(BootstrapperUrl, HttpCompletionOption.ResponseHeadersRead, cancel))
        {
            response.EnsureSuccessStatusCode();
            using var output = File.Create(file);
            await response.Content.CopyToAsync(output);
        }
        status("Installing WebView2");
        var run = Process.Start(new ProcessStartInfo(file, "/silent /install") { UseShellExecute = false, CreateNoWindow = true });
        if (run != null) await Task.Run(() => run.WaitForExit(10 * 60 * 1000), cancel);
        try { File.Delete(file); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        return InstalledVersion();
    }
}

static class Net
{
    public static HttpClient Client()
    {
        // .NET Framework 4.8 only turns on newer secure connections when asked.
        System.Net.ServicePointManager.SecurityProtocol |= System.Net.SecurityProtocolType.Tls12;
        var http = new HttpClient { Timeout = TimeSpan.FromMinutes(10) };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("telnes-setup");
        return http;
    }
}
