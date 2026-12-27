'use strict';

// Search: the list that opens under the box while typing, the results, and the screen before anything is
// searched. Your own music (playlists, liked songs, mixes, what was heard here) is looked through on this PC
// and shows at once; YouTube Music is asked signed out (see askSignedOut in player-bridge.js), so nothing
// typed here lands in the account's search history. What goes first is decided in searchrank.js.
const Search = (() => {
  const { plainWords, sameWord, kindOf, rank, otherPartSpelling } = SearchRank;
  const box = $('q'), drop = $('searchDrop');

  // ---------- your own music, from what's already kept on this PC ----------
  const Mine = (() => {
    const STALE_MS = 60000;
    // The words of what was read before, by its name and artist: they're most of the work of reading it all again,
    // which happens each time a playlist arrives, also while typing. Only what the last reading had is kept.
    let wordsOf = new Map();
    let index = [], builtAt = -STALE_MS, builtFrom = -1, building = false, waiting = false;

    // `play`: how often it was heard here, so the version you listen to goes first.
    function build() {
      const out = [], songs = new Map(), seen = new Set();
      const before = wordsOf, now = wordsOf = new Map();
      const wordsFor = (title, by) => {
        const key = title + '\n' + (by || '');
        let w = now.get(key);
        if (w) return w;
        w = before.get(key);
        if (!w) {
          const name = plainWords(title);
          w = { name, text: by ? plainWords(title + ' ' + by) : name, same: name.join(' ') + '|' + (artistsOf(by)[0] || '') };
        }
        now.set(key, w);
        return w;
      };
      const plays = Stats.songs();
      const add = (e) => { if (!e.title || seen.has(e.key)) return; seen.add(e.key); const w = wordsFor(e.title, e.by); out.push({ ...e, name: w.name, text: w.text }); };
      const addSong = (key, entry, title, by, where, tr) => {
        // The same song in several places, or on both services, shows once, with the first place it was found in.
        if (!title) return;
        const same = wordsFor(title, by).same;
        if (songs.has(same)) return;
        songs.set(same, true);
        add({ key, kind: 'song', title, by, where, tr, entry, plays: (plays[key.slice(2)] || {}).p || 0 });
      };
      const bySongLine = (i) => ((i.artists || []).length ? i.artists.map((a) => a.name).join(', ') : artistOfItem(i));

      const lists = [...railItems, ...((Lists.get('playlists') || { shelves: [] }).shelves.flatMap((s) => s.items))].filter((i) => browseIdOf(i) && !isHidden(i));
      lists.forEach((i) => add({ key: 'l:' + browseIdOf(i), kind: 'playlist', title: i.title, by: '', where: 'Playlist', tr: true, entry: listEntry(i) }));
      Mixes.shown().forEach((m) => add({ key: 'm:' + m.id, kind: 'playlist', title: m.name, by: '', where: m.auto ? 'Playlist' : 'Mixed playlist', tr: true, entry: mixEntry(m) }));
      spotifyHomeLists().forEach((p) => add({ key: 'sp:' + p.id, kind: 'playlist', title: p.name, by: '', where: 'Spotify playlist', tr: true, entry: spListEntry(p) }));
      const albums = [...((Lists.get('albums') || { shelves: [] }).shelves.flatMap((s) => s.items)), ...Opened.list(), ...homeRecent.filter((i) => /^MPRE/.test(browseIdOf(i)))];
      albums.filter((i) => browseIdOf(i)).forEach((i) => add({ key: 'l:' + browseIdOf(i), kind: isArtistItem(i) ? 'artist' : 'album', title: i.title, by: isArtistItem(i) ? '' : bySongLine(i), where: isArtistItem(i) ? 'Artist' : 'Album', tr: true, entry: listEntry(i) }));

      const names = new Map(lists.map((i) => [browseIdOf(i), i.title]));
      const fromList = (kept, where, tr) => kept && kept.shelves.flatMap((s) => s.items).forEach((i) => { if (i.id) addSong('s:' + i.id, entryOfItem(i), i.title, bySongLine(i), where, tr); });
      fromList(Lists.get('liked') || Lists.get('browse:VLLM'), 'Liked songs', true);
      Lists.entries().forEach(([key, kept]) => { const name = key.startsWith('browse:') && names.get(key.slice(7)); if (name) fromList(kept, name, false); });
      Mixes.list().forEach((m) => m.songs.forEach((x) => {
        const id = x.src === 'sp' ? `sp:${x.album}:${x.title}` : x.id;
        addSong('s:' + id, songEntry({ id, title: x.title, artist: x.artist, art: x.art, dur: x.dur }), x.title, x.artist, m.name, false);
      }));
      const artists = new Map();
      Object.entries(plays).sort((a, b) => b[1].s - a[1].s).forEach(([id, x]) => {
        addSong('s:' + id, songEntry({ id, title: x.t, artist: x.a, art: x.art, artists: x.ar }), x.t, x.a, 'Played before', true);
        (x.ar || []).forEach((a) => { if (a.browseId && !artists.has(a.browseId)) artists.set(a.browseId, a.name); });
      });
      const pics = artistPics();
      artists.forEach((name, id) => {
        const item = { ...linkItem({ name, browseId: id }), art: (pics[id] && pics[id].art) || '' };
        add({ key: 'l:' + id, kind: 'artist', title: name, by: '', where: 'Artist', tr: true, entry: listEntry(item) });
      });
      return out;
    }
    function rebuild() {
      waiting = false;
      if (building) return;
      building = true;
      builtFrom = Lists.version;
      try { index = build(); } catch (err) { console.warn('search: your own music could not be read', err); } finally { building = false; }
      builtAt = performance.now();
    }
    // Reading everything takes a tenth of a second with 15,000 songs, so it's done while nothing else is going
    // on, and what was read before is used until then: typing never waits for it.
    function ready() {
      if (builtFrom === Lists.version && performance.now() - builtAt < STALE_MS) return index;
      if (builtFrom < 0) rebuild();
      else if (!waiting) { waiting = true; requestIdleCallback(rebuild, { timeout: 1000 }); }
      return index;
    }
    setTimeout(() => requestIdleCallback(ready), 6000);

    // 4: named just that. 3: its name starts with it. 2: every word is in its name. 1: in its name or artist.
    const starts = (texts, w) => texts.some((t) => t.startsWith(w));
    function scoreOf(e, words, loose) {
      const has = (texts, w) => starts(texts, w) || (loose && w.length > 4 && texts.some((t) => sameWord(w, t)));
      if (!words.every((w) => has(e.text, w))) return 0;
      const whole = words.join(' '), name = e.name.join(' ');
      return name === whole ? 4 : name.startsWith(whole) ? 3 : words.every((w) => has(e.name, w)) ? 2 : 1;
    }
    const KIND = { artist: 3, playlist: 2, album: 1, song: 0 };
    function find(query) {
      const words = plainWords(query);
      if (!words.length || query.trim().length < 2) return [];
      const all = ready();
      const look = (loose) => all.map((e) => ({ e, s: scoreOf(e, words, loose) })).filter((x) => x.s);
      let hits = look(false);
      if (!hits.length) hits = look(true); // (one letter wrong)
      return hits.sort((a, b) => b.s - a.s || KIND[b.e.kind] - KIND[a.e.kind] || (b.e.plays || 0) - (a.e.plays || 0)).map((x) => x.e);
    }
    return { find, ready };
  })();

  // ---------- searches made and what was opened, newest first ----------
  const MAX_RECENT = 10;
  const recents = () => { const v = stored('recentSearches', []); return Array.isArray(v) ? v.filter((q) => typeof q === 'string' && q) : []; };
  const noteSearch = (q) => store('recentSearches', [q, ...recents().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, MAX_RECENT));
  const forgetSearch = (q) => store('recentSearches', recents().filter((x) => x !== q));

  // ---------- asking YouTube Music ----------
  // What each search found, for as long as telnes is open: a filter pressed, or the same search again, is instant.
  const KEPT_ANSWERS = 40, KEPT_FOR_MS = 30 * 60000;
  const answers = new Map(); // "filter|query" -> { at, m }
  function ask(query, filter) {
    const key = filter + '|' + query.toLowerCase(), kept = answers.get(key);
    if (kept && Date.now() - kept.at < KEPT_FOR_MS) return kept.m;
    const m = fetchData({ kind: 'search', query, filter, typed: true, withAccount }).then((r) => {
      if (!r.ok) answers.delete(key); // (asked again next time)
      return r;
    });
    answers.set(key, { at: Date.now(), m });
    if (answers.size > KEPT_ANSWERS) answers.delete(answers.keys().next().value);
    return m;
  }
  // Set by "Search with my account" for that one search, when YouTube refuses searches without one.
  let withAccount = false;

  // ---------- the list under the box ----------
  const MAX_ROWS = 10, MINE_ROWS = 4, WAIT_MS = 180;
  let rows = [], active = -1, asked = '', askTimer = 0, suggested = { for: '', texts: [], items: [] };
  const suggestions = new Map();

  function choose(o) {
    closeDrop();
    MainList.fromSearch(o.run); // (a song in this list counts as one clicked in Search, whatever screen is behind it)
    if (o.key.startsWith('q:')) return;
    // (A song or playlist, not a search: what was typed has done its job.)
    box.blur();
    box.value = current === 'search' ? lastQuery : '';
  }
  // The menu of something from your own music. (A mixed playlist has none here; a Spotify song has its own.)
  const menuOf = (e) => (e.mix ? null : e.item ? () => entriesFor(e.item) : e.song ? () => spotifySongEntries(e.song) : null);
  // The song it is, for dragging it into Up next (songdrag.js).
  const songOf = (e) => (e.item && e.item.id && !browseIdOf(e.item) ? { item: e.item } : e.song ? { sp: e.song } : null);
  // A song of the results.
  function resultRow(i) {
    const row = trackRow(i, null);
    if (i.id && !browseIdOf(i)) SongDrag.from(row.matches('.track') ? row : row.querySelector('.track'), { item: i });
    return row;
  }
  // Picked from a row's menu: the list has done its job, as after a click on the row.
  const doneWithBox = () => { closeDrop(); box.blur(); box.value = current === 'search' ? lastQuery : ''; };
  const leaving = (entry) => (entry === '-' ? entry : { ...entry, run: () => { doneWithBox(); entry.run(); } });

  function rowOf(o) {
    const b = make('div', 'sdrow');
    b.setAttribute('role', 'option');
    b.id = 'sd-' + o.key.replace(/[^\w-]/g, '_');
    b.setAttribute('aria-selected', 'false');
    const pic = o.cover ? coverBox({ cover: o.cover, icon: o.icon }, 'thumb sdart' + (o.round ? ' round' : ''), 80) : make('span', 'sdart sdicon');
    if (!o.cover) pic.append(svgIcon(o.icon || 'search'));
    const txt = make('span', 'txt'), t1 = make('span', 't1');
    // What was typed stays plain and the rest is bold: the eye goes to what each row adds.
    if (o.typed && o.title.toLowerCase().startsWith(o.typed.toLowerCase())) t1.append(make('span', 'sdtyped', o.title.slice(0, o.typed.length)), o.title.slice(o.typed.length));
    else t1.textContent = o.title;
    txt.append(t1);
    if (o.by || o.where) {
      const sub = make('span', 't2');
      if (o.by) sub.append(o.by);
      if (o.by && o.where) sub.append(' · ');
      if (o.where) { const w = make('span', '', o.where); if (o.tr) w.dataset.tr = ''; sub.append(w); }
      txt.append(sub);
    }
    b.append(pic, txt);
    b.addEventListener('click', () => choose(o));
    b.addEventListener('pointermove', () => { if (rows[active] !== o) setActive(rows.indexOf(o)); });
    if (o.forget) {
      const x = make('button', 'ib sdforget');
      x.type = 'button';
      x.tabIndex = -1;
      x.title = 'Remove';
      x.setAttribute('aria-label', 'Remove: ' + o.title);
      x.append(svgIcon('close'));
      x.addEventListener('click', (e) => { e.stopPropagation(); o.forget(); showDrop(); });
      b.append(x);
    }
    if (o.menu) b.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      setActive(rows.indexOf(o));
      SongMenu.open(e.clientX, e.clientY, o.menu().map(leaving), () => { if (!pressing && document.activeElement !== box) closeDrop(); });
    });
    if (o.song) SongDrag.from(b, o.song, () => { pressing = false; doneWithBox(); });
    o.el = b;
    return b;
  }
  const searchRow = (q, typed, icon = 'search') => ({ key: 'q:' + q.toLowerCase(), title: q, typed, icon, run: () => run(q) });
  // (Something with no picture gets the square with a note.)
  const filled = (cover) => (img, size) => { cover(img, size); if (!img.getAttribute('src')) img.src = NO_COVER; };
  const mineRow = (e) => ({
    key: e.key, title: e.title, by: e.by, where: e.where, tr: e.tr, icon: e.entry.icon, round: e.kind === 'artist', run: e.entry.open, menu: menuOf(e.entry), song: songOf(e.entry),
    cover: e.entry.cover ? filled(e.entry.cover) : e.entry.item ? filled((img, size) => setItemCover(img, e.entry.item, size)) : null,
  });
  const itemRow = (i) => {
    const kind = kindOf(i), word = { artist: 'Artist', album: 'Album', playlist: 'Playlist', song: 'Song', video: 'Video' }[kind];
    return { key: (i.id ? 's:' + i.id : 'l:' + browseIdOf(i)), title: i.title, by: kind === 'artist' ? '' : artistOfItem(i), where: word, tr: true, round: kind === 'artist', cover: filled((img, size) => setItemCover(img, i, size)), run: () => openItem(i), menu: menuOf({ item: i }), song: songOf({ item: i }) };
  };

  function rowsNow() {
    const typed = box.value.trim(), low = typed.toLowerCase();
    // (The Search screen before a search shows these already.)
    if (!typed && current === 'search' && body.dataset.start) return [];
    if (!typed) return recents().slice(0, MAX_ROWS).map((q) => ({ ...searchRow(q, '', 'retry'), forget: () => forgetSearch(q) }));
    const out = [], seen = new Set();
    const put = (r) => { if (out.length < MAX_ROWS && !seen.has(r.key)) { seen.add(r.key); out.push(r); } };
    const mine = Mine.find(typed);
    mine.slice(0, MINE_ROWS).forEach((e) => put(mineRow(e)));
    recents().filter((q) => q.toLowerCase().startsWith(low) && q.toLowerCase() !== low).slice(0, 2).forEach((q) => put({ ...searchRow(q, typed, 'retry'), forget: () => forgetSearch(q) }));
    // What came for the letters before these still helps until the new answer is here, if it still fits.
    const fits = suggested.for === low ? () => true : (t) => t.toLowerCase().startsWith(low);
    // (An artist or song to open, already there as one of yours, isn't said twice.)
    const names = new Set(mine.slice(0, MINE_ROWS).map((e) => plainWords(e.title).join(' ') + '|' + (artistsOf(e.by)[0] || '')));
    const items = suggested.items.filter((i) => ['artist', 'album', 'song', 'video'].includes(kindOf(i)) && fits(i.title) && !names.has(plainWords(i.title).join(' ') + '|' + (kindOf(i) === 'artist' ? '' : artistsOf(artistOfItem(i))[0] || '')));
    const texts = suggested.texts.filter((t) => fits(t) && t.toLowerCase() !== low);
    const room = MAX_ROWS - out.length, forItems = Math.min(items.length, 3);
    texts.slice(0, Math.max(0, room - forItems)).forEach((t) => put(searchRow(t, typed)));
    items.forEach((i) => put(itemRow(i)));
    return out;
  }

  function setActive(n) {
    active = n;
    rows.forEach((r, i) => { r.el.classList.toggle('on', i === n); r.el.setAttribute('aria-selected', String(i === n)); });
    if (rows[n]) { box.setAttribute('aria-activedescendant', rows[n].el.id); rows[n].el.scrollIntoView({ block: 'nearest' }); } else box.removeAttribute('aria-activedescendant');
  }
  function showDrop() {
    if (document.activeElement !== box || pressing) return; // (a row pressed stays the one that's clicked or dragged)
    const was = rows[active] && rows[active].key;
    rows = rowsNow();
    drop.replaceChildren(...rows.map(rowOf));
    const open = rows.length > 0;
    drop.hidden = !open;
    box.setAttribute('aria-expanded', String(open));
    // The row picked with the arrows stays picked when the answer for it lands.
    setActive(was ? rows.findIndex((r) => r.key === was) : -1);
  }
  function closeDrop() {
    clearTimeout(askTimer);
    asked = '';
    drop.hidden = true;
    rows = [];
    setActive(-1);
    box.setAttribute('aria-expanded', 'false');
  }
  const dropOpen = () => !drop.hidden;

  function typing() {
    showDrop();
    clearTimeout(askTimer);
    const typed = box.value.trim(), low = typed.toLowerCase();
    asked = low;
    if (low.length < 2 || offline || suggested.for === low) return;
    const take = (m) => { suggested = { for: low, ...m }; if (asked === low) showDrop(); };
    if (suggestions.has(low)) { take(suggestions.get(low)); return; }
    askTimer = setTimeout(async () => {
      const m = await fetchData({ kind: 'suggest', input: typed }, 5000);
      if (!m.ok) return; // (your own music and the search itself still work)
      const found = { texts: m.suggestions || [], items: (m.shelves || []).flatMap((s) => s.items) };
      if (suggestions.size > 200) suggestions.clear();
      suggestions.set(low, found);
      if (asked === low) take(found);
    }, WAIT_MS);
  }

  // The list stays while one of its rows is pressed or has its menu open, though the box loses the focus then.
  let pressing = false, quiet = false;
  box.addEventListener('focus', () => { if (quiet) return; Mine.ready(); showDrop(); });
  box.addEventListener('input', typing);
  box.addEventListener('blur', () => { if (!pressing && !SongMenu.isOpen()) closeDrop(); });
  // (A click in the list doesn't take the box's focus away. A song's row has to let the press through, or it couldn't
  // be dragged: there the box gets its focus back when the button is let go.)
  drop.addEventListener('pointerdown', (e) => {
    pressing = true;
    const row = e.target.closest('.sdrow');
    if (!row || !row.draggable || e.target.closest('button')) e.preventDefault();
    SongMenu.close();
  });
  window.addEventListener('pointerup', () => {
    if (!pressing) return;
    pressing = false;
    if (!dropOpen() || document.activeElement === box) return;
    quiet = true;
    box.focus({ preventScroll: true });
    quiet = false;
  });
  window.addEventListener('pointercancel', () => { pressing = false; }); // (a drag began: the row closes the list itself)
  // Clicking into the box selects what's there, ready to type over it.
  let justFocused = false;
  box.addEventListener('focus', () => { justFocused = !quiet; });
  box.addEventListener('click', () => { if (justFocused) box.select(); justFocused = false; if (!dropOpen()) showDrop(); });
  box.addEventListener('keydown', (e) => {
    justFocused = false;
    if (e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!dropOpen()) { showDrop(); if (!dropOpen()) return; }
      const n = rows.length, down = e.key === 'ArrowDown';
      // (-1 is the box itself, between the last row and the first.)
      setActive(down ? (active + 1 >= n ? -1 : active + 1) : (active < 0 ? n - 1 : active - 1));
      return;
    }
    if (e.key === 'Enter' && rows[active]) {
      e.preventDefault();
      choose(rows[active]);
      return;
    }
    if (e.key === 'Delete' && rows[active] && rows[active].forget) { e.preventDefault(); rows[active].forget(); showDrop(); return; }
    if (e.key !== 'Escape') return;
    // Esc closes the list, then empties the box, then leaves it. The screen behind stays.
    e.preventDefault();
    e.stopPropagation();
    if (dropOpen()) closeDrop();
    else if (box.value) box.value = '';
    else box.blur();
  });
  $('searchForm').addEventListener('submit', (e) => { e.preventDefault(); closeDrop(); run(box.value); });
  $('searchGo').addEventListener('click', () => { closeDrop(); if (box.value.trim()) run(box.value); else { lastQuery = ''; showStart(); showView('search'); box.focus(); } });

  // ---------- the results ----------
  const FILTERS = { all: ['all', 'songs'], songs: ['songs', 'all'], artists: ['artists'], albums: ['albums'], playlists: ['featured', 'playlists'], videos: ['videos'] };
  // The second answer is waited for this long after the first; then what's here shows.
  const SECOND_WAIT_MS = 700, ARTIST_WAIT_MS = 2500;
  const MINE_TILES = 4;
  const songRows = () => (matchMedia('(min-width: 2000px)').matches ? 14 : 7); // (beside the best match, in two columns on a large window: big.css)
  let filter = 'all', turn = 0;
  const body = $('searchBody');

  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  function setFilter(name) {
    filter = name;
    all('.chip[data-filter]').forEach((x) => { x.classList.toggle('on', x.dataset.filter === name); x.setAttribute('aria-pressed', String(x.dataset.filter === name)); });
  }

  function run(text, options = {}) {
    const query = String(text).trim().replace(/\s+/g, ' ').slice(0, 200);
    if (document.activeElement === box) box.blur();
    if (!query) { lastQuery = ''; showStart(); showView('search'); return; }
    // (A new search starts at All again; the same one keeps the filter it had.)
    setFilter(options.filter || (query === lastQuery ? filter : 'all'));
    withAccount = !!options.withAccount;
    lastQuery = query;
    noteSearch(query);
    showView('search');
    box.value = query;
    $('view-search').scrollTop = 0;
    draw(query, withAccount);
  }

  async function draw(query, account) {
    const mine = ++turn, live = () => mine === turn;
    delete body.dataset.start;
    $('searchChips').hidden = false;
    const own = filter === 'all' ? ownSection(query) : null, slot = make('div', 'searchslot');
    slot.append(filter === 'all' ? skeleton() : skeletonRows(8));
    slot.setAttribute('aria-busy', 'true');
    body.replaceChildren(...(own ? [own] : []), slot);
    // (Google's question about cookies still stands before YouTube Music: nothing there can answer.)
    const asked = Welcome.question();
    if (asked) { slot.removeAttribute('aria-busy'); slot.replaceChildren(asked); return; }
    const got = {}, asks = FILTERS[filter].map((f) => ask(query, f).then((m) => { got[f] = m; return m; }));
    const part = filter === 'all' || filter === 'songs' ? otherPartSpelling(query) : '';
    if (part) asks.push(ask(part, 'songs').then((m) => { got.other = m; return m; }));
    withAccount = false;
    // The first good answer, then a moment for the other: drawn once, so no row moves under the mouse.
    await Promise.race([Promise.all(asks), Promise.any(asks.map((a) => a.then((m) => (m.ok ? m : Promise.reject(m))))).catch(() => Promise.all(asks))]);
    await Promise.race([Promise.all(asks), pause(SECOND_WAIT_MS)]);
    // The answer a filter is about is always waited for: without the one of everything there's no best match,
    // no artists, albums or videos. The songs show meanwhile, and stay where they are.
    const needed = filter === 'playlists' ? Promise.all(asks) : asks[0];
    let early = null;
    if (!got[FILTERS[filter][0]] && filter === 'all' && got.songs && got.songs.ok && live()) early = drawEarly(slot, rank({ songs: got.songs.shelves }, query));
    await needed;
    if (!live()) return;
    slot.removeAttribute('aria-busy');
    if (!Object.values(got).some((m) => m.ok)) { slot.replaceChildren(problem(query, Object.values(got))); return; }
    const shelves = (f) => (got[f] && got[f].ok ? got[f].shelves : []);
    const found = () => rank({ all: shelves('all'), songs: shelves('songs'), other: shelves('other'), artists: shelves('artists'), albums: shelves('albums') }, query);
    if (filter === 'all') drawAll(slot, found(), live, account, early);
    else if (filter === 'songs') drawSongs(slot, found(), shelves('songs'), account);
    else drawList(slot, filter, FILTERS[filter].map(shelves), account);
    Motion.reveal(slot);
    // An answer that comes later only adds songs at the end of the list.
    if (Object.keys(got).length < asks.length) Promise.all(asks).then(() => { if (!live()) return; slot.late = found(); if (slot.addLate) slot.addLate(slot.late); });
  }

  // What went wrong, and what can be done about it.
  function problem(query, answered) {
    if (offline || answered.some((m) => m.offline)) return emptyState('You\'re offline', 'Your downloads still play, and your own music can still be found here.', { label: 'Try again', run: () => run(query, { filter }) });
    if (answered.some((m) => m.refused)) {
      const e = emptyState('YouTube isn\'t answering searches right now', 'It limits searches made without an account for a while. You can wait a few minutes, or make this search with your account. It then shows in your YouTube search history.',
        { label: 'Search with my account', run: () => run(query, { filter, withAccount: true }) });
      return e;
    }
    return emptyState('YouTube Music didn\'t answer', 'Your connection may have dropped for a moment.', { label: 'Try again', run: () => run(query, { filter }) });
  }

  // ---- your own music ----
  function mineTile(e) {
    const o = mineRow(e);
    const b = make('button', 'row');
    b.type = 'button';
    b.addEventListener('click', o.run);
    if (o.menu) b.addEventListener('contextmenu', (ev) => { ev.preventDefault(); ev.stopPropagation(); SongMenu.open(ev.clientX, ev.clientY, o.menu()); });
    const pic = coverBox({ cover: o.cover, icon: o.icon }, 'thumb' + (o.round ? ' round' : ''), 140);
    const txt = make('span', 'txt'), sub = make('span', 't2');
    if (e.by) sub.append(e.by + ' · ');
    const w = make('span', '', e.where);
    if (e.tr) w.dataset.tr = '';
    sub.append(w);
    txt.append(make('span', 't1', e.title), sub);
    b.append(pic, txt);
    if (o.song) SongDrag.from(b, o.song);
    return b;
  }
  function ownSection(query) {
    const hits = Mine.find(query);
    if (!hits.length) return null;
    const sec = make('section', 'ownmusic'), grid = make('div', 'tilegrid');
    const show = (n) => grid.replaceChildren(...hits.slice(0, n).map(mineTile));
    show(MINE_TILES);
    const head = rowHead('In your music');
    if (hits.length > MINE_TILES) {
      const more = make('button', 'textbtn', 'Show more');
      more.type = 'button';
      let open = false;
      more.addEventListener('click', () => { open = !open; show(open ? 24 : MINE_TILES); more.textContent = open ? 'Show less' : 'Show more'; });
      head.append(more);
    }
    sec.append(head, grid);
    return sec;
  }

  // ---- everything ----
  // The songs alone, while the rest is still on its way.
  function drawEarly(slot, r) {
    if (!r.songs.length) return null;
    const layout = make('div', 'searchlay'), side = make('div', 'searchlist'), list = make('div', 'tracks'), shown = new Set();
    const good = r.songs.filter((g) => g.related), use = (good.length >= 4 ? good : r.songs).slice(0, songRows());
    use.forEach((g) => { shown.add(g.item.id); list.append(songGroup(g)); });
    side.append(rowHead('Songs', false, () => run(lastQuery, { filter: 'songs' })), list);
    layout.append(skeletonCard(), side);
    slot.replaceChildren(layout, skeletonRow('Albums'));
    return { side, list, shown };
  }
  function drawAll(slot, r, live, account, early) {
    const top = r.top;
    if (!top) { slot.replaceChildren(emptyState('No results', 'Try another spelling, or fewer words.')); return; }
    const kind = kindOf(r.top), isArtist = kind === 'artist', layout = make('div', 'searchlay');
    const { side, list, shown } = early || { side: make('div', 'searchlist'), list: make('div', 'tracks'), shown: new Set() };
    const card = topCard(r, isArtist);
    layout.append(card.el, side);
    const songs = (groups) => groups.filter((g) => g.item !== r.top && !shown.has(g.item.id)).map((g) => { shown.add(g.item.id); return songGroup(g); });
    const head = (title, more) => rowHead(title, false, more);
    const allSongs = () => run(lastQuery, { filter: 'songs' });
    const sections = make('div', 'searchmore');
    slot.replaceChildren(layout, sections);

    const row = (title, items, name) => homeRow(title, items.slice(0, 12).map(entryOfItem), { seeAll: () => run(lastQuery, { filter: name }) });
    // The versions of the song in the big card go first beside it.
    const topOwn = r.topVersions.length && r.topIsSong ? versionsOf(r.topVersions, 'More versions of this song') : null;
    const rest = () => {
      const good = r.songs.filter((g) => g.related), use = good.length >= 4 ? good : r.songs;
      const add = (groups) => { const free = songRows() - list.children.length; if (free > 0) list.append(...songs(groups.filter((g) => g.item !== top && !shown.has(g.item.id)).slice(0, free))); };
      // (Rows already on screen stay where they are; there's only more under them.)
      if (!early) { side.replaceChildren(head('Songs', allSongs), list); list.replaceChildren(...(topOwn ? [topOwn] : [])); }
      add(use);
      if (!list.children.length) side.replaceChildren(make('p', 'note', 'No songs found.'));
      slot.addLate = (late) => { add(late.songs.filter((g) => g.related)); if (list.children.length && !list.isConnected) side.replaceChildren(head('Songs', allSongs), list); };
      if (slot.late) slot.addLate(slot.late);
    };
    const others = (albums, extra = []) => {
      const artists = r.artists.filter((i) => i !== r.top), videos = r.videos.filter((v) => v !== r.top);
      const parts = isArtist ? [albums, ...extra, row('Artists', artists, 'artists')] : [row('Artists', artists, 'artists'), albums];
      sections.replaceChildren(...[...parts, row('Videos', videos, 'videos'), row('Playlists', r.playlists, 'playlists')].filter(Boolean));
    };
    const foundAlbums = row('Albums', r.albums.filter((i) => i !== r.top), 'albums');
    if (!isArtist) { rest(); others(foundAlbums); return; }

    // An artist: their most played songs and their albums, from their own page.
    if (!early) side.replaceChildren(head('Top songs', () => openItem(r.top)), skeletonRows(5));
    sections.replaceChildren(skeletonRow('Albums'));
    Promise.race([fetchData({ kind: 'browse', browseId: browseIdOf(r.top), forSearch: !account, typed: true }), pause(ARTIST_WAIT_MS).then(() => ({ ok: false }))]).then((m) => {
      if (!live()) return;
      const page = m.ok ? m.shelves : [];
      // (Known by what's in them: their names are in the page's language.)
      const best = page.find((s) => s.items.filter((i) => i.id && !browseIdOf(i)).length >= 3 && s.items.some((i) => !i.isVideo));
      const isAlbums = (s) => s.items.length > 0 && s.items.every((i) => /^MPRE/.test(browseIdOf(i)));
      const albumShelves = page.filter(isAlbums).slice(0, 2);
      if (m.ok && m.header) card.artist(m.header);
      if (best && !early) {
        side.replaceChildren(head('Top songs', () => openItem(r.top)), list);
        const its = best.items.filter((i) => i.id);
        its.forEach((i) => shown.add(i.id));
        list.replaceChildren(...its.map(resultRow), ...songs(r.songs.filter((g) => g.related && !its.some((i) => plainWords(i.title).join() === plainWords(g.item.title).join()))).slice(0, Math.max(0, songRows() - its.length)));
      } else rest();
      const seeAll = (s) => (s.seeAll ? () => openDetail({ title: s.title, subtitle: r.top.title, art: '', endpoint: s.seeAll, notYours: true }) : () => openItem(r.top));
      const theirs = albumShelves.map((s) => homeRow(s.title || 'Albums', s.items.slice(0, 20).map(entryOfItem), { seeAll: seeAll(s) }));
      others(theirs[0] || foundAlbums, theirs.slice(1));
    });
  }

  // The best match, large: what it is, a play button, and its menu.
  function topCard(r, isArtist) {
    const top = r.top, isSong = !!top.id, el = make('section', 'topresult');
    el.setAttribute('aria-label', 'Top result');
    attachMenu(el, top);
    const img = make('img', 'topart' + (isArtist ? ' round' : ''));
    img.alt = '';
    setItemCover(img, top, 680);
    const open = make('button', 'topopen');
    open.type = 'button';
    open.addEventListener('click', () => openItem(top));
    const title = make('span', 'toptitle', top.title);
    title.dataset.notr = '';
    open.append(img, title);
    const sub = make('p', 't2 wrap topsub');
    fillLinked(sub, top.subtitle || '', top);
    const play = make('button', 'btn primary');
    play.type = 'button';
    play.setAttribute('aria-label', 'Play: ' + top.title);
    play.append(svgIcon('play', 'fi'), 'Play');
    // (An artist plays from their page once it's here; until then, and without one, their most played song.)
    let artistPlay = null;
    const firstSong = r.songs.map((g) => g.item).find((i) => (i.artists || []).some((a) => a.browseId === browseIdOf(top)));
    play.addEventListener('click', () => {
      if (isSong) playItem(top);
      else if (!isArtist) playList(top);
      else if (artistPlay) send('play', 0, JSON.stringify(artistPlay));
      else if (firstSong) MainList.asIs(() => playItem(firstSong)); // (the artist, not that one song)
      else openItem(top);
    });
    const buttons = make('div', 'topbtns');
    buttons.append(play);
    if (isSong) {
      const by = (top.artists || []).map((a) => a.name).join(', ') || top.subtitle;
      const add = rowAction('Add to playlist', ADD_ICON, () => openAddDialog(top.id, top.title, by, Mixes.entryOfVideo(top.id, top.title, by, top)));
      add.classList.add('round');
      buttons.append(add);
    } else {
      const go = make('button', 'btn', 'Open');
      go.type = 'button';
      go.setAttribute('aria-label', 'Open: ' + top.title);
      go.addEventListener('click', () => openItem(top));
      buttons.append(go);
    }
    if (!isArtist) { const more = menuButton(top); more.classList.add('round'); buttons.append(more); }
    el.append(make('span', 'lab', 'Top result'), open, sub, buttons);
    if (isSong) SongDrag.from(el, { item: top });
    return { el, artist: (header) => { artistPlay = header.play || null; if (!safeArt(top.art) && header.art) setCover(img, header.art, 680); } };
  }

  // ---- a song and its other versions, closed until asked for ----
  function versionsOf(items, label) {
    const wrap = make('div', 'versions'), b = make('button', 'versbtn'), list = make('div', 'tracks verslist');
    b.type = 'button';
    b.setAttribute('aria-expanded', 'false');
    b.append(svgIcon('expand'), make('span', '', label));
    list.hidden = true;
    b.addEventListener('click', () => {
      if (!list.children.length) list.append(...items.map(resultRow));
      list.hidden = !list.hidden;
      b.setAttribute('aria-expanded', String(!list.hidden));
      if (!list.hidden) Motion.reveal(wrap);
    });
    wrap.append(b, list);
    return wrap;
  }
  function songGroup(g) {
    const row = resultRow(g.item);
    if (!g.versions.length) return row;
    const wrap = make('div', 'songgroup');
    wrap.append(row, versionsOf(g.versions, g.versions.length === 1 ? '1 more version' : `${g.versions.length} more versions`));
    return wrap;
  }

  // ---- one kind only ----
  function drawSongs(slot, r, shelves, account) {
    const groups = r.songs.filter((g) => kindOf(g.item) === 'song');
    if (!groups.length) { slot.replaceChildren(emptyState('No songs found', 'Try another spelling, or look under All: some music is only there as a video.')); return; }
    const list = make('div', 'tracks'), others = make('div', 'tracks'), head = make('h2', 'sec', 'Less related');
    const seen = new Set();
    const put = (gs) => gs.filter((g) => !seen.has(g.item.id)).forEach((g) => { seen.add(g.item.id); g.versions.forEach((v) => seen.add(v.id)); (g.related ? list : others).append(songGroup(g)); head.hidden = !others.children.length; });
    head.hidden = true;
    put(groups);
    slot.replaceChildren(list, head, others);
    slot.addLate = (late) => put(late.songs.filter((g) => kindOf(g.item) === 'song'));
    more(others.children.length ? others : list, shelves, (items) => put(items.filter((i) => i.id && !i.isVideo).map((item) => ({ item, versions: [], related: !others.children.length }))), account);
  }
  function drawList(slot, name, answered, account) {
    const kind = { artists: 'artist', albums: 'album', playlists: 'playlist', videos: 'video' }[name];
    const seen = new Set(), key = (i) => i.id || browseIdOf(i);
    const fits = (i) => kindOf(i) === kind && !seen.has(key(i)) && seen.add(key(i));
    const items = answered.flat().flatMap((s) => s.items).filter(fits);
    if (!items.length) { slot.replaceChildren(emptyState('No results', 'Try another spelling, or fewer words.')); return; }
    const list = make('div', kind === 'video' ? 'tracks' : 'sqgrid');
    const put = (more) => list.append(...more.map((i) => (kind === 'video' ? resultRow(i) : sqCard(entryOfItem(i)))));
    put(items);
    slot.replaceChildren(list);
    more(list, answered[answered.length - 1], (next) => put(next.filter(fits)), account);
  }
  // (The rest of a list is asked for the way its start was: signed out, unless that search was made with the account.)
  const more = (list, shelves, put, account) => addLoadMore(list, (shelves.find((s) => s.more) || {}).more, '/search', put, account ? { withAccount: true } : { typed: true });

  // ---- while waiting: the shape of what's coming ----
  function skeletonRows(n) {
    const list = make('div', 'skelrows');
    list.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < n; i++) {
      const r = make('div', 'skelcard skelrow'), t = make('div', 'skeltxt');
      t.append(make('i', 'skelln'), make('i', 'skelln short'));
      r.append(make('i', 'skelthumb'), t);
      list.append(r);
    }
    return list;
  }
  function skeletonCard() {
    const top = make('div', 'topresult skelcard');
    top.append(make('i', 'topart'), make('i', 'skelln'), make('i', 'skelln short'));
    return top;
  }
  function skeleton() {
    const layout = make('div', 'searchlay'), top = skeletonCard();
    const side = make('div', 'searchlist');
    side.append(rowHead('Songs'), skeletonRows(songRows()));
    layout.append(top, side);
    return layout;
  }

  // ---------- before searching: what you searched and opened last ----------
  function showStart() {
    turn++; // (an answer still on its way isn't wanted any more)
    body.dataset.start = '1';
    $('searchChips').hidden = true;
    const parts = [], searches = recents();
    if (searches.length) {
      const chips = make('div', 'recent');
      chips.append(...searches.map((q) => {
        const wrap = make('span', 'recentchip'), b = make('button', 'chip', q), x = make('button', 'ib');
        b.type = x.type = 'button';
        b.dataset.notr = '';
        b.addEventListener('click', () => run(q));
        x.title = 'Remove';
        x.setAttribute('aria-label', 'Remove: ' + q);
        x.append(svgIcon('close'));
        x.addEventListener('click', () => { forgetSearch(q); showStart(); });
        wrap.append(b, x);
        return wrap;
      }));
      const head = rowHead('Recent searches'), clear = make('button', 'textbtn', 'Clear all');
      clear.type = 'button';
      clear.addEventListener('click', () => { store('recentSearches', []); showStart(); toast('Recent searches cleared'); });
      head.append(clear);
      parts.push(head, chips);
    }
    const opened = Opened.list();
    const row = homeRow('Opened lately', opened.map(entryOfItem));
    if (row) parts.push(row);
    if (!parts.length) parts.push(emptyState('Search for music', 'Songs, artists, albums and playlists. Your own music shows as you type.'));
    body.replaceChildren(...parts);
  }

  all('.chip[data-filter]').forEach((c) => c.addEventListener('click', () => {
    if (!lastQuery || c.dataset.filter === filter) return;
    run(lastQuery, { filter: c.dataset.filter });
  }));

  // The search belongs to its screen: elsewhere the box is empty, ready for the next one.
  function viewChanged(name) {
    if (document.activeElement !== box) box.value = name === 'search' ? lastQuery : '';
    if (name === 'search' && !body.children.length) showStart();
  }
  // Ctrl + K, Ctrl + F and "/": into the box from anywhere. The screen stays until something is searched.
  function focus() {
    if (bigLyrics) setBigLyrics(false);
    box.focus();
    box.select();
  }
  return { run, focus, viewChanged, showStart, refreshStart: () => { if (body.dataset.start) showStart(); } };
})();
