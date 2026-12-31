'use strict';
// Backup and restore: what goes into a backup, how the file looks, and what a restore changes. This file
// only decides and is given everything it works on, so it can be tested with made-up data
// (tests/backup.test.cjs). The settings page is backup.js, the page that writes a restore is restore.html,
// and files are Backup.cs.
//
// ---------- everything telnes keeps, and where ----------
//
// 1. The interface's own browser storage (WebView2-ui in %LOCALAPPDATA%\YTMusicDesktop), localStorage:
//    - "telnes.<name>"  settings, mixed playlists, playlist links, pins, play counts: THINGS below, one by one
//    - "yl1:<kind>:<song>"  the lyrics store (lyrics/src/cache.ts): LYRICS below, one by one
//    - "lang", "lyrics.timingStep", "lyrics.timingKeys", "artistPics": PLAIN below
// 2. The same storage's databases (IndexedDB):
//    - telnes-stats      IN the backup: the days older than 90 days of the listening stats
//    - telnes-lists, telnes-mainlist   copies of playlists, read again from YouTube Music and Spotify
//    - telnes-plcopy     which songs are the same on both services, found again when needed
//    - telnes-covers     covers of downloaded songs, fetched again
//    - telnes-coverpictures   IN the backup: the pictures in playlist covers made here (coverpics.js)
// 3. Files in %LOCALAPPDATA%\YTMusicDesktop:
//    - discord.json, drawing.json, lrclib-uploads.json   IN the backup (PC below)
//    - gemini.key, mistral.key, deepseek.key, telnesde.key, spotify-api.key, "telnes.de write key.txt"   SECRETS,
//      never in a backup
//    - spotify-api.json, spotify.json   the Spotify connection: made again by signing in
//    - WebView2          YouTube's and Spotify's pages with their sign-in cookies: SECRET, never in a backup
//    - lang              the language, set by setup or in Settings (the "lang" above says the same)
//    - welcome-waiting, without-account, tray-told   how this PC's telnes was started first, and what it was told
//    - size.txt          the size telnes is drawn at, known before the page is ("uiSize" above says the same)
//    - window.json, mini.json, volume.txt, dev-mode, ai-dev.txt, *-off files, discord-worked.txt,
//      ui-data-moved.txt, continue.json   about this PC, or about this very moment
//    - ai, extensions, updates, ja-dictionary, motion-covers.json   downloaded again
//    - test-log.txt, ui-problems.txt, shots   notes for finding faults
//    - backups           the copies telnes makes itself (Backup.cs)
//
// Anything new that is stored has to be named here, in the backup or left out with a reason: a test goes
// through the source and fails for a name it doesn't find.
const BackupModel = (() => {
  const FORMAT = 1; // raised only when an older telnes could no longer read the file rightly
  const LYRICS_PREFIX = 'yl1:', APP_PREFIX = 'telnes.';
  const LOCAL_DAYS = 90; // (as stats.js: older days live in the database)
  // The browser gives a page 10 MB here, two bytes a letter: 5242880. Some room stays free for what comes after.
  const ROOM = 5000000;

  // ---------- 1. the interface's things ----------
  // How each is put together with what's here already ("add what's missing"):
  //   set     a choice: the one here stays, one never made here comes from the backup
  //   list    names or ids: the ones here, then those missing
  //   mixes, covers, links, heard, latest, stats: see their functions
  //   out     not in the backup, and why
  const THINGS = {
    // settings
    ...Object.fromEntries(['theme', 'followCover', 'wordColour', 'room', 'barStyle', 'playingScreen', 'bigBoth', 'visStyle', 'videoVis',
      'blobPlace', 'smallVis', 'eq', 'animatedCovers', 'homeCovers', 'homeRows', 'ownMix', 'newSongs', 'listSort', 'plSort',
      'checkStyle', 'letterEffect', 'latinLetters', 'latinLook', 'latinOff', 'lineByLine', 'speakerColours', 'showTranslations', 'translateTo', 'offsetMs',
      'aiAuto', 'aiModel', 'syllables', 'aiFirst', 'spotifyFirst', 'spotifyAutoLike', 'spotifyCovers', 'statsOn', 'stopTimeOn', 'wrappedOnHome', 'animations', 'uiSize', 'mistralFirst', 'setLayout',
      'setLayoutsFound', 'setPreviewHidden', 'mainList'].map((k) => [k, 'set'])),
    hiddenPlaylists: 'list', homeHidden: 'list', homeRemoved: 'list', pinnedLists: 'list',
    // made here
    mixes: 'mixes', covers: 'covers', plLinks: 'links', stats: 'stats', listHeard: 'heard', heardAt: 'latest',
    // left out
    ytTwins: { out: 'found again by itself' }, songRadios: { out: 'found again by itself' }, newSongsFound: { out: 'found again every day' },
    homeSpotify: { out: 'read again from Spotify' }, homeSpotifyRows: { out: 'read again from Spotify' }, spotifySaveLists: { out: 'read again from Spotify' },
    homeRecent: { out: 'fills by itself' }, openedLately: { out: 'fills by itself' }, recentSearches: { out: 'fills by itself' }, lastSong: { out: 'about this moment' }, heardBefore: { out: 'about this moment' }, pinsEarly: { out: 'about this moment' },
    aiNoteSeen: { out: 'said once on each PC' },
    telnesDeFillDone: { out: 'a job done once' }, telnesDeFillTried: { out: 'a job done once' },
  };
  // ---------- 2. the lyrics store ----------
  // group: the song's own lyrics and timing, decided together (see mergeSong); note: what was set about a
  // song, the newer one counts; more: only ever added or renewed.
  const LYRICS = {
    'mytiming:': 'group', 'yourwords:': 'group', 'aiwords:': 'group', 'pick|': 'group', 'aioff:': 'group',
    'review:': 'note', 'speakers:': 'note', 'music:': 'note', 'brackets:': 'note', 'hshift:': 'note', 'joined:': 'note',
    'tr:': 'more', 'ex:': 'more',
    'ai:': { out: 'a name tidied by the AI, asked again' }, 'reads:': { out: 'how Japanese is read, asked again' }, 'nofit:': { out: 'from an older telnes, only read' },
    'amll|': { out: 'looked up again' }, 'betterapi|': { out: 'looked up again' }, 'lrcred|': { out: 'looked up again' }, 'unison3|': { out: 'looked up again' },
    // (and "<artist>|<title>": the lyrics found for a song, looked up again)
  };
  // ---------- 3. kept as plain text, without "telnes." ----------
  const PLAIN = {
    'lyrics.timingStep': /^0?\.\d{1,2}$/, 'lyrics.timingKeys': /^[01]$/,
    artistPics: { out: 'fetched again' }, lang: { out: 'chosen on each PC, by setup or in Settings' },
  };
  // ---------- 4. the app's own files ----------
  const PC = { discord: 'discord.json', drawing: 'drawing.json', uploads: 'lrclib-uploads.json' };

  // ---------- 5. the pictures in playlist covers ----------
  // Only those a cover names. They're taken whole or not at all, and only as what coverpics.js writes: a picture as text.
  // (Not looked through for keys as the rest is: among so many random letters some look like the beginning of one.)
  const PICTURE = /^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/, PICTURE_ID = /^p[a-z0-9]{6,30}$/, PICTURE_MOST = 4000000;
  const pictureOk = (id, v) => PICTURE_ID.test(id) && typeof v === 'string' && v.length <= PICTURE_MOST && PICTURE.test(v);
  const picturesIn = (covers) => new Set(Object.values(isObj(covers) ? covers : {}).map((d) => (isObj(d) && d.fill === 'pic' && typeof d.pic === 'string' ? d.pic : '')).filter(Boolean));

  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  // (Written the same way whatever the order of its parts, to tell whether two are the same.)
  const plain = (v) => JSON.stringify(v, (k, x) => (isObj(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));
  const same = (a, b) => a === b || (a !== undefined && b !== undefined && plain(a) === plain(b));
  const blank = (v) => v == null || v === '' || (Array.isArray(v) && !v.length) || (isObj(v) && !Object.keys(v).length);
  const parse = (s) => { try { return JSON.parse(s); } catch { return undefined; } };
  const time = (e) => (isObj(e) && Number.isFinite(e.at) ? e.at : 0);
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);

  /** A lyrics key's kind and song ("mytiming:", "a|b"), or null for one that isn't in a backup. */
  function lyricOf(key) {
    const m = /^([a-z0-9]+[:|])([\s\S]+)$/.exec(key), how = m && Object.hasOwn(LYRICS, m[1]) ? LYRICS[m[1]] : null;
    if (typeof how !== 'string') return null;
    // ("pick|" and the like could also be an artist called "pick": those keep a found answer, never a choice.)
    return { kind: m[1], song: m[2], how };
  }

  // ---------- no secrets ----------
  // Only what's named above is ever taken, and none of it is a key. This is the second lock: whatever looks
  // like a key, a token or a cookie is left out even there. (Backup.cs has the third: it knows the keys
  // themselves, and refuses to write a file that holds one.)
  const SECRET = [/AIza[\w-]{30,}/, /\bAQ\.[\w-]{30,}/, /(?<![\w-])(?:sk|pk|rk|gsk|xai)[-_](?=[\w-]*\d)[\w-]{20,}/i, /\bya29\.[\w-]{20,}/, /\bgh[a-z]_\w{30,}/, /\bgithub_pat_\w{20,}/,
    /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}/, /\bBearer\s+[\w.~+/-]{16,}/i, /\b(?:__Secure-|__Host-)?(?:SAPISID|APISID|HSID|SSID|SID|LOGIN_INFO|sp_dc|sp_key)=[\w%./+-]{8,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/];
  const SECRET_NAME = /^(?:.*(?:api[-_]?key|secret|password|passwd|token|write[-_]?key)|cookies?|authorization|sapisid)$/i;
  // (An address of a cover is a long run of random letters, which can look like anything: only what it's asked with counts.)
  const URL_SECRET = /[?&#](?:key|sig|signature|[\w-]*(?:api_?key|token|secret|password))=[^&#]{8,}/i;
  const secretText = (s) => (/^https?:\/\/\S+$/.test(s) ? URL_SECRET.test(s) : SECRET.some((re) => re.test(s)));
  // (Lyrics are kept by their own lines: "Can you keep a secret" is a line, not the name of one. words: true there.)
  /** The value without anything that looks like a secret (undefined when it is one itself); lost.n counts what went. */
  function clean(v, lost, words) {
    if (typeof v === 'string') { if (!secretText(v)) return v; lost.n++; return undefined; }
    if (Array.isArray(v)) return v.map((x) => clean(x, lost, words)).filter((x, i) => x !== undefined || v[i] === undefined);
    if (!isObj(v)) return v;
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      if (UNSAFE.has(k)) continue;
      if (secretText(k) || (!words && typeof x === 'string' && x.length >= 8 && SECRET_NAME.test(k))) { lost.n++; continue; }
      const c = clean(x, lost, words);
      if (c !== undefined) out[k] = c;
    }
    return out;
  }
  const looksSecret = (v) => { const lost = { n: 0 }; clean(v, lost); return lost.n > 0; };

  // ---------- is it what it should be? ----------
  // A value from a file is taken only in the shape telnes itself writes.
  const okDay = (d) => isObj(d) && Object.values(d).every((x) => Array.isArray(x) && x.length >= 2 && x.every((n) => Number.isFinite(n) && n >= 0));
  const okSong = (s) => isObj(s) && typeof s.t === 'string' && Number.isFinite(s.s) && Number.isFinite(s.p);
  const mixOk = (m) => isObj(m) && typeof m.id === 'string' && !!m.id && typeof m.name === 'string' && Array.isArray(m.songs) && m.songs.every((s) => isObj(s) && (s.src === 'yt' || s.src === 'sp'));
  const linkOk = (l) => isObj(l) && isObj(l.yt) && typeof l.yt.id === 'string' && isObj(l.sp) && typeof l.sp.id === 'string';
  const THING_OK = {
    set: (v) => v !== undefined && typeof v !== 'function', list: (v) => Array.isArray(v), mixes: (v) => Array.isArray(v), covers: isObj, links: (v) => Array.isArray(v),
    heard: isObj, latest: Number.isFinite, stats: (v) => isObj(v) && isObj(v.songs) && isObj(v.days),
  };
  // (Settings that are one of two or a number: never the wrong kind, which some screens wouldn't survive.)
  const NUMBERS = new Set(['offsetMs']);
  const OBJECTS = new Set(['eq', 'homeRows', 'listSort', 'mainList']);
  const TEXTS = new Set(['theme', 'uiSize', 'wordColour', 'room', 'barStyle', 'playingScreen', 'visStyle', 'blobPlace', 'homeCovers', 'ownMix', 'plSort', 'checkStyle', 'letterEffect', 'latinLook', 'translateTo', 'aiModel', 'aiFirst', 'setLayout']);
  function setOk(key, v) {
    if (NUMBERS.has(key)) return Number.isFinite(v);
    if (key === 'latinOff') return Array.isArray(v) && v.length < 20 && v.every((l) => typeof l === 'string' && l.length < 20);
    if (OBJECTS.has(key)) return v === null || isObj(v);
    if (TEXTS.has(key)) return typeof v === 'string' && v.length < 200;
    return typeof v === 'boolean';
  }
  const lyricOk = (kind, v) => {
    if (!isObj(v)) return false;
    if (kind === 'mytiming:') return typeof v.file === 'string' && isObj(v.r);
    if (kind === 'yourwords:') return typeof v.text === 'string' && isObj(v.r);
    if (kind === 'aiwords:' || kind === 'joined:') return isObj(v.r);
    if (kind === 'pick|') return isObj(v.r) && typeof v.k === 'string';
    if (kind === 'speakers:' || kind === 'music:' || kind === 'brackets:') return isObj(v.set);
    if (kind === 'tr:') return isObj(v.t);
    if (kind === 'ex:') return typeof v.text === 'string';
    if (kind === 'hshift:') return typeof v.entry === 'string' && Number.isFinite(v.ms);
    return true;
  };
  const pcOk = {
    discord: (v) => isObj(v) && typeof v.Enabled === 'boolean' && typeof v.AppId === 'string',
    drawing: (v) => isObj(v) && typeof v.Mode === 'string' && (v.Games == null || Array.isArray(v.Games)),
    uploads: (v) => Array.isArray(v) && v.every((u) => isObj(u) && typeof u.Track === 'string' && typeof u.Artist === 'string'),
  };

  // ---------- what's here now ----------
  /**
   * Everything a backup holds, from the storages as they are.
   *   local: { key: text } of the whole localStorage; days: { date: day } of the stats database;
   *   pictures: { id: picture } of the database of pictures in covers;
   *   pc: { discord, drawing, uploads } as the app's files have them (their text, or null).
   * Answers { data, skipped }: skipped counts what couldn't be read or looked like a key.
   * asIs: with what looks like a key too, for comparing with a backup: nothing here may count as missing for that.
   */
  function collect({ local, days = {}, pictures = {}, pc = {} }, asIs = false) {
    const data = { things: {}, plain: {}, lyrics: {}, days: {}, pictures: {}, pc: {} };
    let skipped = 0;
    const take = (box, key, v, ok, words) => {
      if (UNSAFE.has(key)) return;
      const lost = { n: 0 }, c = asIs ? v : v === undefined || secretText(key) ? undefined : clean(v, lost, words);
      skipped += lost.n;
      if (c === undefined || !ok(c)) skipped += lost.n ? 0 : 1; else box[key] = c;
    };
    for (const [key, text] of Object.entries(local)) {
      if (key.startsWith(LYRICS_PREFIX)) {
        const k = key.slice(LYRICS_PREFIX.length), l = lyricOf(k);
        if (!l) continue;
        const v = parse(text);
        take(data.lyrics, k, v, (x) => lyricOk(l.kind, x), true);
      } else if (key.startsWith(APP_PREFIX)) {
        const k = key.slice(APP_PREFIX.length), how = Object.hasOwn(THINGS, k) ? THINGS[k] : null;
        if (typeof how !== 'string') continue;
        const v = parse(text);
        if (v === null) continue; // (never chosen)
        take(data.things, k, v, (x) => THING_OK[how](x) && (how !== 'set' || setOk(k, x)));
      } else if (Object.hasOwn(PLAIN, key) && PLAIN[key] instanceof RegExp) take(data.plain, key, text, (x) => PLAIN[key].test(x));
    }
    for (const [date, day] of Object.entries(days)) take(data.days, date, day, (x) => DAY.test(date) && okDay(x));
    for (const id of picturesIn(data.things.covers)) if (Object.hasOwn(pictures, id)) { if (pictureOk(id, pictures[id])) data.pictures[id] = pictures[id]; else skipped++; }
    for (const k of Object.keys(PC)) if (pc[k] != null) { const v = typeof pc[k] === 'string' ? parse(pc[k]) : pc[k]; take(data.pc, k, v, pcOk[k]); }
    return { data, skipped };
  }

  /** What a backup holds, counted: for the file's first line and for showing it before a restore. */
  function count(data) {
    const songs = songsIn(data.lyrics), stats = data.things.stats || { songs: {}, days: {} };
    const has = (kind) => songs.filter((s) => s.has[kind]).length;
    const dates = [...new Set([...Object.keys(data.days), ...Object.keys(stats.days)])].sort();
    return {
      timings: songs.filter((s) => s.has['mytiming:'] || (s.has['yourwords:'] && s.has['yourwords:'].timed) || s.has['aiwords:']).length,
      checked: songs.filter((s) => confirmed(s.has)).length,
      words: has('yourwords:'), scores: has('review:'), picks: has('pick|'),
      marks: songs.filter((s) => s.has['speakers:'] || s.has['music:'] || s.has['brackets:'] || s.has['hshift:'] || s.has['joined:']).length,
      translations: Object.keys(data.lyrics).filter((k) => k.startsWith('tr:') && !data.lyrics[k].same).length,
      mixes: (data.things.mixes || []).filter(mixOk).length, links: (data.things.plLinks || []).filter(linkOk).length,
      covers: Object.keys(data.things.covers || {}).length, songs: Object.keys(stats.songs).length, days: dates.length, since: dates[0] || '',
      settings: Object.keys(data.things).filter((k) => THINGS[k] === 'set' || THINGS[k] === 'list').length + Object.keys(data.plain).length + ['discord', 'drawing'].filter((k) => data.pc[k]).length,
    };
  }
  /** How much work it holds, to tell a full backup from one of an emptied telnes. */
  const weight = (c) => (c ? ['timings', 'words', 'scores', 'picks', 'marks', 'mixes', 'links', 'covers', 'songs', 'days'].reduce((n, k) => n + (Number(c[k]) || 0), 0) : 0);

  // ---------- the file ----------
  // Two lines. The first says what it is and what the second has to be: how long, and its SHA-256, so a file
  // cut short or changed is noticed. The second is the backup itself, as JSON.
  const utf8 = (s) => new TextEncoder().encode(s);
  async function sha(bytes) {
    return [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  async function write(data, { version = '', kind = 'hand', now = Date.now() } = {}) {
    // (The names this telnes knows: one it knew and the file hasn't was never set. One it didn't know says nothing.)
    const body = JSON.stringify({ knows: { things: Object.keys(THINGS), lyrics: Object.keys(LYRICS), pc: Object.keys(PC) }, ...data });
    const bytes = utf8(body);
    const head = { telnes: 'backup', format: FORMAT, made: new Date(now).toISOString(), app: String(version), kind, counts: count(data), length: bytes.length, sha256: await sha(bytes) };
    return JSON.stringify(head) + '\n' + body + '\n';
  }

  /** The first line alone (for the list of copies): what it says, or null. */
  function readHead(line) {
    const h = parse(String(line).replace(/^\uFEFF/, '').trim());
    return isObj(h) && h.telnes === 'backup' && Number.isInteger(h.format) ? h : null;
  }

  /**
   * A backup file's text, read and checked: { ok: true, head, data, skipped } or { ok: false, why }:
   *   'foreign' not a telnes backup; 'newer' made by a newer telnes; 'damaged' cut short or changed.
   * Tolerant about what's inside: parts it doesn't know, or that aren't as they should be, are left out and counted.
   */
  async function read(text) {
    const t = String(text).replace(/^\uFEFF/, ''), cut = t.indexOf('\n');
    const head = readHead(cut < 0 ? t : t.slice(0, cut));
    if (!head) return { ok: false, why: /^\s*\{"telnes":"backup"/.test(t) ? 'damaged' : 'foreign' };
    if (head.format > FORMAT) return { ok: false, why: 'newer', head };
    if (head.format < 1 || cut < 0) return { ok: false, why: 'damaged', head };
    const bytes = utf8(t.slice(cut + 1).replace(/\r?\n$/, ''));
    if (bytes.length !== head.length || (await sha(bytes)) !== head.sha256) return { ok: false, why: 'damaged', head };
    const raw = parse(t.slice(cut + 1));
    if (!isObj(raw)) return { ok: false, why: 'damaged', head };
    const { data, skipped } = sift(raw);
    return { ok: true, head, data, skipped };
  }

  // The same sieve as collect's, for what a file says.
  function sift(raw) {
    const box = (k) => (isObj(raw[k]) ? raw[k] : {});
    const local = {};
    for (const [k, v] of Object.entries(box('things'))) if (!UNSAFE.has(k)) local[APP_PREFIX + k] = JSON.stringify(v);
    for (const [k, v] of Object.entries(box('lyrics'))) if (!UNSAFE.has(k)) local[LYRICS_PREFIX + k] = JSON.stringify(v);
    for (const [k, v] of Object.entries(box('plain'))) if (!UNSAFE.has(k)) local[k] = String(v);
    const got = collect({ local, days: box('days'), pictures: box('pictures'), pc: box('pc') });
    const size = (d) => ['things', 'plain', 'lyrics', 'days', 'pictures', 'pc'].reduce((n, k) => n + Object.keys(d[k]).length, 0);
    const all = ['things', 'plain', 'lyrics', 'days', 'pictures', 'pc'].reduce((n, k) => n + Object.keys(box(k)).length, 0);
    const knows = box('knows'), names = (k) => new Set(Array.isArray(knows[k]) ? knows[k].filter((x) => typeof x === 'string') : []);
    got.data.knows = { things: names('things'), lyrics: names('lyrics'), pc: names('pc') };
    return { data: got.data, skipped: all - size(got.data) };
  }

  // ---------- putting a song's lyrics together ----------
  function songsIn(lyrics) {
    const by = new Map();
    for (const [k, v] of Object.entries(lyrics)) {
      const l = lyricOf(k);
      if (!l || l.how === 'more') continue;
      if (!by.has(l.song)) by.set(l.song, { song: l.song, has: {} });
      by.get(l.song).has[l.kind] = v;
    }
    return [...by.values()];
  }
  const WORK = ['yourwords:', 'mytiming:', 'aiwords:'], GROUP = ['pick|', ...WORK, 'aioff:'], NOTES = ['review:', 'speakers:', 'music:', 'brackets:', 'hshift:', 'joined:'];
  // t-sync: the person said the timing is right.
  const confirmed = (has) => WORK.some((k) => has[k] && has[k].checked === true);
  const confirmedAt = (has) => Math.max(0, ...WORK.filter((k) => has[k] && has[k].checked === true).map((k) => time(has[k])));
  // How much of it was done by hand: 2 all or some lines, 1 timed by the AI, 0 not timed.
  function byHand(kind, e) {
    if (kind === 'mytiming:') return !/^made: ai$/m.test(e.file) || /^hand: \d/m.test(e.file) ? 2 : 1;
    if (kind === 'yourwords:') return e.hand && e.hand.length ? 2 : e.timed ? 1 : 0;
    return 1;
  }
  // The better of two for one song: a confirmed one before one that isn't, then (of the same words) the one
  // with work by hand, then the newer. The one here when nothing tells them apart.
  function better(kind, here, there) {
    if (!here || !there) return here || there;
    if (!!here.checked !== !!there.checked) return here.checked ? here : there;
    if (!here.checked && (kind !== 'yourwords:' || here.text === there.text)) {
      const h = byHand(kind, here), t = byHand(kind, there);
      if (h !== t) return h > t ? here : there;
    }
    return time(there) > time(here) ? there : here;
  }

  /**
   * One song's own lyrics and timing, from here and from the backup. They're decided together: what shows is
   * the pick, else the person's lyrics, else the timing (engine.ts, runLookup), so a pick or lyrics brought
   * back could hide a timing without touching it.
   * A t-sync song here stays as it is, except for a t-sync timing that's newer.
   */
  function mergeSong(here, there) {
    const out = {}, mine = confirmed(here), theirs = confirmed(there);
    const any = (has) => GROUP.some((k) => has[k]);
    if (!any(there)) return pickOf(here);
    if (!any(here)) return pickOf(there);
    for (const k of WORK) { const b = better(k, here[k], there[k]); if (b) out[k] = b; }
    // What shows goes by the side that has a confirmed one, else by what's here.
    const lead = theirs && !mine ? there : here;
    const pick = lead['pick|'] || (WORK.some((k) => here[k]) ? null : there['pick|']);
    if (pick) out['pick|'] = pick;
    if (here['aioff:'] || lead['aioff:']) out['aioff:'] = here['aioff:'] || lead['aioff:'];
    if (lead === here) {
      const kept = (k) => here[k] && (here[k].checked === true || byHand(k, here[k]) === 2);
      // Lyrics from the backup would show instead of the timing here: not over a confirmed one or one by hand.
      if (!here['yourwords:'] && out['yourwords:'] && !here['pick|'] && kept('mytiming:')) delete out['yourwords:'];
      // Nor lyrics or a timing over words the AI wrote and the person confirmed: those show only when there's nothing else.
      if (here['aiwords:'] && here['aiwords:'].checked === true) for (const k of ['yourwords:', 'mytiming:']) if (!here[k] && out[k] && !out[k].checked) delete out[k];
      // The AI's timing was deleted here since: it doesn't come back.
      const back = out['mytiming:'];
      if (!here['mytiming:'] && back && here['aioff:'] && !back.checked && byHand('mytiming:', back) === 1 && time(here['aioff:']) >= time(back)) delete out['mytiming:'];
    }
    return out;
  }
  const pickOf = (has) => Object.fromEntries(GROUP.filter((k) => has[k]).map((k) => [k, has[k]]));

  /** All lyrics together. back: as the backup has them; a song confirmed here gives way only to a confirmed one that isn't older. */
  function mergeLyrics(here, there, back, knows) {
    const out = {}, H = new Map(songsIn(here).map((s) => [s.song, s.has])), T = new Map(songsIn(there).map((s) => [s.song, s.has]));
    let guarded = 0;
    for (const song of new Set([...H.keys(), ...T.keys()])) {
      const h = H.get(song) || {}, t = T.get(song) || {};
      const guard = confirmed(h) && !(confirmed(t) && confirmedAt(t) >= confirmedAt(h));
      if (guard && GROUP.some((k) => t[k] && !same(t[k], h[k]))) guarded++;
      const own = back ? (guard ? pickOf(h) : pickOf(t)) : mergeSong(h, t);
      for (const k of GROUP) if (own[k]) out[k + song] = own[k];
      for (const k of NOTES) {
        const v = back && !guard && (t[k] || !knows || knows.lyrics.has(k)) ? t[k] : !h[k] || (t[k] && time(t[k]) > time(h[k])) ? t[k] || h[k] : h[k];
        if (v) out[k + song] = v;
      }
    }
    // Translations and explanations: nothing is lost by keeping one more, so they're only added or renewed.
    for (const box of [here, there]) for (const [k, v] of Object.entries(box)) {
      if (lyricOf(k).how !== 'more') continue;
      const had = out[k];
      if (!had || (had.same && !v.same) || (time(v) > time(had) && (!v.same || had.same) && (v.v || 0) >= (had.v || 0))) out[k] = v;
    }
    return { lyrics: out, guarded };
  }

  // ---------- the other things ----------
  const songId = (s) => (s.src === 'sp' ? 'sp\n' + s.album + '\n' + String(s.title).toLowerCase() : 'yt\n' + s.id);
  // Mixed playlists: the ones here with any song they lack, then the ones missing.
  function mergeMixes(here, there) {
    const out = here.map((m) => {
      const t = there.find((x) => mixOk(x) && x.id === m.id);
      if (!t || !mixOk(m)) return m;
      const has = new Set(m.songs.map(songId)), more = t.songs.filter((s) => !has.has(songId(s)));
      return more.length ? { ...m, songs: [...m.songs, ...more] } : m;
    });
    return [...out, ...there.filter((t) => mixOk(t) && !here.some((m) => isObj(m) && m.id === t.id))];
  }
  // A playlist's cover is kept under its plain id (covers.js), an older one under "VL" + id.
  const plainId = (k) => k.replace(/^VL/, '');
  const mergeMap = (here, there) => {
    const out = { ...here }, had = new Set(Object.keys(here).map(plainId));
    for (const [k, v] of Object.entries(there)) if (!UNSAFE.has(k) && !had.has(plainId(k))) out[k] = v;
    return out;
  };
  // A link between a YouTube Music and a Spotify playlist, without its memory of the last sync: compared with an
  // old one, songs added or removed since would look taken away, and the next sync could take them off the real
  // playlists. Without it, that sync only adds (plsync.js). Which songs are the same stays.
  const safeLink = (l) => {
    const m = isObj(l.mem) ? l.mem : {}, two = (x) => ({ yt: isObj(x) && Array.isArray(x.yt) ? x.yt : [], sp: isObj(x) && Array.isArray(x.sp) ? x.sp : [] });
    return { ...l, mem: { ...m, pairs: Array.isArray(m.pairs) ? m.pairs.filter((p) => Array.isArray(p) && p.length === 2) : [], last: null, lonely: two(m.lonely), ...(m.skipped ? { skipped: two(m.skipped) } : {}) }, synced: 0, undo: null };
  };
  function mergeLinks(here, there, back) {
    const good = there.filter(linkOk), is = (a, b) => a.yt.id === b.yt.id && a.sp.id === b.sp.id;
    if (back) return good.map((l) => here.find((h) => linkOk(h) && is(h, l)) || safeLink(l));
    // (A playlist is linked once: one linked with another playlist here stays with that.)
    return [...here, ...good.filter((l) => !here.some((h) => linkOk(h) && (h.yt.id === l.yt.id || h.sp.id === l.sp.id))).map(safeLink)];
  }
  const mergeHeard = (here, there) => {
    const out = { ...here };
    for (const [k, v] of Object.entries(there)) if (!UNSAFE.has(k) && Number.isFinite(v) && !(out[k] >= v)) out[k] = v;
    return out;
  };

  // ---------- listening stats ----------
  // Never added up: the same listening is often in both. Of each song on each day the larger count stands, and a
  // song's total is the sum of its days plus whatever was counted outside them (from before days were kept).
  const r1 = (n) => Math.round(n * 10) / 10;
  function daysOf(stats, days) {
    const out = {};
    for (const box of [days, stats.days]) for (const [date, day] of Object.entries(box)) if (DAY.test(date) && okDay(day)) out[date] = out[date] ? maxDay(out[date], day) : day;
    return out;
  }
  function maxDay(a, b) {
    const out = { ...a };
    // (The third, when it was last played that day, is only there when it's known: the later one stands.)
    for (const [id, x] of Object.entries(b)) if (!UNSAFE.has(id)) out[id] = out[id] ? [0, 1, 2].filter((i) => i < 2 || i in out[id] || i in x).map((i) => Math.max(out[id][i] ?? 0, x[i] ?? 0)) : x;
    return out;
  }
  function sums(days) {
    const by = new Map();
    for (const day of Object.values(days)) for (const [id, x] of Object.entries(day)) { const n = by.get(id) || [0, 0]; n[0] += x[0]; n[1] += x[1]; by.set(id, n); }
    return by;
  }
  function mergeStats(here, hereDays, there, thereDays) {
    const hd = daysOf(here, hereDays), td = daysOf(there, thereDays), days = { ...hd };
    for (const [date, day] of Object.entries(td)) days[date] = days[date] ? maxDay(days[date], day) : day;
    const hs = sums(hd), ts = sums(td), all = sums(days), songs = {};
    const left = (song, sum, i, k) => (song ? song[k] - ((sum || [0, 0])[i]) : -Infinity);
    for (const id of new Set([...Object.keys(here.songs), ...Object.keys(there.songs)])) {
      const h = here.songs[id], t = okSong(there.songs[id]) ? there.songs[id] : null;
      if (UNSAFE.has(id) || (!h && !t)) continue;
      if (!t || (h && !okSong(h))) { songs[id] = h; continue; }
      const n = all.get(id) || [0, 0], base = h || t;
      const song = { ...base, s: r1(n[0] + Math.max(left(h, hs.get(id), 0, 's'), left(t, ts.get(id), 0, 's'))), p: Math.round(n[1] + Math.max(left(h, hs.get(id), 1, 'p'), left(t, ts.get(id), 1, 'p'))) };
      // (A song whose cover and links were given up here gets them back; stats.js: slim.)
      if (h && !h.art && t.art) { song.art = t.art; if (Array.isArray(t.ar) && !(h.ar || []).some((a) => a && a.browseId)) song.ar = t.ar; }
      if (h && (h.k || t.k)) song.k = Math.max(h.k || 0, t.k || 0);
      songs[id] = song;
    }
    return { songs, days };
  }

  // ---------- the plan ----------
  /**
   * What a restore changes. now: as for collect, the storages as they are; file: from read; how: 'add' (what's
   * missing here) or 'back' (telnes as it was then); today: for tests.
   * Answers { local: { key: text or null }, days: { date: day or null }, pictures: { id: picture }, pc: { name: value }, said, fits }.
   */
  function plan(now, file, how = 'add', today = Date.now()) {
    const back = how === 'back', here = collect(now, true).data, there = file.data, knows = there.knows || { things: new Set(), lyrics: new Set(), pc: new Set() };
    const local = {}, days = {}, pictures = {}, pc = {};
    const said = { timings: 0, renewed: 0, scores: 0, marks: 0, translations: 0, mixes: 0, mixSongs: 0, links: 0, covers: 0, days: 0, settings: 0, gone: 0, guarded: 0, uploads: 0, unpicked: 0 };
    const put = (key, v, text = JSON.stringify(v)) => { if (now.local[key] !== text) local[key] = text; };

    // (Something here in a shape this telnes doesn't know isn't missing: "add" leaves it alone.)
    const odd = (box, k, key) => !back && here[box][k] === undefined && Object.hasOwn(now.local, key) && (box === 'plain' || parse(now.local[key]) != null);

    // lyrics
    const ly = mergeLyrics(here.lyrics, there.lyrics, back, there.knows);
    said.guarded = ly.guarded;
    for (const [k, v] of Object.entries(ly.lyrics)) {
      if (same(here.lyrics[k], v) || odd('lyrics', k, LYRICS_PREFIX + k)) continue;
      put(LYRICS_PREFIX + k, v);
      const { kind } = lyricOf(k), isNew = !here.lyrics[k];
      if (kind === 'mytiming:' || kind === 'yourwords:' || kind === 'aiwords:') said[isNew ? 'timings' : 'renewed']++;
      else if (kind === 'review:') said.scores++;
      else if (kind === 'tr:' || kind === 'ex:') said.translations++;
      else said.marks++;
    }
    // (Lyrics chosen here that would hide a timing marked as right in the backup: mergeSong.)
    if (!back) said.unpicked = Object.keys(here.lyrics).filter((k) => lyricOf(k).kind === 'pick|' && !same(here.lyrics[k], ly.lyrics[k])).length;
    for (const k of Object.keys(here.lyrics)) if (!ly.lyrics[k]) {
      local[LYRICS_PREFIX + k] = null;
      if (WORK.includes(lyricOf(k).kind)) said.gone++;
    }

    // things
    for (const [k, kind] of Object.entries(THINGS)) {
      if (typeof kind !== 'string' || kind === 'stats' || odd('things', k, APP_PREFIX + k)) continue;
      const h = here.things[k], t = there.things[k];
      if (t === undefined) {
        // (In "as it was", a thing that telnes knew and hadn't then goes back to that.)
        if (back && h !== undefined && knows.things.has(k)) { local[APP_PREFIX + k] = null; if (kind === 'set') said.settings++; else if (Array.isArray(h)) said.gone += kind === 'mixes' ? h.length : 0; }
        continue;
      }
      let v;
      if (kind === 'links') v = mergeLinks(h || [], t, back);
      else if (kind === 'mixes') v = back ? t.filter(mixOk) : mergeMixes(h || [], t);
      else if (back) v = t;
      else if (kind === 'set') v = h === undefined ? t : h;
      else if (kind === 'list') v = [...(h || []), ...t.filter((x) => !(h || []).some((y) => same(x, y)))];
      else if (kind === 'covers') v = mergeMap(h || {}, t);
      else if (kind === 'heard') v = mergeHeard(h || {}, t);
      else v = Math.max(h || 0, t);
      if (same(h, v) || (h === undefined && blank(v))) continue;
      put(APP_PREFIX + k, v);
      if (kind === 'set' || kind === 'list') said.settings++;
      else if (kind === 'mixes') {
        const had = new Map((h || []).map((m) => [m.id, m]));
        said.mixes += v.filter((m) => !had.has(m.id)).length;
        said.mixSongs += v.filter((m) => had.has(m.id)).reduce((n, m) => n + Math.max(0, m.songs.length - had.get(m.id).songs.length), 0);
        said.gone += (h || []).filter((m) => !v.some((x) => x.id === m.id)).length;
      } else if (kind === 'links') said.links += v.filter((l) => !(h || []).some((x) => same(x, l))).length;
      else if (kind === 'covers') said.covers += Object.keys(v).filter((x) => !same((h || {})[x], v[x])).length;
    }

    // The pictures those covers name and that aren't here. (One no cover names any more goes by itself: covers.js.)
    if (!odd('things', 'covers', APP_PREFIX + 'covers')) {
      const text = local[APP_PREFIX + 'covers'], covers = text === undefined ? here.things.covers : parse(text), had = now.pictures || {};
      for (const id of picturesIn(covers)) if (!Object.hasOwn(had, id) && Object.hasOwn(there.pictures || {}, id)) {
        pictures[id] = there.pictures[id];
        // (A cover that was here, but without its picture.)
        if (picturesIn(here.things.covers).has(id)) said.covers++;
      }
    }

    // plain settings
    for (const k of Object.keys(PLAIN)) {
      const t = there.plain[k], h = here.plain[k];
      if (t !== undefined && t !== h && (back || h === undefined) && !odd('plain', k, k)) { put(k, t, t); said.settings++; }
    }

    // stats
    const none = { songs: {}, days: {} }, hs = here.things.stats || none, ts = there.things.stats || none;
    if ((there.things.stats || Object.keys(there.days).length) && !odd('things', 'stats', APP_PREFIX + 'stats')) {
      const st = back ? { songs: Object.fromEntries(Object.entries(ts.songs).filter(([, s]) => okSong(s))), days: daysOf(ts, there.days) } : mergeStats(hs, here.days, ts, there.days);
      const cut = new Date(today - LOCAL_DAYS * 86400000).toLocaleDateString('sv'), mine = {}, had = daysOf(hs, here.days);
      for (const [date, day] of Object.entries(st.days)) {
        if (!same(had[date], day)) said.days++;
        // (Where stats.js looks for it: lately here, older in the database. An older one still here stays, it moves by itself.)
        if (date >= cut || (hs.days[date] && !here.days[date])) mine[date] = day;
        else if (!same(here.days[date], day)) days[date] = day;
      }
      for (const date of Object.keys(here.days)) if (!st.days[date] || mine[date]) days[date] = null;
      const v = { songs: st.songs, days: mine };
      if (!same(hs, v)) put(APP_PREFIX + 'stats', v);
    }

    // the app's files
    for (const k of Object.keys(PC)) {
      const t = there.pc[k], h = here.pc[k];
      if (t === undefined) continue;
      let v = k === 'uploads' ? mergeUploads(h || [], t) : back || h === undefined ? t : h;
      if (k === 'discord' && !back && h && !h.AppId && !h.Enabled) v = t; // (written, but never set up)
      if (same(h, v)) continue;
      pc[k] = v;
      if (k === 'uploads') said.uploads = v.length - (h || []).length; else said.settings++;
    }

    const fits = makeRoom(now.local, local);
    const changes = Object.keys(local).length + Object.keys(days).length + Object.keys(pictures).length + Object.keys(pc).length;
    return { local, days, pictures, pc, said, fits, changes };
  }
  // Uploads to LRCLIB: the same names and length are one entry (LrclibUploads.cs); the one with its number stays.
  function mergeUploads(here, there) {
    const id = (u) => plain([u.Track, u.Artist, u.Album || '', u.Duration].map((x) => (typeof x === 'string' ? x.trim().toLowerCase() : x)));
    const by = new Map(here.map((u) => [id(u), u]));
    for (const u of there) { const h = by.get(id(u)); if (!h || (h.Id == null && u.Id != null)) by.set(id(u), u); }
    return [...by.values()];
  }

  // Does it all fit? If not, lyrics found by looking them up make room (they're looked up again), the ones not
  // played for longest first. False when even that isn't enough.
  const cost = (k, v) => k.length + v.length;
  function makeRoom(all, changes, room = ROOM) {
    let used = 0, before = 0;
    for (const [k, v] of Object.entries(all)) before += cost(k, v);
    for (const [k, v] of Object.entries({ ...all, ...changes })) if (v != null) used += cost(k, v);
    if (used <= Math.max(room, before)) return true;
    const spare = Object.entries(all).filter(([k]) => k.startsWith(LYRICS_PREFIX) && !(k in changes) && !lyricOf(k.slice(LYRICS_PREFIX.length)))
      .map(([k, v]) => ({ k, n: cost(k, v), at: time(parse(v)) })).sort((a, b) => a.at - b.at);
    for (const s of spare) {
      if (used <= room) break;
      changes[s.k] = null;
      used -= s.n;
    }
    return used <= room;
  }

  /** What a plan would put back, to undo it: each thing it touches, as it is now. */
  function undoOf(p, now) {
    return {
      local: Object.fromEntries(Object.keys(p.local).map((k) => [k, Object.hasOwn(now.local, k) ? now.local[k] : null])),
      days: Object.fromEntries(Object.keys(p.days).map((k) => [k, Object.hasOwn(now.days, k) ? now.days[k] : null])),
      pictures: Object.fromEntries(Object.keys(p.pictures || {}).map((k) => [k, Object.hasOwn(now.pictures || {}, k) ? now.pictures[k] : null])),
      pc: Object.fromEntries(Object.keys(p.pc).map((k) => [k, now.pc && now.pc[k] != null ? now.pc[k] : null])),
    };
  }

  /**
   * Writes a plan (or an undo). env: { get(key), set(key, text), remove(key), readDays(), writeDays({ date: day or null }) },
   * and the same two for pictures. A database takes all days or none; then what goes is removed first, so there's room, and the rest is written and read back.
   */
  async function apply(p, env) {
    if (Object.keys(p.days).length) await env.writeDays(p.days);
    if (Object.keys(p.pictures || {}).length) await env.writePictures(p.pictures); // (before the covers that name them)
    const keys = Object.keys(p.local);
    keys.filter((k) => p.local[k] === null).forEach((k) => env.remove(k));
    // (The ones that shrink before the ones that grow, for the same reason.)
    const grows = (k) => p.local[k].length - (env.get(k) || '').length;
    keys.filter((k) => p.local[k] !== null).map((k) => [grows(k), k]).sort((a, b) => a[0] - b[0]).forEach(([, k]) => env.set(k, p.local[k]));
    await check(p, env);
  }
  async function check(p, env) {
    for (const [k, v] of Object.entries(p.local)) if (env.get(k) !== v) throw new Error('not written');
    if (Object.keys(p.days).length) {
      const days = await env.readDays();
      for (const [k, v] of Object.entries(p.days)) if (v === null ? days[k] !== undefined : !same(days[k], v)) throw new Error('day not written');
    }
    if (Object.keys(p.pictures || {}).length) {
      const pictures = await env.readPictures();
      for (const [k, v] of Object.entries(p.pictures)) if (v === null ? pictures[k] !== undefined : pictures[k] !== v) throw new Error('picture not written');
    }
  }
  /** Writes a plan; if any of it fails, puts back what was there. { ok, undone }. */
  async function applyOrUndo(p, undo, env) {
    try { await apply(p, env); return { ok: true }; }
    catch (e) {
      // (Everything touched goes first: with the old state only, there's room for it.)
      for (let i = 0; i < 3; i++) {
        try { Object.keys(undo.local).forEach((k) => env.remove(k)); await apply(undo, env); return { ok: false, undone: true, name: e && e.name }; } catch { /* again */ }
      }
      return { ok: false, undone: false, name: e && e.name };
    }
  }

  // ---------- the copies telnes makes itself ----------
  const KEEP = { auto: 5, before: 3 }, EVERY = 7 * 86400000;
  const madeAt = (c) => Date.parse((c.head && c.head.made) || '') || 0;
  /** Is it time for the weekly copy? One made with the clock set wrong, in days to come, says nothing: it neither
      stops them, nor has one made every few hours, which would push the good ones out within a day. */
  function due(copies, now = Date.now()) {
    const last = Math.max(0, ...copies.filter((c) => c.head && c.head.kind === 'auto').map(madeAt).filter((t) => t - now <= 86400000));
    return !last || now - last >= EVERY;
  }
  /**
   * The copies to delete after a new one: the oldest past the number kept, of each kind. Never the one that holds
   * the most: after a broken profile, copies of an empty telnes would push out the last good one.
   * A file that can't be read is left alone.
   */
  function toDrop(copies) {
    const good = copies.filter((c) => c.head), most = good.reduce((a, c) => (!a || weight(c.head.counts) > weight(a.head.counts) || (weight(c.head.counts) === weight(a.head.counts) && madeAt(c) > madeAt(a)) ? c : a), null);
    return Object.entries(KEEP).flatMap(([kind, n]) => good.filter((c) => c.head.kind === kind).sort((a, b) => madeAt(b) - madeAt(a)).slice(n)).filter((c) => c !== most).map((c) => c.name);
  }

  // ---------- the browser's storages ----------
  /** localStorage and the databases, as collect and apply want them. */
  function stores(ls = globalThis.localStorage, idb = globalThis.indexedDB) {
    const done = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    const box = (name, store) => {
      const within = async (mode, fn) => {
        const request = idb.open(name, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(store);
        const db = await done(request);
        try {
          const tx = db.transaction(store, mode), end = new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = tx.onabort = () => reject(tx.error || new Error(store)); });
          const out = await fn(tx.objectStore(store));
          await end;
          return out;
        } finally { db.close(); }
      };
      return {
        read: () => within('readonly', async (s) => { const [k, v] = await Promise.all([done(s.getAllKeys()), done(s.getAll())]); return Object.fromEntries(k.map((x, i) => [String(x), v[i]])); }),
        write: (what) => within('readwrite', async (s) => { for (const [k, v] of Object.entries(what)) if (v === null) s.delete(k); else s.put(v, k); }),
      };
    };
    const days = box('telnes-stats', 'days'), pictures = box('telnes-coverpictures', 'pictures');
    const env = {
      all() { const out = {}; for (let i = 0; i < ls.length; i++) { const k = ls.key(i); out[k] = ls.getItem(k); } return out; },
      get: (k) => ls.getItem(k), set: (k, v) => ls.setItem(k, v), remove: (k) => ls.removeItem(k),
      readDays: days.read, writeDays: days.write, readPictures: pictures.read, writePictures: pictures.write,
      now: async (pc = {}) => ({ local: env.all(), days: await env.readDays(), pictures: await env.readPictures(), pc }),
    };
    return env;
  }
  /** The same, on a copy in memory: what a test copy of telnes restores into, so nothing real changes. */
  function memory(now) {
    const local = new Map(Object.entries(now.local)), days = new Map(Object.entries(now.days || {})), pictures = new Map(Object.entries(now.pictures || {}));
    const env = {
      all: () => Object.fromEntries(local), get: (k) => (local.has(k) ? local.get(k) : null), set: (k, v) => { local.set(k, String(v)); }, remove: (k) => { local.delete(k); },
      readDays: async () => Object.fromEntries(days), writeDays: async (d) => { for (const [k, v] of Object.entries(d)) if (v === null) days.delete(k); else days.set(k, copy(v)); },
      readPictures: async () => Object.fromEntries(pictures), writePictures: async (d) => { for (const [k, v] of Object.entries(d)) if (v === null) pictures.delete(k); else pictures.set(k, v); },
      now: async (pc = {}) => ({ local: env.all(), days: await env.readDays(), pictures: await env.readPictures(), pc }),
    };
    return env;
  }

  return { FORMAT, ROOM, THINGS, LYRICS, PLAIN, PC, KEEP, collect, count, weight, write, read, readHead, plan, undoOf, apply, applyOrUndo, looksSecret, makeRoom, due, toDrop, stores, memory, mergeSong, mergeStats };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = BackupModel;
