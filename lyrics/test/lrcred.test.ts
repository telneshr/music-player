/* lrc.red, the "Search again" choice between every source's lyrics, and showing lyrics timed by
   line a line at a time. All songs and lines are made up. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { LrcRed, isIsrc, lrcRedRecordOf, pickHit } from '../src/lrcred.ts';
import { MemoryStorage, Store } from '../src/cache.ts';
import { LyricsEngine } from '../src/engine.ts';
import { hasSynced, hasWordTiming } from '../src/record.ts';
import { fakeResponse } from '../demo/fake-lrclib.ts';
import type { FetchLike } from '../src/lrclib.ts';
import type { LrcRecord, Media } from '../src/types.ts';

const ISRC = 'XXA000000001';
const WORDS = '<tt><head><metadata><x>not a lyric</x></metadata></head><body><div>'
  + '<p begin="1s" end="2s"><span begin="1s" end="1.5s">Paper</span> <span begin="1.5s" end="2s">boats</span></p>'
  + '<p begin="3s" end="4s"><span begin="3s" end="3.5s">drift</span> <span begin="3.5s" end="4s">away</span></p></div></body></tt>';
const LINE = '<tt><body><div><p begin="1s" end="2s">Paper boats</p><p begin="3s" end="4s">drift away</p></div></body></tt>';
const hit = (o: Record<string, unknown> = {}) => ({ isrc: ISRC, title: 'Paper Boats', artist: 'Demo Band', album: 'Harbour', duration: 100.4, ...o });
const media = (o: Partial<Media> = {}) => ({ title: 'Paper Boats', artist: 'Demo Band', album: 'Harbour', duration: 100, videoId: 'abcdefghijk', ...o }) as Media;
const signal = new AbortController().signal;

function asking(answer: (url: string) => { status: number; body?: unknown; headers?: Record<string, string> }, o: { now?: () => number } = {}) {
  const urls: string[] = [];
  const fetch = (async (url: string) => { urls.push(url); return fakeResponse(answer(url)); }) as unknown as FetchLike;
  return { urls, red: new LrcRed(new Store(new MemoryStorage()), { fetch, durationWaitMs: 0, ...o }) };
}
const found = (hits: unknown[]) => (url: string) => (url.includes('/search.json') ? { status: 200, body: { hits, next: null } } : { status: 200, body: WORDS });

test('an ISRC is two letters, three letters or digits, and seven digits', () => {
  assert.equal(isIsrc(ISRC), true);
  for (const bad of ['xxa000000001', 'XXA00000001', 'XXA0000000012', '../s/XXA0000', 42]) assert.equal(isIsrc(bad), false);
});

test('the hit taken is the same song, by the same artist, of the same length', () => {
  assert.equal(pickHit([hit()], media(), 100)!.isrc, ISRC);
  assert.equal(pickHit([hit({ duration: 140 })], media(), 100), null); // another version
  assert.equal(pickHit([hit({ artist: 'Someone Else' })], media(), 100), null);
  assert.equal(pickHit([hit({ title: 'Stone Bridges' })], media(), 100), null);
  assert.equal(pickHit([hit({ isrc: 'not one' })], media(), 100), null);
  assert.equal(pickHit([hit()], media(), 0), null); // without the length it could be another version
  // The closer length wins between two of the same song.
  assert.equal(pickHit([hit({ isrc: 'XXA000000002', duration: 102.5 }), hit({ duration: 100.2 })], media(), 100)!.isrc, ISRC);
});

test('its file becomes a record crediting lrc.red, with nothing from its header', () => {
  const r = lrcRedRecordOf(WORDS, hit())!;
  assert.equal(hasWordTiming(r), true);
  assert.equal(r.unison!.api, true);
  assert.equal(r.unison!.lrcred, ISRC);
  assert.equal(r.lyricsfile!.includes('not a lyric'), false);
  const line = lrcRedRecordOf(LINE, hit())!;
  assert.equal(hasWordTiming(line), false);
  assert.equal(hasSynced(line), true);
  assert.equal(lrcRedRecordOf('<tt><body></body></tt>', hit()), null);
});

test('it searches by name and artist, then reads that song\'s file: once per song', async () => {
  const { urls, red } = asking(found([hit()]));
  assert.ok(await red.find(media(), signal));
  assert.ok(await red.find(media(), signal));
  assert.deepEqual(urls, ['https://lrc.red/search.json?q=Paper%20Boats%20Demo%20Band', `https://lrc.red/s/${ISRC}.ttml`]);
  red.forget(media());
  await red.find(media(), signal);
  assert.equal(urls.length, 4);
});

test('no matching hit asks nothing more, and a song it hasn\'t got isn\'t asked again that day', async () => {
  let t = 1000;
  const { urls, red } = asking(found([hit({ duration: 200 })]), { now: () => t });
  assert.equal(await red.find(media(), signal), null);
  assert.equal(await red.find(media(), signal), null);
  assert.equal(urls.length, 1);
  t += 25 * 60 * 60 * 1000;
  await red.find(media(), signal);
  assert.equal(urls.length, 2);
});

test('told to slow down, it waits as long as it was told; a failing server is no answer', async () => {
  let t = 1000;
  const { urls, red } = asking(() => ({ status: 429, body: {}, headers: { 'Retry-After': '30' } }), { now: () => t });
  assert.equal(await red.find(media(), signal), null);
  assert.equal(await red.find(media({ videoId: 'bcdefghijkl' }), signal), null);
  assert.equal(urls.length, 1);
  t += 31 * 1000;
  await red.find(media({ videoId: 'bcdefghijkl' }), signal);
  assert.equal(urls.length, 2);
  const down = asking(() => ({ status: 500, body: {} }));
  assert.equal(await down.red.find(media(), signal), null);
});

/* ---------- among the sources, and choosing ---------- */

