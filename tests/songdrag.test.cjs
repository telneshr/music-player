// Songs found in Search: their right-click menu, and dragging them into Up next (ui/search.js, songmenu.js,
// songdrag.js, and where the player puts them: bridge/player-bridge.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop', f), 'utf8').replace(/\r\n/g, '\n');
const cut = (code, start, end) => { const a = code.indexOf(start); assert.ok(a >= 0, start); return code.slice(a, code.indexOf(end, a) + end.length); };

test('a dragged song goes before the song it was let go above, wherever that is by now', () => {
  const bridge = read('bridge/player-bridge.js');
  const place = vm.runInNewContext(`${cut(bridge, '  function addPlace(', '\n  }\n')}; addPlace`);
  const ids = ['a', 'b', 'c', 'd', 'b'];
  assert.equal(place({ before: { index: 2, id: 'c' } }, ids, 0), 2);
  assert.equal(place({ before: { index: 4, id: 'b' } }, ids, 0), 4, 'the same song twice: the nearest one');
  assert.equal(place({ before: { index: 1, id: 'b' } }, ids, 0), 1);
  assert.equal(place({ before: { index: 3, id: 'c' } }, ids, 1), 2, 'the queue moved on meanwhile');
  assert.equal(place({ before: { index: 1, id: 'b' } }, ids, 1), 4, 'never before the song playing');
  assert.equal(place({ before: { index: 2, id: 'gone' } }, ids, 0), 5);
  assert.equal(place({ before: { index: -1, id: '' } }, ids, 0), 5, 'let go at the end');
  assert.equal(place({ next: true }, ids, 1), 2, 'Play next as before');
  assert.equal(place({ next: false }, ids, 1), 5, 'Add to queue as before');
});

function menuPage({ source, twin = null, failed = false }) {
  const p = { said: [], acts: [], spotify: [], state: { source }, twinSearchFailed: failed, fmt: String, QUEUE_ANSWER_LIMIT_MS: 1000,
    setTimeout: () => 0, youTubeTwin: async (s) => { p.asked = s; return twin; }, act: async (q) => { p.acts.push(q); return { ok: true }; },
    toast: (t) => p.said.push(t), addToSpotifyQueue: (item, next) => p.spotify.push([item, next]) };
  vm.createContext(p);
  vm.runInContext(cut(read('ui/songmenu.js'), 'async function addToQueue(', 'const spotifySongEntries') .replace(/const spotifySongEntries$/, ''), p);
  return p;
}
const SONG = { id: 'sp:0123456789012345678901:Dark Horse', title: 'Dark Horse', artist: 'Katy Perry, Juicy J', dur: 215 };

test('a Spotify song goes in Spotify\'s queue while Spotify plays', async () => {
  const p = menuPage({ source: 'spotify' });
  await p.addSpotifySong(SONG, true);
  assert.equal(p.acts.length, 0);
  assert.equal(p.spotify[0][0].title, 'Dark Horse');
  assert.equal(p.spotify[0][0].artists[0].name, 'Katy Perry, Juicy J');
  assert.equal(p.spotify[0][1], true);
});
test('otherwise its twin goes in YouTube Music\'s, in its place', async () => {
  const p = menuPage({ source: 'youtube', twin: { id: 'abcdefghijk', title: 'Dark Horse' } });
  assert.equal(await p.addSpotifySong(SONG, false, { index: 3, id: 'x' }), true);
  assert.deepEqual(JSON.parse(JSON.stringify(p.acts)), [{ kind: 'queueAdd', next: false, videoId: 'abcdefghijk', before: { index: 3, id: 'x' } }]);
  assert.equal(p.asked.source, 'spotify');
});
test('no twin, and no answer, are said apart', async () => {
  const none = menuPage({ source: 'youtube' }), silent = menuPage({ source: 'youtube', failed: true });
  assert.equal(await none.addSpotifySong(SONG, false), false);
  assert.equal(await silent.addSpotifySong(SONG, false), false);
  assert.match(none.said.at(-1), /isn't on YouTube Music/);
  assert.match(silent.said.at(-1), /YouTube didn't answer/);
});

test('its new words have their Croatian', () => {
  const w = {}; w.window = w;
  const c = vm.createContext({ window: w, document: { documentElement: {}, addEventListener() {} }, MutationObserver: class { observe() {} takeRecords() { return []; } } });
  fs.readdirSync(path.join(__dirname, '../src/YTMusicDesktop/ui')).filter((f) => /^lang-hr.*\.js$/.test(f)).forEach((f) => vm.runInContext(read('ui/' + f), c));
  vm.runInContext(read('ui/i18n.js'), c);
  const I18N = w.I18N || vm.runInContext('I18N', c);
  I18N.setLang('hr');
  for (const s of ['Hold it over Playing to open Up next', 'Dark Horse isn\'t on YouTube Music, so it can\'t go in this queue.']) assert.notEqual(I18N.tr(s), s, s);
});
