// "Time the words with AI" on lyrics other than LRCLIB's, in ui/app.js: what goes to the app, the way through YouTube
// Music for a Spotify song, and what's said of the answer. Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop/ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const cut = (a, b) => { const i = app.indexOf(a), j = app.indexOf(b, i); assert.ok(i >= 0 && j > i, a); return app.slice(i, j); };
const code = cut('const aiAskedFor = new Set();', '// The Better Lyrics API answers apps');

const REQ = { key: 'band|song', length: 180, text: 'aaaa', copy: true, lines: [{ t: 5, words: ['one', 'two'] }] };
function page(engine = {}, state = { id: 'vid', title: 'Song', source: 'youtube' }) {
  const sent = [], toasts = [], aiKeys = new Map();
  const api = { engine: { key: REQ.key, ...engine }, view: { toast: (t) => toasts.push(t) } };
  const c = { state, settings: { aiModel: 'mms' }, resuming: false, lastSong: null, lastStateSeen: { ...state, pos: 60 }, twinSearchFailed: false, aiKeys, twins: new Map(), lyricsTrack: null,
    lyricsApi: () => api, toast: (t) => toasts.push(t), send: (...a) => sent.push(a), showAiChip() {}, setInterval() {}, keptHere: () => false, $: () => ({ checked: true }),
    youTubeTwin: async () => ({ id: 'twin', endpoint: { watchEndpoint: { videoId: 'twin' } } }) };
  const f = vm.runInNewContext(`${code}; ({ askAi, aiSwitchCheck, aiAutoCheck, onAiMessage, on: () => aiSwitch })`, c);
  return { ...f, c, sent, toasts, aiKeys, asked: () => sent.filter((s) => s[0] === 'aiTime').map((s) => JSON.parse(s[2])) };
}

test('a copy is made of the whole song, so it plays from its start; LRCLIB\'s lyrics go on where they are', () => {
  const p = page();
  p.askAi(REQ, false);
  assert.equal(p.asked()[0].text, 'aaaa');
  assert.deepEqual(p.sent.at(-1), ['seek', 0]);
  const q = page();
  q.askAi({ ...REQ, copy: undefined }, false);
  assert.deepEqual(q.sent.map((s) => s[0]), ['aiTime']);
});
test('from Spotify: the words asked for there are the ones timed, whatever YouTube Music shows, and kept for that song', async () => {
  const p = page({ aiCopies: () => true, aiRequest: () => assert.fail('asked anew') }, { id: 'sp', title: 'Song', source: 'spotify' });
  p.askAi(REQ, false);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(p.aiKeys.get('twin'), REQ.key);
  Object.assign(p.c.state, { id: 'twin', source: 'youtube' });
  const s = (pos) => { p.c.lastStateSeen = { id: 'twin', source: 'youtube', playing: true, pos, dur: 181 }; p.aiSwitchCheck(p.c.lastStateSeen); };
  s(1.5); s(0.2);
  assert.deepEqual(p.asked().map((r) => [r.video, r.key, r.text, r.length]), [['twin', REQ.key, 'aaaa', 181]]);
});
test('from Spotify with LRCLIB\'s lyrics: another source\'s shown on YouTube Music aren\'t copied unasked', async () => {
  let other = true;
  const p = page({ aiCopies: () => other, aiRequest: () => ({ ...REQ, copy: undefined }) }, { id: 'sp', title: 'Song', source: 'spotify' });
  p.askAi({ ...REQ, copy: undefined }, false);
  await new Promise((r) => setTimeout(r, 0));
  Object.assign(p.c.state, { id: 'twin', source: 'youtube' });
  const s = { id: 'twin', source: 'youtube', playing: true, pos: 60, dur: 181 };
  p.aiSwitchCheck(s); p.aiSwitchCheck(s);
  assert.equal(p.asked().length, 0);
  other = false;
  p.aiSwitchCheck(s);
  assert.equal(p.asked().length, 1);
});
test('on the way from Spotify, the automatic timing doesn\'t ask for other words of the song first', async () => {
  let asks = 0;
  const p = page({ aiWanted: () => true, aiRequest: () => (asks++, { ...REQ, text: 'cccc', copy: undefined }) }, { id: 'sp', title: 'Song', source: 'spotify' });
  Object.assign(p.c.settings, { aiDev: true, aiAuto: true });
  p.askAi(REQ, false);
  await new Promise((r) => setTimeout(r, 0));
  Object.assign(p.c.state, { id: 'twin', source: 'youtube' });
  p.aiAutoCheck();
  assert.equal(asks, 0);
  for (const pos of [1.5, 0.2]) p.aiSwitchCheck({ id: 'twin', source: 'youtube', playing: true, pos, dur: 181 });
  p.aiAutoCheck(); // (asked for by now)
  assert.deepEqual([asks, p.asked().map((r) => r.text)], [0, ['aaaa']]);
});
test('what is said: only part heard, other lyrics picked meanwhile, and nothing for words no longer asked for', () => {
  const answer = (over) => ({ type: 'aiTimed', key: REQ.key, text: 'aaaa', auto: false, partly: false, starts: [], ends: [], letters: [], ...over });
  let got = null;
  const engine = { aiOutdated: (k, text) => text !== 'aaaa', saveAiTiming: (k, a, b, c, of) => { got = of; return !of.partly; }, aiKeptAside: () => false };
  const p = page(engine);
  p.askAi(REQ, false);
  p.onAiMessage(answer({ text: 'bbbb' }));
  assert.deepEqual([got, p.toasts], [null, []]);
  p.onAiMessage(answer({ partly: true }));
  assert.equal(got.partly, true);
  assert.match(p.toasts.pop(), /^Only part of the song was heard, so its lyrics stay as they were\./);
  p.onAiMessage({ type: 'aiStatus', key: REQ.key, state: 'partly', auto: false });
  assert.match(p.toasts.pop(), /stay as they were/);
  p.onAiMessage(answer());
  assert.equal(p.toasts.pop(), 'Words timed by AI for “Song”. They show now.');
  const q = page({ ...engine, aiKeptAside: () => true });
  q.askAi(REQ, false);
  q.onAiMessage(answer());
  assert.match(q.toasts.pop(), /You picked other lyrics meanwhile, so those stay/);
});
