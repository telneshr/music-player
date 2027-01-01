'use strict';

// Top artists show the artist's own picture (from their YouTube Music page), not their most played
// album's cover. Kept for 30 days; asked one at a time, only for the artists shown.
const ARTIST_PIC_DAYS = 30;
function artistPics() {
  try { return JSON.parse(localStorage.getItem('artistPics') || '{}') || {}; } catch { return {}; }
}
let artistPicsAsking = false;
async function fetchArtistPics(top, list) {
  if (artistPicsAsking) return;
  artistPicsAsking = true;
  try {
    const pics = artistPics(), now = Date.now();
    for (let i = 0; i < top.length; i++) {
      const a = top[i], had = a.browseId && pics[a.browseId];
      if (!a.browseId || (had && now - had.at < ARTIST_PIC_DAYS * 864e5)) continue;
      const m = await fetchData({ kind: 'browse', browseId: a.browseId });
      if (!m || !m.ok) continue; // (no answer isn't "no picture", which is kept for 30 days: asked again next time)
      const art = m && m.header && safeArt(m.header.art);
      pics[a.browseId] = { art: art || '', at: now };
      localStorage.setItem('artistPics', JSON.stringify(pics));
      const img = art && list.isConnected && list.children[i] && list.children[i].querySelector('.thumb');
      if (img) setCover(img, art, 120);
    }
  } finally { artistPicsAsking = false; }
}

