// Tests for a song followed by its own radio on Spotify (ui/songradio.js, bridge/spotify-bridge.js: playRadio): which
// clicks ask for it, and every way back to the song's album. A made-up page stands in; nothing reaches Spotify.
// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '../src/YTMusicDesktop');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const bridge = read('bridge/spotify-bridge.js'), app = read('ui/app.js'), radioCode = read('ui/songradio.js'), mainlist = read('ui/mainlist.js');
const cut = (src, from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return src.slice(a, b); };
const plain = (x) => JSON.parse(JSON.stringify(x));
const M = require(path.join(root, 'ui/songradio.js'));

const ALBUM = 'A'.repeat(22), SONG = 'S'.repeat(22), OTHER = 'O'.repeat(22), RADIO = '37i9dQZF1E8' + 'r'.repeat(11), DJ = '37i9dQZF1EYkqdzj' + 'x'.repeat(6);

// Spotify's page: a search's rows, the song's album and its radio. Time passes only while something is waited for.
// `rows`: is the song on the page now. `menu`: what its menu lists. `opens`: when the radio's page comes up after the click.
function page({ rows = true, menu = ['Add to queue', 'Go to song radio', 'Go to album'], opens = 300, first = SONG, radio = RADIO, phone = false, scrolled = false,
  playing = '', dead = [], silent = [], breaks = false, album = true, shuffleFor = null } = {}) {
  const s = { clock: 0, path: '/search/x/tracks', presses: [], posts: [], went: [], menu: false, sounding: playing, from: 'An album', late: null, phone, scrolled, escapes: 0 };
  const link = (id) => ({ textContent: id === SONG ? 'Numb' : 'Something else', getAttribute: () => '/track/' + id });
  const row = (where, id, at = 2) => ({
    isConnected: true, id, where, closest: () => ({ getAttribute: () => String(at) }),
    getAttribute: (n) => (n === 'aria-disabled' && dead.includes(where) ? 'true' : null),
    querySelectorAll: () => [{ getAttribute: () => (s.sounding === where ? 'Pause Numb' : 'Play Numb by Linkin Park'), click: () => { s.presses.push(where); if (!silent.includes(where)) { s.sounding = where; s.from = where === 'radio' ? shuffleFor || 'Numb Radio' : 'An album'; } } }],
    querySelector: (q) => {
      if (q.includes('/track/')) return link(id);
      if (breaks) throw new Error('changed');
      return q.includes('more-button') ? { click: () => { s.menu = true; } } : null;
    },
  });
  const items = () => menu.map((t) => ({ innerText: t + '\n', querySelector: () => null, click: () => { s.menu = false; if (/radio/i.test(t)) s.late = { at: s.clock + opens, path: '/playlist/' + radio }; } }));
  const pass = async (ms) => { s.clock += ms; if (s.late && s.clock >= s.late.at) { s.path = s.late.path; s.late = null; } await new Promise((r) => setImmediate(r)); };
  const section = (id) => (s.path === '/playlist/' + id && !s.empty ? {
    querySelectorAll: () => (s.scrolled ? [row('radio', OTHER, 20)] : [row('radio', first), row('radio2', OTHER, 3)]), querySelector: () => ({ getAttribute: () => 'Numb Radio' }),
  } : null);
  const context = {
    console, wait: pass, post: (m) => s.posts.push(plain(m)), otherDevice: () => s.phone, playsHere: () => !!s.sounding, playsElsewhere: () => false, claimHere: async () => false,
    seekHere: (v) => s.presses.push('seek ' + v), performance: { now: () => s.clock }, listBusy: 0,
    navigator: { mediaSession: { get metadata() { return s.sounding ? { title: 'Numb' } : null; } } },
    location: { get pathname() { return s.path; } }, history: { pushState: (a, b, p) => { s.path = p; s.went.push(p.split('/')[1]); } }, dispatchEvent() {}, PopStateEvent: class {},
    shuffleButton: () => ({ getAttribute: () => 'Enable Shuffle for ' + s.from }), escape: () => { s.menu = false; s.escapes++; },
    getComputedStyle: () => ({}), stuck: null, radioTried: false, scrollerOf: () => ({ set scrollTop(v) { s.scrolled = false; } }),
    $: (sel) => section((sel.match(/playlist:([A-Za-z0-9]{22})/) || [])[1]),
    document: {
      querySelector: (q) => (q === '#context-menu' && s.menu ? { querySelectorAll: items } : null),
      querySelectorAll: () => (s.path.startsWith('/album/') ? (album ? [row('album', SONG)] : []) : s.path.startsWith('/search/') && rows ? [row('search', OTHER), row('search', SONG)] : []),
    },
  };
  const code = [
    cut(bridge, '  const core = (t)', '\n'), cut(bridge, '  const albumRow = async', '  // Spotify sometimes sends'), cut(bridge, '  let playTurn = 0;', '  // ---------- a song of a playlist, played'),
    cut(bridge, '  const listSection = ', '  const listRow = '), cut(bridge, '  const shuffleSays', '\n'), cut(bridge, '  const RADIO_OPENS_MS', '  // ---------- "Play next"'),
    cut(bridge, '  const until = async', '\n'), cut(bridge, '  const idIn = ', '  const rowSong'), cut(bridge, '  const menuItem = ', '\n'),
  ].join('\n');
  const api = vm.runInNewContext(`${code}\n({ playTrack, newer: () => { playFinds++; } })`, context);
  return Object.assign(s, api, { ask: (more) => api.playTrack({ album: ALBUM, track: SONG, title: 'Numb', radio: true, list: '', ...more }), context });
}
const last = (s) => { assert.equal(s.posts.length, 1); return s.posts[0]; };
const fromAlbum = async (o, why, ask) => {
  const s = page(o);
  await s.ask(ask);
  assert.deepEqual([s.presses[s.presses.length - 1], last(s).ok, last(s).radio, last(s).radioWhy], ['album', true, '', why]);
  assert.equal(s.menu, false);
  assert.ok(s.clock < 45000);
  return s;
};

