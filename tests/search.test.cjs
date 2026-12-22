// Tests for Search: which result goes first (ui/searchrank.js), and how the page asks YouTube Music
// (bridge/player-bridge.js). Run: node --test tests/*.cjs   (no service is reached)
// search-answers.json holds real answers from 2026-12-22, asked signed out and cut down to what's used here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const R = require('../src/YTMusicDesktop/ui/searchrank.js');
const kept = JSON.parse(fs.readFileSync(path.join(__dirname, 'search-answers.json'), 'utf8'));
const unpack = (o) => ({
  title: o.t, subtitle: o.s, id: o.id || '', isVideo: !!o.v, page: o.p || '', pick: !!o.k,
  artists: (o.a || []).map(([name, browseId]) => ({ name, browseId })), album: o.l ? { name: o.l[0], browseId: o.l[1] } : null,
  endpoint: o.b ? { browseEndpoint: { browseId: o.b } } : { watchEndpoint: { videoId: o.id } },
});
const answer = (items) => [{ title: '', items }];
const search = (query) => {
  const a = kept[query];
  return R.rank({ all: answer(a.all.map(unpack)), songs: answer(a.songs.map(unpack)) }, query);
};
const plain = (t) => R.plainWords(t).join(' ');
const byOf = (i) => (i.artists || []).map((a) => a.name).join(', ');

// ---------- the right thing first ----------
const FIRST = [
  // [searched, kind, its name, its artist]
  ['Fairytale', 'song', 'Fairytale', 'Rybak'],
  ['Tame Impala', 'artist', 'Tame Impala'],
  ['Currents', 'album', 'Currents', 'Tame Impala'],
  ['Rhinestone', 'song', 'Rhinestone Eyes', 'Gorillaz'],
  ['Dreams Pt. 2', 'song', 'Dreams pt. II', 'Lost Sky'],
  ['la lalalalal tonight we party', 'song', 'On The Floor', 'Jennifer Lopez'],
  ['Random Access Memories', 'album', 'Random Access Memories', 'Daft Punk'],
  ["California Dreamin'", 'song', "California Dreamin'", 'Mamas'],
  ['Let It Happen', 'song', 'Let It Happen', 'Tame Impala'],
  ['Clean Bandit', 'artist', 'Clean Bandit'],
  ['Symphony', 'song', 'Symphony', 'Clean Bandit'],
  ['Clean Bandit Symphony', 'song', 'Symphony', 'Clean Bandit'],
  ['ACDC', 'artist', 'AC/DC'],
  ['AC/DC Thunderstruck', 'song', 'Thunderstruck', 'AC/DC'],
  ['Đorđe Balašević', 'artist', 'Balašević'],
  ['sweater wether', 'song', 'Sweater Weather', 'Neighbourhood'],
  ['espresso sabrina', 'song', 'Espresso', 'Sabrina Carpenter'],
  ['U2', 'artist', 'U2'],
  ['One U2', 'song', 'One', 'U2'],
  ['mr brightside', 'song', 'Mr. Brightside', 'Killers'],
  ['imagine drag', 'artist', 'Imagine Dragons'],
  ['billie eil', 'artist', 'Billie Eilish'],
  ['blinding li', 'song', 'Blinding Lights', 'Weeknd'],
];
for (const [query, kind, title, by] of FIRST) {
  test(`"${query}" leads with ${title}`, () => {
    const { top } = search(query);
    assert.equal(R.kindOf(top), kind, `${top.title} / ${top.subtitle}`);
    assert.ok(plain(top.title).includes(plain(title)), top.title);
    if (by) assert.ok(plain(byOf(top)).includes(plain(by)), byOf(top));
  });
}

test('đ, dj and d are the same letter', () => {
  for (const query of ['Đurđevdan', 'Djurdjevdan']) assert.match(plain(search(query).top.title), /durdevdan/);
});

test('"Say My Name": the one by Destiny\'s Child is near the top', () => {
  const at = search('Say My Name').songs.findIndex((g) => byOf(g.item).includes('Destiny'));
  assert.ok(at >= 0 && at < 3, String(at));
});

test('every song an answer holds is shown, as a song or as a version of one', () => {
  for (const query of Object.keys(kept)) {
    const r = search(query), shown = new Set(r.songs.flatMap((g) => [g.item, ...g.versions]).map((i) => plain(i.title)));
    for (const o of [...kept[query].all, ...kept[query].songs]) {
      const i = unpack(o);
      if (R.kindOf(i) === 'song') assert.ok(shown.has(plain(i.title)), `${query}: ${i.title}`);
    }
  }
});

test('YouTube\'s own best match is always somewhere in the results', () => {
  for (const query of Object.keys(kept)) {
    const pick = kept[query].all.map(unpack).find((i) => i.pick);
    if (!pick || R.kindOf(pick) === 'other') continue;
    const r = search(query);
    const all = [r.top, ...r.songs.flatMap((g) => [g.item, ...g.versions]), ...r.artists, ...r.albums, ...r.videos, ...r.playlists];
    assert.ok(all.some((i) => (pick.id ? i.id === pick.id || plain(i.title) === plain(pick.title) : i.title === pick.title)), `${query}: ${pick.title}`);
  }
});

test('nothing is shown twice in one list', () => {
  for (const query of Object.keys(kept)) {
    const r = search(query);
    for (const list of [r.songs.flatMap((g) => [g.item, ...g.versions]), r.videos]) {
      const ids = list.map((i) => i.id);
      assert.equal(new Set(ids).size, ids.length, query);
    }
  }
});

