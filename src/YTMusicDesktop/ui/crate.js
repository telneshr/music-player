'use strict';

// Home's crate: the song playing stands at the front, and the songs coming next stand behind it like records.
// Below it, your playlists as tiles. The first part here only works out what goes where
// (tests/crate.test.cjs); the second draws it.
const CrateModel = (() => {
  // How big each record is, from the front one back, and how many can stand behind it. (The last size is only
  // for one on its way in or out, behind the last one.)
  const SIZES = [1, .945, .89, .835, .78, .725, .67, .615, .56, .505];
  const MOST = SIZES.length - 2;
  const STORE = 40; // songs to browse through when they aren't a queue: about five times what stands there
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // Spotify's rules: its artwork is shown as it is, so nothing of telnes' goes over one of its covers.
  // (Not when the person let telnes treat them like any other cover: Settings, SpotifyCovers.)
  const spotifyArt = (url) => !(typeof SpotifyCovers !== 'undefined' && SpotifyCovers.free) && /^https:\/\/[^/]*(\.scdn\.co|\.spotifycdn\.com)\//.test(String(url || ''));

  // The front sleeve's side, from the width of Home and the height of the view.
  const frontSize = (width, height) => (width <= 760 ? Math.min(280, width) : clamp(Math.round(height * .49), 248, width > 2000 ? 600 : 460));

  // Where the records behind the front one go: each shows a strip past the one in front of it, all standing on
  // one floor. `raise` says whether one may come forward over the others when pointed at: not if that would
  // cover a Spotify cover.
  function layout(width, f, records, frontSpotify) {
    const t = track(width, f, records.length), ahead = [{ right: f, spotify: !!frontSpotify }];
    return records.slice(0, t.count).map((r, at) => {
      const p = spot(t, at);
      const place = { ...p, raise: !ahead.some((a) => a.spotify && a.right > p.x) };
      ahead.push({ right: p.x + f * p.size, spotify: !!r.spotify });
      return place;
    });
  }

  // Browsing: the records move along behind the front one, which stays. How many stand there at once, how far
  // apart, and how many records it goes on for (`most`: none when all of them fit).
  function track(width, f, length) {
    const room = width - f, count = room < 40 ? 0 : Math.min(clamp(Math.round(room / 108), 1, MOST), length);
    return { f, count, strip: count ? Math.min(room / count, f * .45) : 0, most: count ? length - count : 0 };
  }
  // Where a record is at place `k` (0: right behind the front one), also between two places. Before the first
  // place it's wholly behind the front one, and after the last wholly behind the last: that's where they come
  // from and go to, so none has to be cut off or fade.
  function spot(t, k) {
    const at = clamp(k, -1, t.count), low = Math.min(Math.floor(at), SIZES.length - 3);
    const size = SIZES[low + 1] + (SIZES[low + 2] - SIZES[low + 1]) * (at - low), w = t.f * size;
    const right = (n) => t.f + clamp(n + 1, 0, t.count) * t.strip;
    return { x: right(k) - w, y: t.f - w, size, under: Math.max(0, 1 - (right(k) - right(k - 1)) / w) };
  }
  // Pulled past either end it gives way less and less, never by half a record.
  const PAST = .45;
  const stretch = (pos, most) => { const at = clamp(pos, 0, most), over = pos - at; return at + PAST * over / (Math.abs(over) + 1); };
  // A step of the movement towards `goal` (records, records per second): starts softly, keeps its speed when the goal
  // changes on the way, stops without swinging.
  const PULL = 8.5;
  function spring(pos, speed, goal, dt) {
    const by = pos - goal, c = speed + PULL * by, e = Math.exp(-PULL * dt);
    const to = goal + (by + c * dt) * e, now = (speed - PULL * c * dt) * e;
    return Math.abs(to - goal) < .008 && Math.abs(now) < .1 ? [goal, 0] : [to, now];
  }
  // The list changed while browsed to place `at`: where the same records stand now. The first of those in sight
  // that's still in it counts, the nearest one if it's there twice. The start when none is.
  function hold(was, at, back, count) {
    if (at <= 0) return 0;
    for (const x of was.slice(at, at + count)) {
      const key = keyOf(x);
      let best = -1;
      back.forEach((y, i) => { if (keyOf(y) === key && (best < 0 || Math.abs(i - at) < Math.abs(best - at))) best = i; });
      if (best >= 0) return best;
    }
    return 0;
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

  // What's in the crate, all of it (what fits is shown, the rest comes by browsing). `next` says what the records behind are: the queue or a mixed playlist (what really
  // comes next), "last" (nothing does), or songs to start from.
  function stack(o) {
    if (!o.ready) return { mode: 'loading', next: '', front: null, back: [] };
    const song = o.song && o.song.title ? o.song : null;
    if (!song) {
      for (const [what, list] of [['picks', o.picks], ['recent', o.recent], ['listen', o.listen], ['lists', o.lists]]) {
        if (list && list.length) {
          const each = what === 'lists' ? list : others(list, null); // (two playlists may have one name)
          return { mode: 'pick', next: what, front: from(each, what)[0], back: from(each.slice(1), what) };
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
    return { mode: 'song', next, front: song, back };
  }

  // The words beside the song: what's after it (`i` 0), or those on a record pulled out (`i` from 1).
  // [the small line, the name]
  const FROM_WHERE = { recent: 'Played lately', last: 'Played lately', picks: 'Recommended', lists: 'Your playlists', kept: 'From the same playlist' };
  function after(crate, i) {
    const x = crate.back[(i || 1) - 1];
    if (crate.next === 'queue' || crate.next === 'mix') return x ? [i > 1 ? `In ${i} songs` : 'Next', x.title] : ['', ''];
    if (i && x) return [x.why || (crate.next === 'listen' ? listenTitle() : FROM_WHERE[crate.next]) || '', x.title];
    if (crate.next === 'picks') return [x && x.why ? '' : 'Recommended', '']; // ("Made by telnes" isn't said on Home: the user's wish)
    return [crate.next === 'last' ? 'Last song in the queue' : '', ''];
  }

  // The same with the records browsed to place `at`: for what comes next, the first one in sight.
  const beside = (crate, at) => after(crate, at > 0 && (crate.next === 'queue' || crate.next === 'mix') ? at + 1 : 0);

  // Your playlists in the tiles: the one playing first, then those opened lately, then the rest as they came.
  function order(entries, isPlaying, opened) {
    const rank = (e) => { if (isPlaying(e)) return -1; const at = opened.indexOf(e.key); return at < 0 ? opened.length : at; };
    return entries.map((e, i) => [rank(e), i, e]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
  }

  // How many tiles go across, and whether they're big square cards, from the width of Home.
  const columns = (width) => (width >= 2200 ? { n: 9, cards: true } : width >= 1200 ? { n: 7, cards: true } : { n: width > 900 ? 4 : width > 640 ? 3 : 2, cards: false });

  // The line under a playlist's name: how many songs. (YouTube Music's own line says whose it is first, "telnes • 135
  // tracks", which on somebody's own playlists is only the name of their channel, over and over.)
  function tileLine({ count, said, auto }) {
    if (auto) return 'Updates by itself';
    if (count) return count === 1 ? '1 song' : `${count} songs`;
    const [first, ...rest] = String(said || '').split(/\s*•\s*/);
    return rest.join(' • ') || (/playlist/i.test(first) ? first : 'Playlist');
  }

  return { MOST, STORE, tileLine, spotifyArt, frontSize, layout, track, spot, stretch, spring, hold, slide, keyOf, same, stack, after, beside, order, columns };
})();

if (typeof module !== 'undefined') module.exports = CrateModel;

// Drawing it. #heroOpen stays the front sleeve (the cover code, animated covers and the song's menu already
// know it); the records behind are made here.
const Crate = typeof document === 'undefined' ? null : (() => {
  const box = $('crate'), cap = $('crateCap'), back = $('crateBack'), front = $('heroOpen'), around = front.parentElement;
  const calm = Motion.calm;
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
  const waiting = () => (!!lastStateSeen.signedIn || (lastStateSeen.signedIn === false && homeLoaded)) && !offline && !homeYt.loaded && Date.now() - waitSince < WAIT_MS;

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
    if (e.mix) return e.drawn ? '' : (Mixes.coverOf(e.mix) || {}).url || '';
    if (e.spotify) return e.art || '';
    return safeArt(e.item && e.item.art);
  }
  const drawn = (e) => !!e.drawn || !e.mix && !e.spotify && !!e.item && typeof Covers !== 'undefined' && Covers.has(browseIdOf(e.item));
  const hasCover = (e) => !!safeArt(artOf(e)) || drawn(e);

  function playlistEntries() {
    const mixes = typeof Mixes !== 'undefined' ? Mixes.shown().map(mixEntry) : [];
    // (A linked pair is one playlist here too, as on the Playlists page: the YouTube Music one, which opens the half that
    // songs play from.)
    const lists = railItems.filter((i) => !isHidden(i)).map(listEntry).map((e) => (Playlists.twinOf(e.key) ? { ...e, pair: true, open: () => Playlists.openPairOf(e.key) } : e));
    const others = spotifySongLists().map(spListEntry).filter((e) => !Playlists.twinOf(e.key));
    return CrateModel.order([...mixes, ...lists, ...others], isPlayingFrom, homeRecent.map((i) => 'l:' + browseIdOf(i)));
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
    if (stats) Stats.forgotten(CrateModel.STORE / 2, removedFromHome).forEach((x) => add({ ...x, spotify: isSpotifyId(x.id) }));
    picks = [...fresh, ...songs, ...known].slice(0, CrateModel.STORE);
    picksFor = homeShelves;
    return picks;
  }

  // "Made by telnes": worked out on this PC from the listening stats (ownpicks.js). One list for the day.
  // How many of them are played now, and how many weren't for a while: "now", "mix" or "old" (Settings).
  let ownMix = stored('ownMix', 'mix');
  let ownFor = null, ownDay = '', ownAs = '', ownHidden = null, ownRemoved = null, own = [], again = [];
  function madeHere() {
    if (typeof Stats === 'undefined' || !Stats.on) return [];
    const sp = $('spotifyOn').checked, day = new Date().toLocaleDateString('sv') + (sp ? '' : ' without Spotify');
    if (own.length && ownFor === Stats.songs() && ownDay === day && ownAs === ownMix && ownHidden === homeHidden && ownRemoved === HomeRemoved.list) return own;
    const songs = Stats.taste(sp).filter((x) => (sp || !isSpotifyId(x.id)) && !hiddenFromHome(x));
    // (The row leaves out the covers in sight; those further along start with what neither has.)
    const covers = OwnPicks.choose(songs, day, CrateModel.MOST + 2, ownMix);
    again = OwnPicks.again(songs, day, ownMix, covers);
    own = OwnPicks.further(songs, day, ownMix, covers, again, CrateModel.STORE).map((x) => ({ ...x, spotify: isSpotifyId(x.id) }));
    ownFor = Stats.songs();
    ownDay = day;
    ownAs = ownMix;
    ownHidden = homeHidden;
    ownRemoved = HomeRemoved.list;
    return own;
  }
  // The songs of Home's row "Listen again" when telnes picks; none when that row is YouTube Music's.
  const listenAgain = () => (settings.homeCovers === 'own' && madeHere().length ? again : []);
  // (With new songs between them, when those are switched on: newsongs.js.)
  // (The list stays the same all day; what was played from it since says so.)
  function sayToday(list) {
    const played = list.length ? Stats.playedToday() : null;
    return list.map((x) => (played(x) ? { ...x, why: OwnPicks.TODAY } : x));
  }
  const withNew = (quiet) => { const known = sayToday(madeHere()), fresh = known.length ? NewSongs.now(quiet) : []; return fresh.length ? NewSongsModel.mix(known, fresh) : known; };
  const PICKS = { picks: recommended, own: withNew };

  function inputs(quiet = false) {
    const song = playingSong();
    const kept = resuming && lastSong && lastSong.playlistId && typeof Lists !== 'undefined' ? Lists.get('browse:VL' + bare(lastSong.playlistId)) : null;
    let recent = null, listen = null, lists = null;
    // (Worked out only when asked for: most of the time the queue fills the crate.)
    return {
      ready: 'playing' in lastStateSeen || Welcome.missing() === 'consent',
      waiting: waiting(),
      song, resuming,
      queue: queueNow.map(row),
      auto: autoNow.shown && autoNow.on ? autoNow.items.map(row) : [],
      mix: mixRunning() ? Mixes.upcoming() : null,
      picks: PICKS[settings.homeCovers] ? PICKS[settings.homeCovers](quiet) : null,
      kept: kept ? songsOfShelves(kept.shelves).filter((i) => i.id).map(itemRecord) : null,
      get recent() { return recent || (recent = typeof Stats === 'undefined' ? [] : Stats.recent(CrateModel.STORE, 30, removedFromHome).map((x) => ({ ...x, spotify: isSpotifyId(x.id) }))); },
      get listen() { return listen || (listen = homeShelves.length ? homeShelves[0].items.slice(0, CrateModel.STORE).map(itemRecord) : []); },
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
    if (x.entry) x.entry.cover(img, size);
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

  // The menu of a cover: a song Home itself put there (picked by telnes or YouTube Music, or played lately). The songs that
  // really come next have theirs in Up next, and stay here as long as they do.
  const SUGGESTED = ['picks', 'recent', 'listen'];
  function menuOf(x) {
    if (!x || x.entry || !SUGGESTED.includes(x.from) || !x.id || (x.item && browseIdOf(x.item))) return [];
    const end = [HomeRemoved.entry(x.item || x)]; // (YouTube Music's own says who sings it; the record has only its line of text)
    if (isSpotifyId(x.id)) return spotifySongEntries(x, end);
    return entriesFor(x.item || { ...songEntry(x).item, album: x.album || null }, { end });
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
    if (!entry || calm.matches || entry[1].classList.contains('away')) return;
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

  // Everything behind the front one drawn anew, browsed to where it was.
  function drawRecords(width, f) {
    const seen = new Map();
    keys = shown.back.map((x) => { const k = CrateModel.keyOf(x), nth = seen.get(k) || 0; seen.set(k, nth + 1); return k + '#' + nth; });
    space = { width, f };
    track = CrateModel.track(width, f, shown.back.length);
    if (!held) goal = Math.max(0, Math.min(track.most, Math.round(goal)));
    if (!moving) pos = goal;
    if (moving) { laid = ''; lay(performance.now()); } else settled();
    arrows();
  }
  // The records standing still: those in sight, and nothing else.
  function settled() {
    sleevesFor(pos, pos + track.count);
    const records = shown.back.slice(pos, pos + track.count).map((x) => ({ spotify: CrateModel.spotifyArt(x.art) }));
    rest = CrateModel.layout(space.width, space.f, records, box.classList.contains('spfront'));
    standing = rest.map((p, i) => sleeves.get(keys[pos + i]));
    standing.forEach((b, i) => {
      b.classList.toggle('raise', rest[i].raise);
      b.tag.classList.toggle('roomy', rest[i].y > 44); // (room above for a name on two lines)
    });
    box.classList.toggle('slides', !!CrateModel.slide(rest, 0, space.f, space.width));
    if (!standing.includes(out)) out = null;
    stand();
  }

  // The records from place `from` up to `to` of the list, made or brought up to date; the others go.
  function sleevesFor(from, to) {
    const f = space.f, want = [];
    const size = Math.ceil(f * .95 / 40) * 40; // (setCover asks for more where the screen shows more)
    const spotify = (i) => !!shown.back[i] && CrateModel.spotifyArt(shown.back[i].art);
    for (let i = from; i < to; i++) {
      const x = shown.back[i], key = keys[i], p = CrateModel.spot(track, i - pos);
      let b = sleeves.get(key);
      const fresh = !b;
      if (fresh) {
        b = make('button', 'sleeve');
        b.type = 'button';
        b.addEventListener('click', () => click(b.record));
        attachEntries(b, () => menuOf(b.record));
        // What it is, on its upper edge once it's out (never on the cover: Spotify's rules).
        b.tag = make('span', 'tag');
        b.tag.setAttribute('aria-hidden', 'true');
        b.tag.append(make('b'), make('small'));
        b.tag.firstChild.dataset.notr = '';
        sleeves.set(key, b);
      }
      b.record = x;
      b.at = i;
      const sp = spotify(i);
      const art = x.art || (x.entry && drawn(x.entry) ? 'drawn' : '');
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
      b.classList.toggle('sp', sp);
      b.classList.toggle('flat', spotify(i + 1));
      const playable = !x.entry;
      b.setAttribute('aria-label', playable ? 'Play: ' + songName(x.title, x.artist) : songName(x.title, x.artist));
      if (fresh && moving) back.append(b);
      else if (fresh) {
        b.style.transform = `translate(${(p.x + 60).toFixed(1)}px, ${p.y.toFixed(1)}px) scale(${p.size})`;
        b.classList.add('arriving');
        back.append(b);
        b.getBoundingClientRect();
        b.classList.remove('arriving');
      }
      want.push(b);
    }
    // (One that browsing took out of sight is hidden behind another by now: nothing to fade.)
    for (const [key, b] of sleeves) {
      if (want.includes(b)) continue;
      sleeves.delete(key);
      if (moving || b.classList.contains('away')) { forget(b); b.remove(); } else drop(b);
    }
    // Tab goes front to back. (Nodes already in order aren't moved: moving one would cut its movement short.)
    let next = null;
    for (let i = want.length - 1; i >= 0; i--) {
      const b = want[i];
      if (next && !(b.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING)) back.insertBefore(b, next);
      next = b;
    }
  }

  // One record at place `k`, `by` pixels beside it.
  function put(b, p, k, by = 0) {
    b.style.zIndex = String(19 - Math.max(0, Math.ceil(k)));
    b.style.setProperty('--size', p.size.toFixed(4));
    b.style.setProperty('--dim', ((Math.max(0, k) + 1) * .07).toFixed(2));
    b.style.setProperty('--under', (p.under * 100).toFixed(1) + '%');
    b.style.transform = `translate(${(p.x + by).toFixed(1)}px, ${p.y.toFixed(1)}px) scale(${p.size.toFixed(4)})`;
  }

  // Puts the records where they stand, one of them slid out if it's pointed at.
  let standing = [], rest = [], space = { width: 0, f: 0 }, out = null;
  function stand() {
    const at = standing.indexOf(out);
    const places = (at >= 0 && CrateModel.slide(rest, at, space.f, space.width)) || rest;
    box.classList.toggle('pulled', places !== rest);
    standing.forEach((b, i) => {
      b.classList.remove('away');
      b.classList.toggle('out', places !== rest && i === at);
      put(b, places[i], i);
    });
    around.classList.toggle('flat', !!standing[0] && standing[0].classList.contains('sp'));
  }
  function slideOut(b) {
    if (b === out) return;
    out = b;
    box.classList.add('browsing');
    stand();
  }

  // ---------- browsing: the records move along, the front one stays ----------
  // Only on purpose: dragging them, the arrows, scrolling sideways, or the arrow keys. `pos` is the place in the list
  // of the first record in sight, between two places while moving; `goal` is where it's going.
  const LAG_MS = 320, FLING_S = .2;
  let track = CrateModel.track(0, 0, 0), keys = [], pos = 0, goal = 0, speed = 0;
  let moving = false, held = null, frame = 0, last = 0, lagFrom = 0, laid = '', usedAt = 0, songOf = '';
  const used = () => { usedAt = Date.now(); };
  const inUse = () => !!held || Date.now() - usedAt < 20000;

  function setOff() {
    if (moving) return;
    pointAt(null);
    moving = true;
    laid = '';
    // (A cover pulled out goes back in on the way, from where it really is.)
    standing.forEach((b, i) => { b.lag = new DOMMatrix(getComputedStyle(b).transform).e - rest[i].x; b.classList.remove('out'); });
    out = null;
    standing = [];
    box.classList.remove('pulled', 'browsing');
    box.classList.add('moving');
    lagFrom = last = performance.now();
  }
  const ask = () => { if (!frame) frame = requestAnimationFrame(tick); };
  function tick(now) {
    frame = 0;
    if (!moving) return;
    if (!held) [pos, speed] = CrateModel.spring(pos, speed, goal, Math.max(0, Math.min(.05, (now - last) / 1000)));
    last = now;
    const lagging = now - lagFrom < LAG_MS;
    if (!held && pos === goal && !lagging) { arrive(); return; }
    lay(now);
    if (!held || lagging) ask();
  }
  // The records while they move, with those about to come in sight.
  function lay(now) {
    const from = Math.max(0, Math.floor(Math.min(pos, goal)) - 1), to = Math.min(keys.length, Math.ceil(Math.max(pos, goal)) + track.count + 1);
    if (laid !== from + '-' + to) { laid = from + '-' + to; sleevesFor(from, to); }
    const left = Math.max(0, 1 - (now - lagFrom) / LAG_MS) ** 3;
    let first = null;
    for (let i = from; i < to; i++) {
      const b = sleeves.get(keys[i]), k = i - pos;
      const away = k <= -1 || k >= track.count;
      b.classList.toggle('away', away);
      put(b, CrateModel.spot(track, k), k, (b.lag || 0) * left);
      if (!away && !first) first = b;
    }
    around.classList.toggle('flat', !!first && first.classList.contains('sp'));
    arrows();
  }
  function arrive() {
    pos = goal;
    speed = 0;
    for (const b of sleeves.values()) b.lag = 0;
    settled();
    moving = false;
    box.classList.remove('moving');
    words();
    arrows();
    const b = document.activeElement;
    if (standing.includes(b) && b.matches(':focus-visible')) slideOut(b);
  }
  // Goes on to where record `to` is the first in sight.
  function glide(to) {
    used();
    goal = Math.max(0, Math.min(track.most, Math.round(to)));
    if (goal === pos && !moving) return;
    setOff();
    const far = 3 * track.count; // (a long way: only the last part of it is seen)
    if (Math.abs(goal - pos) > far) pos = goal - Math.sign(goal - pos) * far;
    if (calm.matches) arrive(); else { lay(performance.now()); ask(); }
  }
  function arrows() {
    const at = Math.round(goal), set = (b, what, on) => { if (b[what] !== on) b[what] = on; };
    set($('crateBrowse'), 'hidden', !track.most);
    set($('cratePrev'), 'disabled', at <= 0);
    set($('crateMore'), 'disabled', at >= track.most);
  }
  $('cratePrev').addEventListener('click', () => glide(Math.round(goal) - track.count));
  $('crateMore').addEventListener('click', () => glide(Math.round(goal) + track.count));

  // Dragging. It counts from a few pixels on, and then the click that ends it doesn't.
  const DRAG_PX = 6;
  let pressed = null, swallow = false;
  box.addEventListener('pointerdown', (e) => {
    swallow = false;
    pressed = !e.button && e.isPrimary && track.count && !e.target.closest('.heroplay') ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
  });
  addEventListener('pointermove', (e) => {
    if (!pressed || e.pointerId !== pressed.id) return;
    if (!(e.buttons & 1) || !track.count) { letGo(); return; } // (let go outside the window, or nothing left to drag)
    if (!held || held.wheel) {
      const x = Math.abs(e.clientX - pressed.x);
      if (x < DRAG_PX || x < Math.abs(e.clientY - pressed.y)) return;
      setOff();
      held = { x: e.clientX, at: pos, path: [] };
      box.classList.add('held');
    }
    used();
    pos = goal = CrateModel.stretch(held.at - (e.clientX - held.x) / track.strip, track.most);
    held.path = [...held.path.filter((p) => e.timeStamp - p.t < 100), { t: e.timeStamp, x: e.clientX }];
    ask();
  });
  function letGo(e) {
    pressed = null;
    if (!held || held.wheel) return;
    const first = held.path[0], end = held.path[held.path.length - 1], over = e ? e.timeStamp : end.t;
    // (Thrown it goes on a little; held still before letting go, it doesn't.)
    speed = track.count && end.t > first.t && over - end.t < 80 ? -(end.x - first.x) / track.strip / ((end.t - first.t) / 1000) : 0;
    speed = Math.max(-30, Math.min(30, speed));
    held = null;
    last = performance.now();
    box.classList.remove('held');
    swallow = true;
    setTimeout(() => { swallow = false; }, 60);
    glide(pos + Math.max(-track.count, Math.min(track.count, speed * FLING_S)));
  }
  addEventListener('pointerup', (e) => { if (pressed && e.pointerId === pressed.id) letGo(e); });
  addEventListener('pointercancel', (e) => { if (pressed && e.pointerId === pressed.id) letGo(); });
  box.addEventListener('click', (e) => { if (swallow) { swallow = false; e.preventDefault(); e.stopPropagation(); } }, true);
  box.addEventListener('dragstart', (e) => e.preventDefault());

  // Scrolling sideways (touchpad, or Shift and the wheel). The usual wheel goes on scrolling the page.
  let wheelEnd = 0;
  $('homeTop').addEventListener('wheel', (e) => {
    const by = (e.shiftKey ? e.deltaX || e.deltaY : Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : 0) * (e.deltaMode ? 40 : 1);
    if (!by || e.ctrlKey || !track.most) return;
    e.preventDefault();
    if (held && !held.wheel) return;
    clearTimeout(wheelEnd);
    if (Math.abs(by) >= 80) { held = null; glide(Math.round(goal) + Math.sign(by)); return; } // (a notch of a wheel: one record)
    used();
    setOff();
    held = { wheel: true, at: 0 };
    speed = 0;
    pos = goal = Math.max(0, Math.min(track.most, pos + by / track.strip));
    ask();
    wheelEnd = setTimeout(() => { if (held && held.wheel) { held = null; last = performance.now(); glide(pos); } }, 140);
  }, { passive: false });

  // The arrow keys, once Tab has reached a cover: on to the next one, further along when it's out of sight.
  // (After a mouse click they move through the song, as everywhere in telnes.)
  box.addEventListener('keydown', (e) => {
    const b = e.target.closest('.sleeve');
    if ((!b && e.target !== front) || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || !e.target.matches(':focus-visible')) return;
    const at = b ? b.at : -1, end = track.count ? keys.length - 1 : -1;
    const to = { ArrowRight: Math.min(end, at + 1), ArrowLeft: at - 1, Home: -1, End: end }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    if (to < 0) { front.focus(); glide(0); return; }
    const first = Math.round(goal);
    glide(to < first ? to : to >= first + track.count ? to - track.count + 1 : first);
    const next = sleeves.get(keys[to]);
    if (next) next.focus({ preventScroll: true });
  });

  function drawPick() {
    const picked = shown.mode === 'pick' ? shown.front : null;
    const at = picked ? CrateModel.keyOf(picked) + '|' + (picked.art || !!picked.entry && drawn(picked.entry)) : '';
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
    const note = Welcome.question() || emptyState('Nothing played yet', 'Search for a song, press it, and it plays.', { label: 'Find a song', run: () => Search.focus() });
    note.querySelector('button').classList.add('primary');
    return note;
  }
  function drawEmpty() {
    const slot = $('crateEmpty');
    slot.hidden = shown.mode !== 'empty';
    if (slot.hidden || (slot.firstChild && slot.dataset.why === Welcome.missing())) return;
    slot.dataset.why = Welcome.missing(); // (Google's question goes once it's answered)
    slot.replaceChildren(nothingYet());
  }

  function words() {
    const at = Math.round(goal), [line, name] = CrateModel.beside(shown, at);
    const after = $('crateAfter'), what = $('crateNext');
    setText(after, line);
    const text = nameBehind(shown, at + 1, name);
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
    const now = [homeYt.loaded, offline, lastStateSeen.signedIn, settings.latinLetters, String(settings.latinOff), settings.homeCovers, ownMix, state.id, state.title, lastStateSeen.art, resuming, numberOf(queueNow), numberOf(autoNow), mixRunning(), numberOf(homeShelves), width, height, 'playing' in lastStateSeen].join('|');
    if (!force && now === sig) return;
    sig = now;
    const f = CrateModel.frontSize(width, height);
    $('homeTop').style.setProperty('--f', f + 'px');
    const was = shown.back, song = playingSong();
    shown = CrateModel.stack(inputs());
    // Another song: back to the start, unless someone is browsing. Then the covers in sight stay in sight.
    const songNow = song ? CrateModel.keyOf(song) : '';
    if (songNow !== songOf && !inUse()) pos = goal = speed = 0;
    else {
      const at = Math.round(goal), by = CrateModel.hold(was, at, shown.back, track.count) - Math.max(0, at);
      pos += by;
      goal += by;
      if (held) held.at += by;
    }
    songOf = songNow;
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
    if (goal > 0) used();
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

  const lineOf = (e) => CrateModel.tileLine(e.mix ? { count: e.mix.songs.length, auto: e.mix.auto }
    : e.spotify ? { count: e.count } : { count: Downloads.songsIn(e.item.subtitle), said: e.item.subtitle });
  function tile(e, on) {
    const wrap = make('div', 'pltile' + (on ? ' on' : ''));
    const b = make('button', 'plopen');
    b.type = 'button';
    b.addEventListener('click', () => e.open());
    if (e.item && !e.mix) attachMenu(b, e.item);
    let art;
    if (hasCover(e)) {
      art = make('img', 'plart');
      art.alt = '';
      art.loading = 'lazy';
      const size = CrateModel.columns(width()).cards ? 360 : 120;
      e.cover(art, size);
      if (CrateModel.spotifyArt(artOf(e))) art.classList.add('sp');
    } else {
      art = make('img', 'plart');
      art.alt = '';
      bareCover(art, e.item && !e.mix ? bareMark(e.item) : 'playlists');
    }
    const name = make('span', 'plname');
    const t1 = make('span', 't1', e.title);
    t1.dataset.notr = '';
    t1.title = e.title;
    // (Whose playlist it is, by the services' small marks, as on the Playlists page.)
    const t2 = make('span', 't2 libsub'), said = make('span', '', on ? 'Playing from here' : lineOf(e));
    said.dataset.tr = '';
    t2.append(...Playlists.marks(e.mix || e.pair ? ['yt', 'sp'] : e.spotify ? ['sp'] : ['yt']), said);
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
    if (Welcome.missing()) return emptyState('No playlists yet', 'Sign in to YouTube Music and yours show up here. You can also make one just in telnes.', { label: 'Sign in', run: () => Welcome.signIn('youtube') });
    return emptyState('No playlists yet', 'Playlists you make or follow show up here.', { label: 'Open Playlists', run: () => showView('library') });
  }

  // The "Your playlists" row of Home (Customize Home moves it and turns it off).
  function playlists() {
    const list = playlistEntries(), across = CrateModel.columns(width());
    const most = across.cards ? across.n : across.n * 2;
    // (Before the player's first word there's no telling whether there are any.)
    const how = list.length ? '' : !('playing' in lastStateSeen) && !Welcome.missing() ? 'loading' : tilesWaiting() || 'none';
    const on = list.find(isPlayingFrom);
    playingKey = on ? on.key : '';
    const now = [across.n, tilesAll, how, offline, lastStateSeen.signedIn, Welcome.missing(), playingKey,
      list.map((e) => e.key + e.title + lineOf(e) + artOf(e) + drawn(e) + !!e.pair).join(',')].join('|');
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
      for (let i = 0; i < across.n; i++) {
        const c = make('div', 'skelcard plskel'), lines = make('span');
        lines.append(make('i', 'skelln'), make('i', 'skelln short'));
        c.append(make('i', 'skelart'), lines);
        grid.append(c);
      }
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
    crate.classList.remove('browsing', 'pulled', 'slides', 'moving', 'held');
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
    at('crateBrowse').hidden = !CrateModel.track(width, f, records.length).most;
    at('cratePrev').disabled = true;
    at('crateMore').disabled = false;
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
    // The front sleeve's menu, when it's a pick: false when it's the song playing.
    frontMenu(x, y) {
      if (shown.mode !== 'pick') return false;
      SongMenu.open(x, y, withPlay(menuOf(shown.front), () => click(shown.front)));
      return true;
    },
    // The front sleeve pressed: true when it was a pick (nothing was playing), so there's no screen to open.
    front() {
      if (shown.mode !== 'pick') return false;
      startPick();
      return true;
    },
  };
})();
