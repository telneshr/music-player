// Tests for Spotify's DJ (ui/dj.js, ui/app.js, bridge/spotify-bridge.js): a button on Home and no row or tile there, and
// started only by a click, as opening its page starts it. Run: node --test tests/*.cjs   (no service is reached)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('ui/app.js');
const between = (text, from, to) => { const a = text.indexOf(from), b = text.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return text.slice(a, b); };
const DJ = '37i9dQZF1EYkqdzj48dyYq';

const ROAD = '3t3Mg06VIqMZ6pe2jKBhlM';
const Model = require('../src/YTMusicDesktop/ui/dj.js');

// ---------- Home: no row, no tile, nothing read ----------
const isDj = between(app, 'const isSpotifyDj', '\n');
function home() {
  const asked = [];
  const context = {
    asked, PlLink: { homeSongs: (id) => { asked.push(id); return Promise.resolve({ ok: false }); } },
    stored: (k, f) => f, store: () => {}, homeChoice: () => ({ spPlaylists: [] }), safeArt: (x) => x, setTimeout: () => 0,
    SP_HOME_V: 4, SP_ROWS_STALE: 1, SP_HOME_RETRY: 300000, HOME_ROW_ITEMS: 20,
    homeRow: (title, cards) => ({ title, cards }), skeletonRow: () => ({ remove() {}, replaceWith() {} }), spSongEntry: (x) => x,
  };
  return vm.runInNewContext(`${isDj}${between(app, 'const lazyRows = new Map()', 'function chosenPlaylistRow')}${between(app, 'function spotifyListRow', '// The artists most played')}; ({ spotifyListRow, asked })`, context);
}

test('the DJ is no row on Home, and its songs are never asked for', () => {
  const h = home();
  assert.equal(h.spotifyListRow({ id: DJ, name: 'DJ', art: '' }), null);
  assert.equal(h.asked.length, 0);
});

test('another Spotify playlist is still read', () => {
  const h = home();
  h.spotifyListRow({ id: ROAD, name: 'Chill', art: '' });
  assert.equal(h.asked.length, 1);
});

test('a row of the DJ chosen before is left out, from the order too; the rest stays as it was', () => {
  const choice = vm.runInNewContext(`${isDj}${between(app, 'function homeChoice', 'const orderedKeys')}; homeChoice(${JSON.stringify({ v: 2, spPlaylists: [DJ, ROAD], order: ['sp:' + DJ, 'recent', 'sp:' + ROAD] })})`, { stored: () => null });
  assert.deepEqual([[...choice.spPlaylists], [...choice.order]], [[ROAD], ['recent', 'sp:' + ROAD]]);
});

test('Home’s tiles and Customize Home take the list without the DJ', () => {
  const lists = vm.runInNewContext(`${isDj}${between(app, 'const spotifySongLists', '\n')}\n; spotifySongLists()`, { spotifyHomeLists: () => [{ id: DJ }, { id: ROAD }] });
  assert.deepEqual([...lists].map((p) => p.id), [ROAD]);
  assert.match(between(read('ui/crate.js'), 'function playlistEntries', 'function isPlayingFrom'), /spotifySongLists\(\)/);
  assert.doesNotMatch(between(read('ui/crate.js'), 'function playlistEntries', 'function isPlayingFrom'), /spotifyHomeLists/);
  assert.match(read('ui/homecustom.js'), /'Songs of a Spotify playlist', spotifySongLists\(\)/);
});

