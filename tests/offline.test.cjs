// Home and the playlists after the internet was away, and after YouTube Music didn't answer (ui/app.js). A made-up page
// stands in. Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop/ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const cut = (from, to) => { const a = app.indexOf(from), b = app.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return app.slice(a, b); };

function page({ listen = null, homeLoaded = true } = {}) {
  const did = [], timers = [];
  const context = {
    did, homeLoaded, whenBack: null, showLoadFailed() {}, homeYt: { loaded: true, listen, shelves: new Map() }, current: 'search', Downloads: { hasAny: () => false }, Lists: { ask: async () => ({ ok: true }) },
    $: () => ({ hidden: false, addEventListener() {} }), renderHomeLocal() {}, renderHomeRows() {}, SpLists: { render() {} }, SpPage: { refresh() {} }, refreshHomeSpotify() {}, showView() {},
    setTimeout: (fn, ms) => timers.push([ms, fn]), clearInterval() {}, setInterval: () => 1, pending: new Map(),
    loadHome: () => did.push('home'), loadRailLists: () => did.push('lists'), send: (cmd, v, text) => did.push(cmd + ' ' + text),
  };
  vm.runInNewContext(`${cut('function applyData(m)', '  const req = pending.get')}}
${cut('const OFFLINE_CHECK_MS', "\n$('offlinePill')")}
${cut(app.includes('const HOME_AGAIN_MS') ? 'const HOME_AGAIN_MS' : 'function homeYtFailed(', 'function renderHome(')}
Object.assign(globalThis, { applyData, homeYtFailed });`, context);
  const run = () => { while (timers.length) timers.shift()[1](); };
  return { context, did, timers, run };
}

test('back online, Home and the playlists come, whatever was the first to answer', () => {
  const p = page();
  p.context.applyData({ ok: false, offline: true });
  p.context.applyData({ ok: true, reqId: 5 }); // a search
  p.run();
  assert.deepEqual(p.did, ['home', 'lists']);
});
test('back online, a page that couldn\'t come is fetched again, once', () => {
  const p = page();
  p.context.applyData({ ok: false, offline: true });
  p.context.whenBack = () => p.did.push('page');
  p.context.applyData({ ok: true, reqId: 5 });
  assert.deepEqual([p.did[0], p.context.whenBack], ['page', null]);
});
test('a Home that is there stays as it is', () => {
  const p = page({ listen: {} });
  p.context.applyData({ ok: false, offline: true });
  p.context.applyData({ ok: true, reqId: 5 });
  p.run();
  assert.deepEqual(p.did, ['lists']);
});
test('nothing is asked for before anybody signed in', () => {
  const p = page({ homeLoaded: false });
  p.context.applyData({ ok: false, offline: true });
  p.context.applyData({ ok: true, reqId: 5 });
  p.run();
  assert.deepEqual(p.did, []);
});
test('Home is asked for again when YouTube Music did not answer, three times at most, and that is noted', () => {
  const p = page(), waits = [];
  for (let i = 0; i < 5; i++) { p.context.homeYtFailed({ ok: false, error: 'Error' }); if (p.timers.length) waits.push(p.timers[0][0]); p.run(); }
  assert.deepEqual(waits, [5000, 30000, 120000]);
  assert.deepEqual(p.did, ['home', 'home', 'uiProblem home not loaded from YouTube Music, 3 times: Error', 'home']);
});
test('without internet it waits for the internet instead', () => {
  const p = page();
  p.context.homeYtFailed({ ok: false, offline: true });
  assert.equal(p.timers.length, 0);
});

test('after signing in, or signing in with another account, Home and the playlists are that account’s', () => {
  const did = [];
  const see = vm.runInNewContext(`let homeLoaded = false, libraryLoaded = false, current = 'home';\n${cut('function loadOnceSignedIn', '\n}')}\n}\nloadOnceSignedIn`, { loadHome: () => did.push('home'), loadRailLists: () => did.push('lists') });
  see({ signedIn: true }); see({ signedIn: true }); // (a new PC: said for a moment before the page knows)
  see({ signedIn: false }); see({ signedIn: false, source: 'spotify' });
  // (Without an account: YouTube Music's own Home, once, and no playlists.)
  see({ signedIn: false });
  assert.deepEqual(did, ['home', 'lists', 'home']);
  see({ signedIn: true });
  assert.deepEqual(did, ['home', 'lists', 'home', 'home', 'lists']);
  see({ signedIn: false, source: 'spotify' }); see({ signedIn: true, source: 'spotify' }); // (Spotify's sign-in is another thing)
  assert.equal(did.length, 5);
});