test('from the row the search left on the page: its radio opens and the song is started there, once', async () => {
  const s = page();
  await s.ask();
  assert.deepEqual(s.presses, ['radio']);
  assert.deepEqual(s.went, []);
  assert.deepEqual(last(s), { type: 'played', ok: true, why: '', track: SONG, radio: RADIO, radioWhy: '' });
  assert.ok(s.clock < 1500);
});

test('a radio known already is opened at once, without the menu', async () => {
  const s = page({ menu: [] });
  await s.ask({ list: RADIO });
  assert.deepEqual([s.presses, s.went, last(s).radio], [['radio'], ['playlist'], RADIO]);
});

test('without its row or its own id, the album’s page has both', async () => {
  for (const [o, ask] of [[{ rows: false }, {}], [{}, { track: '' }]]) {
    const s = page(o);
    await s.ask(ask);
    assert.deepEqual([s.presses, s.went, last(s).track, last(s).radio], [['radio'], ['album'], SONG, RADIO]);
  }
});

test('anything else about the radio: the song plays from its album', async () => {
  await fromAlbum({ menu: ['Add to queue', 'Go to artist'] }, 'noMenu');
  await fromAlbum({ menu: ['Go to radio'] }, 'noMenu');
  await fromAlbum({ menu: [] }, 'noMenu');
  await fromAlbum({ opens: Infinity }, 'slow');
  await fromAlbum({ first: OTHER }, 'otherSong');
  await fromAlbum({ radio: DJ }, 'notRadio');
  await fromAlbum({ breaks: true }, 'failed');
  await fromAlbum({ first: OTHER }, 'otherSong', { list: RADIO });
});

test('a radio that opens but doesn’t start: the album is tried too', async () => {
  const s = await fromAlbum({ silent: ['radio'] }, 'notStarted');
  assert.deepEqual(s.presses, ['radio', 'radio', 'album']); // (its own row once more first)
  assert.deepEqual((await fromAlbum({ dead: ['radio'] }, 'unavailable')).presses, ['album']);
});

test('a radio that comes up late, over the album’s page: the album is opened again', async () => {
  const s = await fromAlbum({ opens: 6300 }, 'slow');
  assert.deepEqual(s.went, ['album', 'album']);
});

test('only when its album can’t play it either is Spotify given up', async () => {
  const s = page({ silent: ['radio', 'album'] });
  await s.ask();
  assert.deepEqual([last(s).ok, last(s).why], [false, 'notStarted']);
  assert.ok(s.clock < 16000, String(s.clock));
  const phone = page({ phone: true });
  await phone.ask();
  assert.deepEqual([last(phone).why, phone.presses, phone.went], ['elsewhere', [], []]);
});

test('clicked again while its radio plays: it starts over', async () => {
  const s = page({ playing: 'radio' });
  s.from = 'Numb Radio';
  await s.ask({ list: RADIO });
  assert.deepEqual([s.presses, last(s).ok, last(s).why], [['seek 0'], true, '']);
});

