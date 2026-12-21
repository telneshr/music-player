// Tests for ui/stats.js, the listening stats. Run: node --test tests/stats.test.cjs
// (made-up songs only; the page, localStorage and IndexedDB are stand-ins)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ui = path.join(__dirname, '../src/YTMusicDesktop/ui');
const CODE = fs.readFileSync(path.join(ui, 'stats.js'), 'utf8');
const APP = fs.readFileSync(path.join(ui, 'app.js'), 'utf8');
// (The pieces of app.js that stats.js uses, as app.js has them.)
const fromApp = (name) => APP.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const HELPERS = ['foldName', 'artistsOf', 'isSpotifyId'].map(fromApp).join('\n');

const day = (ago) => new Date(Date.now() - ago * 86400000).toLocaleDateString('sv');
const tick = () => new Promise((r) => setImmediate(r));

// A stand-in for the older days' database.
function database() {
  const rows = new Map();
  const db = { fail: false, rows };
  db.indexedDB = {
    open() {
      const request = {};
      request.result = {
        createObjectStore() {},
        transaction() {
          const tx = {}, changes = [];
          tx.objectStore = () => ({ put: (v, k) => changes.push(() => rows.set(k, structuredClone(v))), clear: () => changes.push(() => rows.clear()) });
          setImmediate(() => {
            if (db.fail) { tx.error = new Error('full'); tx.onabort(); return; }
            changes.forEach((c) => c());
            tx.oncomplete();
          });
          return tx;
        },
      };
      setImmediate(() => request.onsuccess());
      return request;
    },
  };
  return db;
}

function load(data, { db = database(), testCopy = false, quota = Infinity } = {}) {
  const saved = new Map(data ? [['telnes.stats', JSON.stringify(data)]] : []);
  const rows = [], clicks = {}, asked = [], played = [];
  const element = () => ({
    classList: { add() {}, toggle() {} }, style: {}, dataset: {}, children: [], checked: false,
    append(...c) { this.children.push(...c); }, replaceChildren(...c) { this.children = c; }, addEventListener() {}, setAttribute() {},
  });
  const elements = {};
  let now = 100000;
  const context = vm.createContext({
    console: { warn() {} }, Intl, structuredClone,
    indexedDB: db.indexedDB,
    navigator: {},
    testCopy,
    localStorage: {
      getItem: (k) => (saved.has(k) ? saved.get(k) : null),
      setItem: (k, v) => { if (v.length > quota) throw new Error('quota'); saved.set(k, v); },
    },
    stored: (key, fallback) => (saved.has('telnes.' + key) ? JSON.parse(saved.get('telnes.' + key)) : fallback),
    store: () => {},
    $: (id) => (elements[id] = elements[id] || Object.assign(element(), { addEventListener: (type, fn) => { clicks[id] = fn; } })),
    all: () => [],
    window: { addEventListener() {} },
    make: element,
    emptyState: element,
    songRow: (item, onClick) => { rows.push({ item, onClick }); return element(); },
    setCover() {}, fetchArtistPics() {}, I18N: { lang: 'en' },
    playItem: (item) => played.push(['yt', item.id]),
    playSpotifyId: (x) => played.push(['sp', x.id]),
    askConfirm: (ask) => asked.push(ask),
    toast() {}, current: '',
    performance: { now: () => now },
    currentItem: () => ({}),
    safeArt: (a) => a || '',
  });
  vm.runInContext(HELPERS, context);
  vm.runInContext(CODE, context);
  const stats = vm.runInContext('Stats', context);
  return {
    stats, db, rows, clicks, asked, played,
    saved: () => JSON.parse(saved.get('telnes.stats')),
    // The song plays for `secs` seconds, then everything counted is saved.
    async hear(id, title, artist, secs = 2, art = '') {
      for (let pos = 0; pos <= secs; pos += 2) { stats.note({ id, title, artist, art, pos, dur: 200, playing: true }); now += 2000; }
      stats.save();
      for (let i = 0; i < 6; i++) await tick();
    },
  };
}
const song = (t, a, s, p, more = {}) => ({ t, a, art: 'https://example.com/' + t, ar: [], s, p, ...more });
const plain = (x) => JSON.parse(JSON.stringify(x));

