'use strict';

// The Playlists page (2026-12-23): every playlist in one place, from YouTube Music, from Spotify and the mixed ones
// telnes keeps, with pins on top, filters, sorting and a box to find one; albums and what was played lately are its
// other two tabs. The same pins make up the left bar. It also looks after what a playlist's own page has besides its
// songs: the "..." menu, the line about its link with the other service, and when it was played last.
// A playlist is known by the keys Home uses: "l:" and YouTube's page id, "m:" and a mixed one's id, "sp:" and Spotify's.
const PlaylistsModel = {
  SORTS: [['played', 'Lately played'], ['name', 'Name'], ['songs', 'Most songs']],

  /** The list in the order asked for. `heard`: key -> when it was last played (counted since 2026-12-23). Those never
   *  counted follow: the ones opened lately (`opened`, keys), then by how lately their songs were heard (`lately`, a
   *  number for a key, lower is later), then as they came. `was`: the keys as shown before, which stay in place. */
  order(list, { sort = 'played', heard = {}, opened = [], lately = () => Infinity, was = [] } = {}) {
    const place = new Map(list.map((e, i) => [e.key, i])), before = new Map(was.map((k, i) => [k, i]));
    const num = (a, b) => (a === b ? 0 : a < b ? -1 : 1);
    const at = (e) => { const i = opened.indexOf(e.key); return i < 0 ? Infinity : i; };
    const by = {
      played: (a, b) => num(heard[b.key] || 0, heard[a.key] || 0) || num(at(a), at(b)) || num(lately(a.key), lately(b.key)),
      name: (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true }),
      songs: (a, b) => num(b.count || 0, a.count || 0),
    }[sort] || (() => 0);
    const sorted = [...list].sort((a, b) => by(a, b) || place.get(a.key) - place.get(b.key));
    if (!was.length) return sorted;
    // (Coming back from a playlist: nothing has moved. One that is new goes first, as it was just made or found.)
    return sorted.map((e, i) => [before.has(e.key) ? before.get(e.key) : -1, i, e]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
  },

  /** What stands where: { pinned, rest, spotify }. `list` is in order; `pins` are keys. A playlist linked with one on
   *  the other service shows once, as the YouTube Music one (`twin`: the other one's key), except among Spotify's own.
   *  Unless `free` (Settings), Spotify's playlists keep to a group of their own, their pinned ones first. */
  groups(list, { pins = [], chip = 'all', words = [], free = false } = {}) {
    const there = new Set(list.map((e) => e.key));
    const among = {
      all: (e) => !(e.kind === 'sp' && e.twin && there.has(e.twin)),
      yt: (e) => e.kind === 'yt', sp: (e) => e.kind === 'sp', mixed: (e) => e.kind === 'mix', downloaded: (e) => !!e.downloaded,
    }[chip];
    const shown = list.filter((e) => among(e) && words.every((w) => e.find.includes(w)));
    const pinAt = (e) => { const at = [pins.indexOf(e.key), e.twin && there.has(e.twin) ? pins.indexOf(e.twin) : -1].filter((i) => i >= 0); return at.length ? Math.min(...at) : -1; };
    const apart = (e) => !free && chip === 'all' && e.kind === 'sp';
    const pinnedFirst = (some) => [...some.filter((e) => pinAt(e) >= 0).sort((a, b) => pinAt(a) - pinAt(b)), ...some.filter((e) => pinAt(e) < 0)];
    const own = shown.filter((e) => !apart(e));
    return {
      pinned: own.filter((e) => pinAt(e) >= 0).sort((a, b) => pinAt(a) - pinAt(b)),
      rest: own.filter((e) => pinAt(e) < 0),
      spotify: pinnedFirst(shown.filter(apart)),
    };
  },

  /** What the left bar shows for these pins, in their order. A linked pair is one playlist there too, whichever of
   *  the two was pinned: the YouTube Music one stands for both. */
  bar(list, pins) {
    const by = new Map(list.map((e) => [e.key, e])), shown = pins.map((k) => by.get(k)).filter(Boolean);
    return [...new Set(shown.map((e) => (e.kind === 'sp' && by.get(e.twin)) || e))];
  },

  /** When a playlist was played last: a linked one also counts when it was played on the other service. */
  lastOf: (heard, key, twin) => Math.max(heard[key] || 0, (twin && heard[twin]) || 0),
  /** The key of the playlist a YouTube Music song plays from ('' for a radio, an album or none). */
  listKey(playlistId) {
    const id = String(playlistId || '').replace(/^VL/, '');
    return id && !/^(RD|OLAK|PPSV)/.test(id) ? 'l:VL' + id : '';
  },

  /** How lately a playlist's songs were heard, for ordering only: the place of its third in `recent` (song id ->
   *  place), so one song shared with another playlist doesn't count as playing it. */
  lately(ids, recent) {
    const places = ids.map((id) => recent.get(id)).filter((p) => p !== undefined).sort((a, b) => a - b);
    const need = Math.min(3, ids.length);
    return need && places.length >= need ? places[need - 1] : Infinity;
  },

  /** How many Spotify playlists have no known number of songs. (The DJ has none to know.) */
  uncounted: (list) => list.filter((e) => e.kind === 'sp' && !e.count && !e.dj).length,
  uncountedSays: (n) => (n === 1 ? 'Spotify doesn\'t say how many songs one of these has, so it comes last. Open it once and telnes remembers.'
    : `Spotify doesn't say how many songs ${n} of these have, so they come last. Open one once and telnes remembers.`),

  /** "today", "yesterday", "5 days ago", or the date. */
  when(at, now = Date.now(), locale = undefined) {
    const day = (t) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
    const days = Math.round((day(now) - day(at)) / 86400000);
    if (days <= 0) return 'today';
    if (days === 1) return 'yesterday';
    if (days < 14) return `${days} days ago`;
    const year = new Date(at).getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' };
    return 'on ' + new Date(at).toLocaleDateString(locale, { day: 'numeric', month: 'short', ...year }).replace(/\.$/, '');
  },

  /** "45 minutes", "4 hours 12 minutes", "24 hours". */
  length(secs) {
    const mins = Math.max(1, Math.round(secs / 60)), n = (x, word) => `${x} ${word}${x === 1 ? '' : 's'}`;
    if (mins < 60) return n(mins, 'minute');
    if (mins >= 600) return n(Math.round(mins / 60), 'hour');
    return n(Math.floor(mins / 60), 'hour') + (mins % 60 ? ' ' + n(mins % 60, 'minute') : '');
  },
};

