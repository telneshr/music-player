/* The video's subtitles as the lyrics' translation: lining them up with the sung lines. All text is made up. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { alignSubs, type Cue } from '../src/subs.ts';
import { LyricsEngine } from '../src/engine.ts';
import { MemoryStorage } from '../src/cache.ts';
import { fakeFetch } from '../demo/fake-lrclib.ts';
import { DEMO_SONGS } from '../demo/songs.ts';
import { otherPlaceholderLines, placeholderLines } from './helpers.ts';

// Sung lines of uneven lengths and gaps, as songs have.
const STARTS = [12, 15.5, 18, 23, 26.4, 29, 35, 38.2, 41, 47.5, 50, 53.6];
const LENS = [3, 2.2, 4.4, 3, 2.4, 5.5, 3, 2.6, 5.8, 2.3, 3.4, 4];
const items = STARTS.map((t, i) => ({ t, end: t + LENS[i], text: placeholderLines(12)[i] }));
const words = otherPlaceholderLines(12);
const cuesFor = (shift: number): Cue[] => items.map((it, i) => ({ t: it.t + shift + 0.1, end: it.end + shift - 0.1, text: words[i] }));

test('subtitles timed for a longer video are moved onto the sung lines', () => {
  const fit = alignSubs(items, cuesFor(6.3));
  assert.ok(fit);
  assert.ok(Math.abs(fit.offset + 6.3) <= 0.15, String(fit.offset));
  assert.deepEqual(fit.tr, words);
});

test('subtitles with the same timing need no move, and a two-line subtitle is split over its two lines', () => {
  const cues = cuesFor(0);
  cues.splice(3, 2, { t: items[3].t, end: items[4].end, text: words[3] + '\n' + words[4] });
  const fit = alignSubs(items, cues);
  assert.ok(fit);
  assert.equal(fit.offset, 0);
  assert.deepEqual(fit.tr, words);
});

test('subtitles that fall in the gaps between lines are not used', () => {
  const gaps: Cue[] = items.slice(0, -1).map((it, i) => ({ t: it.end + 0.05, end: items[i + 1].t - 0.05, text: words[i] }))
    .filter((c) => c.end - c.t > 0.3);
  // Every gap is shorter than the lines around it, so no move puts most of these on lines.
  assert.equal(alignSubs(items.map((it) => ({ ...it, end: it.t + 0.5 })), gaps.map((c) => ({ ...c, end: c.t + 6 }))), null);
  assert.equal(alignSubs(items, []), null);
  assert.equal(alignSubs(items.slice(0, 2), cuesFor(0)), null);
});

test('the engine shows the subtitles as the translation, ahead of Gemini, until the song changes', async () => {
  const s = DEMO_SONGS.find((x) => x.id === 'lanterns')!;
  const e = new LyricsEngine({ fetch: fakeFetch(DEMO_SONGS.flatMap((x) => x.records)), storage: new MemoryStorage(), debounceMs: 0, durationWaitMs: 0 });
  e.setTrack({ title: s.title, artist: s.artist, album: s.album, duration: s.duration });
  const t0 = Date.now();
  while (e.model.kind !== 'synced') { if (Date.now() - t0 > 8000) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); }
  assert.equal(e.canTranslate(), false, 'no translation and no Gemini key');
  const sung = e.model.items.filter((it) => !it.gap && it.text);
  const other = otherPlaceholderLines(sung.length);
  e.setSubtitles(sung.map((it, i) => ({ t: it.t + 4 + 0.1, end: it.end + 4 - 0.1, text: other[i] })), 'linked');
  assert.ok(e.canTranslate() && e.translationVisible());
  assert.equal(e.trOf(sung[0]), other[0]);
  sung[0].aiTr = 'something else entirely';
  assert.equal(e.trOf(sung[0]), other[0], 'the subtitles win over Gemini');
  assert.equal(e.subsSource(), 'linked');
  assert.match(e.statusText(), /video’s subtitles/);
  await e.toggleTranslation();
  assert.equal(e.translationVisible(), false);
  assert.doesNotMatch(e.statusText(), /subtitles/);
  e.setSubtitles(null);
  assert.equal(e.hasSubTr(), false);
  e.setSubtitles(sung.map((it, i) => ({ t: it.t, end: it.end, text: other[i] })), 'video');
  e.setTrack({ title: 'Another song', artist: s.artist, duration: 200 });
  assert.equal(e.subsSource(), '');
});