// ---------- the button ----------
function button({ on = true, signedIn = true, offline = false, lists = [{ id: ROAD }, { id: DJ }] } = {}) {
  const sent = [], toasts = [], opened = [], timers = [], words = { textContent: 'DJ' }, listeners = {};
  const el = { hidden: true, dataset: {}, setAttribute() {}, querySelector: () => words, addEventListener: (n, f) => { listeners[n] = f; } };
  const window = {}, sw = { checked: on };
  const c = vm.createContext({
    newer: null, window, $: (id) => (id === 'djStart' ? el : sw), Welcome: { spotifySignedIn: signedIn, signIn: (id) => sent.push('sign in ' + id) }, offline, current: 'home', spotifyHomeLists: () => lists, isSpotifyDj: (id) => String(id).startsWith('37i9dQZF1EYkqdzj'),
    nameButton: (b, t) => { b.named = t; }, toast: (t) => toasts.push(t), noSpotify: (t) => 'off: ' + t, Mixes: { onPlayAsked: () => sent.push('mix ends') }, send: (cmd, v, id) => { if (c.newer) c.newer(cmd); sent.push(id ? cmd + ' ' + id : cmd); },
    openSpotifyList: (id) => opened.push(id), setTimeout: (f) => timers.push(f), clearTimeout: (id) => { if (id) timers[id - 1] = null; },
  });
  vm.runInContext(read('ui/dj.js'), c);
  return { D: window.SpotifyDj, el, words, sent, toasts, opened, timers, c, sw, click: () => listeners.click(), late: () => timers.splice(0).forEach((f) => f && f()), tick: (dj = 0, playing = false) => window.SpotifyDj.onState({ playing }, dj) };
}

test('the button shows only when the DJ can be used', () => {
  const shows = (o) => { const b = button(o); b.tick(); return !b.el.hidden; };
  assert.equal(shows({}), true);
  assert.deepEqual([shows({ on: false }), shows({ signedIn: false }), shows({ offline: true }), shows({ lists: [{ id: ROAD }] })], [false, false, false, false]);
  const b = button(); b.tick(); b.sw.checked = false; b.tick();
  assert.equal(b.el.hidden, true);
});

test('nothing is asked of Spotify until the button is clicked, however long Home stands there', () => {
  const b = button();
  for (let i = 0; i < 500; i++) b.tick(i % 3 ? 0 : 1, i % 2 === 0);
  assert.deepEqual([b.sent, b.opened], [[], []]);
});

test('one click asks once, a second one meanwhile asks nothing, and the DJ playing ends the wait', () => {
  const b = button(); b.tick();
  b.click(); b.click();
  assert.deepEqual(b.sent, ['mix ends', 'spotifyDj ' + DJ]);
  assert.equal(b.words.textContent, 'Starting the DJ…');
  assert.equal(b.D.onPlayed({ list: DJ, ok: true }), true);
  b.tick(1, true);
  assert.deepEqual([b.words.textContent, b.el.dataset.mode, b.toasts], ['DJ', 'on', []]);
  b.click();
  assert.equal(b.sent.at(-1), 'djNext');
});

test('when it doesn’t start it’s said once, never tried again, and its page (which would start it) stays shut', () => {
  const b = button(); b.tick(); b.click();
  b.D.onPlayed({ list: DJ, ok: false, why: 'notStarted' });
  b.late();
  assert.deepEqual([b.toasts.length, b.opened, b.sent.filter((x) => /^spotifyDj/.test(x)).length], [1, [], 1]);
  const silent = button(); silent.tick(); silent.click(); silent.late(); // (Spotify never answers)
  assert.deepEqual([silent.toasts.length, silent.opened, silent.words.textContent], [1, [], 'DJ']);
  const phone = button(); phone.tick(); phone.click();
  phone.D.onPlayed({ list: DJ, ok: false, why: 'elsewhere' });
  assert.match(phone.toasts[0], /another device/);
  assert.deepEqual(phone.opened, []);
});

test('something else picked meanwhile: the DJ is let go, without a word', () => {
  const b = button(); b.tick(); b.click(); b.D.drop();
  assert.equal(b.words.textContent, 'DJ');
  b.D.onPlayed({ list: DJ, ok: false, why: 'notStarted' });
  assert.deepEqual([b.toasts, b.opened], [[], []]);
  assert.match(app, /const NEW_CHOICE = \[[^\]]*'spotifyDj'/);
  assert.match(between(app, 'function dropStarting', '\n}'), /SpotifyDj\.drop\(\)/);
});

