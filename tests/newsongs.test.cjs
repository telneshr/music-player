const test = require('node:test');
const assert = require('node:assert');
const M = require('../src/YTMusicDesktop/ui/newsongs.js');
const { chance } = require('../src/YTMusicDesktop/ui/ownpicks.js');

const artist = (title) => ({ title, endpoint: { browseEndpoint: { browseId: 'UC' + title } } });
const isArtist = (i) => !!i.endpoint, isSong = (i) => !!i.id;

test('asks about four of the favourites, never one that is skipped', () => {
  const songs = Array.from({ length: 20 }, (_, i) => ({ artist: 'Demo ' + i, plays: 40 - i }));
  songs.push({ artist: 'Skipped', plays: 1, skips: 9 });
  const seen = new Set();
  for (let d = 0; d < 40; d++) {
    const list = M.favourites(songs, 'd' + d, chance);
    assert.equal(list.length, 4);
    list.forEach((x) => seen.add(x.name));
  }
  assert.equal(seen.size, 12); // (the best twelve take turns)
  assert.ok(!seen.has('Skipped'));
});

test('the page of an artist linked already needs no search', () => {
  assert.deepEqual(M.favourites([{ artist: 'Demo', names: ['Demo'], artists: [{ name: 'Demo', browseId: 'UC1' }], plays: 3 }], 'd', chance), [{ name: 'Demo', id: 'UC1', plays: 3 }]);
});

test('similar artists: the row of artists, without those played already', () => {
  const known = new Set(M.everyone({ artist: 'Čola & Demo Two, Guest' }));
  const shelves = [{ items: [{ id: 'a', title: 'Song' }] }, { items: [artist('Cola'), artist('demo two'), artist('GUEST'), artist('Someone New')] }, { items: [{ title: 'List' }, { title: 'List 2' }] }];
  assert.deepEqual(M.similar(shelves, isArtist, known).map((i) => i.title), ['Someone New']);
  assert.deepEqual(M.similar([], isArtist, known), []);
});

test('a song of theirs: one of the first three', () => {
  const shelves = [{ items: [artist('X')] }, { items: ['a', 'b', 'c', 'd'].map((id) => ({ id })) }];
  assert.equal(M.song(shelves, isSong, 0).id, 'a');
  assert.equal(M.song(shelves, isSong, .999).id, 'c');
  assert.equal(M.song([], isSong, .5), null);
});

test('new ones stand between the known ones', () => {
  assert.deepEqual(M.mix([1, 2, 3, 4], ['n', 'm']), [1, 'n', 2, 'm', 3, 4]);
  assert.deepEqual(M.mix([], ['n']), []);
});
