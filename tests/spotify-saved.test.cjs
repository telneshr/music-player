// Tests for "Save to" on the Spotify page (bridge/spotify-bridge.js): saving a song to a playlist without
// leaving it in Liked Songs. A made-up page stands in for Spotify's.   Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const bridge = fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop/bridge/spotify-bridge.js'), 'utf8');
const code = bridge.slice(bridge.indexOf("const sheet = () => $('#curation-sheet-list')"), bridge.indexOf('// ---------- linking playlists without'));

// Spotify as it behaves: pressing the tick of a song in nothing saves it in Liked Songs; pressing it again
// opens the list; Done keeps what was ticked there. `log` holds every change to the account.
function spotify({ inLists = [], album = false, doneWorks = () => true } = {}) {
  const names = ['Liked Songs', 'Balkan', 'Chill'];
  const saved = new Set(inLists), log = [], posts = [];
  let open = null, dones = 0;
  const tick = {
    getAttribute: (n) => (n === 'aria-checked' ? String(saved.size > 0) : null),
    click() { if (!saved.size) { saved.add('Liked Songs'); log.push('+Liked Songs'); } else open = new Set(saved); },
  };
  const rowOf = (name) => ({
    innerText: name, querySelector: () => null,
    getAttribute: (n) => (n === 'aria-checked' ? String(open.has(name)) : null),
    click() { if (open.has(name)) open.delete(name); else open.add(name); },
  });
  const done = {
    innerText: 'Done', getAttribute: () => null,
    click() {
      if (!doneWorks(++dones)) return;
      for (const n of names) {
        if (open.has(n) && !saved.has(n)) { saved.add(n); log.push('+' + n); }
        if (!open.has(n) && saved.has(n)) { saved.delete(n); log.push('-' + n); }
      }
      open = null;
    },
  };
  const sheet = { querySelectorAll: () => names.map(rowOf), closest: () => ({ querySelectorAll: () => [done] }) };
  const songRow = { querySelectorAll: () => [tick], dispatchEvent() {} };
  const document = { body: {}, activeElement: null, dispatchEvent: () => { open = null; } };
  document.body.dispatchEvent = () => {};
  const { savedIn } = vm.runInNewContext(`${code}; ({ savedIn })`, {
    $: (s) => (s === '#curation-sheet-list' && open ? sheet : null),
    document, window: {}, KeyboardEvent: class {}, PointerEvent: class {}, MouseEvent: class {},
    wait: () => new Promise((r) => setImmediate(r)),
    likeButton: () => tick, nowPlaying: () => ({ querySelector: () => ({ textContent: 'Song' }) }),
    otherDevice: () => false, albumRow: async () => ({ hit: { r: songRow } }),
    post: (m) => posts.push(JSON.parse(JSON.stringify(m))),
  });
  const ask = async (c) => { await savedIn({ rid: 'r', ...(album ? { album: 'a', track: 't' } : {}), ...c }); return posts.at(-1); };
  return { ask, log, saved, isOpen: () => !!open };
}

for (const album of [false, true]) {
  const where = album ? 'a song on its album page' : 'the song playing';

  test(`${where}: looking doesn't save it anywhere`, async () => {
    const s = spotify({ album });
    const m = await s.ask({ quiet: true });
    assert.equal(m.bare, true);
    assert.deepEqual(s.log, []);
  });

  test(`${where}: reading the names once takes it back`, async () => {
    const s = spotify({ album });
    const m = await s.ask({ quiet: true, peek: true });
    assert.deepEqual(m.lists.map((l) => [l.name, l.on]), [['Liked Songs', false], ['Balkan', false], ['Chill', false]]);
    assert.equal(m.stillLiked, false);
    assert.equal(s.saved.size, 0);
    assert.equal(s.isOpen(), false);
  });

  test(`${where}: saved to a playlist only`, async () => {
    const s = spotify({ album });
    const m = await s.ask({ quiet: true, name: 'Balkan', on: true });
    assert.deepEqual(m.changed, { name: 'Balkan', on: true });
    assert.equal(m.stillLiked, false);
    assert.deepEqual([...s.saved], ['Balkan']);
  });

  test(`${where}: Liked Songs itself can still be picked`, async () => {
    const s = spotify({ album });
    const m = await s.ask({ quiet: true, name: 'Liked Songs', on: true });
    assert.deepEqual(m.changed, { name: 'Liked Songs', on: true });
    assert.deepEqual([...s.saved], ['Liked Songs']);
    assert.equal(s.isOpen(), false);
  });

  test(`${where}: a song already liked stays liked`, async () => {
    const s = spotify({ album, inLists: ['Liked Songs'] });
    await s.ask({ quiet: true, name: 'Balkan', on: true });
    assert.deepEqual([...s.saved].sort(), ['Balkan', 'Liked Songs']);
  });

  test(`${where}: a playlist that's gone leaves nothing behind`, async () => {
    const s = spotify({ album });
    const m = await s.ask({ quiet: true, name: 'Old name', on: true });
    assert.equal(m.ok, false);
    assert.equal(m.why, 'notFound');
    assert.equal(s.saved.size, 0);
  });

  test(`${where}: Done failing once still takes it back`, async () => {
    const s = spotify({ album, doneWorks: (n) => n > 1 });
    const m = await s.ask({ quiet: true, name: 'Balkan', on: true });
    assert.equal(m.ok, false);
    assert.equal(m.stillLiked, false);
    assert.equal(s.saved.size, 0);
  });

  test(`${where}: says so when Spotify keeps it liked`, async () => {
    const s = spotify({ album, doneWorks: () => false });
    const m = await s.ask({ quiet: true, name: 'Balkan', on: true });
    assert.equal(m.stillLiked, true);
  });
}

test('a new ask right after one waits until the song is taken back', async () => {
  const s = spotify();
  await Promise.all([s.ask({ quiet: true, peek: true }), s.ask({ quiet: true })]);
  assert.equal(s.saved.size, 0);
  assert.equal(s.isOpen(), false);
});

test('with the setting on, everything is as before', async () => {
  const s = spotify();
  const m = await s.ask({});
  assert.deepEqual(m.lists.filter((l) => l.on).map((l) => l.name), ['Liked Songs']);
  await s.ask({ name: 'Balkan', on: true });
  assert.deepEqual([...s.saved].sort(), ['Balkan', 'Liked Songs']);
  await s.ask({ name: 'Liked Songs', on: false });
  assert.deepEqual([...s.saved], ['Balkan']);
});
