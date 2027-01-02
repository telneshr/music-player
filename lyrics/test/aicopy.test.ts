/* "Time the words with AI" on lyrics other than LRCLIB's: a copy of their text becomes the person's own lyrics, timed
   by the AI. The sources and the AI's answers are faked, and all lines are made up. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { LyricsEngine } from '../src/engine.ts';
import { AMLL_DB } from '../src/amll.ts';
import { MemoryStorage } from '../src/cache.ts';
import { formatTiming, textCheck, textLines } from '../src/owntiming.ts';
import { Joint, joinedRecord, suggestJoin } from '../src/join.ts';
import { fakeResponse } from '../demo/fake-lrclib.ts';
import type { FetchLike } from '../src/lrclib.ts';
import type { LrcRecord } from '../src/types.ts';

const T = ['paper lanterns on the water', 'quiet harbor folds the morning', 'silver candles by the window', 'velvet meadow hums tonight', 'cobalt thunder leaves the garden', 'amber echo down the river'];
const AT = T.map((_, i) => 5 + i * 6);
const SONG = { title: 'Paper Lanterns', artist: 'Demo Band', album: '', duration: 45, videoId: 'abcdefghijk' };
const KEY = 'demo band|paper lanterns';
type Timing = 'word' | 'line';
const ttml = (timing: Timing, lines = T) => '<tt><body><div>' + lines.map((text, i) => {
  const ws = text.split(' '), t = AT[i];
  return `<p begin="${t}s" end="${t + 4}s">` + (timing === 'line' ? text : ws.map((w, j) => `<span begin="${t + j * 0.5}s" end="${t + j * 0.5 + 0.4}s">${w}</span>`).join(' ')) + '</p>';
}).join('') + '</div></body></tt>';
const stamp = (t: number) => `[00:${t.toFixed(2).padStart(5, '0')}]`;
const LRC = T.map((x, i) => stamp(AT[i]) + x).join('\n');
// LRCLIB's text is another (worse) one, so it can be told apart.
const LRCLIB: LrcRecord = { id: 77, trackName: SONG.title, artistName: SONG.artist, albumName: '', duration: 45, instrumental: false, plainLyrics: T.map((x) => x + ' oh').join('\n'), syncedLyrics: T.map((x, i) => stamp(AT[i] + 1) + x + ' oh').join('\n') };
const INDEX = JSON.stringify({ metadata: [['musicName', [SONG.title]], ['artists', [SONG.artist]], ['ncmMusicId', ['111']], ['ttmlAuthorGithubLogin', ['lyric-maker']]], rawLyricFile: '1700000000000-1-aaaaaaaa.ttml' });
interface Has { better?: string; red?: string; amll?: string; unison?: { format: string; lyrics: string; syncType?: string }; lrclib?: LrcRecord | null; byId?: LrcRecord }
function start(has: Has, storage = new MemoryStorage()) {
  const miss = { status: 404, body: { success: false } };
  const fetch = (async (url: string) => {
    if (url.startsWith(AMLL_DB)) return fakeResponse(!has.amll ? miss : url.includes('index') ? { status: 200, body: INDEX } : { status: 200, body: has.amll });
    if (url.includes('unison.betterlyrics.org')) return fakeResponse(!has.unison ? miss : { status: 200, body: { success: true, data: { id: 5, videoId: SONG.videoId, song: SONG.title, artist: SONG.artist, duration: 45, score: 9, effectiveScore: 9, voteCount: 9, confidence: 'high', submitter: { displayName: 'someone', keyId: 'k1' }, ...has.unison } } });
    if (url.includes('api.betterlyrics.org')) return fakeResponse(has.better ? { status: 200, body: { ttml: has.better } } : miss);
    if (url.includes('lrc.red/search.json')) return fakeResponse(has.red ? { status: 200, body: { hits: [{ isrc: 'AAAAA2600001', title: SONG.title, artist: SONG.artist, duration: 45 }], next: null } } : miss);
    if (url.includes('lrc.red/s/')) return fakeResponse({ status: 200, body: has.red });
    if (url.includes('lrclib') && /\/get\/\d+/.test(url) && has.byId) return fakeResponse({ status: 200, body: has.byId });
    if (url.includes('lrclib') && has.lrclib) return fakeResponse({ status: 200, body: url.includes('/search') ? [has.lrclib] : has.lrclib });
    return fakeResponse(miss);
  }) as unknown as FetchLike;
  const e = new LyricsEngine({ fetch, storage, debounceMs: 0, durationWaitMs: 0 });
  e.setTrack(SONG);
  return { e, storage };
}
const until = async (cond: () => boolean) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > 8000) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 5)); } };
const ready = async (has: Has, storage?: MemoryStorage) => {
  const s = start(has, storage);
  await until(() => (s.e.model.kind === 'synced' || s.e.model.kind === 'plain') && !s.e.gathering && !!s.e.choices);
  await new Promise((r) => setTimeout(r, 0));
  return s;
};
const ownKeys = (s: MemoryStorage) => Array.from({ length: s.length }, (_, i) => s.key(i)!).filter((k) => /yourwords:|mytiming:|aioff:|pick\|/.test(k));
const own = (e: LyricsEngine) => e.store.get('yourwords:' + KEY);
// What the AI answers: each word 0.3 s apart, each line a little later than the source has it; only the first n lines.
const heard = (req: { lines: { words: string[] }[] }, n = T.length, off = 0.25) => req.lines.map((l, i) => (i < n && l.words.length ? l.words.map((_, j) => Math.round((AT[i] + off + j * 0.3) * 100) / 100) : null));
const firstWords = (e: LyricsEngine) => e.model.items.filter((it) => !it.gap && it.text).map((it) => it.words?.[0].t ?? null);
const shown = (e: LyricsEngine) => e.model.items.filter((it) => !it.gap && it.text).map((it) => it.text);
const choose = (e: LyricsEngine, source: string) => e.choose(e.choices!.find((c) => c.source === source)!.key);
const time = (e: LyricsEngine) => { const req = e.aiRequest()!; assert.equal(e.saveAiTiming(req.key, heard(req), null, null, { text: req.text }), true); return req; };

const SOURCES: [string, Has, boolean][] = [
  ['Better Lyrics', { better: ttml('word') }, true], ['Better Lyrics', { better: ttml('line') }, true],
  ['lrc.red', { red: ttml('word') }, true], ['AMLL TTML DB', { amll: ttml('word') }, true],
  ['Unison', { unison: { format: 'ttml', lyrics: ttml('word'), syncType: 'richsync' } }, true],
  ['Unison', { unison: { format: 'lrc', lyrics: LRC, syncType: 'linesync' } }, true], ['Unison', { unison: { format: 'plain', lyrics: T.join('\n'), syncType: 'plain' } }, false],
];
for (const [name, has, timed] of SOURCES) {
  const how = JSON.stringify(has).includes('span') ? 'word' : timed ? 'line' : 'no';
  test(`${name}, ${how} times: asked only by the person, copied once the AI answered, with the source named for good`, async () => {
    const { e, storage } = await ready(has);
    assert.equal(e.shownSource(), name);
    assert.equal(e.aiWanted(), false); // (the automatic timing leaves it)
    assert.equal(e.aiCanTime(), true);
    assert.equal(e.aiCopies(), true);
    assert.equal(e.canMarkWrong(), false);
    const before = JSON.stringify(e.model), req = e.aiRequest()!;
    assert.equal(req.copy, true);
    assert.equal(req.lrclib, 0);
    assert.deepEqual(req.lines.map((l) => l.t), timed ? AT : T.map(() => null));
    assert.deepEqual(req.lines.map((l) => l.words.join(' ')), T);
    // Nothing is kept, and nothing looks different, until the answer is there.
    assert.deepEqual(ownKeys(storage), []);
    assert.equal(JSON.stringify(e.model), before);
    assert.equal(e.saveAiTiming(req.key, heard(req), null, null, { text: req.text }), true);
    assert.deepEqual(shown(e), T);
    assert.deepEqual(firstWords(e), AT.map((t) => t + 0.25));
    assert.equal(e.statusText(), `Your lyrics · words from ${name}, timed by AI`);
    assert.equal(e.shownSource(), 'Your lyrics');
    assert.equal(e.aiCopies(), false);
    assert.equal(e.canMarkWrong(), true);
    const from = e.yourWordsShown()!.from!;
    assert.equal(from.name, name);
    if (name === 'Unison') assert.deepEqual([from.parts[0].credit!.name, from.parts[0].credit!.key, from.parts[0].credit!.video], ['someone', 'k1', SONG.videoId]);
    if (name === 'lrc.red') assert.equal(from.parts[0].credit!.lrcred, 'AAAAA2600001');
    // telnes.de gets neither it nor a score of it.
    e.checkLocalSync(true);
    assert.equal(e.telnesDeDraft(), null);
    assert.equal(e.siteFacts(), null);
    // The source is still among the lyrics to choose from; the next start of telnes shows the copy.
    await until(() => !!e.choices && e.choices.some((c) => c.source === 'Your lyrics'));
    assert.ok(e.choices!.some((c) => c.source === name));
    assert.match(e.choices!.find((c) => c.source === 'Your lyrics')!.detail, new RegExp('· from ' + name));
    const again = await ready(has, storage);
    assert.equal(again.e.statusText(), `Your lyrics · words from ${name}, timed by AI`);
  });
}

test('LRCLIB\'s lyrics are timed as before, not copied', async () => {
  const { e } = await ready({ lrclib: LRCLIB });
  assert.equal(e.aiCopies(), false);
  assert.equal(e.aiWanted(), true);
  const req = e.aiRequest()!;
  assert.equal(req.copy, undefined);
  assert.equal(req.lrclib, 77);
  assert.equal(e.saveAiTiming(req.key, heard(req), null, null, { text: req.text, partly: true }), true);
  assert.equal(e.model.mine, 77);
});

test('combined lyrics are copied too, with both sources named', async () => {
  const { e } = await ready({ amll: ttml('word', T.slice(0, 4)), better: ttml('word') });
  const sides = e.joinSides(), s = suggestJoin(sides, e.shownKey(), 0)!, a = sides.find((x) => x.key === s.a)!, b = sides.find((x) => x.key === s.b)!;
  assert.equal(e.keepJoined(joinedRecord(a, b, new Joint(a, b).at(2), SONG)!), true);
  const name = e.shownSource()!;
  assert.match(name, / \+ /);
  time(e);
  assert.equal(e.statusText(), `Your lyrics · words from ${name}, timed by AI`);
  assert.equal(e.yourWordsShown()!.from!.parts.length, 2);
  // Its timing deleted: the combined lyrics again, as they were picked.
  e.deleteYourTiming();
  await until(() => e.model.kind === 'synced');
  assert.equal(e.shownSource(), name);
});

test('lyrics moved by hand: the copy has the lines where they showed, and none is lost at the start', async () => {
  const { e } = await ready({ better: ttml('line') });
  e.setHandShift(-6000);
  const req = e.aiRequest()!;
  assert.deepEqual(req.lines.map((l) => l.t), AT.map((t) => Math.max(0, t - 6)));
});

test('only part of the song heard: the song stays as it was; all but a line of it is enough', async () => {
  const { e, storage } = await ready({ better: ttml('word') });
  const before = JSON.stringify(e.model), req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, heard(req, 3), null, null, { text: req.text, partly: true }), false);
  assert.equal(JSON.stringify(e.model), before);
  assert.deepEqual(ownKeys(storage), []);
  // (Asked again, and heard to the end: a line the AI couldn't place keeps the time it had.)
  const two = e.aiRequest()!;
  assert.equal(e.saveAiTiming(two.key, heard(two, 5), null, null, { text: two.text }), true);
  assert.deepEqual(firstWords(e), [...AT.slice(0, 5).map((t) => t + 0.25), null]);
  assert.equal(e.model.items.filter((it) => !it.gap && it.text)[5].t, AT[5]);
});

test('no usable answer, one of another length, or one never asked for: nothing changes', async () => {
  const { e, storage } = await ready({ better: ttml('word') });
  assert.equal(e.saveAiTiming(e.key, T.map(() => [1, 2, 3, 4, 5])), false); // (never asked)
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, T.map(() => null), null, null, { text: req.text }), false);
  assert.equal(e.saveAiTiming(req.key, heard(req).slice(1), null, null, { text: req.text }), false);
  assert.equal(e.shownSource(), 'Better Lyrics');
  assert.deepEqual(ownKeys(storage), []);
});

test('the answer comes while the next song plays: kept for its own song, which shows it the next time', async () => {
  const { e, storage } = await ready({ better: ttml('word') });
  const req = e.aiRequest()!;
  e.setTrack({ ...SONG, title: 'Another Song', videoId: 'zzzzzzzzzzz' });
  assert.equal(e.saveAiTiming(req.key, heard(req), null, null, { text: req.text }), true);
  assert.equal(e.yourWordsShown(), null);
  const again = await ready({ better: ttml('word') }, storage);
  assert.deepEqual(firstWords(again.e), AT.map((t) => t + 0.25));
});

test('the same source picked by hand: the copy takes its place; deleted, or its timing deleted, the pick is back', async () => {
  for (const del of ['deleteYourWords', 'deleteYourTiming'] as const) {
    const { e, storage } = await ready({ better: ttml('word'), red: ttml('word'), lrclib: LRCLIB });
    const other = e.shownSource() === 'Better Lyrics' ? 'lrc.red' : 'Better Lyrics';
    choose(e, other);
    const shownBefore = JSON.stringify(e.model.items);
    time(e);
    assert.equal(e.ownPick, false);
    assert.equal(e.statusText(), `Your lyrics · words from ${other}, timed by AI`);
    e[del]();
    await until(() => e.model.kind === 'synced');
    assert.equal(e.shownSource(), other);
    assert.equal(e.ownPick, true);
    assert.equal(JSON.stringify(e.model.items), shownBefore);
    assert.equal(own(e), null);
    // A late second answer doesn't bring it back; the automatic timing leaves the song once the timing was deleted.
    assert.equal(e.saveAiTiming(e.key, T.map((_, i) => [AT[i], AT[i] + 1, AT[i] + 2, AT[i] + 3, AT[i] + 4])), false);
    if (del === 'deleteYourTiming') { await until(() => !!e.choices && e.choices.some((c) => c.source === 'LRCLIB')); choose(e, 'LRCLIB'); assert.equal(e.aiWanted(), false); }
    assert.equal((await ready({ better: ttml('word'), red: ttml('word'), lrclib: LRCLIB }, storage)).e.yourWordsShown(), null);
  }
});

test('never picked by hand: deleted, the usual order shows again, with no pick left behind', async () => {
  const { e, storage } = await ready({ better: ttml('word') });
  time(e);
  e.deleteYourWords();
  await until(() => e.model.kind === 'synced');
  assert.equal(e.shownSource(), 'Better Lyrics');
  assert.equal(e.ownPick, false);
  assert.deepEqual(ownKeys(storage), []);
});

test('other lyrics picked while the AI listened: they stay, and the copy waits among the lyrics to choose from', async () => {
  const { e, storage } = await ready({ better: ttml('word'), lrclib: LRCLIB });
  const req = e.aiRequest()!;
  choose(e, 'LRCLIB');
  assert.equal(e.saveAiTiming(req.key, heard(req), null, null, { text: req.text }), true);
  assert.equal(e.shownSource(), 'LRCLIB');
  assert.equal(e.aiKeptAside(req.key), true);
  assert.equal(e.aiKeptAside(req.key), false); // (said once)
  await until(() => e.choices!.some((c) => c.source === 'Your lyrics'));
  assert.equal((await ready({ better: ttml('word'), lrclib: LRCLIB }, storage)).e.shownSource(), 'LRCLIB');
  choose(e, 'Your lyrics');
  assert.deepEqual(firstWords(e), AT.map((t) => t + 0.25));
});

test('another source\'s words asked for meanwhile: the answer for the ones before is told apart', async () => {
  const { e } = await ready({ better: ttml('word'), lrclib: LRCLIB });
  const one = e.aiRequest()!;
  choose(e, 'LRCLIB');
  const two = e.aiRequest()!;
  assert.notEqual(one.text, two.text);
  assert.equal(e.aiOutdated(one.key, one.text), true);
  assert.equal(e.saveAiTiming(one.key, heard(one), null, null, { text: one.text }), false);
  assert.equal(e.aiOutdated(two.key, two.text), false);
  assert.equal(e.saveAiTiming(two.key, heard(two), null, null, { text: two.text }), true);
  assert.equal(e.model.mine, 77);
  assert.equal(own(e), null);
});

test('lyrics the person gave are never replaced: not offered over another source, nor kept when they came meanwhile', async () => {
  const has: Has = { better: ttml('word'), lrclib: LRCLIB };
  const { e } = await ready(has);
  const req = e.aiRequest()!;
  assert.equal(e.saveYourWords('my own first line here\nmy own second line here'), true);
  assert.equal(e.saveAiTiming(req.key, heard(req), null, null, { text: req.text }), false);
  const mine = JSON.stringify(own(e));
  await until(() => e.choices!.some((c) => c.source === 'Your lyrics'));
  choose(e, 'Better Lyrics');
  assert.equal(e.aiCanTime(), false);
  assert.equal(e.aiRequest(), null);
  assert.equal(JSON.stringify(own(e)), mine);
  assert.equal(own(e).from, undefined);
});

test('a timing said to be right, or made by hand, is never put behind a copy', async () => {
  const timing = (made?: 'ai', hand?: number[]) => formatTiming({ ...(hand ? { hand } : {}), song: SONG.title, artist: SONG.artist, length: 45, lrclib: 77, check: textCheck(textLines(LRCLIB)), ...(made ? { made } : {}), lines: T.map((x, i) => (x + ' oh').split(' ').map((_, j) => ({ t: AT[i] + j * 0.4, end: null }))) });
  for (const [made, checked, offered, hand] of [['ai', true, false], [undefined, false, false], ['ai', false, false, [2]], ['ai', false, true]] as ['ai' | undefined, boolean, boolean, number[]?][]) {
    const { e } = await ready({ better: ttml('word'), lrclib: LRCLIB });
    const req = e.aiRequest()!;
    const entry = { at: 1, file: timing(made, hand), r: { ...LRCLIB, mine: 77, id: 'mine:77' }, ...(checked ? { checked } : {}) };
    e.store.set('mytiming:' + KEY, entry); // (it came while the AI listened)
    assert.equal(e.aiCanTime(), offered);
    assert.equal(e.saveAiTiming(req.key, heard(req), null, null, { text: req.text }), offered);
    assert.deepEqual(e.store.get('mytiming:' + KEY), entry); // (always still there, as it was)
  }
});

test('timing by hand is open when the answer comes: nothing is changed under it', async () => {
  const { e } = await ready({ better: ttml('word'), lrclib: LRCLIB });
  const req = e.aiRequest()!;
  assert.equal(e.startTiming(), true);
  assert.equal(e.saveAiTiming(req.key, heard(req), null, null, { text: req.text }), false);
  assert.equal(own(e), null);
});

test('the source\'s name stays when the copy is changed, timed again, adjusted, timed by hand and marked right', async () => {
  const { e, storage } = await ready({ better: ttml('word') });
  choose(e, 'Better Lyrics');
  time(e);
  const from = () => own(e).from, start0 = from();
  const again = e.aiRequest()!;
  assert.equal(again.copy, undefined); // (the person's own now)
  assert.equal(e.saveAiTiming(again.key, heard(again, 6, 0.4), null, null, { text: again.text }), true);
  assert.deepEqual(from(), start0);
  const line = e.model.items.findIndex((it) => !it.gap && it.text), lt = e.lineTiming(line)!;
  assert.equal(e.setLineTiming(line, lt.t.map((t) => t! + 0.1), lt.end.map((t) => (t == null ? null : t + 0.1))), true);
  assert.deepEqual(from(), start0);
  assert.equal(e.statusText(), 'Your lyrics · words from Better Lyrics, timed by AI and you');
  assert.equal(e.startTiming(), true);
  e.pickLine(1); e.pickWord(1, 0); e.markStart(11.05);
  assert.equal(e.saveTiming(), true);
  assert.deepEqual(from(), start0);
  e.checkLocalSync(true);
  assert.deepEqual(from(), start0);
  // Saved with nothing changed, it's as it was; a word changed is said, and its lines keep their times.
  assert.equal(e.saveYourWords(e.yourWordsText()), true);
  assert.deepEqual(from(), start0);
  const times = firstWords(e);
  assert.equal(e.saveYourWords(e.yourWordsText().replace('lanterns', 'lantern')), true);
  assert.deepEqual(from(), { ...start0, changed: true });
  assert.deepEqual(firstWords(e), times);
  assert.match(e.statusText(), /^Your lyrics · words from Better Lyrics, changed by you, timed by AI/);
  assert.match((await ready({ better: ttml('word') }, storage)).e.statusText(), /words from Better Lyrics, changed by you/);
  // Changed by the person: with its timing deleted, their text stays.
  e.deleteYourTiming();
  assert.equal(e.statusText(), 'Your lyrics · words from Better Lyrics, changed by you');
  assert.match(e.yourWordsText(), /paper lantern on/);
  // Deleted, the source as it was picked; and wholly other lyrics aren't from the source.
  e.deleteYourWords();
  await until(() => e.model.kind === 'synced');
  assert.equal(e.ownPick, true);
  time(e);
  assert.equal(e.saveYourWords('wholly different words here\nand another new line there'), true);
  assert.equal(from(), undefined);
});

test('to share the timing, the copy is uploaded and linked to its LRCLIB entry first', async () => {
  const entry: LrcRecord = { ...LRCLIB, id: 88, plainLyrics: T.join('\n'), syncedLyrics: LRC };
  const { e } = await ready({ better: ttml('word'), byId: entry });
  time(e);
  e.checkLocalSync(true);
  assert.equal(e.uploadDraft()!.timing, 'word');
  assert.equal(e.telnesDeDraft(), null);
  assert.equal(e.canLinkLrclib(), true);
  const c = await e.checkLrclibLink(88);
  assert.equal(c.ok, true);
  assert.equal(e.linkLrclib(), true);
  assert.equal(own(e), null);
  assert.equal(JSON.parse(e.telnesDeDraft()!).lrclib, 88);
});

test('a timing said to be right is left alone by the automatic timing, also with a line untimed', async () => {
  for (const has of [{ better: ttml('word') }, { lrclib: LRCLIB }] as Has[]) {
    const { e, storage } = await ready(has), req = e.aiRequest()!;
    assert.equal(e.saveAiTiming(req.key, heard(req, 5), null, null, { text: req.text }), true);
    assert.equal(e.aiWanted(), true); // (a line it can still time)
    e.checkLocalSync(true);
    assert.equal(e.aiWanted(), false);
    const again = await ready(has, storage);
    assert.deepEqual(again.e.localSync(), { checked: true });
    assert.equal(again.e.aiWanted(), false);
    assert.equal(again.e.aiCanTime(), true); // (asked by the person, as before)
  }
});

test('lyrics in letters the AI doesn\'t hear aren\'t offered', async () => {
  const { e } = await ready({ better: ttml('word', T.map(() => 'กขค งจฉ ชซฌ')) });
  assert.equal(e.aiCanTime(), false);
  e.setAiHears('กขคงจฉชซฌ');
  assert.equal(e.aiCanTime(), true);
});
