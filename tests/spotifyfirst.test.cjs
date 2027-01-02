// "Play songs from Spotify when it has them": when YouTube Music takes over, and when it mustn't.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (p) => fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop', p), 'utf8').replace(/\r\n/g, '\n');
const app = read('ui/app.js'), bridge = read('bridge/spotify-bridge.js');
const cut = (src, from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return src.slice(a, b); };

const notes = [];
function fallBack(state, hit) {
  const sent = [];
  const context = { SpotifyRest: { on: false, failed() {} }, state, sent, clearTimeout, performance, send: (type, n, text) => (type === 'uiProblem' ? notes.push(text) : sent.push(type)), coreTitle: (t) => t.replace(/\s*\(.*$/, '').toLowerCase() };
  vm.runInNewContext(`let spotifyAsk = ${JSON.stringify({ id: 'sf1', e: {}, hit, since: 0, tries: 1 })};\n${cut(app, 'function spotifyFallBack', '// The same song on Spotify')}\nspotifyFallBack('sf1');`, context);
  return sent;
}
test('a song Spotify is playing already is never started from YouTube Music as well', () => {
  const hit = { title: 'Sledeca' };
  assert.deepEqual(fallBack({ source: 'spotify', playing: true, title: 'Sledeca' }, hit), []);
  assert.deepEqual(fallBack({ source: 'spotify', playing: true, title: 'Another song' }, hit), ['play']);
  assert.deepEqual(fallBack({ source: 'spotify', playing: false, title: 'Sledeca' }, hit), ['play']);
  assert.deepEqual(fallBack({ source: 'youtube', playing: true, title: 'Sledeca' }, hit), ['play']);
  assert.deepEqual(fallBack({ source: 'spotify', playing: true, title: 'Sledeca' }, undefined), ['play']);
  // Each time it notes why, and never which song.
  assert.equal(notes.length, 5);
  notes.forEach((n) => { assert.match(n, /^spotify gave up: tooSlow step=(play|find) after=[\d.]+s clicks=1 /); assert.doesNotMatch(n, /Sledeca/); });
});

// Spotify's page with one row: `label` is its button, `starts` what's heard once it's pressed.
async function play({ label, sounding = false, name = 'Sledeca', starts = null }) {
  const posts = [], did = [];
  const s = { label, sounding, name };
  const button = { getAttribute: () => s.label, click: () => { did.push('play'); if (starts) { s.sounding = true; s.name = starts; s.label = 'Pause Sledeca'; } } };
  const row = { querySelectorAll: () => [button], getAttribute: () => null, isConnected: true };
  const context = {
    posts, performance, wait: async () => {}, post: (m) => posts.push(m), otherDevice: () => false, playsHere: () => s.sounding, playsElsewhere: () => false,
    claimHere: async () => false, seekHere: (v) => did.push('seek ' + v), albumRow: async () => ({ hit: { r: row, t: 'Sledeca', id: 'x' } }),
    navigator: { mediaSession: { get metadata() { return { title: s.name }; } } },
  };
  await vm.runInNewContext(`${cut(bridge, '  const core = (t)', '\n')}\n${cut(bridge, '  let playTurn = 0;', '  // ---------- a song of a playlist, played')}\nplayTrack({});`, context);
  return { did, ok: posts[0].ok, why: posts[0].why };
}
test('clicked again while it plays, it starts over on Spotify', async () => {
  assert.deepEqual(await play({ label: 'Pause Sledeca', sounding: true }), { did: ['seek 0'], ok: true, why: '' });
});
test('started, also when Spotify calls it by another name', async () => {
  assert.deepEqual(await play({ label: 'Play Sledeca', starts: 'Sledeca' }), { did: ['play'], ok: true, why: '' });
  assert.deepEqual(await play({ label: 'Play Sledeca', starts: 'Следећа' }), { did: ['play'], ok: true, why: '' });
});
test('one that never starts still goes to YouTube Music', async () => {
  const r = await play({ label: 'Play Sledeca' });
  assert.deepEqual([r.ok, r.why], [false, 'notStarted']);
});

// What a click asks Spotify for: [asked, sent].
function clicked(item, { current = 'library', page = '' } = {}) {
  const sent = [], context = {
    sent, performance, current, detailItem: page ? { id: page, title: 'The album' } : null, browseIdOf: (x) => x.id, offline: false, MainList: { there: null }, SpotifyRest: { on: false }, SongRadio: { wanted: () => false },
    stored: () => true, $: () => ({ checked: true }), dropStarting() {}, setTimeout: () => 0, lengthIn: () => 200, send: (type, n, text) => sent.push([type, JSON.parse(text).q]),
  };
  const asked = vm.runInNewContext(`let spotifyAsk = null, spotifyAskTurn = 0; const KINDS = /x^/, artistOfItem = (i) => i.subtitle, spotifyWords = (t, a) => [t + ' ' + a];
    ${cut(app, 'const songOfAlbum =', 'const coreTitleWords')}\nspotifyFirst(item, { watchEndpoint: { videoId: 'v' } });`, Object.assign(context, { item: { title: 'Paper Boats', subtitle: 'Demo Band', ...item } }));
  return [asked, sent];
}
test('a song of an album is asked for on Spotify, also when YouTube Music plays its video; a video anywhere else is not', () => {
  const yes = [true, [['spotifyFind', 'Paper Boats Demo Band']]], no = [false, []], eq = (a, b) => assert.equal(JSON.stringify(a), JSON.stringify(b));
  eq(clicked({}), yes);
  eq(clicked({ isVideo: true }, { current: 'detail', page: 'MPREb_x' }), yes);
  eq(clicked({ isVideo: true }, { current: 'detail', page: 'VLPLx' }), no);
  eq(clicked({ isVideo: true }, { current: 'search', page: 'MPREb_x' }), no);
  eq(clicked({ isVideo: true }), no);
});