const lrclibWord: LrcRecord = {
  id: 2, trackName: 'Paper Boats', artistName: 'Demo Band', duration: 100,
  syncedLyrics: '[00:01.00]Paper boats\n[00:03.00]drift away',
  lyricsfile: 'lines:\n  - start_ms: 1000\n    text: Paper boats\n    words:\n      - text: Paper\n        start_ms: 1000\n  - start_ms: 3000\n    text: drift away\n    words:\n      - text: drift\n        start_ms: 3000\n',
  hasWordSync: true,
};
const until = async (cond: () => boolean) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > 4000) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); } };

function engine(o: { red?: string; storage?: MemoryStorage } = {}) {
  const fetch = (async (url: string) => {
    if (url.includes('unison.betterlyrics.org')) return fakeResponse({ status: 404, body: { success: false } });
    if (url.includes('api.betterlyrics.org')) return fakeResponse({ status: 404, body: {} });
    if (url.includes('lrc.red/search.json')) return fakeResponse({ status: 200, body: { hits: [hit()], next: null } });
    if (url.includes('lrc.red/s/')) return fakeResponse({ status: 200, body: o.red ?? LINE });
    return fakeResponse({ status: 200, body: url.includes('/search') ? [lrclibWord] : lrclibWord });
  }) as unknown as FetchLike;
  return new LyricsEngine({ fetch, storage: o.storage || new MemoryStorage(), debounceMs: 0, durationWaitMs: 0 });
}
const song = { title: 'Paper Boats', artist: 'Demo Band', album: '', duration: 100, videoId: 'abcdefghijk' };

test('lrc.red\'s word timing comes before LRCLIB\'s, credited to lrc.red and not reportable', async () => {
  const e = engine({ red: WORDS });
  e.setTrack(song);
  await until(() => !!e.model.credit);
  assert.equal(e.model.credit!.lrcred, ISRC);
  assert.equal(e.canReport(), false);
});

test('every answer is there to choose from as the song plays (and after "Search again"), and a pick stays for the song', async () => {
  const storage = new MemoryStorage();
  const e = engine({ storage });
  e.setTrack(song);
  await until(() => e.model.kind === 'synced' && e.canSearchAgain() && !e.gathering);
  assert.ok(e.choices && e.choices.length === 4); // (without "Search again")
  e.searchAgain();
  assert.equal(e.gathering, true);
  await until(() => !e.gathering && !!e.choices);
  const list = e.choices!;
  assert.equal(list[0].key, 'auto');
  assert.equal(list[0].current, true);
  // LRCLIB's word timing, the same upload timed by line, and lrc.red's line timing; each with its length.
  assert.deepEqual(list.slice(1).map((c) => [c.source, c.detail, c.length]).sort(), [
    ['LRCLIB', 'timed by line · same upload', '1:40'], ['LRCLIB', 'timed by word', '1:40'], ['lrc.red', 'timed by line', '1:40']]);
  const lineOnly = list.find((c) => c.detail.includes('same upload'))!;
  e.choose(lineOnly.key);
  assert.equal(e.ownPick, true);
  assert.equal(e.model.hasWords, false);
  assert.equal(e.choices!.find((c) => c.current)!.key, lineOnly.key);

  // Played again later: the pick shows straight away, though no source answers (they're asked quietly,
  // for the lyrics to choose from).
  const again = new LyricsEngine({ storage, debounceMs: 0, durationWaitMs: 0, fetch: (async () => fakeResponse({ status: 500, body: {} })) as unknown as FetchLike });
  again.setTrack(song);
  await until(() => again.model.kind === 'synced');
  assert.equal(again.ownPick, true);
  assert.equal(again.model.hasWords, false);
  await until(() => !again.gathering);
  assert.equal(again.model.hasWords, false);
  assert.equal(again.choices!.find((c) => c.current)!.source, 'LRCLIB');

  // "Automatic" goes back to the usual order, and forgets the pick.
  e.choose('auto');
  assert.equal(e.ownPick, false);
  assert.equal(e.model.hasWords, true);
  const third = engine({ storage });
  third.setTrack(song);
  await until(() => third.model.kind === 'synced');
  assert.equal(third.ownPick, false);
});

