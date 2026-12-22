const test = require('node:test');
const assert = require('node:assert');
const { choose } = require('../src/YTMusicDesktop/ui/ownpicks.js');

const song = (id, artist, more = {}) => ({ id, title: 'T' + id, artist, plays: 4, late: 0, skips: 0, last: 10, ...more });
const many = Array.from({ length: 20 }, (_, i) => song('s' + i, 'Artist ' + i));
const ids = (l) => l.map((x) => x.id);

test('the same all day, another list the next day', () => {
  assert.deepEqual(ids(choose(many, '2026-12-23', 8)), ids(choose([...many].reverse(), '2026-12-23', 8)));
  assert.notDeepEqual(ids(choose(many, '2026-12-23', 8)), ids(choose(many, '2026-12-24', 8)));
});

test('at most two songs by one artist', () => {
  const list = choose([...many.slice(0, 6), ...Array.from({ length: 10 }, (_, i) => song('f' + i, 'Favourite', { plays: 50 }))], 'd', 8);
  assert.equal(list.filter((x) => x.artist === 'Favourite').length, 2);
});

test('songs skipped more than played stay out, on every day', () => {
  for (let d = 0; d < 30; d++) assert.ok(!ids(choose([...many, song('bad', 'Artist 1', { plays: 1, skips: 2 })], 'd' + d, 20)).includes('bad'));
});

test('one heard today waits behind the same song after a rest', () => {
  for (let d = 0; d < 30; d++) {
    const list = ids(choose([...many.slice(0, 6), song('today', 'A', { last: 0 }), song('rested', 'B', { last: 40 })], 'd' + d, 20));
    assert.ok(list.indexOf('rested') < list.indexOf('today'));
  }
});

test('says why; too little to go by gives nothing', () => {
  const list = choose([...many.slice(0, 5), song('a', 'A', { last: 40 }), song('b', 'B', { plays: 9, last: 3 }), song('c', 'Demo One, Two', { plays: 1 })], 'd', 20);
  const why = (id) => list.find((x) => x.id === id).why;
  assert.equal(why('a'), 'Not played for a while');
  assert.equal(why('b'), 'You play this a lot');
  assert.equal(why('c'), 'Because you play Demo One');
  assert.deepEqual(choose(many.slice(0, 4), 'd', 8), []);
  assert.deepEqual(choose([], 'd', 8), []);
});
