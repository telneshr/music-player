/* The person's score of the shown lyrics, and tying the AI's timing of their own words to an LRCLIB upload.
   All lines are made up; the network is a fake. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage } from '../src/cache.ts';
import { LyricsEngine } from '../src/engine.ts';
import { parseTiming } from '../src/owntiming.ts';
import { fakeResponse } from '../demo/fake-lrclib.ts';
import type { FetchLike } from '../src/lrclib.ts';
import type { LrcRecord } from '../src/types.ts';

const upload: LrcRecord = {
  id: 123456, trackName: 'Paper Boats', artistName: 'Demo Band', duration: 30,
  syncedLyrics: '[00:02.00]Paper boats on the river\n[00:05.00][Chorus]\n[00:06.00]drift  away\n[00:09.00]',
  plainLyrics: 'Paper boats on the river\n[Chorus]\ndrift away',
};
// The upload the person's words get tied to: the same words, with "far" added in the last line.
const linked = (o: Partial<LrcRecord> = {}): LrcRecord => ({
  id: 777, trackName: 'Paper Boats (Demo)', artistName: 'Demo Band', duration: 30,
  syncedLyrics: '[00:02.00]Paper boats on the river\n[00:05.00][Chorus]\n[00:06.00]drift far away\n[00:09.00]',
  plainLyrics: 'Paper boats on the river\n[Chorus]\ndrift far away', ...o,
});

const until = async (cond: () => boolean) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > 4000) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); } };
const song = { title: 'Paper Boats', artist: 'Demo Band', album: '', duration: 30, videoId: 'abcdefghijk' };

/** What /api/get/<id> answers: a record, null (404), 'down' (the request fails), or a plain object body. */
type ById = LrcRecord | null | 'down';
function engine(byId: ById, storage = new MemoryStorage()) {
  const asked: string[] = [];
  const fetch = (async (url: string) => {
    if (!url.includes('lrclib')) return fakeResponse({ status: 404, body: {} });
    asked.push(url);
    if (/\/api\/get\/\d+/.test(url)) {
      if (byId === 'down') throw new TypeError('network down');
      return byId ? fakeResponse({ status: 200, body: byId }) : fakeResponse({ status: 404, body: { code: 404 } });
    }
    return fakeResponse({ status: 200, body: url.includes('/search') ? [upload] : upload });
  }) as unknown as FetchLike;
  const e = new LyricsEngine({ fetch, storage, debounceMs: 0, durationWaitMs: 0 });
  return { e, storage, asked };
}
const keysOf = (s: MemoryStorage, part: string) => Array.from({ length: s.length }, (_, i) => s.key(i)!).filter((k) => k.includes(part));

/** The person's own words, timed by the AI: "Paper boats on the river / [Chorus] / drift far away". */
async function yourWordsTimed(byId: ById, storage = new MemoryStorage()) {
  const x = engine(byId, storage);
  x.e.setTrack(song);
  await until(() => x.e.model.kind === 'synced');
  const req = x.e.aiRequest()!;
  assert.equal(x.e.saveAiTiming(req.key, [[2.1, 2.5, 2.9, 3.2, 3.6], [], [6.2, 6.7]]), true);
  assert.equal(x.e.saveYourWords(x.e.yourWordsDraft().replace('drift away', 'drift far away')), true);
  assert.deepEqual(x.e.yourWordsShown(), { timed: true });
  return { ...x, key: req.key };
}
const score = { score: 7, notes: ['a little late', 'fine'], explicit: true };

test('shownSource names what shows, and review is null before any score', async () => {
  const { e } = engine(null);
  assert.equal(e.shownSource(), null);
  assert.equal(e.review(), null);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  assert.equal(e.shownSource(), 'LRCLIB');
  assert.equal(e.review(), null);
});

test('setReview: one score, plain notes, explicit; stores under review:<song key>; null forgets it', async () => {
  const { e, storage } = engine(null);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  e.setReview({ score: 14, notes: ['x'.repeat(500), '  second   verse  ', '   '], explicit: null });
  const r = e.review()!;
  assert.equal(r.score, 10);
  assert.equal(r.notes.length, 2);
  assert.equal(r.notes[0].length, 300);
  assert.equal(r.notes[1], 'second verse'); // (its s's stay)
  assert.equal(r.explicit, null);
  assert.equal(r.source, 'LRCLIB');
  assert.equal(r.current, true);
  assert.ok(r.at > 0);
  assert.equal(keysOf(storage, 'review:' + e.key).length, 1);
  e.setReview({ score: 6.6, notes: [], explicit: false });
  assert.deepEqual([e.review()!.score, e.review()!.explicit], [7, false]);
  // Notes alone, or only the explicit mark, are kept; so is a check with nothing else (2026-12-10).
  e.setReview({ score: 0, notes: ['chorus spot on'], explicit: null });
  assert.deepEqual([e.review()!.score, e.review()!.notes], [0, ['chorus spot on']]);
  e.setReview({ score: 0, notes: [], explicit: true });
  assert.equal(e.review()!.explicit, true);
  e.setReview({ score: 0, notes: [], explicit: null });
  assert.deepEqual([e.review()!.score, e.review()!.notes, e.review()!.explicit, e.review()!.current], [0, [], null, true]);
  e.setReview(score);
  e.setReview(null);
  assert.equal(e.review(), null);
  assert.equal(keysOf(storage, 'review:').length, 0);
});

