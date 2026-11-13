Lyrics wallpaper for Wallpaper Engine
=====================================

INSTALL
1. Copy this whole "lyrics-wallpaper" folder into:
   <Steam>\steamapps\common\wallpaper_engine\projects\myprojects\
   (usually C:\Program Files (x86)\Steam\steamapps\common\wallpaper_engine\projects\myprojects\)
2. Restart Wallpaper Engine. "Lyrics" now shows up under Installed - select it.
3. Make sure Media Integration is turned on in Wallpaper Engine's settings
   (Settings > General). Any player that shows up in the Windows media
   overlay works: Spotify, Apple Music, browsers (YouTube, SoundCloud), foobar2000...

HOW IT WORKS
- When a song starts, it looks the track up on LRCLIB (lrclib.net).
  It prefers the Lyricsfile format (word-by-word timing when the entry has it),
  then regular synced LRC. Songs with only unsynced lyrics show the
  now-playing view with "Unsynced lyrics".
- Two more sources are asked at the same time (the same ones, in the same way, as the
  telnes music app; their code is the app's own, in lyrics-sources.js):
  Unison (unison.betterlyrics.org), community-timed lyrics, and the Better Lyrics API.
  Both are timed by word or by syllable more often than LRCLIB's uploads. One order
  of preference says which answer is shown: the finer the timing the better (syllable or
  word timing before line timing; between sources at the same level Unison, then Better
  Lyrics, then LRCLIB). The first answer nothing still to come could beat shows at once;
  a later, better one fades in instead. Only the song's name, artist, album and length
  are sent. Can be turned off ("Also look for lyrics on Unison and Better Lyrics").
  The Better Lyrics API only answers apps, not web pages, so the background helper asks
  it for the wallpaper: without the helper running, only Unison and LRCLIB are asked.
- Where lyrics from Unison or Better Lyrics are shown, a quiet line under the card says
  so, written as the telnes app's full screen writes it: "Lyrics from Unison,
  submitted by ..." (Unison asks for both, as links). A click on a name opens that
  page in your browser (the helper does it; without the helper the address is shown
  instead). The flag button on Unison's lyrics opens
  their page, where they can be reported, voted on or fixed.
  Lyrics from LRCLIB get the same line, "Lyrics from LRCLIB", and a click on the name
  opens that upload's page on lrclib.net. This one can be turned off ("Show "Lyrics
  from LRCLIB" under the card"); Unison and Better Lyrics are always named.
- Timed by syllable: the syllables of a word fill one after another and stay together
  when a line wraps. A duet timed with its singers marked shows the first singer's
  lines on the left and the second's on the right.
- A word the singer holds (a second or longer, or a short word drawn out; with real
  word timing only) is filled letter by letter: each letter rises a little as the fill
  reaches it, and the word glows softly while it's held. A word timed in syllables
  counts as a whole. Can be turned off ("Held words").
- A line still being sung when the next one starts (a held note, a second voice)
  stays lit beside the new line, and its words go on filling, until its own timing
  ends (as in the telnes app).
- Timed backing parts in brackets at the end of a line are shown smaller on a line
  of their own under it, filling on their own (as in the telnes app). Brackets
  elsewhere in a line, or with guessed word times, stay in the line as before.
- A new line: the lines move up one after another, each a moment behind the one
  above, instead of all as one block (as in the telnes app).
- The version name in a title's brackets counts: "La La La (Brasil 2014)" gets
  the "(Brasil 2014)" uploads (Spanish and Portuguese), not "(Brazil 2014)"
  (English) or plain "La La La" (another text). Uploads with another version's
  words are never used as alternative timings.
