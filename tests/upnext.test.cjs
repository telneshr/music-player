const test = require('node:test');
const assert = require('node:assert');
const UpNext = require('../src/YTMusicDesktop/ui/upnext.js');

const queue = (at, n = 4, spotify = false) => Array.from({ length: n }, (_, i) => ({ id: spotify ? String(i) : 'v' + i, title: 'Song ' + i, selected: i === at, spotify }));
const ctx = (extra) => ({ title: 'Song 1', id: 'v1', queue: queue(1), auto: { shown: false, on: true, items: [] }, repeat: 'NONE', ...extra });
const titles = (l) => l.map((t) => t.title);

test('queue: before and after the song playing', () => {
  const r = UpNext.around(ctx({}));
  assert.deepStrictEqual(titles(r.prev), ['Song 0']);
  assert.deepStrictEqual(titles(r.next), ['Song 2', 'Song 3']);
  assert.strictEqual(r.note, '');
});

test('nothing playing, or a song waiting to continue: nothing', () => {
  assert.deepStrictEqual(UpNext.around(ctx({ title: '' })), { prev: [], next: [], note: '' });
  assert.deepStrictEqual(UpNext.around(ctx({ resuming: true })), { prev: [], next: [], note: '' });
});

test("a queue that doesn't have this song says nothing", () => {
  assert.deepStrictEqual(UpNext.around(ctx({ id: 'other' })).next, []);
  assert.deepStrictEqual(UpNext.around(ctx({ spotify: true })).next, []);
});

test('mixed playlist: its own order, not the page queue', () => {
  const songs = [{ title: 'A' }, { title: 'B' }, { title: 'C' }];
  const r = UpNext.around(ctx({ mix: { at: 1, count: 3, songs } }));
  assert.deepStrictEqual(titles(r.next), ['C']);
  assert.deepStrictEqual(titles(r.prev), ['A']);
  assert.strictEqual(UpNext.around(ctx({ mix: { at: 2, count: 3, songs } })).note, 'end');
});

test('Autoplay songs follow the queue; with it off they do not', () => {
  const auto = { shown: true, on: true, items: [{ title: 'Auto' }] };
  const last = { title: 'Song 3', id: 'v3', queue: queue(3), auto };
  assert.deepStrictEqual(titles(UpNext.around(ctx(last)).next), ['Auto']);
  assert.deepStrictEqual(UpNext.around(ctx({ ...last, auto: { ...auto, on: false }, atEnd: true })), { prev: [{ id: 'v2', title: 'Song 2', selected: false, spotify: false }, { id: 'v1', title: 'Song 1', selected: false, spotify: false }, { id: 'v0', title: 'Song 0', selected: false, spotify: false }], next: [], note: 'end' });
});

test('repeat all starts the queue again', () => {
  const r = UpNext.around(ctx({ title: 'Song 3', id: 'v3', queue: queue(3), repeat: 'ALL' }));
  assert.deepStrictEqual(titles(r.next), ['Song 0', 'Song 1', 'Song 2']);
});

test('Spotify: matched by name, no songs before; the DJ has no list', () => {
  const r = UpNext.around(ctx({ spotify: true, queue: queue(1, 4, true), id: 'sp:x:Song 1' }));
  assert.deepStrictEqual(titles(r.next), ['Song 2', 'Song 3']);
  assert.deepStrictEqual(r.prev, []);
  assert.strictEqual(UpNext.around(ctx({ spotify: true, dj: 1 })).note, 'dj');
});

test('end is said only when the Next button says so', () => {
  const one = { queue: [{ id: 'v1', title: 'Song 1', selected: true }] };
  assert.strictEqual(UpNext.around(ctx(one)).note, '');
  assert.strictEqual(UpNext.around(ctx({ ...one, atEnd: true })).note, 'end');
});
