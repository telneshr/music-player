// Tests for the "On repeat" playlist (ui/onrepeat.js, in ui/mixes.js) and for Spotify playlists' covers
// (bridge/spotify-bridge.js).   Run: node --test tests/*.cjs   (made-up songs; no service is reached)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const at = (p) => path.join(__dirname, '../src/YTMusicDesktop', p);
const read = (p) => fs.readFileSync(at(p), 'utf8');
const APP = read('ui/app.js');
const ALBUM = 'A'.repeat(22);
const plain = (x) => JSON.parse(JSON.stringify(x));
const songs = (n, plays = 5) => Array.from({ length: n }, (_, i) => ({ id: 'yt' + i, title: 'Song ' + i, artist: 'Demo Band', art: 'https://example.com/' + i, artists: [], plays: plays + n - i }));

function load(top, { statsOn = true, spotifyFirst = false } = {}) {
  const saved = new Map([['mixes', JSON.stringify([{ id: 'm1', name: 'Mine', songs: [{ src: 'yt', id: 'yt0', title: 'Song 0', artist: 'Demo Band' }] }])], ['statsOn', JSON.stringify(statsOn)], ['spotifyFirst', JSON.stringify(spotifyFirst)]]);
  const sent = [], menus = [], said = [], covers = [], asked = [];
  const element = (tag = '', cls = '', text = '') => ({
    tag, cls, textContent: text, classList: { add() {}, toggle(c, v) { this[c] = v; } }, dataset: {}, children: [], hidden: false, handlers: {},
    append(...c) { this.children.push(...c); }, replaceChildren(...c) { this.children = c; }, addEventListener(t, f) { this.handlers[t] = f; }, setAttribute() {},
  });
  const elements = {}, rows = [];
  const context = vm.createContext({ ArtistNames: require('../src/YTMusicDesktop/ui/names.js'),
    console, window: { addEventListener() {} }, document: { querySelectorAll: () => rows },
    $: (id) => (elements[id] = elements[id] || element()),
    make: (tag, cls, text) => { const e = element(tag, cls, text); if (/mixrow/.test(cls)) rows.push(e); return e; },
    stored: (k, d) => (saved.has(k) ? JSON.parse(saved.get(k)) : d), store: (k, v) => saved.set(k, JSON.stringify(v)),
    isSpotifyId: (id) => String(id).startsWith('sp:'), coreTitle: (t) => String(t).toLowerCase(), safeArt: (a) => a || '', offline: false, resumeTo: null, setTimeout: () => 0,
    setItemCover: (img, item) => { img.item = item; }, Covers: { open: (...a) => covers.push(a), forget: (id) => covers.push(['forgotten', id]) }, redrawQueue: () => context.drawn++, drawn: 0, showShuffle() {},
    spotifyPlaceOf: async (e) => { asked.push(e.id); return context.onSpotify(e); }, onSpotify: () => null,
    I18N: { tr: (s) => s }, Stats: { top: (days, max) => { assert.equal(days, 30); return { songs: context.top.slice(0, max) }; } },
    current: 'home', detailItem: null, lastStateSeen: null, send: (...a) => sent.push(a), toast() {}, setCover() {}, bareCover() {}, svgIcon: element, rowAction: element,
    REMOVE_ICON: '', MORE_ICON: '', emptyState: (t) => element('empty', '', t), attachEntries: (el, entries) => menus.push(entries), entriesButton: () => element('button'), songEntry: (x) => ({ item: { id: x.id, title: x.title } }),
    PlaySort: { order: () => null }, Playlists: { says: (x) => said.push(x), markPage() {}, drawBar() {}, render() {}, forget() {} }, Downloads: { showList() {} }, MotionCovers: { show() {} }, Vis: { markRow() {} }, SongMenu: { open() {} }, askConfirm() {}, fmt: String,
    switchView: (n) => { context.current = n; }, openDetail: (i) => context.Mixes_.fill(i), youTubeTwin: async () => null, lengthIn: () => 0,
  });
  context.top = top;
  if (spotifyFirst) context.$('spotifyOn').checked = true;
  vm.runInContext(read('ui/onrepeat.js') + read('ui/mixes.js') + ';globalThis.Mixes_ = Mixes; globalThis.OnRepeat_ = OnRepeat;', context);
  return { covers, asked, said, M: context.Mixes_, O: context.OnRepeat_, context, sent, rows, menus, el: (id) => context.$(id), saved: () => JSON.parse(saved.get('mixes')) };
}
const playedIds = (app) => app.sent.filter((s) => s[0] === 'play').map((s) => JSON.parse(s[2]).watchEndpoint.videoId);

