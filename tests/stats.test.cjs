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
          tx.objectStore = () => ({
            put: (v, k) => changes.push(() => rows.set(k, structuredClone(v))), clear: () => changes.push(() => rows.clear()),
            getAllKeys: (range, count) => { const asked = {}; setImmediate(() => { asked.result = [...rows.keys()].sort().slice(0, count); asked.onsuccess(); }); return asked; },
          });
          setImmediate(() => {
            if (db.fail) { tx.error = new Error('full'); tx.onabort(); return; }
            changes.forEach((c) => c());
            if (tx.oncomplete) tx.oncomplete(); // (a read waits for its own answer)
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

function load(data, { db = database(), testCopy = false, quota = Infinity, homeCovers = 'next' } = {}) {
  const saved = new Map(data ? [['telnes.stats', JSON.stringify(data)]] : []);
  saved.set('telnes.homeCovers', JSON.stringify(homeCovers));
  const rows = [], clicks = {}, asked = [], played = [], problems = [];
  const element = () => ({
    classList: { add() {}, toggle() {} }, style: {}, dataset: {}, children: [], checked: false,
    append(...c) { this.children.push(...c); }, replaceChildren(...c) { this.children = c; }, addEventListener() {}, setAttribute() {},
  });
  const elements = {};
  let now = 100000;
  const context = vm.createContext({ ArtistNames: require('../src/YTMusicDesktop/ui/names.js'),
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
    songRow: (item, onClick) => { const row = element(); rows.push({ item, onClick, row }); return row; },
    attachEntries: (row, entries) => { rows.find((r) => r.row === row).menu = entries; }, spotifySongEntries: (x) => x,
    setCover() {}, fetchArtistPics() {}, I18N: { lang: 'en' },
    playItem: (item) => played.push(['yt', item.id]),
    playSpotifyId: (x) => played.push(['sp', x.id]),
    askConfirm: (ask) => asked.push(ask),
    toast() {}, send: (cmd, n, text) => { if (cmd === 'uiProblem') problems.push(text); }, current: '',
    performance: { now: () => now },
    currentItem: () => ({}),
    safeArt: (a) => a || '',
  });
  vm.runInContext(HELPERS, context);
  vm.runInContext(CODE, context);
  const stats = vm.runInContext('Stats', context);
  return {
    stats, db, rows, clicks, asked, played, problems,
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

test('no room for the plays at all: noted once, without a song', async () => {
  const app = load({ songs: {}, days: {} }, { quota: 10 });
  await app.hear('b', 'New One', 'Demo Band');
  await app.hear('c', 'Third One', 'Demo Band');
  assert.deepEqual(app.problems, ['stats not saved: no room left']);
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

const SP = (n, title) => `sp:${String(n).padEnd(22, 'A')}:${title}`;
// One play of each song today, in this order, 40 s each unless given.
function heard(list, extra = {}) {
  const songs = {}, today = {};
  list.forEach(([id, t, a, s = 40]) => { songs[id] = song(t, a, s, 1); today[id] = [s, 1]; });
  return load({ songs, days: { [day(0)]: today } }, extra);
}
const ids = (list) => plain(list.map((x) => x.id));

test('the same song from YouTube Music and Spotify shows once, added together', () => {
  const app = heard([['yt1', 'Paper Boats (Official Video)', 'Demo Band', 100], [SP(1, 'Paper Boats'), 'Paper Boats - Remastered 2011', 'Demo Band', 60]]);
  for (const days of [7, 30, 0]) {
    const top = app.stats.top(days);
    assert.deepEqual(plain(top.songs.map((x) => [x.id, x.plays])), [['yt1', 2]], `days = ${days}`);
    assert.deepEqual(plain(top.artists.map((a) => [a.name, a.secs])), [['Demo Band', 160]]);
  }
  assert.deepEqual(ids(app.stats.recent()), [SP(1, 'Paper Boats')]); // (heard last)
});

test('a guest or a soundtrack credit written differently is still the same song', () => {
  const app = heard([
    ['yt1', 'Stone River (feat. Guest Act)', 'Demo Band'], [SP(1, 'x'), 'Stone River', 'Demo Band, Guest Act'],
    ['yt2', 'Glass House', 'Other Act'], [SP(2, 'y'), 'Glass House - From the series "Made Up"', 'Other Act'],
    ['yt3', 'Demo Band - Night Bus (Official Audio)', 'Demo Band'], [SP(3, 'z'), 'Night Bus', 'Demo Band'],
  ]);
  assert.deepEqual(ids(app.stats.top(7).songs).sort(), ['yt1', 'yt2', 'yt3']);
  assert.equal(app.stats.recent().length, 3);
});

test('remixes, live versions, other artists, other guests and two YouTube uploads stay apart', () => {
  const list = [
    ['yt1', 'Paper Boats', 'Demo Band'], [SP(1, 'a'), 'Paper Boats (Some DJ Remix)', 'Demo Band'],
    [SP(2, 'b'), 'Paper Boats - Live at the Hall', 'Demo Band'], [SP(3, 'c'), 'Paper Boats', 'Cover Act'],
    [SP(4, 'd'), 'Paper Boats (with Guest Act)', 'Demo Band, Guest Act'], [SP(5, 'e'), 'Paper Boats', 'Cover Act, Demo Band'],
    ['yt2', 'Paper Boats (Live)', 'Demo Band'], ['yt3', 'Paper Boats', 'Demo Band'],
    ['yt4', '???', 'Demo Band'], [SP(6, 'f'), '!!!', 'Demo Band'],
    // (A guest named only among the artists, and a live session that says where it is from.)
    ['yt5', 'Night Bus', 'Demo Band, Guest Act, Some Show'], [SP(7, 'g'), 'Night Bus', 'Demo Band, Some Show'],
    ['yt6', 'Glass House', 'Demo Band'], [SP(8, 'h'), 'Glass House (From the Basement)', 'Demo Band'],
  ];
  const app = heard(list);
  assert.equal(app.stats.top(7).songs.length, list.length);
  assert.equal(app.stats.recent().length, list.length);
});

test('a Spotify row on the Stats page plays through Spotify and has no YouTube id', () => {
  const app = heard([[SP(1, 'Only There'), 'Only There', 'Demo Band', 90], ['yt1', 'Only Here', 'Demo Band', 40]]);
  app.stats.render();
  const [spotify, youtube] = app.rows.filter((r) => r.item.title.startsWith('Only'));
  assert.equal(spotify.item.id, undefined);
  assert.equal(spotify.item.endpoint, undefined);
  // (A Spotify song's menu is its own: made from its row's item, it could only go to the artist.)
  assert.ok(spotify.menu().id.startsWith('sp:') && spotify.menu().title && !youtube.menu);
  spotify.onClick();
  youtube.onClick();
  assert.deepEqual(app.played, [['sp', SP(1, 'Only There')], ['yt', 'yt1']]);
});

test('nothing saved is changed by joining', () => {
  const app = heard([['yt1', 'Paper Boats', 'Demo Band'], [SP(1, 'a'), 'Paper Boats', 'Demo Band']]);
  const before = app.saved();
  app.stats.top(0); app.stats.top(7); app.stats.recent(); app.stats.save();
  assert.deepEqual(app.saved(), before);
});

test('Home\'s "Not played lately": played often, then not for three weeks, on either service', () => {
  const data = {
    songs: {
      old: song('Old Favourite', 'Demo Band', 600, 5),
      edge: song('Just Inside', 'Demo Band', 600, 9),
      twice: song('Heard Twice', 'Demo Band', 200, 2),
      twin: song('Other Side', 'Demo Band', 600, 4),
      ['sp:' + 'a'.repeat(22) + ':Other Side']: song('Other Side', 'Demo Band', 200, 1),
    },
    days: {
      [day(30)]: { old: [600, 5], twin: [600, 4], twice: [200, 2] },
      [day(20)]: { edge: [600, 9] },
      [day(1)]: { ['sp:' + 'a'.repeat(22) + ':Other Side']: [200, 1] },
    },
  };
  assert.deepEqual(plain(load(data).stats.forgotten().map((x) => x.id)), ['old']);
});

test('a playlist row counts its own song, and the same song on the other service', () => {
  const songs = {
    yt1: song('Paper Boats (Official Video)', 'Demo Band', 100, 3),
    yt2: song('Paper Boats', 'Demo Band', 100, 5),
    [SP(1, 'Paper Boats')]: song('Paper Boats - Remastered 2011', 'Demo Band', 60, 2),
    yt3: song('Paper Boats (Live)', 'Demo Band', 60, 7),
    yt4: song('Stone River', 'Other Act', 60, 4),
  };
  const plays = load({ songs, days: {} }).stats.counter();
  // By name: both uploads and the Spotify one, each once. The live version stays apart.
  assert.equal(plays({ ids: ['yt2'], title: 'Paper Boats', artist: 'Demo Band' }), 10);
  // A row whose id was never heard (another upload, or played on Spotify only) is found by name.
  assert.equal(plays({ ids: ['never'], title: 'Paper Boats', artist: 'Demo Band' }), 10);
  assert.equal(plays({ ids: [SP(9, 'Paper Boats'), 'yt2'], title: 'Paper Boats', artist: 'Demo Band' }), 10);
  // An id counts even where the names differ; another artist's song of the same name doesn't.
  assert.equal(plays({ ids: ['yt4'], title: 'Stone River (Lyrics)', artist: 'Someone' }), 4);
  assert.equal(plays({ ids: ['x'], title: 'Stone River', artist: 'Demo Band' }), 0);
  assert.equal(plays({ ids: [''], title: '', artist: '' }), 0);
});

test('counted since the first day kept, in the storage or the older days', async () => {
  assert.equal(await load(null).stats.since(), '');
  assert.equal(await load({ songs: {}, days: { [day(3)]: {}, [day(12)]: {} } }).stats.since(), day(12));
  const db = database();
  db.rows.set(day(200), {});
  assert.equal(await load({ songs: {}, days: { [day(3)]: {} } }, { db }).stats.since(), day(200));
});

test('what "Made by telnes" goes by: plays, lately, days since, one song on both services', () => {
  const sp = 'sp:' + 'a'.repeat(22) + ':Same Song';
  const app = load({ songs: { y: song('Same Song', 'Demo Band', 100, 2), [sp]: song('Same Song', 'Demo Band', 60, 3, { k: 1 }), o: song('Old', 'Demo Band', 9, 1) },
    days: { [day(40)]: { y: [100, 2] }, [day(2)]: { [sp]: [60, 3] } } });
  const list = plain(app.stats.taste());
  assert.deepEqual(list.map((x) => [x.id, x.plays, x.late, x.skips, x.last]), [['y', 5, 3, 1, 2], ['o', 1, 0, 0, 999]]);
});

test('"Made by telnes" sees two uploads of a song as one, heard when either was', () => {
  const app = load({ songs: { a: song('Same Song', 'Demo Band', 300, 6), b: song('Same Song (Official Video)', 'Demo Band', 50, 1, { k: 1 }), c: song('Same Song (Live)', 'Demo Band', 90, 2) },
    days: { [day(40)]: { a: [300, 6], c: [90, 2] }, [day(1)]: { b: [50, 1] } } });
  assert.deepEqual(plain(app.stats.taste()).map((x) => [x.id, x.plays, x.late, x.skips, x.last]), [['a', 7, 1, 1, 1], ['c', 2, 0, 0, 40]]);
  assert.equal(app.saved() ? app.saved().songs.a.p : 6, 6); // (what's saved stays as counted)
});

test('a skip is noticed only while "Made by telnes" is chosen', async () => {
  const skipIn = async (choice) => {
    const app = load(null, { homeCovers: choice });
    await app.hear('a', 'First', 'Demo Band', 8);
    await app.hear('b', 'Second', 'Demo Band', 40); // (counted as played)
    await app.hear('c', 'Third', 'Demo Band', 4);
    return ['a', 'b', 'c'].map((id) => app.saved().songs[id].k || 0);
  };
  assert.deepEqual(await skipIn('own'), [1, 0, 0]);
  assert.deepEqual(await skipIn('next'), [0, 0, 0]);
});

// ---------- a music video and its song ----------
const COVER = 'https://yt3.googleusercontent.com/x=w544-h544', STILL = 'https://i.ytimg.com/vi/v/sddefault.jpg';
const known = (t, a, art, s, p) => ({ t, a, art, ar: [], s, p });

test('a music video whose name leaves out the guests is its song, with the song\'s cover', () => {
  const songs = { song: known('Bright (feat. One & Two) [Remix]', 'Demo', COVER, 900, 7), video: known('Bright (Remix)', 'Demo', STILL, 4000, 20) };
  const list = plain(load({ songs, days: { [day(28)]: { video: [600, 3] }, [day(4)]: { song: [200, 1] }, [day(2)]: { song: [9, 0] } } }).stats.taste());
  assert.deepEqual(list.map((x) => [x.id, x.art, x.plays, x.late, x.last, x.played, x.secs]), [['song', COVER, 27, 4, 2, 4, 4900]]);
});

test('a song that is only a video on YouTube Music: Spotify\'s stands for it, when Spotify is on', () => {
  const cover = 'https://i.scdn.co/image/a';
  for (const [name, secs] of [['Bright', 90], ['Bright (feat. One)', 90], ['Bright (feat. One)', 900]]) { // (the last: heard more on Spotify)
    const sp = 'sp:' + 'a'.repeat(22) + ':' + name;
    const { stats } = load({ songs: { video: known('Bright', 'Demo', STILL, 100, 2), [sp]: known(name, 'Demo', cover, secs, 1) }, days: {} });
    assert.deepEqual(plain(stats.taste()).map((x) => [x.id, x.plays]), [['video', 3]]);
    assert.deepEqual(plain(stats.taste(true)).map((x) => [x.id, x.art, x.plays]), [[sp, cover, 3]]);
  }
});

test('Titanium and Fireball: heard on Spotify, the plays and days of both services count', () => {
  const ti = 'sp:' + 'a'.repeat(22) + ':Titanium (feat. Sia)', fire = 'sp:' + 'b'.repeat(22) + ':Fireball (feat. John Ryan)';
  const songs = { ti: known('Titanium', 'David Guetta', COVER, 485, 2), [ti]: known('Titanium (feat. Sia)', 'David Guetta, Sia', 'https://i.scdn.co/image/a', 775, 4),
    [fire]: known('Fireball (feat. John Ryan)', 'Pitbull, John Ryan', 'https://i.scdn.co/image/b', 696, 4) };
  const { stats } = load({ songs, days: { [day(32)]: { ti: [240, 1] }, [day(19)]: { ti: [9, 0] }, [day(6)]: { [ti]: [400, 2] }, [day(0)]: { [fire]: [200, 1] } } });
  assert.deepEqual(plain(stats.taste(true)).map((x) => [x.id, x.plays, x.late, x.played]), [[ti, 6, 2, 6], [fire, 4, 1, 0]]);
  assert.deepEqual(plain(stats.taste()).map((x) => [x.id, x.plays, x.played]), [['ti', 6, 6], [fire, 4, 0]]);
  const today = stats.playedToday();
  assert.deepEqual([today({ id: 'x', title: 'Fireball', artist: 'Pitbull' }), today({ id: 'ti', title: 'Titanium', artist: 'David Guetta' })], [true, false]);
});

test('a guest only Spotify names, beside two artists: one song, played when either was, each day counted once', () => {
  const ray = 'sp:' + 'a'.repeat(22) + ":Can't Hold Us (feat. Ray Dalton)";
  const songs = { yt: known("Can't Hold Us", 'Macklemore & Ryan Lewis', COVER, 800, 3), [ray]: known("Can't Hold Us (feat. Ray Dalton)", 'Macklemore, Ryan Lewis, Macklemore & Ryan Lewis, Ray Dalton', 'https://i.scdn.co/image/a', 570, 4) };
  const { stats } = load({ songs, days: { [day(28)]: { yt: [258, 1] }, [day(16)]: { yt: [258, 1], [ray]: [120, 1] }, [day(5)]: { [ray]: [440, 3] }, [day(1)]: { yt: [6, 0] } } });
  assert.deepEqual(plain(stats.taste(true)).map((x) => [x.id, x.plays, x.late, x.on, x.last, x.played]), [['yt', 7, 6, 3, 1, 5]]);
  assert.equal(stats.top(0).songs.length, 2); // (the Stats page keeps them apart, as before)
});

test('two songs that name different guests stay two; so does a video of another song', () => {
  const songs = { a: known('Foe (feat. One)', 'Demo', COVER, 90, 3), b: known('Foe (feat. Two)', 'Demo', COVER + '2', 80, 3), v: known('Bright (Live)', 'Demo', STILL, 70, 3), w: known('Bright', 'Demo', COVER, 60, 3), x: known('Bright (Live)', 'Nobody', COVER, 50, 3),
    c: known('Moth (feat. One)', 'Demo, Pair', COVER, 40, 3), d: known('Moth (feat. Two)', 'Demo, Pair', COVER, 30, 3) };
  assert.equal(load({ songs, days: {} }).stats.taste().length, 7);
});

test('"Not played lately" goes by the song when only its video wasn\'t heard', () => {
  const songs = { song: known('Bright (feat. One) [Remix]', 'Demo', COVER, 900, 7), video: known('Bright (Remix)', 'Demo', STILL, 400, 3), old: known('Old', 'Demo', COVER, 400, 3) };
  assert.deepEqual(plain(load({ songs, days: { [day(28)]: { video: [600, 3] }, [day(4)]: { song: [200, 1] } } }).stats.forgotten().map((x) => x.id)), ['old']);
});

test('played lately: counted, and in the days asked for; and what was played today', () => {
  const songs = { a: known('A', 'Demo', COVER, 90, 3), b: known('B', 'Demo', COVER, 90, 3), c: known('C', 'Demo', COVER, 9, 0) };
  const { stats } = load({ songs, days: { [day(40)]: { b: [90, 1] }, [day(1)]: { a: [90, 1] }, [day(0)]: { a: [90, 1], b: [3, 0], c: [9, 0] } } });
  assert.deepEqual(plain(stats.recent(9, 30).map((x) => x.id)), ['a']);
  assert.equal(stats.recent(9).length, 3);
  const today = stats.playedToday();
  assert.deepEqual([{ id: 'a' }, { id: 'sp:1', title: 'A', artist: 'Demo' }, { id: 'b', title: 'B', artist: 'Demo' }].map((x) => today({ title: '', artist: '', ...x })), [true, true, false]);
});

// ---------- "Recently played" ----------
const secsNow = () => { const d = new Date(); return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds(); };

test('a day notes when a song was last played, once it counts; one only begun has no time', async () => {
  const app = load({ songs: {}, days: {} }), before = secsNow();
  await app.hear('a', 'Paper Boats', 'Demo Band', 40);
  await app.hear('b', 'Night Bus', 'Demo Band', 6);
  const today = Object.values(app.saved().days)[0];
  assert.equal(today.a[1], 1);
  assert.ok(today.a[2] >= before && today.a[2] <= before + 60, String(today.a[2])); // (not at midnight sharp)
  assert.equal(today.b.length, 2);
});

test('the songs of a day: the last played first, those without a time after them, those only begun not at all', () => {
  const names = { a: 'Paper Boats', b: 'Night Bus', c: 'Glass House', d: 'Stone River', e: 'Just Begun' };
  const songs = Object.fromEntries(Object.entries(names).map(([id, t]) => [id, song(t, 'Demo Band', 100, 1)]));
  const app = load({ songs, days: { [day(0)]: { a: [90, 2, 50000], b: [40, 1], c: [40, 1, 20000], d: [40, 1], e: [3, 0] }, [day(2)]: { a: [40, 1], e: [2, 0] }, [day(3)]: { e: [2, 0] } } });
  assert.deepEqual(plain(app.stats.playedDays().map((d) => [d.day, d.songs.map((x) => [x.id, x.at])])), [[day(0), [['a', 50000], ['c', 20000], ['d', null], ['b', null]]], [day(2), [['a', null]]]]);
  assert.deepEqual(ids(app.stats.recent(20, 90)), ['a', 'c', 'd', 'b']); // (Home's row is the same)
  assert.equal(app.saved().days[day(3)].e[0], 2, 'nothing of the record is changed');
});

test('a song heard on both services is there once a day, as it was heard last', () => {
  const app = load({ songs: { yt1: song('Paper Boats (Official Video)', 'Demo Band', 100, 1), [SP(1, 'Paper Boats')]: song('Paper Boats', 'Demo Band', 100, 1), yt2: song('Paper Boats (Live)', 'Demo Band', 100, 1) },
    days: { [day(0)]: { [SP(1, 'Paper Boats')]: [40, 1, 100], yt1: [40, 1, 900], yt2: [40, 1, 500] }, [day(1)]: { yt1: [40, 1, 100], [SP(1, 'Paper Boats')]: [40, 1, 900] } } });
  assert.deepEqual(plain(app.stats.playedDays().map((d) => d.songs.map((x) => x.id))), [['yt1', 'yt2'], [SP(1, 'Paper Boats')]]);
});

// ---------- songs left out of Home, and "Remove from Recently played" ----------
const heardBefore = () => ({
  songs: { a: song('Hello', 'Adele', 400, 5), b: song('Numb', 'Linkin Park', 300, 4), c: song('Halo', 'Beyoncé', 200, 3), [SP_NUMB]: song('Numb', 'Linkin Park', 90, 2) },
  days: { [day(40)]: { b: [100, 3], a: [80, 4] }, [day(1)]: { a: [30, 1], b: [60, 1, 500], c: [30, 3] }, [day(0)]: { [SP_NUMB]: [90, 2, 900] } },
});
const SP_NUMB = `sp:${'A'.repeat(22)}:Numb`;
test('songs left out give their place to the next, and nothing is left out unless asked', () => {
  const { stats } = load(heardBefore()), ids = (list) => plain(list.map((x) => x.id)), numb = (x) => x.title === 'Numb';
  assert.deepEqual(ids(stats.recent(2, 90)), [SP_NUMB, 'c']);
  assert.deepEqual(ids(stats.recent(2, 90, numb)), ['c', 'a']);
  assert.deepEqual(ids(stats.top(0, 2).songs), ['b', 'a']);
  assert.deepEqual(ids(stats.top(0, 2, numb).songs), ['a', 'c']);
  assert.equal(stats.top(0, 9, numb).artists.length, 3); // (the artists are as they were)
  const old = load({ songs: { a: song('Hello', 'Adele', 400, 5), b: song('Numb', 'Linkin Park', 300, 4) }, days: { [day(40)]: { a: [400, 5], b: [300, 4] } } }).stats;
  assert.deepEqual([ids(old.forgotten(1)), ids(old.forgotten(1, (x) => x.title === 'Hello'))], [['a'], ['b']]);
});
test('a song taken out of what was counted is gone from both services, days and totals, saved at once', () => {
  const app = load(heardBefore()), was = app.stats.songs();
  assert.equal(typeof app.stats.forget({ id: SP_NUMB, title: 'Numb', artist: 'Linkin Park' }), 'function');
  assert.deepEqual(Object.keys(app.saved().songs), ['a', 'c']);
  assert.deepEqual(app.saved().days, { [day(40)]: { a: [80, 4] }, [day(1)]: { a: [30, 1], c: [30, 3] }, [day(0)]: {} });
  assert.notEqual(app.stats.songs(), was); // ("Made by telnes" goes by that)
  assert.ok(!app.stats.taste(true).some((x) => x.title === 'Numb') && !app.stats.playedDays().some((d) => d.songs.some((x) => x.title === 'Numb')));
  assert.equal(app.stats.forget({ id: 'zz', title: 'Nobody Knows This', artist: 'Nobody' }), null);
});
test('and "Undo" puts everything back, in its order, with what was heard meanwhile', async () => {
  const same = load(heardBefore());
  same.stats.forget({ id: 'b', title: 'Numb', artist: 'Linkin Park' })();
  assert.deepEqual(same.saved(), JSON.parse(JSON.stringify(heardBefore())));
  assert.deepEqual(Object.keys(same.saved().days[day(40)]), ['b', 'a']);
  const app = load(heardBefore()), undo = app.stats.forget({ id: 'b', title: 'Numb', artist: 'Linkin Park' });
  await app.hear('b', 'Numb', 'Linkin Park', 40);
  assert.equal(app.saved().songs.b.p, 1);
  undo();
  assert.deepEqual([app.saved().songs.b.p, app.saved().songs.b.s, app.saved().days[day(1)].b], [5, 340, [60, 1, 500]]);
  assert.equal(app.saved().days[day(0)].b[1], 1);
});
test('a live version or another artist\'s song of that name stays', () => {
  const app = load({ songs: { a: song('Hello', 'Adele', 9, 1), b: song('Hello (Live)', 'Adele', 9, 1), c: song('Hello', 'Lionel Richie', 9, 1) }, days: {} });
  app.stats.forget({ id: 'a', title: 'Hello', artist: 'Adele' });
  assert.deepEqual(Object.keys(app.saved().songs), ['b', 'c']);
});
