// Songs found in Search: their right-click menu, and dragging them into Up next (ui/search.js, songmenu.js,
// songdrag.js, and where the player puts them: bridge/player-bridge.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop', f), 'utf8').replace(/\r\n/g, '\n');
const cut = (code, start, end) => { const a = code.indexOf(start); assert.ok(a >= 0, start); return code.slice(a, code.indexOf(end, a) + end.length); };

test('a dragged song goes before the song it was let go above, wherever that is by now', () => {
  const bridge = read('bridge/player-bridge.js');
  const place = vm.runInNewContext(`${cut(bridge, '  function addPlace(', '\n  }\n')}; addPlace`);
  const ids = ['a', 'b', 'c', 'd', 'b'];
  assert.equal(place({ before: { index: 2, id: 'c' } }, ids, 0), 2);
  assert.equal(place({ before: { index: 4, id: 'b' } }, ids, 0), 4, 'the same song twice: the nearest one');
  assert.equal(place({ before: { index: 1, id: 'b' } }, ids, 0), 1);
  assert.equal(place({ before: { index: 3, id: 'c' } }, ids, 1), 2, 'the queue moved on meanwhile');
  assert.equal(place({ before: { index: 1, id: 'b' } }, ids, 1), 4, 'never before the song playing');
  assert.equal(place({ before: { index: 2, id: 'gone' } }, ids, 0), 5);
  assert.equal(place({ before: { index: -1, id: '' } }, ids, 0), 5, 'let go at the end');
  assert.equal(place({ next: true }, ids, 1), 2, 'Play next as before');
  assert.equal(place({ next: false }, ids, 1), 5, 'Add to queue as before');
});

function menuPage({ source, twin = null, failed = false, holds = false, elsewhere = false }) {
  const p = { said: [], acts: [], spotify: [], state: { source }, spotifyHolds: () => holds, twinSearchFailed: failed, fmt: String, QUEUE_ANSWER_LIMIT_MS: 1000,
    setTimeout: () => 0, youTubeTwin: async (s) => { p.asked = s; return twin; }, act: async (q) => { p.acts.push(q); return { ok: true }; },
    toast: (t) => p.said.push(t), addToSpotifyQueue: async (item, next, before) => { p.spotify.push([item, next, before]); return !elsewhere; } };
  vm.createContext(p);
  vm.runInContext(cut(read('ui/songmenu.js'), 'const queueOnSpotify', 'const spotifySongEntries') .replace(/const spotifySongEntries$/, ''), p);
  return p;
}
const SONG = { id: 'sp:0123456789012345678901:Dark Horse', title: 'Dark Horse', artist: 'Katy Perry, Juicy J', dur: 215 };