test('the songs played most, first in the lists shown, but never kept or offered for saving to', () => {
  const app = load(songs(6));
  assert.deepEqual(plain(app.M.shown().map((m) => m.name)), ['On repeat', 'Mine']);
  assert.equal(app.O.now().songs[0].id, 'yt0');
  assert.deepEqual(plain(app.M.list().map((m) => m.id)), ['m1']);
  const entry = { src: 'yt', id: 'yt9', title: 'New', artist: 'Demo Band' };
  assert.deepEqual(plain(app.M.savedIn(entry).map((m) => m.id)), ['m1']);
  assert.equal(app.M.setIn('onrepeat', entry, true), false);
  app.M.setIn('m1', entry, true);
  assert.deepEqual(app.saved().map((m) => m.id), ['m1']);
});

test('too few songs, songs played once, or stats turned off: not shown, and it says why', () => {
  for (const app of [load([]), load(songs(4)), load(songs(9).map((x) => ({ ...x, plays: 1 })))]) {
    assert.equal(app.O.now(), null);
    assert.match(app.O.missing(), /5 songs at least twice/);
  }
  const off = load(songs(9), { statsOn: false });
  assert.equal(off.O.now(), null);
  assert.match(off.O.missing(), /turned off in Settings/);
  off.M.play('onrepeat');
  off.context.openDetail({ mix: 'onrepeat', title: 'On repeat' });
  assert.equal(off.sent.length, 0);
});

test('a Spotify song plays from its album; an id of neither service is left out', () => {
  const app = load([{ id: `sp:${ALBUM}:One: Two`, title: 'One: Two', artist: 'Demo', plays: 9 }, { id: 'sp:short:Bad', title: 'Bad', artist: 'Demo', plays: 8 }, ...songs(5)]);
  const list = app.O.now().songs;
  assert.equal(list.length, 6);
  assert.deepEqual([list[0].src, list[0].album, list[0].title], ['sp', ALBUM, 'One: Two']);
  app.M.play('onrepeat');
  assert.deepEqual(JSON.parse(app.sent.find((s) => s[0] === 'spotifyPlay')[2]), { album: ALBUM, track: '', title: 'One: Two' });
});

test('its page plays the row pressed even when the order has changed since', () => {
  const app = load(songs(6));
  app.context.openDetail({ mix: 'onrepeat', title: 'On repeat' });
  app.context.top = songs(6).reverse();
  app.rows[1].handlers.click();
  assert.deepEqual(playedIds(app), ['yt1']);
  assert.equal(app.rows[1].classList.current, true);
  assert.equal(app.rows.filter((r) => r.classList.current).length, 1);
  assert.equal(app.el('detailRename').hidden && app.el('detailDelete').hidden, true);
  assert.equal(app.menus.length, 6);
  // From Home it plays what's most played now.
  app.context.current = 'home';
  app.M.play('onrepeat');
  assert.deepEqual(playedIds(app), ['yt1', 'yt5']);
});

test('one made here still opens with its own buttons', () => {
  const app = load(songs(6));
  app.context.openDetail({ mix: 'm1', title: 'Mine' });
  assert.equal(app.el('detailRename').hidden || app.el('detailDelete').hidden, false);
  assert.deepEqual([app.said[0].songs, app.said[0].note], [1, 'Mixed, kept in telnes.']);
});

