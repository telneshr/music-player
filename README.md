# telnes

A personal YouTube Music player for Windows, with synced lyrics that fill in word by word.

telnes plays YouTube Music itself: the real music.youtube.com page runs hidden inside the app and does the playing, and telnes draws its own interface on top. Your account, your library, your recommendations and Premium all work as they do on the website, because it is the website.

## What it does

- **Lyrics in time with the song.** Lines scroll with the music and the sung words fill in as they're sung. Lyrics come from LRCLIB, Unison, the Better Lyrics API and lrc.red (you can choose between them with "Search again"), and telnes picks the upload that fits the version playing (album cut, radio edit, music video). Songs with real word-by-word timing get a "Word Synced" badge. A full-screen view puts the lyrics and the visualizer together.
- **Your library.** Home, search, playlists, liked songs, albums, artists and history, all from your YouTube Music account. Playlists can get covers made in telnes: from ready-made looks, colours, shapes, text and icons, or from a picture of your own or the songs' covers.
- **Downloads.** YouTube Music Premium's own downloads, kept inside the app, so songs play without internet for up to 30 days at a time.
- **Listening stats.** Time listened, top songs and top artists for 7 days, 30 days or all time. They stay on this PC.
- **Sound and visuals.** A 10-band equalizer with presets, several visualizer styles, small bars beside the song playing, and themes with an accent colour that can follow the song's cover.
- **Fits into Windows.** Windows' media keys and media overlay, a mini player, a tray icon, starting with Windows, and lighter drawing while a game is running so lyrics don't lag.
- **Extras you can turn on.** Discord status ("Listening to…") and, with your own Gemini key, lyric translation and help matching messy song titles.

## Install

1. Download **telnes-setup.exe** from the [latest release](https://github.com/telneshr/music-player/releases/latest).
2. Open it and click **Install**.

No administrator rights needed, on Windows 10 or 11. Setup checks for Microsoft's WebView2 (which draws telnes' window) and installs it for you if it's missing. If Windows warns that the file is from the internet ("Windows protected your PC"), choose *More info*, then *Run anyway*: the file isn't signed with a paid certificate.

telnes updates itself: new versions download quietly and install when telnes closes or starts with Windows, never during a song (or click *Restart and update* in Settings > App). Turn this off in Settings if you prefer. To remove telnes, use Windows' Settings > Apps, or run the setup file again and choose *Remove telnes*. Your sign-in and settings are kept unless you ask for them to go too.

### From the source code

You need the [.NET 10 SDK](https://dotnet.microsoft.com/download) to build it, and Microsoft's [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) (already on most PCs).

In PowerShell, in this folder:

```powershell
.\install.ps1
```

It builds telnes and installs it for your Windows user, with no administrator rights, plus a desktop and Start menu shortcut. Run it again to update. Your sign-in and settings are kept in `%LOCALAPPDATA%\YTMusicDesktop`, apart from the app, so reinstalling keeps them.

To remove it:

```powershell
.\install.ps1 -Uninstall
```

If telnes says the WebView2 Runtime is missing (it sometimes goes when apps like Teams are removed), install the "Evergreen Bootstrapper" from Microsoft's WebView2 page and start telnes again.

## How it treats your account

- You sign in on YouTube's own page, inside the app. telnes never asks for your password and never copies cookies from your browsers.
- Music plays through YouTube's own player. Nothing downloads or extracts the audio.
- Ads are blocked by uBlock Origin Lite, on unless you switch it off in Settings. It comes from that project's own GitHub releases and keeps itself up to date.
- There is no local server or open port.
- Your Gemini key is stored encrypted for your Windows user and is never written to logs. Lyrics are never logged either.
- An AI key is optional. With one, the lyrics, titles and artists it's used for go to that company (Google, Mistral or DeepSeek), which may train its AI on them. telnes says so before a key is used, and in Settings, under AI. The AI that times words runs on your PC.
- LRCLIB is asked one request at a time, with gaps between them, and its Retry-After is respected.

## What's in this repository

| Folder | What it is |
| --- | --- |
| `src/YTMusicDesktop` | The Windows app (C#, WPF and WebView2). `ui/` is its interface, `bridge/` the script that talks to the YouTube page. |
| `lyrics` | The lyrics view: finding, timing and drawing synced lyrics. Its `dist/demo.html` runs offline with made-up songs. |
| `wallpaper-update` | The same lyrics as a Wallpaper Engine wallpaper. |
| `reference` | The original lyrics wallpaper the lyrics view grew out of. |
| `install.ps1` | Builds and installs the app. |
| `release.ps1` | Makes the download for the Releases page (`telnes-setup.exe`). |
| `src/TelnesSetup` | The setup program: installs, updates and removes telnes, and gets WebView2 when it's missing. |

telnes is an unofficial, personal project. It isn't made by or affiliated with YouTube, Google, Spotify, Apple, Discord or the lyrics' sources. It works with your own accounts, and their terms apply to you. YouTube says blocking ads goes against its terms, so using the ad blocker is your own choice. Lyrics belong to their writers and publishers. telnes comes as it is, without any warranty, and using it is your own responsibility.