test('reporting picked lyrics forgets the pick, so the next play looks the song up again', async () => {
  const storage = new MemoryStorage();
  const e = engine({ storage });
  e.reporter = async () => true;
  e.setTrack(song);
  await until(() => e.model.kind === 'synced' && e.canSearchAgain());
  e.searchAgain();
  await until(() => !e.gathering && !!e.choices);
  e.choose(e.choices!.find((c) => c.detail.includes('same upload'))!.key);
  assert.equal(e.ownPick, true);
  await e.report();
  assert.equal(e.ownPick, false);
  assert.equal(e.choices, null);
  const next = engine({ storage });
  next.setTrack(song);
  await until(() => next.model.kind === 'synced');
  assert.equal(next.ownPick, false);
});

test('a new song drops the choice', async () => {
  const e = engine();
  e.setTrack(song);
  await until(() => e.model.kind === 'synced' && e.canSearchAgain());
  e.searchAgain();
  await until(() => !e.gathering && !!e.choices);
  e.setTrack({ ...song, title: 'Stone Bridges', videoId: 'bcdefghijkl' });
  assert.equal(e.choices, null);
  assert.equal(e.gathering, false);
});

test('the line-by-line option is an option like the others', () => {
  const e = engine();
  assert.equal(e.options.lineByLine, false);
  e.setOptions({ lineByLine: true });
  assert.equal(e.options.lineByLine, true);
  e.setOptions({ offsetMs: 100 });
  assert.equal(e.options.lineByLine, true);
  // (Singers' colours: on unless turned off.)
  assert.equal(e.options.speakerColours, true);
  e.setOptions({ speakerColours: false });
  assert.equal(e.options.speakerColours, false);
});

test('words the AI writes over a source\'s lyrics show as a pick, and the others stay to choose from', async () => {
  const e = engine();
  e.setTrack(song);
  await until(() => e.model.kind === 'synced' && !e.gathering && !!e.choices);
  const lines = [{ t: 2, end: 4, text: 'a made up line', starts: null }, { t: 5, end: 7, text: 'and another one', starts: null }];
  // Not asked for over these lyrics: kept, not shown.
  assert.equal(e.saveAiWritten(e.key, lines, '', 'English'), true);
  assert.equal(e.ownPick, false);
  assert.ok(e.aiWriteRequest() === null && e.aiWriteRequest(true) !== null);
  e.writeOverShown();
  assert.equal(e.saveAiWritten(e.key, lines, '', 'English'), true);
  assert.equal(e.ownPick, true);
  assert.equal(e.model.items.filter((it) => !it.gap && it.text).length, 2);
  await until(() => !!e.choices && e.choices.some((c) => c.source === 'The AI’s words'));
  assert.equal(e.choices!.find((c) => c.current)!.source, 'The AI’s words');
  e.choose('auto');
  assert.equal(e.ownPick, false);
  assert.ok(e.model.items.filter((it) => !it.gap && it.text).length > 2 || e.model.hasWords);
});

test('the AI writing the words over lyrics shown sees some of them: each line once, spread over the song, never its own words', async () => {
  const e = engine();
  e.setTrack(song);
  await until(() => e.model.kind === 'synced' && !e.gathering);
  const known = e.aiWriteRequest(true)!.known.split('\n');
  assert.ok(known.length >= 1);
  assert.equal(new Set(known).size, known.length);
  assert.ok(e.knownWords(20).length <= 20);
  e.writeOverShown();
  e.saveAiWritten(e.key, [{ t: 2, end: 4, text: 'zzz qqq', starts: null }], '', 'English');
  assert.equal(e.ownPick, true);
  assert.ok(!e.knownWords().includes('zzz'));
  assert.ok(e.knownWords().length > 0);
});
