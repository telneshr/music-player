/* Another version of a song with a guest, under the same name and of the same length ("Enemy" with and
   without JID): the one playing decides, however many uploads the other has. Made-up songs and words. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { LyricsEngine } from '../src/engine.ts';
import { MemoryStorage, Store } from '../src/cache.ts';
import { cacheKeyOf } from '../src/lookup.ts';
import { extraGuest } from '../src/match.ts';
import { apiRecordOf } from '../src/betterlyrics.ts';
import { chooseLyrics, markGuest } from '../src/unison.ts';
import { fakeFetch, fakeResponse } from '../demo/fake-lrclib.ts';
import type { FetchLike } from '../src/lrclib.ts';
import type { LrcRecord } from '../src/types.ts';
import { placeholderLines, otherPlaceholderLines, times, synced } from './helpers.ts';

const TITLE = 'Paper Boats - From the series Made Up Show';
const ALONE = 'Demo Band, Made Up Show';
const GUEST_TITLE = 'Paper Boats (with MC Guest) - From the series Made Up Show';
const BOTH = 'Demo Band, MC Guest, Made Up Show';

const alone = placeholderLines(24, 3);
const withGuest = [...alone.slice(0, 10), ...otherPlaceholderLines(14)];
const upload = (artist: string, texts: string[]) => synced('Paper Boats (from the series Made Up Show)', artist, 200, texts, times(texts.length, 10, 7));
// (More people upload the guest's version, and some under the band's name alone.)
const lrclib = (): LrcRecord[] => [
  upload('Demo Band/Made Up Show', alone),
  upload('Demo Band', withGuest), upload('Demo Band', withGuest), upload('Demo Band', withGuest),
  upload('Demo Band • MC Guest • Made Up Show', withGuest),
];

const ttml = (texts: string[], byWord: boolean) => `<tt><body><div>${texts.map((line, i) => {
  const at = 10 + i * 7;
  const inner = byWord ? line.split(' ').map((w, j) => `<span begin="${at + j * 0.5}" end="${at + j * 0.5 + 0.4}">${w}</span>`).join(' ') : line;
  return `<p begin="${at}" end="${at + 6}">${inner}</p>`;
}).join('')}</div></body></tt>`;

// lrc.red has both (the guest's first, and only that one timed by word); AMLL only the guest's.
function sources(): FetchLike {
  const rest = fakeFetch(lrclib());
  return async (url, init) => {
    if (url.startsWith('https://lrc.red/search.json')) return fakeResponse({ status: 200, body: { hits: [
      { isrc: 'QQAAA2600001', title: 'Paper Boats (from the series Made Up Show)', artist: 'Demo Band, MC Guest, Made Up Show Music', duration: 200 },
      { isrc: 'QQAAA2600002', title: 'Paper Boats (From the series Made Up Show)', artist: 'Demo Band, Made Up Show Music', duration: 200 },
    ] } });
    if (url.startsWith('https://lrc.red/s/')) return fakeResponse({ status: 200, body: url.includes('600001') ? ttml(withGuest, true) : ttml(alone, false) });
    if (url.endsWith('raw-lyrics-index.jsonl')) return fakeResponse({ status: 200, body: JSON.stringify({ rawLyricFile: '1-2-abc.ttml', metadata: [['musicName', ['Paper Boats (from the series Made Up Show)']], ['artists', ['Demo Band', 'MC Guest']]] }) });
    if (url.startsWith('https://raw.githubusercontent.com/')) return fakeResponse({ status: 200, body: ttml(withGuest, true) });
    return rest(url, init);
  };
}

async function shown(title: string, artist: string, storage = new MemoryStorage(), fetch = sources()) {
  const e = new LyricsEngine({ fetch, storage, debounceMs: 0, durationWaitMs: 0, onChange() {}, onNotice() {} });
  e.setTrack({ title, artist, duration: 200 });
  const t0 = Date.now();
  while (e.model.kind === 'loading' || e.gathering) { if (Date.now() - t0 > 8000) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); }
  await new Promise((r) => setTimeout(r, 100));
  const text = e.model.items.map((i) => i.text).join(' ');
  return text.includes('zorvan') ? 'with the guest' : 'alone';
}

test('a title that names what it is from tells the version with a guest apart', () => {
  assert.equal(extraGuest(TITLE, ALONE, 'Paper Boats', 'Demo Band, MC Guest'), true);
  assert.equal(extraGuest(TITLE, ALONE, 'Paper Boats [feat. MC Guest]', 'Demo Band'), true);
  assert.equal(extraGuest(TITLE, ALONE, 'Paper Boats', 'Demo Band • MC Guest • Made Up Show'), true);
  assert.equal(extraGuest(TITLE, ALONE, 'Paper Boats', 'Demo Band/Made Up Show Music'), false);
  assert.equal(extraGuest(TITLE, ALONE, 'Paper Boats', 'Demo Band'), false);
  assert.equal(extraGuest(GUEST_TITLE, BOTH, 'Paper Boats', 'Demo Band, MC Guest'), false);
  assert.equal(extraGuest('Paper Boats (From "Made Up")', 'Demo Band, Made Up', 'Paper Boats', 'Demo Band, MC Guest'), true);
  // A guest named twice, and names joined another way, are still ours.
  assert.equal(extraGuest(TITLE, 'Demo Band, MC Guest & Made Up Show', 'Paper Boats (feat. MC Guest)', 'Demo Band, MC Guest'), false);
  assert.equal(extraGuest(TITLE, 'Demo Band, MC Guest', 'Paper Boats', 'Demo Band x MC Guest'), false);
  // Not said for one artist alone, nor for titles without such a credit.
  assert.equal(extraGuest(TITLE, 'Demo Band', 'Paper Boats', 'Demo Band, MC Guest'), false);
  assert.equal(extraGuest('Paper Boats', ALONE, 'Paper Boats', 'Demo Band, MC Guest'), false);
  assert.equal(extraGuest('Paper Boats - From the Basement', ALONE, 'Paper Boats', 'Demo Band, MC Guest'), false);
});

test('an extra name credited on the same words costs nothing; on other words it does', () => {
  const media = { title: 'Paper Boats (From "Made Up")', artist: 'Demo Band, Made Up', album: '', duration: 200 };
  const word = (texts: string[]) => markGuest({ ...apiRecordOf(ttml(texts, true), media)!, artistName: 'Demo Band, A Composer' }, media)!;
  const line = synced('Paper Boats', 'Demo Band', 200, alone, times(alone.length, 10, 7));
  const same = word(alone), other = word(withGuest);
  assert.equal(same.unison!.guest, true);
  assert.equal(chooseLyrics(same, line, 200), same);
  assert.equal(chooseLyrics(line, same, 200), same);
  assert.equal(chooseLyrics(other, line, 200), line);
});

test('the song without the guest gets its own words, and the one with the guest keeps theirs', async () => {
  assert.equal(await shown(TITLE, ALONE), 'alone');
  assert.equal(await shown(GUEST_TITLE, BOTH), 'with the guest');
});

test('the same when only LRCLIB answers: the more uploaded version does not take over', async () => {
  const fetch = fakeFetch(lrclib());
  const only: FetchLike = async (url, init) => (url.startsWith('https://lrc.red/') || url.startsWith('https://raw.') ? fakeResponse({ status: 404 }) : fetch(url, init));
  assert.equal(await shown(TITLE, ALONE, new MemoryStorage(), only), 'alone');
});

test('lyrics of the other version saved before are looked up again', async () => {
  const storage = new MemoryStorage(), store = new Store(storage);
  const wrong = upload('Demo Band, MC Guest, Made Up Show', withGuest);
  store.set(cacheKeyOf(ALONE, TITLE), { hit: true, at: Date.now(), r: { ...wrong, altv: 2, fam: 1 }, durFor: 200, ws: 1, wv: 1, wl: 1 });
  assert.equal(await shown(TITLE, ALONE, storage), 'alone');
});