test('a Spotify song goes in Spotify\'s queue while Spotify plays', async () => {
  const p = menuPage({ source: 'spotify' });
  assert.equal(await p.addSpotifySong(SONG, true), true);
  await p.addSpotifySong(SONG, false, { index: 3, id: 'x' });
  await p.addToQueue({ videoId: 'abcdefghijk', before: { index: 4, id: 'y' } }, false, 'Dark Horse', { title: 'Dark Horse' });
  assert.deepEqual(p.spotify.slice(1).map((x) => x[2].index), [3, 4], 'with the place it was let go at');
  assert.equal(await menuPage({ source: 'spotify', elsewhere: true }).addSpotifySong(SONG, true), false, 'its place in Up next closes again');
  assert.equal(p.acts.length, 0);
  assert.equal(p.spotify[0][0].title, 'Dark Horse');
  assert.equal(p.spotify[0][0].artists[0].name, 'Katy Perry, Juicy J');
  assert.equal(p.spotify[0][1], true);
});
test('after a restart, a Spotify song waiting there means Up next is Spotify\'s: nothing goes to YouTube Music', async () => {
  const p = menuPage({ source: 'youtube', holds: true, twin: { id: 'abcdefghijk' } });
  await p.addSpotifySong(SONG, false);
  assert.equal(await p.addToQueue({ videoId: 'abcdefghijk' }, false, 'Dark Horse', { id: 'abcdefghijk', title: 'Dark Horse' }), true);
  assert.equal(p.acts.length, 0);
  assert.equal(p.spotify.length, 2);
});
test('otherwise its twin goes in YouTube Music\'s, in its place', async () => {
  const p = menuPage({ source: 'youtube', twin: { id: 'abcdefghijk', title: 'Dark Horse' } });
  assert.equal(await p.addSpotifySong(SONG, false, { index: 3, id: 'x' }), true);
  assert.deepEqual(JSON.parse(JSON.stringify(p.acts)), [{ kind: 'queueAdd', next: false, videoId: 'abcdefghijk', before: { index: 3, id: 'x' } }]);
  assert.equal(p.asked.source, 'spotify');
});
test('while a playlist telnes plays itself is on, songs go in that one, in their place', async () => {
  const p = menuPage({ source: 'spotify' }), put = [];
  Object.assign(p, { safeArt: (u) => u || '', artistOfItem: () => 'Katy Perry', Mixes: { playing: true, entryOfVideo: (id, title, artist) => ({ src: 'yt', id, title, artist }), insert: (...a) => put.push(a) } });
  assert.equal(await p.addSpotifySong(SONG, true), true);
  assert.equal(await p.addToQueue({ videoId: 'abcdefghijk', before: { index: 4, id: '' } }, false, 'Numb', { title: 'Numb' }), true);
  assert.equal(await p.addToQueue({ playlistId: 'PL1' }, false, 'A list'), false);
  assert.deepEqual(put.map(([e, next, before]) => [e.src, e.title, next, before && before.index]), [['sp', 'Dark Horse', true, undefined], ['yt', 'Numb', false, 4]]);
  assert.deepEqual([p.spotify.length, p.acts.length], [0, 0]);
  assert.match(p.said.at(-1), /^Only single songs/);
});
test('no twin, and no answer, are said apart', async () => {
  const none = menuPage({ source: 'youtube' }), silent = menuPage({ source: 'youtube', failed: true });
  assert.equal(await none.addSpotifySong(SONG, false), false);
  assert.equal(await silent.addSpotifySong(SONG, false), false);
  assert.match(none.said.at(-1), /isn't on YouTube Music/);
  assert.match(silent.said.at(-1), /YouTube didn't answer/);
});

// Up next's own part: taking songs out of Spotify's queue, and moving them (ui/app.js).
function changing(rows = []) {
  const p = { sent: [], said: [], drawn: 0, queueNow: [], $: () => ({ children: rows }), queueDragging: null, queueWaiting: null, autoNow: {}, takeRowOut() {}, setTimeout: () => 1, clearTimeout() {},
    send: (cmd, v, id) => p.sent.push([cmd, JSON.parse(id)]), toast: (t) => p.said.push(t), applyQueue: () => p.drawn++ };
  vm.createContext(p);
  const code = read('ui/app.js'), a = code.indexOf('const SPOTIFY_CHANGE_LIMIT_MS'), b = code.indexOf('// Position reports can arrive slowly', a);
  assert.ok(a > 0 && b > a);
  vm.runInContext(code.slice(a, b), p);
  return p;
}
const row = (index, title) => ({ index, id: `spq:${index}:${title}` });
test('several songs taken out of Spotify\'s queue quickly go one at a time, each from where it is by then', () => {
  const p = changing();
  p.changeSpotifyQueue(row(2, 'B'));
  p.changeSpotifyQueue(row(2, 'B')); // (pressed twice)
  p.changeSpotifyQueue(row(4, 'D: live'));
  p.changeSpotifyQueue(row(1, 'A'));
  assert.deepEqual(p.sent, [['spotifyUnqueue', row(2, 'B')]]);
  p.spotifyQueueChanged(true, '');
  assert.deepEqual(p.sent[1][1], row(3, 'D: live'));
  p.spotifyQueueChanged(true, '');
  assert.deepEqual(p.sent[2][1], row(1, 'A'));
  p.spotifyQueueChanged(true, '');
  assert.equal(p.sent.length, 3);
  assert.equal(p.said.length, 0);
});
test('one that Spotify doesn\'t take out comes back, and says so', () => {
  const p = changing();
  p.changeSpotifyQueue(row(1, 'A'));
  p.changeSpotifyQueue(row(2, 'B'));
  p.spotifyQueueChanged(false, 'notFound');
  assert.equal(p.drawn, 1);
  assert.deepEqual(p.said, ['Could not remove this song.']);
  assert.equal(p.sent.length, 1);
  p.spotifyQueueChanged(true, ''); // (a late answer)
  assert.equal(p.sent.length, 1);
});
// Spotify's side of it: what it does with a list of titles.
function carryOut(list, [cmd, c]) {
  const title = (id) => id.replace(/^spq:\d+:/, '');
  assert.equal(list[c.index], title(c.id), 'the song is where it was said to be');
  if (cmd === 'spotifyUnqueue') { list.splice(c.index, 1); return; }
  assert.equal(list[c.at], title(c.atId), 'and so is the one it goes beside');
  const song = list.splice(c.index, 1)[0];
  list.splice(list.indexOf(title(c.atId)) + (c.below ? 1 : 0), 0, song);
}
test('songs moved and taken out quickly, one after the other, end up where they were put', () => {
  const list = ['now', 'A', 'B', 'C', 'D', 'E', 'F'], rows = list.map((title, i) => ({ title, place: i, was: i })), p = changing(rows);
  const q = (r) => [r.place, `spq:${r.place}:${r.title}`];
  const put = (title, by, below) => { const [index, id] = q(rows.find((r) => r.title === title)), [at, atId] = q(rows.find((r) => r.title === by)); p.changeSpotifyQueue({ index, id, at, atId, below }); };
  put('A', 'D', false); // now B C A D E F
  put('F', 'B', false); // now F B C A D E
  { const [index, id] = q(rows.find((r) => r.title === 'C')); p.changeSpotifyQueue({ index, id }); } // now F B A D E
  put('B', 'E', true); // now F A D E B
  for (let i = 0; i < p.sent.length; i++) { carryOut(list, p.sent[i]); p.spotifyQueueChanged(true, ''); }
  assert.deepEqual(p.sent.map((s) => s[0]), ['spotifyMoveQueued', 'spotifyMoveQueued', 'spotifyUnqueue', 'spotifyMoveQueued']);
  assert.deepEqual(list, ['now', 'F', 'A', 'D', 'E', 'B']);
  for (const r of rows) if (r.title !== 'C') assert.equal(r.place, list.indexOf(r.title), r.title);
});
test('a song from Search goes from where Spotify adds it to where it was let go', async () => {
  const at = (list, added) => list.map((title, index) => ({ index, title, id: `spq:${index}:${title}`, queued: added.includes(title) }));
  const run = async (before, list = ['now', 'X', 'NEW', 'A', 'B', 'C'], added = ['X', 'NEW'], had = 1) => {
    const p = changing(); p.queueNow = at(list, added);
    const done = p.placeInSpotifyQueue(before, had);
    await new Promise((r) => setImmediate(r));
    if (p.sent.length) { carryOut(list, p.sent[0]); p.spotifyQueueChanged(true, ''); }
    return [await done, list.join(' '), p.sent.length];
  };
  assert.deepEqual(await run({ index: 3, id: 'spq:3:B' }), [true, 'now X A NEW B C', 1]);
  assert.deepEqual(await run({ index: 1, id: 'spq:1:X' }), [true, 'now NEW X A B C', 1]);
  assert.deepEqual(await run({ index: 2, id: 'spq:2:A' }), [true, 'now X NEW A B C', 0], 'there already');
  assert.deepEqual(await run({ index: -1, id: '' }), [true, 'now X A B C NEW', 1]);
  assert.deepEqual(await run({ index: 4, id: 'spq:4:B' }), [true, 'now X A NEW B C', 1], 'the queue moved on meanwhile');
  assert.deepEqual(await run({ index: 4, id: 'spq:4:gone' }), [false, 'now X NEW A B C', 0], 'that song is gone: it stays');
});

test('its new words have their Croatian', () => {
  const w = {}; w.window = w;
  const c = vm.createContext({ window: w, document: { documentElement: {}, addEventListener() {} }, MutationObserver: class { observe() {} takeRecords() { return []; } } });
  fs.readdirSync(path.join(__dirname, '../src/YTMusicDesktop/ui')).filter((f) => /^lang-hr.*\.js$/.test(f)).forEach((f) => vm.runInContext(read('ui/' + f), c));
  vm.runInContext(read('ui/i18n.js'), c);
  const I18N = w.I18N || vm.runInContext('I18N', c);
  I18N.setLang('hr');
  for (const s of ['Could not move this song.', 'Remove from queue', 'Could not remove this song.', 'Spotify is playing on another device, so its queue can\'t be changed here.', 'Hold it over Playing to open Up next', 'Dark Horse isn\'t on YouTube Music, so it can\'t go in this queue.']) assert.notEqual(I18N.tr(s), s, s);
});

// The menu of a Spotify song, the same wherever it's shown: Search, a Spotify playlist, a mixed one (ui/songmenu.js).
function spotifyMenu({ twin = null, failed = false } = {}) {
  const p = { said: [], opened: [], sent: [], looked: 0, twinSearchFailed: failed, state: { source: 'spotify' }, spotifyHolds: () => false, setTimeout: () => 0, clearTimeout() {}, fmt: String,
    $: () => ({ classList: { remove() {} } }), youTubeTwin: async () => { p.looked++; return twin; }, toast: (t) => p.said.push(t), safeArt: (u) => u, linkItem: (l) => l,
    openAddDialog: (...a) => p.opened.push(['add', ...a]), openArtist: (a) => p.opened.push(['artist', a.name]), openDetail: (a) => p.opened.push(['album', a.name]),
    Search: { run: (q) => p.opened.push(['search', q]) }, playSpotifyRadio: (x) => p.opened.push(['radio', x.title]), addToSpotifyQueue: async (item) => { p.sent.push(item.onSpotify); return true; } };
  vm.createContext(p);
  vm.runInContext(cut(read('ui/songmenu.js'), 'const queueOnSpotify', 'const goToEntries').replace(/const goToEntries$/, '') + '; this.entries = spotifySongEntries;', p);
  p.pick = async (x, label) => { p.entries(x).find((e) => e.label === label).run(); await new Promise((r) => setImmediate(r)); };
  return p;
}
const ALBUM = '0123456789012345678901', TRACK = 'T'.repeat(22);
const same = (a, b) => assert.deepEqual(JSON.parse(JSON.stringify(a)), b);

test('a Spotify song\'s menu has what a YouTube Music song\'s has, and opening it searches for nothing', () => {
  const p = spotifyMenu();
  same(p.entries(SONG).map((e) => e.label || e), ['Play next', 'Add to queue', 'Start radio', 'Add to playlist', '-', 'Go to artist', 'Go to album']);
  same(p.entries({ ...SONG, id: TRACK }, [{ label: 'Remove' }]).map((e) => e.label || e), ['Play next', 'Add to queue', 'Add to playlist', '-', 'Go to artist', 'Go to album', '-', 'Remove']);
  assert.equal(p.looked, 0);
});
test('a song\'s menu starts with Play, which does what a click on it does; the song playing and albums are left as they are', () => {
  const opened = [], played = [], p = { SongMenu: { open: (x, y, list) => opened.push(list) }, rowAction: (a, b, run) => ({ run, getBoundingClientRect: () => ({}) }), MORE_ICON: '',
    browseIdOf: (i) => i.album || '', playItem: (i) => played.push('alone ' + i.id), openItem: (i) => played.push('opened ' + i.id),
    entriesFor: (i, o) => (o && o.current ? [{ label: 'Start radio' }] : i.id ? [{ label: 'Play next' }, '-'] : [{ label: 'Open' }, { label: 'Play' }, { label: 'Play next' }]) };
  vm.createContext(p);
  vm.runInContext(cut(read('ui/songmenu.js'), '// A song\'s menu starts with Play', '// The song on screen, wherever') + '\n; this.attach = attachMenu; this.more = menuButton; this.withPlay = withPlay;', p);
  const menu = (item, options) => { const el = { addEventListener: (_, f) => { el.f = f; }, click: () => played.push('clicked ' + item.id) }; p.attach(el, item, options); el.f({ preventDefault() {}, stopPropagation() {} }); return opened.pop(); };
  const labels = (list) => list.map((e) => e.label || e);
  same(labels(menu({ id: 'a' })), ['Play', 'Play next', '-']);
  same(labels(menu({ id: 'a' }, { current: true })), ['Start radio']);
  same(labels(menu({})), ['Open', 'Play', 'Play next']);
  same(labels(p.withPlay([{ label: 'Play from here' }, { label: 'Play next' }], null)), ['Play from here', 'Play next']);
  menu({ id: 'a' })[0].run();
  menu({ id: 'b', album: 'MPRE1' })[0].run(); // (a click opens its album)
  menu({ id: 'c' }, () => ({ play: () => played.push('own') }))[0].run();
  p.more({ id: 'd' }, {}, () => played.push('row')).run();
  opened.pop()[0].run();
  same(played, ['clicked a', 'alone b', 'own', 'row']);
});
test('it goes in Spotify\'s queue by its own place there', async () => {
  const p = spotifyMenu();
  await p.pick({ ...SONG, track: TRACK }, 'Play next');
  same(p.sent, [{ album: ALBUM, track: TRACK, title: 'Dark Horse' }]);
});
test('its artist, album and Add to playlist open through its twin; without one it can still go in a mixed playlist', async () => {
  const p = spotifyMenu({ twin: { id: 'abcdefghijk', artists: [{ name: 'Katy Perry', browseId: 'UC1' }], album: { name: 'PRISM', browseId: 'MPRE1' } } });
  await p.pick(SONG, 'Go to artist'); await p.pick(SONG, 'Go to album'); await p.pick({ ...SONG, track: TRACK, art: 'c' }, 'Add to playlist');
  same(p.opened, [['artist', 'Katy Perry'], ['album', 'PRISM'], ['add', 'abcdefghijk', 'Dark Horse', 'Katy Perry, Juicy J',
    { src: 'sp', album: ALBUM, track: TRACK, title: 'Dark Horse', artist: 'Katy Perry, Juicy J', dur: 215, art: 'c', yt: 'abcdefghijk' }]]);
  const none = spotifyMenu();
  await none.pick(SONG, 'Go to artist'); await none.pick(SONG, 'Go to album'); await none.pick(SONG, 'Add to playlist');
  assert.deepEqual([none.opened[0][0], none.opened[1][1], none.opened[1][4].yt], ['search', '', '']);
  assert.match(none.said[0], /album of Dark Horse wasn't found/);
  const silent = spotifyMenu({ failed: true });
  await silent.pick(SONG, 'Add to playlist');
  assert.equal(silent.opened.length, 0);
  assert.match(silent.said[0], /didn't answer/);
});
test('Spotify\'s queue: by its place first, then by a search when it isn\'t there, once', async () => {
  const app = read('ui/app.js'), p = { sent: [], said: [], spotifyQueueTurn: 0, spotifyQueueAsks: new Map(), setTimeout: () => 0, clearTimeout() {}, artistOfItem: () => 'Katy Perry', lengthIn: () => 0,
    spotifyWords: () => ['words'], toast: (t) => p.said.push(t), send: (cmd, v, id) => p.sent.push([cmd, JSON.parse(id)]) };
  vm.createContext(p);
  vm.runInContext(cut(app, 'function addToSpotifyQueue', '\n}\n') + cut(app, 'function spotifyQueueDone', '\n}\n'), p);
  const done = p.addToSpotifyQueue({ title: 'Dark Horse', onSpotify: { album: ALBUM, track: TRACK, title: 'Dark Horse' } }, true);
  same(p.sent, [['spotifyQueue', { album: ALBUM, track: TRACK, title: 'Dark Horse', id: 'sq1' }]]);
  p.spotifyQueueDone('sq1', false, 'notFound');
  assert.deepEqual([p.sent[1][0], p.sent[1][1].q], ['spotifyFind', 'words']);
  p.spotifyQueueDone('sq1', false, 'notFound');
  assert.equal(await done, false);
  assert.equal(p.sent.length, 2);
  p.addToSpotifyQueue({ title: 'Numb' }, true);
  assert.equal(p.sent[2][0], 'spotifyFind', 'a YouTube Music song is searched for as before');
});
