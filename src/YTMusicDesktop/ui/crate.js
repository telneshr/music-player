'use strict';

// Home's crate: the song playing stands at the front, and the songs coming next stand behind it like records.
// Below it, your playlists as tiles. The first part here only works out what goes where
// (tests/crate.test.cjs); the second draws it.
const CrateModel = (() => {
  // How big each record is, from the front one back, and how many can stand behind it.
  const SIZES = [1, .945, .89, .835, .78, .725, .67, .615, .56];
  const MOST = SIZES.length - 1;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // Spotify's rules: its artwork is shown as it is, so nothing of telnes' goes over one of its covers.
  // (Not when the person let telnes treat them like any other cover: Settings, SpotifyCovers.)
  const spotifyArt = (url) => !(typeof SpotifyCovers !== 'undefined' && SpotifyCovers.free) && /^https:\/\/[^/]*(\.scdn\.co|\.spotifycdn\.com)\//.test(String(url || ''));

  // The front sleeve's side, from the width of Home and the height of the view.
  const frontSize = (width, height) => (width <= 760 ? Math.min(280, width) : clamp(Math.round(height * .49), 248, 460));

  // Where the records behind the front one go: each shows a strip past the one in front of it, all standing on
  // one floor. `raise` says whether one may come forward over the others when pointed at: not if that would
  // cover a Spotify cover.
  function layout(width, f, records, frontSpotify) {
    const room = width - f, usual = clamp(Math.round(room / 108), 1, MOST), count = Math.min(usual, records.length);
    if (room < 40 || !count) return [];
    const strip = Math.min(room / count, f * .45);
    const ahead = [{ right: f, spotify: !!frontSpotify }];
    return records.slice(0, count).map((r, at) => {
      const size = SIZES[at + 1], w = f * size, right = f + (at + 1) * strip, x = right - w;
      const place = { x, y: f - w, size, under: Math.max(0, 1 - strip / w), raise: !ahead.some((a) => a.spotify && a.right > x) };
      ahead.push({ right, spotify: !!r.spotify });
      return place;
    });
  }

  // The same places with record `i` slid out, so the whole of it is seen: it starts where the record before it
  // ends, and those after it move along, each still showing a strip. Near the right end the ones before it
  // close up instead. Null when there's no room for a whole record beside the front one.
  const PEEK = 28; // the least that still shows of a record after it
  function slide(places, i, f, width) {
    const p = places[i];
    if (!p) return null;
    const w = f * p.size, after = places.length - 1 - i, end = (q) => q.x + f * q.size;
    if (width - f < w) return null;
    const before = i ? end(places[i - 1]) : f;
    const strip = i ? before - (i > 1 ? end(places[i - 2]) : f) : end(p) - f;
    const x = Math.max(f, Math.min(before, width - w - after * Math.min(strip, PEEK)));
    const near = i ? (x - f) / i : 0, far = after ? Math.min(strip, (width - x - w) / after) : 0;
    return places.map((q, k) => {
      if (k === i) return { ...q, x, under: 0 };
      const size = f * q.size, right = k < i ? f + (k + 1) * near : x + w + (k - i) * far;
      return { ...q, x: right - size, under: Math.max(0, 1 - (k < i ? near : far) / size) };
    });
  }

  const fold = (s) => String(s || '').trim().toLowerCase();
  // One song's name in the crate, however it was come by. (A Spotify row's id is only its place in the queue.)
  const keyOf = (x) => (x.spotify ? 'sp|' + fold(x.title) : String(x.id || x.key || x.title));
  const same = (a, b) => (a.spotify || b.spotify ? fold(a.title) === fold(b.title) : !!a.id && a.id === b.id);
  // The same song on the two services, which write its name in their own ways: "Song [Radio Version]" and
  // "Song - Radio Version", or with the guest named in one of them. Only for leaving out what already stands there.
  const words = (s) => String(s || '').normalize('NFKD').toLowerCase().replace(/\p{M}|['’`]/gu, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const plainName = (t) => words(String(t || '').replace(/[([]\s*(?:feat\.?|ft\.?|featuring|with)\s[^)\]]*[)\]]/gi, ' ').replace(/\s(?:feat\.|ft\.|featuring)\s[^()[\]]*/gi, ' '))
    .filter((w) => !/^(?:official|music|video|audio|lyrics?|remaster(?:ed)?|version)$/.test(w)).join(' ');
  function twin(a, b) {
    if (same(a, b)) return true;
    const name = plainName(a.title);
    if (!name || name !== plainName(b.title)) return false;
    const mine = words(a.artist), theirs = words(b.artist);
    return !mine.length || !theirs.length || mine.some((w) => w.length > 1 && theirs.includes(w));
  }
  // The list without the song at the front, and with each song once.
  const others = (list, song) => (list || []).reduce((kept, x) => ((song && twin(x, song)) || kept.some((k) => twin(x, k)) ? kept : [...kept, x]), []);
  const from = (list, what) => list.map((x) => ({ ...x, from: what }));

  // Where the song stands in the queue (the row marked as playing first: a queue can hold a song twice).
  function find(queue, song) {
    const at = queue.findIndex((t) => t.selected && (same(t, song) || fold(t.title) === fold(song.title)));
    return at >= 0 ? at : queue.findIndex((t) => same(t, song));
  }

  // What's in the crate. `next` says what the records behind are: the queue or a mixed playlist (what really
  // comes next), "last" (nothing does), or songs to start from.
  function stack(o) {
    if (!o.ready) return { mode: 'loading', next: '', front: null, back: [] };
    const song = o.song && o.song.title ? o.song : null;
    if (!song) {
      for (const [what, list] of [['picks', o.picks], ['recent', o.recent], ['listen', o.listen], ['lists', o.lists]]) {
        if (list && list.length) {
          const each = what === 'lists' ? list : others(list, null); // (two playlists may have one name)
          return { mode: 'pick', next: what, front: from(each, what)[0], back: from(each.slice(1, MOST + 1), what) };
        }
      }
      return { mode: o.waiting ? 'loading' : 'empty', next: '', front: null, back: [] };
    }
    const queue = o.queue || [];
    let back = [], next = '';
    const picks = others(o.picks, song);
    if (picks.length) { // (chosen in Settings: songs to try, whatever comes next)
      back = from(picks, 'picks');
      next = 'picks';
    } else if (o.mix && !o.resuming) {
      back = from(o.mix, 'mix');
      next = 'mix';
    } else {
      const at = find(queue, song);
      if (at >= 0) {
        back = [...from(queue.slice(at + 1), 'queue'), ...from(o.auto || [], 'auto')];
        next = 'queue';
      } else if (!o.resuming && queue.length && o.before && o.before.next === 'queue' && o.before.back.length) {
        // (The queue is still the one from before the song changed: the records stay until the new one is here.)
        const k = o.before.back.findIndex((x) => same(x, song));
        back = k >= 0 ? o.before.back.slice(k + 1) : o.before.back;
        next = 'queue';
      } else if (o.resuming && o.kept) {
        const k = o.kept.findIndex((x) => same(x, song));
        if (k >= 0) { back = from(o.kept.slice(k + 1), 'kept'); next = 'kept'; }
      }
    }
    if (!back.length) { // nothing coming: the songs played lately stand there, and are called that
      next = next === 'queue' || next === 'mix' ? 'last' : 'recent';
      back = from(others(o.recent, song), 'recent');
    }
    return { mode: 'song', next, front: song, back: back.slice(0, MOST) };
  }

  // The words beside the song: what's after it (`i` 0), or those on a record pulled out (`i` from 1).
  // [the small line, the name]
  const FROM_WHERE = { recent: 'Played lately', last: 'Played lately', listen: 'Listen again', picks: 'Recommended', lists: 'Your playlists', kept: 'From the same playlist' };
  function after(crate, i) {
    const x = crate.back[(i || 1) - 1];
    if (crate.next === 'queue' || crate.next === 'mix') return x ? [i > 1 ? `In ${i} songs` : 'Next', x.title] : ['', ''];
    if (i && x) return [x.why || FROM_WHERE[crate.next] || '', x.title];
    if (crate.next === 'picks') return [x && x.why ? '' : 'Recommended', '']; // ("Made by telnes" isn't said on Home: the user's wish)
    return [crate.next === 'last' ? 'Last song in the queue' : '', ''];
  }

  // Your playlists in the tiles: the one playing first, then those opened lately, then the rest as they came.
  function order(entries, isPlaying, opened) {
    const rank = (e) => { if (isPlaying(e)) return -1; const at = opened.indexOf(e.key); return at < 0 ? opened.length : at; };
    return entries.map((e, i) => [rank(e), i, e]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
  }

  // How many tiles go across, and whether they're big square cards, from the width of Home.
  const columns = (width) => (width >= 2200 ? { n: 9, cards: true } : width >= 1200 ? { n: 7, cards: true } : { n: width > 900 ? 4 : width > 640 ? 3 : 2, cards: false });

  return { MOST, spotifyArt, frontSize, layout, slide, keyOf, same, stack, after, order, columns };
})();

if (typeof module !== 'undefined') module.exports = CrateModel;

// Drawing it. #heroOpen stays the front sleeve (the cover code, animated covers and the song's menu already
// know it); the records behind are made here.
const Crate = typeof document === 'undefined' ? null : (() => {
  const box = $('crate'), cap = $('crateCap'), back = $('crateBack'), front = $('heroOpen'), around = front.parentElement;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const sleeves = new Map(); // key → its record
  let shown = { mode: 'loading', next: '', front: null, back: [] };
  let sig = '', frontKey = '', pickArt = '', tilesAll = false, homeTimer = 0;
  // How long YouTube Music gets to answer, counted from when it's known to be signed in.
  const WAIT_MS = 12000;
  let waitSince = Date.now(), signedIn = false;
  function noteSignedIn() {
    if (signedIn || !lastStateSeen.signedIn) return;
    signedIn = true;
    waitSince = Date.now();
  }
  const waiting = () => !!lastStateSeen.signedIn && !offline && !homeYt.loaded && Date.now() - waitSince < WAIT_MS;

  const numbers = new WeakMap(); let lastNumber = 0;
  const numberOf = (o) => { if (!o) return 0; if (!numbers.has(o)) numbers.set(o, ++lastNumber); return numbers.get(o); };
  const bare = (id) => String(id || '').replace(/^VL/, '');
  const mixRunning = () => typeof Mixes !== 'undefined' && Mixes.playing;

  // ---------- what there is ----------
  // The song the app shows: the one playing, or the one waiting to carry on.
  function playingSong() {
    if (resuming && lastSong) return { id: lastSong.id, title: lastSong.title, artist: lastSong.artist, art: lastSong.art, spotify: lastSong.source === 'spotify' };
    // (The player's own picture: state.art still has the song before's while this one is being drawn.)
    return state.title ? { id: state.id, title: state.title, artist: state.artist, art: safeArt(albumCoverOfVideo.get(state.id) || lastStateSeen.art), spotify: state.source === 'spotify' } : null;
  }
  const row = (t) => ({ id: t.id, title: t.title, artist: t.artist, art: albumCoverOfVideo.get(t.id) || t.art, spotify: !!t.spotify, selected: t.selected, index: t.index });
  const itemRecord = (i) => ({ id: i.id || '', key: i.id || browseIdOf(i), title: i.title, artist: i.subtitle || '', art: i.art || '', item: i });
  // The picture a playlist has, or none: then it gets a panel with its name.
  function artOf(e) {
    if (e.mix) return (Mixes.coverOf(e.mix) || {}).url || '';
    if (e.spotify) return e.art || '';
    return safeArt(e.item && e.item.art);
  }
  const drawn = (e) => !e.mix && !e.spotify && !!e.item && typeof Covers !== 'undefined' && Covers.has(browseIdOf(e.item));
  const hasCover = (e) => !!safeArt(artOf(e)) || drawn(e);

  function playlistEntries() {
    const mixes = typeof Mixes !== 'undefined' ? Mixes.shown().map(mixEntry) : [];
    const lists = railItems.filter((i) => !isHidden(i)).map(listEntry);
    return CrateModel.order([...mixes, ...lists, ...spotifyHomeLists().map(spListEntry)], isPlayingFrom, homeRecent.map((i) => 'l:' + browseIdOf(i)));
  }
  function isPlayingFrom(e) {
    if (!state.title || resuming) return false;
    if (mixRunning()) return !!e.mix && e.title === Mixes.playingName;
    const list = bare(lastStateSeen.playlistId);
    return !!list && !e.mix && !e.spotify && !!e.item && bare(browseIdOf(e.item)) === list;
  }

  // Songs to try: those on YouTube Music's own Home, the ones not heard lately first, then favourites not heard
  // for weeks. Worked out once for each Home that arrives, so they don't change places while songs play.
  let picksFor = null, picks = [];
  function recommended() {
    if (picksFor === homeShelves) return picks;
    const stats = typeof Stats !== 'undefined', lately = new Set((stats ? Stats.recent(60) : []).map((x) => CrateModel.keyOf(x)));
    const seen = new Set(), songs = [];
    const add = (x) => { const k = CrateModel.keyOf(x); if (x.id && !seen.has(k)) { seen.add(k); songs.push(x); } };
    // (Its first row is "Listen again": songs already known, so they come last.)
    [...homeShelves.slice(1), ...homeShelves.slice(0, 1)].forEach((s) => s.items.filter((i) => i.id && !browseIdOf(i)).forEach((i) => add(itemRecord(i))));
    const fresh = songs.filter((x) => !lately.has(CrateModel.keyOf(x))), known = songs.filter((x) => lately.has(CrateModel.keyOf(x)));
    songs.length = 0;
    if (stats) Stats.forgotten(CrateModel.MOST + 2).forEach((x) => add({ ...x, spotify: isSpotifyId(x.id) }));
    picks = [...fresh, ...songs, ...known].slice(0, CrateModel.MOST + 2);
    picksFor = homeShelves;
    return picks;
  }

  // "Made by telnes": worked out on this PC from the listening stats (ownpicks.js). One list for the day.
  // How many of them are played now, and how many weren't for a while: "now", "mix" or "old" (Settings).
  let ownMix = stored('ownMix', 'mix');
  let ownFor = null, ownDay = '', ownAs = '', ownHidden = null, own = [], again = [];
  function madeHere() {
    if (typeof Stats === 'undefined' || !Stats.on) return [];
    const sp = $('spotifyOn').checked, day = new Date().toLocaleDateString('sv') + (sp ? '' : ' without Spotify');
    if (own.length && ownFor === Stats.songs() && ownDay === day && ownAs === ownMix && ownHidden === homeHidden) return own;
    const songs = Stats.taste().filter((x) => (sp || !isSpotifyId(x.id)) && !hiddenFromHome(x));
    own = OwnPicks.choose(songs, day, CrateModel.MOST + 2, ownMix).map((x) => ({ ...x, spotify: isSpotifyId(x.id) }));
    again = OwnPicks.again(songs, day, ownMix, own);
    ownFor = Stats.songs();
    ownDay = day;
    ownAs = ownMix;
    ownHidden = homeHidden;
    return own;
  }
  // The songs of Home's row "Listen again" when telnes picks; none when that row is YouTube Music's.
  const listenAgain = () => (settings.homeCovers === 'own' && madeHere().length ? again : []);
  // (With new songs between them, when those are switched on: newsongs.js.)
  const withNew = (quiet) => { const known = madeHere(), fresh = known.length ? NewSongs.now(quiet) : []; return fresh.length ? NewSongsModel.mix(known, fresh) : known; };
  const PICKS = { picks: recommended, own: withNew };

  function inputs(quiet = false) {
    const song = playingSong();
    const kept = resuming && lastSong && lastSong.playlistId && typeof Lists !== 'undefined' ? Lists.get('browse:VL' + bare(lastSong.playlistId)) : null;
    let recent = null, listen = null, lists = null;
    // (Worked out only when asked for: most of the time the queue fills the crate.)
    return {
      ready: 'playing' in lastStateSeen,
      waiting: waiting(),
      song, resuming,
      queue: queueNow.map(row),
      auto: autoNow.shown && autoNow.on ? autoNow.items.map(row) : [],
      mix: mixRunning() ? Mixes.upcoming() : null,
      picks: PICKS[settings.homeCovers] ? PICKS[settings.homeCovers](quiet) : null,
      kept: kept ? songsOfShelves(kept.shelves).filter((i) => i.id).map(itemRecord) : null,
      get recent() { return recent || (recent = typeof Stats === 'undefined' ? [] : Stats.recent(CrateModel.MOST + 2).map((x) => ({ ...x, spotify: isSpotifyId(x.id) }))); },
      get listen() { return listen || (listen = homeShelves.length ? homeShelves[0].items.slice(0, CrateModel.MOST + 1).map(itemRecord) : []); },
      get lists() { return lists || (lists = playlistEntries().map((e) => ({ key: e.key, title: e.title, artist: '', art: artOf(e), spotify: !!e.spotify, entry: e }))); },
      before: shown,
    };
  }

  // ---------- drawing ----------
  // The name CrateModel.after gives for a place in the crate, as it's shown.
  const nameBehind = (crate, i, name) => (name ? songName(name, (crate.back[(i || 1) - 1] || {}).artist) : '');
  function named(x) {
    const p = make('span', 'ph', songName(x.title, x.artist));
    p.dataset.notr = '';
    return p;
  }
  // The record's cover, or a plain panel with its name when there's none (or it doesn't arrive).
  function coverNode(x, size) {
    const art = safeArt(x.art);
    if (!art && !(x.entry && drawn(x.entry))) return named(x);
    const img = make('img');
    img.alt = '';
    img.draggable = false;
    img.addEventListener('load', () => { if (img.src === NO_COVER) img.replaceWith(named(x)); });
    if (x.entry && !x.entry.spotify) x.entry.cover(img, size);
    else setCover(img, art, size, !x.spotify && isVideoStill(art) ? x.id : '');
    return img;
  }

  function click(x) {
    if (x.from === 'queue') send('jump', x.index, x.id);
    else if (x.from === 'auto') send('jumpAuto', x.index, x.id);
    else if (x.from === 'mix') Mixes.jumpTo(x.at);
    else if (x.entry) x.entry.open();
    else if (x.item) { const e = entryOfItem(x.item); (browseIdOf(x.item) ? e.open : e.play)(); }
    else if (x.isNew) NewSongs.play(x);
    else songEntry(x).play();
  }

  function forget(b) {
    if (b === document.activeElement) front.focus();
    b.tabIndex = -1;
    b.inert = true;
  }
  // A record that left the crate fades where it stood.
  function drop(b) {
    forget(b);
    b.classList.add('gone');
    setTimeout(() => b.remove(), calm.matches ? 0 : 450);
  }

  // The record that was next comes forward as the front one, and the cover that was in front slides away.
  function advance(key, newSpotify) {
    const entry = [...sleeves].find(([k]) => k.slice(0, k.lastIndexOf('#')) === key);
    if (!entry || calm.matches) return;
    const [k, b] = entry;
    if (newSpotify || b.classList.contains('sp') || box.classList.contains('spfront')) return;
    sleeves.delete(k);
    forget(b);
    b.classList.remove('out');
    b.classList.add('forward');
    b.style.transform = 'translate(0px, 0px) scale(1)';
    setTimeout(() => b.remove(), 700);
    const old = front.querySelector('img.heroart');
    if (old && !old.hidden && old.getAttribute('src')) {
      const ghost = make('div', 'sleeve leaving');
      const img = make('img');
      img.alt = '';
      img.src = old.src;
      const face = make('span', 'face');
      face.append(img);
      ghost.append(face);
      ghost.setAttribute('aria-hidden', 'true');
      back.append(ghost);
      ghost.getBoundingClientRect();
      ghost.classList.add('gone');
      setTimeout(() => ghost.remove(), 500);
    }
  }

  function drawRecords(width, f) {
    const frontSp = box.classList.contains('spfront');
    const records = shown.back.map((x) => ({ ...x, spotify: CrateModel.spotifyArt(x.art) }));
    const places = CrateModel.layout(width, f, records, frontSp);
    rest = places;
    space = { width, f };
    box.classList.toggle('slides', !!CrateModel.slide(places, 0, f, width));
    const size = Math.min(720, Math.ceil(f * .95 * (window.devicePixelRatio || 1) / 40) * 40);
    const seen = new Map(), want = [];
    places.forEach((p, i) => {
      const x = shown.back[i], base = CrateModel.keyOf(x), nth = seen.get(base) || 0;
      seen.set(base, nth + 1);
      const key = base + '#' + nth;
      let b = sleeves.get(key);
      const fresh = !b;
      if (fresh) {
        b = make('button', 'sleeve');
        b.type = 'button';
        b.addEventListener('click', () => click(b.record));
        // What it is, on its upper edge once it's out (never on the cover: Spotify's rules).
        b.tag = make('span', 'tag');
        b.tag.setAttribute('aria-hidden', 'true');
        b.tag.append(make('b'), make('small'));
        b.tag.firstChild.dataset.notr = '';
        sleeves.set(key, b);
      }
      b.record = x;
      b.dataset.i = String(i + 1);
      const sp = records[i].spotify;
      const art = x.art || '';
      if (b.art !== art || size > b.size) { // (also when the window grew: a sharper one)
        b.art = art;
        b.size = size;
        // (The face lifts when pointed at; the button stays put, so it can't slip from under the pointer.)
        const face = make('span', 'face');
        face.append(coverNode(x, size), ...(sp ? [] : [make('span', 'shade')]));
        b.replaceChildren(face, b.tag);
      }
      const [line, name] = CrateModel.after(shown, i + 1);
      setText(b.tag.firstChild, nameBehind(shown, i + 1, name));
      setText(b.tag.lastChild, line);
      b.tag.classList.toggle('roomy', p.y > 44); // (room above for a name on two lines)
      b.style.setProperty('--size', p.size);
      b.classList.toggle('sp', sp);
      b.classList.toggle('flat', !!(records[i + 1] && records[i + 1].spotify));
      b.classList.toggle('raise', p.raise);
      const playable = !x.entry;
      b.setAttribute('aria-label', playable ? 'Play: ' + songName(x.title, x.artist) : songName(x.title, x.artist));
      b.style.zIndex = String(19 - i);
      b.style.setProperty('--dim', ((i + 1) * .07).toFixed(2));
      if (fresh) {
        b.style.transform = `translate(${(p.x + 60).toFixed(1)}px, ${p.y.toFixed(1)}px) scale(${p.size})`;
        b.classList.add('arriving');
        back.append(b);
        b.getBoundingClientRect();
        b.classList.remove('arriving');
      }
      want.push(b);
    });
    for (const [key, b] of sleeves) if (!want.includes(b)) { sleeves.delete(key); drop(b); }
    standing = want;
    if (!standing.includes(out)) out = null;
    stand();
    // Tab goes front to back. (Nodes already in order aren't moved: moving one would cut its movement short.)
    let next = null;
    for (let i = want.length - 1; i >= 0; i--) {
      const b = want[i];
      if (next && !(b.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING)) back.insertBefore(b, next);
      next = b;
    }
    around.classList.toggle('flat', !!(records[0] && records[0].spotify));
  }

  // Puts the records where they stand, one of them slid out if it's pointed at.
  let standing = [], rest = [], space = { width: 0, f: 0 }, out = null;
  function stand() {
    const at = standing.indexOf(out);
    const places = (at >= 0 && CrateModel.slide(rest, at, space.f, space.width)) || rest;
    box.classList.toggle('pulled', places !== rest);
    standing.forEach((b, i) => {
      const p = places[i];
      b.classList.toggle('out', places !== rest && i === at);
      b.style.setProperty('--under', (p.under * 100).toFixed(1) + '%');
      b.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) scale(${p.size})`;
    });
  }
  function slideOut(b) {
    if (b === out) return;
    out = b;
    box.classList.add('browsing');
    stand();
  }

  function drawPick() {
    const picked = shown.mode === 'pick' ? shown.front : null;
    const at = picked ? CrateModel.keyOf(picked) + '|' + picked.art : '';
    $('cratePick').hidden = !picked;
    $('cratePlay').hidden = !picked;
    if (at !== pickArt) {
      pickArt = at;
      $('cratePick').replaceChildren(...(picked ? [coverNode(picked, 544)] : []));
    }
    if (!picked) return;
    $('cratePlay').setAttribute('aria-label', 'Play: ' + songName(picked.title, picked.artist));
    $('cratePlay').hidden = !!picked.entry && !picked.entry.play;
    setText($('pickTitle'), songName(picked.title, picked.artist));
    setText($('pickSub'), artistName(picked.artist));
  }

  function nothingYet() {
    const note = emptyState('Nothing played yet', 'Songs you play stand here like records.', { label: 'Find a song', run: () => Search.focus() });
    note.querySelector('button').classList.add('primary');
    return note;
  }
  function drawEmpty() {
    const slot = $('crateEmpty');
    slot.hidden = shown.mode !== 'empty';
    if (slot.hidden || slot.firstChild) return;
    slot.append(nothingYet());
  }

  function words() {
    const [line, name] = CrateModel.after(shown, 0);
    const after = $('crateAfter'), what = $('crateNext');
    setText(after, line);
    const text = nameBehind(shown, 0, name);
    setText(what, text);
    what.title = text;
  }

  function draw(width, f) {
    const picked = shown.mode === 'pick';
    const art = shown.front ? shown.front.art : '';
    const spFront = CrateModel.spotifyArt(art);
    const key = shown.front ? CrateModel.keyOf(shown.front) : '';
    if (frontKey && key !== frontKey && shown.mode === 'song') { out = null; box.classList.remove('browsing'); advance(key, spFront); }
    frontKey = shown.mode === 'song' ? key : '';
    for (const el of [box, cap]) {
      el.classList.toggle('loading', shown.mode === 'loading');
      el.classList.toggle('bare', shown.mode === 'empty');
      el.classList.toggle('pick', picked);
    }
    box.classList.toggle('spfront', spFront);
    front.setAttribute('aria-label', picked ? songName(shown.front.title, shown.front.artist) : 'Open now playing');
    $('crateSong').hidden = picked;
    $('cratePicked').hidden = !picked;
    drawPick();
    drawEmpty();
    drawRecords(width, f);
    words();
  }

  function render(force = false) {
    if (current !== 'home') { out = null; sig = ''; frontKey = ''; return; } // (coming back: nothing to move from)
    box.classList.toggle('playing', !resuming && !!state.playing);
    cap.classList.toggle('playing', !resuming && !!state.playing);
    const width = box.clientWidth, height = $('view-home').clientHeight;
    if (!width) return;
    noteSignedIn();
    const now = [homeYt.loaded, offline, lastStateSeen.signedIn, settings.latinLetters, settings.homeCovers, ownMix, state.id, state.title, lastStateSeen.art, resuming, numberOf(queueNow), numberOf(autoNow), mixRunning(), numberOf(homeShelves), width, height, 'playing' in lastStateSeen].join('|');
    if (!force && now === sig) return;
    sig = now;
    const f = CrateModel.frontSize(width, height);
    $('homeTop').style.setProperty('--f', f + 'px');
    shown = CrateModel.stack(inputs());
    draw(width, f);
    tilesPlaying();
    // (YouTube may never answer: the empty crate shows then.)
    clearTimeout(homeTimer);
    if (shown.mode === 'loading' && waiting()) homeTimer = setTimeout(() => render(true), WAIT_MS + 500);
  }

  // The record pointed at, or reached by Tab, slides out and says what it is. (Records moving under a
  // pointer that stands still don't count: only a real movement picks another.)
  // One the pointer only passes over stays where it is.
  let lastX = -1, lastY = -1, asked = null, rests = 0;
  function pointAt(b) {
    if (b === asked) return;
    clearTimeout(rests);
    asked = b && b !== out ? b : null;
    if (asked) rests = setTimeout(() => { asked = null; if (standing.includes(b)) slideOut(b); }, 90);
  }
  const putBack = () => { pointAt(null); slideOut(null); };
  back.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch' || (e.clientX === lastX && e.clientY === lastY)) return;
    lastX = e.clientX; lastY = e.clientY;
    const b = e.target.closest('.sleeve');
    if (standing.includes(b)) pointAt(b);
  });
  box.addEventListener('pointerleave', putBack);
  around.addEventListener('pointerenter', putBack);
  back.addEventListener('focusin', (e) => { const b = e.target.closest('.sleeve'); if (standing.includes(b) && b.matches(':focus-visible')) slideOut(b); });
  back.addEventListener('focusout', () => { if (!back.matches(':hover')) slideOut(null); });

  $('homeCovers').value = PICKS[settings.homeCovers] ? settings.homeCovers : 'next';
  $('ownMixRow').hidden = settings.homeCovers !== 'own';
  $('ownMix').value = ownMix;
  if (!$('ownMix').value) $('ownMix').value = ownMix = 'mix';
  $('ownMix').addEventListener('change', () => {
    ownMix = $('ownMix').value;
    store('ownMix', ownMix);
  });
  $('homeCovers').addEventListener('change', () => {
    settings.homeCovers = $('homeCovers').value;
    $('ownMixRow').hidden = settings.homeCovers !== 'own';
    store('homeCovers', settings.homeCovers);
    if (settings.homeCovers === 'own' && !madeHere().length) toast(Stats.on ? 'Made by telnes needs a few more songs. Until then the covers show what\'s up next.' : 'Made by telnes needs listening stats, which are turned off in Settings.');
  });

  const startPick = () => {
    const x = shown.front;
    if (!x) return;
    if (x.entry) (x.entry.play || x.entry.open)(); else click(x);
  };
  $('cratePlay').addEventListener('click', startPick);

  // ---------- your playlists, as tiles ----------
  let tiles = null, tilesSig = '', playingKey = '', waitTimer = 0;
  const width = () => $('homeWrap').clientWidth || 968;

  function tile(e, on) {
    const wrap = make('div', 'pltile' + (on ? ' on' : ''));
    const b = make('button', 'plopen');
    b.type = 'button';
    b.addEventListener('click', e.open);
    if (e.item && !e.mix) attachMenu(b, e.item);
    let art;
    if (hasCover(e)) {
      art = make('img', 'plart');
      art.alt = '';
      art.loading = 'lazy';
      const size = CrateModel.columns(width()).cards ? 360 : 120;
      if (e.spotify) setCover(art, e.art, size); else e.cover(art, size);
      if (CrateModel.spotifyArt(artOf(e))) art.classList.add('sp');
    } else {
      art = make('span', 'plart ph', ([...e.title.trim()][0] || '?').toUpperCase());
      art.dataset.notr = '';
      art.setAttribute('aria-hidden', 'true');
    }
    const name = make('span', 'plname');
    const t1 = make('span', 't1', e.title);
    t1.dataset.notr = '';
    t1.title = e.title;
    const sub = on ? 'Playing from here' : e.mix || e.spotify ? e.sub : (e.item && e.item.subtitle) || '';
    const t2 = make('span', 't2', sub);
    if (on || e.mix || e.spotify) t2.dataset.tr = '';
    name.append(t1, t2);
    if (on) Vis.markRow(name, true);
    b.append(art, name);
    wrap.append(b);
    if (e.play) {
      const go = make('button', 'plplay');
      go.type = 'button';
      go.title = 'Play';
      go.setAttribute('aria-label', 'Play: ' + e.title);
      go.append(svgIcon('play', 'fi'));
      go.addEventListener('click', e.play);
      wrap.append(go);
    }
    return wrap;
  }

  // While YouTube Music hasn't said which playlists there are: faint tiles, for a while.
  function tilesWaiting() {
    if (!lastStateSeen.signedIn || offline || Lists.get('playlists')) return '';
    noteSignedIn();
    const late = Date.now() - waitSince > WAIT_MS;
    if (!late && !waitTimer) waitTimer = setTimeout(() => { waitTimer = 0; renderHomeRows(); }, WAIT_MS + 500);
    return late ? 'failed' : 'loading';
  }

  function tilesEmpty(how) {
    if (how === 'failed') return emptyState('Couldn\'t load your playlists', 'YouTube Music didn\'t answer.', { label: 'Try again', run: () => { waitSince = Date.now(); loadRailLists(); renderHomeRows(); } });
    if (offline) return emptyState('No playlists here', 'You\'re offline. Your playlists show up when you\'re back.');
    if (lastStateSeen.signedIn === false) return emptyState('No playlists yet', 'Sign in to YouTube Music to see your playlists here.', { label: 'Open the YouTube Music page', run: () => $('openPage').click() });
    return emptyState('No playlists yet', 'Playlists you make or follow show up here.', { label: 'Open Playlists', run: () => showView('library') });
  }

  // The "Your playlists" row of Home (Customize Home moves it and turns it off).
  function playlists() {
    const list = playlistEntries(), across = CrateModel.columns(width());
    const most = across.cards ? across.n : across.n * 2;
    // (Before the player's first word there's no telling whether there are any.)
    const how = list.length ? '' : !('playing' in lastStateSeen) ? 'loading' : tilesWaiting() || 'none';
    const on = list.find(isPlayingFrom);
    playingKey = on ? on.key : '';
    const now = [across.n, tilesAll, how, offline, lastStateSeen.signedIn, playingKey,
      list.map((e) => e.key + e.title + (e.sub || '') + artOf(e) + drawn(e)).join(',')].join('|');
    if (now === tilesSig && tiles) return tiles;
    tilesSig = now;
    let more = null;
    if (list.length > most) {
      more = make('button', 'textbtn', tilesAll ? 'Show fewer' : 'Show all');
      more.type = 'button';
      more.setAttribute('aria-expanded', String(tilesAll));
      more.addEventListener('click', () => {
        tilesAll = !tilesAll;
        renderHomeRows();
        const again = tiles.querySelector('.rowhead .textbtn');
        if (again) again.focus();
      });
    }
    tiles = tileSection(tilesAll ? list : list.slice(0, most), across, how, playingKey, more);
    return tiles;
  }

  function tileSection(list, across, how, onKey, more) {
    const sec = make('section', 'homerow cratepls');
    const head = make('div', 'rowhead');
    head.append(make('h2', 'sec', 'Your playlists'), ...(more ? [more] : []));
    sec.append(head);
    if (how === 'loading') {
      sec.setAttribute('aria-busy', 'true');
      const grid = make('div', 'pltiles' + (across.cards ? ' cards' : ''));
      for (let i = 0; i < across.n; i++) grid.append(make('i', 'plskel'));
      sec.append(grid);
    } else if (how) sec.append(tilesEmpty(how === 'failed' ? 'failed' : ''));
    else {
      const grid = make('div', 'pltiles' + (across.cards ? ' cards' : ''));
      grid.append(...list.map((e) => tile(e, e.key === onKey)));
      sec.append(grid);
    }
    sec.style.setProperty('--pc', String(across.n));
    return sec;
  }

  // Another playlist started (or stopped) playing: the tiles say so.
  function tilesPlaying() {
    if (!tiles || !tiles.isConnected) return;
    const on = playlistEntries().find(isPlayingFrom);
    if ((on ? on.key : '') !== playingKey) renderHomeRows();
  }

  // ---------- the small Home in "Customize Home" (homecustom.js) ----------
  // The same crate and tiles for a Home this wide, standing still. The real ones aren't touched and nothing is
  // asked for. `copy` gives a copy of a part of the page, its ids moved to data-was.
  function previewTop(copy, width, height) {
    const top = copy($('homeTop')), at = (id) => top.querySelector(`[data-was="${id}"]`);
    const f = CrateModel.frontSize(width, height), now = CrateModel.stack(inputs(true)), x = now.front;
    const crate = at('crate'), words = at('crateCap'), behind = at('crateBack'), pick = now.mode === 'pick';
    const records = now.back.map((r) => ({ ...r, spotify: CrateModel.spotifyArt(r.art) }));
    const spFront = !!x && CrateModel.spotifyArt(x.art);
    top.style.setProperty('--f', f + 'px');
    for (const el of [crate, words]) {
      const live = !pick && !resuming && !!state.playing;
      Object.entries({ loading: now.mode === 'loading', bare: now.mode === 'empty', pick, playing: live }).forEach(([c, on]) => el.classList.toggle(c, on));
    }
    crate.classList.remove('browsing', 'pulled', 'slides');
    crate.classList.add('still');
    crate.classList.toggle('spfront', spFront);
    top.querySelectorAll('.heroart').forEach((e) => e.remove());
    at('cratePick').hidden = !x;
    at('cratePick').replaceChildren(...(x ? [coverNode(x, 544)] : []));
    at('cratePlay').hidden = !pick || (!!x.entry && !x.entry.play);
    at('crateSong').hidden = true;
    at('cratePicked').hidden = !x;
    at('pickTitle').textContent = x ? songName(x.title, x.artist) : '';
    at('pickSub').textContent = x ? artistName(x.artist) : '';
    const [line, name] = CrateModel.after(now, 0);
    at('crateAfter').textContent = line;
    at('crateNext').textContent = nameBehind(now, 0, name);
    at('crateEmpty').hidden = now.mode !== 'empty';
    at('crateEmpty').replaceChildren(...(now.mode === 'empty' ? [nothingYet()] : []));
    behind.replaceChildren(...CrateModel.layout(width, f, records, spFront).map((p, i) => {
      const b = make('div', 'sleeve'), face = make('span', 'face'), sp = records[i].spotify;
      face.append(coverNode(now.back[i], 480), ...(sp ? [] : [make('span', 'shade')]));
      b.append(face);
      b.classList.toggle('sp', sp);
      b.classList.toggle('flat', !!(records[i + 1] && records[i + 1].spotify));
      b.style.zIndex = String(19 - i);
      b.style.setProperty('--dim', ((i + 1) * .07).toFixed(2));
      b.style.setProperty('--under', (p.under * 100).toFixed(1) + '%');
      b.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) scale(${p.size})`;
      return b;
    }));
    top.querySelector('.herowrap').classList.toggle('flat', !!(records[0] && records[0].spotify));
    return top;
  }
  function previewTiles(width) {
    const list = playlistEntries(), across = CrateModel.columns(width), most = across.cards ? across.n : across.n * 2;
    const how = list.length ? '' : lastStateSeen.signedIn && !offline && !Lists.get('playlists') ? 'loading' : 'none';
    const on = list.find(isPlayingFrom);
    return tileSection(list.slice(0, most), across, how, on ? on.key : '', list.length > most ? make('span', 'textbtn', 'Show all') : null);
  }

  // ---------- the window changing ----------
  let settle = 0, across = 0;
  new ResizeObserver(() => {
    box.classList.add('still');
    clearTimeout(settle);
    settle = setTimeout(() => box.classList.remove('still'), 150);
    render();
    const n = CrateModel.columns(width()).n;
    if (n !== across) { across = n; if (tiles) renderHomeRows(); }
  }).observe($('view-home'));
  if (typeof Covers !== 'undefined') Covers.onChange(() => { tilesSig = ''; if (tiles) renderHomeRows(); render(true); });

  return {
    render,
    playlists,
    previewTop,
    listenAgain,
    // Whether the covers chosen have songs to show (else the ones that play next stand there).
    hasPicks: () => !!PICKS[settings.homeCovers] && PICKS[settings.homeCovers](true).length > 0,
    previewTiles,
    // The front sleeve pressed: true when it was a pick (nothing was playing), so there's no screen to open.
    front() {
      if (shown.mode !== 'pick') return false;
      startPick();
      return true;
    },
  };
})();
