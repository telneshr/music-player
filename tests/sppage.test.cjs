// Tests for a Spotify playlist's page in telnes (ui/sppage.js) and for playing a song from its playlist
// (bridge/spotify-bridge.js: playList). A made-up page stands in; nothing reaches Spotify.   Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '../src/YTMusicDesktop');
const Model = require(path.join(root, 'ui/sppage.js'));
const bridge = fs.readFileSync(path.join(root, 'bridge/spotify-bridge.js'), 'utf8').replace(/\r\n/g, '\n');
const cut = (from, to) => { const a = bridge.indexOf(from), b = bridge.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return bridge.slice(a, b); };

const source = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const LIST = 'A'.repeat(22), DJ = '37i9dQZF1EYkqdzj' + 'x'.repeat(6);
const idOf = (i) => String(i).padStart(22, 'T');
const plain = (x) => JSON.parse(JSON.stringify(x));

test('what the page shows', () => {
  const v = (o) => Model.view({ on: true, offline: false, kept: null, reading: false, why: '', ...o });
  assert.equal(v({ reading: true }), 'loading');
  assert.equal(v({ kept: { songs: [1], whole: false }, reading: true }), 'songs');
  assert.equal(v({ kept: { songs: [1], whole: true }, offline: true }), 'songs');
  assert.equal(v({ kept: { songs: [], whole: true } }), 'empty');
  assert.equal(v({ on: false }), 'off');
  assert.equal(v({ offline: true }), 'offline');
  assert.equal(v({ why: 'signedOut' }), 'signedOut');
  assert.equal(v({ why: 'notFound' }), 'failed');
});