// ---------- its order, and where its songs play from ----------
const heardAt = (id, pos, more = {}) => ({ source: 'youtube', id, title: 'Song ' + id.slice(2), pos, dur: 200, playing: true, ...more });
const order = (app) => plain(app.M.running.songs.map((e) => e.id));
const turn = () => new Promise((r) => setImmediate(r));

test('shuffled, it plays its own songs, each once, in the order Up next shows', () => {
  const app = load(songs(12));
  app.M.play('onrepeat', 0, true);
  const list = order(app);
  assert.deepEqual([...list].sort(), songs(12).map((x) => x.id).sort());
  assert.equal(app.M.running.shuffled, true);
  for (const id of list.slice(0, 11)) { app.M.onState(heardAt(id, 1)); app.M.onState(heardAt(id, 198)); app.M.onState(heardAt('other', 0)); }
  assert.deepEqual(playedIds(app), list);
  assert.ok(app.context.drawn >= 12, 'Up next is drawn again with each song');
});

test('Shuffle pressed while it plays: the rest is mixed; pressed again, on from this song in the playlist\'s order', () => {
  const app = load(songs(30));
  app.M.play('onrepeat');
  app.M.jumpTo(3);
  const kept = app.M.running.songs;
  app.M.onKey('shuffle');
  assert.deepEqual([order(app).slice(0, 2), app.M.running.at], [['yt0', 'yt3'], 1], 'those jumped over still come');
  assert.notDeepEqual(order(app).slice(2), songs(30).map((x) => x.id).filter((id) => !/^yt[03]$/.test(id)));
  assert.equal(new Set(order(app)).size, 30);
  assert.equal(app.M.running.songs, kept); // (playing.js knows the playlist by its list)
  assert.deepEqual(app.sent.at(-1).slice(0, 2), ['mix', 2]);
  app.M.jumpTo(10);
  const now = order(app)[10];
  app.M.onKey('shuffle');
  assert.deepEqual([order(app)[app.M.running.at], order(app)], [now, songs(30).map((x) => x.id)]);
  assert.deepEqual(app.sent.at(-1).slice(0, 2), ['mix', 1]);
  app.M.onKey('shuffle');
  assert.deepEqual([order(app).slice(0, 3), order(app).length, app.M.running.at], [['yt0', 'yt3', now], 30, 2], 'on again: only the three heard are over');
});

test('songs in Up next can be moved, taken out and added; the one playing stays', () => {
  const app = load(songs(5));
  app.M.play('onrepeat');
  app.M.move(4, 1); app.M.takeOut(2); app.M.takeOut(0); app.M.move(1, 0);
  assert.deepEqual(order(app), ['yt0', 'yt4', 'yt2', 'yt3']);
  app.M.insert({ src: 'yt', id: 'n1', title: 'N1' }, true);
  app.M.insert({ src: 'yt', id: 'n2', title: 'N2' }, false);
  app.M.insert({ src: 'yt', id: 'n3', title: 'N3' }, false, { index: 2 });
  assert.deepEqual(order(app), ['yt0', 'n1', 'n3', 'yt4', 'yt2', 'yt3', 'n2']);
  app.M.onKey('shuffle'); app.M.onKey('shuffle');
  assert.deepEqual(order(app).slice().sort(), ['n1', 'n2', 'n3', 'yt0', 'yt2', 'yt3', 'yt4'], 'one taken out stays out');
});

test('it goes on after an update as it was, also from an older telnes', () => {
  const app = load(songs(8)), later = load(songs(8));
  app.M.play('onrepeat', 0, true);
  const told = plain(app.M.handOver());
  later.M.carryOn(told, { id: '', pos: 0 });
  assert.deepEqual([order(later), later.M.running.shuffled], [order(app), true]);
  const { all, base, shuffled, ...old } = told;
  later.M.carryOn({ ...old, places: null }, { id: '', pos: 0 });
  assert.deepEqual(order(later), order(app));
});

