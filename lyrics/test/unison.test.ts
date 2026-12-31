/* Unison: reading its answers, asking it, and which source's lyrics are shown. All lines are made up. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { LyricsEngine } from '../src/engine.ts';
import { MemoryStorage, Store } from '../src/cache.ts';
import { hasSynced, hasWordTiming } from '../src/record.ts';
import { buildItems, buildLyrics } from '../src/lyrics.ts';
import { parseLyricsfile } from '../src/parse.ts';
import { chooseLyrics, LYRICS_PRIORITY, parseTTML, rankOf, recordOf, Unison, unisonNamed } from '../src/unison.ts';
import { apiRecordOf } from '../src/betterlyrics.ts';
import { lrcRedRecordOf } from '../src/lrcred.ts';
import { amllRecordOf } from '../src/amll.ts';
import { fakeResponse } from '../demo/fake-lrclib.ts';
import type { FetchLike } from '../src/lrclib.ts';
import type { LrcRecord, Media } from '../src/types.ts';

const span = (b: string, e: string, text: string) => `<span begin="${b}" end="${e}">${text}</span>`;
const ttml = (...ps: string[]) => `<tt xmlns="http://www.w3.org/ns/ttml"><head><metadata><x>not a lyric</x></metadata></head><body><div>${ps.join('')}</div></body></tt>`;
const P = (b: string, e: string, inner: string) => `<p begin="${b}" end="${e}">${inner}</p>`;
const WORDS = ttml(P('00:01.000', '00:02.000', [span('00:01.000', '00:01.500', 'Paper'), span('00:01.500', '00:02.000', 'boats')].join(' ')), P('00:03.000', '00:04.000', [span('00:03.000', '00:03.500', 'drift'), span('00:03.500', '00:04.000', 'away')].join(' ')));
const answer = (over: Record<string, unknown> = {}) => ({
  id: 7, videoId: 'abcdefghijk', song: 'Paper Boats', artist: 'Demo Band', format: 'ttml', syncType: 'richsync', score: 5, confidence: 'medium',
  submitter: { displayName: 'someone', keyId: 'ab12cd34ef56ab78' }, lyrics: WORDS, ...over,
});

test('TTML: lines, word times, spaces and special characters', () => {
  const lines = parseTTML(ttml(P('01:02.500', '01:04.000', [span('01:02.500', '01:03.000', 'Rock &amp; roll'), span('01:03.000', '01:04.000', 'don&apos;t')].join(' '))));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].t, 62.5);
  assert.equal(lines[0].end, 64);
  assert.equal(lines[0].text, "Rock & roll don't");
  assert.deepEqual(lines[0].words!.map((w) => w.text), ['Rock & roll ', "don't"]);
});

test('TTML: background vocals join the line in brackets; translations and romanisations stay out', () => {
  const inner = span('00:01.000', '00:02.000', 'Come') + ' ' + span('00:02.000', '00:03.000', 'home')
    + `<span ttm:role="x-bg" begin="00:02.500" end="00:03.500">${span('00:02.500', '00:03.000', 'come')} ${span('00:03.000', '00:03.500', 'back')}</span>`
    + '<span ttm:role="x-translation" xml:lang="es">vuelve a casa</span>';
  const [line] = parseTTML(ttml(P('00:01.000', '00:03.500', inner)));
  assert.equal(line.text, 'Come home (come back)');
  assert.deepEqual(line.words!.map((w) => w.t), [1, 2, 2.5, 3]);
});

test('TTML: one span holding a whole line, or Unison saying line timing, gives no word times', () => {
  assert.equal(parseTTML(ttml(P('00:01.000', '00:02.000', span('00:01.000', '00:02.000', 'Paper boats drift'))))[0].words, null);
  assert.equal(parseTTML(WORDS, true)[0].words, null);
  assert.equal(parseTTML(ttml(P('00:01.000', '00:02.000', 'Paper boats')))[0].text, 'Paper boats');
});

test('a record says how it is really timed, whatever the format is called', () => {
  const word = recordOf(answer())!;
  assert.equal(word.unison!.timing, 'word');
  assert.ok(hasSynced(word) && hasWordTiming(word));
  const syllables = recordOf(answer({ lyrics: ttml(P('00:01.000', '00:02.000', span('00:01.000', '00:01.300', 'Pa') + span('00:01.300', '00:01.600', 'per') + ' ' + span('00:01.600', '00:02.000', 'boats'))) }))!;
  assert.equal(syllables.unison!.timing, 'syllable');
  const line = recordOf(answer({ syncType: 'linesync' }))!;
  assert.equal(line.unison!.timing, 'line');
  assert.ok(hasSynced(line) && !hasWordTiming(line));
  const lrc = recordOf(answer({ format: 'lrc', lyrics: '[00:01.00]<00:01.00>Paper <00:01.50>boats\n[00:03.00]<00:03.00>drift <00:03.50>away' }))!;
  assert.equal(lrc.unison!.timing, 'word');
  const plain = recordOf(answer({ format: 'plain', syncType: 'plain', lyrics: 'Paper boats' }))!;
  assert.ok(!hasSynced(plain) && plain.plainLyrics === 'Paper boats');
  assert.equal(recordOf(answer({ score: -3 })), null, 'voted down');
  assert.equal(recordOf(answer({ hidden: true })), null);
});

test('the lyrics model carries the credit and the word times', () => {
  const m = buildLyrics(recordOf(answer())!, { title: 'Paper Boats', artist: 'Demo Band', album: '', duration: 100 });
  assert.equal(m.kind, 'synced');
  assert.ok(m.items.some((i) => i.words));
  assert.equal(m.credit!.name, 'someone');
  assert.ok(!(Number(m.trackId) > 0), 'never taken for an LRCLIB upload (reports go by that number)');
});

/* ---------- the priority list ---------- */