test('a song picked while the DJ is starting is left alone, however it’s started, also when the wait runs out', () => {
  for (const pick of ['startOnSpotify("{}", { title: "x" })', 'send("play")', 'send("spotifyPlayList")', 'dropStarting()']) {
    const b = button();
    // (app.js's own way of starting songs, not a copy of it.)
    vm.runInContext(`var SpotifyDj = window.SpotifyDj, dropSpotifyAsk = () => {}, SpotifyRest = { on: false, asked() {}, answered() {} };
      ${between(app, 'let spotifyDirect = null', 'function spotifyDirectFailed')}${between(app, 'const NEW_CHOICE', '// The twin of the Spotify song playing')}; newer = onNewerChoice; spotifyDirectFailed = () => {};`.replace('newer =', 'var spotifyDirectFailed; newer ='), b.c);
    b.tick(); b.click();
    assert.equal(b.words.textContent, 'Starting the DJ…');
    vm.runInContext(pick, b.c);
    b.late(); b.tick();
    assert.deepEqual([b.words.textContent, b.toasts, b.opened, b.sent.filter((x) => /^spotifyDj/.test(x)).length], ['DJ', [], [], 1], pick);
  }
  assert.match(between(app, 'function spotifyFirst(', 'spotifyAsk = {'), /dropStarting\(\)/); // (and one looked for on Spotify first)
});

test('heard playing, the wait is over even when the answer got lost', () => {
  const b = button(); b.tick(); b.click(); b.tick(1, true); b.late();
  assert.deepEqual([b.toasts, b.el.dataset.mode], [[], 'on']);
});

test('signed out, a click asks to sign in and starts nothing', () => {
  const b = button({ signedIn: false }); b.D.start(DJ);
  assert.deepEqual([b.sent, b.opened], [['sign in spotify'], []]);
});

test('an answer about another playlist isn’t the DJ’s', () => assert.equal(button().D.onPlayed({ list: ROAD, ok: true }), false));

test('the DJ’s words have their Croatian', () => {
  const window = {};
  vm.runInNewContext(read('ui/lang-hr-home.js'), { window });
  for (const s of [Model.says('elsewhere'), Model.says('off'), Model.says(), 'Start Spotify’s DJ', 'Starting the DJ…', 'You\'re offline, so the DJ can\'t start.', 'Auto playlist']) assert.ok(window.TELNES_LANG.hr.exact[s], s);
});

// ---------- Spotify's page (made up): what a click does there ----------
function page({ at = '/', starts = 'open', other = false, bar = 0, phone = false } = {}) {
  const posted = [], did = [], p = { bar, playing: false };
  const start = () => { p.playing = true; p.bar = 1; };
  const go = async (to) => { did.push('open'); loc.pathname = to; if (starts === 'open') start(); return true; };
  const loc = { pathname: at };
  const own = { getAttribute: () => (p.playing && p.bar ? 'Pause DJ' : 'Play DJ'), click: () => { did.push('press'); if (starts === 'press') start(); } };
  const c = {
    location: loc, history: { pushState: (a, b, to) => { did.push('leave ' + to); loc.pathname = to; } }, dispatchEvent() {}, PopStateEvent: class {}, document: { querySelectorAll: () => [] },
    listSection: () => ({ querySelector: () => own }), playsHere: () => p.playing, playsElsewhere: () => phone, otherDevice: () => other, djState: () => p.bar, post: (m) => posted.push(m),
    act: (n) => { did.push(n); start(); return true; }, click: () => {}, go, claimHere: async () => { did.push('claim'); if (starts === 'claim') starts = 'press'; return true; },
    until: async (ok) => { for (let i = 0; i < 3 && !ok(); i++) await null; return ok(); },
  };
  const api = vm.runInNewContext(`let playTurn = 0, playFinds = 0, listBusy = 0, starting = 0; ${between(read('bridge/spotify-bridge.js'), 'const djButton = ', '// ---------- a song, played from its own radio')}; ({ playDj, drop: () => { playTurn++; }, find: () => { playFinds++; }, busy: () => listBusy + starting })`, c);
  return { ...api, posted, did, loc, p };
}

