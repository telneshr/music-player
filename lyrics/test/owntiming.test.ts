/* Word timing tapped along here: the timing-only file, and the tapping. All lines are made up. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTiming, formatTiming, parseTiming, textCheck, textLines, wordsOf, type OwnTiming } from '../src/owntiming.ts';
import { MemoryStorage } from '../src/cache.ts';
import { LyricsEngine } from '../src/engine.ts';
import { hasWordTiming } from '../src/record.ts';
import { parseLyricsfile } from '../src/parse.ts';
import { fakeResponse } from '../demo/fake-lrclib.ts';
import type { FetchLike } from '../src/lrclib.ts';
import type { LrcRecord } from '../src/types.ts';

const upload: LrcRecord = {
  id: 123456, trackName: 'Paper Boats', artistName: 'Demo Band', duration: 30,
  syncedLyrics: '[00:02.00]Paper boats on the river\n[00:05.00][Chorus]\n[00:06.00]drift  away\n[00:09.00]',
  plainLyrics: 'Paper boats on the river\n[Chorus]\ndrift away',
};
const timing = (o: Partial<OwnTiming> = {}): OwnTiming => ({
  song: 'Paper Boats', artist: 'Demo Band', length: 30, lrclib: 123456, check: textCheck(textLines(upload)),
  lines: [{ starts: [2, 2.4, 2.9, 3.1, 3.4], end: 4.5 }, null, { starts: [6, 6.6], end: null }], ...o,
});

test('the text: the upload\'s lines without times or empty lines; words are what\'s between spaces', () => {
  assert.deepEqual(textLines(upload), ['Paper boats on the river', '[Chorus]', 'drift away']);
  assert.deepEqual(wordsOf('drift away'), ['drift ', 'away']);
  assert.equal(textCheck(textLines(upload)), textCheck(['Paper boats on the river', '[Chorus]', 'drift away']));
  assert.notEqual(textCheck(['Paper boats']), textCheck(['Paper boat']));
});

test('a timing file has numbers and the upload it belongs to, and no words', () => {
  const text = formatTiming(timing());
  assert.equal(text, [
    'telnes timing 1', 'song: Paper Boats', 'artist: Demo Band', 'length: 30.00', 'text: lrclib 123456', 'check: ' + textCheck(textLines(upload)),
    'L1 2.00 2.40 2.90 3.10 3.40 | 4.50', 'L2 -', 'L3 6.00 6.60', ''].join('\n'));
  for (const w of ['boats', 'river', 'drift', 'Chorus']) assert.equal(text.includes(w), false);
  assert.deepEqual(parseTiming(text), timing());
});

test('files that aren\'t timing files, or whose times go backwards, are refused', () => {
  assert.equal(parseTiming('hello'), null);
  assert.equal(parseTiming(formatTiming(timing()).replace('text: lrclib 123456', 'text: elsewhere 1')), null);
  assert.equal(parseTiming(formatTiming(timing()).replace('L3 6.00', 'L3 1.00')), null);
  assert.equal(parseTiming(formatTiming(timing()).replace('L3', 'L4')), null);
});

test('the timing on the upload\'s words: word by word, headings left out', () => {
  const r = applyTiming(upload, timing())!;
  assert.equal(r.mine, 123456);
  assert.equal(hasWordTiming(r), true);
  const lines = parseLyricsfile(r.lyricsfile!)!.lines;
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[0].words!.map((w) => [w.t, w.end]), [[2, 2.4], [2.4, 2.9], [2.9, 3.1], [3.1, 3.4], [3.4, 4.5]]);
  // No end marked: the last word lasts until the next line, at most a few seconds.
  assert.deepEqual(lines[1].words!.map((w) => [w.t, w.end]), [[6, 6.6], [6.6, 10.6]]);
});

test('a changed text: still used when every line has as many words, not otherwise', () => {
  const fixed = { ...upload, syncedLyrics: upload.syncedLyrics!.replace('river', 'rivers') };
  assert.ok(applyTiming(fixed, timing()));
  const longer = { ...upload, syncedLyrics: upload.syncedLyrics!.replace('the river', 'the wide river') };
  assert.equal(applyTiming(longer, timing()), null);
  const moreLines = { ...upload, syncedLyrics: upload.syncedLyrics + '\n[00:12.00]one more' };
  assert.equal(applyTiming(moreLines, timing()), null);
});

/* ---------- tapping along ---------- */

const until = async (cond: () => boolean) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > 4000) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); } };
function engine(storage = new MemoryStorage()) {
  const fetch = (async (url: string) => {
    if (url.includes('lrclib')) return fakeResponse({ status: 200, body: url.includes('/search') ? [upload] : upload });
    return fakeResponse({ status: 404, body: {} });
  }) as unknown as FetchLike;
  return new LyricsEngine({ fetch, storage, debounceMs: 0, durationWaitMs: 0 });
}
const song = { title: 'Paper Boats', artist: 'Demo Band', album: '', duration: 30, videoId: 'abcdefghijk' };

test('tapping each word, skipping a heading, undoing, and saving', async () => {
  const storage = new MemoryStorage();
  const e = engine(storage);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  assert.equal(e.canTimeWords(), true);
  assert.equal(e.startTiming(), 0);
  assert.equal(e.timingProgress().total, 8);
  for (const t of [2, 2.4, 2.9, 3.1]) assert.equal(e.tapWord(t), '');
  assert.match(e.tapEnd(3.2), /once all its words/); // mid-line: not an end
  assert.match(e.tapWord(3.0), /before/); // earlier than the last tap
  assert.equal(e.tapWord(3.4), '');
  assert.equal(e.tapEnd(4.5), '');
  e.skipLine();
  assert.equal(e.timing!.line, 2);
  e.tapWord(6);
  assert.equal(e.undoTap(), 2.5); // back a little before the last tap kept (the line's end), to tap again
  assert.equal(e.timing!.line, 2);
  e.tapWord(6.1);
  assert.equal(e.timingDone(), false);
  e.tapWord(6.6);
  assert.equal(e.timingDone(), true);
  assert.equal(e.saveTiming(), true);
  assert.equal(e.timing, null);
  assert.equal(e.model.mine, 123456);
  assert.equal(e.model.hasWords, true);
  const file = e.ownTimingFile()!;
  assert.equal(file.name, 'Demo Band - Paper Boats');
  assert.ok(file.text.includes('L3 6.10 6.60'));

  // Played again: the timing shows straight away, before any source.
  const again = engine(storage);
  again.setTrack(song);
  await until(() => again.model.kind === 'synced');
  assert.equal(again.model.mine, 123456);

  // Deleted: the song is looked up as usual.
  again.deleteOwnTiming();
  await until(() => again.model.kind === 'synced');
  assert.equal(again.model.mine, undefined);
  assert.equal(again.ownTimingFile(), null);
});

test('a new song stops the tapping', async () => {
  const e = engine();
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  e.startTiming();
  e.tapWord(2);
  e.setTrack({ ...song, title: 'Stone Bridges' });
  assert.equal(e.timing, null);
});

test('words timed here are kept when the store makes room', async () => {
  const storage = new MemoryStorage();
  const e = engine(storage);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  e.startTiming();
  for (const t of [2, 2.4, 2.9, 3.1, 3.4]) e.tapWord(t);
  e.skipLine();
  for (const t of [6, 6.6]) e.tapWord(t);
  assert.equal(e.saveTiming(), true);
  e.store.prune(0.0001);
  assert.ok(e.ownTimingFile());
});
