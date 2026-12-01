using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;

namespace YTMusicDesktop;

/// <summary>ElevenLabs, when the person picks it for one song's timing (in the menu under the lyrics' source):
/// the song's sound and its words go to ElevenLabs' forced alignment, and each word's start comes back.
/// What is sent is the person's pick: the vocals taken out on this PC, the whole song, or the whole song with
/// ElevenLabs taking the vocals out first (its audio isolation). Only when asked, one request at a time, never
/// for the timing made by itself. Nothing of the answer is kept or logged but the times.</summary>
static class AiCloud
{
    public enum Send { Vocals, Song, Isolated }

    public sealed class CloudException(string message) : Exception(message);

    static readonly HttpClient Http = new() { Timeout = TimeSpan.FromMinutes(6) };
    const string Api = "https://api.elevenlabs.io/v1/";

    /// <summary>Each word's start (per line, per word; null for a line without words), from ElevenLabs.</summary>
    public static async Task<double?[]?[]> Time(string key, Send send, float[] vocals16k, Func<(byte[] wav, bool ok)> song, IReadOnlyList<string[]> lines, CancellationToken ct)
    {
        byte[] audio; string mime = "audio/wav", name = "song.wav";
        if (send == Send.Vocals)
        {
            if (vocals16k.Length == 0) throw new CloudException("The vocals weren't heard this time, so there was nothing to send.");
            audio = Wav(vocals16k, 16000);
        }
        else
        {
            var (wav, ok) = song();
            if (!ok) throw new CloudException("The song wasn't heard as a whole this time, so there was nothing to send.");
            audio = wav;
            if (send == Send.Isolated)
            {
                using var form = new MultipartFormDataContent();
                var file = new ByteArrayContent(audio); file.Headers.ContentType = new MediaTypeHeaderValue(mime);
                form.Add(file, "audio", name);
                using var res = await Post("audio-isolation", key, form, "Audio Isolation", ct);
                audio = await res.Content.ReadAsByteArrayAsync(ct);
                mime = res.Content.Headers.ContentType?.MediaType ?? "audio/mpeg";
                name = mime.Contains("wav") ? "vocals.wav" : "vocals.mp3";
            }
        }
        return await Align(key, audio, mime, name, lines, ct);
    }

    static async Task<double?[]?[]> Align(string key, byte[] audio, string mime, string name, IReadOnlyList<string[]> lines, CancellationToken ct)
    {
        var text = string.Join("\n", lines.Where(l => l.Length > 0).Select(l => string.Join(" ", l)));
        using var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(audio); file.Headers.ContentType = new MediaTypeHeaderValue(mime);
        form.Add(file, "file", name);
        form.Add(new StringContent(text), "text");
        using var res = await Post("forced-alignment", key, form, "Forced Alignment", ct);
        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct));
        // Matched by letters: ElevenLabs splits words its own way (at apostrophes, dashes), so each of the
        // song's words starts where the word holding its first letter does.
        var theirs = new List<double>(); var them = new StringBuilder();
        if (doc.RootElement.TryGetProperty("words", out var words))
            foreach (var w in words.EnumerateArray())
            {
                var l = Letters(w.GetProperty("text").GetString() ?? "");
                var at = w.GetProperty("start").GetDouble();
                for (int c = 0; c < l.Length; c++) theirs.Add(at);
                them.Append(l);
            }
        var ours = new StringBuilder();
        var first = new int[lines.Count][];
        for (int k = 0; k < lines.Count; k++)
        {
            first[k] = new int[lines[k].Length];
            for (int j = 0; j < lines[k].Length; j++) { first[k][j] = ours.Length; ours.Append(Letters(lines[k][j])); }
        }
        if (them.ToString() != ours.ToString())
            throw new CloudException("ElevenLabs’ answer didn’t match the lyrics’ words, so its timing couldn’t be used.");
        return first.Select((l, k) => l.Length == 0 ? null
            : l.Select((i, j) => Letters(lines[k][j]).Length > 0 ? theirs[i] : (double?)null).ToArray()).ToArray();
    }

    static string Letters(string s) => new(s.ToLowerInvariant().Where(char.IsLetterOrDigit).ToArray());

    /// <summary>Sends, waiting as asked (Retry-After) when ElevenLabs is busy; a refusal says why, in words.</summary>
    static async Task<HttpResponseMessage> Post(string path, string key, MultipartFormDataContent form, string feature, CancellationToken ct)
    {
        for (int tries = 0; ; tries++)
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, Api + path) { Content = form };
            req.Headers.Add("xi-api-key", key);
            HttpResponseMessage res;
            try { res = await Http.SendAsync(req, ct); }
            catch (HttpRequestException) { throw new CloudException("ElevenLabs couldn’t be reached. Check the internet connection."); }
            catch (TaskCanceledException) when (!ct.IsCancellationRequested) { throw new CloudException("ElevenLabs took too long to answer."); }
            if (res.IsSuccessStatusCode) return res;
            bool busy = res.StatusCode == HttpStatusCode.TooManyRequests || (int)res.StatusCode >= 500;
            if (busy && tries < 2)
            {
                var wait = res.Headers.RetryAfter?.Delta ?? TimeSpan.FromSeconds(10);
                res.Dispose();
                await Task.Delay(wait < TimeSpan.FromMinutes(2) ? wait : TimeSpan.FromMinutes(2), ct);
                continue;
            }
            string status = "";
            try
            {
                using var e = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct));
                if (e.RootElement.TryGetProperty("detail", out var d) && d.ValueKind == JsonValueKind.Object && d.TryGetProperty("status", out var s)) status = s.GetString() ?? "";
            }
            catch (JsonException) { }
            var code = (int)res.StatusCode;
            res.Dispose();
            throw new CloudException(
                status.Contains("permission") ? $"The ElevenLabs key isn’t allowed to use {feature}. Allow it for the key on ElevenLabs’ site."
                : code == 401 ? "ElevenLabs didn’t accept the key. Check it in Settings."
                : status.Contains("quota") || code == 402 ? "The ElevenLabs plan has no credits left for this."
                : busy ? "ElevenLabs is busy. Try again in a while."
                : $"ElevenLabs refused it (error {code}{(status.Length > 0 ? ", " + status : "")}).");
        }
    }

    /// <summary>Mono 16-bit WAV.</summary>
    public static byte[] Wav(float[] mono, int rate)
    {
        using var ms = new MemoryStream(44 + mono.Length * 2);
        using (var bw = new BinaryWriter(ms, Encoding.ASCII, true))
        {
            int bytes = mono.Length * 2;
            bw.Write("RIFF"u8); bw.Write(36 + bytes); bw.Write("WAVE"u8);
            bw.Write("fmt "u8); bw.Write(16); bw.Write((short)1); bw.Write((short)1); bw.Write(rate); bw.Write(rate * 2); bw.Write((short)2); bw.Write((short)16);
            bw.Write("data"u8); bw.Write(bytes);
            foreach (var x in mono) bw.Write((short)Math.Clamp(Math.Round(x * 32767.0), -32768, 32767));
        }
        return ms.ToArray();
    }
}