// What you listened to, counted here and kept only in this app's storage on this PC.
const Stats = (() => {
  // The last 90 days are kept here; older days move to an IndexedDB database (see archive) and are never
  // deleted. Songs are never deleted either: past MAX_SONGS the least heard give up their cover and artist
  // links, which are most of their size, and get them back when heard again. (localStorage is small and
  // shared with the lyrics: two years of days alone are about 2 million characters.)
  const MAX_SONGS = 3000, LOCAL_DAYS = 90, SAVE_EVERY = 30000;
  const empty = () => ({ songs: {}, days: {} });
  let data = stored('stats', null) || empty();
  let on = stored('statsOn', true);
  let period = 7;
  let lastId = '', lastPos = 0, lastDur = 0, lastAt = 0, session = 0, counted = false, savedAt = 0, dirty = false;

  const dayKey = (d = new Date()) => d.toLocaleDateString('sv');
  // A day keeps, for each song, [seconds heard, plays, when it was last played]: the last one in seconds since that
  // midnight, and only since 2026-12-31. One that was only begun, or played before then, has no such time.
  const clockNow = (d = new Date()) => d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();

  // (Songs heard in the days kept here stay whole: they're on Home and in the views.)
  function slim(max) {
    const full = Object.keys(data.songs).filter((id) => 'art' in data.songs[id]);
    if (full.length <= max) return;
    const lately = new Set(Object.values(data.days).flatMap((day) => Object.keys(day)));
    full.filter((id) => !lately.has(id)).sort((a, b) => data.songs[a].s - data.songs[b].s).slice(0, full.length - max).forEach((id) => {
      const song = data.songs[id];
      delete song.art;
      if (song.ar && song.ar.length) song.ar = song.ar.map((a) => ({ name: a.name }));
    });
  }

  // Not store(): a save that fails (storage full) has to be noticed.
  function write() {
    if (testCopy) return true;
    try { localStorage.setItem('telnes.stats', JSON.stringify(data)); return true; } catch { return false; }
  }

  // ---------- older days, one record for each, under its date ----------
  let db = null, archiving = false;
  const openArchive = () => db || (db = new Promise((resolve, reject) => {
    const request = indexedDB.open('telnes-stats', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('days');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { db = null; reject(request.error); };
  }));
  async function inArchive(change) {
    const tx = (await openArchive()).transaction('days', 'readwrite');
    change(tx.objectStore('days'));
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = tx.onabort = () => reject(tx.error); });
  }

  // A day leaves this storage only once the database says it has it; until then it's tried at each save.
  async function archive() {
    if (archiving || testCopy) return;
    const cut = dayKey(new Date(Date.now() - LOCAL_DAYS * 86400000)), mine = data;
    const old = Object.keys(mine.days).filter((k) => k < cut);
    if (!old.length) return;
    archiving = true;
    try {
      await inArchive((days) => old.forEach((k) => days.put(mine.days[k], k)));
      if (mine !== data) return; // (cleared meanwhile)
      old.forEach((k) => delete data.days[k]);
      write();
    } catch (e) {
      console.warn('stats: older days not moved', e);
    } finally { archiving = false; }
  }

  let fullNoted = false; // (once per start)
  function save() {
    if (!dirty) return;
    dirty = false;
    savedAt = performance.now();
    slim(MAX_SONGS);
    if (!write()) {
      slim(0);
      if (!write() && !fullNoted) { fullNoted = true; send('uiProblem', 0, 'stats not saved: no room left'); }
    }
    archive();
  }

  // Left for another song while it was playing, before it counted as played: skipped. Only noticed while Home's
  // covers are "Made by telnes" (ownpicks.js), the one thing that uses it.
  function noteSkip() {
    const song = data.songs[lastId];
    if (!song || !lastAt || counted || session < 2 || lastDur - lastPos < 15 || stored('homeCovers', 'next') !== 'own') return;
    song.k = (song.k || 0) + 1;
    dirty = true;
  }

  // A song counts as played after 30 seconds, or half of it if it's shorter than a minute.
  function note(s) {
    if (!on || !s.id || !s.title) return;
    const now = performance.now();
    const restarted = s.id === lastId && s.pos < 5 && lastPos > s.pos + 5;
    if (s.id !== lastId || restarted) {
      if (s.id !== lastId) { noteSkip(); save(); }
      lastId = s.id;
      session = 0;
      counted = false;
      lastAt = 0;
    }
    lastPos = s.pos;
    lastDur = s.dur || 0;
    if (s.playing && lastAt) {
      const passed = Math.min((now - lastAt) / 1000, 2);
      const song = data.songs[s.id] || (data.songs[s.id] = { t: s.title, a: s.artist, art: '', ar: [], s: 0, p: 0 });
      song.t = s.title;
      song.a = s.artist;
      song.art = safeArt(s.art) || song.art;
      const links = currentItem();
      if (links.artists && links.artists.length) song.ar = links.artists;
      const today = data.days[dayKey()] || (data.days[dayKey()] = {});
      const entry = today[s.id] || (today[s.id] = [0, 0]);
      entry[0] = Math.round((entry[0] + passed) * 10) / 10;
      song.s = Math.round((song.s + passed) * 10) / 10;
      session += passed;
      if (!counted && session >= Math.min(30, (s.dur || 60) / 2)) {
        counted = true;
        entry[1]++;
        entry[2] = clockNow();
        song.p++;
        if (typeof RecentSongs !== 'undefined') RecentSongs.changed();
      }
      dirty = true;
    }
    lastAt = s.playing ? now : 0;
    if (dirty && now - savedAt > SAVE_EVERY) save();
  }

  // The interface is about to start again (see placeForSwitch): what's counted so far is saved, and the
  // song playing now carries on where it was, so it isn't counted twice.
  function handOver() {
    save();
    return { id: lastId, pos: lastPos, session, counted };
  }
  function takeOver(h) {
    if (!h || typeof h.id !== 'string' || (lastId && lastId !== h.id)) return;
    lastId = h.id;
    lastPos = Number(h.pos) || 0;
    session = Number(h.session) || 0;
    counted = !!h.counted;
    lastAt = 0;
  }

  // ---------- one song heard on YouTube Music and on Spotify ----------
  // Shown once, its time and plays added together. Only when read: what's saved stays as counted. Stats has
  // no lengths, so names have to agree closely: the same title once the parts that don't change the
  // recording are left out (anything else, such as "Remix" or "Live", keeps songs apart), each one's first
  // artist among the other's, and a guest named in a title known to the other too. Where both name more
  // than one artist, they have to name the same ones ("Enemy" with JID and without).
  const SAME_RECORDING = /^(?:from\s+(?:["“'‘]|.*\b(?:series|soundtrack|motion picture|film|movie)\b).*|(?:\d{4}\s)?(?:digital(?:ly)?\s)?remaster(?:ed)?(?:\s\d{4})?(?:\sversion)?|radio edit|official(?:\s(?:music|lyrics?))?\s(?:video|audio)|official|lyrics?(?:\svideo)?|audio|visuali[sz]er)$/i;
  const GUEST = /^(?:feat\.?|ft\.?|featuring|with)\s+(.+)$/i;
  const names = new Map(); // title and artist → what they're compared by
  function nameOf(song) {
    const key = song.t + '\n' + song.a;
    let n = names.get(key);
    if (n) return n;
    const artists = artistsOf(song.a || ''), guests = [];
    let title = String(song.t || '');
    const dash = title.indexOf(' - '); // (a music video is often "Artist - Title")
    if (dash > 0 && artistsOf(title.slice(0, dash)).some((a) => artists.includes(a))) title = title.slice(dash + 3);
    const same = (part) => {
      const g = GUEST.exec(part.trim());
      if (g) guests.push(...artistsOf(g[1]));
      return !!g || SAME_RECORDING.test(part.trim());
    };
    title = title.replace(/[([]([^()[\]]*)[)\]]/g, (whole, inside) => (same(inside) ? ' ' : whole));
    const [head, ...rest] = title.split(/\s+-\s+/);
    const bare = head.replace(/\s(?:feat\.|ft\.|featuring)\s+(.+)$/i, (whole, who) => { guests.push(...artistsOf(who)); return ''; });
    n = { core: foldName([bare, ...rest.filter((part) => !same(part))].join(' ')), first: artists[0], guests, all: new Set([...artists, ...guests]) };
    names.set(key, n);
    return n;
  }
  const sameSong = (a, b) => !!a.core && a.core === b.core && b.all.has(a.first) && a.all.has(b.first)
    && a.guests.every((g) => b.all.has(g)) && b.guests.every((g) => a.all.has(g))
    && (a.all.size < 2 || b.all.size < 2 || (a.all.size === b.all.size && [...a.all].every((n) => b.all.has(n))));

  // A music video and its song: the video's name often leaves out the guests ("Light It Up (Remix)" is "Light It Up
  // (feat. Nyla & Fuse ODG) [Remix]"), and its picture is a still of the video, not the cover.
  const isStill = (song) => /^https:\/\/[^/]*ytimg\.com\//.test(song.art || '');
  const sameVideo = (x, y) => {
    if (!isStill(x) && !isStill(y)) return false;
    const a = nameOf(x), b = nameOf(y);
    return !!a.core && a.core === b.core && (b.all.has(a.first) || a.all.has(b.first));
  };

  // For Home, which says when a song was last played: also the one whose name leaves out the guest, as YouTube Music's
  // "Titanium" by David Guetta and Spotify's "Titanium (feat. Sia)", or "Can't Hold Us" by Macklemore & Ryan Lewis and
  // Spotify's with Ray Dalton (its cover said "Not played for 4 weeks", 2026-12-26). Two that name different guests stay two.
  const allIn = (a, b) => [...a.all].every((n) => b.all.has(n));
  const sameAtHome = (x, y) => {
    const a = nameOf(x), b = nameOf(y);
    return sameSong(a, b) || sameVideo(x, y)
      || (!!a.core && a.core === b.core && (allIn(a, b) || allIn(b, a)) && b.all.has(a.first) && a.all.has(b.first));
  };

  // Spotify's entries are added to the YouTube Music one of the same song (the most listened, where there
  // are several), which keeps its id, cover and links: its row has the whole menu.
  function add(twin, x) {
    if (!twin.sp) twin.sp = x.sp || (isSpotifyId(x.id) && x.song.art ? x : null); // (see taste)
    twin.s += x.s;
    twin.p += x.p;
    if ('late' in x) { twin.late += x.late; twin.k += x.k; twin.last = Math.min(twin.last, x.last); twin.played = Math.min(twin.played, x.played); twin.on = new Set([...twin.on, ...x.on]); }
  }
  function joined(entries) {
    const youtube = new Map(); // title → the YouTube Music entries
    entries.filter((x) => !isSpotifyId(x.id)).sort((a, b) => b.song.s - a.song.s || (a.id < b.id ? -1 : 1)).forEach((x) => {
      const core = nameOf(x.song).core;
      youtube.set(core, [...(youtube.get(core) || []), x]);
    });
    return entries.filter((x) => {
      if (!isSpotifyId(x.id)) return true;
      const mine = nameOf(x.song), twin = (youtube.get(mine.core) || []).find((y) => sameSong(mine, nameOf(y.song)));
      if (!twin) return true;
      add(twin, x);
      return false;
    });
  }
  // (A song that gave up its artist links has names only: nothing to open.)
  const linksOf = (song) => (song.ar || []).filter((a) => a.browseId);

  function summary(days) {
    const perSong = new Map();
    const bars = [];
    if (days) {
      for (let i = days - 1; i >= 0; i--) {
        const date = new Date(Date.now() - i * 86400000), day = data.days[dayKey(date)] || {};
        let secs = 0;
        Object.entries(day).forEach(([id, [s, p]]) => {
          secs += s;
          const e = perSong.get(id) || { s: 0, p: 0 };
          e.s += s; e.p += p;
          perSong.set(id, e);
        });
        bars.push({ date, secs });
      }
    } else {
      Object.entries(data.songs).forEach(([id, song]) => perSong.set(id, { s: song.s, p: song.p }));
      const keys = Object.keys(data.days).sort();
      keys.slice(-30).forEach((k) => {
        bars.push({ date: new Date(k + 'T12:00:00'), secs: Object.values(data.days[k]).reduce((sum, [s]) => sum + s, 0) });
      });
    }
    const songs = joined([...perSong.entries()].map(([id, e]) => ({ id, ...e, song: data.songs[id] })).filter((x) => x.song)).sort((a, b) => b.s - a.s);
    const artists = new Map();
    songs.forEach((x) => {
      const names = x.song.ar && x.song.ar.length ? x.song.ar : [{ name: x.song.a, browseId: '' }];
      names.forEach((a) => {
        if (!a.name) return;
        const e = artists.get(a.name) || { name: a.name, browseId: '', s: 0, art: x.song.art || '' };
        e.s += x.s;
        e.browseId = e.browseId || a.browseId;
        artists.set(a.name, e);
      });
    });
    return {
      songs, bars, artists: [...artists.values()].sort((a, b) => b.s - a.s),
      secs: songs.reduce((sum, x) => sum + x.s, 0), plays: songs.reduce((sum, x) => sum + x.p, 0),
    };
  }

  // A day's songs, the one played last first. Those without a time of their own come after: the days keep songs in the
  // order they were first heard that day, so of these the one heard for the first time last goes first.
  const lastFirst = (day) => Object.keys(day).reverse().sort((a, b) => (day[b][2] ?? -1) - (day[a][2] ?? -1));

  // The songs heard lately, newest first. Songs from Spotify are in too (their ids start with "sp:").
  // (`days`: only songs that counted as played, not those only begun, and only in so many days. `without`: tells which songs
  // to leave out, here and in the two below; the ones after them take their place.)
  const none = () => false;
  function recent(max = 20, days = 0, without = none) {
    const from = days ? dayKey(new Date(Date.now() - days * 86400000)) : '';
    const seen = new Set(), list = [], listed = [];
    for (const day of Object.keys(data.days).sort().reverse()) {
      for (const id of lastFirst(data.days[day])) {
        const song = data.songs[id];
        if (!song || !song.t || seen.has(id) || day < from || (days && !data.days[day][id][1])) continue;
        seen.add(id);
        // (Heard on the other service too: listed once, where it was heard last.)
        const spotify = isSpotifyId(id), name = nameOf(song);
        if (listed.some((x) => x.spotify !== spotify && sameSong(x.name, name))) continue;
        listed.push({ spotify, name });
        const x = { id, title: song.t, artist: song.a || '', art: song.art || '', artists: linksOf(song) };
        if (without(x)) continue;
        list.push(x);
        if (list.length >= max) return list;
      }
    }
    return list;
  }

  /** The days kept here, newest first, with the songs played on each (counted as played, not those only begun), the last
   *  one first: [{ day: '2026-12-31', songs: [{ id, title, artist, art, artists, at }] }]. A song heard on both services
   *  that day is there once, as it was heard last. `at`: seconds since midnight, or null when that isn't known. */
  function playedDays() {
    return Object.keys(data.days).sort().reverse().map((day) => {
      const byName = new Map(), songs = []; // (title as compared → the ones listed)
      for (const id of lastFirst(data.days[day])) {
        const song = data.songs[id], [, plays, at] = data.days[day][id];
        if (!song || !song.t || !plays) continue;
        const spotify = isSpotifyId(id), name = nameOf(song), had = byName.get(name.core) || [];
        if (had.some((x) => x.spotify !== spotify && sameSong(x.name, name))) continue;
        byName.set(name.core, [...had, { spotify, name }]);
        songs.push({ id, title: song.t, artist: song.a || '', art: song.art || '', artists: linksOf(song), at: at ?? null });
      }
      return { day, songs };
    }).filter((d) => d.songs.length);
  }

  /** Takes a song out of what was counted: "Remove from Recently played". As if it had never been played, on either service;
   *  heard again, it counts from then on. The days in the older days' database keep it, but nothing shows a song that isn't
   *  among `songs`. Answers what puts it all back, or null when it isn't there. */
  function forget({ id, title, artist }) {
    const mine = data, name = nameOf({ t: title, a: artist }), songs = {}, days = {};
    for (const [k, song] of Object.entries(mine.songs)) if (k === id || sameSong(nameOf(song), name)) songs[k] = song;
    if (!Object.keys(songs).length) return null;
    const left = (box) => Object.fromEntries(Object.entries(box).filter(([k]) => !(k in songs)));
    for (const [d, day] of Object.entries(mine.days)) {
      if (!Object.keys(day).some((k) => k in songs)) continue;
      days[d] = day;
      mine.days[d] = left(day);
    }
    mine.songs = left(mine.songs); // (another object: "Made by telnes" is worked out anew when it is)
    const saveNow = () => { dirty = true; save(); };
    saveNow();
    return () => {
      if (mine !== data) return; // (the stats were cleared since)
      const sum = (a, b) => Math.round((a + b) * 10) / 10, back = { ...mine.songs };
      for (const [k, song] of Object.entries(songs)) back[k] = back[k] ? { ...song, s: sum(song.s, back[k].s), p: song.p + back[k].p } : song;
      mine.songs = back;
      for (const [d, was] of Object.entries(days)) {
        const now = mine.days[d], day = {};
        if (!now) continue; // (moved to the older days' database since)
        // (In the order they were first heard in, which is all there is to go by where a song has no time.)
        for (const k of new Set([...Object.keys(was), ...Object.keys(now)])) {
          const a = k in songs ? was[k] : null, b = now[k];
          if (!a || !b) { if (a || b) day[k] = a || b; continue; }
          const at = b[2] ?? a[2];
          day[k] = [sum(a[0], b[0]), a[1] + b[1], ...(at === undefined ? [] : [at])];
        }
        mine.days[d] = day;
      }
      saveNow();
    };
  }

  // Songs played often and then not for three weeks, most played first: Home's "Not played lately".
  function forgotten(max = 20, without = none) {
    return taste().filter((x) => x.plays >= 3 && x.last > 21 && !without(x)).sort((a, b) => b.plays - a.plays || b.secs - a.secs).slice(0, max)
      .map(({ id, title, artist, art, artists }) => ({ id, title, artist, art, artists }));
  }

  // Whether a song was played today, on either service.
  function playedToday() {
    const today = Object.entries(data.days[dayKey()] || {}).filter(([id, [, p]]) => p > 0 && data.songs[id]);
    const ids = new Set(today.map(([id]) => id)), songs = today.map(([id]) => data.songs[id]);
    return (x) => ids.has(x.id) || songs.some((song) => sameAtHome(song, { t: x.title, a: x.artist, art: x.art }));
  }

  // Every song with what "Made by telnes" goes by: its plays, those of the last 30 days, its skips, the seconds
  // heard, on how many of the last 30 days it was played, and how many days ago it was heard, and played (999: before
  // the days kept here). Two uploads of a song
  // are one here, and so are the song and its video: heard yesterday as one of them, it isn't "Not played for a
  // while" as the other. The one with a real cover stands for both; with
  // `spotify`, the one from there when YouTube Music only has the video.
  function taste(spotify = false) {
    const today = Date.parse(dayKey() + 'T12:00:00'), lately = new Map();
    Object.keys(data.days).forEach((d) => {
      const ago = Math.round((today - Date.parse(d + 'T12:00:00')) / 86400000);
      Object.entries(data.days[d]).forEach(([id, [, p]]) => {
        const e = lately.get(id) || { last: 999, played: 999, late: 0, on: new Set() };
        if (p && ago < 30) e.on.add(ago);
        lately.set(id, { last: Math.min(e.last, ago), played: p ? Math.min(e.played, ago) : e.played, late: e.late + (ago < 30 ? p : 0), on: e.on });
      });
    });
    const away = (x) => !spotify && isSpotifyId(x.id); // (never in the place of one YouTube Music has)
    const byName = new Map(); // title as compared → its songs, the most listened first
    return joined(Object.entries(data.songs).filter(([, song]) => song.t)
      .map(([id, song]) => ({ id, song, s: song.s, p: song.p, k: song.k || 0, last: 999, played: 999, late: 0, on: new Set(), ...lately.get(id) })))
      .sort((a, b) => b.s - a.s || (a.id < b.id ? -1 : 1))
      .filter((x) => {
        const name = nameOf(x.song), list = byName.get(name.core) || [], twin = list.find((y) => sameAtHome(x.song, y.song));
        if (!twin) { byName.set(name.core, [...list, x]); return true; }
        if (away(x) !== away(twin) ? away(twin) : isStill(twin.song) && !isStill(x.song) && x.song.art) { twin.id = x.id; twin.song = x.song; }
        add(twin, x);
        return false;
      })
      .map((x) => (spotify && x.sp && isStill(x.song) ? { ...x, id: x.sp.id, song: x.sp.song } : x))
      .map((x) => ({
        id: x.id, title: x.song.t, artist: x.song.a || '', names: (x.song.ar || []).map((a) => a.name).filter(Boolean),
        art: x.song.art || '', artists: linksOf(x.song), plays: x.p, late: x.late, on: x.on.size, skips: x.k, last: x.last, played: x.played, secs: Math.round(x.s),
      }));
  }

  // Most played first (songs and artists), for Home: this month (days = 30) or all time (days = 0). A song
  // needs one counted play; plays decide, listening time breaks a tie.
  function top(days, max = 20, without = none) {
    const sum = summary(days);
    const songs = sum.songs.filter((x) => x.p > 0 && !without({ id: x.id, title: x.song.t, artist: x.song.a || '', art: x.song.art || '' })).sort((a, b) => b.p - a.p || b.s - a.s).slice(0, max)
      .map((x) => ({ id: x.id, title: x.song.t, artist: x.song.a || '', art: x.song.art || '', artists: linksOf(x.song), plays: x.p, ...(x.sp ? { sp: x.sp.id } : {}) })); // (`sp`: heard from Spotify too, its id there)
    const artists = sum.artists.slice(0, max).map((a) => ({ name: a.name, browseId: a.browseId || '', art: a.art || '', secs: a.s }));
    return { songs, artists };
  }

  // How often each song of a playlist has been played (playsort.js), over all time: counted by the row's
  // own ids, and by name, so a play on the other service, or of another upload of the song, counts too.
  // Each entry counts once. Made once for a whole list.
  function counter() {
    const byName = new Map(); // title as compared → the songs
    for (const [id, song] of Object.entries(data.songs)) {
      const name = nameOf(song), list = byName.get(name.core);
      if (list) list.push({ id, song, name }); else byName.set(name.core, [{ id, song, name }]);
    }
    return ({ ids, title, artist }) => {
      const seen = new Set();
      let plays = 0;
      const add = (id, song) => { if (!seen.has(id)) { seen.add(id); plays += song.p || 0; } };
      ids.forEach((id) => { if (id && data.songs[id]) add(id, data.songs[id]); });
      const mine = nameOf({ t: title, a: artist });
      (byName.get(mine.core) || []).forEach((x) => { if (sameSong(mine, x.name)) add(x.id, x.song); });
      return plays;
    };
  }

  // The first day counted ('' when nothing is): the oldest day kept, here or in the older days' database.
  async function since() {
    const here = Object.keys(data.days).sort()[0] || '';
    try {
      const store = (await openArchive()).transaction('days', 'readonly').objectStore('days');
      const older = await new Promise((resolve, reject) => {
        const request = store.getAllKeys(null, 1);
        request.onsuccess = () => resolve(request.result[0]);
        request.onerror = () => reject(request.error);
      });
      return older && (!here || older < here) ? String(older) : here;
    } catch { return here; }
  }

  // Every day counted, under its date, the older days' database included: { '2026-11-02': { id: [secs, plays] } }.
  // To read only (wrapped.js). A day in both places (being moved just now) is taken from here.
  async function everyDay() {
    const older = {};
    try {
      const store = (await openArchive()).transaction('days', 'readonly').objectStore('days');
      await new Promise((resolve, reject) => {
        const request = store.openCursor();
        request.onsuccess = () => {
          const at = request.result;
          if (!at) { resolve(); return; }
          older[at.key] = at.value;
          at.continue();
        };
        request.onerror = () => reject(request.error);
      });
    } catch (e) { console.warn('stats: older days not read', e); }
    return { ...older, ...data.days };
  }

  const timeText = (secs) => {
    const m = Math.round(secs / 60);
    if (m < 1) return 'under a minute';
    if (m < 60) return m + ' min';
    return Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
  };

  function figure(value, label) {
    const f = make('div', 'statfig');
    const l = make('span', 't2', label);
    l.dataset.tr = ''; // (the app's words)
    f.append(make('span', 'statnum', value), l);
    return f;
  }

  // One bar for each day. The tooltip gives the exact time, so the bars themselves stay unlabelled.
  function chart(bars) {
    const wrap = make('figure', 'statchart');
    wrap.append(make('figcaption', 'lab', 'Listening time each day'));
    const plot = make('div', 'statbars');
    const top = Math.max(...bars.map((b) => b.secs), 60);
    const format = new Intl.DateTimeFormat(I18N.lang === "hr" ? "hr-HR" : undefined, { weekday: 'short', day: 'numeric', month: 'short' });
    const tip = make('div', 'stattip');
    tip.hidden = true;
    bars.forEach((b) => {
      const slot = make('div', 'statslot');
      const bar = make('div', 'statbar');
      bar.style.height = (b.secs ? Math.max(2, b.secs / top * 100) : 0) + '%';
      slot.append(bar);
      const label = `${format.format(b.date)}: ${timeText(b.secs)}`;
      slot.setAttribute('aria-label', label);
      slot.setAttribute('role', 'img');
      slot.addEventListener('mouseenter', () => {
        tip.textContent = label;
        tip.hidden = false;
        const r = slot.getBoundingClientRect(), p = plot.getBoundingClientRect();
        tip.style.left = Math.max(0, Math.min(r.left - p.left + r.width / 2 - 70, p.width - 140)) + 'px';
      });
      slot.addEventListener('mouseleave', () => { tip.hidden = true; });
      plot.append(slot);
    });
    plot.append(tip);
    const axis = make('div', 'stataxis');
    const short = new Intl.DateTimeFormat(I18N.lang === "hr" ? "hr-HR" : undefined, { day: 'numeric', month: 'short' });
    axis.append(make('span', '', bars.length ? short.format(bars[0].date) : ''), make('span', '', bars.length > 1 ? short.format(bars[bars.length - 1].date) : ''));
    wrap.append(plot, axis);
    return wrap;
  }

  function render() {
    const body = $('statsBody');
    all('.chip[data-period]').forEach((c) => c.classList.toggle('on', Number(c.dataset.period) === period));
    if (!on) { body.replaceChildren(make('p', 'note', 'Stats are turned off in Settings.')); return; }
    const sum = summary(period);
    if (!sum.songs.length) {
      body.replaceChildren(emptyState('Nothing counted yet', 'Songs show up here once you\'ve listened to them for 30 seconds.', { label: 'Find a song', run: () => Search.focus() }));
      return;
    }
    const figures = make('div', 'statfigs');
    figures.append(figure(timeText(sum.secs), 'listened'), figure(String(sum.plays), sum.plays === 1 ? 'play' : 'plays'), figure(String(sum.songs.length), sum.songs.length === 1 ? 'song' : 'different songs'), figure(String(sum.artists.length), sum.artists.length === 1 ? 'artist' : 'artists'));
    const layout = make('div', 'statgrid');
    const left = make('div', 'statcol');
    left.append(chart(sum.bars), make('h2', 'sec', 'Top artists'));
    const artists = make('div', 'statlist');
    const pics = artistPics();
    const top = sum.artists.slice(0, 8);
    artists.append(...top.map((a) => {
      const pic = a.browseId && pics[a.browseId];
      const item = { title: a.name, subtitle: timeText(a.s), art: (pic && pic.art) || a.art };
      const row = songRow(item, () => {
        if (a.browseId) openArtist(linkItem({ name: a.name, browseId: a.browseId }));
        else Search.run(a.name);
      });
      row.classList.add('artistrow');
      return row;
    }));
    left.append(artists);
    fetchArtistPics(top, artists);
    const right = make('div', 'statcol');
    right.append(make('h2', 'sec first', 'Top songs'));
    const songs = make('div', 'statlist');
    songs.append(...sum.songs.slice(0, 15).map((x) => {
      // (The counts are telnes' own words, so they're said in the language chosen; the artist's name isn't.)
      const told = (row) => {
        const line = row.querySelector && row.querySelector('.txt .t2'), counts = line && line.childNodes && [...line.childNodes].find((n) => n.nodeType === 3 && /plays? · /.test(n.data));
        if (counts) { const at = counts.data.search(/ · \d+ plays? · /), end = make('span', '', counts.data.slice(at)); end.dataset.tr = ''; counts.data = counts.data.slice(0, at); counts.after(end); }
        return row;
      };
      const item = {
        title: x.song.t, subtitle: `${ArtistNames.once(x.song.a)} · ${x.p} ${x.p === 1 ? 'play' : 'plays'} · ${timeText(x.s)}`, art: x.song.art || '',
        artists: linksOf(x.song), album: null,
      };
      // A Spotify song has no YouTube id: given one, its row and menu would send YouTube a wrong one.
      // (Its menu is a Spotify song's: without an id the row's own only had "Go to artist", and nothing to play it, 2027-01-01.)
      if (isSpotifyId(x.id)) {
        const row = songRow(item, () => playSpotifyId({ id: x.id, artist: x.song.a }));
        attachEntries(row, () => spotifySongEntries({ id: x.id, title: x.song.t, artist: x.song.a, art: x.song.art || '' }));
        return told(row);
      }
      Object.assign(item, { id: x.id, endpoint: { watchEndpoint: { videoId: x.id } } });
      return told(songRow(item, () => playItem(item)));
    }));
    right.append(songs);
    layout.append(left, right);
    body.replaceChildren(figures, layout);
  }

  all('.chip[data-period]').forEach((c) => c.addEventListener('click', () => {
    if (period === Number(c.dataset.period)) return;
    period = Number(c.dataset.period);
    render();
    all('#statsBody .statfig').forEach((f, i) => Motion.rise(f, i * 24));
    Motion.refresh(document.querySelector('#statsBody .statgrid'));
  }));
  $('statsOn').checked = on;
  $('statsOn').addEventListener('change', () => {
    on = $('statsOn').checked;
    store('statsOn', on);
    save();
  });
  $('statsClear').addEventListener('click', () => askConfirm({
    title: 'Clear your stats?', text: 'Your listening stats will be deleted from this PC. This can\'t be undone. Your YouTube history doesn\'t change.', yes: 'Clear stats',
    run: async () => {
      if (testCopy) return { ok: true };
      try { await inArchive((days) => days.clear()); return { ok: true }; } catch { return { ok: false, error: 'Could not delete your stats. Try again in a moment.' }; }
    },
    done: () => { data = empty(); dirty = false; store('stats', data); toast('Stats cleared'); if (typeof RecentSongs !== 'undefined') RecentSongs.changed(); if (current === 'stats') render(); },
  }));
  window.addEventListener('beforeunload', save);

  return { note, render, save, handOver, takeOver, recent, playedDays, forget, top, forgotten, taste, playedToday, counter, since, everyDay, timeText, nameOf, sameSong, sameAtHome, songs: () => data.songs, get on() { return on; } };
})();