const lrclibLine: LrcRecord = { id: 1, trackName: 'Paper Boats', artistName: 'Demo Band', duration: 100, syncedLyrics: '[00:01.00]Paper boats\n[00:03.00]drift away' };
const lrclibWord: LrcRecord = { ...lrclibLine, id: 2, lyricsfile: 'lines:\n  - start_ms: 1000\n    words:\n      - text: Paper\n', hasWordSync: true };
const lrclibPlain: LrcRecord = { id: 3, trackName: 'Paper Boats', artistName: 'Demo Band', duration: 100, plainLyrics: 'Paper boats' };
const lrclibFitted: LrcRecord = { ...lrclibLine, id: 4, fit: { from: 1, a: 1, b: 0, cands: null } };
const uWord = recordOf(answer())!, uWordFew = recordOf(answer({ confidence: 'low' }))!;
const uLine = recordOf(answer({ syncType: 'linesync' }))!, uLineFew = recordOf(answer({ syncType: 'linesync', confidence: 'low' }))!;
const uWordFewDetailed = recordOf(answer({ confidence: 'low', lyrics: ttml(P('00:01.000', '00:02.000', span('00:01.000', '00:01.500', 'Paper') + ' <span ttm:role="x-bg">' + span('00:01.500', '00:02.000', 'boats') + '</span>')) }))!;
const apiMedia = { title: 'Paper Boats', artist: 'Demo Band', duration: 100 } as Media;
const apiWord = apiRecordOf(WORDS, apiMedia)!, apiLine = apiRecordOf(ttml(P('00:01.000', '00:02.000', 'Paper boats')), apiMedia)!;
const redHit = { isrc: 'XXA000000001', title: 'Paper Boats', artist: 'Demo Band', duration: 100 };
const redWord = lrcRedRecordOf(WORDS, redHit)!, redLine = lrcRedRecordOf(ttml(P('00:01.000', '00:02.000', 'Paper boats')), redHit)!;
const amllSong = { names: ['Paper Boats'], artists: ['Demo Band'], ids: { ncm: '1' }, raw: '', by: 'someone' };
const amllWord = amllRecordOf(WORDS, amllSong, 'ncm-lyrics/1.ttml')!, amllLine = amllRecordOf(ttml(P('00:01.000', '00:02.000', 'Paper boats')), amllSong, 'ncm-lyrics/1.ttml')!;
const uPlain = recordOf(answer({ format: 'plain', syncType: 'plain', lyrics: 'Paper boats' }))!;