- A song released in versions that differ only at the end ("Minecraft VS Lego
  (Destructive Ending)" / "(Creative Ending)"): uploads named as another version,
  or unnamed ones with another ending, are never used for this one.
- Word-by-word timing wins over line timing that's within about half a second
  of it (Verity): the word timing is shown, moved onto the line starts the
  other uploads (or the audio) agree on.
- Only unsynced lyrics for this length, but another version of the song is
  timed (the original of a remake, the full song of an anime-size edit)? Its
  timing is fitted to these words line by line: moved when the lengths differ
  by a few seconds (a shorter intro), stretched when it's the same song at
  another pace, kept as it is for an edit. The card says
  "Timing fitted from another version". With nothing of this
  length at all, another version's timing is used the same way. Unsynced results
  are looked up again once a week, as LRCLIB keeps getting new uploads.
- LRCLIB's search can be behind on an entry: word-by-word timing added to it
  lately only shows when the entry is asked for by its number. So an entry the
  search found without word timing is asked for once more by its number, and
  a saved one with only line timing is asked again at most once a month (when
  the song plays); if it has word timing now, the song is looked up anew.
- Messy titles like "Song (Official Video)" or "Artist - Topic" are cleaned up
  automatically before searching.
- Results are cached locally, so repeat plays don't hit the network.
- Some songs have several LRCLIB entries with different timing. The wallpaper
  keeps them, compares them with the vocals it hears in the first ~30 s and
  switches once to the one that clearly fits, then remembers it.
  Uploads that are copies of each other count as one timing. The one closest
  to all the others is shown first (a timing copied in bulk counts once, one
  that leaves lines out loses points), and a line one upload placed seconds
  away from where all the others agree is moved there.
- The song's length decides between uploads (a live album's copy can be 15 s
  longer). If only another version exists, the wallpaper also tries it moved by
  the difference (a longer intro) or stretched to this length, and lets the
  audio pick ("moved to fit"). Lyrics timed for a longer version (an anime-size
  edit shown with the full song's timing) say "Lyrics from a longer version",
  and near the end that label sits above the first line this version doesn't
  reach; the lines after it are quieter.
- Covers: the player's cover is used when it's genuinely new. A sharp online
  cover (iTunes, then Deezer, then MusicBrainz) replaces it when it clearly
  matches - never one of another performance's release ("slowed + reverb",
  live, remix: U Zagrebu got the slowed single's cover). If nothing is found,
  a neutral background is shown - never the
  previous song's cover. Going back to a song shows its cover again (it used to
  count as "the last song's cover" and wait for something better).
- Timing: Apple Music only reports whole seconds and Wallpaper Engine passes
  them on about once a second, each 0-1.1 s late. The wallpaper treats every
  report as "the song is at least this far", combines them, and corrects
  smoothly, so lines never jump. Lines start moving 0.15 s early so they're
  in place when the singing starts; the word highlight stays exactly on time.
  At a song change Apple Music goes back to 0:00 about 1.5 s before it names
  the new song: the old lyrics stay where they are meanwhile, and the new
  song's clock starts from that moment (it's heard about half a second later).
- When a line only has line timing, the word highlight is estimated, and it
  pauses briefly at commas when the line has time to spare (1.6 s at most per
  line, so a line with four commas doesn't stall at each). A line before a long instrumental
  break doesn't spend that break at its commas (Catch Me If You Can held them
  up to 1.2 s too long; measured from the song itself).
  A part of the song sung clearly slower than the rest (a sung chorus between
  fast rap verses, as in The Monster) is filled at its own pace, from the lines
  around it, not at the rap's. It counts syllables
  the way the song's language is sung (English "time" is one, Serbo-Croatian
  "rekao" three), and gives short little words and a line's first word a bit
  less time. Words written drawn out ("sooo", "yeahhh") count as several times
  longer, "oh"/"yeah" a bit longer, and a line's last word is held up to 0.7 s
  when the line has time to spare. The fill's soft edge sweeps on from word to
  word without slowing at each word's start and end (that looked like a short
  stop between two words). A line that comes back (a chorus) is sung alike every time, so where
  a pause follows it, it borrows how long it's sung from its other copies.
  Words in parentheses are background vocals sung over the main words (an echo,
  an "oh" that comes in mid-line): they aren't highlighted (just shown a little
  quieter), and the main words are paced as if they weren't there. A line that's
  mostly in parentheses (call and response, as in Sweet Dreams) is sung in order
  and highlighted as usual, and so are parentheses that open a line (the line's
  timing is theirs): highlighted, a little smaller. With real word-by-word
  timing they're timed too, so they keep the highlight.
- Songs without lyrics show the cover, title and a progress bar, with a soft
  spectrum around the cover.
- Audio visuals (all gentle, each can be turned off): the background swells
  slightly with the bass, the six bars in the now-playing card and in
  instrumental breaks move with the music, and the current line pulses on the beat.
  Every bar (and every band of the ring around the cover) follows its own
  loudness range, so they keep moving in quiet parts and after loud ones.
- Translations included in the lyrics are shown small under the sung line
  ("original / translation", "original^translation", or a second line with the
  same time). If another upload of the same lines has a translation and the one
  shown doesn't, its translation is shown under ours (Red Sun In The Sky).
