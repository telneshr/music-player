/* Timings from telnes.de: used only for exactly the words LRCLIB has. All lines are made up. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTiming, textCheck, textLines, type OwnTiming } from '../src/owntiming.ts';
import { checkShared, readShift, sameSong, sharedUpload, siteSong, TELNES_DE } from '../src/telnesde.ts';
import { MemoryStorage } from '../src/cache.ts';
import { LyricsEngine } from '../src/engine.ts';
import { fakeResponse } from '../demo/fake-lrclib.ts';
import type { FetchLike } from '../src/lrclib.ts';
import type { LrcRecord } from '../src/types.ts';

const upload: LrcRecord = {
  id: 123456, trackName: 'Paper Boats', artistName: 'Demo Band', duration: 30,
  syncedLyrics: '[00:02.00]Paper boats on the river\n[00:05.00][Chorus]\n[00:06.00]drift  away\n[00:09.00]',
  plainLyrics: 'Paper boats on the river\n[Chorus]\ndrift away',
};
const w = (t: number | null, end: number | null = null) => ({ t, end });
const timing = (o: Partial<OwnTiming> = {}): OwnTiming => ({
  song: 'Paper Boats', artist: 'Demo Band', length: 30, lrclib: 123456, check: textCheck(textLines(upload)),
  lines: [[w(2, 2.4), w(2.4), w(null), w(3.1, 3.4), w(3.4, 4.5)], null, [w(6), w(6.6)]], ...o,
});
const song = { title: 'Paper Boats', artist: 'Demo Band', album: '', duration: 30, videoId: 'abcdefghijk' };
const until = async (cond: () => boolean) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > 4000) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); } };

function engine(site: { status: number; body?: string }, asked: { url: string; key: string | undefined }[] = []) {
  const fetch = (async (url: string, init?: { headers?: Record<string, string> }) => {
    if (url.startsWith(TELNES_DE)) {
      asked.push({ url, key: init?.headers?.['X-Telnes-Key'] });
      return { status: site.status, ok: site.status === 200, headers: { get: () => null }, json: async () => JSON.parse(site.body || '{}'), text: async () => site.body ?? '' };
    }
    if (url.includes('lrclib')) return fakeResponse({ status: 200, body: url.includes('/search') ? [upload] : upload });
    return fakeResponse({ status: 404, body: {} });
  }) as unknown as FetchLike;
  return new LyricsEngine({ fetch, storage: new MemoryStorage(), debounceMs: 0, durationWaitMs: 0 });
}

test('a shared timing is used only for the same upload and exactly its words', () => {
  assert.ok(typeof checkShared(upload, formatTiming(timing())) === 'object');
  assert.equal(checkShared(upload, formatTiming(timing({ lrclib: 999 }))), 'mismatch');
  // Same number of words per line but changed text: used for one's own file, not for one from the site.
  assert.equal(checkShared(upload, formatTiming(timing({ check: '00000000' }))), 'mismatch');
  assert.equal(checkShared(upload, 'not a timing file'), 'failed');
});

test('get timing from telnes.de: asked by the LRCLIB id with the app key, then shown and kept', async () => {
  const asked: { url: string; key: string | undefined }[] = [];
  const e = engine({ status: 200, body: formatTiming(timing()) }, asked);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  assert.equal(e.canGetSharedTiming(), true);
  assert.equal(await e.getSharedTiming(), 'ok');
  assert.equal(asked.length, 1);
  assert.equal(asked[0].url, TELNES_DE + '/api/timing/123456');
  assert.ok(asked[0].key && asked[0].key.length > 10);
  assert.equal(e.model.mine, 123456);
  assert.equal(e.model.hasWords, true);
  assert.equal(e.ownTimingMade(e.key), 'hand');
  // Kept as the song's own timing: the menu entry goes (a timing by hand isn't replaced).
  assert.equal(e.canGetSharedTiming(), false);
  // And it can be sent back: names and times only, no words.
  const d = JSON.parse(e.telnesDeDraft()!);
  assert.equal(d.key, 'demo band|paper boats');
  assert.equal(d.lrclib, 123456);
  assert.equal(d.source, 'telnes-sync');
  for (const x of ['river', 'drift', 'Chorus']) assert.equal(JSON.stringify(d).includes(x), false);
});

test('nothing on telnes.de, a different text, or no answer: nothing changes', async () => {
  for (const [site, said] of [
    [{ status: 404 }, 'none'],
    [{ status: 200, body: formatTiming(timing({ check: 'abcdef12' })) }, 'mismatch'],
    [{ status: 500 }, 'failed'],
  ] as const) {
    const e = engine(site);
    e.setTrack(song);
    await until(() => e.model.kind === 'synced');
    assert.equal(await e.getSharedTiming(), said);
    assert.equal(e.model.mine, undefined);
    assert.equal(e.ownTimingMade(e.key), null);
  }
});

test('telnes.de is asked by itself, once a song, only when nothing of the person\'s own is there', async () => {
  const asked: { url: string; key: string | undefined }[] = [];
  const e = engine({ status: 200, body: formatTiming(timing()) }, asked);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  e.autoSharedTiming();
  await until(() => e.model.mine === 123456);
  assert.equal(asked.length, 1);
  // Approved on the site, so it's telnes sync here.
  assert.deepEqual(e.localSync(), { checked: true });
  e.autoSharedTiming();
  assert.equal(asked.length, 1);

  // Nothing there: asked once, nothing changes, not asked again this session.
  const none: { url: string; key: string | undefined }[] = [];
  const n = engine({ status: 404 }, none);
  n.setTrack(song);
  await until(() => n.model.kind === 'synced');
  n.autoSharedTiming();
  n.autoSharedTiming();
  await new Promise((r) => setTimeout(r, 30));
  // (Once by LRCLIB's upload, and once by the song's name.)
  assert.deepEqual(none.map((x) => x.url.slice(TELNES_DE.length)), ['/api/timing/123456', '/api/search?q=paper%20boats']);
  assert.equal(n.model.mine, undefined);
});

test('telnes.de not answering isn\'t taken for "none there": asked again later, not at once', async () => {
  const site = { status: 500, body: formatTiming(timing()) }, asked: { url: string; key: string | undefined }[] = [];
  const e = engine(site, asked);
  let now = Date.now();
  (e as unknown as { now: () => number }).now = () => now;
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  e.autoSharedTiming();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(asked.length, 1);
  site.status = 200;
  e.autoSharedTiming();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(asked.length, 1);
  now += 6 * 60000;
  e.autoSharedTiming();
  await until(() => e.model.mine === 123456);
});

test('telnes.de refusing telnes: known after two requests, asked again later for the score too, and over once it answers', async () => {
  const site = { status: 401, body: '{}' }, asked: { url: string; key: string | undefined }[] = [];
  const e = engine(site, asked);
  let now = Date.now();
  (e as unknown as { now: () => number }).now = () => now;
  const songs = () => asked.filter((x) => x.url.includes('/api/song')).length;
  const wait = () => new Promise((r) => setTimeout(r, 30));
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  assert.equal(e.siteSilent(), false);
  e.loadSiteReview();
  await wait();
  assert.equal(songs(), 1); // (refused: not asked by the upload as well)
  assert.equal(e.siteSilent(), false); // (once can be the connection)
  e.autoSharedTiming();
  await wait();
  assert.equal(e.siteSilent(), true);
  e.loadSiteReview();
  await wait();
  assert.equal(songs(), 1); // (not at once)
  site.status = 200; site.body = JSON.stringify({ source: 'LRCLIB', review: { score: 8, notes: [], explicit: null } });
  now += 6 * 60000;
  e.loadSiteReview();
  await until(() => !!e.siteReview());
  assert.equal(e.siteReview()!.score, 8);
  assert.equal(e.siteSilent(), false);
  now += 60 * 60000;
  e.loadSiteReview();
  await wait();
  assert.equal(songs(), 2); // (answered: once a session)
});

test('"not there" is an answer, and no answer isn\'t "not there"', async () => {
  const f = (status: number, body = '{}') => (async () => ({ status, ok: status === 200, headers: { get: () => null }, json: async () => JSON.parse(body), text: async () => body })) as unknown as FetchLike;
  const gone = (async () => { throw new TypeError('Failed to fetch'); }) as unknown as FetchLike;
  assert.equal(await siteSong(f(404), 'a|b', 5), null);
  assert.equal(await siteSong(f(403), 'a|b', 5), 'failed');
  assert.equal(await siteSong(gone, 'a|b', 5), 'failed');
  assert.equal(await sharedUpload(f(200, '[]'), 'Paper Boats', 'Demo Band'), null);
  assert.equal(await sharedUpload(f(500), 'Paper Boats', 'Demo Band'), 'failed');
  assert.equal(await sharedUpload(gone, 'Paper Boats', 'Demo Band'), 'failed');
});

test('a moved timing is read for every kind of lyrics entry, and nothing else', () => {
  const ok = ['123456', 'lrcred:USABC1234567', 'unison:42', 'amll:1699-ab_c.ttml', 'betterlyrics:dQw4w9WgXcQ', 'betterlyrics:demo band|paper boats', 'betterlyrics:đorđe primjer|šećer i so', 'betterlyrics:藤井 風|きらり'];
  for (const entry of ok) assert.deepEqual(readShift({ shift: { entry, ms: -350 } }), { entry, ms: -350 }, entry);
  for (const entry of ['', 'words: more words', 'unison:', 'betterlyrics:a\nb', 'betterlyrics:' + 'a'.repeat(161)]) assert.equal(readShift({ shift: { entry, ms: 100 } }), null, entry);
});

test('telnes.de never replaces a timing made here', async () => {
  const asked: { url: string; key: string | undefined }[] = [];
  const e = engine({ status: 200, body: formatTiming(timing()) }, asked);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, 2.9, 3.2, 3.6], [], [6.2, 6.7]]), true);
  e.autoSharedTiming();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(asked.length, 0);
});

test('Send to telnes.de: a timing made here goes once it is marked right (by hand or AI); scored lyrics send their source', async () => {
  const e = engine({ status: 404 });
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  assert.equal(e.telnesDeDraft(), null); // (nothing checked yet)
  // Scored (t✓): the source goes, no timing.
  e.setReview({ score: 9, notes: [], explicit: null });
  const scored = JSON.parse(e.telnesDeDraft()!);
  assert.equal(scored.source, 'LRCLIB');
  assert.equal(scored.timing, undefined);
  assert.equal(scored.video, 'abcdefghijk'); // (the song's YouTube video, for its page on telnes.de)
  // No score (2026-12-10): still a check, sent with score 0; forgetting it sends nothing.
  e.setReview({ score: 0, notes: ['ok'], explicit: null });
  assert.deepEqual(JSON.parse(e.telnesDeDraft()!).review, { score: 0, notes: ['ok'], explicit: null });
  e.setReview(null);
  assert.equal(e.telnesDeDraft(), null);
  // Timed by the AI: not until the person says the timing is right.
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, 2.9, 3.2, 3.6], [], [6.2, 6.7]]), true);
  assert.equal(e.telnesDeDraft(), null);
  e.checkLocalSync(true);
  const d = JSON.parse(e.telnesDeDraft()!);
  assert.equal(d.source, 'telnes-sync');
  assert.equal(d.lrclib, 123456);
  assert.match(d.timing, /made: ai/);
  for (const x of ['river', 'drift', 'Chorus']) assert.equal(JSON.stringify(d).includes(x), false);
});

test('the score goes to telnes.de with the song: score, notes (20 at most) and explicit', async () => {
  const e = engine({ status: 404 });
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const notes = Array.from({ length: 25 }, (_, i) => 'note ' + i);
  e.setReview({ score: 7, notes, explicit: true });
  const d = JSON.parse(e.telnesDeDraft()!);
  assert.deepEqual(d.review, { score: 7, notes: notes.slice(0, 20), explicit: true });
});

test('a score from telnes.de: read by the song\'s name, shown only for the same lyrics source', async () => {
  const asked: { url: string; key: string | undefined }[] = [];
  const e = engine({ status: 200, body: JSON.stringify({ source: 'LRCLIB', review: { score: 9, notes: ['Clean timing', 5, ''], explicit: false } }) }, asked);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  assert.equal(e.siteReview(), null);
  e.loadSiteReview();
  await until(() => !!e.siteReview());
  assert.deepEqual(e.siteReview(), { source: 'LRCLIB', score: 9, notes: ['Clean timing'], explicit: false, current: true });
  const songAsks = asked.filter((a) => a.url.includes('/api/song?key=demo%20band%7Cpaper%20boats'));
  assert.equal(songAsks.length, 1);
  assert.ok(songAsks[0].key); // (with the app's read key)
  e.loadSiteReview(); // (once a song)
  assert.equal(asked.filter((a) => a.url.includes('/api/song')).length, 1);
  assert.equal(e.review(), null); // (never kept as the person's own score)
});

test('nothing on telnes.de for the name: asked by the LRCLIB upload shown; still nothing: no score', async () => {
  const asked: { url: string; key: string | undefined }[] = [];
  const e = engine({ status: 404 }, asked);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  e.loadSiteReview();
  await until(() => asked.some((a) => a.url.includes('/api/song?lrclib=123456')));
  assert.equal(e.siteReview(), null);
});

test('telnes.de is asked for plain lyrics too (LRCLIB has only untimed words): that is where it helps most', async () => {
  const plain: LrcRecord = { ...upload, syncedLyrics: null };
  const asked: string[] = [];
  const fetch = (async (url: string) => {
    if (url.startsWith(TELNES_DE)) { asked.push(url); return { status: 200, ok: true, headers: { get: () => null }, json: async () => ({}), text: async () => formatTiming(timing()) }; }
    if (url.includes('lrclib')) return fakeResponse({ status: 200, body: url.includes('/search') ? [plain] : plain });
    return fakeResponse({ status: 404, body: {} });
  }) as unknown as FetchLike;
  const e = new LyricsEngine({ fetch, storage: new MemoryStorage(), debounceMs: 0, durationWaitMs: 0 });
  e.setTrack(song);
  await until(() => e.model.kind === 'plain');
  e.autoSharedTiming();
  await until(() => e.model.mine === 123456);
  assert.equal(asked.length, 1);
  assert.equal(e.model.kind, 'synced');
});

test('speakers: sent as line numbers (never words), and taken from telnes.de only where none were set here', async () => {
  const songAnswer = { lrclib: 123456, source: 'telnes-sync', speakers: [{ line: 2, who: 'v2' }] };
  const fetch = (async (url: string) => {
    const answer = (status: number, body: string) => ({ status, ok: status === 200, headers: { get: () => null }, json: async () => JSON.parse(body), text: async () => body });
    if (url.startsWith(TELNES_DE + '/api/timing/')) return answer(200, formatTiming(timing()));
    if (url.startsWith(TELNES_DE + '/api/song')) return answer(200, JSON.stringify(songAnswer));
    if (url.includes('lrclib')) return fakeResponse({ status: 200, body: url.includes('/search') ? [upload] : upload });
    return fakeResponse({ status: 404, body: {} });
  }) as unknown as FetchLike;
  const storage = new MemoryStorage();
  const e = new LyricsEngine({ fetch, storage, debounceMs: 0, durationWaitMs: 0 });
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  e.autoSharedTiming();
  await until(() => e.model.mine === 123456);
  const drift = e.model.kind === 'synced' ? e.model.items.findIndex((it) => !it.gap && /drift/.test(it.text || '')) : -1;
  assert.ok(drift >= 0);
  e.loadSiteReview();
  await until(() => e.placesSet([drift])[0] === 'v2');

  // Sent back: the line's number and its place, no words.
  const d = JSON.parse(e.telnesDeDraft()!);
  assert.deepEqual(d.speakers, [{ line: 2, who: 'v2' }]);
  for (const x of ['river', 'drift', 'Chorus']) assert.equal(JSON.stringify(d).includes(x), false);

  // Set here by hand: telnes.de no longer changes it.
  assert.equal(e.setSpeaker([drift], 'v1'), true);
  (e as unknown as { useSiteSpeakers(): void }).useSiteSpeakers();
  assert.equal(e.placesSet([drift])[0], 'v1');
  // And taking them all away here sends an empty list (so the site's go too).
  assert.equal(e.setSpeaker([drift], null), true);
  assert.deepEqual(JSON.parse(e.telnesDeDraft()!).speakers, []);
});

test('a whole entry moved by hand: only that entry of that song, sent along, and telnes.de\'s used where none is set here', async () => {
  let shift: { entry: string; ms: number } | null = null;
  const fetch = (async (url: string) => {
    const answer = (status: number, body: string) => ({ status, ok: status === 200, headers: { get: () => null }, json: async () => JSON.parse(body), text: async () => body });
    if (url.startsWith(TELNES_DE + '/api/song')) return shift ? answer(200, JSON.stringify({ source: 'lrclib', shift })) : answer(404, '{}');
    if (url.startsWith(TELNES_DE)) return answer(404, '');
    if (url.includes('lrclib')) return fakeResponse({ status: 200, body: url.includes('/search') ? [upload] : upload });
    return fakeResponse({ status: 404, body: {} });
  }) as unknown as FetchLike;
  const first = (e: LyricsEngine) => e.model.kind === 'synced' ? e.model.items.find((it) => !it.gap && /Paper/.test(it.text || ''))!.t : NaN;
  const e = new LyricsEngine({ fetch, storage: new MemoryStorage(), debounceMs: 0, durationWaitMs: 0 });
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  assert.equal(e.canShift(), true);
  assert.equal(first(e), 2);
  e.setHandShift(500);
  assert.equal(first(e), 2.5);
  assert.deepEqual(e.handShift(), { ms: 500, site: false });
  assert.equal(e.model.kind === 'synced' && e.model.shift, 0); // (not said as "another version")
  assert.deepEqual((e as unknown as { shiftDraft(): unknown }).shiftDraft(), { shift: { entry: '123456', ms: 500 } });
  e.setHandShift(-123456);
  assert.deepEqual(e.handShift(), { ms: -30000, site: false });
  e.setHandShift(null);
  assert.equal(first(e), 2);
  // telnes.de's move, for another entry: not used; for this one: used, and one set here goes first.
  shift = { entry: '999', ms: 700 };
  e.loadSiteReview();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(first(e), 2);
  const e2 = new LyricsEngine({ fetch, storage: new MemoryStorage(), debounceMs: 0, durationWaitMs: 0 });
  shift = { entry: '123456', ms: 700 };
  e2.setTrack(song);
  await until(() => e2.model.kind === 'synced');
  e2.loadSiteReview();
  await until(() => first(e2) === 2.7);
  assert.deepEqual(e2.handShift(), { ms: 700, site: true });
  assert.deepEqual((e2 as unknown as { shiftDraft(): unknown }).shiftDraft(), {}); // (the site's isn't sent back)
  e2.setHandShift(0);
  assert.equal(first(e2), 2);
});

test('Send to telnes.de: a checked instrumental goes too, marked instrumental', async () => {
  const instr: LrcRecord = { id: 777, trackName: 'Quiet Hall', artistName: 'Demo Band', duration: 30, instrumental: true, syncedLyrics: null, plainLyrics: null };
  const fetch = (async (url: string) => url.includes('lrclib') ? fakeResponse({ status: 200, body: url.includes('/search') ? [instr] : instr }) : fakeResponse({ status: 404, body: {} })) as unknown as FetchLike;
  const e = new LyricsEngine({ fetch, storage: new MemoryStorage(), debounceMs: 0, durationWaitMs: 0 });
  e.setTrack({ ...song, title: 'Quiet Hall' });
  await until(() => e.model.kind === 'instrumental');
  assert.equal(e.telnesDeDraft(), null); // (nothing checked yet)
  e.setReview({ score: 10, notes: [], explicit: null });
  const d = JSON.parse(e.telnesDeDraft()!);
  assert.equal(d.source, 'LRCLIB');
  assert.equal(d.timingType, 'instrumental');
  assert.equal(d.review.score, 10);
  assert.equal(e.siteFacts()!.timingType, 'instrumental');
});

// LRCLIB gives this PC another upload (222) than the one timed on telnes.de (123456).
function otherUpload(o: { title?: string; artists?: string; length?: number; found?: LrcRecord[]; timed?: boolean; down?: boolean } = {}) {
  const asked: string[] = [];
  const another: LrcRecord = { ...upload, id: 222, syncedLyrics: '[00:02.00]Paper boats on a river\n[00:09.00]', plainLyrics: 'Paper boats on a river' };
  const fetch = (async (url: string) => {
    const say = (status: number, body: unknown) => ({ status, ok: status === 200, headers: { get: () => null }, json: async () => body, text: async () => String(body) });
    if (url.startsWith(TELNES_DE)) {
      asked.push(url.slice(TELNES_DE.length));
      if (url.includes('/api/search')) return say(200, [{ title: o.title ?? 'Paper Boats', artists: o.artists ?? 'Demo Band, Guest', lrclib: 123456, timed: o.timed ?? true }]);
      if (o.down && url.endsWith('/123456')) return say(500, 'down');
      return url.endsWith('/123456') ? say(200, formatTiming(timing({ length: o.length ?? 30 }))) : say(404, 'none');
    }
    if (/lrclib\.net\/api\/get\/123456/.test(url)) return fakeResponse({ status: 200, body: upload });
    const found = o.found ?? [another];
    if (url.includes('lrclib')) return url.includes('/search') ? fakeResponse({ status: 200, body: found }) : fakeResponse(found.length ? { status: 200, body: found[0] } : { status: 404, body: {} });
    return fakeResponse({ status: 404, body: {} });
  }) as unknown as FetchLike;
  return { asked, e: new LyricsEngine({ fetch, storage: new MemoryStorage(), debounceMs: 0, durationWaitMs: 0 }) };
}
const pause = () => new Promise((r) => setTimeout(r, 120));

test('another upload here than the one timed on telnes.de: found by the song\'s name, with its own words', async () => {
  const { e, asked } = otherUpload();
  e.setTrack({ ...song, title: 'Paper Boats (feat. Guest)' });
  await until(() => e.model.kind === 'synced');
  e.autoSharedTiming();
  await until(() => e.model.mine === 123456);
  assert.deepEqual(asked, ['/api/timing/222', '/api/search?q=paper%20boats', '/api/timing/123456']);
  assert.deepEqual(e.localSync(), { checked: true });
  // Its words stay at hand (another upload was found for the song), and it isn't asked for again.
  assert.equal(e.canTimeWords(), true);
  assert.notEqual(e.lineTiming(e.model.items.findIndex((x) => !x.gap && !!x.text)), null);
  e.autoSharedTiming();
  await pause();
  assert.equal(asked.length, 3);
});

test('found by name only for the same song: not another length, version, artist or title, nor one without a timing', async () => {
  for (const o of [{ length: 34 }, { title: 'Paper Boats (Remix)' }, { artists: 'Somebody Else' }, { title: 'Paper Planes' }, { timed: false }]) {
    const { e } = otherUpload(o);
    e.setTrack(song);
    await until(() => e.model.kind === 'synced');
    e.autoSharedTiming();
    await pause();
    assert.equal(e.model.mine, undefined, JSON.stringify(o));
    assert.equal(e.ownTimingMade(e.key), null);
  }
});

test('a song marked t✓ isn\'t given telnes.de\'s timing by itself, not even when it\'s marked while telnes.de is asked', async () => {
  const asked: { url: string; key: string | undefined }[] = [];
  const mark = { score: 0, notes: [], explicit: null };
  const e = engine({ status: 200, body: formatTiming(timing()) }, asked);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  e.setReview(mark);
  e.autoSharedTiming();
  await pause();
  assert.equal(asked.length, 0);
  assert.equal(e.ownTimingMade(e.key), null);
  // Asked for by the person, it still comes.
  assert.equal(await e.getSharedTiming(), 'ok');

  const late = engine({ status: 200, body: formatTiming(timing()) });
  late.setTrack(song);
  await until(() => late.model.kind === 'synced');
  late.autoSharedTiming();
  late.setReview(mark); // (before the answer is in)
  await pause();
  assert.equal(late.ownTimingMade(late.key), null);
  assert.equal(late.review()!.current, true);
});

test('lyrics the person gave while telnes.de was being asked stay', async () => {
  const e = engine({ status: 200, body: formatTiming(timing()) });
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  e.autoSharedTiming();
  assert.equal(e.saveYourWords('Paper boats on the river\ndrift far away'), true);
  await pause();
  assert.equal(e.shownSource(), 'Your lyrics');
  assert.equal(e.ownTimingMade(e.key), null);
});

test('found by name, but the second question got no answer: asked again later', async () => {
  const o = { down: true }, { e, asked } = otherUpload(o);
  let now = Date.now();
  (e as unknown as { now: () => number }).now = () => now;
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  e.autoSharedTiming();
  await until(() => asked.length === 3);
  await pause();
  assert.equal(e.model.mine, undefined);
  const before = asked.length;
  o.down = false;
  e.autoSharedTiming();
  await pause();
  assert.equal(asked.length, before); // (not at once)
  now += 6 * 60000;
  e.autoSharedTiming();
  await until(() => e.model.mine === 123456);
});

test('the same song under another spelling', () => {
  assert.ok(sameSong('Nadi Novu Ljubav', 'Saša Matić', 'Nađi Novu Ljubav', 'Sasa Matic'));
  assert.ok(sameSong("Don't Worry (feat. Ray Dalton)", 'Madcon', "Don't Worry (with Ray Dalton) - Radio Edit", 'Madcon, Ray Dalton'));
  assert.ok(sameSong('Alexander Rybak - Fairytale (Official Video)', 'Alexander Rybak - Topic', 'Fairytale', 'Alexander Rybak'));
  assert.ok(!sameSong('Fairytale (Live)', 'Alexander Rybak', 'Fairytale', 'Alexander Rybak'));
  assert.ok(!sameSong('Fairytale', 'Milky Chance', 'Fairytale', 'Alexander Rybak'));
});