test('what is said after playing', () => {
  assert.equal(Model.says({ ok: true, why: '' }, 'Numb'), '');
  assert.match(Model.says({ ok: true, why: 'otherList' }, 'Numb'), /didn't start it from this playlist/);
  assert.match(Model.says({ ok: false, why: 'elsewhere' }, 'Numb'), /another device/);
  assert.match(Model.says({ ok: false, why: 'notStarted' }, 'Numb'), /didn't start Numb/);
});

// Spotify's page as it behaves: only the rows in view are drawn; a row's Play starts the song from this list.
function spotify({ count = 300, name = 'Road trip', shuffle = false, context = null, dead = [], phone = false, tracks = null, halfDrawn = false, bareRow = () => false, rowCount = true, here = () => Infinity } = {}) {
  const ids = tracks || Array.from({ length: count }, (_, i) => idOf(i));
  let clock = 1;
  const presses = [], posts = [], went = [];
  const page = { list: '', playing: -1, from: 'Some album', shuffle, title: '' };
  const HIGH = 56, VIEW = 800;
  const box = { scrollHeight: ids.length * HIGH + 300, clientHeight: VIEW, parentElement: null, at: 0, getBoundingClientRect: () => ({ top: 0 }) };
  Object.defineProperty(box, 'scrollTop', { get: () => box.at, set: (v) => { box.at = Math.max(0, Math.min(v, box.scrollHeight - VIEW)); } });
  const row = (i) => ({
    isConnected: true, parentElement: box, textContent: (i + 1) + (bareRow(i, clock) === 'file' ? 'My own recording' : ''), closest: () => ({ getAttribute: () => String(i + 2) }),
    getAttribute: (n) => (n === 'aria-disabled' && dead.includes(i) ? 'true' : null),
    getBoundingClientRect: () => ({ height: HIGH, top: 300 + i * HIGH - box.at }),
    querySelector: () => bareRow(i, clock) ? null : ({ textContent: 'Song ' + i, getAttribute: () => '/track/' + ids[i] }),
    querySelectorAll: (sel) => (sel !== 'button' ? [] : [{
      getAttribute: () => (page.playing === i ? 'Pause Song ' + i : `Play Song ${i} by Someone`),
      click: () => { presses.push(i); page.playing = i; page.title = 'Song ' + i; page.from = context || name; },
    }]),
  });
  const drawn = () => { const first = Math.max(0, Math.floor((box.at - 300) / HIGH)); return ids.map((_, i) => i).slice(first, first + 16).filter((i) => i < here(clock)).map(row); };
  const shuffleButton = () => ({ getAttribute: () => `${page.shuffle ? 'Disable' : 'Enable'} Shuffle for ${page.from}`, click: () => { page.shuffle = !page.shuffle; } });
  const context_ = {
    console, post: (m) => posts.push(plain(m)), wait: (ms) => { clock += ms || 0; return new Promise((r) => setImmediate(r)); },
    $: (sel) => (sel.includes('playlist-page') ? (page.list && sel.includes(page.list) ? { querySelectorAll: drawn, querySelector: (q) => (q.includes('aria-rowcount') ? (rowCount ? { getAttribute: () => String(ids.length + 1) } : null) : q.includes('action-bar') ? { querySelector: () => (ids.length || halfDrawn ? {} : null) } : null) } : null) : { getAttribute: () => name }),
    go: async (p, ready) => { went.push(p); page.list = p.split('/').pop(); for (let i = 0; i < 48; i++) { if (ready()) return true; clock += 250; } return false; }, performance: { now: () => clock },
    getComputedStyle: (e) => ({ overflowY: e === box ? 'scroll' : 'visible' }),
    navigator: { mediaSession: { get metadata() { return page.title ? { title: page.title } : null; } } },
    playsHere: () => page.playing >= 0, playsElsewhere: () => false, claimHere: async () => false, otherDevice: () => phone,
    seekHere: (v) => presses.push('seek ' + v), shuffleButton, playTurn: 0,
    location: { get pathname() { return went[went.length - 1]; } }, document: { querySelector: () => ({ textContent: name }), body: {} }, plTurn: 0,
  };
  const code = [
    cut('  const core = (t)', '\n'), cut('  let starting = 0', '  // ---------- "Play next"').replace(/^  let listBusy/m, '  var listBusy'),
    cut('  const until = async', '\n'), cut('  const idIn = ', '\n'), cut('  const scrollerOf = ', '\n'), cut('  const timeIn = ', '\n'), cut('  const rowSong = ', '  // The cover in a row'),
    'const coverIn = () => "";', cut('  const plRead = async', '  const plChange = async'),
  ].join('\n');
  const api = vm.runInNewContext(`${code}\n({ playList, plRead })`, context_);
  return { ...api, page, presses, posts, went, box, now: () => clock };
}

test('a song far down the list is started from its own row, and the list is the one playing', async () => {
  const s = spotify();
  await s.playList({ playlist: LIST, track: idOf(222), at: 222 });
  assert.deepEqual(s.presses, [222]);
  assert.deepEqual(s.went, ['/playlist/' + LIST]);
  assert.deepEqual(s.posts, [{ type: 'played', list: LIST, ok: true, why: '', track: idOf(222) }]);
});

test('a song that moved in the list is still found; one that is gone is said to be', async () => {
  const s = spotify();
  await s.playList({ playlist: LIST, track: idOf(3), at: 280 });
  assert.deepEqual(s.presses, [3]);
  await s.playList({ playlist: LIST, track: 'Z'.repeat(22), at: 5 });
  assert.deepEqual([s.presses.length, s.posts[1].ok, s.posts[1].why], [1, false, 'notFound']);
});

test('a song clicked by itself isn\'t looked for all through a long playlist, only around its place', async () => {
  const s = spotify({ count: 2000 });
  await s.playList({ playlist: LIST, track: idOf(1030), at: 1000, quick: true });
  assert.deepEqual(s.presses, [1030]);
  const from = s.now();
  await s.playList({ playlist: LIST, track: 'Z'.repeat(22), at: 1000, quick: true });
  assert.equal(s.posts[1].why, 'notFound');
  assert.ok(s.now() - from < 7500, String(s.now() - from));
});

test('a song twice in the list plays the one clicked', async () => {
  const tracks = Array.from({ length: 20 }, (_, i) => idOf(i));
  tracks[9] = tracks[2];
  const s = spotify({ tracks });
  await s.playList({ playlist: LIST, track: idOf(2), at: 9 });
  assert.deepEqual(s.presses, [9]);
});

test('Play sets shuffle off, Shuffle on, a clicked song leaves it', async () => {
  for (const [was, ask, then] of [[true, false, false], [false, true, true], [true, true, true], [false, false, false], [true, undefined, true]]) {
    const s = spotify({ shuffle: was });
    await s.playList({ playlist: LIST, track: idOf(0), at: 0, shuffle: ask });
    assert.equal(s.page.shuffle, then, `${was} ${ask}`);
    assert.equal(s.posts[0].ok, true);
  }
});

test('what can’t play is said, and nothing else is tried', async () => {
  for (const [o, why, pressed] of [[{ phone: true }, 'elsewhere', 0], [{ dead: [4] }, 'unavailable', 0], [{ context: 'Another list' }, 'otherList', 1]]) {
    const s = spotify(o);
    await s.playList({ playlist: LIST, track: idOf(4), at: 4 });
    assert.deepEqual([s.posts[0].why, s.posts[0].ok, s.presses.length], [why, why === 'otherList', pressed]);
  }
});

test('the song playing already starts over', async () => {
  const s = spotify();
  await s.playList({ playlist: LIST, track: idOf(1), at: 1 });
  await s.playList({ playlist: LIST, track: idOf(1), at: 1 });
  assert.deepEqual(s.presses, [1, 'seek 0']);
});

test('the DJ is never opened, read or started this way', async () => {
  const s = spotify();
  await s.playList({ playlist: DJ, track: idOf(1), at: 1 });
  await s.plRead({ playlist: DJ, rid: 'r' });
  assert.deepEqual([s.went, s.presses, s.posts.map((p) => p.ok)], [[], [], [false, false]]);
});

test('reading gives the first songs ahead, then all of them in order, though a song is started meanwhile', async () => {
  const s = spotify({ count: 120 });
  const read = s.plRead({ playlist: LIST, rid: 'r' });
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
  await s.playList({ playlist: LIST, track: idOf(100), at: 100 });
  await read;
  const parts = s.posts.filter((p) => p.type === 'plRead');
  assert.equal(parts[0].part, true);
  assert.equal(parts.length, 2);
  assert.deepEqual(parts[1].songs.map((x) => x.id), Array.from({ length: 120 }, (_, i) => idOf(i)));
  assert.deepEqual(s.presses, [100]);
});

test('an empty playlist is read as empty; a page still being drawn isn’t', async () => {
  for (const [halfDrawn, ok] of [[false, true], [true, false]]) {
    const s = spotify({ count: 0, halfDrawn });
    await s.plRead({ playlist: LIST, rid: 'r' });
    assert.deepEqual([s.posts.length, s.posts[0].ok, s.posts[0].songs], [1, ok, []]);
  }
});

test('a newer reading ends the one before, which says so', async () => {
  const s = spotify({ count: 120 });
  const one = s.plRead({ playlist: LIST, rid: 'one' }), two = s.plRead({ playlist: LIST, rid: 'two' });
  await Promise.all([one, two]);
  const last = (rid) => s.posts.filter((p) => p.rid === rid).pop();
  assert.deepEqual([last('one').ok, last('one').why, last('two').ok, last('two').songs.length], [false, 'replaced', true, 120]);
});

test('a long list whose rest comes late is read to its end, or not at all: never half of it', async () => {
  // (As it happened: 75 rows at once, the next ones seconds later.)
  const late = spotify({ count: 489, here: (now) => 75 + Math.floor(now / 9000) * 100 });
  await late.plRead({ playlist: LIST, rid: 'r' });
  const all = late.posts.at(-1);
  assert.deepEqual([all.ok, all.songs.length, all.songs[0].id, all.songs[488].id], [true, 489, idOf(0), idOf(488)]);
  const stuck = spotify({ count: 489, here: () => 75 });
  await stuck.plRead({ playlist: LIST, rid: 'r' });
  assert.deepEqual([stuck.posts.at(-1).ok, stuck.posts.at(-1).why, stuck.posts.at(-1).songs.length], [false, 'slow', 0]);
  const filling = spotify({ count: 100, bareRow: (i, now) => i > 55 && now < 12000 }); // (rows that stay blank for long, then get their songs)
  await filling.plRead({ playlist: LIST, rid: 'r' });
  assert.deepEqual([filling.posts.at(-1).songs.length, filling.posts.at(-1).songs[60].id], [100, idOf(60)]);
  const blank = spotify({ count: 100, bareRow: (i) => i === 60 });
  await blank.plRead({ playlist: LIST, rid: 'r' });
  assert.deepEqual([blank.posts.at(-1).ok, blank.posts.at(-1).why], [false, 'slow']);
  const file = spotify({ count: 100, bareRow: (i) => i === 60 && 'file' }); // (one that is no song of Spotify's)
  await file.plRead({ playlist: LIST, rid: 'r' });
  assert.deepEqual([file.posts.at(-1).ok, file.posts.at(-1).songs.length], [true, 99]);
  const old = spotify({ count: 120, rowCount: false }); // (a page that doesn't say how many there are)
  await old.plRead({ playlist: LIST, rid: 'r' });
  assert.deepEqual([old.posts.at(-1).ok, old.posts.at(-1).songs.length], [true, 120]);
});

test('many files of the person’s own don’t make a list too slow to read, and no song is taken for one', async () => {
  const run = async (count, bareRow) => {
    let now = 0;
    const s = spotify({ count, bareRow: bareRow || (() => false), here: (t) => { now = t; return Infinity; } });
    await s.plRead({ playlist: LIST, rid: 'r' });
    return { ...s.posts.at(-1), took: now };
  };
  const songsOf = (count, isFile) => Array.from({ length: count }, (_, i) => i).filter((i) => !isFile(i)).map(idOf);
  // Spread through the list (one in 20), and hundreds in a row, more than are passed in 20 s.
  for (const [count, isFile, files] of [[2000, (i) => i % 20 === 0, 100], [1800, (i) => i >= 100 && i < 1600, 1500]]) {
    const r = await run(count, (i) => (isFile(i) ? 'file' : false));
    assert.deepEqual([r.ok, r.why, r.nameless], [true, undefined, files]);
    assert.deepEqual(r.songs.map((x) => x.id), songsOf(count, isFile));
    assert.ok(r.took < 150000, `${r.took} ms`);
  }
  // Rows that show their name first and get their song 2 s later: waited for.
  const first = new Map();
  const late = await run(300, (i, now) => { if (!first.has(i)) first.set(i, now); return now - first.get(i) < 2000 ? 'file' : false; });
  assert.deepEqual([late.ok, late.nameless, late.songs.map((x) => x.id)], [true, 0, songsOf(300, () => false)]);
});

test('a playlist with more rows than are read says so, though some of them are files and fewer songs come', async () => {
  const s = spotify({ count: 5200, bareRow: (i) => (i % 500 === 7 ? 'file' : false) });
  await s.plRead({ playlist: LIST, rid: 'r' });
  const last = s.posts.filter((p) => p.type === 'plRead').at(-1);
  assert.deepEqual([last.ok, last.long, last.songs.length < 5000], [true, true, true]);
  const short = spotify({ count: 120 });
  await short.plRead({ playlist: LIST, rid: 'r' });
  assert.equal(short.posts.at(-1).long, undefined);
  assert.match(source('SpotifyApi.cs'), /@long = tooLong/); // (and the app hands it on)
  assert.match(source('ui/pllink.js'), /long: m\.long === true \|\|/);
});

test('Remove is in a song’s menu only for a playlist read whole that isn’t someone else’s', () => {
  const whole = { songs: [1], whole: true };
  assert.equal(Model.removable({ mine: false }, whole), false);
  assert.equal(Model.removable({}, whole), true); // (Spotify's page doesn't say whose it is: it refuses there)
  assert.equal(Model.removable({}, { songs: [1], whole: false }), false);
  assert.equal(Model.removable(undefined, undefined), false);
  assert.match(Model.notOut('noMenu'), /may not be yours/);
  assert.match(Model.notOut('anything else'), /nothing changed/);
});
