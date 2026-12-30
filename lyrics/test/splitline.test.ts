/* A line too long, cut in two in the box for the lyrics (or lines joined): every word keeps its time. All lines are made up. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { carryTiming, LyricsEngine } from '../src/engine.ts';
import { MemoryStorage } from '../src/cache.ts';
import { fakeResponse } from '../demo/fake-lrclib.ts';
import type { FetchLike } from '../src/lrclib.ts';
import type { LrcRecord } from '../src/types.ts';

const w = (t: number | null, end: number | null = null) => ({ t, end });
const old = ['Paper boats on the river drift away', '[Chorus]', 'the boats are gone'];
const timed = [[w(2), w(2.5), w(3), w(3.2), w(3.5, 4), w(5), w(5.5, 6.5)], null, [w(10), w(10.4), w(10.9), w(11.2, 12)]];

test('a line cut in two: both halves keep their words’ times, wherever it is cut', () => {
  const ws = old[0].split(' ');
  for (let c = 1; c < ws.length; c++) {
    assert.deepEqual(carryTiming(old, timed, [ws.slice(0, c).join(' '), ws.slice(c).join(' '), ...old.slice(1)]),
      [timed[0]!.slice(0, c), timed[0]!.slice(c), null, timed[2]], 'after word ' + c);
  }
  // In three, with a comma and a capital put right on the way.
  assert.deepEqual(carryTiming(old, timed, ['Paper boats,', 'On the river', 'drift away', ...old.slice(1)]),
    [timed[0]!.slice(0, 2), timed[0]!.slice(2, 5), timed[0]!.slice(5), null, timed[2]]);
});

test('joined again, or cut elsewhere: the same times; a word changed as well loses only its own', () => {
  const two = ['Paper boats on the river', 'drift away', ...old.slice(1)], t2 = [timed[0]!.slice(0, 5), timed[0]!.slice(5), null, timed[2]];
  assert.deepEqual(carryTiming(two, t2, old), timed);
  assert.deepEqual(carryTiming(two, t2, ['Paper boats on', 'the river drift away', ...old.slice(1)]), [timed[0]!.slice(0, 3), timed[0]!.slice(3), null, timed[2]]);
  assert.deepEqual(carryTiming(old, timed, ['Paper ships on the river', 'drift away', ...old.slice(1)]),
    [[w(2), w(null), ...timed[0]!.slice(2, 5)], timed[0]!.slice(5), null, timed[2]]);
});

test('lines that come again, and lines left alone, keep their own times', () => {
  const ls = ['la la', 'la la la la', 'la la'], ts = [[w(1), w(2)], [w(3), w(4), w(5), w(6)], [w(7), w(8)]];
  assert.deepEqual(carryTiming(ls, ts, ls), ts);
  assert.deepEqual(carryTiming(ls, ts, ['la la', 'la la', 'la la', 'la la']), [ts[0], ts[1].slice(0, 2), ts[1].slice(2), ts[2]]);
});

const upload: LrcRecord = {
  id: 123456, trackName: 'Paper Boats', artistName: 'Demo Band', duration: 30, plainLyrics: old.join('\n'),
  syncedLyrics: '[00:02.00]Paper boats on the river drift away\n[00:09.00][Chorus]\n[00:10.00]the boats are gone\n[00:12.00]',
};
const until = async (cond: () => boolean) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > 4000) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); } };
const fetch = (async (url: string) => (url.includes('lrclib') ? fakeResponse({ status: 200, body: url.includes('/search') ? [upload] : upload }) : fakeResponse({ status: 404, body: {} }))) as unknown as FetchLike;
async function playing(storage = new MemoryStorage(), up = upload) {
  const f = up === upload ? fetch : (async (url: string) => (url.includes('lrclib') ? fakeResponse({ status: 200, body: url.includes('/search') ? [up] : up }) : fakeResponse({ status: 404, body: {} }))) as unknown as FetchLike;
  const e = new LyricsEngine({ fetch: f, storage, debounceMs: 0, durationWaitMs: 0 });
  e.setTrack({ title: 'Paper Boats', artist: 'Demo Band', album: '', duration: 30, videoId: 'abcdefghijk' });
  await until(() => e.model.kind === 'synced');
  return e;
}
const item = (e: LyricsEngine, text: string) => e.model.items.findIndex((x) => !x.gap && x.text === text);
const times = (e: LyricsEngine, text: string) => e.model.items[item(e, text)].words!.map((x) => x.t);
const cut = (e: LyricsEngine) => e.saveYourWords(e.yourWordsDraft().replace('river drift', 'river\ndrift'));

test('Enter in a line the AI timed: two lines, timed by word, the mark, the singer and the hand fix kept', async () => {
  const storage = new MemoryStorage(), e = await playing(storage), req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, req.lines.map((_, i) => (timed[i] || []).map((x) => x.t)), req.lines.map((_, i) => (timed[i] ? timed[i]!.map((x) => x.end) : null))), true);
  const i = item(e, old[0]), lt = e.lineTiming(i)!;
  assert.equal(e.setLineTiming(i, lt.t.map((t) => (t === 2 ? 2.1 : t)), lt.end), true);
  assert.equal(e.setSpeaker([item(e, old[0])], 'v2'), true);
  assert.equal(e.setMusicPart(item(e, old[0]), true), true);
  e.checkLocalSync(true);
  assert.equal(cut(e), true);
  for (const x of [e, await playing(storage)]) { // (and played again)
    assert.deepEqual(times(x, 'Paper boats on the river'), [2.1, 2.5, 3, 3.2, 3.5]);
    assert.deepEqual(times(x, 'drift away'), [5, 5.5]);
    assert.deepEqual(times(x, 'the boats are gone'), [10, 10.4, 10.9, 11.2]);
    assert.deepEqual(x.localSync(), { checked: true });
    assert.deepEqual(x.placesSet([item(x, 'Paper boats on the river'), item(x, 'drift away')]), ['v2', 'v2']);
    assert.deepEqual([x.musicPartSet(item(x, 'Paper boats on the river')), x.musicPartSet(item(x, 'drift away'))], [false, true]);
  }
  assert.match(e.yourWordsText(), /\n\[00:05\.00\]drift away\n/);
  // A word changed: no longer what the person said is right.
  assert.equal(e.saveYourWords(e.yourWordsText().replace('gone', 'lost')), true);
  assert.deepEqual(e.localSync(), { checked: false });
  assert.deepEqual(times(e, 'drift away'), [5, 5.5]);
  // The word timing deleted: the second half still shows, from its first word's time.
  e.deleteYourTiming();
  assert.equal(e.model.items[item(e, 'drift away')].t, 5);
});

test('a line fixed by hand and then cut stays fixed when the AI times the song again', async () => {
  const e = await playing();
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, req.lines.map((_, i) => (timed[i] || []).map((x) => x.t))), true);
  const i = item(e, old[0]), lt = e.lineTiming(i)!;
  assert.equal(e.setLineTiming(i, lt.t.map((t) => (t === 2 ? 2.1 : t)), lt.end), true);
  assert.equal(cut(e), true);
  // The AI times it all again: the two halves of the line fixed by hand stay as they were.
  const again = e.aiRequest()!;
  e.saveAiTiming(again.key, again.lines.map((l) => l.words.map((_, k) => 20 + k)));
  assert.deepEqual(times(e, 'Paper boats on the river'), [2.1, 2.5, 3, 3.2, 3.5]);
  assert.deepEqual(times(e, 'drift away'), [5, 5.5]);
});

test('lyrics timed by line only: the second half shows too, a little after the first', async () => {
  const e = await playing();
  assert.equal(cut(e), true);
  const a = e.model.items[item(e, 'Paper boats on the river')], b = e.model.items[item(e, 'drift away')];
  assert.equal(a.t, 2);
  assert.ok(b && b.t > 3 && b.t < 6, String(b && b.t));
  // The guessed time isn't sent to LRCLIB: the words go without times, until the line is really timed.
  assert.deepEqual([e.uploadDraft()!.timing, e.uploadDraft()!.lines], ['none', null]);
  assert.equal(e.saveYourWords(e.yourWordsText().replace('gone', 'lost')), true); // (still a guess)
  assert.equal(e.uploadDraft()!.timing, 'none');
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, req.lines.map((l, i) => l.words.map((_, k) => 2 + i * 3 + k * 0.4))), true);
  assert.equal(e.uploadDraft()!.timing, 'word');
  e.deleteYourTiming();
  assert.equal(e.uploadDraft()!.timing, 'none');
  assert.equal(e.saveYourWords(e.yourWordsText().replace(/\[[\d:.]+\]drift/, '[00:05.00]drift')), true); // (now the person's)
  assert.equal(e.uploadDraft()!.timing, 'line');
});

test('joined again in the box: the time left in the middle goes, and all is as it was', async () => {
  const e = await playing(), req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, req.lines.map((_, i) => (timed[i] || []).map((x) => x.t))), true);
  e.checkLocalSync(true);
  assert.equal(cut(e), true);
  assert.match(e.yourWordsText(), /river\n\[00:05\.00\]drift/);
  assert.equal(e.saveYourWords(e.yourWordsText().replace('river\n[', 'river[')), true);
  assert.equal(e.yourWordsText().includes('river drift away'), true);
  assert.deepEqual(times(e, old[0]), [2, 2.5, 3, 3.2, 3.5, 5, 5.5]);
  assert.deepEqual(e.localSync(), { checked: true });
});

test('words timed all by hand: a line cut in two keeps them, and the AI leaves them alone', async () => {
  const e = await playing(), key = e.aiRequest()!.key;
  assert.equal(e.startTiming(), true);
  timed[0]!.forEach((x, k) => { e.pickLine(0); e.pickWord(0, k); e.markStart(x.t!); });
  assert.equal(e.saveTiming(), true);
  assert.equal(e.ownTimingMade(key), 'hand');
  const all = times(e, old[0]);
  assert.equal(cut(e), true);
  assert.deepEqual([...times(e, 'Paper boats on the river'), ...times(e, 'drift away')], all);
  const again = e.aiRequest();
  if (again) e.saveAiTiming(again.key, again.lines.map((l) => l.words.map((_, k) => 20 + k)));
  assert.deepEqual([...times(e, 'Paper boats on the river'), ...times(e, 'drift away')], all);
});

test('a line that comes again: cutting the first leaves the second without the first’s singer or music', async () => {
  const twice = { ...upload, plainLyrics: '', syncedLyrics: '[00:02.00]Paper boats on the river drift away\n[00:10.00]Paper boats on the river drift away\n[00:18.00]the boats are gone' };
  const e = await playing(new MemoryStorage(), twice), req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, req.lines.map((l, i) => l.words.map((_, k) => 2 + i * 8 + k * 0.5))), true);
  assert.equal(e.setSpeaker([item(e, old[0])], 'v2'), true);
  assert.equal(e.setMusicPart(item(e, old[0]), true), true);
  assert.equal(cut(e), true); // (the first)
  const second = item(e, old[0]);
  assert.deepEqual(e.placesSet([item(e, 'Paper boats on the river'), item(e, 'drift away'), second]), ['v2', 'v2', undefined]);
  assert.deepEqual([e.musicPartSet(item(e, 'drift away')), e.musicPartSet(second)], [true, false]);
});
