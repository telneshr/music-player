'use strict';
// Copying a long playlist between YouTube Music and Spotify without asking for more than is needed (2026-12-24).
// pllink.js runs a copy; here is what makes it quick:
//   inGroups  adds (or takes away) songs many at a time, and says for each one whether it went through;
//   Known     finds a song on the other service among those telnes has seen on both, so it isn't searched for;
//   Found     what was found is kept on this PC, so a copy stopped halfway or made again goes on from there;
//   left      about how long the rest takes.
// The first part reaches nothing by itself (tests/plcopy.test.cjs).
const PlCopyModel = (() => {
  // ---------- many songs at a time ----------
  // YouTube Music takes a list of changes in one go: 25 songs take as long as one. One song it doesn't take
  // makes it refuse the whole group (then none of it is in: tried 2026-12-24), so a refused group is halved
  // until the bad one stands alone. Its "skip doubles" lets doubles in, so a song is only sent again when it's
  // certain that it isn't there: after no answer at all the playlist is read, and what isn't seen in it is left
  // for the next check. Being sure matters: a song taken for added that isn't there would look taken away
  // at the next check, and go from the other service too.
  const GROUP = 25, BETWEEN = 400, REST = 15000, SETTLE = 5000, LONE_MAX = 8;
  /**
   * Songs in, answers out in the same order: '' (done), or why not ('failed', 'busy', 'slow').
   *   send(songs)  answers { state: 'done', in: [ids] | null (all) }, or 'refused' (none of them went through),
   *                'busy' (slow down; none went through) or 'unknown' (no answer: some may have).
   *   read()       the ids there now (a Set), or null.
   *   settled(songs, count)  after each group: the ones that went through, and how many songs are dealt with.
   *   stopped()    the person pressed Stop: nothing more is sent, and the rest answers 'stopped'.
   */
  async function inGroups(songs, add, { send, read, wait, settled = () => {}, stopped = () => false, size = GROUP }) {
    const out = songs.map(() => null), todo = [];
    for (let i = 0; i < songs.length; i += size) todo.push(songs.slice(i, i + size).map((s, k) => i + k));
    let lone = [], silent = 0, rested = false, stop = '';
    const settle = (group, whyOf) => {
      group.forEach((i) => { out[i] = whyOf(songs[i]); });
      settled(group.filter((i) => !out[i]).map((i) => songs[i]), out.filter((x) => x !== null).length);
    };
    while (todo.length && !stop) {
      if (stopped()) { stop = 'stopped'; break; }
      const group = todo.shift(), r = await send(group.map((i) => songs[i]));
      if (r.state === 'done') {
        const there = r.in && r.in.slice();
        settle(group, (s) => { if (!there) return ''; const at = there.indexOf(s.id); if (at < 0) return 'failed'; there.splice(at, 1); return ''; });
        lone = []; silent = 0; rested = false;
      } else if (r.state === 'refused') {
        if (group.length > 1) { const half = Math.ceil(group.length / 2); todo.unshift(group.slice(0, half), group.slice(half)); } else {
          settle(group, () => 'failed');
          lone.push(group[0]);
          // (So many in a row aren't bad songs: nothing is taken now.)
          if (lone.length >= LONE_MAX) { stop = 'busy'; lone.forEach((i) => { out[i] = stop; }); }
        }
      } else if (r.state === 'busy') {
        if (rested) { settle(group, () => 'busy'); stop = 'busy'; } else { rested = true; todo.unshift(group); for (let t = 0; t < REST && !stopped(); t += 1000) await wait(1000); }
      } else {
        await wait(SETTLE); // (just after a change the playlist may still be read as it was)
        const now = await read();
        settle(group, (s) => (now && now.has(s.id) === add ? '' : 'slow'));
        silent = group.some((i) => !out[i]) ? 0 : silent + 1;
        if (silent >= 2) stop = 'slow';
      }
      if (todo.length && !stop) await wait(BETWEEN);
    }
    todo.flat().forEach((i) => { out[i] = stop; });
    return out;
  }

  // ---------- songs known on both services ----------
  // PlSync's own rule for a sure one, and both lengths known.
  const sameForSure = (a, b, sync) => a.dur > 0 && b.dur > 0 && sync.likeness(a, b) === 'sure';
  /** Songs of one service, to look for the other's in: { add(songs), find(song, not) }. `not(id)`: not that one. */
  function known(sync) {
    const byName = new Map(), ids = new Set();
    return {
      add(songs) {
        for (const s of songs || []) {
          const core = s && s.id && s.dur > 0 && !ids.has(s.id) && sync.coreTitle(s.title);
          if (!core) continue;
          ids.add(s.id);
          if (byName.has(core)) byName.get(core).push(s); else byName.set(core, [s]);
        }
      },
      find(song, not = () => false) {
        const same = (byName.get(sync.coreTitle(song.title)) || []).filter((c) => !not(c.id) && sameForSure(song, c, sync));
        return same.length ? sync.judge(song, same).song : null;
      },
    };
  }

  // ---------- what is kept of a search ----------
  // The answers that could be the song (none: it wasn't there). One that's sure stays long; the rest is asked
  // again after a day, as a song can come at any time.
  const SURE_MS = 180 * 86400000, OTHER_MS = 86400000, KEEP_MOST = 5;
  const slim = ({ id, title, artist, album, albumId, dur, art, video }) => ({ id, title, artist, album: album || '', ...(albumId ? { albumId } : {}), dur: dur || 0, ...(art ? { art } : {}), ...(video ? { video: true } : {}) });
  function worthKeeping(song, found, sync) {
    const of = (kind) => found.filter((c) => sync.likeness(song, c) === kind);
    const best = sync.judge(song, found).song;
    return [...new Set([best, ...of('sure'), ...of('unsure')].filter(Boolean))].slice(0, KEEP_MOST).map(slim);
  }
  // (Answers kept from older rules are asked for again, unless one of them is sure by today's.)
  const stillGood = (song, kept, sync, now) => !!kept && Array.isArray(kept.found) && (kept.rules === sync.RULES || kept.found.some((c) => sync.likeness(song, c) === 'sure'))
    && now - kept.at < (kept.found.some((c) => sync.likeness(song, c) === 'sure') ? SURE_MS : OTHER_MS);

  // ---------- how long the rest takes ----------
  /**
   * Milliseconds for `count` more, each as long as the ones so far took (`took`, ms), with a pause after each. `did`: how
   * many songs each of those dealt with, when one search can find several. 0 until three are done.
   */
  function left(took, count, pauseOf = () => 0, did = null) {
    if (took.length < 3 || count < 1) return 0;
    const mean = (list) => { const l = list.slice(-20); return l.reduce((a, b) => a + b, 0) / l.length; };
    const each = mean(took), more = Math.ceil(count / (did ? Math.max(1, mean(did)) : 1));
    let ms = 0;
    for (let i = 0; i < more; i++) ms += each + pauseOf(i);
    return ms;
  }
  /** "About 3 minutes left", or '' when it isn't worth saying. */
  function leftText(ms) {
    if (!(ms >= 8000)) return '';
    if (ms < 50000) return `About ${Math.ceil(ms / 10000) * 10} seconds left`;
    const m = Math.max(1, Math.round(ms / 60000));
    return m === 1 ? 'About a minute left' : `About ${m} minutes left`;
  }
  /**
   * About how long a whole copy to YouTube Music takes, before it starts (measured 2026-12-24): `unknown` is how many
   * searches it needs, `before` how many there were in the last half hour (after 30 they go slower).
   */
  function howLong(count, unknown, before = 0) {
    const looks = unknown * 1.25, soon = Math.min(looks, Math.max(0, 30 - before)); // (some need a second look)
    return count * 17 + soon * 600 + (looks - soon) * 1850 + addTime('yt', count);
  }
  /** How many searches these songs need: three or more of one artist (`by`) come together, but for one in ten. */
  function searches(songs, by) {
    const of = new Map();
    for (const s of songs) of.set(by(s), (of.get(by(s)) || 0) + 1);
    return [...of.values()].reduce((sum, n) => sum + (n < 3 ? n : 2 + Math.ceil((n - 1) / 10)), 0);
  }
  /** About how long adding or taking away `count` songs takes on `side`, before any of it is measured. */
  const addTime = (side, count) => (side === 'yt' ? Math.ceil(count / GROUP) * 1150 : count * 1500);
  return { howLong, searches, addTime, inGroups, sameForSure, known, slim, worthKeeping, stillGood, left, leftText, GROUP, SURE_MS, OTHER_MS };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = PlCopyModel;
else window.PlCopy = (() => {
  const M = PlCopyModel;
  // ---------- kept on this PC: names, ids and lengths ----------
  // 'yt:<Spotify id>' what was found on YouTube Music for a Spotify song, 'sp:<video id>' the other way round,
  // 'no:<video id>' a song YouTube Music didn't take into a playlist: not picked again for a month.
  const DB = 'telnes-plcopy', STORE = 'found', MOST = 6000, NO_MS = 30 * 86400000;
  const kept = new Map();
  let db = null;
  const ready = new Promise((resolve) => {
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
        if (!c) { tidy(); resolve(); return; }
        if (!kept.has(c.key)) kept.set(c.key, c.value);
        c.continue();
      };
    };
  });
  // (A test copy shares the real data folder: it keeps nothing.)
  const write = (fn) => { if (db && !testCopy) try { fn(db.transaction(STORE, 'readwrite').objectStore(STORE)); } catch { /* kept until telnes closes */ } };
  function put(key, value) { kept.set(key, value); write((s) => s.put(value, key)); }
  function drop(key) { if (kept.delete(key)) write((s) => s.delete(key)); }
  // The oldest go when there are too many.
  function tidy() {
    if (kept.size <= MOST) return;
    [...kept.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, kept.size - Math.round(MOST * 0.9)).forEach(([key]) => drop(key));
  }

  const Found = {
    ready,
    get(side, song) { const k = kept.get(side + ':' + song.id); return M.stillGood(song, k, PlSync, Date.now()) ? k.found : null; },
    keep(side, song, found) { put(side + ':' + song.id, { at: Date.now(), rules: PlSync.RULES, song: M.slim(song), found: M.worthKeeping(song, found, PlSync) }); tidy(); },
    /** YouTube Music didn't take this one: the song it stood for is looked for again, without it. */
    refused(song, twinOf) { put('no:' + song.id, { at: Date.now() }); if (twinOf) drop('yt:' + twinOf.id); },
    /** The songs of this service that were looked for on the other one. */
    askedFrom(side) { const key = side === 'yt' ? 'sp:' : 'yt:'; return [...kept.entries()].filter(([k, v]) => k.startsWith(key) && v.song).map(([, v]) => v.song); },
    isRefused(id) { const k = kept.get('no:' + id); return !!k && Date.now() - k.at < NO_MS; },
  };

  // ---------- where telnes has seen songs of either service ----------
  const ytSongOf = (i) => ({ id: i.id, title: i.title, artist: artistOfItem(i), album: (i.album && i.album.name) || '', dur: lengthIn(i.time) || lengthIn(i.subtitle) });
  const songsIn = (items) => items.filter((i) => i && i.id && !i.isVideo && !browseIdOf(i)).map(ytSongOf);
  /** The songs of a service kept on this PC: its playlists, the twins found for songs that were played, and copies made before. */
  async function seen(side) {
    await ready;
    const all = M.known(PlSync);
    all.add(Found.askedFrom(side).filter((s) => side === 'yt' || s.albumId));
    if (side === 'yt') {
      await Lists.ready;
      for (const [, list] of Lists.entries()) all.add(songsIn(list.shelves.flatMap((s) => s.items)));
      const twins = stored('ytTwins', null);
      all.add(songsIn(Object.values((twins && twins.songs) || {}).map((x) => x.item)));
    } else for (const list of await MainList.keptSpotify()) all.add(list.songs.filter((s) => s.albumId)); // (a song is added from its album)
    return all;
  }
  /**
   * Songs that were listened to on YouTube Music under the same name as these. Stats has no lengths: YouTube Music is
   * asked for those, 50 songs in one question (what's asked is their ids: it's no search).
   */
  const ASK = 50, EACH = 3, ASK_MOST = 1000;
  function listenedTo(songs) {
    const { nameOf, sameSong } = Stats, plain = MainListModel.plainTitle, byName = new Map();
    for (const [id, song] of Object.entries(Stats.songs())) {
      if (isSpotifyId(id) || !/^[\w-]{11}$/.test(id) || !song.t) continue;
      const x = { id, name: nameOf(song), s: song.s || 0 };
      if (byName.has(x.name.core)) byName.get(x.name.core).push(x); else byName.set(x.name.core, [x]);
    }
    return songs.map((s) => {
      const mine = nameOf({ t: plain(s.title), a: s.artist });
      return (byName.get(mine.core) || []).filter((x) => sameSong(mine, x.name)).sort((a, b) => b.s - a.s).slice(0, EACH).map((x) => x.id);
    });
  }
  async function heard(songs, wait, go) {
    const list = [...new Set(listenedTo(songs).flat())].slice(0, ASK_MOST), out = [];
    for (let i = 0; i < list.length && go(); i += ASK) {
      if (i) await wait(400);
      const m = await fetchData({ kind: 'songs', videoIds: list.slice(i, i + ASK) });
      if (!m.ok) break;
      out.push(...songsIn(m.shelves.flatMap((s) => s.items)));
    }
    return out;
  }
  /**
   * About how long copying these `songs` to YouTube Music takes: only the ones that telnes hasn't found before, seen or
   * heard have to be searched for. 0 when it isn't known which songs they are.
   */
  async function guess(songs, before = 0) {
    if (!songs || !songs.length) return 0;
    const there = await seen('yt'), rest = songs.filter((s) => !Found.get('yt', s) && !there.find(s)), had = listenedTo(rest);
    const by = (s) => foldName(String(s.artist).split(/\s*,\s*/)[0]);
    return M.howLong(songs.length, M.searches(rest.filter((s, i) => !had[i].length), by), before);
  }
  return { ...M, Found, seen, heard, guess };
})();