test('the priority list, best first', () => {
  const order = [uWord, uWordFewDetailed, apiWord, redWord, amllWord, lrclibWord, uWordFew, uLine, apiLine, redLine, amllLine, lrclibLine, uLineFew, lrclibFitted, lrclibPlain, uPlain];
  assert.equal(order.length, LYRICS_PRIORITY.length, 'every level is covered here');
  assert.deepEqual(order.map(rankOf), order.map((_, i) => i));
  assert.equal(rankOf(null), Infinity);
});

test('the better of the two is shown, and either alone is', () => {
  assert.equal(chooseLyrics(uWord, lrclibWord, 100), uWord);
  assert.equal(chooseLyrics(uWordFew, lrclibWord, 100), lrclibWord);
  assert.equal(chooseLyrics(uWordFew, lrclibLine, 100), uWordFew);
  assert.equal(chooseLyrics(uLine, lrclibLine, 100), uLine);
  assert.equal(chooseLyrics(uLineFew, lrclibLine, 100), lrclibLine);
  assert.equal(chooseLyrics(uPlain, lrclibPlain, 100), lrclibPlain);
  assert.equal(chooseLyrics(uPlain, null, 100), uPlain);
  assert.equal(chooseLyrics(null, lrclibLine, 100), lrclibLine);
  assert.equal(chooseLyrics(null, null, 100), null);
});

test('Unison lyrics timed past the end of this song lose to LRCLIB (another version)', () => {
  assert.equal(chooseLyrics(uWord, lrclibLine, 0.5), lrclibLine);
});

/* ---------- asking ---------- */

function unison(reply: (url: URL, init?: { headers?: Record<string, string> }) => { status: number; body?: unknown; headers?: Record<string, string> }, now = () => 1_000_000) {
  const urls: URL[] = [];
  const fetch = (async (u: string, init?: { headers?: Record<string, string> }) => { const url = new URL(u); urls.push(url); return fakeResponse(reply(url, init)); }) as unknown as FetchLike;
  const store = new Store(new MemoryStorage());
  return { u: new Unison(store, { fetch, now, durationWaitMs: 0 }), urls, store };
}
const song = (over: Partial<Media> = {}): Media => ({ title: 'Paper Boats', artist: 'Demo Band, Guest & Other', album: '', duration: 100, videoId: 'abcdefghijk', ...over });
const signal = new AbortController().signal;
const hit = (over = {}) => ({ status: 200, body: { success: true, data: answer(over) }, headers: { ETag: 'W/"1"' } });
const miss = { status: 404, body: { success: false, code: 'NOT_FOUND' } };

test('asks by video first, and only that when it is there', async () => {
  const { u, urls } = unison(() => hit());
  const r = await u.find(song(), signal);
  assert.equal(r!.id, 'unison:7');
  assert.equal(urls.length, 1);
  assert.equal(urls[0].searchParams.get('v'), 'abcdefghijk');
});

test('not there by video: asks by name, the main artist and the length', async () => {
  const { u, urls } = unison((url) => (url.searchParams.has('v') ? miss : hit()));
  const r = await u.find(song(), signal);
  assert.equal(r!.id, 'unison:7');
  const q = urls[1].searchParams;
  assert.deepEqual([q.get('song'), q.get('artist'), q.get('duration')], ['Paper Boats', 'Demo Band', '100']);
});

test('by name, another version or another song is not taken; without the length it is not asked', async () => {
  const remix = unison((url) => (url.searchParams.has('v') ? miss : hit({ song: 'Paper Boats (Night Remix)' })));
  assert.equal(await remix.u.find(song(), signal), null);
  const other = unison((url) => (url.searchParams.has('v') ? miss : hit({ artist: 'Someone Else' })));
  assert.equal(await other.u.find(song(), signal), null);
  const noLength = unison(() => miss);
  await noLength.u.find(song({ duration: 0 }), signal);
  assert.equal(noLength.urls.length, 1, 'only the video');
});

test('nothing there: asked again next time, as new lyrics keep being added', async () => {
  const { u, urls } = unison(() => miss);
  assert.equal(await u.find(song(), signal), null);
  assert.equal(await u.find(song(), signal), null);
  assert.equal(urls.length, 4);
});