// ---------- made-up answers ----------
let n = 0;
const song = (title, artist, more = '', extra = {}) => ({ title, subtitle: `Song • ${artist}${more ? ' • ' + more : ''}`, id: 'v' + n++, isVideo: false, page: '', artists: [{ name: artist, browseId: 'UC' + artist }], album: null, endpoint: { watchEndpoint: {} }, ...extra });
const video = (title, channel, views, extra = {}) => ({ ...song(title, channel), subtitle: `Video • ${channel} • ${views} views • 3:10`, isVideo: true, ...extra });

test('remixes and live versions go under the song', () => {
  const its = [song('Rather Be', 'Band', '900M plays'), song('Rather Be (Cahill Remix)', 'Band', '4M plays'), song('Rather Be (Live)', 'Band', '2M plays'), song('Solo', 'Band', '500M plays')];
  const r = R.rank({ songs: answer(its) }, 'Band');
  assert.deepEqual(r.songs.map((g) => [g.item.title, g.versions.length]), [['Rather Be', 2], ['Solo', 0]]);
});

test('a remix asked for is shown by itself', () => {
  const its = [song('Rather Be', 'Band', '900M plays'), song('Rather Be (Cahill Remix)', 'Band', '4M plays')];
  const r = R.rank({ songs: answer(its) }, 'Rather Be Cahill Remix');
  assert.ok(r.songs.some((g) => g.item.title.includes('Cahill')));
});

test('music only there as a video goes among the songs', () => {
  const only = video('Some Singer - Lost Tune (Official Video)', 'Some Singer', '12M', { pick: true });
  const r = R.rank({ all: answer([only]), songs: answer([song('Other Thing', 'Someone', '3K plays')]) }, 'Lost Tune');
  assert.equal(r.top, only);
  assert.equal(r.songs[0].item, only);
});

test('a person\'s profile isn\'t an artist, and an episode isn\'t a song', () => {
  const profile = { title: 'Tune Fan', subtitle: 'Profile', id: '', page: 'user_channel', artists: [], album: null, endpoint: { browseEndpoint: { browseId: 'UCfan' } } };
  assert.notEqual(R.kindOf(profile), 'artist');
  const episode = video('Lost Tune', 'Talker', '1B', { subtitle: 'Episode • Sep 17, 2022 • 2.3B views' });
  const real = song('Lost Tune', 'Some Singer', '1M plays');
  assert.equal(R.rank({ all: answer([episode]), songs: answer([real]) }, 'Lost Tune').top, real);
});

test('one answer missing, or both empty, still works', () => {
  const s = song('Lost Tune', 'Some Singer', '1M plays');
  assert.equal(R.rank({ songs: answer([s]) }, 'lost tune').top, s);
  assert.equal(R.rank({}, 'lost tune').top, null);
});

// ---------- how the page asks ----------
const bridge = fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop/bridge/player-bridge.js'), 'utf8');
const part = (from, to) => { const a = bridge.indexOf(from), b = bridge.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return bridge.slice(a, b); };
const asker = (answers) => {
  const asked = [];
  let now = 1e9;
  const context = {
    window: { ytcfg: { get: () => '' } }, performance: { now: () => now }, AbortController, setTimeout, clearTimeout, JSON, Object, Error,
    fetch: async (url, options) => { asked.push({ url, options }); const a = answers.shift(); if (a instanceof Error) throw a; return { ok: a.status === 200, status: a.status, json: async () => a.body || {} }; },
  };
  const ask = vm.runInNewContext(part('const SEARCH_LIMIT_MS', '// (An artist\'s page read for a search') + '; askSignedOut', context);
  return { ask, asked, later: (ms) => { now += ms; } };
};

test('a search never carries the account', async () => {
  const { ask, asked } = asker([{ status: 200 }]);
  await ask('/search', { query: 'x' }, true);
  assert.equal(asked[0].options.credentials, 'omit');
  assert.equal(Object.keys(asked[0].options.headers).join().toLowerCase(), 'content-type');
});

test('every kind of search is asked signed out, unless the person chose their account', () => {
  const isSearch = vm.runInNewContext(part('const isSearch', '\n') + '; isSearch');
  assert.ok(isSearch({ kind: 'search' }) && isSearch({ kind: 'suggest' }) && isSearch({ kind: 'more', path: '/search' }));
  assert.ok(!isSearch({ kind: 'browse' }) && !isSearch({ kind: 'more', path: '/browse' }));
  assert.match(bridge, /const signedOut = isSearch\(q\) && q\.withAccount !== true;/);
});

test('a dropped line is tried once more', async () => {
  const { ask, asked } = asker([new Error('dropped'), { status: 200, body: { a: 1 } }]);
  assert.deepEqual(await ask('/search', {}, true), { a: 1 });
  assert.equal(asked.length, 2);
});

test('refused: not tried again, and what telnes looks up by itself waits ten minutes', async () => {
  const { ask, asked, later } = asker([{ status: 403 }, { status: 200 }, { status: 200 }]);
  await assert.rejects(ask('/search', {}, true), (e) => e.refused === true);
  assert.equal(asked.length, 1);
  await assert.rejects(ask('/search', {}, false), (e) => e.refused === true);
  assert.equal(asked.length, 1);
  await ask('/search', {}, true); // (typed by the person: asked)
  assert.equal(asked.length, 2);
  later(11 * 60000);
  await ask('/search', {}, false);
  assert.equal(asked.length, 3);
});

test('no search in the app goes around the page\'s signed-out way', () => {
  const dir = path.join(__dirname, '../src/YTMusicDesktop/ui');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
    const code = fs.readFileSync(path.join(dir, f), 'utf8');
    const uses = code.match(/withAccount: true/g) || [];
    assert.ok(uses.length === 0 || f === 'search.js', f);
    assert.ok(!/music\.youtube\.com\/search/.test(code), f);
  }
});