test('a radio that hangs isn’t told as a song that never starts while its album is still to come', async () => {
  let now = 0;
  const posts = [], context = { ms: { metadata: { title: 'Numb' } }, barTitle: () => '', bar: () => ({ value: 0 }), songId: () => 'sp:x:Numb', songLength: () => 0, playsElsewhere: () => true, playsHere: () => false, otherDevice: () => false, click() {}, setTimeout() {}, performance: { now: () => now }, post: (m) => posts.push(m.type) };
  const b = vm.runInNewContext(`let starting = 0, droppedAt = -1e9, gaveUp = -1e9;\n${cut(bridge, '  let stuck = ', '  // ---------- Up next')}\n({ watchStuck, radio: (v) => { radioTried = v; } })`, context);
  const run = (s) => { for (let i = 0; i < s; i++) { now += 1000; b.watchStuck(); } };
  b.radio(true); run(20);
  assert.deepEqual(posts, []);
  b.radio(false); run(1);
  assert.deepEqual(posts, ['stuck']);
  // (And its clock starts again with the album.)
  assert.match(cut(bridge, '      radioTried = true;', 'radioWhy = r.why'), /finally \{[^}]*radioTried = false; stuck = /);
});

test('left scrolled down, the radio is looked at from its top', async () => {
  const s = page({ scrolled: true });
  await s.ask({ list: RADIO });
  assert.deepEqual([s.presses, last(s).ok], [['radio'], true]);
});

test('Spotify playing it from another list is said, so nothing false is shown', async () => {
  const s = page({ shuffleFor: 'My list' });
  await s.ask();
  assert.deepEqual([last(s).ok, last(s).why], [true, 'otherList']);
});

test('a newer click ends it: nothing is pressed, nothing answered, no page turned', async () => {
  const s = page({ opens: 2000 });
  const run = s.ask();
  while (s.clock < 500) await new Promise((r) => setImmediate(r));
  s.newer();
  await run;
  assert.deepEqual([s.presses, s.posts, s.went], [[], [], []]);
});

test('without asking for the radio, the album is all that’s opened', async () => {
  const s = page();
  await s.playTrack({ album: ALBUM, track: SONG, title: 'Numb' });
  assert.deepEqual([s.presses, s.went, s.posts], [['album'], ['album'], [{ type: 'played', ok: true, why: '', track: SONG }]]);
});

test('a radio named beside the queue isn’t one of the person’s playlists', () => {
  const el = (within) => ({ within, closest: (q) => (within.some((w) => q.includes(w)) ? {} : null), getAttribute: (n) => (n === 'href' ? '/playlist/' + RADIO : null), innerText: 'Numb Radio' });
  const rows = (within) => vm.runInNewContext(`${cut(bridge, '  const idIn = ', '\n')}\n${cut(bridge, '  const libraryRows', '  // The library folded up')}\nlibraryRows()`,
    { document: { querySelectorAll: (q) => (q.startsWith('a[') ? [el(within)] : []) } }).length;
  assert.equal(rows(['aside', 'aside[aria-label*="Queue" i]']), 0);
  assert.equal(rows(['[data-testid="now-playing-bar"]']), 0);
  assert.equal(rows(['nav']), 1);
});

// ---------- in telnes ----------
function telnes({ single = true, kept } = {}) {
  const data = kept ? { songRadios: kept } : {}, toasts = [], notes = [];
  const context = { module: undefined, performance: { now: () => 0 }, stored: (k, d) => (k in data ? plain(data[k]) : d), store: (k, v) => { data[k] = plain(v); }, toast: (t) => toasts.push(t), send: (c, n, t) => notes.push([c, t]), MainList: { single: () => single } };
  context.window = context;
  vm.runInNewContext(radioCode, context);
  return { R: context.SongRadio, data, toasts, notes };
}
const HIT = { album: ALBUM, track: SONG, title: 'Numb' };