test('a saved copy shows without asking; after an hour it is compared by its tag', async () => {
  let now = 1_000_000;
  const seen: (string | undefined)[] = [];
  const { u, urls } = unison((_url, init) => { seen.push(init?.headers?.['If-None-Match']); return urls.length > 1 ? { status: 304 } : hit(); }, () => now);
  await u.find(song(), signal);
  assert.equal((await u.find(song(), signal))!.id, 'unison:7');
  assert.equal(urls.length, 1, 'within the hour');
  now += 61 * 60 * 1000;
  assert.equal((await u.find(song(), signal))!.id, 'unison:7');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(urls.length, 2);
  assert.equal(seen[1], 'W/"1"');
});

test('a problem at Unison is no answer, and "too many requests" is respected', async () => {
  let now = 1_000_000;
  const { u, urls } = unison(() => ({ status: 429, headers: { 'Retry-After': '30' } }), () => now);
  assert.equal(await u.find(song(), signal), null);
  assert.equal(urls.length, 1);
  now += 10_000;
  await u.find(song(), signal);
  assert.equal(urls.length, 1, 'still waiting');
  now += 21_000;
  await u.find(song(), signal);
  assert.equal(urls.length, 2);
});

/* ---------- both sources together ---------- */

function engine(fromUnison: () => Promise<{ status: number; body?: unknown; headers?: Record<string, string> }>, lrclib: LrcRecord | null, lrclibGate: Promise<unknown> = Promise.resolve()) {
  let lrclibAsked = 0;
  const fetch = (async (url: string) => {
    if (url.includes('unison.betterlyrics.org')) return fakeResponse(await fromUnison());
    if (url.includes('api.betterlyrics.org')) return fakeResponse({ status: 404, body: {} });
    lrclibAsked++;
    await lrclibGate;
    return fakeResponse(lrclib ? { status: 200, body: url.includes('/search') ? [lrclib] : lrclib } : { status: url.includes('/search') ? 200 : 404, body: url.includes('/search') ? [] : null });
  }) as unknown as FetchLike;
  const e = new LyricsEngine({ fetch, storage: new MemoryStorage(), debounceMs: 0, durationWaitMs: 0 });
  return { e, lrclibAsked: () => lrclibAsked };
}
const track = { title: 'Paper Boats', artist: 'Demo Band', album: '', duration: 100, videoId: 'abcdefghijk' };
async function until(cond: () => boolean, ms = 4000) {
  const t0 = Date.now();
  while (!cond()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); }
}

test('both are asked; Unison\'s best shows without waiting for LRCLIB', async () => {
  let open = () => {};
  const gate = new Promise<void>((r) => { open = r; });
  const { e, lrclibAsked } = engine(async () => hit(), lrclibWord, gate);
  e.setTrack(track);
  await until(() => e.model.kind === 'synced');
  assert.equal(e.model.credit!.id, 7);
  await until(() => lrclibAsked() > 0); // LRCLIB was asked too (it may start a moment after Unison answers)
  open();
});

test('LRCLIB\'s word timing beats Unison\'s with few votes', async () => {
  const { e } = engine(async () => hit({ confidence: 'low' }), lrclibWord);
  e.setTrack(track);
  await until(() => e.model.kind === 'synced');
  assert.equal(e.model.credit, undefined);
  assert.equal(e.model.trackId, 2);
});

test('Unison down or empty: LRCLIB\'s lyrics show as before', async () => {
  const down = engine(async () => { throw new Error('offline'); }, lrclibLine);
  down.e.setTrack(track);
  await until(() => down.e.model.kind === 'synced');
  assert.equal(down.e.model.trackId, 1);
  const empty = engine(async () => miss, lrclibLine);
  empty.e.setTrack(track);
  await until(() => empty.e.model.kind === 'synced');
  assert.equal(empty.e.model.trackId, 1);
});

test('LRCLIB down: Unison\'s lyrics still show', async () => {
  const down = Promise.reject(new Error('down'));
  down.catch(() => {});
  const { e } = engine(async () => hit({ confidence: 'low' }), null, down);
  e.setTrack(track);
  await until(() => e.model.kind === 'synced');
  assert.equal(e.model.credit!.id, 7);
});

test('a slow Unison doesn\'t hold LRCLIB\'s lyrics back, and replaces them if better', async () => {
  let answerNow = () => {};
  const gate = new Promise<void>((r) => { answerNow = r; });
  const { e } = engine(async () => { await gate; return hit(); }, lrclibLine);
  e.setTrack(track);
  await until(() => e.model.kind === 'synced');
  assert.equal(e.model.trackId, 1);
  answerNow();
  await until(() => !!e.model.credit);
  assert.equal(e.model.credit!.id, 7);
});