test('days older than 90 move to the database; nothing is lost', async () => {
  const data = { songs: { a: song('Old One', 'Demo Band', 100, 1), b: song('New One', 'Demo Band', 50, 1) }, days: { [day(400)]: { a: [100, 1] }, [day(3)]: { b: [50, 1] } } };
  const app = load(data);
  await app.hear('b', 'New One', 'Demo Band');
  assert.deepEqual(plain([...app.db.rows]), [[day(400), { a: [100, 1] }]]);
  assert.deepEqual(Object.keys(app.saved().days).sort(), [day(3), day(0)]);
  assert.equal(app.saved().songs.a.s, 100);
  assert.deepEqual(plain(app.stats.top(0).songs.map((x) => x.id)), ['a', 'b']);
});

test('a day stays where it is when the database does not take it, and moves later', async () => {
  const db = database();
  db.fail = true;
  const app = load({ songs: { a: song('Old One', 'Demo Band', 100, 1) }, days: { [day(100)]: { a: [100, 1] } } }, { db });
  await app.hear('b', 'New One', 'Demo Band');
  assert.ok(app.saved().days[day(100)]);
  db.fail = false;
  await app.hear('c', 'Third One', 'Demo Band');
  assert.equal(app.saved().days[day(100)], undefined);
  assert.ok(db.rows.has(day(100)));
});

test('a test copy moves nothing and saves nothing', async () => {
  const data = { songs: { a: song('Old One', 'Demo Band', 100, 1) }, days: { [day(100)]: { a: [100, 1] } } };
  const app = load(data, { testCopy: true });
  await app.hear('b', 'New One', 'Demo Band');
  assert.equal(app.db.rows.size, 0);
  assert.deepEqual(app.saved(), data);
});

test('past 3000 songs the least heard lose their cover, not their listening', async () => {
  const songs = {};
  for (let i = 0; i < 3005; i++) songs['id' + i] = song('Song ' + i, 'Demo Band', 100 + i, 1, { ar: [{ name: 'Demo Band', browseId: 'UC1' }] });
  const app = load({ songs, days: { [day(5)]: { id0: [100, 1] } } });
  await app.hear('new', 'Just Heard', 'Demo Band', 2, 'https://example.com/n');
  const after = app.saved().songs;
  assert.equal(Object.keys(after).length, 3006);
  assert.equal(Object.values(after).filter((s) => 'art' in s).length, 3000);
  assert.deepEqual(after.id1, { t: 'Song 1', a: 'Demo Band', ar: [{ name: 'Demo Band' }], s: 101, p: 1 });
  assert.ok(after.id0.art, 'heard lately, so it stays whole');
  assert.equal(after.new.art, 'https://example.com/n');
  const all = app.stats.top(0, 4000);
  assert.equal(all.songs.length, 3005);
  assert.equal(all.artists.length, 1);
});

test('storage full: covers of songs not heard lately are given up and it is saved after all', async () => {
  const songs = {};
  for (let i = 0; i < 20; i++) songs['id' + i] = song('Song ' + i, 'Demo Band', 100, 1, { art: 'https://example.com/' + 'x'.repeat(200) });
  const app = load({ songs, days: {} }, { quota: 2500 });
  await app.hear('new', 'Just Heard', 'Demo Band');
  assert.ok(app.saved().songs.new);
});

test('Clear stats also empties the database', async () => {
  const app = load({ songs: { a: song('Old One', 'Demo Band', 100, 1) }, days: { [day(100)]: { a: [100, 1] } } });
  await app.hear('b', 'New One', 'Demo Band');
  assert.equal(app.db.rows.size, 1);
  app.clicks.statsClear();
  assert.deepEqual(plain(await app.asked[0].run()), { ok: true });
  assert.equal(app.db.rows.size, 0);
});

module.exports = { load, song, day };
