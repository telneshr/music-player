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

function load(top, { statsOn = true } = {}) {
  const saved = new Map([['mixes', JSON.stringify([{ id: 'm1', name: 'Mine', songs: [{ src: 'yt', id: 'yt0', title: 'Song 0', artist: 'Demo Band' }] }])], ['statsOn', JSON.stringify(statsOn)]]);
  const sent = [], menus = [], said = [];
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
    isSpotifyId: (id) => String(id).startsWith('sp:'), coreTitle: (t) => String(t).toLowerCase(), safeArt: (a) => a || '',
    I18N: { tr: (s) => s }, Stats: { top: (days, max) => { assert.equal(days, 30); return { songs: context.top.slice(0, max) }; } },
    current: 'home', detailItem: null, lastStateSeen: null, send: (...a) => sent.push(a), toast() {}, setCover() {}, bareCover() {}, svgIcon: element, rowAction: element,
    REMOVE_ICON: '', MORE_ICON: '', emptyState: (t) => element('empty', '', t), attachEntries: (el, entries) => menus.push(entries), entriesButton: () => element('button'), songEntry: (x) => ({ item: { id: x.id, title: x.title } }),
    PlaySort: { order: () => null }, Playlists: { says: (x) => said.push(x), markPage() {}, drawBar() {}, render() {}, forget() {} }, Downloads: { showList() {} }, MotionCovers: { show() {} }, Vis: { markRow() {} }, SongMenu: { open() {} }, askConfirm() {}, fmt: String,
    switchView: (n) => { context.current = n; }, openDetail: (i) => context.Mixes_.fill(i), youTubeTwin: async () => null, lengthIn: () => 0,
  });
  context.top = top;
  vm.runInContext(read('ui/onrepeat.js') + read('ui/mixes.js') + ';globalThis.Mixes_ = Mixes; globalThis.OnRepeat_ = OnRepeat;', context);
  return { said, M: context.Mixes_, O: context.OnRepeat_, context, sent, rows, menus, el: (id) => context.$(id), saved: () => JSON.parse(saved.get('mixes')) };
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
