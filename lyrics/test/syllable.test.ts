/* Long words timed by syllable: where words split, which do, and that they stay one word everywhere but on
   screen. All lines are made up. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { inSyllables, syllablesHeard, syllableStarts } from '../src/syllable.ts';
import { applyTiming, formatTiming, parseTiming, textCheck, textLines, withoutSyllables, type OwnTiming } from '../src/owntiming.ts';
import { MemoryStorage } from '../src/cache.ts';
import { carryTiming, LyricsEngine } from '../src/engine.ts';
import { parseLyricsfile } from '../src/parse.ts';
import { shiftLines } from '../src/lyrics.ts';
import { fakeResponse } from '../demo/fake-lrclib.ts';
import type { FetchLike } from '../src/lrclib.ts';
import type { LrcRecord } from '../src/types.ts';

const split = (w: string, lang: string) => { const c = [0, ...syllableStarts(w, lang), w.length]; return c.slice(1).map((e, i) => w.slice(c[i], e)).join('-'); };
/** Letters heard at an even step from t (null where not a letter). */
const heard = (w: string, t: number, step: number) => [...w].map((c, i) => (/\p{L}/u.test(c) ? Math.round((t + i * step) * 100) / 100 : null));

test('words split where they are sung', () => {
  assert.deepEqual(['tonight', 'river', 'something', 'table', 'wanted', 'loved', 'another', 'fire', 'lonely', 'between', '(tonight)'].map((w) => split(w, 'en')),
    ['to-night', 'ri-ver', 'some-thing', 'ta-ble', 'wan-ted', 'loved', 'a-no-ther', 'fire', 'lone-ly', 'be-tween', '(to-night)']);
  // Every vowel, an r between consonants; lj, nj and dž stay together.
  assert.deepEqual(['ljubavi', 'srce', 'prijatelju', 'zauvijek', 'džungla', 'sestra', 'smrt'].map((w) => split(w, 'sc')),
    ['lju-ba-vi', 'sr-ce', 'pri-ja-te-lju', 'za-u-vi-jek', 'džun-gla', 'se-stra', 'smrt']);
  assert.deepEqual(syllableStarts('la-la', 'en'), []); // (a word of parts stays whole)
});

test('only a long word whose letters were heard goes by syllable', () => {
  assert.deepEqual(syllablesHeard('river ', 10, 11, heard('river', 10, 0.2), 'en'), [[2, 10.4]]);
  assert.equal(syllablesHeard('river', 10, 10.4, heard('river', 10, 0.05), 'en'), undefined); // too short
  assert.equal(syllablesHeard('river', 10, 11, [10, 10.2, null, 10.6, 10.8], 'en'), undefined); // that letter not heard surely
  assert.equal(syllablesHeard('river', 10, 11, null, 'en'), undefined);
  assert.equal(syllablesHeard('river', 9.5, 11, heard('river', 10, 0.2), 'en'), undefined); // moved since it was heard
  assert.equal(syllablesHeard('river', 10, 11, [10, 10.02, 10.04, 10.6, 10.8], 'en'), undefined); // a syllable too short to see
  assert.equal(syllablesHeard('river', 10, 11, [10, 10.2, 10.96, 10.97, 10.98], 'en'), undefined);
  assert.equal(syllablesHeard('boats', 10, 11, heard('boats', 10, 0.2), 'en'), undefined); // one syllable
});

test('a word in Cyrillic splits at its own letters, though heard in Latin ones', () => {
  // "љубави" is heard as "ljubavi": the b is its 4th letter there, its 3rd here.
  assert.deepEqual(syllablesHeard('љубави', 10, 11.4, heard('ljubavi', 10, 0.2), 'sc'), [[2, 10.6], [4, 11]]);
});

test('on screen the word is in its pieces, with nothing lost and no space inside it', () => {
  const ws = [{ t: 1, end: 1.2, text: 'the ' }, { t: 1.2, end: 2.2, text: 'river ', syl: [[2, 1.7]] as [number, number][], bgTimed: true }];
  assert.deepEqual(inSyllables(ws), [ws[0], { t: 1.2, end: 1.7, text: 'ri', bgTimed: true }, { t: 1.7, end: 2.2, text: 'ver ', bgTimed: true }]);
  // Times that no longer fit the word: whole.
  assert.equal(inSyllables([{ ...ws[1], end: 1.6 }]).length, 1);
  assert.equal(inSyllables([{ ...ws[1], syl: [[9, 1.7]] }]).length, 1);
  const plain = [ws[0]];
  assert.equal(inSyllables(plain), plain);
});