- Lines that only name the singer ("Stojan i Sandra") appear as a small label
  above the line they introduce. Duets: each named singer's lines get a soft
  colour (gold, blue, mint, pink) until the next label; lines for both stay white.
  A name said twice ("Shakira, Shakira") is sung, not a label, and colours are
  only used when at least two singers are named.
  A name on a line of its own, with nothing marking it ("Ana", not "[Ana]" or
  "Ana:"), is a label only where the song names two or more singers that way.
  Otherwise it is an artist calling out their own name, and it stays a sung line;
  so does any such name in lyrics timed word by word, or from Unison or Better
  Lyrics (they mark their singers themselves).
- Songs with real word-by-word timing get a card border in the colours of
  LRCLIB's "Word Synced" label.
- Instrumental breaks show the moving bars, even when LRCLIB doesn't mark them.
- Sections an upload left out (e.g. a verse and two choruses missing) are filled
  in from the most complete text of the song, labelled "Not timed on LRCLIB" and
  shown a little quieter (their timing is a guess). Uploads whose lines run past
  the end of the song (timed for a longer version) are never used first.
- Videos: Netflix, Prime Video, Disney+, Max, Crunchyroll, Twitch, Nebula and
  others playing in a browser show the service's name and icon instead of
  (nonsense) lyrics. YouTube videos that aren't songs (the picture is a video
  thumbnail and LRCLIB has nothing) show as YouTube too; music videos keep
  their lyrics.
- When nothing is playing (or after 90 s paused) it fades to a clock.

SETTINGS (right panel in Wallpaper Engine)
The settings are in sections (Look, Lyrics, Visual effects, Now playing, Clock /
stats / night, Advanced): tick "Show ... settings" to open a section.
- Sync offset: if lyrics run late, move it to + ; if early, move it to - .
- Experimental auto-sync: listens to the audio levels and fine-tunes lyrics
  whose timestamps are a bit off (max 0.6 s, only when three checks agree).
  Remembers what it learns per song.
- Design: "Default", "telnes", "telnes black" (all black, telnes logo in the top
  left, clock in the logo's script, yellow details: what "telnes" used to be) or
  "Minimal" (no card, just a quiet title line).
- The "telnes" design looks like the telnes app's full screen, without its bar at the
  bottom; the card stays in its corner, and the logo and the script clock stay too:
  - the app's dark grey, with the cover blurred wide and dimmed behind everything,
    darker towards the bottom. It stands still (no drift, no swell with the bass),
    and it's used whatever "Background" says;
  - the app's font, Manrope (unless you choose another font), at the app's sizes, in
    a wider column; lines further away fade and blur in the app's steps;
  - the sung words, the break's bars and the card's details in the cover's own
    colour: its most colourful part, made light enough to read (telnes yellow when
    the cover is black, white or grey, or there is none). Duet colours still win;
  - instrumental breaks as in the app: six round bars growing both ways from the
    middle, shown only once the break has started, leaving as circles that jump
    and fall one after another while the next line begins;
  - the app's visualizer in the top right corner, where its full screen has it:
    the Sphere (a ball of dots that swells with the music) or the Blob, in the
    cover's colours ("Visualizer in the top right corner": Sphere, Blob or None).
    They are the app's own files (vis-sphere.js, vis-blob.js). In silence or
    paused they come to rest and nothing runs.
    On a screen where the lyrics' column would reach the visualizer (1920 x 1080,
    for one), the column is narrower, by the same on both sides so the words stay
    in the middle, and the letters a little smaller so a line holds as many. On a
    wide screen nothing changes. The telnes app's full screen does the same;
  - lines scrolling down past the card fade out before they reach it.
