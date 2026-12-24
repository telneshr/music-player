const test = require('node:test');
const assert = require('node:assert');
const UpNext = require('../src/YTMusicDesktop/ui/upnext.js');

const queue = (at, n = 4, spotify = false) => Array.from({ length: n }, (_, i) => ({ id: spotify ? String(i) : 'v' + i, title: 'Song ' + i, selected: i === at, spotify }));
const ctx = (extra) => ({ title: 'Song 1', id: 'v1', queue: queue(1), auto: { shown: false, on: true, items: [] }, repeat: 'NONE', ...extra });
const titles = (l) => l.map((t) => t.title);

test('queue: before and after the song playing', () => {
  const r = UpNext.around(ctx({ trail: [{ title: 'Song 0' }] }));
  assert.deepStrictEqual(titles(r.prev), ['Song 0']);
  assert.deepStrictEqual(titles(r.next), ['Song 2', 'Song 3']);
  assert.strictEqual(r.note, '');
});

test('nothing playing: nothing; a song waiting to continue: only what was heard before it', () => {
  assert.deepStrictEqual(UpNext.around(ctx({ title: '' })), { prev: [], next: [], note: '' });
  assert.deepStrictEqual(UpNext.around(ctx({ resuming: true })), { prev: [], next: [], note: '' });
  assert.deepStrictEqual(UpNext.around(ctx({ resuming: true, trail: [{ title: 'Song 0' }] })), { prev: [{ title: 'Song 0' }], next: [], note: '' });
});

test('what was heard before a restart comes back with its own song only', () => {
  const kept = { of: { id: 'v1', title: 'Song 1' }, songs: [{ id: 'v0', title: 'Song 0' }, { id: 'v1', title: 'Song 1' }, null, { id: 'x' }] };
  assert.deepStrictEqual(titles(UpNext.trailKept(kept, { id: 'v1', title: 'Song 1' })), ['Song 0']);
  assert.deepStrictEqual(UpNext.trailKept(kept, { id: 'v9', title: 'Song 9' }), []);
  assert.deepStrictEqual(UpNext.trailKept(null, { id: 'v1', title: 'Song 1' }), []);
  assert.deepStrictEqual(UpNext.trailKept({ of: { id: 'v1' } }, { id: 'v1', title: 'Song 1' }), []);
});

test("a queue that doesn't have this song says nothing", () => {
  assert.deepStrictEqual(UpNext.around(ctx({ id: 'other' })).next, []);
  assert.deepStrictEqual(UpNext.around(ctx({ spotify: true })).next, []);
});

test('mixed playlist: its own order, not the page queue', () => {
  const songs = [{ title: 'A' }, { title: 'B' }, { title: 'C' }];
  const r = UpNext.around(ctx({ mix: { at: 1, count: 3, songs }, trail: [{ title: 'A' }] }));
  assert.deepStrictEqual(titles(r.next), ['C']);
  assert.deepStrictEqual(titles(r.prev), ['A']);
  assert.strictEqual(UpNext.around(ctx({ mix: { at: 2, count: 3, songs } })).note, 'end');
});

test('Autoplay songs follow the queue; with it off they do not', () => {
  const auto = { shown: true, on: true, items: [{ title: 'Auto' }] };
  const last = { title: 'Song 3', id: 'v3', queue: queue(3), auto };
  assert.deepStrictEqual(titles(UpNext.around(ctx(last)).next), ['Auto']);
  const off = UpNext.around(ctx({ ...last, auto: { ...auto, on: false }, atEnd: true }));
  assert.deepStrictEqual([off.next, off.note], [[], 'end']);
});

test('repeat all starts the queue again', () => {
  const r = UpNext.around(ctx({ title: 'Song 3', id: 'v3', queue: queue(3), repeat: 'ALL' }));
  assert.deepStrictEqual(titles(r.next), ['Song 0', 'Song 1', 'Song 2']);
});

test('Spotify: matched by name, with what was heard before; the DJ has no list', () => {
  const r = UpNext.around(ctx({ spotify: true, queue: queue(1, 4, true), id: 'sp:x:Song 1', trail: [{ title: 'Song 0' }] }));
  assert.deepStrictEqual(titles(r.next), ['Song 2', 'Song 3']);
  assert.deepStrictEqual(titles(r.prev), ['Song 0']);
  assert.strictEqual(UpNext.around(ctx({ spotify: true, dj: 1 })).note, 'dj');
});

test('end is said only when the Next button says so', () => {
  const one = { queue: [{ id: 'v1', title: 'Song 1', selected: true }] };
  assert.strictEqual(UpNext.around(ctx(one)).note, '');
  assert.strictEqual(UpNext.around(ctx({ ...one, atEnd: true })).note, 'end');
});

test('songs before: what was heard since the list started', () => {
  const song = (n) => ({ id: 'v' + n, title: 'Song ' + n }), list = [0, 1, 2, 3].map(song);
  let heard = UpNext.trail([], song(0), song(1), list);
  assert.deepStrictEqual(titles(heard), ['Song 0']);
  heard = UpNext.trail(heard, song(1), song(2), list);
  assert.deepStrictEqual(titles(heard), ['Song 1', 'Song 0']);
  assert.deepStrictEqual(titles(UpNext.trail(heard, song(2), song(1), list)), ['Song 0'], 'going back takes it off');
  assert.deepStrictEqual(UpNext.trail(heard, song(2), song(9), list), [], 'another list starts empty');
  assert.deepStrictEqual(titles(UpNext.trail(heard, song(2), song(9), [])), ['Song 2', 'Song 1', 'Song 0'], 'list not known: kept');
  assert.deepStrictEqual(titles(UpNext.trail([], song(1), song(9), true)), ['Song 1']);
});

// ---------- a change the queue didn't take (app.js) ----------
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', 'YTMusicDesktop', f), 'utf8');
function queuePage(ok) {
  const src = read('ui/app.js'), start = src.indexOf('async function queueAct('), end = src.indexOf('\n}', start) + 2;
  const p = { said: [], drawn: [], act: async () => ({ ok }), toast: (t) => p.said.push(t), applyQueue: (items) => p.drawn.push(items), queueNow: ['a', 'b'], autoNow: {}, queueDragging: null, queueWaiting: null };
  vm.createContext(p);
  vm.runInContext(src.slice(start, end), p);
  return p;
}
test("a song that couldn't be moved or taken out is back in its place", async () => {
  const p = queuePage(false);
  await p.queueAct({ kind: 'queueRemove' }, 'No');
  assert.deepStrictEqual([p.said, p.drawn], [['No'], [['a', 'b']]]);
});
test('while another is being dragged it comes back after that, and never over a newer queue', async () => {
  const p = queuePage(false);
  p.queueDragging = {};
  await p.queueAct({}, 'No');
  assert.deepStrictEqual([p.drawn, p.queueWaiting.items], [[], ['a', 'b']]);
  p.queueWaiting = { items: ['c'] };
  await p.queueAct({}, 'No');
  assert.deepStrictEqual(p.queueWaiting.items, ['c']);
});
test('one that worked is left to the player, which sends its queue', async () => {
  const p = queuePage(true);
  await p.queueAct({}, 'No', 'Yes');
  assert.deepStrictEqual([p.said, p.drawn], [['Yes'], []]);
});

test("a window for saving a file never opens inside the page's own message", () => {
  const src = read('MainWindow.xaml.cs');
  for (const f of ['SavePicture', 'SaveTimingFile']) assert.match(src, new RegExp('Dispatcher\\.BeginInvoke\\(\\(\\) => ' + f + '\\(id'), f);
});