if (typeof module !== 'undefined' && module.exports) module.exports = PlaylistsModel;
else window.Playlists = (() => {
  const M = PlaylistsModel, LIKED = 'VLLM', MOST_HEARD = 300, NOTE_AGAIN = 5 * 60000;
  const keyOf = itemKey; // (app.js: the key of a playlist's page)

  // ---------- what is kept on this PC ----------
  // The pins, in the left bar's order. (null: not chosen yet. Until YouTube Music has said which playlists there are,
  // the bar shows them all, as it did before pins; then those become the pins, so nothing vanishes from it.)
  let pins = stored('pinnedLists', null);
  if (!Array.isArray(pins)) pins = null;
  let heard = stored('listHeard', {}) || {};
  let sort = stored('plSort', 'played');
  if (!M.SORTS.some(([id]) => id === sort)) sort = 'played';
  const pinsNow = () => pins || railItems.filter((i) => !isHidden(i)).map((i) => 'l:' + browseIdOf(i));
  // (Pinned before YouTube Music ever said which playlists there are: those are still to come to the bar, see fresh.
  // Without this they never did. 2026-12-24)
  let early = !!stored('pinsEarly', false);
  function keepPins(list) {
    if (early !== (early = !answered && !railItems.length && (early || !pins))) store('pinsEarly', early);
    pins = [...new Set(list)];
    store('pinnedLists', pins);
    drawBar();
    render();
    markPage();
  }
  // The other half of a linked playlist ('' when there's none, or when it can't be shown now: hidden, gone, Spotify off).
  function twinOf(key) {
    const sp = key.startsWith('sp:'), link = sp ? PlLink.linkedFrom(key.slice(3)) : key.startsWith('l:VL') ? PlLink.linkFor(key.slice(4)) : null;
    if (!link) return '';
    const there = sp ? railItems.some((i) => browseIdOf(i) === 'VL' + link.yt.id && !isHidden(i)) : spotifyHomeLists().some((p) => p.id === link.sp.id);
    return !there ? '' : sp ? 'l:VL' + link.yt.id : 'sp:' + link.sp.id;
  }
  // (A linked pair is one playlist: pinned when either is, and unpinned as one.)
  const isPinned = (key, twin = twinOf(key)) => { const now = pinsNow(); return now.includes(key) || (!!twin && now.includes(twin)); };
  function pin(key, on) {
    const twin = twinOf(key), others = pinsNow().filter((k) => k !== key && k !== twin);
    keepPins(on ? [...others, key] : others);
  }
  const pinEntry = (key) => (isPinned(key)
    ? { label: 'Unpin from the left bar', icon: 'pin', run: () => pin(key, false) }
    : { label: 'Pin to the left bar', icon: 'pin', run: () => pin(key, true) });
  /** YouTube Music answered with the playlists there are (never from a list kept from before). */
  function fresh(items) {
    if (!answered) { answered = true; render(); }
    if ((pins && !early) || !items.length) return;
    keepPins([...items.filter((i) => browseIdOf(i) && !isHidden(i)).map((i) => 'l:' + browseIdOf(i)), ...(pins || [])]);
  }

  function noteHeard(key) {
    heard = { ...heard, [key]: Date.now() };
    const keys = Object.keys(heard);
    if (keys.length > MOST_HEARD) keys.sort((a, b) => heard[a] - heard[b]).slice(0, keys.length - MOST_HEARD).forEach((k) => delete heard[k]);
    store('listHeard', heard);
    if (current === 'detail' && [key, twinOf(key)].includes(keyOf(detailItem))) markPage();
  }
  // Which playlist the song playing comes from. (Spotify's are noted as they are started: SpPage.onPlayed.)
  function onState(s) {
    if (!s.playing) return;
    const mix = Mixes.running;
    const key = mix ? 'm:' + mix.id : s.source !== 'spotify' ? M.listKey(s.playlistId) : '';
    if (key && Date.now() - (heard[key] || 0) > NOTE_AGAIN) noteHeard(key);
  }
  /** A song picked in a YouTube Music playlist plays from Spotify ("Play songs from Spotify when it has them"): the
   *  playlist was played all the same. */
  function onFromSpotify(playlistId) {
    const key = M.listKey(playlistId);
    if (key) noteHeard(key);
  }
  /** A playlist is gone for good: its pin and its time go too. */
  function forget(key) {
    if (heard[key]) { heard = { ...heard }; delete heard[key]; store('listHeard', heard); }
    if (pins && pins.includes(key)) keepPins(pins.filter((k) => k !== key));
  }

  // ---------- every playlist there is ----------
  const liked = { title: 'Liked songs', subtitle: '', art: '', endpoint: { browseEndpoint: { browseId: LIKED } } };
  function ytEntry(item) {
    const id = browseIdOf(item), link = PlLink.linkFor(id.slice(2));
    return {
      key: 'l:' + id, kind: 'yt', title: item === liked ? I18N.tr(item.title) : item.title, item, find: plainWords(item.title).join(' '), count: Downloads.songsIn(item.subtitle),
      twin: link ? 'sp:' + link.sp.id : '', downloaded: !!Downloads.listState(id.slice(2)), hidden: isHidden(item),
      art: safeArt(item.art) || '', drawn: Covers.has(id), cover: (img, size) => setItemCover(img, item, size), open: () => openItem(item),
    };
  }
  function mixEntryOf(m) {
    const c = Mixes.coverOf(m) || { url: '', video: '' }, drawn = Covers.has('m:' + m.id);
    return {
      key: 'm:' + m.id, kind: 'mix', title: m.name, mix: m, auto: !!m.auto, find: plainWords(m.name).join(' '), count: m.songs.length,
      art: drawn ? '' : safeArt(c.url) || '', drawn, cover: (img, size) => setItemCover(img, Mixes.coverItem(m), size), open: () => Mixes.open(m),
    };
  }
  function spEntryOf(p) {
    const link = PlLink.linkedFrom(p.id), drawn = Covers.has('sp:' + p.id);
    return {
      key: 'sp:' + p.id, kind: 'sp', title: p.name, list: p, dj: isSpotifyDj(p.id), find: plainWords(p.name).join(' '), count: p.count || 0,
      twin: link ? 'l:VL' + link.yt.id : '', art: drawn ? '' : safeArt(p.art) || '', drawn, cover: (img, size) => setItemCover(img, spListItem(p), size), open: () => SpPage.open(p),
    };
  }
  function everything() {
    const yt = railItems.filter((i) => browseIdOf(i).startsWith('VL'));
    // (Liked songs always have a place here, also when YouTube Music leaves them out of its list.)
    if (!yt.some((i) => browseIdOf(i) === LIKED) && lastStateSeen.signedIn) yt.unshift(liked);
    return [...yt.map(ytEntry), ...Mixes.shown().map(mixEntryOf), ...spotifyHomeLists().map(spEntryOf)];
  }

  // How lately the songs of each playlist were heard, from the listening stats: only for the order, until telnes has
  // seen the playlist itself play.
  let guesses = new Map(), guessedFor = '';
  function lately(list) {
    const sig = Lists.version + '|' + Math.floor(Date.now() / 3600000) + '|' + list.length;
    if (sig === guessedFor) return (key) => guesses.get(key) ?? Infinity;
    guessedFor = sig;
    const recent = new Map((Stats.on ? Stats.recent(400) : []).map((x, i) => [x.id, i]));
    const idsOf = (e) => {
      if (e.mix) return e.mix.songs.map((s) => (s.src === 'yt' ? s.id : `sp:${s.album}:${s.title}`));
      const kept = e.item && Lists.get('browse:' + browseIdOf(e.item));
      return kept ? songsOfShelves(kept.shelves).map((i) => i.id) : [];
    };
    guesses = new Map(recent.size ? list.map((e) => [e.key, M.lately(idsOf(e), recent)]) : []);
    return (key) => guesses.get(key) ?? Infinity;
  }

  // ---------- a playlist as a cover, a tile, or on the left bar ----------
  const markOf = { yt: () => document.querySelector('#openPage .ytlogo').cloneNode(true), sp: () => document.querySelector('#openSpotify .splogo').cloneNode(true) };
  const marks = (of) => of.map((s) => markOf[s]());
  const ON = { yt: 'YouTube Music', sp: 'Spotify', both: 'YouTube Music and Spotify' };
  const both = (e) => !!e.twin && !!twinOf(e.key);
  // (Both services' marks say that it's on both. As words after the count they were cut off.)
  function under(e) {
    const sub = make('span', 't2 libsub'), pair = both(e), two = e.kind === 'mix' || pair;
    if (pair) sub.title = I18N.tr('On ' + ON.both);
    sub.append(...(e.kind === 'sp' ? ['sp', ...(two ? ['yt'] : [])] : ['yt', ...(two ? ['sp'] : [])]).map((s) => markOf[s]()));
    const nothing = e.kind === 'mix' ? 'No songs yet' : e.kind === 'yt' && e.item && e.item.subtitle ? '' : 'Playlist';
    const counted = e.auto ? 'Updates by itself' : e.dj ? 'Spotify picks the songs' : e.count ? songsText(e.count) : pair ? 'On both services' : nothing;
    const text = make('span', '', counted || (e.item && e.item.subtitle) || '');
    if (counted) text.dataset.tr = ''; // (the app's words; else it's YouTube's own line)
    sub.append(text);
    const mark = (icon, says) => { const m = make('span', 'libmark'); m.title = says; m.setAttribute('role', 'img'); m.setAttribute('aria-label', says); m.append(svgIcon(icon)); sub.append(m); };
    if (e.downloaded) mark('downloaded', 'Downloaded');
    if (e.kind === 'sp' && isPinned(e.key, pair ? e.twin : '')) mark('pin', 'On the left bar');
    return sub;
  }
  const isSpotifyPicture = (e) => CrateModel.spotifyArt(e.art);
  function picture(e, cls, size) {
    const img = make('img', cls);
    img.alt = '';
    img.loading = 'lazy';
    if (e.art || e.drawn) e.cover(img, size); else bareCover(img, e.key === 'l:' + LIKED ? 'liked' : e.dj ? 'dj' : 'playlists');
    if (isSpotifyPicture(e)) img.classList.add('sp');
    return img;
  }

  // The two halves of a linked playlist: each has its page. Where the two stand as one, a click opens the one that songs
  // play from: Spotify's with "Play songs from Spotify when it has them" on, else YouTube Music's. (Without internet that
  // one too: its downloaded songs play.)
  const spotifyGoesFirst = () => !offline && $('spotifyOn').checked && !!stored('spotifyFirst', false);
  const spListOf = (key) => spotifyHomeLists().find((p) => 'sp:' + p.id === key), ytItemOf = (key) => railItems.find((i) => 'l:' + browseIdOf(i) === key);
  function openTwin(e) { const twin = twinOf(e.key); if (twin.startsWith('sp:')) SpPage.open(spListOf(twin)); else if (twin) openItem(ytItemOf(twin)); }
  const openPair = (e) => (both(e) && (e.kind === 'sp') !== spotifyGoesFirst() ? openTwin(e) : e.open());
  const openPairOf = (key) => { const e = everything().find((x) => x.key === key); if (e) openPair(e); };

  function menuOf(e) {
    if (e.kind === 'yt') return [...listEntries(e.item), ...(both(e) ? [{ label: 'Open the Spotify one', run: () => openTwin(e) }] : []), '-', pinEntry(e.key), hideEntry(e.item)];
    if (e.kind === 'mix') {
      return [{ label: 'Open', run: () => e.open() }, ...(e.count ? [{ label: 'Play', run: () => Mixes.play(e.mix.id) }, { label: 'Shuffle', run: () => Mixes.play(e.mix.id, 0, true) }] : []), '-',
        { label: 'Edit cover', icon: 'palette', run: () => Covers.open(e.key, e.title) }, pinEntry(e.key)];
    }
    // (The DJ is only ever started by a click that says so: it has no songs to show or copy.)
    if (e.dj) return [{ label: 'Start Spotify’s DJ', run: () => e.open() }, { label: 'Open on Spotify', run: () => openSpotifyList(e.list.id) }, '-', pinEntry(e.key)];
    return [
      { label: 'Open', run: () => e.open() }, ...(both(e) ? [{ label: 'Open the YouTube Music one', run: () => openTwin(e) }] : []), { label: 'Open in Spotify', run: () => openSpotifyList(e.list.id) }, '-',
      e.twin ? { label: 'Check for changes', run: () => PlLink.openFrom(e.list, true) } : { label: 'Make it on YouTube Music', run: () => PlLink.openFrom(e.list) },
      { label: 'Edit cover', icon: 'palette', run: () => Covers.open(e.key, e.title) }, pinEntry(e.key),
    ];
  }
  const showMenu = (button, entries) => { const r = button.getBoundingClientRect(); SongMenu.open(r.left, r.bottom + 6, entries); };
  function moreButton(entries, name) {
    const b = rowAction('More', MORE_ICON, () => showMenu(b, entries()));
    b.classList.add('libmore');
    b.setAttribute('aria-haspopup', 'menu');
    if (name) b.setAttribute('aria-label', 'More for ' + name);
    return b;
  }

  const made = new Map(); // shape and key -> { sig, node }: a cover that hasn't changed isn't drawn again
  function node(e, shape) {
    const sig = JSON.stringify([e.title, e.count, e.twin, both(e), e.downloaded, e.art, e.drawn, e.dj, e.auto, e.kind === 'sp' && isPinned(e.key, both(e) ? e.twin : ''), SpotifyCovers.free, e.item && e.item.subtitle]);
    const id = shape + e.key, kept = made.get(id);
    if (kept) { Object.assign(kept.e, e); if (kept.sig === sig) return kept.node; }
    const mine = { ...e }; // (kept up to date, so an old card never opens an old list)
    const wrap = make('div', shape === 'tile' ? 'libtile' : 'libcard'), b = make('button', shape === 'tile' ? 'libopen' : 'card');
    b.type = 'button';
    b.dataset.key = e.key;
    const art = picture(e, shape === 'tile' ? 'cardart libthumb' : 'cardart', shape === 'tile' ? 180 : 480);
    if (art.classList.contains('sp')) wrap.classList.add('plain');
    if (e.dj) b.title = 'Start Spotify’s DJ';
    b.addEventListener('click', () => (chip === 'all' ? openPair(mine) : mine.open()));
    b.addEventListener('contextmenu', (ev) => { ev.preventDefault(); ev.stopPropagation(); SongMenu.open(ev.clientX, ev.clientY, menuOf(mine)); });
    const txt = make('span', 'txt'), t1 = make('span', 't1', e.title);
    t1.title = e.title;
    txt.append(t1, under(e));
    b.append(art, txt);
    wrap.append(b, moreButton(() => menuOf(mine), e.title));
    made.set(id, { sig, node: wrap, e: mine });
    return wrap;
  }

  // The pins on the left bar. Spotify's stand together below the others, as on the page.
  const openNow = (e) => current === 'detail' && [e.key, e.twin].filter(Boolean).includes(keyOf(detailItem));
  let onBar = [];
  function drawBar() {
    const there = everything().filter((e) => !e.hidden), list = onBar = M.bar(there, pinsNow());
    const apart = SpotifyCovers.free ? [] : list.filter((e) => e.kind === 'sp'), own = list.filter((e) => !apart.includes(e));
    const button = (e) => {
      const b = make('button', 'raillist');
      b.type = 'button';
      b.dataset.key = e.key;
      // (Two of one name, one on each service, are told apart by this.)
      b.title = e.title + (e.kind === 'mix' ? '' : ', on ' + ON[both(e) ? 'both' : e.kind]);
      b.setAttribute('aria-label', b.title);
      b.classList.toggle('on', openNow(e));
      const art = picture(e, 'railart', 120);
      if (art.classList.contains('sp')) b.classList.add('plain');
      b.addEventListener('click', () => openPair(e));
      b.addEventListener('contextmenu', (ev) => { ev.preventDefault(); ev.stopPropagation(); SongMenu.open(ev.clientX, ev.clientY, menuOf(e)); });
      b.append(art);
      // (On Spotify too. Never over a cover of Spotify's.)
      if (both(e) && !isSpotifyPicture(e)) { const m = make('span', 'railtoo'); m.setAttribute('aria-hidden', 'true'); m.append(markOf.sp()); b.append(m); }
      return b;
    };
    const line = make('span', 'railline');
    line.setAttribute('aria-hidden', 'true');
    $('railLists').replaceChildren(...own.map(button), ...(own.length && apart.length ? [line] : []), ...apart.map(button), ...(there.length ? [chooseButton()] : []));
  }
  const markBar = () => all('.raillist').forEach((b) => { const e = onBar.find((x) => x.key === b.dataset.key); b.classList.toggle('on', !!e && openNow(e)); });

  // The last button on the bar, and its window: every playlist there is, ticked when it's on the bar.
  function chooseButton() {
    const b = make('button', 'railadd');
    b.type = 'button';
    b.title = 'Choose the playlists shown here';
    b.setAttribute('aria-label', b.title);
    b.setAttribute('aria-haspopup', 'dialog');
    b.append(svgIcon('add'));
    b.addEventListener('click', choose);
    return b;
  }
  function choose() {
    const there = everything().filter((e) => !e.hidden), keys = new Set(there.map((e) => e.key));
    const list = there.filter((e) => !(e.kind === 'sp' && keys.has(e.twin))); // (a linked pair once)
    const row = (e) => {
      const b = make('button', 'addrow saverow barpick'), txt = make('span', 'txt'), tick = make('span', 'tick');
      b.type = 'button';
      b.dataset.key = e.key;
      b.setAttribute('role', 'checkbox');
      tick.append(svgIcon('check'));
      txt.append(make('span', 't1', e.title), under({ ...e, downloaded: false }));
      b.append(picture(e, 'cardart libthumb', 120), txt, tick);
      const show = () => { const on = isPinned(e.key); b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); };
      b.addEventListener('click', () => { pin(e.key, !isPinned(e.key)); show(); });
      show();
      return b;
    };
    const group = (kind, head) => { const some = list.filter((e) => (both(e) ? 'both' : e.kind) === kind); return some.length ? [make('h3', 'addfrom', head), ...some.map(row)] : []; };
    $('barList').replaceChildren(...group('both', 'On ' + ON.both), ...group('yt', 'On YouTube Music'), ...group('sp', 'On Spotify'), ...group('mix', 'Mixed playlists, kept in telnes'));
    $('barList').scrollTop = 0;
    $('barDialog').showModal();
  }
  $('barDone').addEventListener('click', () => $('barDialog').close());

  // ---------- the page ----------
  let tab = 'playlists', chip = 'all', words = [], was = [], ytWhy = '', answered = false, showingHidden = false;
  const put = (box, nodes) => { if (box.children.length !== nodes.length || nodes.some((n, i) => box.children[i] !== n)) box.replaceChildren(...nodes); };

  function skeletons() {
    return Array.from({ length: 6 }, () => {
      const c = make('div', 'skelcard');
      c.append(make('i', 'skelart'), make('i', 'skelln'), make('i', 'skelln short'));
      return c;
    });
  }
  // Said when there's nothing of a kind: [title, text, what to press].
  function whyNone(offlineNow) {
    if (words.length) return null;
    if (chip === 'mixed') return emptyState('No mixed playlists yet', 'Put songs from YouTube Music and Spotify in one playlist, kept in telnes.', { label: 'New mixed playlist', run: Mixes.newMix });
    if (chip === 'downloaded') return emptyState('No playlist downloaded yet', 'Press Download on a playlist to hear it without internet.', { label: 'Open Downloads', run: () => showView('downloads') });
    if (chip === 'sp') return SpLists.why();
    if (offlineNow) return emptyState('You\'re offline', 'Your playlists show up when you\'re back.');
    if (ytWhy) return emptyState('Couldn\'t load your playlists', 'YouTube Music didn\'t answer.', { label: 'Try again', run: () => { ytWhy = ''; loadLibrary(); render(); } });
    if (!lastStateSeen.signedIn) return Welcome.question() || emptyState('No playlists yet', 'Sign in to YouTube Music and yours show up here. You can also make one just in telnes.', { label: 'Sign in', run: () => Welcome.signIn('youtube') });
    return emptyState('No playlists yet', 'Playlists you make or save on YouTube Music show up here.', { label: 'Search for music', run: () => Search.focus() });
  }

  function render() {
    if (current !== 'library') return;
    all('#libTabs [data-tab]').forEach((b) => { const on = b.dataset.tab === tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
    all('#view-library [data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== tab; });
    if (tab !== 'playlists') return;

    const spotify = $('spotifyOn').checked;
    if (chip === 'sp' && !spotify) chip = 'all';
    all('#libChips .chip').forEach((b) => { const on = b.dataset.chip === chip; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    document.querySelector('#libChips [data-chip="sp"]').hidden = !spotify;
    $('libSort').querySelector('b').textContent = M.SORTS.find(([id]) => id === sort)[1];

    const there = everything(), list = there.filter((e) => !e.hidden);
    const last = { ...heard };
    for (const e of list) if (e.twin) last[e.key] = M.lastOf(heard, e.key, e.twin);
    const ordered = M.order(list, { sort, heard: last, opened: homeRecent.map((i) => 'l:' + browseIdOf(i)), lately: sort === 'played' ? lately(list) : undefined, was });
    was = ordered.map((e) => e.key);
    const g = M.groups(ordered, { pins: pinsNow(), chip, words, free: SpotifyCovers.free });
    put($('libPinned'), g.pinned.map((e) => node(e, 'tile')));
    $('libPinnedWrap').hidden = !g.pinned.length;

    // YouTube Music hasn't answered yet, and nothing is kept from before.
    const waiting = !railItems.length && !answered && !ytWhy && !offline && lastStateSeen.signedIn !== false && (chip === 'all' || chip === 'yt') && !words.length;
    if (waiting) { if (!$('libAll').querySelector('.skelcard')) $('libAll').replaceChildren(...skeletons()); }
    else put($('libAll'), g.rest.map((e) => node(e, 'card')));
    $('libAll').setAttribute('aria-busy', String(waiting));
    $('libAllWrap').hidden = !waiting && !g.rest.length;
    $('libAllHead').textContent = g.pinned.length ? 'More playlists' : 'All playlists';

    const spWhy = chip === 'all' && spotify && !words.length && !g.spotify.length && !there.some((e) => e.kind === 'sp') ? SpLists.why() : null;
    put($('libSpotify'), g.spotify.map((e) => node(e, 'card')));
    $('libSpotifyWrap').hidden = !g.spotify.length && !spWhy;
    // (Sorted by songs, those Spotify gave no number for stand last, and it's said why.)
    const unsaid = sort === 'songs' ? M.uncounted([...g.pinned, ...g.rest, ...g.spotify]) : 0;
    $('libSpotifyWhy').replaceChildren(...(spWhy ? [spWhy] : unsaid && g.spotify.length ? [make('p', 'note', M.uncountedSays(unsaid))] : []));

    const none = !waiting && !g.pinned.length && !g.rest.length && (words.length ? !g.spotify.length : true);
    const why = none ? whyNone(offline) : ytWhy && !railItems.length && chip !== 'mixed' && chip !== 'sp' ? whyNone(offline) : null;
    $('libNone').hidden = !(none && words.length);
    $('libWhy').replaceChildren(...(why ? [why] : []));
    // (What's missing for "On repeat" to show, said where mixed playlists are looked for.)
    const hint = chip === 'mixed' && !words.length && !Mixes.shown().some((m) => m.auto) ? OnRepeat.missing() : unsaid && !g.spotify.length ? M.uncountedSays(unsaid) : '';
    $('libHint').hidden = !hint;
    $('libHint').textContent = hint;
    $('libDownloads').hidden = chip !== 'downloaded' || none;
    drawHidden(there);
  }

  // ---------- hidden ones, and the way back ----------
  function hideEntry(item) {
    return { label: 'Hide in telnes', icon: 'hide', run: () => {
      hiddenPlaylists = [...new Set([...hiddenPlaylists, browseIdOf(item)])];
      store('hiddenPlaylists', hiddenPlaylists);
      hiddenChanged();
      toast(`Hidden: ${item.title}`);
      if (current === 'detail' && detailItem && browseIdOf(detailItem) === browseIdOf(item)) goBack();
    } };
  }
  function hiddenChanged() {
    drawBar();
    render();
    showHiddenStatus();
    if (libraryLoaded) loadAlbums();
    renderHomeLocal();
  }
  function drawHidden(there) {
    const albums = ((Lists.get('albums') || { shelves: [] }).shelves || []).flatMap((s) => s.items).filter(isHidden);
    const items = [...there.filter((e) => e.hidden).map((e) => e.item), ...albums], n = items.length;
    if (!n) showingHidden = false;
    const b = $('libHidden');
    b.hidden = !n || chip !== 'all' || !!words.length;
    b.textContent = showingHidden ? 'Close hidden playlists' : n === 1 ? 'Show 1 hidden playlist' : `Show ${n} hidden playlists`;
    b.setAttribute('aria-expanded', String(showingHidden));
    const box = $('libHiddenList');
    box.hidden = b.hidden || !showingHidden;
    box.replaceChildren(...(box.hidden ? [] : items.map((item) => {
      const row = make('div', 'libtile libhid'), img = make('img', 'cardart libthumb'), txt = make('span', 'txt'), back = make('button', 'btn small', 'Show again');
      img.alt = '';
      setItemCover(img, item, 180);
      txt.append(make('span', 't1', item.title), make('span', 't2', item.subtitle || ''));
      back.type = 'button';
      back.addEventListener('click', () => {
        hiddenPlaylists = hiddenPlaylists.filter((id) => id !== browseIdOf(item));
        store('hiddenPlaylists', hiddenPlaylists);
        hiddenChanged();
      });
      row.append(img, txt, back);
      return row;
    })));
  }
  /** An album on the Albums tab: its card, with the same "..." as a playlist's. */
  function albumCard(item) {
    const wrap = make('div', 'libcard'), entries = () => [...listEntries(item), '-', hideEntry(item)], c = card(item);
    c.addEventListener('contextmenu', (ev) => { ev.preventDefault(); ev.stopImmediatePropagation(); SongMenu.open(ev.clientX, ev.clientY, entries()); }, true);
    wrap.append(c, moreButton(entries, item.title));
    return wrap;
  }

  // ---------- a new one ----------
  const refused = { ok: false };
  const mayChange = (name) => !testCopy || String(name).toLowerCase().startsWith('telnes link test'); // (a test copy changes no real playlist)
  function newYouTube() {
    if (Welcome.missing()) { toast('Sign in to YouTube Music first. A mixed playlist works without an account.'); return; }
    Mixes.askName('New playlist on YouTube Music', '', async (name) => {
      const r = mayChange(name) ? await act({ kind: 'create', title: name }) : refused;
      if (!r.ok) { toast('YouTube didn\'t accept this, so nothing changed. Try again in a moment.'); return; }
      toast(`Made ${name} on YouTube Music. Only you can see it.`);
      was = []; // (it shows where it belongs)
      libraryLoaded = false;
      loadRailLists();
      if (current === 'library') loadLibrary();
    });
  }
  function rename(item) {
    Mixes.askName('Rename playlist', item.title, async (name) => {
      if (name === item.title) return;
      const id = browseIdOf(item).slice(2);
      const r = mayChange(item.title) && mayChange(name) ? await act({ kind: 'rename', playlistId: id, title: name }) : refused;
      if (!r.ok) { toast('YouTube didn\'t accept this, so nothing changed. Try again in a moment.'); return; }
      const now = name.slice(0, 150);
      [item, ...railItems, ...homeRecent].filter((i) => browseIdOf(i) === 'VL' + id).forEach((i) => { i.title = now; });
      store('homeRecent', homeRecent);
      PlLink.renamed(id, now);
      if (detailItem === item) $('detailTitle').textContent = now;
      drawBar();
      render();
      toast(`Renamed to ${now}`);
    });
  }

  // ---------- a playlist's own page: what isn't its songs ----------
  const linkOf = (item) => (item.sp ? PlLink.linkedFrom(item.sp) : !item.mix && browseIdOf(item).startsWith('VL') ? PlLink.linkFor(browseIdOf(item).slice(2)) : null);
  const locale = () => (I18N.lang === 'hr' ? 'hr-HR' : undefined);

  // The rarer things to do are buttons that aren't shown (#detailRare), each looked after by its own part of telnes;
  // the menu offers those that apply now.
  function pageMenu() {
    const item = detailItem, link = linkOf(item), key = keyOf(item);
    const album = !item.mix && !item.sp && !browseIdOf(item).startsWith('VL');
    const press = (id, icon, label) => ($(id).hidden ? [] : [{ label: label || $(id).title, icon, run: () => $(id).click() }]);
    const known = railItems.some((i) => browseIdOf(i) === browseIdOf(item));
    // (An album YouTube's page offers no download for is downloaded from here.)
    const forAlbum = $('detailDownload').hidden ? /^(Play next|Add to queue|Go to )|download/i : /^(Play next|Add to queue|Go to )/;
    const list = album ? listEntries(item).filter((x) => x !== '-' && forAlbum.test(x.label)) : [
      ...(item.notYours ? [] : [pinEntry(key)]),
      ...press('detailRename', 'edit', 'Rename'), ...press('detailCover', 'palette', 'Edit cover'),
      ...(link ? [{ label: 'Stop keeping it the same', icon: 'link', run: () => PlLink.askUnlink(link) }] : press('detailLink', 'link', item.sp ? 'Make it on YouTube Music' : 'Keep the same as a Spotify playlist')),
      ...press('detailSpotify', 'open', 'Open in Spotify'),
      ...(known && !item.sp && !item.mix ? [hideEntry(item)] : []),
    ];
    const gone = press('detailDelete', 'delete').map((x) => ({ ...x, danger: true }));
    return [...list, ...(list.length && gone.length ? ['-'] : []), ...gone];
  }

  function markPage() {
    if (current !== 'detail' || !detailItem) return;
    const item = detailItem, link = linkOf(item), key = keyOf(item);
    const url = Covers.has(key) ? '' : item.sp ? item.art : item.mix ? (Mixes.coverOf(Mixes.shown().find((m) => m.id === item.mix) || { songs: [] }) || { url: '' }).url : '';
    $('detailArt').classList.toggle('sp', CrateModel.spotifyArt(url));
    const last = M.lastOf(heard, key, link && (item.sp ? 'l:VL' + link.yt.id : 'sp:' + link.sp.id));
    $('detailLast').textContent = last ? `Last played ${M.when(last, Date.now(), locale())}.` : '';
    // A Spotify playlist that isn't on YouTube Music yet says so with a button of its own.
    $('detailMake').hidden = !item.sp || !!link;
    $('detailPair').hidden = !link;
    $('detailSides').hidden = !link || !twinOf(key);
    for (const [id, on] of [['detailSideYt', !item.sp], ['detailSideSp', !!item.sp]]) { $(id).classList.toggle('on', on); $(id).setAttribute('aria-pressed', String(on)); }
    if (link) {
      const at = Math.max(link.checked || 0, link.synced || 0);
      // (One line on either half. The other's name is only said when it isn't this one's.)
      const where = item.sp ? 'YouTube Music' : 'Spotify', name = item.sp ? link.yt.name : link.sp.name;
      $('detailPairText').textContent = name === item.title ? `Linked with ${where}` : `Linked with “${name}” on ${where}`;
      $('detailPairText').title = I18N.tr($('detailPairText').textContent); // (a long name is cut off)
      $('detailPairWhen').textContent = at ? `checked ${M.when(at, Date.now(), locale())}` : 'not checked yet';
    }
    $('detailBack').textContent = visited.length && visited.at(-1).view === 'library' && tab === 'playlists' ? 'Playlists' : 'Back';
    const find = item.mix || item.sp || browseIdOf(item).startsWith('VL') ? 'Find in this playlist' : 'Find in this album';
    $('detailFilter').placeholder = find;
    $('detailMore').hidden = !pageMenu().length;
  }
  /** The line under a playlist's name: how many songs, how long (when every length is known), and `note`. */
  function says({ songs, secs = 0, note = '' }) {
    const parts = [songs ? songsText(songs) + (secs ? ', ' + M.length(secs) : '') + '.' : '', note].filter(Boolean);
    $('detailSub').replaceChildren(...parts.map((p) => { const s = make('span', '', p); s.dataset.tr = ''; return s; }));
  }

  $('detailMore').addEventListener('click', () => showMenu($('detailMore'), pageMenu()));
  // From one half of a linked playlist to the other, in place: Back still leads to where the first was opened from.
  function otherSide(sp) {
    if (!!detailItem.sp === sp) return;
    const twin = twinOf(keyOf(detailItem)), p = sp && spListOf(twin), item = sp ? p && { sp: p.id, title: p.name, art: p.art, count: p.count || 0 } : ytItemOf(twin);
    if (item) fillDetail(item);
  }
  $('detailSideYt').addEventListener('click', () => otherSide(false));
  $('detailSideSp').addEventListener('click', () => otherSide(true));
  $('detailMake').addEventListener('click', () => $('detailLink').click());
  $('detailCheck').addEventListener('click', () => {
    if (detailItem.sp) PlLink.openFrom({ id: detailItem.sp, name: detailItem.title }, true); else PlLink.open(detailItem, true);
  });

  // ---------- its buttons ----------
  const again = () => { was = []; render(); };
  $('libTabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (!b || b.dataset.tab === tab) return;
    tab = b.dataset.tab;
    $('view-library').scrollTop = 0;
    again();
    Motion.fade(document.querySelector(`#view-library [data-panel="${tab}"]`));
    if (tab === 'history') loadHistory();
  });
  $('libTabs').addEventListener('keydown', (e) => {
    const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key], list = all('#libTabs [data-tab]');
    if (!by || !list.includes(document.activeElement)) return;
    e.preventDefault();
    const next = list[(list.indexOf(document.activeElement) + by + list.length) % list.length];
    next.focus();
    next.click();
  });
  $('libChips').addEventListener('click', (e) => { const b = e.target.closest('.chip'); if (!b || b.dataset.chip === chip) return; chip = b.dataset.chip; again(); ['libPinnedWrap', 'libAllWrap', 'libSpotifyWrap', 'libWhy'].forEach((id) => Motion.refresh($(id))); });
  $('libFind').addEventListener('input', () => { words = plainWords($('libFind').value); render(); });
  $('libFind').addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('libFind').value) { e.stopPropagation(); $('libFind').value = ''; words = []; render(); } });
  $('libSort').addEventListener('click', () => showMenu($('libSort'), M.SORTS.map(([id, label]) => ({ label, on: id === sort, run: () => { sort = id; store('plSort', sort); again(); } }))));
  $('libNew').addEventListener('click', () => showMenu($('libNew'), [{ label: 'On YouTube Music', run: newYouTube }, { label: 'Mixed, with Spotify songs too', run: Mixes.newMix }]));
  $('libHidden').addEventListener('click', () => { showingHidden = !showingHidden; render(); });
  $('libDownloads').addEventListener('click', () => showView('downloads'));

  // A cover was made, changed or taken away: a picture that's Spotify's own is shown in another way than one made here.
  Covers.onChange((id) => {
    ['tile', 'card'].forEach((shape) => made.delete(shape + (/^(sp|m):/.test(id) ? id : 'l:VL' + id)));
    drawBar();
    render();
    markPage();
  });

  // The page comes on screen. Back from a playlist (`back`), everything stands where it stood.
  let back = false;
  function shown() {
    if (!back) was = [];
    back = false;
    render();
    if (tab === 'history') loadHistory();
  }
  // Asked by the page's own request for YouTube Music's playlists (loadLibrary).
  function took(m) {
    ytWhy = m.ok || railItems.length ? '' : 'failed';
    if (m.ok) { answered = true; railItems = m.shelves.flatMap((s) => s.items).filter((i) => browseIdOf(i)); drawBar(); }
    render();
  }

  return {
    render, marks, twinOf, openPairOf, shown, took, fresh, drawBar, markBar, onState, onFromSpotify, noteHeard, forget, albumCard, rename, markPage, says, hiddenChanged,
    comingBack() { back = true; },
  };
})();