test('an old score (timing and words) is dropped', async () => {
  const { e, storage } = engine(null);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  e.setReview(score);
  const k = keysOf(storage, 'review:' + e.key)[0];
  storage.setItem(k, JSON.stringify({ source: 'LRCLIB', timing: 8, words: 9, notes: [{ good: true, text: 'ok' }], at: 1 }));
  assert.equal(e.review(), null);
  assert.equal(keysOf(storage, 'review:').length, 0);
});

test('a score is current only while the same source shows; without a shown source it is not kept', async () => {
  const { e } = engine(null);
  e.setReview(score); // (no song yet)
  assert.equal(e.review(), null);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  e.setReview(score);
  assert.equal(e.review()!.current, true);
  // The person's own words show instead: the score is still there, but about another source.
  assert.equal(e.saveYourWords('Paper boats on the river\ndrift away'), true);
  assert.equal(e.shownSource(), 'Your lyrics');
  assert.equal(e.review()!.source, 'LRCLIB');
  assert.equal(e.review()!.current, false);
  e.deleteYourWords();
  await until(() => e.shownSource() === 'LRCLIB');
  assert.equal(e.review()!.current, true);
});

test('setReview never checks a timing made here: telnes sync stays the person\'s own say', async () => {
  const plain = engine(null);
  plain.e.setTrack(song);
  await until(() => plain.e.model.kind === 'synced');
  plain.e.setReview(score);
  assert.equal(plain.e.localSync(), null);

  const { e } = await yourWordsTimed(null);
  assert.deepEqual(e.localSync(), { checked: false });
  e.setReview(score);
  assert.deepEqual(e.localSync(), { checked: false });
  assert.equal(e.review()!.source, 'Your lyrics');
});

test('canLinkLrclib: only for the person\'s own words once the AI has timed them', async () => {
  const { e } = engine(linked());
  assert.equal(e.canLinkLrclib(), false);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  assert.equal(e.canLinkLrclib(), false);
  assert.equal(e.saveYourWords('Paper boats on the river\ndrift away'), true); // (not timed)
  assert.equal(e.canLinkLrclib(), false);
  const t = await yourWordsTimed(linked());
  assert.equal(t.e.canLinkLrclib(), true);
});

test('checkLrclibLink: no id, no upload (404), or a failed request', async () => {
  const t = await yourWordsTimed(null);
  const before = t.asked.length;
  assert.deepEqual(await t.e.checkLrclibLink(0), { ok: false, why: 'none' });
  assert.deepEqual(await t.e.checkLrclibLink(NaN), { ok: false, why: 'none' });
  assert.equal(t.asked.length, before, 'no request for an id that is none');
  assert.deepEqual(await t.e.checkLrclibLink(777), { ok: false, why: 'none' }); // 404
  assert.ok(t.asked.some((u) => /\/api\/get\/777(\?|$)/.test(u)));
  assert.equal(t.e.linkLrclib(), false);

  const down = await yourWordsTimed('down');
  assert.deepEqual(await down.e.checkLrclibLink(777), { ok: false, why: 'failed' });
  assert.equal(down.e.linkLrclib(), false);

  const plainSong = engine(linked());
  plainSong.e.setTrack(song);
  await until(() => plainSong.e.model.kind === 'synced');
  assert.deepEqual(await plainSong.e.checkLrclibLink(777), { ok: false, why: 'none' }); // (no timed words of their own)
});

test('checkLrclibLink: an upload without lyrics is "plain" (no lyrics), a different line count or word count is refused', async () => {
  const none = await yourWordsTimed(linked({ syncedLyrics: null, plainLyrics: null }));
  assert.deepEqual(await none.e.checkLrclibLink(777), { ok: false, why: 'plain' });

  const fewer = await yourWordsTimed(linked({ syncedLyrics: null, plainLyrics: 'Paper boats on the river\ndrift far away' }));
  assert.deepEqual(await fewer.e.checkLrclibLink(777), { ok: false, why: 'count', yours: 3, theirs: 2 });

  const more = await yourWordsTimed(linked({ syncedLyrics: null, plainLyrics: 'Paper boats on the river\n[Chorus]\ndrift far away\none more line' }));
  assert.deepEqual(await more.e.checkLrclibLink(777), { ok: false, why: 'count', yours: 3, theirs: 4 });

  const words = await yourWordsTimed(linked({ syncedLyrics: null, plainLyrics: 'Paper boats on the river\n[Chorus]\ndrift away' }));
  assert.deepEqual(await words.e.checkLrclibLink(777), { ok: false, why: 'words', line: 3 });
  assert.equal(words.e.linkLrclib(), false, 'a refused check ties nothing');
});

