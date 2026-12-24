// A song of Spotify's that Spotify can't start, and one picked after it (ui/app.js, bridge/spotify-bridge.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (p) => fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop', p), 'utf8').replace(/\r\n/g, '\n');
const app = read('ui/app.js'), bridge = read('bridge/spotify-bridge.js');
const cut = (src, from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a + 1); assert.ok(a >= 0 && b > a, from); return src.slice(a, b); };
const settle = () => new Promise((r) => setTimeout(r, 5));

// Spotify's page with a song that says it plays while nothing comes, from its row being pressed on.
test('a song that never starts is told about once', async () => {
  const posts = [], clicks = [];
  let now = 0;
  const button = { getAttribute: () => 'Play Hello', click: () => {} };
  const row = { querySelectorAll: () => [button], getAttribute: () => null, isConnected: true };
  const context = {
    post: (m) => posts.push(m), wait: async (ms) => { now += ms; context.tick(); }, performance: { now: () => now }, setTimeout: () => {},
    otherDevice: () => false, playsHere: () => false, playsElsewhere: () => true, claimHere: async () => false, click: (id) => clicks.push(id), songLength: () => 200, songId: (x) => 'sp:' + x,
    ms: { metadata: { title: 'Hello', artist: 'Adele', album: '' } }, barTitle: () => 'Hello', bar: () => ({ value: 0 }), albumRow: async () => ({ hit: { r: row, t: 'Hello', id: 'x' } }), seekHere: () => {},
    navigator: { mediaSession: { metadata: { title: 'Hello' } } }, tick: () => {},
  };
  const b = vm.runInNewContext(`${cut(bridge, '  let stuck = ', '  // ---------- Up next')}\n${cut(bridge, '  const core = (t)', '\n')}\n${cut(bridge, '  let playTurn = 0;', '  // ---------- a song of a playlist, played')}\n({ watchStuck, playTrack })`, vm.createContext(context));
  context.tick = b.watchStuck;
  await b.playTrack({ title: 'Hello' });
  for (let i = 0; i < 30; i++) { now += 1000; b.watchStuck(); }
  assert.deepEqual(posts.map((m) => [m.type, m.why]), [['played', 'notStarted']]);
  assert.ok(clicks.length); // (and the page doesn't go on pretending)
});

// Spotify's search page with nothing found, by the app's clock.
test('a search that finds nothing is told before the app gives up, so the second name is tried', async () => {
  const LIMIT = Number(/spotifyAsk\.timer = setTimeout\(\(\) => spotifyFallBack\(id\), (\d+)\)/.exec(app)[1]);
  const run = async (id) => {
    let now = 0, at = null;
    const context = { wait: async (ms) => { now += ms; }, post: () => { at = now; }, document: { querySelectorAll: () => [] }, location: { pathname: '/' }, history: { pushState: (a, b, p) => { context.location.pathname = p; } }, dispatchEvent: () => {}, PopStateEvent: class {}, timeIn: () => '', coverIn: () => '' };
    await vm.runInNewContext(`${cut(bridge, '  let findTurn = 0;', '  // A row')}\nfindTrack({ q: 'x', id: '${id}' })`, vm.createContext(context));
    return at;
  };
  assert.ok(await run('sf1') < LIMIT - 500);
  assert.ok(await run('sq1') > 9000); // (adding to the queue waits longer, so it may take its time)
});
