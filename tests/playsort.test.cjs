// Tests for ui/playsort.js: the order a playlist is shown in. Run: node --test tests/playsort.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/YTMusicDesktop/ui/playsort.js');

const rows = [{ id: 'a', at: 0, plays: 2 }, { id: 'b', at: 1, plays: 0 }, { id: 'c', at: 2, plays: 9 }, { id: 'd', at: 3, plays: 2 }];
const ids = (mode, list = rows) => P.arrange(list, mode).map((r) => r.id).join('');

test('most and least played first; the same count keeps the playlist order', () => {
  assert.equal(ids('most'), 'cadb');
  assert.equal(ids('least'), 'badc');
});

test('back to the playlist order, however the rows stand now', () => {
  assert.equal(ids('', P.arrange(rows, 'most')), 'abcd');
});

test('a later batch and a removed song', () => {
  const more = [...P.arrange(rows, 'most'), { id: 'e', at: 4, plays: 5 }];
  assert.equal(ids('most', more), 'ceadb');
  assert.equal(ids('most', more.filter((r) => r.id !== 'a')), 'cedb');
});

test('the count in a row', () => {
  assert.equal(P.playsText(0), 'Not played');
  assert.equal(P.playsText(1), '1 play');
  assert.equal(P.playsText(12), '12 plays');
});
