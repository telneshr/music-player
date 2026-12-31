'use strict';

// "Play songs from your main playlist" (Settings > Playback, 2026-12-23; off until a playlist is picked). A single
// song clicked on Home, in Search, in Stats or in the history is looked for in the main playlist, then in the
// person's other playlists. Where it is in one, it starts at its place there, so songs they know come after it; where
// it's in none, it plays as before. The looking is done in what's kept on this PC and never waits: YouTube Music's
// playlists are kept by lists.js, mixed ones by mixes.js, and Spotify's here (their songs' names only).
const MainListModel = (() => {
  // Words in brackets or after " - " that don't make it another recording: such a part is left out. (What Stats
  // leaves out by itself, "Remastered 2011" or a guest, isn't repeated; anything else, "Live" or "Remix", stays and
  // keeps songs apart.)
  const PLAIN = /^(?:(?:the|official|original|hd|hq|4k|uhd|full|explicit|clean|album|single|radio|video|audio|music|lyrics?|visuali[sz]er|clip|version|edit|mix|mono|stereo|remaster(?:ed)?|bonus|track|spot|tekst|\d{4})(?:\s+|$))+$/i;
  // (A year alone is no plain part, and "(Mix)" may be anybody's.)
  const isPlain = (part) => { const p = part.trim(); return PLAIN.test(p) && !/^(?:\d{4}|mix|edit|version)$/i.test(p); };
  const plainTitle = (t) => String(t || '').replace(/\s*[([]([^()[\]]*)[)\]]/g, (whole, inside) => (isPlain(inside) ? '' : whole))
    .split(/\s+[-–—|]\s+/).filter((part, i) => !i || !isPlain(part)).join(' - ').trim();

  // How far apart two lengths may be: another edit of the song is still the song, and a video has more around it.
  const APART = 15, APART_VIDEO = 120;

  const ytId = (id) => 'y:' + id;
  const spTrack = (id) => 't:' + id;
  const spPlace = (album, title) => 'a:' + album + ':' + String(title).toLowerCase();

  /** `names`: { nameOf, sameSong } of stats.js and `isLive` of app.js. A song is { ids, twins, title, artist, album, dur, video }. */
  // ("Black Eyed Peas" are "The Black Eyed Peas".)
  const plainArtist = (a) => String(a || '').replace(/(^|[,&]\s*)the\s+(?=\S)/gi, '$1');
  const known = (song, names) => ({ ...song, name: names.nameOf({ t: plainTitle(song.title), a: plainArtist(song.artist) }), live: names.isLive(song.title, song.album) });
  /** A playlist ready to be looked through: { key, name, kind, songs } with where each id and each name stands. */
  function ready(list, names) {
    const byId = new Map(), byName = new Map();
    const songs = list.songs.map((s) => known(s, names));
    songs.forEach((s, i) => {
      s.ids.forEach((id) => { if (!byId.has(id)) byId.set(id, i); });
      byName.set(s.name.core, [...(byName.get(s.name.core) || []), i]);
    });
    return { ...list, songs, byId, byName };
  }
  // A guest named on one side only is another version ("Enemy" with JID and without), except where one artist is all that's
  // said of a song: "Right Round" by Flo Rida is "Right Round (feat. Kesha)". That goes for the song clicked and for a
  // video in the playlist, which is named after its channel; a song in a playlist has all its artists. And a song clicked
  // may leave the guest out beside two artists: "Can't Hold Us" by Macklemore & Ryan Lewis, with Ray Dalton on Spotify.
  const oneNamed = (s) => s.name.all.size === 1;
  const allIn = (a, b) => [...a.name.all].every((n) => b.name.all.has(n));
  const guestLeftOut = (song, inList) => !!song.name.core && song.name.core === inList.name.core && song.name.first === inList.name.first
    && (allIn(song, inList) || (!!inList.video && oneNamed(inList)));
  function same(a, b, names, loose) {
    if (a.live !== b.live || !(names.sameSong(a.name, b.name) || (loose && guestLeftOut(a, b)))) return false;
    return !a.dur || !b.dur || Math.abs(a.dur - b.dur) <= (a.video || b.video ? APART_VIDEO : APART);
  }
  // The very version clicked, or -1.
  const exactIn = (list, song) => { for (const id of song.ids) if (list.byId.has(id)) return list.byId.get(id); return -1; };
  // The same song as another version, the nearest in length first, a song before a video.
  function otherIn(list, song, names, loose) {
    for (const id of song.twins || []) if (list.byId.has(id)) return list.byId.get(id);
    const off = (s) => (s.dur && song.dur ? Math.abs(s.dur - song.dur) : APART) + (!s.video !== !song.video ? APART : 0);
    const hits = (list.byName.get(song.name.core) || []).filter((i) => same(song, list.songs[i], names, loose));
    return hits.length ? hits.reduce((best, i) => (off(list.songs[i]) < off(list.songs[best]) ? i : best)) : -1;
  }
  /**
   * Where a song is: { list, at }, or null. `groups` are looked through one after the other (see `order`): the main
   * playlist is one by itself, so it wins whichever version it has. Within one, a playlist with the very version clicked
   * goes before one with another version of it; else the first in order. Where only a guest's name says it may be another
   * song, last of all.
   */
  function find(clicked, groups, names) {
    const song = known(clicked, names);
    const inOne = (lists, look) => { for (const list of lists) { const at = look(list); if (at >= 0) return { list, at }; } return null; };
    const exact = (l) => exactIn(l, song), other = (l) => otherIn(l, song, names, false), loose = (l) => otherIn(l, song, names, true);
    for (const lists of groups) { const hit = inOne(lists, exact) || inOne(lists, other); if (hit) return hit; }
    return inOne(groups.flat(), loose);
  }
  /**
   * What is looked through, in order. Spotify's go last, unless songs play from Spotify first: then they go before the
   * others by themselves (any version there), and the main playlist's `partner`, the same playlist on Spotify, before it.
   */
  function order({ main, partner, yt, mix, sp }, spotifyFirst) {
    const groups = spotifyFirst ? [[partner], [main], sp, [...yt, ...mix]] : [[main], [...yt, ...mix, ...sp]];
    return groups.map((lists) => lists.filter(Boolean)).filter((lists) => lists.length);
  }
  /** How much of the longer of two playlists is in the other one: 1 when they hold the same songs. */
  function shared(a, b, names) {
    const most = Math.max(a.songs.length, b.songs.length);
    return most ? b.songs.filter((s) => exactIn(a, s) >= 0 || otherIn(a, s, names, true) >= 0).length / most : 0;
  }
  /**
   * With "Play songs from Spotify when it has them" on: a YouTube Music playlist linked with a Spotify one plays from
   * there, when the link knows the song's twin: { playlist, track, at }, or null.
   */
  function onSpotify(link, videoId, songs) {
    const pair = link && link.sp && ((link.mem || {}).pairs || []).find(([y]) => y === videoId);
    if (!pair) return null;
    const kept = songs ? songs.map((s) => s.id) : ((link.mem.last || {}).sp || []), at = kept.indexOf(pair[1]);
    // (Not there any more, as far as is known.)
    return songs && at < 0 ? null : { playlist: link.sp.id, track: pair[1], at: Math.max(0, at) };
  }
  return { plainTitle, ytId, spTrack, spPlace, ready, find, order, shared, onSpotify };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = MainListModel;
else window.MainList = (() => {
  const M = MainListModel;
  const MIN = 60000, HOUR = 60 * MIN;
  const bare = (id) => String(id || '').replace(/^VL/, '');
  const names = { nameOf: (s) => Stats.nameOf(s), sameSong: (a, b) => Stats.sameSong(a, b), isLive: (t, a) => isLiveOne(t, a) };

  // ---------- the choice: { key: 'yt:<id>', 'sp:<id>' or 'mix:<id>', name }, or null ----------
  let choice = stored('mainList', null);
  if (!choice || typeof choice.key !== 'string') choice = null;
  const spOn = () => $('spotifyOn').checked;
  const spReady = () => spOn() && !SpotifyRest.on; // (not while it doesn't start songs: spotifyrest.js)

  // ---------- Spotify's playlists, kept ----------
  // Only what's needed to find a song and start it: ids, names and lengths, by playlist.
  const DB = 'telnes-mainlist', STORE = 'spotify';
  const spotify = new Map(); // playlist id -> { at, songs: [{ id, title, artist, albumId, dur }] }
  let db = null;
  const loaded = new Promise((resolve) => {
    let open;
    try { open = indexedDB.open(DB, 1); } catch { resolve(); return; }
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = open.onblocked = () => resolve();
    open.onsuccess = () => {
      db = open.result;
      const cursor = db.transaction(STORE).objectStore(STORE).openCursor();
      cursor.onerror = () => resolve();
      cursor.onsuccess = () => {
        const c = cursor.result;
        if (!c) { resolve(); return; }
        if (!spotify.has(c.key)) spotify.set(c.key, c.value);
        c.continue();
      };
    };
  });
  const write = (fn) => { if (db && !testCopy) try { fn(db.transaction(STORE, 'readwrite').objectStore(STORE)); } catch { /* only kept until telnes closes */ } };
  /** A Spotify playlist was read, for its page, a row on Home or from here (pllink.js: homeSongs). */
  function keep(id, songs) {
    if (!Array.isArray(songs)) return;
    noteSpotifyCounts(new Map([[id, songs.filter((x) => x.id && x.title).length]]));
    if (!choice) return;
    const entry = { at: Date.now(), songs: songs.filter((x) => x.id && x.title).map((x) => ({ id: x.id, title: x.title, artist: x.artist || '', albumId: x.albumId || '', dur: x.dur || 0 })) };
    spotify.set(id, entry);
    write((s) => s.put(entry, id));
    showStatus();
  }

  // ---------- the playlists as they're looked through ----------
  const made = new Map(); // key -> { of, name, list }: made again only when what's kept of it is another
  function listOf(key, name, of, songs) {
    const had = made.get(key);
    if (had && had.of === of && had.name === name) return had.list;
    const list = M.ready({ key, name, songs: songs() }, names);
    made.set(key, { of, name, list });
    return list;
  }
  const watchOf = (i) => (i.play && i.play.watchEndpoint) || (i.endpoint && i.endpoint.watchEndpoint) || null;
  const songOfItem = (i) => ({ ids: [M.ytId(i.id)], title: i.title, artist: artistOfItem(i), album: (i.album && i.album.name) || '', dur: lengthIn(i.time) || lengthIn(i.subtitle), video: !!i.isVideo });
  function ytList(id, name) {
    // (Liked songs are kept under two names, the same list: the newer one.)
    const kept = ['browse:VL' + id, ...(id === 'LM' ? ['liked'] : [])].map((key) => Lists.get(key)).filter(Boolean).sort((x, y) => y.at - x.at)[0];
    if (!kept) return null;
    return listOf('yt:' + id, name, kept, () => kept.shelves.flatMap((s) => s.items)
      .filter((i) => i.id && !browseIdOf(i) && watchOf(i) && (!watchOf(i).playlistId || watchOf(i).playlistId === id))
      .map((i) => ({ ...songOfItem(i), play: watchOf(i).playlistId ? { watchEndpoint: watchOf(i) } : { watchEndpoint: { ...watchOf(i), playlistId: id } } })));
  }
  function spList(id, name) {
    const kept = spotify.get(id);
    return kept && listOf('sp:' + id, name, kept, () => kept.songs.map((x) => ({ ids: [M.spTrack(x.id), ...(x.albumId ? [M.spPlace(x.albumId, x.title)] : [])], title: x.title, artist: x.artist, dur: x.dur, track: x.id })));
  }
  const mixList = (m) => M.ready({ key: 'mix:' + m.id, name: m.name, songs: m.songs.map((e) => ({
    ids: e.src === 'sp' ? [M.spPlace(e.album, e.title), ...(e.track ? [M.spTrack(e.track)] : []), ...(e.yt ? [M.ytId(e.yt)] : [])] : [M.ytId(e.id)],
    title: e.title, artist: e.artist, dur: e.dur || 0,
  })) }, names);

  const ytShown = () => railItems.filter((i) => /^VL/.test(browseIdOf(i)));
  // ("Episodes for later" holds podcasts, no songs.)
  const ytOthers = () => ytShown().filter((i) => !isHidden(i) && browseIdOf(i) !== 'VLSE').map((i) => ({ id: bare(browseIdOf(i)), name: i.title }));
  const spOthers = () => spotifyHomeLists().filter((p) => !isSpotifyDj(p.id));
  function mainList() {
    if (!choice) return null;
    const at = choice.key.indexOf(':'), kind = choice.key.slice(0, at), id = choice.key.slice(at + 1);
    if (kind === 'yt') return ytList(id, choice.name);
    if (kind === 'sp') return spOn() ? spList(id, choice.name) : null;
    const m = Mixes.list().find((x) => x.id === id);
    return m ? mixList(m) : null;
  }
  function groups() {
    const but = (l) => l && l.key !== choice.key, main = choice.key.startsWith('sp:') && !spReady() ? null : mainList();
    return M.order({
      main, partner: partnerOf(main),
      yt: ytOthers().map((p) => ytList(p.id, p.name)).filter(but),
      mix: Mixes.list().map(mixList).filter(but),
      sp: spReady() ? spOthers().map((p) => spList(p.id, p.name)).filter(but) : [],
    }, spotifyFirstOn());
  }
  // The same playlist on Spotify, for one on YouTube Music while songs play from Spotify first: the one it's linked with,
  // else one that holds the same songs (half of them, or a third under the same name).
  const linkOf = (id) => { const l = stored('plLinks', []).find((x) => x.yt && x.yt.id === id); return l && l.sp ? l : null; };
  const sameName = (a, b) => foldName(a) === foldName(b);
  const partners = new Map(); // YouTube Music playlist + Spotify playlist -> { a, b, much }: worked out again when either changed
  function partnerOf(list) {
    if (!list || !list.key.startsWith('yt:') || !spotifyFirstOn()) return null;
    const link = linkOf(list.key.slice(3));
    if (link) return spList(link.sp.id, link.sp.name || list.name);
    let best = null, most = 0;
    for (const p of spOthers()) {
      const there = spList(p.id, p.name), key = list.key + there?.key;
      if (!there) continue;
      let had = partners.get(key);
      if (!had || had.a !== list || had.b !== there) partners.set(key, had = { a: list, b: there, much: M.shared(list, there, names) });
      if (had.much >= (sameName(p.name, list.name) ? 1 / 3 : 1 / 2) && had.much > most) { best = there; most = had.much; }
    }
    return best;
  }
  // The one to read first for it: known before its songs are.
  function partnerId() {
    const id = mainId('yt');
    if (!id || !spotifyFirstOn()) return '';
    const link = linkOf(id), named = !link && spOthers().find((p) => sameName(p.name, choice.name));
    return link ? link.sp.id : named ? named.id : '';
  }
  const spotifyFirstOn = () => spReady() && !!stored('spotifyFirst', false);

  // ---------- a song clicked ----------
  // A song in a playlist, an album or an artist's page has its own list already: only these screens count, and the
  // list under the search box, which opens over any of them.
  const SCREENS = ['home', 'search', 'stats', 'library'];
  let inSearch = false, bypass = false;
  function fromSearch(run) { inSearch = true; try { run(); } finally { inSearch = false; } }
  /** What `run` plays isn't looked for (a whole album, played by its first song). */
  function asIs(run) { const was = bypass; bypass = true; try { run(); } finally { bypass = was; } }
  const alone = () => !bypass && !offline && (inSearch || SCREENS.includes(current));
  const counts = () => !!choice && alone();
  /** A song clicked by itself, and not in a row of a playlist's songs (songradio.js asks, with a main playlist or without). */
  const single = (x) => alone() && !(x && (x.list || ownRow(x)));

  /** A song in a row with the songs of a playlist of theirs, which plays from that playlist by itself: { id, name }. Radios
   *  and the like don't count, nor what Search finds. */
  function ownRow(item) {
    const from = (watchOf(item) || {}).playlistId;
    if (!from || inSearch || current === 'search') return null;
    const theirs = railItems.find((i) => bare(browseIdOf(i)) === from);
    return theirs ? { id: from, name: theirs.title } : from === 'LM' ? { id: from, name: 'Liked songs' } : null;
  }
  /** A song of YouTube Music's: true when it plays from a playlist. `again` plays it as before. */
  function takesItem(item, again) {
    if (!counts() || !item.id || !item.title || browseIdOf(item)) return false;
    const own = ownRow(item);
    if (own) {
      if (current !== 'home' || !spotifyFirstOn()) return false;
      // (Else it would play from Spotify, with the rest of its album after it: from the same playlist there, or here.)
      const there = partnerOf(ytList(own.id, own.name));
      if (there && start(songOfItem(item), again, [[there]])) return true;
      dropSpotifyAsk();
      send('play', 0, JSON.stringify({ watchEndpoint: watchOf(item) }));
      says(own.name);
      return true;
    }
    return start(songOfItem(item), again);
  }
  /** A song of Spotify's: { id, albumId, title, artist, list, at } (`list`: the playlist whose row on Home it's in). */
  function takesSpotify(x, again) {
    if (!counts() || !spReady()) return false;
    if (x.list) { playSpotify(x.list, x.id, x.at || 0, x.listName || '', x.title, again); return true; }
    if (!x.title) return false;
    const twin = x.albumId ? keptTwin(`sp:${x.albumId}:${x.title}`) : null;
    return start({
      ids: [...(x.id ? [M.spTrack(x.id)] : []), ...(x.albumId ? [M.spPlace(x.albumId, x.title)] : [])],
      twins: twin && twin.item ? [M.ytId(twin.item.id)] : [], title: x.title, artist: x.artist || '', dur: x.dur || 0,
    }, again);
  }
  function start(song, again, where) {
    let hit = null;
    // (Whatever goes wrong in here, the song still plays.)
    try { hit = M.find(song, where || groups(), names); } catch (e) { console.warn('main playlist', e); }
    if (!hit) return false;
    play(hit, again);
    freshen();
    return true;
  }
  function play({ list, at }, again) {
    const cut = list.key.indexOf(':'), kind = list.key.slice(0, cut), id = list.key.slice(cut + 1), song = list.songs[at];
    if (kind === 'sp') { playSpotify(id, song.track, at, list.name, song.title, again); return; }
    if (kind === 'yt' && spotifyFirstOn()) {
      const link = linkOf(id), kept = link && spotify.get(link.sp.id);
      const there = M.onSpotify(link, song.ids[0].slice(2), kept && kept.songs);
      if (there) { playSpotify(there.playlist, there.track, there.at, link.sp.name || list.name, song.title, again); return; }
    }
    dropSpotifyAsk(); // (a song clicked before this one may still be looked for on Spotify)
    if (kind === 'mix') Mixes.play(id, at); else send('play', 0, JSON.stringify(song.play));
    says(list.name);
  }
  const says = (name) => { if (name) toast(`Playing from ${name}`); };

  // From a Spotify playlist. When Spotify doesn't start it there, or doesn't answer, the song plays as before.
  const ANSWER_MS = 25000; // (as long as Spotify's page takes at most: app.js, onSpotifyFound)
  let waiting = null, sending = false, there = null;
  // The song itself on Spotify, as the playlist kept here has it: { album, track, title, dur }, or null.
  const placeOf = (playlist, track) => { const s = track && (spotify.get(playlist)?.songs || []).find((x) => x.id === track); return s && s.albumId ? { album: s.albumId, track, title: s.title, dur: s.dur } : null; };
  function playSpotify(playlist, track, at, name, title, again) {
    dropSpotifyAsk();
    Mixes.onPlayAsked();
    drop();
    waiting = { playlist, track, name, title, again, timer: setTimeout(() => fallBack('noAnswer'), ANSWER_MS) };
    sending = true;
    try { send('spotifyPlayList', 0, JSON.stringify({ playlist, track, at, quick: true })); } finally { sending = false; }
  }
  function drop() { if (waiting) clearTimeout(waiting.timer); waiting = null; }
  // (Not tried there a second time when nothing sounded, only slower: it plays from YouTube Music.)
  function fallBack(why) {
    const w = waiting;
    drop();
    if (!w) return;
    // (It plays after all, only the answer was late: not a second time on top of it.)
    if (state.source === 'spotify' && state.playing && coreTitle(state.title || '') === coreTitle(w.title)) return;
    SpotifyRest.failed(why);
    send('uiProblem', 0, `spotify did not start a song from its playlist: ${why || 'no'}`);
    // (Only its row wasn't found: the song is still played there, by its own place. app.js: spotifyFirst)
    there = why === 'notFound' ? placeOf(w.playlist, w.track) : null;
    try { asIs(w.again); } finally { there = null; }
    if (spotifyAsk && spotifyAsk.playing) toast(w.name ? `Couldn't start it from ${w.name}. Trying the song by itself…` : 'Couldn\'t start it from its playlist. Trying the song by itself…');
    else if (SpotifyRest.on) toast(SpotifyRest.SAYS); else toast(w.name ? `Couldn't start it from ${w.name}` : 'Couldn\'t start it from its playlist');
  }
  /** Spotify's answer: true when it was about a song started here. */
  function onPlayed(m) {
    if (!waiting || !m.list || m.list !== waiting.playlist) return false;
    if (!m.ok) { fallBack(m.why); return true; }
    const { name, title } = waiting;
    drop();
    if (m.why === 'otherList') toast(SpPageModel.says(m, title)); else says(name);
    return true;
  }
  // Something else was asked for meanwhile: the song waited for isn't started after all (app.js: send).
  const PLAYS = ['play', 'spotifyPlay', 'spotifyPlayList', 'spotifyDj', 'spotifyFind', 'jump', 'jumpAuto', 'next', 'prev', 'toggle'];
  let askedAt = 0;
  function onSend(cmd) {
    if (!PLAYS.includes(cmd)) return;
    askedAt = Date.now();
    if (!sending) drop();
  }

  // ---------- keeping them fresh, quietly ----------
  // YouTube Music's are read when telnes starts (app.js: loadRailLists); here the main one, hidden or not, and while
  // telnes stays open one of the others now and then. Of Spotify's, reading one can turn its hidden page to that
  // playlist: one at a time, minutes apart, never around a song being started, nor with that page on screen.
  const TICK = MIN, MAIN_STALE = HOUR, OTHER_STALE = 12 * HOUR, SP_OTHER_STALE = 24 * HOUR, SP_APART = 3 * MIN, SP_AGAIN = 3 * HOUR, QUIET = 45000;
  const tried = new Map(); // Spotify playlist id -> when it was last tried
  let reading = '', readAt = 0, failed = false, ytFailed = false;
  async function readSpotify(id) {
    if (reading) return;
    reading = id;
    readAt = Date.now();
    tried.set(id, readAt);
    showStatus();
    let r = null;
    try { r = await PlLink.homeSongs(id); } catch { /* (tried again later) */ }
    reading = '';
    readAt = Date.now();
    // (Spotify's page went on to something else meanwhile, a song looked for there: soon again, no failure.)
    const cut = !!r && !r.ok && (r.why === 'moved' || r.why === 'replaced');
    if (cut) tried.delete(id);
    if (id === (mainId('sp') || partnerId())) { failed = !(r && r.ok) && !cut; if (cut) readAt = 0; }
    showStatus();
  }
  const refreshYt = (id, maxAge) => Lists.refresh('browse:VL' + id, { kind: 'browse', browseId: 'VL' + id }, { maxAge, listener: () => ytRead(id, true), failed: () => ytRead(id, false) });
  const ytRead = (id, ok) => { if (id === mainId('yt')) ytFailed = !ok; showStatus(); };
  const mainId = (kind) => (choice && choice.key.startsWith(kind + ':') ? choice.key.slice(kind.length + 1) : '');
  const age = (kept) => (kept ? Date.now() - kept.at : Infinity);
  // The main playlist, after a song was found or it was picked.
  function freshen(maxAge = MAIN_STALE) {
    const yt = mainId('yt'), sp = mainId('sp') || partnerId();
    if (yt) refreshYt(yt, maxAge);
    if (sp && spOn() && age(spotify.get(sp)) > maxAge && Date.now() - askedAt > QUIET) readSpotify(sp);
  }
  let ytTurnAt = Date.now();
  // Renamed on YouTube Music, Spotify or here since it was picked: its name follows.
  function nameNow() {
    const now = choice && [...ytShown().map((i) => ['yt:' + bare(browseIdOf(i)), i.title]), ...spOthers().map((p) => ['sp:' + p.id, p.name]), ...Mixes.list().map((m) => ['mix:' + m.id, m.name])]
      .find(([key, name]) => key === choice.key && name);
    if (now && now[1] !== choice.name) { choice = { ...choice, name: now[1] }; store('mainList', choice); }
  }
  function tick() {
    if (!choice) return;
    nameNow();
    warm();
    if (offline || !lastStateSeen.signedIn) return;
    const yt = mainId('yt'), sp = mainId('sp') || partnerId(), now = Date.now();
    if (yt) refreshYt(yt, MAIN_STALE);
    if (now - ytTurnAt > 5 * MIN) {
      ytTurnAt = now;
      const old = ytOthers().find((p) => age(Lists.get('browse:VL' + p.id)) > OTHER_STALE);
      if (old) refreshYt(old.id, OTHER_STALE);
    }
    if (!spOn() || reading || document.hidden || spotifyAsk || waiting || now - askedAt < QUIET || now - readAt < SP_APART) return;
    const due = (id, stale) => age(spotify.get(id)) > stale && now - (tried.get(id) || 0) > (spotify.has(id) ? SP_AGAIN : 20 * MIN);
    const next = sp && due(sp, MAIN_STALE * 6) ? sp : (spOthers().find((p) => due(p.id, SP_OTHER_STALE)) || {}).id;
    if (next) readSpotify(next);
  }
  // Playlists that are gone from the person's library aren't kept (nor looked through: see spOthers).
  function tidy() {
    const there = new Set(spotifyHomeLists().map((p) => p.id));
    if (!there.size) return;
    for (const id of spotify.keys()) if (!there.has(id) && id !== mainId('sp')) { spotify.delete(id); write((s) => s.delete(id)); }
  }

  // ---------- the setting ----------
  const box = $('mainList');
  function options() {
    const yt = ytShown().filter((i) => browseIdOf(i) !== 'VLSE').map((i) => ['yt:' + bare(browseIdOf(i)), i.title, Downloads.songsIn(i.subtitle)]);
    const groups = [
      ['YouTube Music', yt],
      ['Spotify', spOn() ? spOthers().map((p) => ['sp:' + p.id, p.name, p.count]) : []],
      ['Mixed playlists', Mixes.list().map((m) => ['mix:' + m.id, m.name, m.songs.length])],
    ].filter(([, list]) => list.length);
    // (The one picked stays in the list, though its playlists aren't here yet, or Spotify is off.)
    if (choice && !groups.some(([, list]) => list.some(([key]) => key === choice.key))) groups.unshift(['Picked before', [[choice.key, choice.name]]]);
    return groups;
  }
  let filled = '';
  function showSetting() {
    nameNow();
    const groups = options(), sig = JSON.stringify(groups);
    if (sig !== filled) {
      filled = sig;
      const off = make('option', '', 'Off');
      off.value = '';
      box.replaceChildren(off, ...groups.map(([label, list]) => {
        const g = make('optgroup');
        g.label = label;
        // (Two of one name are told apart by how many songs they have.)
        const again = (name) => list.filter((x) => x[1] === name).length > 1;
        g.append(...list.map(([key, name, count]) => { const o = make('option', '', again(name) && count ? `${name} (${I18N.tr(songsText(count))})` : name); o.value = key; return o; }));
        return g;
      }));
    }
    box.value = choice ? choice.key : '';
    showStatus();
  }
  function statusNow() {
    if (!choice) return '';
    const sp = mainId('sp');
    if (sp && !spOn()) return 'Spotify is off, so only your other playlists are looked through.';
    const list = mainList(), there = partnerOf(list);
    if (there) return `${list.songs.length} songs ready on YouTube Music, ${there.songs.length} on Spotify`;
    // (Where it is, as many have the same playlist on both.)
    if (list) return (list.songs.length === 1 ? '1 song ready' : `${list.songs.length} songs ready`) + (sp ? ' on Spotify' : mainId('yt') ? ' on YouTube Music' : '');
    if (offline) return 'You\'re offline. Its songs are read when you\'re back.';
    if (choice.key.startsWith('mix:')) return 'This playlist isn\'t there any more. Pick another one.';
    return (sp ? failed && reading !== sp : ytFailed) ? 'Its songs couldn\'t be read. telnes tries again later.' : 'Reading its songs…';
  }
  function showStatus() { if (current === 'settings') setText($('mainListSays'), statusNow()); }
  box.addEventListener('change', () => {
    // (Its name as it is, not as the list shows it: that may be translated.)
    const picked = options().flatMap(([, list]) => list).find(([key]) => key === box.value);
    choice = picked ? { key: picked[0], name: picked[1] } : null;
    failed = ytFailed = false;
    store('mainList', choice);
    showStatus();
    askedAt = 0;
    if (choice && !offline) freshen(10 * MIN);
    warm();
  });

  // (Made ready ahead, one playlist at a time between other things, so the first click finds them.)
  const idle = () => {
    if (!choice) return;
    const jobs = [() => partnerOf(mainList()), ...ytOthers().map((p) => () => ytList(p.id, p.name)), ...(spOn() ? spOthers().map((p) => () => spList(p.id, p.name)) : []), mainList];
    const next = () => { const job = jobs.shift(); if (!job) return; job(); requestIdleCallback(next, { timeout: 5000 }); };
    next();
  };
  const warm = () => requestIdleCallback(idle, { timeout: 5000 });
  loaded.then(() => { showStatus(); setTimeout(warm, 5000); setTimeout(tidy, 5 * MIN); });
  setInterval(tick, TICK);
  /** Spotify's playlists as they're kept here, for a copy to find its songs in (plcopy.js). */
  /** How many songs each of them has: playlist id -> number. */
  const countsKept = async () => { await loaded; return new Map([...spotify].map(([id, l]) => [id, l.songs.length])); };
  const keptSpotify = async () => { await loaded; return [...spotify.values()]; };
  /** The songs of one of them, or null. */
  const songsKept = async (id) => { await loaded; const l = spotify.get(id); return l ? l.songs : null; };
  return { takesItem, takesSpotify, single, fromSearch, asIs, onPlayed, onSend, keep, countsKept, get there() { return there; }, keptSpotify, songsKept, showSetting, get choice() { return choice; } };
})();