test('each singer of a duet gets a side, and one singer stays centred', () => {
  const p = (t: number, agent: string, text: string) => '<p begin="' + t + 's" end="' + (t + 1) + 's" ttm:agent="' + agent + '"><span begin="' + t + 's" end="' + (t + 1) + 's">' + text + '</span></p>';
  const file = (...ps: string[]) => '<tt><body><div>' + ps.join('') + '</div></body></tt>';
  const duet = parseTTML(file(p(1, 'v1', 'one'), p(3, 'v2', 'two'), p(5, 'v1000', 'all'), p(7, 'v3', 'three')));
  assert.deepEqual(buildItems(duet, 60).filter((x) => !x.gap).map((x) => x.side), ['left', 'right', undefined, 'right']);
  const solo = parseTTML(file(p(1, 'v1', 'one'), p(3, 'v1', 'two'), p(5, 'v1000', 'all')));
  assert.deepEqual(buildItems(solo, 60).filter((x) => !x.gap).map((x) => x.side), [undefined, undefined, undefined]);
  // Someone who isn't one of the singers ("other", v2000 as Unison writes it) goes in the middle too, as
  // does one the file calls a group or other whatever its number.
  const other = parseTTML(file(p(1, 'v1', 'one'), p(3, 'v2000', 'aside'), p(5, 'v2', 'two')));
  assert.deepEqual(buildItems(other, 60).filter((x) => !x.gap).map((x) => x.side), ['left', undefined, 'right']);
  const typed = parseTTML('<tt><head><metadata><ttm:agent xml:id="v1" type="person"/><ttm:agent xml:id="v2" type="person"/><ttm:agent xml:id="v3" type="other"/></metadata></head><body><div>'
    + p(1, 'v1', 'one') + p(3, 'v3', 'aside') + p(5, 'v2', 'two') + '</div></body></tt>');
  assert.deepEqual(buildItems(typed, 60).filter((x) => !x.gap).map((x) => x.side), ['left', undefined, 'right']);
  const r = recordOf({ id: 1, videoId: 'abcdefghijk', song: 's', artist: 'a', format: 'ttml', syncType: 'richsync', score: 1, confidence: 'high', lyrics: file(p(1, 'v1', 'one'), p(3, 'v2', 'two')) })!;
  assert.deepEqual(parseLyricsfile(r.lyricsfile as string)!.lines.map((l) => l.agent), ['v1', 'v2']);
});

test('"Search again" forgets what was saved and asks every source anew, once in a while', async () => {
  let unisonAsked = 0;
  const { e, lrclibAsked } = engine(async () => { unisonAsked++; return { status: 404, body: { success: false } }; }, lrclibLine);
  e.setTrack(track);
  await until(() => e.model.kind === 'synced');
  const l0 = lrclibAsked(), u0 = unisonAsked;
  assert.ok(e.canSearchAgain());
  e.searchAgain();
  assert.equal(e.model.kind, 'loading');
  assert.ok(!e.canSearchAgain(), 'not while it searches');
  await until(() => e.model.kind === 'synced');
  assert.ok(lrclibAsked() > l0, 'LRCLIB asked again, not answered from the saved copy');
  assert.ok(unisonAsked > u0, 'Unison asked again');
  assert.ok(!e.canSearchAgain(), 'not again straight away');
});

// Asked of every app by 7 February 2027; the other sources' credits carry the same type, but aren't Unison's.
test('the credit under the last line names Unison entries only, each of combined ones too', () => {
  const c = { id: 1, video: 'abcdefghijk', name: 'Someone', key: 'k1', confidence: 'high', timing: 'word' as const };
  const better = { ...c, id: 0, api: true }, amll = { ...c, api: true, amll: 'someone' };
  assert.deepEqual(unisonNamed([c]), [c]);
  assert.deepEqual(unisonNamed([undefined, better, amll]), []);
  assert.deepEqual(unisonNamed([amll, c]), [c]);
  assert.equal(unisonNamed([c, { ...c, id: 2 }]).length, 2);
});