test('Spotify going on with the album: the playlist\'s next song plays, also when 0:00 comes before the new name or a report is late', () => {
  const spotify = [1, 2].map((n) => ({ id: `sp:${ALBUM}:S${n}`, title: 'S' + n, artist: 'Demo Band', plays: 9 - n }));
  const state = (title, pos) => ({ source: 'spotify', id: `sp:${ALBUM}:${title}`, title, pos, dur: 200, playing: true });
  const asks = (app) => app.sent.filter((s) => s[0] === 'spotifyPlay').map((s) => JSON.parse(s[2]).title);
  const run = (...states) => { const app = load([...spotify, ...songs(4, 1)]); app.M.play('onrepeat'); states.forEach((s) => app.M.onState(s)); return app; };
  assert.deepEqual(asks(run(state('S1', 1), state('S1', 199), state('Album song', 0))), ['S1', 'S2']);
  assert.deepEqual(asks(run(state('S1', 1), state('S1', 199), state('S1', 0), state('Album song', 0.5))), ['S1', 'S2']);
  const loading = run(state('S1', 1), state('S1', 50), { ...state('', 0), id: '' });
  assert.equal(loading.M.playing, true);
  loading.M.onState(state('Picked by hand', 1));
  assert.equal(loading.M.playing, false);
});

test('"Play songs from Spotify when it has them": from where it was heard there, else looked for, else from YouTube Music', async () => {
  const [known, found, none, ...rest] = songs(6);
  const app = load([{ ...known, sp: `sp:${ALBUM}:Song 0 there` }, found, none, ...rest], { spotifyFirst: true });
  app.context.onSpotify = (e) => (e.id === 'yt1' ? { album: 'B'.repeat(22), track: 'T'.repeat(22), title: 'Song 1' } : null);
  const last = () => { const s = app.sent.filter((x) => /^(play|spotifyPlay)$/.test(x[0])).at(-1), v = JSON.parse(s[2]); return [s[0], v.title || v.watchEndpoint.videoId]; };
  const heard = (album, title, pos) => app.M.onState({ source: 'spotify', id: `sp:${album}:${title}`, title, pos, dur: 200, playing: true });
  app.M.play('onrepeat');
  assert.deepEqual(last(), ['spotifyPlay', 'Song 0 there']);
  assert.deepEqual(app.asked, []);
  heard(ALBUM, 'Song 0 there', 1); heard(ALBUM, 'Song 0 there', 60);
  await turn();
  assert.deepEqual(app.asked, ['yt1'], 'the next one is looked for ahead');
  heard(ALBUM, 'Song 0 there', 199); heard(ALBUM, 'Album song', 0);
  assert.deepEqual(last(), ['spotifyPlay', 'Song 1'], 'at once');
  app.M.jumpTo(2);
  await turn(); await turn();
  assert.deepEqual(last(), ['play', 'yt2']);
  app.M.jumpTo(1);
  app.M.onSpotifyPlayed({ ok: false, why: 'unavailable' });
  assert.deepEqual(last(), ['play', 'yt1']);
  assert.deepEqual(app.asked, ['yt1', 'yt2'], 'each is looked for once');
  // Off, nothing goes to Spotify.
  const off = load([{ ...known, sp: `sp:${ALBUM}:Song 0 there` }, ...songs(6).slice(1)]);
  off.M.play('onrepeat');
  assert.deepEqual([playedIds(off), off.sent.some((s) => s[0] === 'spotifyPlay')], [['yt0'], false]);
});

test('its cover can be edited, and so can one of a playlist made here, which goes with it', () => {
  const app = load(songs(6));
  app.context.openDetail({ mix: 'onrepeat', title: 'On repeat' });
  assert.equal(app.el('detailCover').hidden, false);
  assert.equal(app.el('detailArt').item.mix, 'onrepeat');
  app.el('detailCover').onclick();
  app.context.openDetail({ mix: 'm1', title: 'Mine' });
  app.el('detailCover').onclick();
  assert.deepEqual(plain(app.covers), [['m:onrepeat', 'On repeat'], ['m:m1', 'Mine']]);
});

