# Lyrics view

The synced-lyrics view for the telnes YouTube Music desktop app. It is the lyrics engine of the
telnes lyrics wallpaper (`reference/lyrics-wallpaper/`), moved out of Wallpaper Engine so the
Windows app can show it in its own window.

It finds a song's lyrics on [LRCLIB](https://lrclib.net), picks the upload that fits the version
playing, and shows the lines scrolling, with the sung words filling in as they're sung. Everything
it needs is in `dist/`: plain files that work without a server or an open port.

## Try it

Open **`dist/demo.html`** in Chrome or Edge (double-click it). It plays made-up songs with a
simulated player and a simulated LRCLIB, so it works offline:

- *Paper Lanterns*: word-by-word timing.
- *Northbound Static*: line timing only, so the word fill is estimated (comma pauses, drawn-out
  words, background vocals in parentheses, an instrumental break).
- *Sol de Papel*: a translation included in the lyrics, shown under each line.
- *Quiet Harbor (Radio Size)*: only unsynced words for this length; the full version's timing is
  fitted to them ("Timing fitted from another version").
- Unsynced lyrics, an instrumental, and a song LRCLIB doesn't have.

The bar at the top sets how often the "player" reports its position (every 20 s by default) and
how wrong those reports may be. The readout shows the player's position next to the view's: the
words keep moving smoothly between reports.

To try a real song against the real LRCLIB: `dist/demo.html?live=1&artist=NAME&title=SONG&duration=SECONDS`
(add `&t=60` to start at 1:00).

All song titles and lines in the demo and the tests are placeholder text written for this
project. They are not real lyrics.

## Using it in the Windows app

Load `dist/index.html` in a second WebView2 through a virtual host name (no server, no port).
For example:

```csharp
lyricsView.CoreWebView2.SetVirtualHostNameToFolderMapping(
    "lyrics.telnes", Path.Combine(AppContext.BaseDirectory, "lyrics"),
    CoreWebView2HostResourceAccessKind.DenyCors);
lyricsView.CoreWebView2.Navigate("https://lyrics.telnes/index.html");
```

(Copy the contents of `dist/` into that `lyrics` folder.) The page keeps its lyrics cache in
local storage, which WebView2 keeps per host name, so keep the host name the same between versions.

Then tell it what's playing. Either call the functions:

```csharp
await lyricsView.CoreWebView2.ExecuteScriptAsync(
    $"lyrics.setTrack({JsonSerializer.Serialize(new { title, artist, album, duration })})");
await lyricsView.CoreWebView2.ExecuteScriptAsync(
    $"lyrics.setPlayback({JsonSerializer.Serialize(new { position, playing, at = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() })})");
```

or post messages (the page listens to `chrome.webview` messages, and posts `{"type":"lyricsReady"}` once it's listening):

```csharp
lyricsView.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new {
    type = "setPlayback", playback = new { position, playing, at = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() } }));
```

### The interface

```ts
setTrack({ title, artist, album?, duration? })   // duration in seconds; null clears it
setPlayback({ position, playing, at? })          // position in seconds; at = Date.now()-style ms when it was read
setGeminiKey(key | null)                         // kept in memory only, never stored
setOptions({ translateTo?, showTranslations?, offsetMs? })
toggleTranslation()                              // same as the Translate button
```

The full types are in `src/host.ts`. Messages use the same names:
`{type:"setTrack", track}`, `{type:"setPlayback", playback}`, `{type:"setGeminiKey", key}`,
`{type:"setOptions", options}`, `{type:"toggleTranslation"}`.

- Call `setTrack` when the song changes, then `setPlayback`. If the length arrives later, call
  `setTrack` again with the same title and artist and the length: the lyrics may be looked up
  once more with it, since the length decides between uploads.
- Call `setPlayback` on play, pause and seek, and every now and then while playing. Every 20
  seconds or more is fine: in between, the view runs its own clock. A report that disagrees by
  less than 1.2 s is eased in (at most 15 % faster or slower, so words never jump); bigger ones
  are treated as a seek. With `at` (when the position was read), the time the report took to
  arrive doesn't count as an error.
- The Gemini key: pass it at start-up if the user has one. It is used for translations and for
  naming messy titles, and only ever sent to Google's Gemini API.

## How it behaves

The behaviour is the wallpaper's (see `reference/lyrics-wallpaper/README.txt`), apart from the
parts listed below:

- **Finding the lyrics**: cleaned-up titles ("(Official Video)", "Artist - Topic"), LRCLIB's
  search before its exact match, the Lyricsfile format first (word timing), then LRC.
- **Versions**: the version name in brackets counts ("(Costa 2014)" is not "(Coast 2014)" or
  the plain title). Uploads with another recording's words are never used, nor uploads named as
  another version. The song's length picks between uploads (a live album's copy can be 15 s
  longer), and uploads whose lines run past the end of the song are not used first.
- **Several timings of one song**: copies count as one timing family, bulk copies count once,
  and the timing closest to all the others is shown. A single line one upload placed seconds
  away from where the others agree is moved there. Word-by-word timing wins over line timing
  within about half a second. Sections an upload left out are filled in from the most complete
  text ("Not timed on LRCLIB").
