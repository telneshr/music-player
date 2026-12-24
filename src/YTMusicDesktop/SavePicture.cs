using System.IO;
using System.Text.Json;

namespace YTMusicDesktop;

// ---------- saving a picture the interface drew ("Your year in music", ui/wrapped.js) ----------
// Saved where the person picks, on this PC; nothing else is written, and only a file that is a PNG.
public partial class MainWindow
{
    const int LargestPicture = 20_000_000;

    void SavePicture(string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            var name = doc.RootElement.GetProperty("name").GetString() ?? "";
            var text = doc.RootElement.GetProperty("picture").GetString() ?? "";
            if (text.Length > LargestPicture) { PictureSaved(null); return; }
            var picture = Convert.FromBase64String(text);
            if (picture.Length < 100 || !picture.AsSpan(0, 8).SequenceEqual(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A })) { PictureSaved(null); return; }
            foreach (var c in Path.GetInvalidFileNameChars()) name = name.Replace(c, ' ');
            name = name.Trim();
            if (name.Length is 0 or > 80) name = "telnes";
#if DEBUG
            // (A test copy never opens a window: the picture goes in its own folder.)
            if (probeDir != null) { File.WriteAllBytes(Path.Combine(probeDir, name + ".saved.png"), picture); PictureSaved(name + ".png"); return; }
#endif
            var dialog = new Microsoft.Win32.SaveFileDialog
            {
                Title = Lang.T("Save picture"),
                FileName = name + ".png",
                DefaultExt = ".png",
                Filter = "PNG (*.png)|*.png",
                InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyPictures),
                AddExtension = true,
                OverwritePrompt = true,
            };
            if (dialog.ShowDialog(this) != true) return; // (cancelled: nothing to say)
            File.WriteAllBytes(dialog.FileName, picture);
            PictureSaved(Path.GetFileName(dialog.FileName));
        }
        catch (Exception ex) { Log("saving a picture failed: " + ex.GetType().Name); PictureSaved(null); }
    }

    // Tells the interface the file was saved (its name), or wasn't (null).
    void PictureSaved(string? file)
    {
        if (uiReady) Ui.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "pictureSaved", file }));
    }
}
