/* Version matching: bracketed version names, other recordings, alternative timings, timing fitted
   from another version, the song's length. All against a fake LRCLIB with made-up uploads. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Finder, cacheKeyOf, ALT_VERSION, SPLIT_VERSION } from '../src/lookup.ts';
import { Lrclib } from '../src/lrclib.ts';
import { MemoryStorage, Store } from '../src/cache.ts';
import { candidates, scoreResult, pick } from '../src/match.ts';
import { otherRecording, hasWordTiming } from '../src/record.ts';
import { tagMatch, versionTag, variantOf } from '../src/text.ts';
import { lineTimes, lineConsensus, timedLines } from '../src/timing.ts';
import { buildLyrics } from '../src/lyrics.ts';
import { fakeFetch } from '../demo/fake-lrclib.ts';
import { toLyricsfile } from '../demo/songs.ts';
import type { LrcRecord, Media } from '../src/types.ts';
import { virtualClock, placeholderLines, otherPlaceholderLines, times, synced, unsynced } from './helpers.ts';

const ARTIST = 'Demo Band';

async function find(records: LrcRecord[], track: { title: string; artist?: string; album?: string; duration: number }, store = new Store(new MemoryStorage())) {
  const clock = virtualClock();
  const urls: string[] = [];
  const lrclib = new Lrclib({ fetch: fakeFetch(records, { onRequest: (u) => urls.push(u) }), now: clock.now, sleep: clock.sleep });
  const media: Media = { title: track.title, artist: track.artist ?? ARTIST, album: track.album || '', duration: track.duration };
  const finder = new Finder({ lrclib, store, media, durationWaitMs: 0 });
  const r = await finder.lookup({ title: media.title, artist: media.artist, album: media.album }, new AbortController().signal);
  return { r, urls, store, media };
}
const firstTime = (r: LrcRecord) => lineTimes(r)[0] + (r.shift || 0);

test('titles are cleaned into candidates', () => {
  const c = candidates('Demo Band - Lantern Song (Official Video) [feat. Someone]', 'Demo Band VEVO');
  assert.deepEqual(c[0], { t: 'Demo Band - Lantern Song (Official Video) [feat. Someone]', a: 'Demo Band VEVO' });
  assert.ok(c.some((x) => x.t === 'Lantern Song' && x.a === 'Demo Band'), JSON.stringify(c));
});

test("a video's name after a dash is left out", () => {
  const c = candidates('Demo Band - Lantern Song - Official Music Video - Harbour Festival 2023 (Demo)', 'Demo Band');
  assert.ok(c.some((x) => x.t === 'Lantern Song' && x.a === 'Demo Band'), JSON.stringify(c));
  // A dash that's part of the song's name stays.
  assert.ok(candidates('Lantern Song - Night Version', 'Demo Band').some((x) => x.t === 'Lantern Song - Night Version'));
});

test('the version name in brackets counts', () => {
  assert.equal(versionTag('Lantern Song (Costa 2014) [feat. X] (Official Video)'), 'costa 2014');
  assert.equal(tagMatch('Lantern Song (Costa 2014)', 'Lantern Song (Costa 2014)'), 1);
  assert.equal(tagMatch('Lantern Song (Costa 2014)', 'Lantern Song (Coast 2014)'), -2);
  assert.equal(tagMatch('Lantern Song (Costa 2014)', 'Lantern Song'), -1);
  assert.equal(tagMatch('Lantern Song', 'Lantern Song (Coast 2014)'), 0);
  assert.equal(variantOf('Lantern Song (Some DJ Radio Edit)'), 'edit');
  assert.equal(variantOf('Lantern Song (Live)'), 'live');
  assert.equal(variantOf('Lantern Song'), '');
});

test('another recording (other words) is told from another upload of the same words', () => {
  const a = synced('Lantern Song (Costa 2014)', ARTIST, 200, otherPlaceholderLines(20), times(20));
  const b = synced('Lantern Song (Coast 2014)', ARTIST, 200, placeholderLines(20), times(20));
  const c = synced('Lantern Song (Coast 2014)', ARTIST, 200, placeholderLines(18), times(18, 11));
  assert.equal(otherRecording(a, b), true);
  assert.equal(otherRecording(b, c), false, 'same version name: not judged');
  const d = synced('Lantern Song', ARTIST, 200, placeholderLines(18), times(18, 11));
  assert.equal(otherRecording(b, d), false, 'same words under another name: the same recording');
});

test('a bracketed version name picks that version, and other versions are never alternative timings', async () => {
  const costa = synced('Lantern Song (Costa 2014)', ARTIST, 200, otherPlaceholderLines(20), times(20));
  const costaAlt = synced('Lantern Song (Costa 2014)', ARTIST, 201, otherPlaceholderLines(20), times(20, 12.5));
  const coast = synced('Lantern Song (Coast 2014)', ARTIST, 200, placeholderLines(20), times(20, 9));
  const plain = synced('Lantern Song', ARTIST, 200, placeholderLines(20, 3), times(20, 8));
  const { r } = await find([coast, plain, costa, costaAlt], { title: 'Lantern Song (Costa 2014)', duration: 200 });
  assert.ok(r);
  assert.ok([costa.id, costaAlt.id].includes(r.id), `picked ${r.trackName}`);
  const alts = r.alts || [];
  assert.ok(alts.every((a) => a.trackName === 'Lantern Song (Costa 2014)'), 'no other version among the alternatives: ' + alts.map((a) => a.trackName).join(', '));
  assert.ok(alts.some((a) => a.id === costaAlt.id || a.id === costa.id), 'the same version\'s other timing is kept');
});

test('the song\'s length picks between uploads (a live album copy is longer)', async () => {
  const words = placeholderLines(20);
  const studio = synced('Lantern Song', ARTIST, 200, words, times(20, 10));
  const longer = synced('Lantern Song', ARTIST, 215, words, times(20, 25));
  const a = await find([studio, longer], { title: 'Lantern Song', duration: 215 });
  assert.equal(a.r!.id, longer.id);
  const b = await find([studio, longer], { title: 'Lantern Song', duration: 200 });
  assert.equal(b.r!.id, studio.id);
});

test('an upload whose lines run past the end of the song is not used first', async () => {
  const words = placeholderLines(20);
  const tooLong = synced('Lantern Song', ARTIST, 150, words, times(20, 10, 9)); // last line at 181 s
  const fits = synced('Lantern Song', ARTIST, 152, words, times(20, 10, 6));
  const { r } = await find([tooLong, fits], { title: 'Lantern Song', duration: 151 });
  assert.equal(r!.id, fits.id);
});

test('alternative timings: the timing most uploads share is shown', async () => {
  const words = placeholderLines(20);
  const X = times(20, 10), Y = X.map((t) => t + 1.5);
  const lone = synced('Lantern Song', ARTIST, 200, words, X);
  const y1 = synced('Lantern Song', ARTIST, 200, words, Y);
  const y2 = synced('Lantern Song', ARTIST, 201, words, Y.map((t) => t + 0.02));
  const y3 = synced('Lantern Song', ARTIST, 199, words, Y.map((t) => t - 0.03));
  const { r } = await find([lone, y1, y2, y3], { title: 'Lantern Song', duration: 200 });
  assert.ok(Math.abs(firstTime(r!) - 11.5) < 0.1, `first line at ${firstTime(r!)}`);
  assert.ok(r!.votes! >= 3, 'backed by the three uploads');
  assert.ok((r!.alts || []).some((a) => a.id === lone.id), 'the other timing is kept as an alternative');
});

test('alternative timings: one misplaced line is moved where the other uploads agree', () => {
  const words = placeholderLines(20);
  const T = times(20, 10);
  const slip = T.slice(); slip[7] = T[7] + 2.4; // one line placed 2.4 s late (still before the next)
  const r = synced('Lantern Song', ARTIST, 200, words, slip);
  const o1 = synced('Lantern Song', ARTIST, 200, words, T.map((t) => t + 0.1));
  const o2 = synced('Lantern Song', ARTIST, 200, words, T.map((t) => t - 0.1));
  const fixed = lineConsensus(r, [o1, o2]);
  assert.deepEqual(fixed.moves, [[slip[7], T[7]]]);
  assert.ok(Math.abs(timedLines(fixed)[7].t - T[7]) < 0.01);
});

test('real word timing wins over line timing within about half a second', async () => {
  const words = placeholderLines(16);
  const T = times(16, 10);
  const lineOnly = synced('Lantern Song', ARTIST, 200, words, T);
  const wordTimed = synced('Lantern Song', ARTIST, 200, words, T.map((t) => t + 0.3), {
    hasWordSync: true, lyricsfile: toLyricsfile(words.map((x, i): [number, string] => [T[i] + 0.3, x]), 'Lantern Song', ARTIST),
  });
  const { r } = await find([lineOnly, wordTimed], { title: 'Lantern Song', duration: 200 });
  assert.equal(r!.id, wordTimed.id);
  assert.ok(hasWordTiming(r!));
  const model = buildLyrics(r!, { title: 'Lantern Song', artist: ARTIST, album: '', duration: 200 });
  assert.ok(model.hasWords && model.source === 'lyricsfile');
});

test('an upload of the right length wins over a longer one timed word by word', async () => {
  const words = placeholderLines(16);
  const T = times(16, 10);
  const lineOnly = synced('Lantern Song', ARTIST, 200, words, T);
  for (const longer of [204, 202, 201]) {
    const wordTimed = synced('Lantern Song', ARTIST, longer, words, T.map((t) => t + 0.3), {
      hasWordSync: true, lyricsfile: toLyricsfile(words.map((x, i): [number, string] => [T[i] + 0.3, x]), 'Lantern Song', ARTIST),
    });
    for (const order of [[wordTimed, lineOnly], [lineOnly, wordTimed]]) {
      const { r } = await find(order, { title: 'Lantern Song', duration: 200 });
      assert.equal(r!.duration, 200, `${longer} s upload, ${order[0] === lineOnly ? 'line timing' : 'word timing'} first`);
    }
  }
  // Saved before with the longer word-timed upload: looked up once more, unless it was the listener's pick.
  const long = synced('Lantern Song', ARTIST, 204, words, T.map((t) => t + 0.3), {
    hasWordSync: true, lyricsfile: toLyricsfile(words.map((x, i): [number, string] => [T[i] + 0.3, x]), 'Lantern Song', ARTIST),
  });
  for (const picked of [false, true]) {
    const store = new Store(new MemoryStorage());
    store.set(cacheKeyOf(ARTIST, 'Lantern Song'), { hit: true, at: Date.now(), r: { ...long, altv: ALT_VERSION, picked: picked || undefined }, durFor: 200, ws: SPLIT_VERSION, wv: 1 });
    const { r } = await find([long, lineOnly], { title: 'Lantern Song', duration: 200 }, store);
    assert.equal(r!.duration, picked ? 204 : 200, picked ? 'picked' : 'saved');
  }
  // Of the same length, the word timing still wins.
  const same = synced('Lantern Song', ARTIST, 200, words, T.map((t) => t + 0.3), {
    hasWordSync: true, lyricsfile: toLyricsfile(words.map((x, i): [number, string] => [T[i] + 0.3, x]), 'Lantern Song', ARTIST),
  });
  assert.equal(pick([lineOnly, same], { t: 'Lantern Song', a: ARTIST }, 200)!.id, same.id);
});

test('word timing the search leaves out is still found through the exact match', async () => {
  const words = placeholderLines(16);
  const T = times(16, 10);
  const lineOnly = synced('Lantern Song', ARTIST, 200, words, T);
  const wordTimed = synced('Lantern Song', ARTIST, 200, words, T.map((t) => t + 0.1), {
    hasWordSync: true, lyricsfile: toLyricsfile(words.map((x, i): [number, string] => [T[i] + 0.1, x]), 'Lantern Song', ARTIST),
  });
  const clock = virtualClock();
  const lrclib = new Lrclib({
    now: clock.now, sleep: clock.sleep,
    fetch: (url, init) => {
      const search = url.includes('/api/search');
      return fakeFetch(search ? [lineOnly] : [wordTimed, lineOnly])(url, init); // a search crowded with copies, as on popular songs
    },
  });
  const media: Media = { title: 'Lantern Song', artist: ARTIST, album: '', duration: 200 };
  const r = await new Finder({ lrclib, store: new Store(new MemoryStorage()), media, durationWaitMs: 0 }).lookup({ title: media.title, artist: media.artist, album: '' }, new AbortController().signal);
  assert.equal(r!.id, wordTimed.id);
  assert.ok(hasWordTiming(r!));
});

test('word timing from an upload of another length, when its lines fall where this one\'s do', async () => {
  const words = placeholderLines(16);
  const T = times(16, 10); // the last line well before either end
  // YouTube's entry runs 19 s past the song; the word-timed upload is the song alone, and its word
  // timing joins the lines in pairs.
  const lineOnly = synced('Lantern Song', ARTIST, 262, words, T);
  const paired = words.flatMap((x, i): [number, string][] => (i % 2 ? [] : [[T[i] + 0.2, x + ' ' + (words[i + 1] || '')]]));
  const wordTimed = synced('Lantern Song', ARTIST, 243, words, T.map((t) => t + 0.2), {
    hasWordSync: true, lyricsfile: toLyricsfile(paired, 'Lantern Song', ARTIST),
  });
  // Many copies of the long entry's line timing, as on a popular song.
  const copies = [1, 2, 3, 4, 5].map(() => synced('Lantern Song', ARTIST, 262, words, T));
  const store = new Store(new MemoryStorage());
  for (const uploads of [[lineOnly, wordTimed], [lineOnly, ...copies, wordTimed]]) {
    const { r } = await find(uploads, { title: 'Lantern Song', duration: 262 }, new Store(new MemoryStorage()));
    assert.equal(r!.id, wordTimed.id, uploads.length + ' uploads');
    assert.ok(hasWordTiming(r!));
  }
  // Saved before with the line timing alone, it's looked up once more.
  const key = cacheKeyOf(ARTIST, 'Lantern Song');
  store.set(key, { hit: true, at: Date.now(), r: { ...lineOnly, altv: ALT_VERSION }, durFor: 262, ws: SPLIT_VERSION });
  const again = await find([lineOnly, wordTimed], { title: 'Lantern Song', duration: 262 }, store);
  assert.equal(again.r!.id, wordTimed.id);
  // Timed differently (another mix, say): the line timing for this length stays.
  const elsewhere = synced('Lantern Song', ARTIST, 243, words, T.map((t) => t - 6), {
    hasWordSync: true, lyricsfile: toLyricsfile(words.map((x, i): [number, string] => [T[i] - 6, x]), 'Lantern Song', ARTIST),
  });
  const other = await find([lineOnly, elsewhere], { title: 'Lantern Song', duration: 262 });
  assert.equal(other.r!.id, lineOnly.id);
});

test('timing fitted from another version: only unsynced words for this length', async () => {
  const words = placeholderLines(12);
  const shortText = unsynced('Lantern Song (Radio Size)', ARTIST, 90, words);
  const full = synced('Lantern Song', ARTIST, 105, words, times(12, 22, 6)); // lines at 22..88 s
  const { r } = await find([shortText, full], { title: 'Lantern Song (Radio Size)', duration: 90 });
  assert.ok(r && r.fit, 'fitted');
  assert.equal(r.fit!.from, full.id);
  assert.equal(r.fit!.a, 1);
  assert.equal(r.fit!.b, -15, 'moved by the difference in length (a shorter intro)');
  assert.ok(Math.abs(firstTime(r) - 7) < 0.01);
  const model = buildLyrics(r, { title: 'Lantern Song (Radio Size)', artist: ARTIST, album: '', duration: 90 });
  assert.equal(model.kind, 'synced');
  assert.equal(model.fit, true);
});

test('timing fitted from another version: the same song at another pace is stretched', async () => {
  const words = placeholderLines(12);
  const slowText = unsynced('Lantern Song (Slow Night)', ARTIST, 260, words);
  const full = synced('Lantern Song', ARTIST, 200, words, times(12, 10, 15)); // lines at 10..175 s
  const { r } = await find([slowText, full], { title: 'Lantern Song (Slow Night)', duration: 260 });
  assert.ok(r && r.fit);
  assert.equal(r.fit!.a, 1.3);
  assert.ok(Math.abs(firstTime(r) - 13) < 0.01);
});

test('nothing of this length at all: another version\'s timing, moved by the difference', async () => {
  const words = placeholderLines(12);
  const other = synced('Lantern Song', ARTIST, 112, words, times(12, 25, 7)); // last line at 102 s, runs past 90 s
  const copy = synced('Lantern Song', ARTIST, 112, words, times(12, 25, 7));
  const { r } = await find([other, copy], { title: 'Lantern Song', duration: 90 });
  assert.ok(r);
  assert.equal(r.shift, -22, 'a shorter intro, most likely');
  assert.ok(Math.abs(firstTime(r) - 3) < 0.01);
});

test('nothing of this length at all, and moving would not fit: stretched to this length', async () => {
  const words = placeholderLines(12);
  const other = synced('Lantern Song', ARTIST, 112, words, times(12, 20, 7)); // moving by -22 s would start before 0
  const { r } = await find([other], { title: 'Lantern Song', duration: 90 });
  assert.ok(r && r.fit);
  assert.ok(Math.abs(r.fit!.a - 90 / 112) < 0.001);
  assert.ok(Math.abs(firstTime(r) - 20 * 90 / 112) < 0.02);
});

test('scoring: titles and artists that clearly differ are never picked', () => {
  const words = placeholderLines(8);
  const c = { t: 'Lantern Song', a: ARTIST };
  assert.equal(scoreResult(synced('Completely Different', ARTIST, 200, words, times(8)), c, 200), -Infinity);
  assert.equal(scoreResult(synced('Lantern Song', 'Someone Else Entirely', 200, words, times(8)), c, 200), -Infinity);
  const live = synced('Lantern Song (Live)', ARTIST, 200, words, times(8));
  const studio = synced('Lantern Song', ARTIST, 200, words, times(8));
  assert.equal(pick([live, studio], c, 200)!.id, studio.id);
});

test('a song named after what it was made for, with its own name in brackets, finds that name', async () => {
  const words = placeholderLines(10);
  const song = { ...synced('Lantern Song', ARTIST, 200, words, times(10)), albumName: 'Harbour Game Theme (Lantern Song)' };
  const c = { t: 'Harbour Game Theme (Lantern Song)', a: ARTIST };
  assert.equal(pick([song], c, 200)!.id, song.id);
  // Only the whole bracket, only with the artist, and never a version or the upload's description.
  assert.equal(pick([song], { t: 'Harbour Game Theme (Lantern Song)', a: '' }, 200), null);
  assert.equal(pick([synced('Live', ARTIST, 200, words, times(10))], { t: 'Lantern Song (Live)', a: ARTIST }, 200), null);
  assert.equal(pick([synced('Official Video', ARTIST, 200, words, times(10))], { t: 'Lantern Song (Official Video)', a: ARTIST }, 200), null);
  assert.equal(pick([synced('Lantern', ARTIST, 200, words, times(10))], { t: 'Harbour Game Theme (Lantern Song)', a: ARTIST }, 200), null);
  // And through a whole lookup: LRCLIB's field search can't find it, its free search can.
  const { r } = await find([song], { title: 'Harbour Game Theme (Lantern Song)', album: 'Harbour Game Theme (Lantern Song)', duration: 200 });
  assert.equal(r && r.id, song.id);
});

test('"not found" saved before matching got better is looked up again; a new one is kept', async () => {
  const title = 'Harbour Game Theme (Lantern Song)';
  const song = { ...synced('Lantern Song', ARTIST, 200, placeholderLines(10), times(10)), albumName: title };
  const store = new Store(new MemoryStorage());
  store.set(cacheKeyOf(ARTIST, title), { hit: false, at: Date.now() });
  const again = await find([song], { title, duration: 200 }, store);
  assert.equal(again.r && again.r.id, song.id);

  const other = new Store(new MemoryStorage());
  await find([], { title, duration: 200 }, other);
  const kept = await find([song], { title, duration: 200 }, other);
  assert.equal(kept.r, null);
  assert.equal(kept.urls.length, 0, 'a fresh miss is remembered for a while');
});

test('a song with many one-word lines keeps its other timings; saved before, it is looked up again', async () => {
  // Every other line a single shouted word, a line every 2.5 s: lots of short lines, but sung lines.
  const texts = placeholderLines(20).flatMap((l) => [l.split(' ')[0], l]);
  const early = synced('Lantern Song', ARTIST, 200, texts, times(texts.length, 10, 2.5));
  const late = synced('Lantern Song', ARTIST, 200, texts, times(texts.length, 11, 2.5));
  const lateCopy = synced('Lantern Song', ARTIST, 201, texts, times(texts.length, 11, 2.5));
  const store = new Store(new MemoryStorage());
  const { r } = await find([early, late, lateCopy], { title: 'Lantern Song', duration: 200 }, store);
  assert.ok(r && (r.alts || []).length >= 1, 'the other timing is kept for the version picker');

  // Saved by the old check, which set every other upload aside: asked again, once.
  const old = new Store(new MemoryStorage());
  old.set(cacheKeyOf(ARTIST, 'Lantern Song'), { hit: true, at: Date.now(), durFor: 200, r: { ...early, altv: 2, fam: 1 } });
  const again = await find([early, late, lateCopy], { title: 'Lantern Song', duration: 200 }, old);
  assert.ok(again.urls.length > 0);
  assert.ok(again.r && (again.r.alts || []).length >= 1);
  const third = await find([early, late, lateCopy], { title: 'Lantern Song', duration: 200 }, old);
  assert.equal(third.urls.length, 0, 'then kept');
});

test('the cache: a second lookup asks LRCLIB nothing; misses are remembered for a while', async () => {
  const words = placeholderLines(12);
  const rec = synced('Lantern Song', ARTIST, 200, words, times(12));
  const store = new Store(new MemoryStorage());
  const a = await find([rec], { title: 'Lantern Song', duration: 200 }, store);
  assert.ok(a.urls.length > 0);
  const b = await find([rec], { title: 'Lantern Song', duration: 200 }, store);
  assert.equal(b.urls.length, 0, 'answered from the cache');
  assert.equal(b.r!.id, rec.id);
  const miss1 = await find([], { title: 'Nobody Uploaded This', duration: 100 }, store);
  assert.equal(miss1.r, null);
  const miss2 = await find([], { title: 'Nobody Uploaded This', duration: 100 }, store);
  assert.equal(miss2.urls.length, 0, 'a miss is remembered');
});

test('the cache keeps only the most recently played songs', () => {
  const st = new MemoryStorage(), store = new Store(st);
  for (let i = 0; i < 320; i++) store.set('artist|song ' + i, { hit: true, at: 1000 + i, r: { id: i } });
  store.set('tr:english:x', { t: {} });
  const dropped = store.prune(0);
  assert.equal(dropped, 20);
  assert.equal(store.get('artist|song 0'), null);
  assert.ok(store.get('artist|song 319'));
  assert.ok(store.get('tr:english:x'), 'translations stay');
});

test('lyrics picked by hand are kept however many songs play after', () => {
  const store = new Store(new MemoryStorage());
  store.set('pick|artist|old song', { at: 1, r: { id: 7 }, k: 'lrclib:7' });
  store.set('artist|old song', { hit: true, at: 1, r: { id: 8 } });
  for (let i = 0; i < 400; i++) for (const source of ['', 'amll|', 'lrcred|', 'unison3|', 'betterapi|']) store.set(source + 'artist|song ' + i, { at: 1000 + i, r: { id: i } });
  store.prune(0);
  assert.ok(store.get('pick|artist|old song'), 'after the usual clean-up');
  store.prune(0.0001);
  assert.ok(store.get('pick|artist|old song'), 'and when the storage is full');
  assert.equal(store.get('artist|old song'), null, 'the lyrics looked up for it still go');
});

test("Spotify's version after a dash is the version in brackets (Old Town Road - Remix)", async () => {
  const { nameToAsk } = await import('../src/unison.ts');
  const { versionTag } = await import('../src/text.ts');
  const spotify = { title: 'Old Town Road (feat. Billy Ray Cyrus) - Remix', artist: 'Lil Nas X, Billy Ray Cyrus' };
  const ytm = { title: 'Old Town Road (Remix) (feat. Billy Ray Cyrus)', artist: 'Lil Nas X' };
  assert.deepEqual(nameToAsk(spotify as never), nameToAsk(ytm as never));
  assert.equal(nameToAsk(spotify as never)!.t, 'Old Town Road (Remix)');
  assert.equal(versionTag(spotify.title), 'remix');
  // A remaster is the song itself.
  assert.equal(versionTag('Here Comes the Sun - Remastered 2009'), '');
  assert.equal(nameToAsk({ title: 'Here Comes the Sun - Remastered 2009', artist: 'The Beatles' } as never)!.t, 'Here Comes the Sun');
});

test('a radio edit after a dash is the song itself (Toca Toca - Radio Edit)', async () => {
  const { nameToAsk } = await import('../src/unison.ts');
  const { variantOf } = await import('../src/text.ts');
  const c = nameToAsk({ title: 'Toca Toca - Radio Edit', artist: 'Fly Project' } as never)!;
  assert.equal(c.t, 'Toca Toca');
  assert.equal(variantOf(c.t), variantOf('Toca Toca'));
  assert.equal(nameToAsk({ title: 'Song - Single Version', artist: 'A' } as never)!.t, 'Song');
});