test('checkLrclibLink: ok, and lines that differ only slightly are listed; nothing changes yet', async () => {
  const exact = await yourWordsTimed(linked());
  const snap = () => keysOf(exact.storage, '').sort().map((k) => k + '=' + exact.storage.getItem(k)).join('\n');
  const before = snap();
  assert.deepEqual(await exact.e.checkLrclibLink(777), { ok: true, name: 'Paper Boats (Demo)', artist: 'Demo Band', lines: 3, differ: [] });
  assert.equal(exact.e.shownSource(), 'Your lyrics');
  assert.equal(snap(), before, 'checking stores nothing');

  const near = await yourWordsTimed(linked({ syncedLyrics: null, plainLyrics: 'Paper Boats on the river\n[Chorus]\ndrift  far away' }));
  const got = await near.e.checkLrclibLink(777);
  assert.deepEqual(got, { ok: true, name: 'Paper Boats (Demo)', artist: 'Demo Band', lines: 3, differ: [{ line: 1, yours: 'Paper boats on the river', theirs: 'Paper Boats on the river' }] });
});

test('linkLrclib needs a check that went ok first, and only works once', async () => {
  const t = await yourWordsTimed(linked());
  assert.equal(t.e.linkLrclib(), false, 'not checked yet');
  assert.equal((await t.e.checkLrclibLink(777)).ok, true);
  await t.e.checkLrclibLink(0); // (a later check that fails forgets the earlier one)
  assert.equal(t.e.linkLrclib(), false);
  assert.equal((await t.e.checkLrclibLink(777)).ok, true);
  assert.equal(t.e.linkLrclib(), true);
  assert.equal(t.e.linkLrclib(), false);
});

test('linkLrclib: the timing becomes the song\'s own (made by the AI) for the upload, the own words go away, "checked" stays, and the score moves along', async () => {
  const t = await yourWordsTimed(linked());
  const { e, storage, key } = t;
  e.checkLocalSync(true);
  e.setReview(score);
  assert.equal(e.review()!.source, 'Your lyrics');
  assert.equal(keysOf(storage, 'yourwords:').length, 1);
  assert.equal((await e.checkLrclibLink(777)).ok, true);
  assert.equal(e.linkLrclib(), true);

  assert.equal(keysOf(storage, 'yourwords:').length, 0);
  assert.equal(e.ownTimingMade(key), 'ai');
  assert.equal(e.yourWordsShown(), null);
  assert.equal(e.canLinkLrclib(), false);
  assert.deepEqual(e.localSync(), { checked: true });
  const [mk] = keysOf(storage, 'mytiming:');
  assert.ok(mk);
  const saved = JSON.parse(storage.getItem(mk)!);
  const f = parseTiming((saved.value ?? saved).file ?? JSON.stringify(saved).match(/telnes timing[^"]*/)![0].replace(/\\n/g, '\n'));
  assert.ok(f);
  assert.equal(f!.lrclib, 777);
  assert.equal(f!.made, 'ai');

  // The LRCLIB words show, with the AI's word timing.
  assert.equal(e.model.kind, 'synced');
  assert.ok(e.model.mine);
  const lines = e.model.items.filter((it) => it.words);
  assert.equal(lines[0].text, 'Paper boats on the river');
  assert.deepEqual(lines[0].words!.map((w) => w.t), [2.1, 2.5, 2.9, 3.2, 3.6]);
  assert.equal(lines[1].text, 'drift far away');

  // The score followed to the new source, and is current there.
  assert.equal(e.shownSource(), 'Your timing');
  const r = e.review()!;
  assert.equal(r.source, 'Your timing');
  assert.equal(r.current, true);
  assert.equal(r.score, 7);
});

test('linkLrclib: kept after the song is played again, and a score of another source stays where it was', async () => {
  const t = await yourWordsTimed(linked());
  // A score of the upload's own source, not of the person's words: not moved.
  (t.e as unknown as { store: { set(k: string, v: unknown): void } }).store.set('review:' + t.key, { v: 2, source: 'LRCLIB', score: 3, notes: ['old note'], explicit: null, at: 1 });
  assert.equal((await t.e.checkLrclibLink(777)).ok, true);
  assert.equal(t.e.linkLrclib(), true);
  assert.equal(t.e.review()!.source, 'LRCLIB');
  assert.equal(t.e.review()!.current, false);
  assert.deepEqual(t.e.review()!.notes, ['old note']);

  const again = engine(linked(), t.storage);
  again.e.setTrack(song);
  await until(() => again.e.model.kind === 'synced' && !!again.e.model.mine);
  assert.equal(again.e.ownTimingMade(t.key), 'ai');
  assert.equal(again.e.yourWordsShown(), null);
  assert.equal(again.e.model.items.find((it) => it.words)!.words![0].t, 2.1);
});