const upload: LrcRecord = {
  id: 123456, trackName: 'Paper Boats', artistName: 'Demo Band', duration: 30,
  syncedLyrics: '[00:02.00]Paper boats on the river\n[00:06.00]drift away\n[00:10.00]the boats are gone',
  plainLyrics: 'Paper boats on the river\ndrift away\nthe boats are gone',
};
const w = (t: number, end: number | null = null, syl?: [number, number][]) => ({ t, end, ...(syl ? { syl } : {}) });
const timing = (): OwnTiming => ({
  song: 'Paper Boats', artist: 'Demo Band', length: 30, lrclib: 123456, check: textCheck(textLines(upload)), made: 'ai',
  lines: [[w(2, null, [[2, 2.4]]), w(3), w(3.3), w(3.5), w(3.7, 5, [[2, 4.2]])], [w(6), w(6.6, 8, [[1, 7]])], null],
});

test('kept in rows of their own, which telnes from before and telnes.de never see', () => {
  const text = formatTiming(timing());
  assert.match(text, /\nS1 1:2=2\.40 5:2=4\.20\nS2 2:1=7\.00\n$/);
  assert.deepEqual(parseTiming(text), timing());
  const bare = { ...timing(), lines: timing().lines.map((l) => l && l.map(({ t, end }) => ({ t, end }))) };
  assert.equal(withoutSyllables(text), formatTiming(bare));
  assert.equal(withoutSyllables(text.replace(/\n/g, '\r\n')).includes('S1'), false);
  // Rows that make no sense are left out, and the timing still stands.
  for (const bad of ['S1 9:2=2.40', 'S9 1:2=2.40', 'S1 1:0=2.40', 'S1 1:2=1.00', 'S1 1:x', 'S3 1:2=2.40']) assert.deepEqual(parseTiming(formatTiming(bare) + bad + '\n'), bare, bad);
});

test('the record keeps the word whole, and its syllables move with the song', () => {
  const r = applyTiming(upload, timing())!, line = parseLyricsfile(r.lyricsfile!)!.lines[0];
  assert.deepEqual(line.words!.map((x) => x.text), ['Paper ', 'boats ', 'on ', 'the ', 'river']);
  assert.deepEqual(line.words![4].syl, [[2, 4.2]]);
  assert.deepEqual(shiftLines([line], 1)[0].words![4].syl, [[2, 5.2]]);
  // The upload's words changed: a place inside a word means nothing any more.
  const changed = { ...upload, syncedLyrics: upload.syncedLyrics!.replace('river', 'ocean') };
  assert.equal(parseLyricsfile(applyTiming(changed, timing())!.lyricsfile!)!.lines[0].words![4].syl, undefined);
});

const until = async (cond: () => boolean) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > 4000) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); } };
const fetch = (async (url: string) => (url.includes('lrclib') ? fakeResponse({ status: 200, body: url.includes('/search') ? [upload] : upload }) : fakeResponse({ status: 404, body: {} }))) as unknown as FetchLike;
async function playing() {
  const e = new LyricsEngine({ fetch, storage: new MemoryStorage(), debounceMs: 0, durationWaitMs: 0 });
  e.setTrack({ title: 'Paper Boats', artist: 'Demo Band', album: '', duration: 30, videoId: 'abcdefghijk' });
  await until(() => e.model.kind === 'synced');
  return e;
}
const starts = [[2, 3, 3.3, 3.5, 3.7], [6, 6.6], [10, 10.4, 10.9, 11.2]];
const ends = [[null, null, null, null, 5], [null, 8], [null, null, null, 12]];
const letters = [[heard('Paper', 2, 0.2), null, null, null, heard('river', 3.7, 0.25)], [null, heard('away', 6.6, 0.3)], [null, null, null, null]];
const line = (e: LyricsEngine, text: string) => e.model.items.find((x) => x.text === text)!;

test('the AI\'s answer: long words get their syllables, and every word keeps its place in the line', async () => {
  const e = await playing(), req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, starts, ends, letters), true);
  const ws = line(e, 'Paper boats on the river').words!;
  assert.equal(ws.length, 5);
  assert.deepEqual(ws.map((x) => x.syl), [[[2, 2.4]], undefined, undefined, undefined, [[2, 4.2]]]);
  assert.deepEqual(inSyllables(ws).map((x) => x.text), ['Pa', 'per ', 'boats ', 'on ', 'the ', 'ri', 'ver']);
  // A word marked after one in syllables is still the word marked.
  const i = e.model.items.indexOf(line(e, 'Paper boats on the river')), asked = e.aiRequest([{ item: i, fix: ['long'], word: 4 }])!;
  assert.equal(asked.lines[0].word, 4);
  assert.equal(asked.lines[0].was, 3.7);
});

test('an answer without letters (an older app) is timed by word, as before', async () => {
  const e = await playing(), req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, starts, ends), true);
  assert.equal(e.model.items.some((x) => (x.words || []).some((y) => y.syl)), false);
});

