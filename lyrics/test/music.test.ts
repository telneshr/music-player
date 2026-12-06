/* Music parts put by hand: after a line, at the end of the song, taken away again, never doubled. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildItems, speakerKeys, MUSIC_END } from '../src/lyrics.ts';
import { LyricsEngine } from '../src/engine.ts';
import { MemoryStorage } from '../src/cache.ts';
import { fakeFetch } from '../demo/fake-lrclib.ts';
import { DEMO_SONGS } from '../demo/songs.ts';

const word = (t: number, end: number, text: string) => ({ t, end, text });
const lines = [
  { t: 2, end: 4, text: 'first made up line', words: [word(2, 3, 'first '), word(3, 4, 'made up line')] },
  { t: 7, end: 9, text: 'second made up line' },
  { t: 10, end: 11, text: 'third made up line' },
  { t: 11.5, end: 13, text: 'fourth made up line' },
];
const keys = speakerKeys(lines);
const gaps = (m: Record<string, boolean> | null) => buildItems(lines, 20, m).filter((x) => x.gap);

test('no music part is added without a choice', () => {
  assert.deepEqual(gaps(null), []);
});

test('a music part after a line runs from its last word to the next line', () => {
  const g = gaps({ [keys[0]]: true });
  assert.deepEqual(g.map((x) => [x.t, x.end]), [[4, 7]]);
  // The line it follows ends where the part starts, and the order is kept.
  const items = buildItems(lines, 20, { [keys[0]]: true });
  assert.deepEqual(items.map((x) => !!x.gap), [false, true, false, false, false]);
});

test('a music part is skipped when under 1.5 s', () => {
  assert.deepEqual(gaps({ [keys[2]]: true }), []); // 11 to 11.5
});

test('a music part at the end of the song runs to its length', () => {
  const items = buildItems(lines, 20, { [MUSIC_END]: true });
  const last = items[items.length - 1];
  assert.deepEqual([last.gap, last.t, last.end], [true, 13, 20]);
  assert.deepEqual(buildItems(lines, 14, { [MUSIC_END]: true }).filter((x) => x.gap), []); // under 2 s left
});

test('an automatic gap is not doubled', () => {
  const long = [{ t: 2, end: 4, text: 'one made up line' }, { t: 14, end: 16, text: 'two made up line' }];
  const k = speakerKeys(long);
  const auto = buildItems(long, 30, null).filter((x) => x.gap);
  assert.equal(auto.length, 1);
  assert.equal(buildItems(long, 30, { [k[0]]: true }).filter((x) => x.gap).length, 1);
});

test('turning it off in the engine removes the part; it is kept for the song', async () => {
  const storage = new MemoryStorage();
  const make = () => new LyricsEngine({ fetch: fakeFetch(DEMO_SONGS.flatMap((s) => s.records)), storage, debounceMs: 0, durationWaitMs: 0 });
  const s = DEMO_SONGS.find((x) => x.id === 'lanterns')!;
  const start = async (e: LyricsEngine) => {
    e.setTrack({ title: s.title, artist: s.artist, album: s.album, duration: s.duration });
    const t0 = Date.now();
    while (e.model.kind !== 'synced') { if (Date.now() - t0 > 8000) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); }
  };
  let e = make(); await start(e);
  const count = () => e.model.items.filter((x) => x.gap).length;
  const before = count();
  const texts = e.model.items.map((it, i) => [it, i] as const).filter(([it]) => !it.gap && it.text).map(([, i]) => i);
  assert.equal(e.musicPartSet('end'), false);
  assert.equal(e.setMusicPart('end', true), true);
  assert.equal(e.musicPartSet('end'), true);
  assert.equal(count(), before + 1);
  e = make(); await start(e);
  assert.equal(count(), before + 1); // still there when played again
  assert.equal(e.setMusicPart('end', false), true);
  assert.equal(count(), before);
  assert.equal(e.musicPartSet(texts[0]), false);
});
