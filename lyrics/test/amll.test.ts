/* AMLL TTML DB: its list of songs, finding a song in it, its files, and its place among the
   sources. All songs, people and lines are made up. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { AMLL_DB, Amll, amllRecordOf, filesOf, findSongs, fitsLength, isGithubLogin, readIndex } from '../src/amll.ts';
import { MemoryStorage, Store } from '../src/cache.ts';
import { LyricsEngine } from '../src/engine.ts';
import { hasSynced, hasWordTiming } from '../src/record.ts';
import { LYRICS_PRIORITY, rankOf } from '../src/unison.ts';
import { fakeResponse } from '../demo/fake-lrclib.ts';
import type { FetchLike } from '../src/lrclib.ts';
import type { LrcRecord, Media } from '../src/types.ts';

type Meta = Record<string, string[]>;
const entry = (meta: Meta, raw = '1700000000000-1-aaaaaaaa.ttml') => JSON.stringify({ metadata: Object.entries(meta), rawLyricFile: raw });
const boats: Meta = { musicName: ['Paper Boats'], artists: ['Demo Band'], album: ['Harbour'], ncmMusicId: ['111'], spotifyId: ['abc123'], ttmlAuthorGithubLogin: ['lyric-maker'] };
const INDEX = [
  entry({ ...boats, ttmlAuthorGithubLogin: ['first-try'] }),
  entry({ musicName: ['纸船', 'Paper Boats (Live)'], artists: ['Demo Band'], ncmMusicId: ['222'] }, '1700000000001-2-bbbbbbbb.ttml'),
  entry({ musicName: ['Stone Bridges'], artists: ['Other Band', 'Guest Singer'], appleMusicId: ['333'] }, '1700000000002-3-cccccccc.ttml'),
  'not json',
  entry({ musicName: ['No Ids'], artists: ['Nobody'] }, '../../etc.ttml'),
  entry(boats, '1700000000003-1-dddddddd.ttml'), // sent in again: replaces the first
].join('\n');

const p = (t: number, words: [string, number, number][]) => `<p begin="${t}" end="${words[words.length - 1][2]}">` + words.map(([w, a, b]) => `<span begin="${a}" end="${b}">${w}</span>`).join(' ') + '</p>';
const ttml = (end = 95) => '<tt><head><metadata><amll:meta key="musicName" value="not a lyric"/></metadata></head>'
  + `<body dur="${end}"><div>` + p(1, [['Paper', 1, 1.5], ['boats', 1.5, 2]]) + p(3, [['drift', 3, 3.5], ['away', 3.5, end]]) + '</div></body></tt>';
const media = (o: Partial<Media> = {}) => ({ title: 'Paper Boats', artist: 'Demo Band', album: 'Harbour', duration: 100, videoId: 'abcdefghijk', ...o }) as Media;
const signal = new AbortController().signal;

test('the list: a song sent in again replaces the one before; lines it can\'t use are skipped', () => {
  const list = readIndex(INDEX);
  assert.deepEqual(list.map((s) => s.names[0]), ['纸船', 'Stone Bridges', 'Paper Boats']);
  const b = list[2];
  assert.equal(b.by, 'lyric-maker');
  assert.equal(b.raw, '1700000000003-1-dddddddd.ttml');
  assert.deepEqual(filesOf(b), ['ncm-lyrics/111.ttml', 'spotify-lyrics/abc123.ttml', 'raw-lyrics/1700000000003-1-dddddddd.ttml']);
  assert.deepEqual(filesOf(list[1]), ['am-lyrics/333.ttml', 'raw-lyrics/1700000000002-3-cccccccc.ttml']);
  // Only GitHub logins are kept as names to link to.
  assert.equal(isGithubLogin('lyric-maker'), true);
  for (const bad of ['-dash', 'a/b', 'x'.repeat(40), '', 7]) assert.equal(isGithubLogin(bad), false);
  // Ids and file names that aren't plain are dropped, so only the song's own files are read.
  const odd = readIndex(entry({ ...boats, ncmMusicId: ['1/../2'], ttmlAuthorGithubLogin: ['<b>'] }, 'bad name.ttml'));
  assert.deepEqual(odd.map((s) => [filesOf(s), s.by]), [[['spotify-lyrics/abc123.ttml'], '']]);
  assert.equal(readIndex(entry({ musicName: ['x'], artists: ['y'], ncmMusicId: ['../1'] }, 'bad name.ttml')).length, 0);
});

test('a song is found by its name, version and artist, in any of the names it\'s listed under', () => {
  const list = readIndex(INDEX);
  const find = (title: string, artist: string) => findSongs(list, { t: title, a: artist }).map((s) => s.names[0]);
  assert.deepEqual(find('Paper Boats', 'Demo Band'), ['Paper Boats']);
  assert.deepEqual(find('Paper Boats (Live)', 'Demo Band'), ['纸船']); // its other name
  assert.deepEqual(find('Paper Boats (Remix)', 'Demo Band'), []); // another version
  assert.deepEqual(find('Paper Boats', 'Someone Else'), []);
  assert.deepEqual(find('Stone Bridges', 'Guest Singer'), ['Stone Bridges']); // one of its artists
  assert.deepEqual(find('Glass Towers', 'Demo Band'), []);
});

test('its file: word timing credited to AMLL and whoever timed it, nothing from its header, never Better Lyrics', () => {
  const song = readIndex(INDEX)[2];
  const r = amllRecordOf(ttml(), song, 'ncm-lyrics/111.ttml')!;
  assert.equal(hasWordTiming(r), true);
  assert.equal(r.unison!.amll, 'lyric-maker');
  assert.equal(r.lyricsfile!.includes('not a lyric'), false);
  assert.match(LYRICS_PRIORITY[rankOf(r)][0], /^AMLL TTML DB: timed by word/);
  const line = amllRecordOf('<tt><body><div><p begin="1" end="2">Paper boats</p><p begin="3" end="95">drift away</p></div></body></tt>', song, 'x.ttml')!;
  assert.equal(hasSynced(line), true);
  assert.match(LYRICS_PRIORITY[rankOf(line)][0], /^AMLL TTML DB: timed by line/);
  assert.equal(amllRecordOf('<tt><body></body></tt>', song, 'x.ttml'), null);
});

test('lyrics for another length of the song don\'t fit: past its end, or ending long before it', () => {
  assert.equal(fitsLength(ttml(95), 100), true);
  assert.equal(fitsLength(ttml(101.5), 100), true); // (a little over is the song fading out)
  assert.equal(fitsLength(ttml(110), 100), false); // a longer version
  assert.equal(fitsLength(ttml(40), 100), false); // a shorter one
  assert.equal(fitsLength(ttml(95), 0), false); // the length isn't known
});

function asking(answer: (path: string) => { status: number; body?: unknown; headers?: Record<string, string> }, o: { now?: () => number } = {}) {
  const paths: string[] = [];
  const fetch = (async (url: string) => {
    assert.ok(url.startsWith(AMLL_DB));
    const path = url.slice(AMLL_DB.length);
    paths.push(path);
    return fakeResponse(answer(path));
  }) as unknown as FetchLike;
  return { paths, amll: new Amll(new Store(new MemoryStorage()), { fetch, durationWaitMs: 0, ...o }) };
}
const db = (files: Record<string, string> = { 'ncm-lyrics/111.ttml': ttml() }) => (path: string) =>
  path === 'metadata/raw-lyrics-index.jsonl' ? { status: 200, body: INDEX } : path in files ? { status: 200, body: files[path] } : { status: 404, body: '' };

test('the list is read once, a song not in it asks for nothing, and a song in it reads one file', async () => {
  const { paths, amll } = asking(db());
  amll.warm();
  assert.equal(await amll.find(media({ title: 'Glass Towers', videoId: 'bcdefghijkl' }), signal), null);
  assert.deepEqual(paths, ['metadata/raw-lyrics-index.jsonl']);
  const r = await amll.find(media(), signal);
  assert.equal(r!.unison!.amll, 'lyric-maker');
  assert.equal(r!.id, 'amll:ncm-lyrics/111.ttml');
  assert.ok(await amll.find(media(), signal)); // saved
  assert.deepEqual(paths, ['metadata/raw-lyrics-index.jsonl', 'ncm-lyrics/111.ttml']);
});

test('a file missing from one folder is read from the next; a file that doesn\'t fit isn\'t tried again that day', async () => {
  const next = asking(db({ 'spotify-lyrics/abc123.ttml': ttml() }));
  assert.ok(await next.amll.find(media(), signal));
  assert.deepEqual(next.paths.slice(1), ['ncm-lyrics/111.ttml', 'spotify-lyrics/abc123.ttml']);
  let t = 1000;
  const longer = asking(db({ 'ncm-lyrics/111.ttml': ttml(180) }), { now: () => t });
  assert.equal(await longer.amll.find(media(), signal), null);
  assert.equal(await longer.amll.find(media(), signal), null);
  assert.equal(longer.paths.length, 2);
  t += 25 * 60 * 60 * 1000;
  await longer.amll.find(media(), signal);
  assert.deepEqual(longer.paths.slice(2), ['metadata/raw-lyrics-index.jsonl', 'ncm-lyrics/111.ttml']); // the list is read again too
});

test('without the list (offline, or told to slow down) there\'s no answer, and it isn\'t asked for again at once', async () => {
  let t = 1000;
  const down = asking(() => ({ status: 503, body: '' }), { now: () => t });
  assert.equal(await down.amll.find(media(), signal), null);
  assert.equal(await down.amll.find(media(), signal), null);
  assert.equal(down.paths.length, 1);
  t += 11 * 60 * 1000;
  await down.amll.find(media(), signal);
  assert.equal(down.paths.length, 2);
  const slow = asking(() => ({ status: 429, body: '', headers: { 'Retry-After': '3600' } }), { now: () => t });
  assert.equal(await slow.amll.find(media(), signal), null);
  t += 20 * 60 * 1000;
  assert.equal(await slow.amll.find(media(), signal), null);
  assert.equal(slow.paths.length, 1);
});

/* ---------- among the sources ---------- */

const lrclibLine: LrcRecord = { id: 2, trackName: 'Paper Boats', artistName: 'Demo Band', duration: 100, syncedLyrics: '[00:01.00]Paper boats\n[00:03.00]drift away' };
const until = async (cond: () => boolean) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > 4000) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); } };

test('its word timing comes before LRCLIB\'s line timing, credited to AMLL and not reportable', async () => {
  const fetch = (async (url: string) => {
    if (url.startsWith(AMLL_DB)) return fakeResponse(db()(url.slice(AMLL_DB.length)));
    if (url.includes('lrclib')) return fakeResponse({ status: 200, body: url.includes('/search') ? [lrclibLine] : lrclibLine });
    return fakeResponse({ status: 404, body: {} });
  }) as unknown as FetchLike;
  const e = new LyricsEngine({ fetch, storage: new MemoryStorage(), debounceMs: 0, durationWaitMs: 0 });
  e.setTrack({ title: 'Paper Boats', artist: 'Demo Band', album: '', duration: 100, videoId: 'abcdefghijk' });
  await until(() => !!e.model.credit);
  assert.equal(e.model.credit!.amll, 'lyric-maker');
  assert.equal(e.model.hasWords, true);
  assert.equal(e.canReport(), false);
});

