// Tests for ui/controls.js: which controls are dimmed, and why. Run: node --test tests/   (made-up states)
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/YTMusicDesktop/ui/controls.js');

// A song in the middle of a playlist, on YouTube Music: everything works.
const song = (more = {}) => ({
  source: 'youtube', id: 'v1', title: 'Paper Boats', dur: 200, shuffle: false, repeat: 'NONE',
  page: { items: 20, at: 4, endless: false, stops: false, off: [], ad: false }, ...more,
});
const ctx = (more = {}) => ({ downloadId: 'v1', downloadState: '', offline: false, ...more });
const off = (s, c) => Object.keys(C.check(s, c)).filter((n) => C.check(s, c)[n]);
const page = (more) => ({ ...song().page, ...more });

test('a song in a playlist: every control works', () => {
  assert.deepEqual(off(song(), ctx()), []);
});

test('nothing playing: none works', () => {
  assert.deepEqual(off(song({ title: '' }), ctx()), ['shuffle', 'prev', 'next', 'repeat', 'heart', 'seek', 'download', 'more']);
});

test('one song on its own: nothing to shuffle and no next song', () => {
  const alone = song({ page: page({ items: 1, at: 0, stops: true }) });
  assert.deepEqual(off(alone, ctx()), ['shuffle', 'next']);
  assert.equal(C.check(alone, ctx()).shuffle, 'Nothing to shuffle');
  // (Autoplay, or repeating the queue, still gives Next somewhere to go.)
  assert.deepEqual(off(song({ page: page({ items: 1, at: 0 }) }), ctx()), ['shuffle']);
  assert.deepEqual(off(song({ repeat: 'ALL', page: page({ items: 1, at: 0, stops: true }) }), ctx()), ['shuffle']);
});

test('last song of a playlist: next is off, shuffle still has other songs', () => {
  assert.deepEqual(off(song({ page: page({ at: 19, stops: true }) }), ctx()), ['next']);
});

test('a radio or mix never runs out: everything works, even on the last song loaded', () => {
  assert.deepEqual(off(song({ page: page({ items: 50, at: 0 }) }), ctx()), []);
  assert.deepEqual(off(song({ page: page({ items: 50, at: 49, endless: true }) }), ctx()), []);
  assert.deepEqual(off(song({ page: page({ items: 1, at: 0, endless: true }) }), ctx()), []);
});

test('Autoplay on with its suggestions not loaded yet: next stays usable', () => {
  assert.deepEqual(off(song({ page: page({ at: 19 }) }), ctx()), []);
});

test('shuffle and repeat that are on can always be turned off', () => {
  const s = song({ shuffle: true, repeat: 'ONE', page: page({ items: 1, at: 0, stops: true, off: ['shuffle', 'repeat'] }) });
  assert.deepEqual(off(s, ctx()), ['next']);
  assert.deepEqual(off(s, ctx({ mix: { at: 0, count: 5 } })), []);
});

test('a mixed playlist: its own order and shuffle, and no next on its last song', () => {
  const s = song({ page: page({ items: 1, at: 0, stops: true, off: ['next'] }) });
  assert.deepEqual(off(s, ctx({ mix: { at: 1, count: 5 } })), ['repeat']);
  assert.deepEqual(off(s, ctx({ mix: { at: 4, count: 5 } })), ['next', 'repeat']);
  // (Two songs have no order to change; shuffle on the page itself says nothing about the playlist's.)
  assert.equal(C.check(song({ shuffle: true }), ctx({ mix: { at: 0, count: 2 } })).shuffle, 'Nothing to shuffle');
  assert.equal(C.check(s, ctx({ mix: { at: 0, count: 1, size: 9 } })).shuffle, '');
});

test('a song waiting to continue: the page’s own queue is not about it', () => {
  const s = song({ page: page({ items: 1, at: 0, stops: true, off: ['shuffle', 'next', 'seek'] }) });
  assert.deepEqual(off(s, ctx({ resuming: true })), ['shuffle']);
});

test('Spotify: what its page has switched off is off here', () => {
  const s = song({ source: 'spotify', id: 'sp:a:b', page: { off: ['shuffle', 'next', 'seek'] } });
  assert.deepEqual(off(s, ctx()), ['shuffle', 'next', 'seek']);
});

test('Spotify’s DJ: no shuffle or repeat, even if they were on', () => {
  assert.deepEqual(off(song({ source: 'spotify', shuffle: true }), ctx({ dj: 1 })), ['shuffle', 'repeat']);
});

test('download: not without the song on YouTube Music, and offline only what is already there', () => {
  const sp = song({ source: 'spotify', id: 'sp:a:b', page: { off: [] } });
  assert.equal(C.check(sp, ctx({ downloadId: '' })).download, 'Not on YouTube Music');
  assert.equal(C.check(sp, ctx({ downloadId: '', looking: true })).download, 'Looking for it on YouTube Music…');
  assert.equal(C.check(song(), ctx({ offline: true })).download, 'You’re offline');
  assert.equal(C.check(song(), ctx({ offline: true, downloadState: 'failed' })).download, 'You’re offline');
  assert.equal(C.check(song(), ctx({ offline: true, downloadState: 'done' })).download, '');
});

test('adverts and songs of unknown length: no seeking', () => {
  assert.deepEqual(off(song({ page: page({ ad: true }) }), ctx()), ['seek']);
  assert.deepEqual(off(song({ dur: 0 }), ctx()), ['seek']);
});

test('nothing known about the page: everything counts as working', () => {
  assert.deepEqual(off(song({ page: undefined }), ctx()), []);
  assert.deepEqual(off(song({ page: { items: 0, at: -1, off: [] } }), ctx()), []);
});

test('dimmed only after two reports in a row, and back at once', () => {
  const memory = {}, bad = C.check(song({ dur: 0 }), ctx()), good = C.check(song(), ctx());
  assert.equal(C.settle(bad, memory).seek, '');
  assert.notEqual(C.settle(bad, memory).seek, '');
  assert.equal(C.settle(good, memory).seek, '');
  assert.equal(C.settle(bad, memory).seek, '');
});