- **Another version's timing**: when only unsynced words exist for this length, a timed upload of
  another version is fitted to them line by line: moved (a shorter intro), stretched (another
  pace) or kept (an edit). With nothing of this length at all, another version's timing is used,
  moved or stretched to fit when it can't fit as it is.
- **Long words by syllable** in songs the AI on this PC timed: a word drawn out for half a second or more
  lights up syllable by syllable, from when the AI heard its letters (`src/syllable.ts`).
- **Timing by the AI in other scripts** (its Omnilingual model only): Chinese and Japanese light up character
  by character, Thai, Lao, Khmer and Burmese word by word, though nothing gets a space on screen (`src/units.ts`).
  The app says which characters the model hears (`setAiHears`); lyrics in others aren't offered the AI.
- **Timing another source's lyrics by the AI** (Better Lyrics, lrc.red, AMLL, Unison, or two combined), only when the
  person asks: once the whole song was heard, a copy of the text becomes their own lyrics (`yourwords:`), with the
  source named and credited (`from`). The source's own entry stays as it is. Not offered where the person already gave
  lyrics, timed or fixed the song by hand, or said its timing is right.
- **Estimated word timing** for line-timed lyrics: syllables counted by language, the song's own
  pace (and slower parts at their own pace), pauses at commas when the line has time to spare
  (never spending an instrumental break there), drawn-out words ("sooo") held longer, background
  vocals in parentheses run over the main words.
- **The fill**: one soft edge sweeping along the line from word to word, finishing a word before
  a pause.
- **Translations** included in the lyrics ("original / translation", "original^translation", or a
  second line with the same time) are shown small under each line; another upload's
  translation is borrowed when ours has none. The Translate button asks Gemini otherwise.
  Gemini's translations are kept per song.
- **Cache**: results are kept in local storage for the 300 most recently played songs. Unsynced
  results are looked up again once a week, misses after 6 hours.
- **LRCLIB's rules**: one request at a time, at least 0.2 s between requests, `Retry-After`
  honoured (a 429 without one waits 30 s), every request sends `Lrclib-Client: telnes-ytmusic-desktop`.
  When LRCLIB can't be reached the view says "Waiting for LRCLIB…" and tries again after
  10 s, 30 s, 1 min, then every 2 min.

## Left out (compared with the wallpaper)

- Wallpaper Engine: its media and audio APIs, its settings panel and its pause handling.
- Auto-sync and the audio visuals (bars, beat pulse, bass swell). Instrumental breaks show three
  dots instead of bars. Choosing between timings by comparing them with the vocals is kept
  (`src/picker.ts`): the host sends loudness readings with `engine.pushAudio(times, levels)` while
  `engine.picker.wanted` is true.
- The clock screen, listening stats and night dimming.
- Album covers (player cover, iTunes / Deezer / MusicBrainz lookup), backgrounds and the
  video/streaming-service detection.
- The wrong-lyrics report button, and the "earlier / later" timing buttons (there's an
  `offsetMs` option instead).
- The background helper (`helper/`, the local server and its token): the host gives exact
  positions directly.
- Settings that were only about looks: designs, fonts, text size, alignment, Cyrillic to Latin
  letters. Singer colours in duets are always on; word fill is always on.
- The wallpaper's timing for whole-second players at a song change (Apple Music going to 0:00
  before naming the new song): the host says when the song changes.

## Developing

Needs Node.js 22 or newer.

```bash
npm install
```

```bash
npm run check
```

`npm run check` type-checks, runs the tests and builds `dist/`. Separately: `npm run typecheck`,
`npm test`, `npm run build`. `dist/` is committed so the Windows app can use it without Node; run
`npm run build` after changing anything in `src/` or `demo/`.

| File | What's in it |
| --- | --- |
| `src/host.ts` | The interface the host calls |
| `src/engine.ts` | Song and playback state, lookups and retries, translations |
| `src/clock.ts` | The smooth playback clock |
| `src/join.ts`, `src/joinmenu.ts` | Combining two sources' lyrics for a song: the lining up and joining, and the panel to choose them |
| `src/lookup.ts` | LRCLIB lookup, timing families, the cache entries |
| `src/match.ts` | Candidate titles and scoring |
| `src/timing.ts` | Comparing timings, fitting another version's timing |
| `src/lyrics.ts` | From a record to display lines (labels, holes, gaps) |
| `src/estimate.ts` | Estimated word timing |
| `src/parse.ts` | LRC, Lyricsfile and included translations |
| `src/lrclib.ts` | The LRCLIB client and its request rules |
| `src/gemini.ts` | Gemini: translations and messy titles |
| `src/cache.ts` | The local cache |
| `src/view.ts`, `src/lyrics.css` | Drawing: scrolling lines and the word fill |
| `demo/` | The demo page, made-up songs and the simulated LRCLIB |
| `test/` | Tests (Node's built-in test runner) |

The tests never use the network: LRCLIB and Gemini are replaced by a fake that answers from
made-up uploads.

The bundled YAML reader is [js-yaml](https://github.com/nodeca/js-yaml) (MIT licence; its notice
is kept at the end of `dist/lyrics.js`).