test('timed by hand: a word moved is whole again, the others keep their syllables', async () => {
  const e = await playing(), req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, starts, ends, letters), true);
  assert.equal(e.startTiming(), true);
  const s = e.timing!;
  assert.equal(s.words[0].length, 5);
  s.starts[0][4] = 3.8; s.touched[0] = true; s.changed = true;
  assert.equal(e.saveTiming(), true);
  assert.deepEqual(line(e, 'Paper boats on the river').words!.map((x) => x.syl), [[[2, 2.4]], undefined, undefined, undefined, undefined]);
  assert.deepEqual(line(e, 'drift away').words![1].syl, [[1, 6.9]]);
});

test('one line timed again: the others keep their syllables', async () => {
  const e = await playing(), key = e.aiRequest()!.key;
  assert.equal(e.saveAiTiming(key, starts, ends, letters), true);
  const i = e.model.items.indexOf(line(e, 'drift away'));
  assert.ok(e.aiRequest([{ item: i, fix: ['late'] }]));
  assert.equal(e.saveAiTiming(key, [null, [5.7, 6.2], null], [null, [null, 7.6], null], [null, [null, heard('away', 6.2, 0.3)], null]), true);
  assert.deepEqual(line(e, 'Paper boats on the river').words![4].syl, [[2, 4.2]]);
  assert.deepEqual(line(e, 'drift away').words![1].syl, [[1, 6.5]]);
});

test('what goes to telnes.de has no syllables in it', async () => {
  const e = await playing(), req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, starts, ends, letters), true);
  assert.match(e.ownTimingFile()!.text, /\nS1 /);
  e.checkLocalSync(true);
  const sent = JSON.parse(e.telnesDeDraft()!).timing as string;
  assert.doesNotMatch(sent, /^S\d/m);
  assert.match(sent, /\nL1 2\.00 /);
});

test('lyrics put right: a word written differently keeps its syllables where they start at the same letters, and is whole otherwise', () => {
  const old = [[w(2), w(3, 4, [[2, 3.5]]), w(4, 5, [[1, 4.5]])]], to = (now: string) => carryTiming(['the river away'], old, [now])[0]![1];
  assert.deepEqual(carryTiming(['the river away'], old, ['the (river away']), [[w(2), w(3, 4, [[3, 3.5]]), w(4, 5, [[1, 4.5]])]]);
  assert.deepEqual(to('the rivver away'), w(3, 4, [[3, 3.5]])); // (from there on the same: ri-ver, riv-ver)
  assert.deepEqual(to('the rivers away'), w(3, 4, [[2, 3.5]])); // (up to there the same)
  assert.deepEqual(to('the (rivers away'), w(3, 4)); // (neither)
});

test('a word spelled differently keeps its time, in every line it comes in, and a line of nothing else too', () => {
  const ls = ['Paper illegal, boats illegal', 'Illegal', 'illegal paper illegal', 'boats and paper'];
  const ts = ls.map((l, i) => l.split(' ').map((_, j) => w(10 * i + j, 10 * i + j + 0.9, /illegal/i.test(l.split(' ')[j]) ? [[2, 10 * i + j + 0.3], [4, 10 * i + j + 0.6]] : undefined)));
  const none = { t: null, end: null };
  const want = ts.map((l) => l.map((x) => (x.syl ? { ...x, syl: [[1, x.syl[0][1]], [3, x.syl[1][1]]] } : x)));
  assert.deepEqual(carryTiming(ls, ts, ls.map((l) => l.replace(/ll/g, 'l'))), want);
  assert.deepEqual(carryTiming(ls, ts, [ls[0].replace(/ll/g, 'l'), ...ls.slice(1)]), [want[0], ...ts.slice(1)]);
  // Another word, a short one, or another number isn't the same one spelled differently.
  assert.deepEqual(carryTiming(['the paper boats 1990'], [[w(1), w(2), w(3), w(4)]], ['she paper ships 1991']), [[none, w(2), none, none]]);
  // The same word further on comes before one only like it.
  assert.deepEqual(carryTiming(['paper papers boats'], [[w(1), w(2), w(3)]], ['papers boats']), [[w(2), w(3)]]);
});

test('the person\'s own words tied to an upload: the same', async () => {
  const e = await playing();
  assert.equal(e.saveYourWords('Paper boats on the (river\ndrift away\nthe boats are gone'), true);
  const req = e.aiRequest()!, own = [[letters[0][0], null, null, null, heard('(river', 3.45, 0.25)], letters[1], letters[2]];
  assert.equal(e.saveAiTiming(req.key, starts, ends, own), true);
  assert.deepEqual(line(e, 'Paper boats on the (river').words![4].syl, [[3, 4.2]]);
  assert.equal((await e.checkLrclibLink(123456)).ok, true);
  assert.equal(e.linkLrclib(), true);
  assert.deepEqual(line(e, 'Paper boats on the river').words!.map((x) => x.syl), [[[2, 2.4]], undefined, undefined, undefined, [[2, 4.2]]]);
  assert.deepEqual(line(e, 'drift away').words![1].syl, [[1, 6.9]]);
});
