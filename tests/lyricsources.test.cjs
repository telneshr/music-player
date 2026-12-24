// A lyrics source that refuses or doesn't answer is noted once, by its name only (ui/app.js, noteSource).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop/ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const cut = (from, to) => { const a = app.indexOf(from), b = app.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return app.slice(a, b); };

function page(o = {}) {
  const notes = [];
  const c = vm.createContext({ URL, location: { href: 'https://telnes.app/' }, navigator: { onLine: true }, offline: false, send: (cmd, n, text) => notes.push(cmd + ' ' + text), ...o });
  return { notes, noteSource: vm.runInContext(`${cut('const sourcesNoted = ', '// Sets up the lyrics view once')}\nnoteSource`, c) };
}
const answers = (status) => async () => ({ status });

test('a refusal is noted once per source, without the song', async () => {
  const p = page();
  const ask = p.noteSource(answers(403));
  assert.equal((await ask('https://unison.example/lyrics?song=Hello&artist=Adele')).status, 403); // (and handed on as it is)
  await ask('https://unison.example/lyrics?song=Other');
  await p.noteSource(answers(503), 'betterlyrics')('?s=Hello');
  assert.deepEqual(p.notes, ['uiProblem lyrics source unison.example: HTTP 403', 'uiProblem lyrics source betterlyrics: HTTP 503']);
});
test('"hasn\'t got the song" is no problem', async () => {
  const p = page();
  await p.noteSource(answers(404))('https://a.example/x'); await p.noteSource(answers(200))('https://a.example/x'); await p.noteSource(answers(401), 'betterlyrics')('?s=x');
  assert.deepEqual(p.notes, []);
});
test('no answer is noted, but not when another song came or the internet is away; the error goes on', async () => {
  const fails = async () => { throw new TypeError('Failed to fetch'); };
  let p = page();
  await assert.rejects(p.noteSource(fails)('https://a.example/x', { signal: { aborted: true } }));
  assert.deepEqual(p.notes, []);
  await assert.rejects(p.noteSource(fails)('https://a.example/x', { signal: { aborted: false } }), /Failed to fetch/);
  assert.deepEqual(p.notes, ['uiProblem lyrics source a.example: no answer, TypeError']);
  p = page({ offline: true });
  await assert.rejects(p.noteSource(fails)('https://a.example/x'));
  assert.deepEqual(p.notes, []);
});
test('no answer the app hands on as status 0, and a source stopped after its seconds, are noted too', async () => {
  const p = page();
  await p.noteSource(answers(0), 'lrc.red')('https://lrc.red/x');
  assert.deepEqual(p.notes, ['uiProblem lyrics source lrc.red: no answer']);
  let now = 0;
  const slow = page({ Date: { now: () => now } }), stopped = { signal: { aborted: false } };
  const waits = async () => { now += 6000; stopped.signal.aborted = true; throw new DOMException('Aborted', 'AbortError'); };
  await assert.rejects(slow.noteSource(waits)('https://a.example/x', stopped));
  assert.deepEqual(slow.notes, ['uiProblem lyrics source a.example: no answer, AbortError']);
  const away = page({ offline: true });
  await away.noteSource(answers(0), 'lrc.red')('https://lrc.red/x');
  assert.deepEqual(away.notes, []);
});
test('every place the lyrics ask goes through it', () => {
  assert.match(app, /lyricsFrame\.contentWindow\.fetch = noteSource\(/);
  assert.match(app, /betterApi\.useFetch\(noteSource\(askBetterLyrics, 'betterlyrics'\)\)/);
  assert.match(app, /lrcRed\.useFetch\(noteSource\(askLrcRed, 'lrc\.red'\)\)/);
});
