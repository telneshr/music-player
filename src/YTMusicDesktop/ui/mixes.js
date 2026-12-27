'use strict';

// Mixed playlists: telnes' own, with songs from YouTube Music and from Spotify together, kept on this PC
// only. telnes plays them itself, one song after another, each from where it comes from; a Spotify song
// that can't play there (not on Spotify any more, Spotify set to play on another device, or turned off)
// plays from YouTube Music instead, as its twin there.
const Mixes = (() => {
  const KEY = 'mixes';
  // (Read again each time: another telnes window, the test copy, keeps the same storage.)
  const all = () => {
    const v = stored(KEY, []);
    return Array.isArray(v) ? v.filter((m) => m && typeof m.id === 'string' && Array.isArray(m.songs)) : [];
  };
  const save = (list) => { store(KEY, list); changed(); };
  const find = (id) => (id === OnRepeat.ID ? OnRepeat.toPlay() : all().find((m) => m.id === id) || null);
  // The ones to show and play: telnes' own "On repeat" first (onrepeat.js), then those made here.
  const shown = () => [OnRepeat.now(), ...all()].filter(Boolean);
  const update = (id, fn) => {
    const list = all(), m = list.find((x) => x.id === id);
    if (!m) return null;
    fn(m);
    save(list);
    return m;
  };
  const sameSong = (a, b) => !!a && !!b && a.src === b.src
    && (a.src === 'yt' ? a.id === b.id : a.album === b.album && coreTitle(a.title) === coreTitle(b.title));
  const songsText = (n) => (n === 1 ? '1 song' : `${n} songs`);
  // "Play songs from Spotify when it has them" (Settings) counts for these playlists' songs too.
  const spotifyGoesFirst = () => !!stored('spotifyFirst', false) && !offline && $('spotifyOn').checked;
  const fromText = (e) => (e.src === 'sp' || (e.sp && spotifyGoesFirst()) ? 'Spotify' : 'YouTube Music');

  function create(name, first) {
    const list = all();
    const m = { id: 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: String(name).trim().slice(0, 150), at: Date.now(), songs: first ? [first] : [] };
    list.unshift(m);
    save(list);
    return m;
  }

  // ---------- the songs, as kept ----------
  // The song playing: from Spotify by its album and title (with its twin on YouTube Music, once found).
  function entryOfNow() {
    const s = shownSong();
    if (!s.title || !s.id) return null;
    const base = { title: s.title, artist: s.artist || '', dur: Math.round(s.dur || 0), art: safeArt(s.art) || '' };
    if (s.source === 'spotify') {
      const m = /^sp:([A-Za-z0-9]{22}):/.exec(s.id);
      if (!m) return null;
      const twin = spotifyTwin.id === s.id ? spotifyTwin.item : null;
      return { src: 'sp', album: m[1], ...base, yt: twin ? twin.id : '' };
    }
    return { src: 'yt', id: s.id, ...base };
  }
  // A song from a list on YouTube Music.
  const entryOfVideo = (id, title, artist, item) => ({
    src: 'yt', id, title: title || '', artist: artist || '',
    dur: item ? lengthIn(item.time) || lengthIn(item.subtitle) : 0, art: item ? safeArt(item.art) || '' : '',
  });

  // ---------- in the "Add to playlist" dialog ----------
  function fillAdd(entry) {
    const list = $('addMixList');
    const rows = all().map((m) => {
      const b = make('button', 'addrow');
      b.type = 'button';
      const note = make('span', 't2');
      note.dataset.tr = ''; // (the app's words)
      b.append(make('span', 't1', m.name), note);
      let added = false, askedTwice = false;
      const already = m.songs.some((x) => sameSong(x, entry));
      if (already) { note.append(svgIcon('playlist-check'), make('span', 'sr', 'Already in it')); b.classList.add('already'); b.title = 'Already in this playlist'; }
      b.addEventListener('click', () => {
        if (added) return;
        if (already && !askedTwice) {
          askedTwice = true;
          note.textContent = 'Add again?';
          $('addStatus').textContent = `This song is already in "${m.name}". Press it again to add a second copy.`;
          return;
        }
        update(m.id, (x) => x.songs.push(entry));
        added = true;
        b.disabled = true;
        note.textContent = 'Added';
        b.classList.remove('already');
        $('addStatus').textContent = `Added to "${m.name}".`;
      });
      return b;
    });
    list.replaceChildren(...(rows.length ? rows : [make('p', 'note', 'None yet. Create one below: it can hold songs from YouTube Music and Spotify.')]));
    $('addMixName').value = '';
    $('addMixNew').onsubmit = (e) => {
      e.preventDefault();
      const name = $('addMixName').value.trim();
      if (!name) return;
      create(name, entry);
      $('addStatus').textContent = `Created "${name}" with this song.`;
      fillAdd(entry);
    };
  }

  // ---------- naming one ----------
  function askName(title, now, done) {
    $('mixNameHead').textContent = title;
    $('mixName').value = now || '';
    $('mixNameForm').onsubmit = (e) => {
      e.preventDefault();
      const name = $('mixName').value.trim();
      if (!name) return;
      $('mixNameDialog').close();
      done(name);
    };
    $('mixNameDialog').showModal();
  }
  $('mixNameCancel').addEventListener('click', () => $('mixNameDialog').close());
  const newMix = () => askName('New mixed playlist', '', (name) => open(create(name)));
  const secsOf = (m) => (m.songs.every((e) => e.dur) ? m.songs.reduce((sum, e) => sum + e.dur, 0) : 0);

  // Its cover is its first song's with one.
  function coverOf(m) {
    const e = m.songs.find((x) => x.art) || m.songs[0];
    return e ? { url: e.art || '', video: e.src === 'yt' ? e.id : '' } : null;
  }
  // One made in telnes goes before it (covers.js), kept under this id: "On repeat" keeps its own whatever its songs are.
  const coverId = (m) => 'm:' + m.id;
  const coverItem = (m) => { const c = coverOf(m); return { mix: m.id, title: m.name, art: c ? c.url : '', id: c ? c.video : '' }; };
  // ---------- its page ----------
  const open = (m) => openDetail({ mix: m.id, title: m.name });
  function fill(item, scrollTo = 0) {
    const m = item.mix === OnRepeat.ID ? OnRepeat.open() : find(item.mix);
    detailItem = item;
    $('detailBody').dataset.req = ''; // (an answer from YouTube still on its way doesn't land here)
    $('detailCover').hidden = true;
    $('detailFilterBox').hidden = true;
    $('detailFilter').value = '';
    $('detailNone').hidden = true;
    Downloads.showList('');
    MotionCovers.show($('detailArt'), null);
    switchView('detail');
    if (!m) {
      $('detailTitle').textContent = item.title || 'Mixed playlist';
      $('detailSub').textContent = '';
      $('detailArt').hidden = true;
      $('detailBtns').hidden = true;
      $('detailBody').replaceChildren(make('p', 'note', item.mix === OnRepeat.ID ? OnRepeat.missing() : 'This mixed playlist was deleted.'));
      return;
    }
    item.title = m.name;
    $('detailTitle').textContent = m.name;
    Playlists.says({ songs: m.songs.length, secs: secsOf(m), note: m.auto ? 'Your most played songs of the last 30 days.' : 'Mixed, kept in telnes.' });
    $('detailArt').hidden = false;
    setItemCover($('detailArt'), coverItem(m), 680);
    $('detailCover').hidden = false;
    $('detailCover').onclick = () => Covers.open(coverId(m), m.name);
    $('detailBtns').hidden = false;
    $('detailPlay').hidden = $('detailShuffle').hidden = !m.songs.length;
    $('detailPlay').onclick = () => play(m.id, null, false, PlaySort.order(m.id));
    $('detailShuffle').onclick = () => play(m.id, 0, true);
    $('detailRename').hidden = $('detailDelete').hidden = !!m.auto;
    $('detailRename').onclick = () => askName('Rename mixed playlist', m.name, (name) => update(m.id, (x) => { x.name = name.slice(0, 150); }));
    $('detailDelete').title = 'Delete playlist';
    $('detailDelete').setAttribute('aria-label', 'Delete playlist');
    $('detailDelete').onclick = () => askConfirm({
      title: 'Delete this mixed playlist?', text: `"${m.name}" is kept in telnes only, so it will be gone for good. The songs stay on YouTube Music and Spotify.`, yes: 'Delete playlist',
      run: async () => ({ ok: true }), done: () => { if (run && run.id === m.id) stop(); save(all().filter((x) => x.id !== m.id)); Playlists.forget('m:' + m.id); Covers.forget(coverId(m)); goBack(); },
    });
    Playlists.markPage();
    if (!m.songs.length) {
      $('detailBody').replaceChildren(emptyState('No songs yet', 'Press Add to playlist on any song, from YouTube Music or Spotify, and pick this one.'));
      return;
    }
    const list = make('div', 'tracks');
    list.append(...m.songs.map((e, i) => row(m, e, i)));
    $('detailBody').replaceChildren(list);
    markRows();
    if (scrollTo) $('view-detail').scrollTop = scrollTo;
  }

  function row(m, e, i) {
    const wrap = make('div', 'trackwrap');
    wrap.moveKey = [e.src, e.id || e.album, e.title].join('|');
    const b = make('button', 'track mixrow');
    b.type = 'button';
    b.dataset.mixAt = String(i);
    b.addEventListener('click', () => play(m.id, i, false, PlaySort.order(m.id)));
    const img = make('img', 'thumb small');
    img.alt = '';
    img.loading = 'lazy';
    if (e.art) setCover(img, e.art, 140, e.src === 'yt' ? e.id : '');
    const txt = make('span', 'txt');
    txt.append(make('span', 't1', e.title), make('span', 't2', ArtistNames.once(e.artist)));
    const from = make('span', 't2 album', m.auto ? `${e.plays} plays · ${fromText(e)}` : fromText(e));
    if (m.auto) from.dataset.tr = ''; // (the app's words)
    b.append(make('span', 'num', String(i + 1)), img, txt, from, make('span', 't2 len', e.dur ? fmt(e.dur) : ''));
    // The song's own menu, wherever it comes from.
    const own = () => (e.src === 'sp'
      ? spotifySongEntries({ id: `sp:${e.album}:${e.title}`, track: e.track || '', title: e.title, artist: e.artist, dur: e.dur, art: e.art })
      : songEntries({ ...songEntry(e).item, time: e.dur ? fmt(e.dur) : '' }));
    if (m.auto) { // (nothing to move or take out)
      attachEntries(b, own);
      wrap.append(b);
      return wrap;
    }
    const removeIt = () => {
      const gone = Motion.leaving(wrap);
      update(m.id, (x) => { if (sameSong(x.songs[i], e)) x.songs.splice(i, 1); });
      gone();
    };
    const move = (by) => update(m.id, (x) => {
      const j = i + by;
      if (j < 0 || j >= x.songs.length || !sameSong(x.songs[i], e)) return;
      [x.songs[i], x.songs[j]] = [x.songs[j], x.songs[i]];
    });
    // (Moving a song means nothing while the list is shown sorted.)
    const entries = () => [
      { label: 'Play from here', run: () => play(m.id, i, false, PlaySort.order(m.id)) },
      ...own(),
      '-',
      ...(i > 0 && !PlaySort.order(m.id) ? [{ label: 'Move up', run: () => move(-1) }] : []),
      ...(i < m.songs.length - 1 && !PlaySort.order(m.id) ? [{ label: 'Move down', run: () => move(1) }] : []),
      { label: 'Remove from this playlist', danger: true, run: removeIt },
    ];
    attachEntries(b, entries);
    const actions = make('div', 'rowacts');
    actions.append(rowAction('Remove from this playlist', REMOVE_ICON, removeIt));
    actions.append(entriesButton(entries));
    wrap.append(b, actions);
    return wrap;
  }

  const listeners = [];
  function changed() {
    Playlists.drawBar();
    Playlists.render();
    listeners.forEach((f) => f());
    if (current === 'detail' && detailItem && detailItem.mix) Motion.list(() => $('detailBody').querySelectorAll('.trackwrap'), () => {
      fill(detailItem, $('view-detail').scrollTop);
      PlaySort.order(detailItem.mix); // (sorted at once, or the songs would go to their own order first)
    });
  }
  window.addEventListener('storage', (e) => { if (e.key === 'telnes.' + KEY) changed(); });

  // ---------- playing one ----------
  // telnes asks for each song in turn and waits to see it play. Once it plays, the mix goes on to the next
  // song when it ends: the page moving on to a song of its own within a few seconds of the end, or stopping
  // there. Anything else (a song picked by hand, here or on the page) ends the mix and leaves it be.
  const START_LIMIT_MS = 15000, END_NEAR_S = 4, REPORTS_LATE_S = 5, LOOK_AHEAD_S = 5;
  let run = null, sending = false;
  const mixSend = (cmd, value, id) => { sending = true; try { send(cmd, value, id); } finally { sending = false; } };

  // run: `songs` in the order they play, `at` the one playing, `places` where each is in the playlist. `all` and `base`:
  // the playlist's songs, and the order they play in without shuffle. `heard`: the places of those that had their turn.
  const mixed = (list) => {
    for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
    return list;
  };
  const tellApp = () => mixSend('mix', run ? (run.shuffled ? 2 : 1) : 0);
  // Up next shows this playlist's songs while it plays (app.js, drawQueue).
  const redraw = () => { if (typeof redrawQueue === 'function') redrawQueue(); };

  // `order`: the songs' places as the playlist page shows them when it is sorted; else it's their own order.
  function play(id, from = 0, shuffled = false, order = null) {
    const m = find(id);
    if (!m || !m.songs.length) return;
    const base = order && order.length === m.songs.length ? [...order] : m.songs.map((_, i) => i);
    const places = shuffled ? mixed([...base]) : base.slice(Math.max(0, base.indexOf(from ?? base[0])));
    begin({ id, name: m.name, songs: places.map((i) => m.songs[i]), at: 0, places, all: [...m.songs], base, shuffled, heard: [] });
    start();
  }
  function begin(what) {
    run = { ...what, seen: false, since: 0, last: null, endedAt: 0, via: '', ytId: '', spot: null, heardAs: '', answered: false, ahead: null, fellBack: false };
    tellApp();
  }

  function start(fromYouTube = false) {
    const e = run.songs[run.at], place = run.places[run.at];
    run.heard = [...run.heard.filter((i) => i !== place), place];
    Object.assign(run, { seen: false, since: Date.now(), last: null, endedAt: 0, via: '', ytId: '', spot: null, heardAs: '', answered: false, fellBack: fromYouTube });
    markRows();
    redraw();
    const spot = fromYouTube ? null : e.src === 'sp' ? e : placeOnSpotifyOf(e);
    if (!spot) { playYouTube(e); return; }
    if (!spot.then) { playSpotify(spot); return; }
    const mine = run, asked = (run.asked = {});
    Promise.race([spot, new Promise((r) => setTimeout(r, FIND_LIMIT_MS))]).then((hit) => {
      if (run !== mine || run.asked !== asked || run.songs[run.at] !== e || run.via) return;
      run.since = Date.now();
      if (hit) playSpotify(hit); else playYouTube(e);
    });
  }
  function playSpotify(spot) {
    run.via = 'sp'; run.ytId = ''; run.spot = spot;
    mixSend('spotifyPlay', 0, JSON.stringify({ album: spot.album, track: spot.track || '', title: spot.title }));
  }

  // Where a YouTube Music song is on Spotify, with "Play songs from Spotify when it has them" on: known from having been
  // heard there, else searched for once (then a promise at first; null: Spotify doesn't have it).
  const FIND_LIMIT_MS = 7000;
  const places = new Map();
  function placeOnSpotifyOf(e) {
    if (e.src !== 'yt' || !spotifyGoesFirst()) return null;
    if (e.sp) return e.sp;
    if (!e.title || !e.artist) return null;
    if (!places.has(e.id)) {
      // (No answer says nothing about the song: it's searched for again the next time.)
      const keep = (hit) => { if (hit === undefined) places.delete(e.id); else places.set(e.id, hit); return hit || null; };
      places.set(e.id, spotifyPlaceOf(e).then(keep, () => keep(undefined)));
    }
    return places.get(e.id);
  }

  async function playYouTube(e) {
    const mine = run;
    run.via = 'yt'; run.ytId = '';
    let id = e.src === 'yt' ? e.id : e.yt || '';
    if (!id) {
      const twin = await youTubeTwin({ source: 'spotify', id: `sp:${e.album}:${e.title}`, title: e.title, artist: e.artist, dur: e.dur });
      id = twin ? twin.id : '';
    }
    if (run !== mine || run.songs[run.at] !== e) return;
    // (YouTube Music didn't answer, or there's no internet: that says nothing about the song, and going on skipped the
    // whole playlist, song by song. 2026-12-24)
    if (!id && twinSearchFailed) { toast(offline ? 'You\'re offline, so the playlist stops here.' : 'YouTube Music didn\'t answer the search, so the playlist stops here. Try again in a moment.'); stop(); return; }
    if (!id) { toast(`Skipped ${e.title}: it doesn't play on Spotify here, and wasn't found on YouTube Music.`); next(); return; }
    run.ytId = id; run.since = Date.now();
    mixSend('play', 0, JSON.stringify({ watchEndpoint: { videoId: id } }));
  }

  // (Turned off, it just plays from YouTube Music: nothing to say.)
  const WHY = {
    elsewhere: (t) => `Spotify is set to play on another device, so ${t} plays from YouTube Music.`,
    notFound: (t) => `${t} wasn't found on its Spotify album, so it plays from YouTube Music.`,
    unavailable: (t) => `Spotify can't play ${t}, so it plays from YouTube Music.`,
    notStarted: (t) => `Spotify didn't start ${t}, so it plays from YouTube Music.`,
  };
  function onSpotifyPlayed(m) {
    if (!run || run.via !== 'sp') return;
    const e = run.songs[run.at];
    run.answered = !!m.ok;
    if (m.track && !run.spot.track) run.spot.track = m.track;
    if (m.track && e.src === 'sp') {
      // (Its own id on Spotify, so it's found at once next time.)
      const list = all();
      let news = false;
      list.forEach((x) => x.songs.forEach((s) => { if (sameSong(s, e) && !s.track) { s.track = m.track; news = true; } }));
      if (news) store(KEY, list);
    }
    if (m.ok) return;
    const say = e.src === 'sp' && WHY[m.why]; // (a YouTube Music song just plays from there)
    if (say) toast(say(e.title));
    start(true);
  }

  function onState(s) {
    if (!run || !s) return;
    // The sleep timer paused it: the mix waits for play rather than going on to its next song.
    if (s.slept) { run.since = Date.now(); return; }
    const e = run.songs[run.at];
    const isIt = run.via === 'yt'
      ? !!run.ytId && s.source !== 'spotify' && s.id === run.ytId
      : run.via === 'sp' && s.source === 'spotify' && String(s.id).startsWith(`sp:${run.spot.album}:`) && isNamed(s);
    if (!run.seen) {
      if (isIt && s.playing) { run.seen = true; run.last = { pos: s.pos, dur: s.dur, at: Date.now(), playing: true }; markRows(); return; }
      if (Date.now() - run.since > START_LIMIT_MS && (run.via === 'sp' || run.ytId)) {
        if (run.via === 'sp') { if (e.src === 'sp') toast(`Spotify didn't start ${e.title}, so it plays from YouTube Music.`); start(true); }
        else { toast(`${e.title} didn't start, so it was skipped.`); next(); }
      }
      return;
    }
    if (isIt) {
      run.last = { pos: s.pos, dur: s.dur, at: Date.now(), playing: s.playing };
      if (s.dur > 0 && s.pos >= s.dur - END_NEAR_S) run.endedAt = Date.now();
      // (The next one is looked for while this one plays, or Spotify would go on with this one's album meanwhile.)
      const after = run.songs[run.at + 1];
      if (after && run.ahead !== after && s.pos > LOOK_AHEAD_S) { run.ahead = after; placeOnSpotifyOf(after); }
      if (!s.playing && s.dur > 0 && s.pos >= s.dur - 1.5) next(); // (stopped at its end)
      return;
    }
    // (The page can say "0:00" of the next song a moment before its name, and reports come late while the PC is busy:
    // taken for a song picked by hand, that ended the playlist and the song's album played on. 2026-12-27)
    const now = Date.now(), last = run.last, pos = last ? last.pos + (last.playing ? Math.min(REPORTS_LATE_S, (now - last.at) / 1000) : 0) : 0;
    if ((last && last.dur > 0 && pos >= last.dur - END_NEAR_S) || now - run.endedAt < REPORTS_LATE_S * 1000) next();
    else if (s.title && s.id) stop(); // (without a name it's a song still loading)
  }
  // Is it the song asked for, by its name? One that Spotify said it started may have another name in its player than in
  // its lists: then the first name heard counts.
  function isNamed(s) {
    const name = coreTitle(s.title);
    if (name === coreTitle(run.spot.title)) return true;
    if (!run.seen && run.answered && s.playing && !run.heardAs) run.heardAs = name;
    return !!name && name === run.heardAs;
  }

  function next() {
    if (!run) return;
    if (run.at + 1 >= run.songs.length) { stop(); return; }
    run.at++;
    start();
  }
  function prev() {
    if (!run) return;
    if (run.last && run.last.pos > 3) { mixSend('seek', 0); return; }
    if (run.at > 0) run.at--;
    start();
  }
  // For Home's crate: what the playlist playing plays next, and starting from one of those.
  const upcoming = () => (run ? run.songs.slice(run.at + 1).map((e, i) => ({ at: run.at + 1 + i, title: e.title, artist: e.artist, art: e.art || '', id: e.src === 'yt' ? e.id : '', spotify: e.src === 'sp' })) : []);
  function jumpTo(at) {
    if (!run || at < 0 || at >= run.songs.length) return;
    run.at = at;
    start();
  }

  // ---------- its order, changed while it plays (the playlist itself stays as it is) ----------
  // (The same list of songs is kept: playing.js knows by it that it's still the same playlist.)
  function lay(places, at) {
    run.songs.splice(0, run.songs.length, ...places.map((i) => run.all[i]));
    run.places = places;
    run.at = at;
    redraw();
  }
  // Shuffle: every song that hasn't had its turn yet comes in a random order, also those further up in the
  // playlist. Off: on from the song playing, in the playlist's order.
  function setShuffle(on) {
    if (!run || run.shuffled === on) return;
    run.shuffled = on;
    if (on) lay([...run.heard, ...mixed(run.base.filter((i) => !run.heard.includes(i)))], run.heard.length - 1);
    else lay([...run.base], Math.max(0, run.base.indexOf(run.places[run.at])));
    tellApp();
    if (typeof showShuffle === 'function') showShuffle();
  }
  const comes = (at) => !!run && at > run.at && at < run.songs.length;
  function takeOut(at) {
    if (!comes(at)) return;
    const [gone] = run.places.splice(at, 1);
    run.base = run.base.filter((i) => i !== gone);
    lay(run.places, run.at);
  }
  function move(from, to) {
    if (!comes(from) || !comes(to) || from === to) return;
    run.places.splice(to, 0, ...run.places.splice(from, 1));
    lay(run.places, run.at);
  }
  // A song added to Up next: after the one playing (`next`), above the one in place `before.index`, or at the end.
  function insert(entry, next, before) {
    if (!run || !entry) return false;
    const end = run.places.length, at = before ? (before.index < 0 ? end : before.index) : next ? run.at + 1 : end;
    const place = run.all.push(entry) - 1;
    run.base.push(place);
    run.places.splice(Math.min(end, Math.max(run.at + 1, at)), 0, place);
    lay(run.places, run.at);
    return true;
  }
  // An update closes telnes: what's playing, and going on with it at the same place afterwards.
  const handOver = () => (run ? { id: run.id, name: run.name, songs: run.songs, at: run.at, places: run.places, all: run.all, base: run.base, shuffled: run.shuffled, heard: run.heard, fellBack: run.fellBack } : null);
  function carryOn(h, song) {
    if (!h || !Array.isArray(h.songs) || !h.songs[h.at]) return;
    // (An older telnes told only the songs it was playing.)
    const whole = Array.isArray(h.all) && Array.isArray(h.base) && Array.isArray(h.places), own = h.songs.map((_, i) => i);
    begin({ id: h.id, name: h.name, songs: h.songs, at: h.at, places: whole ? h.places : own, all: whole ? h.all : [...h.songs], base: whole ? h.base : [...own], shuffled: whole && !!h.shuffled, heard: whole && Array.isArray(h.heard) ? h.heard : own.slice(0, h.at) });
    resumeTo = song.pos > 3 ? { id: song.id, pos: Math.floor(song.pos) } : null;
    start(!!h.fellBack);
  }
  function stop() {
    if (!run) return;
    run = null;
    tellApp();
    markRows();
    redraw();
  }
  // Next, previous and shuffle, from anywhere, while a mix plays (the app sends them here).
  function onKey(cmd) {
    if (run && cmd === 'shuffle') { setShuffle(!run.shuffled); return; }
    if (run) { if (cmd === 'next') next(); else prev(); return; }
    send('mix', 0);
    send(cmd);
  }
  // Something played that the mix didn't ask for: the mix ends.
  function onPlayAsked() { if (!sending) stop(); }

  // Which row of the page is the song playing (-1: none). Its place, unless the playlist was changed since it began.
  function rowPlaying() {
    if (!run || !detailItem || detailItem.mix !== run.id) return -1;
    const now = run.songs[run.at], isIt = (x) => sameSong(x, now);
    if (run.id === OnRepeat.ID) return OnRepeat.rowOf(isIt);
    const songs = (find(run.id) || { songs: [] }).songs, place = run.places[run.at];
    return isIt(songs[place]) ? place : songs.findIndex(isIt);
  }
  function markRows() {
    const on = rowPlaying();
    all_('.mixrow').forEach((r) => {
      const now = Number(r.dataset.mixAt) === on;
      r.classList.toggle('current', now);
      Vis.markRow(r, now && !!run && run.seen);
    });
  }
  const all_ = (sel) => [...document.querySelectorAll(sel)];

  // ---------- in the heart's "Save to" list ----------
  // Each mixed playlist, and whether the song is in it.
  const savedIn = (entry) => all().map((m) => ({ id: m.id, name: m.name, on: m.songs.some((x) => sameSong(x, entry)) }));
  // Puts the song in (at the end) or takes every copy of it out; true when that worked.
  function setIn(id, entry, want) {
    return !!update(id, (m) => {
      if (!want) m.songs = m.songs.filter((x) => !sameSong(x, entry));
      else if (!m.songs.some((x) => sameSong(x, entry))) m.songs.push(entry);
    });
  }

  return { fill, fillAdd, askName, newMix, savedIn, setIn, list: all, shown, upcoming, jumpTo, takeOut, move, insert, handOver, carryOn, coverOf, coverItem, play, open, onChange(fn) { listeners.push(fn); }, entryOfNow, entryOfVideo, onState, onSpotifyPlayed, onKey, onPlayAsked, get playing() { return !!run; }, get playingName() { return run ? run.name : ''; }, get running() { return run ? { id: run.id, at: run.at, count: run.songs.length, size: run.base.length, shuffled: run.shuffled, songs: run.songs } : null; } };
})();
