// What telnes asked for and never heard back from (ui/app.js, ui/stats.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (p) => fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop/ui', p), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), stats = read('stats.js');
const cut = (src, from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a + 1); assert.ok(a >= 0 && b > a, from); return src.slice(a, b); };

test('a change to a playlist that is never answered ends as one that failed, and is noted', async () => {
  const timers = [], sent = [], changed = [];
  const c = vm.createContext({ setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; }, clearTimeout: (n) => { timers[n - 1].off = true; }, send: (...a) => sent.push(a), Lists: { changed: (q) => changed.push(q.kind) } });
  const { act, pending } = vm.runInContext(`${cut(app, 'let nextAct = 1;', '\n}')}\n}\n({ act, pending: pendingActs })`, c);
  const lost = act({ kind: 'add', playlistId: 'PL1', videoId: 'v' });
  assert.ok(timers.length && timers[0].ms >= 45000, 'a limit');
  timers[0].f();
  assert.equal((await lost).ok, false);
  assert.deepEqual(sent.map((a) => a[2]).pop(), 'youtube music never answered: add');
  if (pending.get(1)) pending.get(1)({ ok: true }); // (answered late: the playlist kept is out of date all the same)
  assert.deepEqual(changed, ['add']);
  const fine = act({ kind: 'add' });
  pending.get(2)({ ok: true });
  assert.equal((await fine).ok, true);
  assert.equal(timers[1].off, true);
});

test('an artist without an answer is asked for a picture again; one without a picture is not', async () => {
  const kept = {}, asked = [];
  let answer = { ok: false };
  const c = vm.createContext({ localStorage: { getItem: (k) => kept[k] || null, setItem: (k, v) => { kept[k] = v; } }, safeArt: (x) => x || '', setCover() {},
    fetchData: async (q) => { asked.push(q.browseId); return answer; } });
  const fetchArtistPics = vm.runInContext(`${stats.slice(0, stats.indexOf('// What you listened to, counted here'))}\nfetchArtistPics`, c);
  const top = [{ browseId: 'UC1' }], list = { isConnected: false, children: [] };
  await fetchArtistPics(top, list); await fetchArtistPics(top, list);
  assert.equal(asked.length, 2);
  answer = { ok: true, header: {} };
  await fetchArtistPics(top, list); await fetchArtistPics(top, list);
  assert.equal(asked.length, 3);
});