test('only a song clicked by itself asks for its radio', () => {
  for (const single of [true, false]) { const { R } = telnes({ single }); assert.deepEqual(JSON.parse(R.ask(HIT, R.wanted())), single ? { ...HIT, radio: true, list: '' } : HIT); }
  // (On these screens and in the search box, with or without a main playlist; never what's played as a whole.)
  const single = (o, x) => vm.runInNewContext(`${cut(mainlist, "  const SCREENS", '\n')}\n${cut(mainlist, '  const alone =', '\n')}\n${cut(mainlist, '  const single =', '\n')}\n${cut(mainlist, '  function ownRow', "  /** A song of YouTube Music's")}\nsingle(x)`,
    { x, choice: null, bypass: false, offline: false, inSearch: false, current: 'home', watchOf: (i) => i.watch, railItems: [{ id: 'PLmine', title: 'Mine' }], browseIdOf: (i) => i.id, bare: (i) => i, ...o });
  for (const current of ['home', 'search', 'stats', 'library']) assert.equal(single({ current }), true);
  assert.equal(single({ current: 'detail' }), false);
  assert.equal(single({ current: 'detail', inSearch: true }), true);
  assert.equal(single({ bypass: true }), false);
  // One in a row with a playlist's own songs is in a playlist: not its radio, on any screen and whatever is picked.
  for (const current of ['home', 'library', 'stats']) for (const choice of [null, { key: 'yt:PLmain' }]) {
    for (const x of [{ watch: { playlistId: 'PLmine' } }, { watch: { playlistId: 'LM' } }, { list: RADIO }]) assert.equal(single({ current, choice }, x), false);
    for (const x of [{ watch: { playlistId: 'RDAMVMx' } }, { watch: {} }, {}]) assert.equal(single({ current, choice }, x), true);
  }
  assert.equal(single({ inSearch: true }, { watch: { playlistId: 'PLmine' } }), true);
  assert.match(app, /SongRadio\.wanted\(item\)/);
  assert.match(cut(app, 'function playSpotifyTrack', '\n}'), /SongRadio\.wanted\(x\)/);
  // A mixed playlist's songs, and the one that carries on after a restart, are asked for without it.
  assert.doesNotMatch(read('ui/mixes.js'), /SongRadio/);
  assert.doesNotMatch(cut(app, 'function resumeNow', '\n}'), /SongRadio/);
});

test('its radio is remembered for the next time, also for a song known by its album and title', () => {
  const t = telnes();
  t.R.ask(HIT, true);
  t.R.onPlayed({ ok: true, why: '', track: SONG, radio: RADIO, radioWhy: '' });
  assert.deepEqual(t.toasts, ['Playing from song radio']);
  assert.equal(JSON.parse(t.R.ask(HIT, true)).list, RADIO);
  assert.deepEqual(JSON.parse(t.R.ask({ ...HIT, track: '' }, true)), { ...HIT, radio: true, list: RADIO });
  assert.equal(JSON.parse(t.R.ask({ ...HIT, track: OTHER }, true)).list, '');
});

test('a remembered radio that didn’t do is forgotten, and noted without the song’s name', () => {
  const t = telnes({ kept: [{ t: SONG, p: ALBUM + ':Numb', r: RADIO }] });
  t.R.ask(HIT, true);
  t.R.onPlayed({ ok: true, why: '', track: SONG, radio: '', radioWhy: 'otherSong' });
  assert.deepEqual([t.data.songRadios, t.toasts], [[], []]);
  assert.match(t.notes[0][1], /^spotify song radio not used: otherSong known=true albumPlayed=true/);
  assert.doesNotMatch(t.notes[0][1], /Numb/);
});

test('other answers from Spotify are left alone, and what is kept stays small and sound', () => {
  const t = telnes({ kept: [null, 'x', { t: SONG, p: ALBUM + ':Numb', r: 'javascript:1' }] });
  t.R.onPlayed({ ok: true, why: '', track: SONG, list: RADIO });
  assert.equal(JSON.parse(t.R.ask(HIT, true)).list, '');
  t.R.onPlayed({ ok: true, why: '', track: SONG, list: RADIO });
  t.R.ask(HIT, false);
  t.R.onPlayed({ ok: true, why: '', track: SONG, radio: RADIO });
  assert.deepEqual([t.toasts, t.notes], [[], []]);
  const many = Array.from({ length: 500 }, (_, i) => ({ t: String(i).padStart(22, '0'), p: 'p' + i, r: RADIO }));
  assert.equal(M.keep(many, HIT, SONG, RADIO).length, M.MOST);
});

test('YouTube Music waits until both the radio and the album had their time', () => {
  for (const [radio, ms] of [[true, 50000], [false, 25000]]) {
    const timers = [], sent = [];
    const context = { clearTimeout() {}, setTimeout: (fn, t) => timers.push(t), send: (...a) => sent.push(a), spotifyHit: () => HIT, spotifyFallBack() {}, SongRadio: { ask: (hit, on) => JSON.stringify({ on }) } };
    vm.runInNewContext(`const askSpotify = (cmd, ask) => send(cmd, 0, ask); let spotifyAsk = ${JSON.stringify({ id: 'sf1', radio, more: [] })}, spotifyAskTurn = 1;\n${cut(app, 'function onSpotifyFound', '// Spotify\'s answer to playing it')}\nonSpotifyFound({ id: 'sf1', found: [] });`, context);
    assert.deepEqual([timers, sent], [[ms], [['spotifyPlay', 0, JSON.stringify({ on: radio })]]]);
  }
});
