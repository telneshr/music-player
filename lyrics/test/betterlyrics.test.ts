/* The Better Lyrics API: reading its answers, asking it, and its place among the sources. All lines are made up. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { apiRecordOf, BetterLyricsApi } from '../src/betterlyrics.ts';
import { MemoryStorage, Store } from '../src/cache.ts';
import { LyricsEngine } from '../src/engine.ts';
import { hasSynced, hasWordTiming } from '../src/record.ts';
import { fakeResponse } from '../demo/fake-lrclib.ts';
import type { FetchLike } from '../src/lrclib.ts';
import type { LrcRecord, Media } from '../src/types.ts';

const WORDS = '<tt><head><metadata><iTunesMetadata><songwriters><songwriter>Nobody</songwriter></songwriters></iTunesMetadata></metadata></head><body><div>'
  + '<p begin="1s" end="2s"><span begin="1s" end="1.5s">Paper</span> <span begin="1.5s" end="2s">boats</span></p></div></body></tt>';
const LINE = '<tt><body><div><p begin="1s" end="2s">Paper boats</p></div></body></tt>';
const media = (o: Partial<Media> = {}) => ({ title: 'Paper Boats', artist: 'Demo Band', album: 'Harbour', duration: 100, videoId: 'abcdefghijk', ...o }) as Media;
const ttmlAnswer = { status: 200, body: { ttml: WORDS } };
const signal = new AbortController().signal;

function asking(answer: () => { status: number; body?: unknown; headers?: Record<string, string> }, o: { now?: () => number } = {}) {
  const urls: string[] = [];
  const fetch = (async (url: string) => { urls.push(url); return fakeResponse(answer()); }) as unknown as FetchLike;
  return { urls, api: new BetterLyricsApi(new Store(new MemoryStorage()), { fetch, durationWaitMs: 0, ...o }) };
}

test('an answer becomes a record with what the credit needs, and nothing from its header', () => {
  const r = apiRecordOf(WORDS, media())!;
  assert.equal(hasWordTiming(r), true);
  assert.deepEqual(r.unison, { id: 0, video: '', name: '', key: '', confidence: 'high', timing: 'word', api: true });
  assert.equal(r.lyricsfile!.includes('Nobody'), false);
  const line = apiRecordOf(LINE, media())!;
  assert.equal(hasWordTiming(line), false);
  assert.equal(hasSynced(line), true);
  assert.equal(apiRecordOf('<tt><body></body></tt>', media()), null);
});

test('it asks by name, artist, album and length, once', async () => {
  const { urls, api } = asking(() => ttmlAnswer);
  assert.ok(await api.find(media(), signal));
  assert.ok(await api.find(media(), signal));
  assert.equal(urls.length, 1);
  const q = new URL(urls[0]).searchParams;
  assert.deepEqual([q.get('s'), q.get('a'), q.get('al'), q.get('d')], ['Paper Boats', 'Demo Band', 'Harbour', '100']);
});

test('without the song\'s length it doesn\'t ask, and tries again later', async () => {
  const { urls, api } = asking(() => ttmlAnswer);
  assert.equal(await api.find(media({ duration: 0 }), signal), null);
  assert.equal(urls.length, 0);
  assert.ok(await api.find(media(), signal));
});

for (const status of [401, 403, 404]) {
  test(`a ${status} counts as not found, and isn't asked again for a day`, async () => {
    let t = 1000;
    const { urls, api } = asking(() => ({ status, body: {} }), { now: () => t });
    assert.equal(await api.find(media(), signal), null);
    assert.equal(urls.length, 3, "with the album, without it, then with the song's name as the album");
    t += 60 * 60 * 1000;
    assert.equal(await api.find(media(), signal), null);
    assert.equal(urls.length, 3);
    t += 24 * 60 * 60 * 1000;
    await api.find(media(), signal);
    assert.equal(urls.length, 6);
  });
}

test('when the album leads to untimed words, or to nothing, it asks again without the album', async () => {
  const UNTIMED = '<tt><body><div><p>Paper boats</p></div></body></tt>';
  const { urls, api } = asking(() => (urls.length === 1 ? { status: 200, body: { ttml: UNTIMED } } : ttmlAnswer));
  const r = await api.find(media(), signal);
  assert.ok(r && hasWordTiming(r));
  assert.deepEqual(urls.map((u) => new URL(u).searchParams.get('al')), ['Harbour', null]);
  // Found with the album straight away: asked once.
  const once = asking(() => ttmlAnswer);
  assert.ok(await once.api.find(media(), signal));
  assert.equal(once.urls.length, 1);
  // No album to leave out: asked without one, then with the song's name as the album.
  const bare = asking(() => ({ status: 404, body: {} }));
  assert.equal(await bare.api.find(media({ album: '' }), signal), null);
  assert.deepEqual(bare.urls.map((u) => new URL(u).searchParams.get('al')), [null, 'Paper Boats']);
  // The album already is the song's name: not asked that way twice.
  const single = asking(() => ({ status: 404, body: {} }));
  assert.equal(await single.api.find(media({ album: 'Paper Boats' }), signal), null);
  assert.deepEqual(single.urls.map((u) => new URL(u).searchParams.get('al')), ['Paper Boats', null]);
});

test('a music video, with no album, finds the single it was ready under', async () => {
  const { urls, api } = asking(() => (new URL(urls[urls.length - 1]).searchParams.get('al') === 'Paper Boats' ? ttmlAnswer : { status: 401, body: {} }));
  const r = await api.find(media({ title: 'Demo Band - Paper Boats - Official Music Video - Harbour Festival 2023 (Demo)', album: '' }), signal);
  assert.ok(r && hasWordTiming(r));
  assert.deepEqual(urls.map((u) => [new URL(u).searchParams.get('s'), new URL(u).searchParams.get('al')]), [['Paper Boats', null], ['Paper Boats', 'Paper Boats']]);
});

test('a song not found before this way of asking is asked again at once', async () => {
  const storage = new MemoryStorage(), store = new Store(storage);
  store.set('betterapi|abcdefghijk', { at: Date.now(), r: null });
  const urls: string[] = [];
  const fetch = (async (url: string) => { urls.push(url); return fakeResponse(ttmlAnswer); }) as unknown as FetchLike;
  const api = new BetterLyricsApi(store, { fetch, durationWaitMs: 0 });
  assert.ok(await api.find(media(), signal));
  assert.equal(urls.length, 1);
});

test('told to slow down, it waits as long as it was told', async () => {
  let t = 1000;
  const { urls, api } = asking(() => ({ status: 429, body: {}, headers: { 'Retry-After': '30' } }), { now: () => t });
  assert.equal(await api.find(media(), signal), null);
  assert.equal(await api.find(media({ videoId: 'bcdefghijkl' }), signal), null);
  assert.equal(urls.length, 1);
  t += 31 * 1000;
  await api.find(media({ videoId: 'bcdefghijkl' }), signal);
  assert.equal(urls.length, 2);
});

test('a server that fails is no answer, not an error', async () => {
  const { api } = asking(() => ({ status: 500, body: {} }));
  assert.equal(await api.find(media(), signal), null);
});

const lrclibWord: LrcRecord = { id: 2, trackName: 'Paper Boats', artistName: 'Demo Band', duration: 100, syncedLyrics: '[00:01.00]Paper boats', lyricsfile: 'lines:\n  - start_ms: 1000\n    text: Paper boats\n    words:\n      - text: Paper\n        start_ms: 1000\n', hasWordSync: true };
const until = async (cond: () => boolean) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > 4000) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); } };

test('it comes before LRCLIB\'s word timing, and credits the project', async () => {
  const fetch = (async (url: string) => {
    if (url.includes('unison.betterlyrics.org')) return fakeResponse({ status: 404, body: { success: false } });
    if (url.includes('api.betterlyrics.org')) return fakeResponse(ttmlAnswer);
    return fakeResponse({ status: 200, body: url.includes('/search') ? [lrclibWord] : lrclibWord });
  }) as unknown as FetchLike;
  const e = new LyricsEngine({ fetch, storage: new MemoryStorage(), debounceMs: 0, durationWaitMs: 0 });
  e.setTrack({ title: 'Paper Boats', artist: 'Demo Band', album: '', duration: 100, videoId: 'abcdefghijk' });
  await until(() => !!e.model.credit);
  assert.equal(e.model.credit!.api, true);
  assert.equal(e.canReport(), false); // nowhere to report it
});

test('with it down, the other sources\' lyrics show', async () => {
  const fetch = (async (url: string) => {
    if (url.includes('unison.betterlyrics.org')) return fakeResponse({ status: 404, body: { success: false } });
    if (url.includes('api.betterlyrics.org')) return fakeResponse({ status: 503, body: {} });
    return fakeResponse({ status: 200, body: url.includes('/search') ? [lrclibWord] : lrclibWord });
  }) as unknown as FetchLike;
  const e = new LyricsEngine({ fetch, storage: new MemoryStorage(), debounceMs: 0, durationWaitMs: 0 });
  e.setTrack({ title: 'Paper Boats', artist: 'Demo Band', album: '', duration: 100, videoId: 'abcdefghijk' });
  await until(() => e.model.kind === 'synced');
  assert.equal(e.model.credit, undefined);
});
