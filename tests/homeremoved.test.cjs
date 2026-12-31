// "Remove from Home" (ui/homeremoved.js, and what Home does with it in app.js). Run: node --test tests/homeremoved.test.cjs
// (the page, YouTube Music and Spotify are stand-ins; nothing is reached)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const UI = path.join(__dirname, '../src/YTMusicDesktop/ui');
const read = (f) => fs.readFileSync(path.join(UI, f), 'utf8').replace(/\r\n/g, '\n');
const APP = read('app.js'), STATS = read('stats.js');
const cut = (s, from, to) => { const a = s.indexOf(from), b = s.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return s.slice(a, b); };
const line = (name) => APP.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const M = require(path.join(UI, 'homeremoved.js'));
const plain = (x) => JSON.parse(JSON.stringify(x));
const ALBUM = 'A'.repeat(22), sp = (title) => `sp:${ALBUM}:${title}`;
const COMPARE = [line('foldName'), line('artistsOf'), line('isSpotifyId'), cut(STATS, '  const SAME_RECORDING', "  // Spotify's entries are added")].join('\n');
const names = vm.runInNewContext(`${COMPARE}; ({ nameOf, sameAtHome })`);
const song = (id, title, artist, art = '') => ({ id, title, artist, art });

// ---------- which songs are meant ----------
test('a removed song is known by its id, and as the same song on the other service', () => {
  const gone = M.matcher([song('yt1', 'Titanium (feat. Sia)', 'David Guetta')], names);
  assert.equal(gone(song('yt1', 'Another name', '')), true);
  assert.equal(gone(song(sp('Titanium (feat. Sia)'), 'Titanium (feat. Sia)', 'David Guetta, Sia')), true);
  assert.equal(gone(song(sp('Titanium'), 'Titanium', 'David Guetta')), true);
  assert.equal(M.matcher([song(sp('Blinding Lights'), 'Blinding Lights', 'The Weeknd')], names)(song('yt2', 'Blinding Lights', 'The Weeknd')), true);
});
test('another recording, another artist\'s song and an empty list are left alone', () => {
  const gone = M.matcher([song('yt1', 'Hello', 'Adele')], names);
  for (const x of [song('yt2', 'Hello (Live)', 'Adele'), song('yt3', 'Hello (Remix)', 'Adele'), song('yt4', 'Hello', 'Lionel Richie'), song('yt5', 'Skyfall', 'Adele')]) assert.equal(gone(x), false, x.title);
  assert.equal(M.matcher([], names)(song('yt1', 'Hello', 'Adele')), false);
});
test('a saved list is read with care: each song once, and nothing that isn\'t one', () => {
  const a = song('a', 'Numb', 'Linkin Park');
  assert.deepEqual(M.clean([a, { ...a, art: 'other' }, null, 'x', { id: 5, title: 'n' }, { id: 'b' }, { id: 'c', title: 'Faint', more: 1 }]), [a, song('c', 'Faint', '')]);
  assert.deepEqual([M.clean(null), M.clean({})], [[], []]);
  assert.equal(M.clean(Array.from({ length: 700 }, (_, i) => song('s' + i, 'n', ''))).length, M.MOST);
});

// ---------- Home ----------
// The real pieces of app.js that decide what each row holds, with rows that are only lists of names.
function home(saved = []) {
  const said = [], kept = new Map([['homeRemoved', saved]]), drawn = [];
  const el = () => ({ hidden: false, addEventListener() {}, querySelector: () => ({ focus() {} }), contains: () => false, replaceChildren() {}, children: [] });
  const els = {}, w = {};
  const c = vm.createContext({
    window: w, document: { activeElement: null }, $: (id) => (els[id] = els[id] || el()), make: el, stored: (k, d) => (kept.has(k) ? plain(kept.get(k)) : d), store: (k, v) => kept.set(k, plain(v)),
    safeArt: (a) => a || '', toast: (text, stay, action) => said.push({ text, action }), names, KINDS: /^(song|video)$/i, songsFirst: (l) => l, listenTitle: () => 'Listen again', skeletonRow: () => ({ wait: true, replaceWith() {}, remove() {} }),
    homeRow: (title, songs, opts) => { const r = { title, songs: songs.map((x) => x.title), opts }; drawn.push(r); return songs.length ? r : null; }, entryOfItem: (i) => i, current: '', Motion: {}, setTimeout: () => 0,
    renderHomeRows() { c.rendered = (c.rendered || 0) + 1; }, homeHidden: [], homeYt: { loaded: false, here: false, listen: null, shelves: new Map() },
  });
  vm.runInContext(`const Stats = names; ${line('browseIdOf')}\n${cut(APP, 'const artistOfItem', ';\n')};\n${cut(APP, 'const hiddenFromHome', 'function hideFromHome')}
    ${cut(APP, 'function homeRemovedChanged()', '// YouTube\'s own "less of this"')}
    const HOME_ROW_ITEMS = 20;\n${cut(APP, 'const lazyRows', 'function chosenPlaylistRow')}
    let homeAll = [], homeShelves = [];\n${cut(APP, 'function sortHome()', 'function renderHome(')}
    globalThis.api = { lazyRow, lazyRows, songsForRow, hiddenFromHome, shelves: () => homeShelves, come(s) { homeAll = s; homeYt.loaded = homeYt.here = true; sortHome(); } };`, c);
  vm.runInContext(read('homeremoved.js').replace(/typeof module !== 'undefined'/, 'false'), c);
  c.HomeRemoved = w.HomeRemoved;
  return { ...c.api, R: w.HomeRemoved, said, kept, drawn, els, c };
}
const item = (id, title, artist) => ({ id, title, subtitle: `${artist} • 3 plays`, artists: [{ name: artist }], art: '' });