- Background: blurred album art, cover colours (a soft moving gradient made from
  the cover's main colours) or a solid colour.
- Font: System (Segoe UI), Inter, Manrope, Montserrat, Nunito, Comfortaa,
  Unbounded, Oswald, Playfair Display, Lora, Caveat or JetBrains Mono. All are
  bundled (fonts folder, SIL Open Font License) and include Latin, Croatian/Serbian
  letters, Cyrillic and Greek (Caveat: no Greek).
- Cyrillic and Greek lyrics: show as written, or in Latin letters.
- Night dimming (off by default): darkens everything by the chosen % between the
  chosen hours (e.g. 23 to 7), fading in and out over 1.5 minutes.
- Colour duet lines by singer (on by default).
- Translate button (bottom right, a round icon as in the telnes app's full screen):
  shows the translation included in the lyrics, or asks Gemini (your key) for one,
  in the language you set. Every line in any other language is translated, even if
  it's only one line of the song. Click again for the original (the button is tinted
  while a translation shows, and dimmed while one is being made). Translations are
  remembered per song.
  Gemini is given the whole song in the order it's sung, and first says what the song
  is about and what its tricky phrases mean, so lines are translated in context (the
  telnes app's request). A line with no word from another language is left alone.
  Translations saved before this are asked for once more, the first time you
  translate that song again.
- Genius button (between the flag and Translate, the telnes app's icon for it): looks
  the song up on genius.com in your browser, by artist and title, for what the lyrics
  mean. It needs the background helper (which opens the page), so it only shows
  while the helper runs. Can be turned off ("Genius button on the wallpaper").
- Timing buttons in the card (off by default): "earlier" / "later" move this
  song's lyrics by 0.25 s; remembered per song.
- Listening stats on the clock screen (off by default), counted on this PC only:
  today, and the last 7 days. Saved lyrics are kept for the 300 most recently
  played songs, so local storage never fills up.
- Wrong lyrics: the flag button (left of Translate) reports them to LRCLIB after
  you confirm (sent by the background helper) and hides them for the rest of that
  play; next time the song is looked up fresh. On a fitted timing (see above) it
  offers the words unsynced instead, and nothing is sent to LRCLIB.
- If one upload's words disagree with the others, the text most uploads agree on is used.
- Album covers: "Best available" or "Player's cover first".
- Gemini API key (optional): helps identify messy titles (e.g. YouTube).
- Text size, alignment, word highlight, soft focus, background mode/colour,
  album-art blur and brightness, now-playing card, idle clock, 24-hour clock.

BACKGROUND HELPER (optional, in the "helper" folder)
- A small program that reads Windows' own media information and gives it to the
  wallpaper over 127.0.0.1 (this PC only, protected by a key in helper\token.js).
  It makes the timing exact (no Wallpaper Engine delay), shows which browser is
  playing a video, and recognises YouTube reliably.
- It also asks the Better Lyrics API for a song's lyrics when the wallpaper looks for
  them (that API answers apps, not web pages; only the song's name, artist, album and
  length are sent, and nothing is kept or logged), and opens the page of the lyrics
  shown when you click their credit, or the Genius search: only a song's or a
  submitter's page on unison.betterlyrics.org, betterlyrics.org, an upload's page
  on lrclib.net (lrclib.net/tracks/ and a number) or a search on genius.com,
  whatever it is asked.
  To try the request by hand: lyrics-helper.exe --ask "s=Song&a=Artist&d=200" in a
  terminal with "| more" after it (it says how the API answered, never the lyrics).
  The PowerShell version (used only when the exe is missing) doesn't do these two.
- It starts hidden with Windows. Turn it off in the wallpaper's settings
  ("Use the background helper"), or run "Remove helper.cmd" to stop it and remove
  it from startup ("Add helper to startup.cmd" brings it back).
- It runs as lyrics-helper.exe (about 20 KB, built on this PC from lyrics-helper.cs with
  the C# compiler that comes with Windows: run build-helper.ps1 to rebuild it). If the
  exe is missing, the PowerShell version (lyrics-helper.ps1) is used instead; both do
  the same. The exe uses about a third of the memory and reports to LRCLIB in under a
  second instead of 10-15 s.
- Without it, everything works as before.

NOTES
- Sync depends on your player reporting its playback position. Spotify and
  most browsers do; a few players don't, and then lyrics start from 0 at the
  beginning of the track and won't follow seeking.
- If no source has lyrics for a song, the card says "No lyrics found" ("No lyrics on
  LRCLIB" when only LRCLIB is asked).
- If LRCLIB is slow or down, it says "Waiting for LRCLIB…" and keeps trying
  quietly; the lyrics appear as soon as LRCLIB answers.
  You can add them yourself at lrclib.net and they'll appear here.

PREVIEW IN A BROWSER
- Open index.html in Chrome for a demo with placeholder text.
- Add ?artist=NAME&title=SONG to the URL to test a real LRCLIB lookup
  (playback is simulated from 0; add &t=60 to start at 1:00).