test('its page opened starts the DJ, and isn’t left open: loaded again, it would start the DJ unasked', async () => {
  const s = page();
  await s.playDj({ playlist: DJ });
  assert.deepEqual([s.did, s.posted.map((m) => [m.type, m.list, m.ok])], [['open', 'leave /'], [['played', DJ, true]]]);
  assert.equal(s.busy(), 0);
});

test('when opening isn’t enough its own play button is pressed, also with the page open already', async () => {
  for (const at of ['/', '/playlist/' + DJ]) {
    const s = page({ at, starts: 'press' });
    await s.playDj({ playlist: DJ });
    assert.ok(s.did.includes('press') && s.posted[0].ok, at);
    assert.equal(s.loc.pathname, '/');
  }
  const lost = page({ starts: 'claim' }); // (Spotify sends the play to a player that's gone: this page takes it back)
  await lost.playDj({ playlist: DJ });
  assert.ok(lost.did.includes('claim') && lost.posted[0].ok);
});

test('a DJ that stands paused goes on; one that plays is left alone', async () => {
  const s = page({ bar: 1, starts: '' });
  await s.playDj({ playlist: DJ });
  assert.deepEqual([s.did, s.posted[0].ok], [['play'], true]);
  s.did.length = 0;
  await s.playDj({ playlist: DJ });
  assert.deepEqual(s.did, []);
});

test('while Spotify plays or is set to play on a phone, its page isn’t even opened', async () => {
  for (const o of [{ other: true }, { phone: true }]) {
    const s = page(o);
    await s.playDj({ playlist: DJ });
    assert.deepEqual([s.did, s.posted[0].ok, s.posted[0].why], [[], false, 'elsewhere']);
  }
});

test('one that never starts is said to, and one dropped meanwhile says and presses nothing', async () => {
  const s = page({ starts: '' });
  await s.playDj({ playlist: DJ });
  assert.deepEqual([s.posted[0].ok, s.posted[0].why, s.loc.pathname], [false, 'notStarted', '/']);
  for (const how of ['drop', 'find']) { // (another song asked for here, or one being looked for)
    const d = page({ starts: '' }), run = d.playDj({ playlist: DJ });
    d[how]();
    await run;
    assert.deepEqual([d.posted, d.did.includes('press'), d.did.includes('claim'), d.loc.pathname], [[], false, false, '/'], how);
  }
});

test('the app hands on only the DJ’s own id, and never opens its page over telnes', () => {
  const cs = between(read('SpotifyView.cs'), 'void StartSpotifyDj', '/// <summary>');
  assert.match(cs, /StartsWith\(SpDj/);
  assert.doesNotMatch(cs, /ShowPage/);
  assert.match(read('bridge/spotify-bridge.js'), /const ASKED = \[[^\]]*'playDj'/);
});

test('Spotify’s page refuses to read the DJ, whoever asks', async () => {
  const posted = [], opened = [];
  const plRead = vm.runInNewContext(`let plTurn = 0; ${between(read('bridge/spotify-bridge.js'), 'const plRead = async', 'const plChange = async')}; plRead`,
    { post: (m) => posted.push(m), go: (p) => { opened.push(p); return Promise.resolve(false); }, document: { querySelectorAll: () => [] } });
  await plRead({ playlist: DJ, rid: '1' });
  assert.equal(opened.length, 0);
  assert.equal(posted[0].ok, false);
  await plRead({ playlist: '3t3Mg06VIqMZ6pe2jKBhlM', rid: '2' });
  assert.equal(opened.length, 1);
});