// ---------- Spotify playlists' covers ----------
const bridge = read('bridge/spotify-bridge.js');
const coverIn = vm.runInNewContext(bridge.match(/^ {2}const coverIn = .*$/m)[0] + '; coverIn');
const rowWith = (...src) => ({ querySelectorAll: () => src.map((s) => ({ src: s })) });

test("a playlist's cover is taken from any of Spotify's picture addresses, and from nowhere else", () => {
  for (const url of ['https://i.scdn.co/image/ab67706c0000da84', 'https://mosaic.scdn.co/60/abc', 'https://image-cdn-ak.spotifycdn.com/image/ab67']) assert.equal(coverIn(rowWith('data:x', url)), url);
  assert.equal(coverIn(rowWith('https://evil.example/i.scdn.co/x', 'https://spotifycdn.com.evil.example/x', 'http://i.scdn.co/x')), '');
  assert.equal(coverIn(rowWith()), '');
});

test('telnes accepts the same addresses, and asks for small ones larger', () => {
  const from = (name, end) => APP.slice(APP.indexOf(name), APP.indexOf(end, APP.indexOf(name)));
  const { safeArt, setCover } = vm.runInNewContext(from('const safeArt', '// YouTube lists small') + 'const NO_COVER = "none";' + from('function setCover', '// The playing song') + '; ({ safeArt, setCover })', { URL });
  for (const url of ['https://i.scdn.co/image/x', 'https://mosaic.scdn.co/60/x', 'https://image-cdn-fa.spotifycdn.com/image/x']) assert.equal(safeArt(url), url);
  for (const url of ['https://spotifycdn.com.evil.example/x', 'https://evilspotifycdn.com/x', 'https://a.scdn.co/x']) assert.equal(safeArt(url), '');
  const big = (url, size) => { const img = {}; setCover(img, url, size); return img; };
  const code = 'c'.repeat(24);
  assert.equal(big('https://mosaic.scdn.co/60/abc', 480).src, 'https://mosaic.scdn.co/300/abc');
  assert.equal(big(`https://i.scdn.co/image/ab67616d00004851${code}`, 480).src, `https://i.scdn.co/image/ab67616d00001e02${code}`);
  assert.equal(big('https://mosaic.scdn.co/60/abc', 60).src, 'https://mosaic.scdn.co/60/abc');
  const img = big('https://mosaic.scdn.co/60/abc', 480);
  img.onerror();
  assert.equal(img.src, 'https://mosaic.scdn.co/60/abc');
});

// The library beside Spotify's page: `rows` in view at a time, more as it scrolls, covers a moment later.
function library(all, { links = false, inView = 3, folded = false } = {}) {
  const posts = [], clicks = [];
  let open = !folded;
  const buttons = () => { const name = open ? 'Collapse Your Library' : 'Open Your Library'; return [{ getAttribute: () => name, click() { clicks.push(name); open = !open; } }]; };
  let top = 0, asked = 0;
  const box = { clientHeight: 100, scrollHeight: 1000, parentElement: null, get scrollTop() { return top; }, set scrollTop(v) { top = v; asked = 0; } };
  const view = () => all.slice(Math.round(top / 80) * (inView - 1), Math.round(top / 80) * (inView - 1) + inView).map((p) => {
    const row = { parentElement: box, querySelectorAll: () => (asked > 1 && p.art ? [{ src: p.art }] : []) };
    const closest = (sel) => (/role="row"/.test(sel) || /nav/.test(sel) ? row : null);
    return { id: 'listrow-title-spotify:playlist:' + p.id, textContent: p.name, innerText: p.name + '\nPlaylist', getAttribute: (n) => (n === 'href' ? '/playlist/' + p.id : null), closest };
  });
  const from = bridge.slice(bridge.indexOf('  const idIn = (a, kind)'), bridge.indexOf('  const plRead = async')).replace(/ {2}const go = async[\s\S]*?\n {2}};\n/, '');
  const { plLists } = vm.runInNewContext(from + '; ({ plLists })', {
    document: { querySelector: () => (all.length ? {} : null), querySelectorAll: (sel) => { asked++; if (/button/.test(sel)) return buttons(); return open && sel.startsWith('a[') === links ? view() : []; } }, getComputedStyle: (x) => ({ overflowY: x === box ? 'auto' : 'visible' }),
    wait: async () => {}, until: async (ok, ms) => { for (let t = 0; t < ms && !ok(); t += 100); return ok(); }, post: (m) => posts.push(plain(m)),
  });
  return plLists('r').then(() => { library.last = posts[0]; library.clicks = clicks; return posts[0].lists; });
}
const pls = Array.from({ length: 8 }, (_, i) => ({ id: String(i).padStart(22, 'P'), name: 'List ' + i, art: i === 4 ? '' : 'https://mosaic.scdn.co/60/' + i }));