test('taken off, a song leaves YouTube Music\'s rows at once, and "Undo" brings it back to its place', () => {
  const h = home();
  h.come([{ title: '', items: [item('a', 'Hello', 'Adele'), item('b', 'Numb', 'Linkin Park'), item('c', 'Halo', 'Beyoncé')] }, { title: 'Covers', items: [item('b', 'Numb', 'Linkin Park')] }]);
  h.R.remove(item('b', 'Numb', 'Linkin Park'));
  assert.deepEqual(plain(h.c.homeYt.listen.songs), ['Hello', 'Halo']);
  assert.equal(h.shelves().length, 1);
  assert.equal(h.said[0].text, 'Removed from Home: Numb');
  assert.deepEqual(h.kept.get('homeRemoved'), [song('b', 'Numb', 'Linkin Park')]);
  h.said[0].action.run();
  assert.deepEqual(plain(h.c.homeYt.listen.songs), ['Hello', 'Numb', 'Halo']);
  assert.equal(h.shelves().length, 2);
  assert.deepEqual(h.kept.get('homeRemoved'), []);
});
test('it stays away after a restart and when Home comes again', () => {
  const h = home([song('b', 'Numb', 'Linkin Park')]);
  for (let i = 0; i < 2; i++) { h.come([{ title: '', items: [item('a', 'Hello', 'Adele'), item('other', 'Numb', 'Linkin Park')] }]); assert.deepEqual(plain(h.c.homeYt.listen.songs), ['Hello']); }
});
test('a playlist\'s row fills the gap from its other songs, asks for nothing, and other rows aren\'t drawn again', async () => {
  const h = home(), songs = Array.from({ length: 30 }, (_, i) => item('s' + i, 'Song ' + String.fromCharCode(65 + i), 'Demo Band'));
  let asked = 0;
  const load = (list) => async () => { asked++; return { songs: list, draw: (shown) => h.c.homeRow('Mine', shown) }; };
  h.lazyRow('pl:1', 'Mine', true, load(songs));
  h.lazyRow('pl:2', 'Other', true, load(songs.slice(5, 8)));
  await new Promise((r) => setImmediate(r));
  const other = h.lazyRows.get('pl:2');
  assert.equal(h.lazyRows.get('pl:1').songs.length, 20);
  h.R.remove(songs[3]);
  const row = h.lazyRows.get('pl:1');
  assert.deepEqual([row.songs.length, row.songs.includes(songs[3].title), row.songs.at(-1)], [20, false, songs[20].title]);
  assert.equal(h.lazyRows.get('pl:2'), other);
  assert.equal(asked, 2);
});
test('a song of a Spotify playlist\'s row is kept by its address there, and is gone from YouTube Music\'s row too', () => {
  const h = home();
  h.come([{ title: '', items: [item('a', 'Blinding Lights', 'The Weeknd'), item('b', 'Halo', 'Beyoncé')] }]);
  h.R.remove({ id: 'track', albumId: ALBUM, title: 'Blinding Lights', artist: 'The Weeknd', art: '' });
  assert.equal(h.kept.get('homeRemoved')[0].id, sp('Blinding Lights'));
  assert.deepEqual(plain(h.c.homeYt.listen.songs), ['Halo']);
});
test('a playlist, an album or an artist is never taken for a song', () => {
  const h = home([song('b', '25', 'Adele')]);
  const album = { id: '', title: '25', subtitle: 'Album • Adele', endpoint: { browseEndpoint: { browseId: 'MPRE1' } } };
  assert.equal(h.R.has(album), false);
  assert.equal(h.hiddenFromHome(album), false);
  h.R.remove(album);
  assert.deepEqual([h.said.length, h.R.list.length], [0, 1]);
});
test('"Not interested" keeps the song in the same list, without an "Undo" YouTube wouldn\'t follow', () => {
  const h = home();
  h.R.remove(item('a', 'Hello', 'Adele'), true);
  assert.deepEqual([h.said[0].action, h.R.list.length], [null, 1]);
  assert.match(APP, /if \(r\.ok\) \{ if \(item\.id && !browseIdOf\(item\)\) HomeRemoved\.remove\(item, true\);/);
});
test('Settings says how many there are', () => {
  const h = home();
  h.R.showStatus();
  assert.deepEqual([h.els.goneOpen.hidden, /^Right-click/.test(h.els.goneStatus.textContent)], [true, true]);
  h.R.remove(item('a', 'Hello', 'Adele'));
  assert.deepEqual([h.els.goneOpen.hidden, /^1 song /.test(h.els.goneStatus.textContent)], [false, true]);
  h.R.remove(item('b', 'Halo', 'Beyoncé'));
  assert.match(h.els.goneStatus.textContent, /^2 songs /);
});

test('without YouTube Music\'s Home the covers it would fill are worked out anew too', () => {
  const h = home(), before = h.shelves(); // (crate.js, recommended: kept for as long as this is the same list)
  h.R.remove(item('a', 'Hello', 'Adele'));
  assert.notEqual(h.shelves(), before);
  assert.equal(h.c.homeYt.listen, null);
});
test('a song of the stats keeps its artist, also one with a number in the name and no links', () => {
  const entryOf = vm.runInNewContext(`${line('isSpotifyId')}\n${cut(APP, 'function songEntry(x)', '// Whatever YouTube put on Home')}; songEntry`, { ArtistNames: { once: (s) => s } });
  const x = { ...song('yt9', 'All the Small Things', 'blink-182'), artists: [] }, h = home();
  let given;
  const sqCard = vm.runInNewContext(`${line('browseIdOf')}\n${cut(APP, 'function sqCard(', '// The arrows show only')}; sqCard`, { make: () => ({ append() {}, setAttribute() {}, addEventListener() {} }), svgIcon() {}, card: (i, o) => { given = o.end[0]; }, HomeRemoved: { entry: (y) => y } });
  sqCard(entryOf(x), true);
  h.R.remove(given);
  assert.equal(h.R.list[0].artist, 'blink-182');
  assert.equal(h.R.has(song(sp('All the Small Things'), 'All the Small Things', 'blink-182')), true);
});

// ---------- where it's offered ----------
test('every row of songs on Home offers it, and Search, which shows the same cards, doesn\'t', () => {
  const rows = APP.split('\n').filter((l) => /\bhomeRow\(/.test(l) && !/^function /.test(l));
  assert.ok(rows.length >= 7, String(rows.length));
  for (const l of rows) assert.equal(/home: true/.test(l), !/artistEntry/.test(l), l);
  assert.doesNotMatch(read('search.js'), /home: true|HomeRemoved/);
});
test('Home\'s rows and covers leave removed songs out before they\'re cut to length; "On repeat" and the Playlists page don\'t', () => {
  const crate = read('crate.js');
  for (const re of [/Stats\.recent\(HOME_ROW_ITEMS, 90, removedFromHome\)/, /Stats\.top\(all \? 0 : 30, HOME_ROW_ITEMS, removedFromHome\)/, /Stats\.forgotten\(HOME_ROW_ITEMS, removedFromHome\)/]) assert.match(APP, re);
  for (const re of [/Stats\.forgotten\([^)]*, removedFromHome\)/, /Stats\.recent\(CrateModel\.STORE, 30, removedFromHome\)/, /ownRemoved === HomeRemoved\.list/]) assert.match(crate, re);
  assert.match(read('newsongs.js'), /return kept\.songs\.filter\(\(x\) => !hiddenFromHome\(x\)\);/);
  for (const f of ['onrepeat.js', 'playlists.js', 'mixes.js']) assert.doesNotMatch(read(f), /removedFromHome|HomeRemoved/);
});
test('a cover has it when Home put the song there, not when it\'s what plays next', () => {
  const code = cut(read('crate.js'), "  const SUGGESTED = ", '  function forget(b)');
  const c = { HomeRemoved: { entry: (x) => ({ label: 'Remove from Home', x }) }, browseIdOf: (i) => i.list || '', isSpotifyId: (id) => /^sp:/.test(id), spotifySongEntries: (x, end) => ['sp', ...end], entriesFor: (i, o) => ['yt', ...o.end], songEntry: (x) => ({ item: { id: x.id } }) };
  const menuOf = vm.runInNewContext(`${code}; menuOf`, c), at = (from, more) => menuOf({ ...song('a', 'Hello', 'Adele'), from, ...more });
  for (const from of ['picks', 'recent', 'listen']) assert.deepEqual([at(from).length, at(from)[1].label], [2, 'Remove from Home'], from);
  for (const from of ['queue', 'auto', 'mix', 'kept', 'last']) assert.equal(at(from).length, 0, from);
  assert.equal(at('recent', { id: sp('Hello') })[0], 'sp');
  assert.equal(at('lists', { entry: {} }).length, 0);
  assert.equal(at('listen', { item: { id: 'x', list: 'VL1' } }).length, 0);
  const i = item('a', 'Hello', 'Adele');
  assert.equal(at('listen', { item: i })[1].x, i); // (it says who sings it)
});

// ---------- the message ----------
test('a message with a button stays longer, waits while it\'s pointed at, and a plain one is as before', () => {
  const timers = [], t = { classes: new Set(), kids: [], textContent: '', matches: () => t.over, classList: { contains: (c) => t.classes.has(c), add: (c) => t.classes.add(c), remove: (c) => t.classes.delete(c), toggle: (c, on) => t.classes[on ? 'add' : 'delete'](c) }, replaceChildren: (...k) => { t.kids = k; } };
  const code = cut(read('songmenu.js'), 'const TOAST_MS', '// YouTube has to answer first');
  const toast = vm.runInNewContext(`${code}; toast`, { $: () => t, Motion: { fade() {} }, clearTimeout() {}, setTimeout: (fn, ms) => timers.push([fn, ms]), make: (tag, cls, text) => ({ tag, text, addEventListener(k, fn) { this.press = fn; } }) });
  let undone = 0;
  toast('Removed from Home: Hello', false, { label: 'Undo', run: () => undone++ });
  assert.deepEqual([t.kids.map((k) => k.text), timers[0][1], t.classes.has('acts')], [['Removed from Home: Hello', 'Undo'], 8000, true]);
  t.over = true; timers[0][0]();
  assert.equal(t.classes.has('on'), true);
  t.over = false; timers[1][0]();
  assert.equal(t.classes.has('on'), false);
  toast('x', false, { label: 'Undo', run: () => undone++ });
  t.kids[1].press();
  assert.deepEqual([undone, t.classes.has('on')], [1, false]);
  toast('Playing next: Hello');
  assert.deepEqual([t.textContent, t.classes.has('acts'), timers.at(-1)[1]], ['Playing next: Hello', false, 2400]);
});

test('everything it says has its Croatian', () => {
  const w = {}; w.window = w;
  const c = vm.createContext({ window: w, document: { documentElement: {}, addEventListener() {} }, MutationObserver: class { observe() {} takeRecords() { return []; } } });
  fs.readdirSync(UI).filter((f) => /^lang-hr.*\.js$/.test(f)).forEach((f) => vm.runInContext(read(f), c));
  vm.runInContext(read('i18n.js'), c);
  const I18N = w.I18N || vm.runInContext('I18N', c);
  I18N.setLang('hr');
  const said = [...read('homeremoved.js').matchAll(/(?:label: |'note', |'btn small', |\? |: )'([A-Z1][^']+)'/g)].map((m) => m[1]).filter((s) => !/: $/.test(s));
  assert.ok(said.length >= 5, said.join('|'));
  const page = read('index.html');
  for (const s of ['Songs removed from Home', 'See songs', 'Bring one back and Home can show it again.', 'Done']) { assert.ok(page.includes(s), s); said.push(s); }
  for (const s of [...said, 'Remove from Recently played', 'Undo']) assert.notEqual(I18N.tr(s), s, s);
  assert.equal(I18N.tr('Removed from Home: Hello'), 'Uklonjeno s početne: Hello');
  assert.equal(I18N.tr('Bring back: Hello'), 'Vrati: Hello');
  assert.equal(I18N.tr('Removed from Recently played and your stats: Hello'), 'Uklonjeno iz nedavno slušanog i iz statistike: Hello');
  const n = (k) => I18N.tr(`${k} songs stay off Home. They still play and stay in your playlists.`);
  assert.match(n(3), /^3 pjesme ne pojavljuju se/);
  assert.match(n(12), /^12 pjesama ne pojavljuje se/);
  assert.match(n(21), /^21 pjesma ne pojavljuje se/);
});
