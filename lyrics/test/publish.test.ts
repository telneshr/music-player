/* Uploading to LRCLIB: what's offered, and what would go. All lines are made up. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage } from '../src/cache.ts';
import { LyricsEngine } from '../src/engine.ts';
import { parseLRC, parseLyricsfile } from '../src/parse.ts';
import { lrcOf, uploadBody } from '../src/publish.ts';
import { fakeResponse } from '../demo/fake-lrclib.ts';
import type { FetchLike } from '../src/lrclib.ts';
import type { LrcRecord } from '../src/types.ts';

const upload: LrcRecord = {
  id: 123456, trackName: 'Paper Boats', artistName: 'Demo Band', albumName: 'Rivers', duration: 30,
  syncedLyrics: '[00:02.00]Paper boats on the river\n[00:06.00]drift  away\n[00:09.00]',
  plainLyrics: 'Paper boats on the river\ndrift away',
};
const until = async (cond: () => boolean) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > 4000) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); } };
function engine(found: LrcRecord | null = upload) {
  const fetch = (async (url: string) => {
    if (url.includes('lrclib') && found) return fakeResponse({ status: 200, body: url.includes('/search') ? [found] : found });
    return fakeResponse({ status: 404, body: {} });
  }) as unknown as FetchLike;
  return new LyricsEngine({ fetch, storage: new MemoryStorage(), debounceMs: 0, durationWaitMs: 0 });
}
const song = { title: 'Paper Boats', artist: 'Demo Band', album: 'Rivers', duration: 30, videoId: 'abcdefghijk' };

test('LRC from timed lines, ending where the last line ends', () => {
  const text = lrcOf([{ t: 2, end: 4.5, text: 'Paper boats' }, { t: 65.25, end: 67, text: 'drift away ' }]);
  assert.equal(text, '[00:02.00]Paper boats\n[01:05.25]drift away\n[01:07.00]');
  assert.deepEqual(parseLRC(text).filter((l) => l.text).map((l) => l.t), [2, 65.25]);
});

test('only the person\'s own lyrics or timing are offered, never a source\'s', async () => {
  const e = engine();
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  assert.equal(e.uploadDraft(), null); // (LRCLIB's own lyrics)
  // Timed here (by the AI) over LRCLIB's lyrics: a new version of that upload, every line in it.
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, 2.9, 3.2, 3.6], [6.2, 6.7]], [[null, null, null, null, 4.4], [null, 7.3]]), true);
  const d = e.uploadDraft()!;
  assert.equal(d.update, true);
  assert.equal(d.timing, 'word');
  assert.deepEqual([d.trackName, d.artistName, d.albumName, d.duration], ['Paper Boats', 'Demo Band', 'Rivers', 30]);
  // A timing that misses a line isn't offered: it would replace LRCLIB's lyrics with fewer lines.
  const part = engine();
  part.setTrack(song);
  await until(() => part.model.kind === 'synced');
  const req2 = part.aiRequest()!;
  part.saveAiTiming(req2.key, [[2.1, 2.5, 2.9, 3.2, 3.6], null]);
  assert.equal(part.model.mine, 123456);
  assert.equal(part.uploadDraft() === null || part.uploadDraft()!.lines!.length === 2, true);
});

test('the person\'s lyrics, timed by the AI: a Lyricsfile with each word, that reads back the same', async () => {
  const e = engine(null);
  e.setTrack(song);
  await until(() => e.model.kind === 'none');
  e.saveYourWords('Paper boats on the river\ndrift "away"');
  let d = e.uploadDraft()!;
  assert.equal(d.timing, 'none');
  assert.equal(d.update, false);
  assert.equal(uploadBody(d, { trackName: ' Paper Boats ', artistName: 'Demo Band', albumName: '' }).syncedLyrics, null);
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, 2.9, 3.2, 3.6], [6.2, 6.7]], [[null, null, null, null, 4.4], [null, 7.3]]), true);
  d = e.uploadDraft()!;
  assert.equal(d.timing, 'word');
  // The timing left out: the words alone.
  const bare = uploadBody(d, { trackName: 'Paper Boats', artistName: 'Demo Band', albumName: '' }, false);
  assert.equal(bare.syncedLyrics, null);
  assert.equal(bare.lyricsfile, undefined);
  assert.equal(bare.plainLyrics, 'Paper boats on the river\ndrift "away"');
  const body = uploadBody(d, { trackName: ' Paper Boats ', artistName: 'Demo Band', albumName: 'Rivers' });
  assert.equal(body.trackName, 'Paper Boats');
  assert.equal(body.duration, 30);
  assert.equal(body.plainLyrics, 'Paper boats on the river\ndrift "away"');
  assert.match(body.lyricsfile!, /^version: "1\.0"\nmetadata:\n {2}title: "Paper Boats"\n/);
  const back = parseLyricsfile(body.lyricsfile!)!;
  assert.deepEqual(back.lines.map((l) => l.words!.map((w) => w.t)), [[2.1, 2.5, 2.9, 3.2, 3.6], [6.2, 6.7]]);
  assert.equal(back.lines[1].text, 'drift "away"');
  assert.equal(back.lines[0].words![4].end, 4.4);
  assert.equal(back.plain, 'Paper boats on the river\ndrift "away"');
  assert.deepEqual(parseLRC(body.syncedLyrics!).filter((l) => l.text).map((l) => l.t), [2.1, 6.2]);
});