test('a library that is not there yet is no answer, not an empty one', async () => {
  assert.deepEqual(await library([]), []);
  assert.equal(library.last.ok, false);
});

test('a library folded up is opened to be read, then folded up again; an open one is left alone', async () => {
  assert.deepEqual(await library(pls, { folded: true }), pls);
  assert.deepEqual(library.clicks, ['Open Your Library', 'Collapse Your Library']);
  await library(pls);
  assert.deepEqual(library.clicks, []);
});

for (const links of [false, true]) {
  test(`every playlist of the library is read, with its cover (${links ? 'rows as links' : 'rows named by id'})`, async () => {
    assert.deepEqual(await library(pls, { links }), pls);
  });
}

test('Home\'s crate: what a mixed playlist plays next, and starting from one of those', () => {
  const app = load([]);
  assert.deepEqual(plain(app.M.upcoming()), []);
  app.M.play('m1');
  assert.deepEqual(plain(app.M.upcoming()), []); // (one song: nothing after it)
  const many = load(songs(12));
  many.M.play('onrepeat');
  assert.deepEqual(plain(many.M.upcoming().map((x) => [x.at, x.id])).slice(0, 2), [[1, 'yt1'], [2, 'yt2']]);
  assert.equal(many.M.upcoming().length, 11); // (all of them: Home's covers can be browsed)
  many.M.jumpTo(3);
  assert.equal(playedIds(many).pop(), 'yt3');
  assert.equal(many.M.upcoming()[0].id, 'yt4');
  many.M.jumpTo(99);
  assert.equal(many.M.upcoming()[0].id, 'yt4');
});

test('YouTube Music not answering stops a mixed playlist where it is; a song that isn\'t there is skipped', async () => {
  const spotify = [1, 2, 3].map((n) => ({ src: 'sp', album: ALBUM, title: 'S' + n, artist: 'Demo Band', dur: 100 }));
  const run = async (failed) => {
    const app = load([]);
    Object.assign(app.context, { offline: false, twinSearchFailed: failed });
    const said = []; app.context.toast = (t) => said.push(t);
    app.context.stored = (k, d) => (k === 'mixes' ? [{ id: 'm2', name: 'Two', songs: spotify }] : d);
    app.M.play('m2');
    app.M.onSpotifyPlayed({ ok: false, why: 'off' });
    await new Promise((r) => setImmediate(r));
    return { at: app.M.running && app.M.running.at, said };
  };
  assert.deepEqual(await run(false).then((r) => [r.at, r.said.length, /^Skipped S1/.test(r.said[0])]), [1, 1, true]);
  assert.deepEqual(await run(true).then((r) => [r.at, r.said]), [null, ['YouTube Music didn\'t answer the search, so the playlist stops here. Try again in a moment.']]);
});
