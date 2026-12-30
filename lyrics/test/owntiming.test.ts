/* Word timing made here by hand: the timing-only file, and marking words. All lines are made up. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTiming, fillLine, formatTiming, parseTiming, textCheck, textLines, textLineTimes, wordsOf, type OwnTiming } from '../src/owntiming.ts';
import { MemoryStorage } from '../src/cache.ts';
import { LyricsEngine, sameWordIn, wordNamed } from '../src/engine.ts';
import { hasWordTiming } from '../src/record.ts';
import { parseLyricsfile } from '../src/parse.ts';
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

test('the text: the upload\'s lines without times or empty lines, with when each starts; words are what\'s between spaces', () => {
  assert.deepEqual(textLines(upload), ['Paper boats on the river', '[Chorus]', 'drift away']);
  assert.deepEqual(textLineTimes(upload), [2, 5, 6]);
  assert.deepEqual(textLineTimes({ ...upload, syncedLyrics: null }), [null, null, null]);
  assert.deepEqual(wordsOf('drift away'), ['drift ', 'away']);
  assert.notEqual(textCheck(['Paper boats']), textCheck(['Paper boat']));
});

test('a timing file has numbers and the upload it belongs to, and no words', () => {
  const text = formatTiming(timing());
  assert.equal(text, [
    'telnes timing 2', 'song: Paper Boats', 'artist: Demo Band', 'length: 30.00', 'text: lrclib 123456', 'check: ' + textCheck(textLines(upload)),
    'L1 2.00-2.40 2.40 ~ 3.10-3.40 3.40-4.50', 'L2 -', 'L3 6.00 6.60', ''].join('\n'));
  for (const x of ['boats', 'river', 'drift', 'Chorus']) assert.equal(text.includes(x), false);
  assert.deepEqual(parseTiming(text), timing());
});

test('files from before (a start per word, the line\'s end) are still read', () => {
  const old = ['telnes timing 1', 'song: Paper Boats', 'artist: Demo Band', 'length: 30.00', 'text: lrclib 123456', 'check: ' + textCheck(textLines(upload)),
    'L1 2.00 2.40 2.90 3.10 3.40 | 4.50', 'L2 -', 'L3 6.00 6.60', ''].join('\n');
  assert.deepEqual(parseTiming(old)!.lines, [[w(2, 2.4), w(2.4, 2.9), w(2.9, 3.1), w(3.1, 3.4), w(3.4, 4.5)], null, [w(6, 6.6), w(6.6, null)]]);
});

test('files that aren\'t timing files, or whose words end before they start, are refused (lines may overlap)', () => {
  const good = formatTiming(timing());
  assert.equal(parseTiming('hello'), null);
  assert.equal(parseTiming(good.replace('text: lrclib 123456', 'text: elsewhere 1')), null);
  assert.notEqual(parseTiming(good.replace('L3 6.00', 'L3 1.00')), null); // (a line before the one above it: read)
  assert.equal(parseTiming(good.replace('L3', 'L4')), null);
  assert.equal(parseTiming(good.replace('2.00-2.40', '2.00-1.00')), null); // ends before it starts
});

test('words not timed are spread out between those that are', () => {
  const f = fillLine([w(null), w(2), w(null), w(null), w(5, 5.5)], 1, 9)!;
  assert.deepEqual(f.map((x) => x.t), [1, 2, 3, 4, 5]);
  assert.deepEqual(f.map((x) => x.end), [2, 3, 4, 5, 5.5]);
  // Nothing to spread them up to: a little apart, the last lasting until the next line at most a few seconds.
  const g = fillLine([w(10), w(null), w(null)], null, null)!;
  assert.deepEqual(g.map((x) => Math.round(x.t * 10) / 10), [10, 11.3, 12.7]);
  assert.equal(fillLine([w(null), w(null)], 1, 2), null);
});

test('the timing on the upload\'s words: word by word where timed, the upload\'s line timing elsewhere', () => {
  const r = applyTiming(upload, timing())!;
  assert.equal(r.mine, 123456);
  assert.equal(hasWordTiming(r), true);
  const lines = parseLyricsfile(r.lyricsfile!)!.lines;
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[0].words!.map((x) => [x.t, x.end]), [[2, 2.4], [2.4, 2.75], [2.75, 3.1], [3.1, 3.4], [3.4, 4.5]]);
  // "[Chorus]": nothing timed in it, so it keeps its line time.
  assert.equal(lines[1].t, 5);
  assert.ok(!lines[1].words || !lines[1].words.length);
  // No end marked: the last word lasts until the next line, at most a few seconds.
  assert.deepEqual(lines[2].words!.map((x) => [x.t, x.end]), [[6, 6.6], [6.6, 10.6]]);
});

test('a changed text: still used when every line has as many words, not otherwise', () => {
  const fixed = { ...upload, syncedLyrics: upload.syncedLyrics!.replace('river', 'rivers') };
  assert.ok(applyTiming(fixed, timing()));
  const longer = { ...upload, syncedLyrics: upload.syncedLyrics!.replace('the river', 'the wide river') };
  assert.equal(applyTiming(longer, timing()), null);
  const moreLines = { ...upload, syncedLyrics: upload.syncedLyrics + '\n[00:12.00]one more' };
  assert.equal(applyTiming(moreLines, timing()), null);
});

/* ---------- marking words ---------- */

const until = async (cond: () => boolean) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > 4000) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); } };
function engine(storage = new MemoryStorage(), found: LrcRecord | null = upload) {
  const fetch = (async (url: string) => {
    if (url.includes('lrclib') && found) return fakeResponse({ status: 200, body: url.includes('/search') ? [found] : found });
    return fakeResponse({ status: 404, body: {} });
  }) as unknown as FetchLike;
  return new LyricsEngine({ fetch, storage, debounceMs: 0, durationWaitMs: 0 });
}
const song = { title: 'Paper Boats', artist: 'Demo Band', album: '', duration: 30, videoId: 'abcdefghijk' };

test('timing by hand: words in brackets are a voice of their own, and a line\'s menu opens it at that line', async () => {
  const echo: LrcRecord = { ...upload, syncedLyrics: '[00:02.00]Paper boats (on the river)\n[00:05.00]drift away\n[00:08.00]', plainLyrics: 'Paper boats (on the river)\ndrift away' };
  const e = engine(new MemoryStorage(), echo);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  assert.equal(e.startTiming(), true);
  const drift = e.model.items.findIndex((it) => !it.gap && /drift/.test(it.text || ''));
  assert.equal(e.timingLineOf(drift), 1);
  e.pickWord(0, 0); assert.equal(e.markStart(2), '');
  e.pickWord(0, 1); assert.equal(e.markStart(2.5), '');
  // A bracket may start before the word before it ends or starts (sung over it)...
  e.pickWord(0, 2); assert.equal(e.markStart(2.2), '');
  // ...but its own words keep their order.
  e.pickWord(0, 3); assert.match(e.markStart(2.1), /before/);
  assert.equal(e.markStart(2.4), '');
  // Its last word may go on into the next line, and the next line's words don't wait for it.
  e.pickWord(0, 4); assert.equal(e.markStart(5.4), '');
  e.pickWord(1, 0); assert.equal(e.markStart(5), '');
  e.pickWord(1, 1); assert.match(e.markStart(2.4), /before/);
  // Saved, it shows as marked (a timing whose bracket starts before the words ahead of it is still read).
  assert.equal(e.saveTiming(), true);
  assert.equal(e.ownTimingMade(e.key), 'hand');
  const line = e.model.items.find((it) => it.words && /boats/.test(it.text || ''))!;
  assert.deepEqual(line.words!.map((x) => x.t), [2, 2.5, 2.2, 2.4, 5.4]);
});

test('a bracket timed by hand to start before the words ahead of it keeps the AI’s timing the AI’s', async () => {
  const echo: LrcRecord = { ...upload, syncedLyrics: '[00:02.00]Paper boats (on the river)\n[00:05.00]drift away\n[00:08.00]', plainLyrics: 'Paper boats (on the river)\ndrift away' };
  const e = engine(new MemoryStorage(), echo);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, [[2.0, 2.5, 3.0, 3.3, 3.6], [5.0, 5.5]]), true);
  assert.equal(e.canMarkWrong(), true);
  assert.equal(e.startTiming(), true);
  e.pickWord(0, 2); assert.equal(e.markStart(2.2), '');
  assert.equal(e.saveTiming(), true);
  assert.equal(e.ownTimingMade(req.key), 'ai');
  assert.equal(e.handFixedLines(), 1);
  assert.equal(e.canMarkWrong(), true);
  const line = e.model.items.find((it) => it.words && /boats/.test(it.text || ''))!;
  assert.equal(line.words![2].t, 2.2);
});

test('pick a line, click a word, mark where it starts and ends, save', async () => {
  const storage = new MemoryStorage();
  const e = engine(storage);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  assert.equal(e.canTimeWords(), true);
  assert.equal(e.startTiming(), true);
  assert.equal(e.timingProgress().total, 8);
  assert.equal(e.canSaveTiming(), false);
  assert.match(e.markStart(1), /Click a word/);
  // Picking a line goes a little before it; a word not timed yet on that line stays where the song is.
  assert.equal(e.pickLine(2), 5.5);
  assert.equal(e.pickWord(2, 0), null);
  assert.equal(e.markEnd(6.5), 'Mark where the word starts first.');
  assert.equal(e.markStart(6), '');
  assert.equal(e.markEnd(5.9), 'That’s before this word starts (0:06.00). If it starts earlier, find where and press Start first.');
  assert.equal(e.markEnd(6.5), '');
  assert.deepEqual([e.timing!.line, e.timing!.word], [2, 1]); // on to the next word
  assert.equal(e.markStart(6.6), '');
  // A line's last word may go on after the next line starts; a word inside a line can't.
  assert.equal(e.pickWord(0, 4), 1.5);
  assert.equal(e.markStart(5.5), '');
  assert.equal(e.markEnd(6.3), '');
  assert.equal(e.timing!.ends[0][4], 6.3);
  assert.equal(e.pickWord(2, 0), 5.5);
  assert.match(e.markEnd(6.7), /^That’s after “\w+” starts \(0:06\.60\)/);
  e.pickWord(0, 4);
  e.clearWord();
  e.pickWord(2, 1); // (back where it was)
  // A word may start after the next line does (sung on while it starts): kept, nothing to say.
  e.pickWord(0, 0); assert.equal(e.markStart(2), '');
  e.pickWord(0, 4);
  assert.equal(e.markStart(7), '');
  assert.equal(e.takeTimingNote(), '');
  assert.equal(e.markStart(3.4), '');
  // A line's first word after the next line's first: kept, but said (they'd show the other way round).
  e.pickWord(2, 0);
  assert.equal(e.markStart(1.0), '');
  assert.match(e.takeTimingNote(), /^This line now starts before the one above it \(0:02\.00/);
  assert.equal(e.takeTimingNote(), '');
  assert.equal(e.markStart(6), '');
  assert.equal(e.takeTimingNote(), '');
  e.pickWord(0, 0); e.clearWord(); // (back as it was)
  // A word timed already: picking it goes a little before it.
  assert.equal(e.pickWord(2, 0), 5.5);
  assert.equal(e.timingProgress().done, 3);
  assert.equal(e.saveTiming(), true);
  assert.equal(e.timing, null);
  assert.equal(e.model.mine, 123456);
  assert.equal(e.model.hasWords, true);
  const file = e.ownTimingFile()!;
  assert.equal(file.name, 'Demo Band - Paper Boats');
  assert.ok(file.text.includes('L3 6.00-6.50 6.60'));
  assert.ok(file.text.includes('L1 ~ ~ ~ ~ 3.40'));

  // Opened again: what was marked is there to change.
  e.startTiming();
  assert.deepEqual(e.timing!.starts[2], [6, 6.6]);
  assert.deepEqual(e.timing!.ends[2], [6.5, null]);
  // A start from before: a problem says so, and when it was.
  e.pickWord(2, 0);
  assert.equal(e.timing!.marked[2][0], false);
  assert.match(e.markEnd(5.8), /^That’s before this word starts \(0:06\.00, marked before\)/);
  assert.equal(e.markStart(5.7), '');
  assert.equal(e.timing!.marked[2][0], true);
  assert.equal(e.markEnd(5.8), '');
  e.pickWord(2, 1);
  e.clearWord();
  assert.deepEqual(e.timing!.starts[2], [5.7, null]);
  e.stopTiming();

  // Played again: the timing shows straight away, before any source.
  const again = engine(storage);
  again.setTrack(song);
  await until(() => again.model.kind === 'synced');
  assert.equal(again.model.mine, 123456);

  // Deleted: the song is looked up as usual.
  again.deleteOwnTiming();
  await until(() => again.model.kind === 'synced');
  assert.equal(again.model.mine, undefined);
  assert.equal(again.ownTimingFile(), null);
});

test('a new song closes the timing', async () => {
  const e = engine();
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  e.startTiming();
  e.pickWord(0, 0);
  e.markStart(2);
  e.setTrack({ ...song, title: 'Stone Bridges' });
  assert.equal(e.timing, null);
});

test('words timed here are kept when the store makes room', async () => {
  const storage = new MemoryStorage();
  const e = engine(storage);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  e.startTiming();
  e.pickWord(0, 0);
  e.markStart(2);
  assert.equal(e.saveTiming(), true);
  e.store.prune(0.0001);
  assert.ok(e.ownTimingFile());
});

/* ---------- timed by the AI on this PC ---------- */

test('a timing made by the AI says so, and reads back', () => {
  const text = formatTiming(timing({ made: 'ai' }));
  assert.match(text, /\nmade: ai\n/);
  assert.equal(parseTiming(text)!.made, 'ai');
  assert.equal(parseTiming(formatTiming(timing()))!.made, undefined);
});

test('the AI is asked for LRCLIB\'s lines with their times, and its answer is kept and shown', async () => {
  const storage = new MemoryStorage();
  const e = engine(storage);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const req = e.aiRequest()!;
  assert.ok(req && e.aiWanted());
  assert.deepEqual(req.lines.map((l) => l.t), [2, 5, 6]);
  assert.deepEqual(req.lines.map((l) => l.words.length), [5, 0, 2]); // (a heading isn't sung: no words to time)
  // Heard only part of the song: the first and last lines.
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, null, 3.2, 3.6], null, null]), true);
  assert.equal(e.model.mine, 123456);
  assert.equal(e.ownTimingMade(req.key), 'ai');
  assert.equal(e.aiWanted(), true); // (a line it can still time)
  // Next time, the rest; what it timed before stays.
  assert.ok(e.aiRequest());
  assert.equal(e.saveAiTiming(req.key, [null, [], [6.2, 6.7]]), true);
  const f = parseTiming(e.ownTimingFile()!.text)!;
  assert.deepEqual(f.lines.map((l) => (l ? l.map((x) => x.t) : null)), [[2.1, 2.5, null, 3.2, 3.6], null, [6.2, 6.7]]);
  assert.equal(e.aiWanted(), false);
  // Played again: the AI's timing shows straight away, before any source, as a timing by hand would.
  const again = engine(storage);
  again.setTrack(song);
  await until(() => again.model.kind === 'synced');
  assert.equal(again.model.mine, 123456);
});

test("the AI marks where a line’s last word ends", async () => {
  const e = engine();
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, null, 3.2, 3.6], [], [6.2, 6.7]], [[2.4, null, null, 3.9, 4.4], null, [null, 7.3]]), true);
  const f = parseTiming(e.ownTimingFile()!.text)!;
  assert.equal(f.lines[0]![0].end, 2.4); // (a word ends before the next starts: a rest between them)
  assert.equal(f.lines[0]![3].end, null); // (an end past the next word's start isn't kept)
  assert.equal(f.lines[0]![4].end, 4.4);
  assert.equal(f.lines[2]![1].end, 7.3);
  const items = e.model.items.filter((l) => l.words);
  assert.equal(items[0].end, 4.4); // (not held on until the next line)
  assert.equal(items[1].end, 7.3);
});

test('lyrics not timed by line: the AI is asked for them all, to find the lines itself', async () => {
  const plain: LrcRecord = { ...upload, syncedLyrics: null, plainLyrics: ['Paper boats on the river', '[Chorus]', 'drift  away', '(smooth stones, sisters, sand)', 'x2'].join(String.fromCharCode(10)) };
  const e = engine(new MemoryStorage(), plain);
  e.setTrack(song);
  await until(() => e.model.kind === 'plain');
  const req = e.aiRequest()!;
  assert.ok(req); // (an "s" is a letter too: the check is on letters, not spaces)
  assert.deepEqual(req.lines.map((l) => l.t), [null, null, null, null, null]);
  assert.deepEqual(req.lines.map((l) => l.words.length), [5, 0, 2, 4, 0]); // (a backing line in brackets is sung: timed)
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, 2.9, 3.2, 3.6], [], [6.2, 6.7], [8, 8.5, 9.1, 9.6], []], [4.2, null, 7.1, 10.4, null]), true); // (ends as before: the last word's)
  assert.equal(e.model.kind, 'synced');
  assert.deepEqual(e.model.items.filter((l) => l.words).map((l) => l.t), [2.1, 6.2, 8]); // (the heading is left out)
  // Lines it couldn't time still show, placed between the lines around them, in order (a section's
  // heading never shows).
  const shown = e.model.items.filter((l) => (l.text || '').trim());
  assert.deepEqual(shown.map((l) => (l.text || '').trim().slice(0, 5)), ['Paper', 'drift', '(smoo'] );
  // Only part heard: the lines between stay, a guess, and aren't offered for upload as timed.
  const part = engine(new MemoryStorage(), plain);
  part.setTrack(song);
  await until(() => part.model.kind === 'plain');
  const req2 = part.aiRequest()!;
  assert.equal(part.saveAiTiming(req2.key, [[2.1, 2.5, 2.9, 3.2, 3.6], [], null, [8, 8.5, 9.1, 9.6], []]), true);
  const lines = part.model.items.filter((l) => (l.text || '').trim());
  assert.equal(lines.length, 3); // (before, the line not heard was left out; the lone "x2" never shows)
  const drift = lines.find((l) => (l.text || '').startsWith('drift'))!;
  assert.ok(drift.t > 3.6 && drift.t < 8);
  assert.equal(part.uploadDraft(), null);
  assert.ok(e.uploadDraft()); // (every sung line timed)
});

test('a line sung several times over (x3): the AI hears it that many times, and it stays lit through them', async () => {
  const rep: LrcRecord = { ...upload, syncedLyrics: '[00:02.00]Paper boats on the river\n[00:06.00]drift away x3\n[00:15.00]Ref.\n[00:16.00]Ref: home again\n[00:20.00]' };
  const e = engine(new MemoryStorage(), rep);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const req = e.aiRequest()!;
  assert.deepEqual(req.lines.map((l) => l.words.length), [5, 6, 0, 3]);
  assert.deepEqual(req.lines[1].words.map((w) => w.length), [5, 4, 5, 4, 5, 4]); // (the words three times, no mark)
  assert.equal(req.lines[3].words[0], ''); // ("Ref:" isn't sung)
  assert.equal(e.saveAiTiming(req.key,
    [[2.1, 2.5, 2.9, 3.2, 3.6], [6.1, 6.6, 9.1, 9.5, 12.0, 12.4], [], [null, 16.2, 16.8]],
    [[null, null, null, null, 4.4], [null, 7.3, null, 10.2, null, 13.5], null, [null, null, 17.9]]), true);
  const f = parseTiming(e.ownTimingFile()!.text)!;
  assert.deepEqual(f.lines[1]!.map((x) => x.t), [6.1, 6.6, 9.1]); // (the mark starts with the second time)
  assert.equal(f.lines[1]![1].end, 7.3);
  assert.equal(f.lines[1]![2].end, 13.5); // (and lasts until the last one ends)
});

test('a song with no lyrics: the AI can write its words down, kept until a source has some', async () => {
  const storage = new MemoryStorage();
  const e = engine(storage, null);
  e.setTrack(song);
  await until(() => e.model.kind === 'none');
  const req = e.aiWriteRequest()!;
  assert.deepEqual(req, { key: req.key, length: 30, hint: '', known: '' });
  assert.equal(e.saveAiWritten(req.key, [
    { t: 2, end: 4.5, text: 'Paper boats on the river', starts: [2.1, 2.5, null, 3.2, 3.6], ends: [null, null, null, null, 4.4] },
    { t: 6, end: 7.5, text: 'drift away', starts: null },
  ], 'boats', 'en'), true);
  assert.equal(e.model.kind, 'synced');
  assert.equal(e.aiWordsShown(), true);
  assert.equal(e.model.items.filter((l) => (l.text || '').trim()).length, 2);
  assert.equal(e.aiWriteRequest()!.hint, 'boats'); // (to write them again)
  assert.equal(e.aiRequest(), null); // (not LRCLIB's: the AI times its own words as it writes them)
  // Played again: still there.
  const again = engine(storage, null);
  again.setTrack(song);
  await until(() => again.model.kind === 'synced');
  assert.equal(again.aiWordsShown(), true);
  // A source has lyrics: those are shown, never the AI's words over them.
  const found = engine();
  found.setTrack(song);
  await until(() => found.model.kind === 'synced');
  assert.equal(found.aiWriteRequest(), null);
  assert.equal(found.saveAiWritten(req.key, [{ t: 2, end: 4.5, text: 'Paper boats', starts: null }], '', 'en'), true);
  assert.equal(found.model.trackId, 123456);
  // And they can be deleted.
  again.deleteAiWritten();
  await until(() => again.model.kind === 'none');
});

test('a song with no lyrics: the person can give them, and the AI can time them', async () => {
  const storage = new MemoryStorage();
  const e = engine(storage, null);
  e.setTrack(song);
  await until(() => e.model.kind === 'none');
  assert.equal(e.canGiveWords(), true);
  assert.equal(e.saveYourWords('  \n'), false);
  assert.equal(e.saveYourWords('Paper boats on the river\r\n\r\n\r\n\r\n[Chorus]\r\ndrift away  \r\n'), true);
  assert.equal(e.model.kind, 'plain');
  assert.equal(e.statusText(), 'Your lyrics · not timed yet');
  assert.equal(e.yourWordsText(), 'Paper boats on the river\n\n[Chorus]\ndrift away');
  // The AI is asked to find the lines itself (no times), and what it times shows at once.
  const req = e.aiRequest()!;
  assert.ok(req && e.aiWanted());
  assert.deepEqual(req.lines.map((l) => l.t), [null, null, null]);
  assert.deepEqual(req.lines.map((l) => l.words.length), [5, 0, 2]);
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, 2.9, 3.2, 3.6], [], [6.2, 6.7]], [[null, null, null, null, 4.4], null, [null, 7.3]]), true);
  assert.equal(e.model.kind, 'synced');
  assert.equal(e.statusText(), 'Your lyrics · words timed by AI');
  assert.equal(e.aiWanted(), false);
  assert.equal(e.ownTimingFile(), null); // (kept with the lyrics, not as a timing of LRCLIB's)
  // Played again: still there, timed.
  const again = engine(storage, null);
  again.setTrack(song);
  await until(() => again.model.kind === 'synced');
  assert.equal(again.statusText(), 'Your lyrics · words timed by AI');
  assert.deepEqual(again.yourWordsShown(), { timed: true });
  // The AI's timing can go: the lyrics stay, as given.
  again.deleteYourTiming();
  assert.deepEqual(again.yourWordsShown(), { timed: false });
  assert.equal(again.model.kind, 'plain');
  // Lyrics with times, as in an .lrc file, show timed straight away.
  assert.equal(again.saveYourWords('[00:02.00]Paper boats on the river\n[00:06.00]drift away'), true);
  assert.equal(again.model.kind, 'synced');
  assert.deepEqual(again.aiRequest()!.lines.map((l) => l.t), [2, 6]);
  // A source has lyrics now: the person's still show, over them. (Only the person's lyrics go along: the
  // store also remembers that no source had any.)
  const fresh = new MemoryStorage();
  for (let i = 0; i < storage.length; i++) { const k = storage.key(i)!; if (k.includes('yourwords:')) fresh.setItem(k, storage.getItem(k)!); }
  assert.equal(fresh.length, 1);
  const found = engine(fresh);
  found.setTrack(song);
  await until(() => found.model.kind === 'synced');
  assert.notEqual(found.model.trackId, 123456);
  assert.deepEqual(found.yourWordsShown(), { timed: false });
  assert.equal(found.canGiveWords(), true);
  // And they can be deleted.
  again.deleteYourWords();
  await until(() => again.model.kind === 'none');
  assert.equal(again.yourWordsText(), '');
});

test('a source’s lyrics can be put right: the box starts with them, timed, and the person’s then show', async () => {
  const storage = new MemoryStorage();
  const e = engine(storage);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  assert.equal(e.model.trackId, 123456);
  assert.equal(e.showsSourceLyrics(), true);
  assert.equal(e.canGiveWords(), true);
  const draft = e.yourWordsDraft(), rows = draft.split('\n');
  assert.ok(rows.length > 1 && rows.every((r) => /^\[\d\d:\d\d\.\d\d\]/.test(r))); // (every line with its time)
  const sourceTimes = e.aiRequest()!.lines.map((l) => l.t);
  // One word put right: the lines keep their times, and the AI is asked to time the person's words.
  const fixed = rows.map((r, i) => (i === 0 ? r.replace(/\s*$/, ' again') : r)).join('\n');
  assert.equal(e.saveYourWords(fixed), true);
  assert.equal(e.showsSourceLyrics(), false);
  assert.deepEqual(e.yourWordsShown(), { timed: false });
  assert.equal(e.yourWordsDraft(), fixed);
  assert.deepEqual(e.aiRequest()!.lines.map((l) => l.t), sourceTimes);
  // Played again: the person's lyrics, not the source's.
  const again = engine(storage);
  again.setTrack(song);
  await until(() => again.model.kind === 'synced');
  assert.notEqual(again.model.trackId, 123456);
  assert.deepEqual(again.yourWordsShown(), { timed: false });
  // Deleted: the source's again.
  again.deleteYourWords();
  await until(() => again.model.kind === 'synced' && again.model.trackId === 123456);
  assert.equal(again.showsSourceLyrics(), true);
});

test('the AI never times over words timed by hand', async () => {
  const storage = new MemoryStorage();
  const e = engine(storage);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const req = e.aiRequest()!;
  assert.equal(e.startTiming(), true);
  e.pickLine(0); e.pickWord(0, 0);
  e.markStart(2.05);
  assert.equal(e.saveTiming(), true);
  assert.equal(e.aiRequest(), null);
  assert.equal(e.aiWanted(), false);
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, null, 3.2, 3.6], null, null]), false);
  assert.equal(e.ownTimingMade(req.key), 'hand');
  // Unless lines are marked as timed wrong: those only are timed by the AI, the others stay as they are.
  assert.equal(e.canMarkWrong(), true);
  const last = e.model.items.findIndex((it) => !it.gap && it.text && /drift/.test(it.text));
  e.aiRequest([{ item: last, fix: ['late'] }]);
  assert.equal(e.saveAiTiming(req.key, [[9, 9.1, 9.2, 9.3, 9.4], null, [6.2, 6.7]]), true);
  const f = parseTiming(e.ownTimingFile()!.text)!;
  assert.equal(f.made, 'ai');
  assert.deepEqual(f.hand, [0]);
  assert.equal(f.lines[0]![0].t, 2.05); // (fixed by hand, not marked: kept)
  assert.deepEqual(f.lines[2]!.map((w) => w.t), [6.2, 6.7]);
  assert.equal(e.handFixedLines(), 1);
});

test('a note about several words of one line: each word goes with its own fix', async () => {
  const e = engine(new MemoryStorage());
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, 2.8, 3.2, 3.6], null, [6.2, 6.7]]), true);
  const first = e.model.items.findIndex((it) => !it.gap && it.text && /boats/.test(it.text));
  const asked = e.aiRequest([{ item: first, fix: ['fast'], word: 0 }, { item: first, fix: ['fast'], word: 1 }, { item: first, fix: ['long'], word: 3 }])!;
  const l = asked.lines[0];
  assert.deepEqual([...l.fix!].sort(), ['fast', 'long']);
  assert.deepEqual(l.lineFix, []);
  // (Each with where it went out as shown, here the next word's start: the fix changes it from that.)
  assert.deepEqual(l.wordFixes, [{ word: 0, fix: ['fast'], was: 2.1, wasEnd: 2.5 }, { word: 1, fix: ['fast'], was: 2.5, wasEnd: 2.8 }, { word: 3, fix: ['long'], was: 3.2, wasEnd: 3.6 }]);
  assert.equal(l.word, undefined);
  // The answer: the marked line counts as changed when one of its words moved.
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.7, 3.0, 3.2, 3.6], null, [6.2, 6.7]]), true);
  assert.deepEqual(e.markResult(req.key), { marked: 1, changed: 1 });
  // One word only: as before (word and was).
  const one = e.aiRequest([{ item: first, fix: ['late'], word: 2 }])!.lines[0];
  assert.deepEqual([one.fix, one.word, one.wordFixes, one.was, one.wasEnd], [['late'], 2, undefined, 3, 3.2]);
  // "Just time it again": the line goes marked, nothing wrong in particular (only it is heard again).
  const again = e.aiRequest([{ item: first, fix: ['again'] }])!.lines[0];
  assert.deepEqual([again.fix, again.was], [['again'], 2.1]);
});

test('a line marked as a whole goes with where each of its words was shown, so marking it again changes it again', async () => {
  const e = engine(new MemoryStorage());
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, 2.8, 3.2, 3.6], null, [6.2, 6.7]], [[null, 2.6, null, null, 4.4], null, null]), true);
  const first = e.model.items.findIndex((it) => !it.gap && it.text && /boats/.test(it.text));
  const l = e.aiRequest([{ item: first, fix: ['long'] }])!.lines[0];
  assert.deepEqual([l.fix, l.was, l.word, l.wordFixes], [['long'], 2.1, undefined, undefined]);
  // (Each word's start, and where it went out: its own end, or the next word's start, or the line's end.)
  assert.deepEqual(l.shown, [2.1, 2.5, 2.8, 3.2, 3.6]);
  assert.deepEqual(l.shownEnd, [2.5, 2.6, 3.2, 3.6, 4.4]);
  assert.deepEqual(e.aiRequest([{ item: first, fix: ['fast'] }])!.lines[0].shown, [2.1, 2.5, 2.8, 3.2, 3.6]);
  // A line not marked, or marked about one word only, goes without it.
  const one = e.aiRequest([{ item: first, fix: ['long'], word: 3 }])!.lines;
  assert.deepEqual([one[0].shown, one[2].shown], [undefined, undefined]);
});

test('the person’s own lyrics, timed by the AI, can be timed by hand: kept with them, and the AI leaves those lines', async () => {
  const e = engine(new MemoryStorage(), null);
  e.setTrack(song);
  await until(() => e.model.kind === 'none');
  assert.equal(e.saveYourWords('First line here\nSecond line now'), true);
  assert.equal(e.model.kind, 'plain');
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, [[1, 1.5, 2], [4, 4.5, 5]]), true);
  assert.equal(e.canTimeWords(), true);
  assert.equal(e.startTiming(), true);
  assert.deepEqual(e.timing!.starts[1], [4, 4.5, 5]); // (the AI's timing, to change)
  e.pickWord(1, 0);
  assert.equal(e.markStart(3.8), '');
  assert.equal(e.saveTiming(), true);
  assert.equal(e.timing, null);
  assert.equal(e.model.kind, 'synced');
  assert.equal(e.lineTiming(e.model.items.findIndex((it) => /Second/.test(it.text || '')))!.t[0], 3.8);
  // Timed again by the AI: the line fixed by hand stays.
  e.aiRequest();
  assert.equal(e.saveAiTiming(req.key, [[1.1, 1.6, 2.1], [4, 4.5, 5]]), true);
  const items = e.model.items;
  assert.equal(e.lineTiming(items.findIndex((it) => /Second/.test(it.text || '')))!.t[0], 3.8);
  assert.equal(e.lineTiming(items.findIndex((it) => /First/.test(it.text || '')))!.t[0], 1.1);
});

test('the AI’s timing deleted: the automatic timing leaves the song (also after a restart) until the AI is asked and answers', async () => {
  const storage = new MemoryStorage();
  const e = engine(storage, null);
  e.setTrack(song);
  await until(() => e.model.kind === 'none');
  assert.equal(e.saveYourWords('First line here\nSecond line now'), true);
  await until(() => e.model.kind === 'plain');
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, [[1, 1.5, 2], [4, 4.5, 5]]), true);
  e.deleteYourTiming();
  assert.equal(e.model.kind, 'plain');
  const again = engine(storage, null);
  again.setTrack(song);
  await until(() => again.model.kind === 'plain');
  assert.equal(again.aiWanted(), false);
  // Asked by the person: kept, and the automatic timing may come back to it.
  assert.equal(again.saveAiTiming(again.aiRequest()!.key, [[1, 1.5, 2], [null, null, null]]), true);
  assert.equal(again.aiWanted(), true);
  // LRCLIB's lyrics timed by the AI, deleted: the same.
  const lr = engine(new MemoryStorage(), { ...upload, syncedLyrics: null });
  lr.setTrack(song);
  await until(() => lr.model.kind === 'plain');
  assert.equal(lr.saveAiTiming(lr.aiRequest()!.key, [[2.1, 2.5, 2.9, 3.2, 3.6], [], [6.2, 6.7]]), true);
  lr.deleteOwnTiming();
  await until(() => lr.model.kind === 'plain' && !lr.model.mine);
  assert.equal(lr.aiWanted(), false);
});

test('timed again with a line marked, only that line changes: a line fixed by an earlier mark stays', async () => {
  const e = engine(new MemoryStorage());
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, 2.8, 3.2, 3.6], null, [6.2, 6.7]]), true);
  const first = e.model.items.findIndex((it) => !it.gap && it.text && /boats/.test(it.text));
  const last = e.model.items.findIndex((it) => !it.gap && it.text && /drift/.test(it.text));
  // The first line marked: fixed. The AI's answer has the last line as it heard it before the fix of it.
  e.aiRequest([{ item: first, fix: ['late'] }]);
  assert.equal(e.saveAiTiming(req.key, [[1.8, 2.3, 2.7, 3.1, 3.5], null, [6.0, 6.4]]), true);
  let f = parseTiming(e.ownTimingFile()!.text)!;
  assert.equal(f.lines[0]![0].t, 1.8);
  assert.equal(f.lines[2]![0].t, 6.2); // (not marked: as it was)
  // Then the last line marked: the first stays fixed, though the AI places it as it heard it at first.
  e.aiRequest([{ item: last, fix: ['early'] }]);
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, 2.8, 3.2, 3.6], null, [6.5, 6.9]]), true);
  f = parseTiming(e.ownTimingFile()!.text)!;
  assert.equal(f.lines[0]![0].t, 1.8);
  assert.equal(f.lines[2]![0].t, 6.5);
  // Timed again with nothing marked: all the AI's.
  e.aiRequest();
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, 2.8, 3.2, 3.6], null, [6.2, 6.7]]), true);
  f = parseTiming(e.ownTimingFile()!.text)!;
  assert.equal(f.lines[0]![0].t, 2.1);
});

test('fixing the AI’s timing by hand keeps it the AI’s; the lines fixed stay as they are when it times again', async () => {
  const storage = new MemoryStorage();
  const e = engine(storage);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, 2.8, 3.2, 3.6], null, [6.2, 6.7]]), true);
  assert.equal(e.startTiming(), true);
  e.pickWord(2, 0);
  assert.equal(e.markStart(6.0), '');
  assert.equal(e.saveTiming(), true);
  assert.equal(e.ownTimingMade(req.key), 'ai');
  assert.equal(e.handFixedLines(), 1);
  assert.equal(e.canMarkWrong(), true);
  assert.ok(e.ownTimingFile()!.text.includes('hand: 3'));
  // Timed again: the line fixed by hand stays; the others are the AI's new ones.
  e.aiRequest();
  assert.equal(e.saveAiTiming(req.key, [[2.0, 2.4, 2.8, 3.2, 3.6], null, [6.4, 6.9]]), true);
  let f = parseTiming(e.ownTimingFile()!.text)!;
  assert.equal(f.lines[0]![0].t, 2.0);
  assert.equal(f.lines[2]![0].t, 6.0);
  // Marked as timed wrong: the AI times it after all, and it's the AI's again.
  const last = e.model.items.findIndex((it) => !it.gap && it.text && /drift/.test(it.text));
  e.aiRequest([{ item: last, fix: ['early'] }]);
  assert.equal(e.saveAiTiming(req.key, [[2.0, 2.4, 2.8, 3.2, 3.6], null, [6.4, 6.9]]), true);
  f = parseTiming(e.ownTimingFile()!.text)!;
  assert.equal(f.lines[2]![0].t, 6.4);
  assert.equal(f.hand, undefined);
  assert.equal(e.handFixedLines(), 0);
});

test('a timing made here is t-sync-test until the person says it is right; a new timing starts unchecked again', async () => {
  const storage = new MemoryStorage();
  const e = engine(storage);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  assert.equal(e.localSync(), null); // (LRCLIB's timing: not made here)
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, null, 3.2, 3.6], null, null]), true);
  assert.deepEqual(e.localSync(), { checked: false });
  e.checkLocalSync(true);
  assert.deepEqual(e.localSync(), { checked: true });
  // Kept: played again, still checked.
  const again = engine(storage);
  again.setTrack(song);
  await until(() => again.model.kind === 'synced');
  assert.deepEqual(again.localSync(), { checked: true });
  again.checkLocalSync(false);
  assert.deepEqual(again.localSync(), { checked: false });
  again.checkLocalSync(true);
  // Timed again: to be checked again.
  assert.equal(again.saveAiTiming(again.aiRequest()!.key, [null, [], [6.2, 6.7]]), true);
  assert.deepEqual(again.localSync(), { checked: false });
});

test('where LRCLIB marks the singing stopping (an empty timed line), the AI is told, by the line before it', async () => {
  const e = engine(new MemoryStorage());
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const req = e.aiRequest()!;
  assert.deepEqual(req.lines.map((l) => l.stop ?? null), [null, null, 9]);
});

test('lines the AI timed can be marked as timed wrong: they go with what is wrong and where they start now', async () => {
  const e = engine(new MemoryStorage());
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  assert.equal(e.canMarkWrong(), false); // (LRCLIB's timing: nothing the AI timed yet)
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, null, 3.2, 3.6], [], [6.2, 6.7]]), true);
  assert.equal(e.canMarkWrong(), true);
  const of = e.aiLinesOfItems();
  const first = e.model.items.findIndex((it) => !it.gap && it.text && /boats/.test(it.text));
  const last = e.model.items.findIndex((it) => !it.gap && it.text && /drift/.test(it.text));
  assert.equal(of[first], 0);
  assert.equal(of[last], 2);
  e.model.items.forEach((it, i) => { if (it.gap) assert.equal(of[i], null); });
  const marked = e.aiRequest([{ item: last, fix: ['long', 'nonsense'] }, { item: first, fix: ['late'] }])!;
  assert.deepEqual(marked.lines.map((l) => l.fix ?? null), [['late'], null, ['long']]);
  assert.deepEqual(marked.lines.map((l) => l.was ?? null), [2.1, null, 6.2]);
  // Not marked: asked as before.
  assert.deepEqual(e.aiRequest()!.lines.map((l) => l.fix ?? null), [null, null, null]);
  assert.deepEqual(e.aiRequest([{ item: last, fix: ['nonsense'] }])!.lines.map((l) => l.fix ?? null), [null, null, null]);
});

test('a line marked as timed wrong goes with where it starts in the song, for lyrics moved by a shift too', async () => {
  const e = engine(new MemoryStorage(), { ...upload, shift: 0.5 });
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const req = e.aiRequest()!;
  assert.deepEqual(req.lines.map((l) => l.t), [2.5, 5.5, 6.5]);
  assert.equal(e.saveAiTiming(req.key, [[2.6, 3, null, 3.7, 4.1], [], [6.7, 7.2]]), true);
  const last = e.model.items.findIndex((it) => !it.gap && it.text && /drift/.test(it.text));
  assert.equal(e.aiRequest([{ item: last, fix: ['late'] }])!.lines[2].was, 6.7);
});

test('notes on the AI timing are read by Gemini: only lines shown, fixes it knows, parts that run forwards', async () => {
  const prompts: string[] = [];
  let reply: unknown = {};
  const fetch = (async (url: string, init?: { body?: string }) => {
    if (url.includes('lrclib')) return fakeResponse({ status: 200, body: url.includes('/search') ? [upload] : upload });
    if (url.includes('generativelanguage')) {
      prompts.push(JSON.parse(init?.body || '{}').contents[0].parts[0].text);
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }] }), text: async () => '' };
    }
    return fakeResponse({ status: 404, body: {} });
  }) as unknown as FetchLike;
  const e = new LyricsEngine({ fetch, storage: new MemoryStorage(), debounceMs: 0, durationWaitMs: 0 });
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, null, 3.2, 3.6], [], [6.2, 6.7]]), true);
  const first = e.model.items.findIndex((it) => !it.gap && it.text && /boats/.test(it.text));
  const last = e.model.items.findIndex((it) => !it.gap && it.text && /drift/.test(it.text));
  // No key: not read.
  assert.deepEqual(await e.readTimingNotes([], [{ items: [first], text: 'a note' }]), { problem: 'No AI key' });
  e.setGeminiKey('test-key');
  reply = {
    fixes: [{ line: 1, fix: ['late', 'nonsense'] }, { line: 7, fix: ['early'] }],
    speakers: [{ from: 1, to: 1, name: '  Lina ' }, { from: 2, to: 2, name: 'Toma' }, { from: 2, to: 1, name: 'Backwards' }, { from: 0, to: 1, name: 'Nowhere' }],
    summary: ' Lina, then Toma. ',
  };
  const out = await e.readTimingNotes([{ item: last, fix: ['fast'] }], [{ items: [first], text: 'Lina sings this' }, { items: [], text: 'two singers' }]);
  assert.ok(!('problem' in out));
  if ('problem' in out) return;
  // (The person's mark stays, though Gemini's answer left it out.)
  assert.deepEqual(out.fixes, [{ item: first, fix: ['late'] }, { item: last, fix: ['fast'] }]);
  assert.deepEqual(out.unread, []);
  assert.deepEqual(out.speakers, [{ items: [first], name: 'Lina' }, { items: [last], name: 'Toma' }]);
  assert.equal(out.summary, 'Lina, then Toma.');
  assert.match(prompts[0], /About line 1: "Lina sings this"/);
  assert.match(prompts[0], /About the whole song: "two singers"/);
  assert.ok(prompts[0].split(String.fromCharCode(10)).some((l) => l.startsWith('2. 0:06 ') && l.endsWith('(marked: fast)')));
  // Set as hand-set speakers: the first on the left, the other on the right.
  assert.equal(e.setSpeakers(out.speakers), true);
  assert.deepEqual([e.model.items[first].side, e.model.items[last].side], ['left', 'right']);
  // Notes only about who sings: no fixes, so nothing is timed again.
  reply = { fixes: [], speakers: [{ from: 1, to: 2, name: '' }], summary: 'No one in particular.' };
  const only = await e.readTimingNotes([], [{ items: [], text: 'nobody in particular' }]);
  assert.ok(!('problem' in only) && only.fixes.length === 0 && only.speakers.length === 1);
  // A note about a line that gives no fix (it asks what none does): that line is said, not dropped unseen.
  reply = { fixes: [], speakers: [], summary: 'Nothing I can do.' };
  const none = await e.readTimingNotes([], [{ items: [last], text: 'the echo is wrong' }]);
  assert.ok(!('problem' in none));
  if (!('problem' in none)) assert.deepEqual(none.unread, [last]);
  // An unreadable answer is a problem, not a guess.
  reply = 'not json at all';
  assert.ok('problem' in await e.readTimingNotes([{ item: last, fix: ['fast'] }], [{ items: [], text: 'a note' }]));
});

test('a note about one word of a line: that word is what the AI times again, from where it started', async () => {
  let reply: unknown = {};
  const fetch = (async (url: string) => {
    if (url.includes('lrclib')) return fakeResponse({ status: 200, body: url.includes('/search') ? [upload] : upload });
    if (url.includes('generativelanguage')) return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }] }), text: async () => '' };
    return fakeResponse({ status: 404, body: {} });
  }) as unknown as FetchLike;
  const e = new LyricsEngine({ fetch, storage: new MemoryStorage(), debounceMs: 0, durationWaitMs: 0 });
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, 2.9, 3.2, 3.6], [], [6.2, 6.7]]), true);
  e.setGeminiKey('test-key');
  const first = e.model.items.findIndex((it) => !it.gap && it.text && /boats/.test(it.text));
  // Named as written (another comma, other capitals): the fourth word; a word not in the line: the line.
  reply = { fixes: [{ line: 1, word: 'The,', pos: 4, fix: ['early'] }, { line: 2, word: 'nowhere', pos: 1, fix: ['late'] }], speakers: [], summary: '' };
  const out = await e.readTimingNotes([], [{ items: [first], text: 'a note' }]);
  assert.ok(!('problem' in out));
  if ('problem' in out) return;
  assert.deepEqual(out.fixes[0], { item: first, fix: ['early'], word: 3 });
  assert.equal(out.fixes[1].word, undefined);
  // Asked of the AI: that word, where it started (not the line's start).
  const asked = e.aiRequest([out.fixes[0]])!;
  assert.deepEqual([asked.lines[0].fix, asked.lines[0].word, asked.lines[0].was], [['early'], 3, 3.2]);
  // Only whether that word moved counts: the line's first word moving isn't it.
  assert.equal(e.saveAiTiming(req.key, [[2.6, 2.7, 2.9, 3.2, 3.6], [], [6.2, 6.7]]), true);
  assert.deepEqual(e.markResult(req.key), { marked: 1, changed: 0 });
  e.aiRequest([out.fixes[0]]);
  assert.equal(e.saveAiTiming(req.key, [[2.6, 2.7, 2.9, 3.6, 3.8], [], [6.2, 6.7]]), true);
  assert.deepEqual(e.markResult(req.key), { marked: 1, changed: 1 });
  // A word marked that ends elsewhere now, where it starts as before: changed too.
  e.aiRequest([out.fixes[0]]);
  assert.equal(e.saveAiTiming(req.key, [[2.6, 2.7, 2.9, 3.6, 3.8], [], [6.2, 6.7]], [[null, null, null, 3.65, null], null, null]), true);
  assert.deepEqual(e.markResult(req.key), { marked: 1, changed: 1 });
});

test('a note about a line’s brackets: a fix on each bracketed word, never the line; a time it gives goes with it', async () => {
  let reply: unknown = {};
  const echo: LrcRecord = { ...upload, syncedLyrics: '[00:02.00]Paper boats (on the river)\n[00:05.00]drift away\n[00:08.00]', plainLyrics: 'Paper boats (on the river)\ndrift away' };
  const fetch = (async (url: string) => {
    if (url.includes('lrclib')) return fakeResponse({ status: 200, body: url.includes('/search') ? [echo] : echo });
    if (url.includes('generativelanguage')) return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }] }), text: async () => '' };
    return fakeResponse({ status: 404, body: {} });
  }) as unknown as FetchLike;
  const e = new LyricsEngine({ fetch, storage: new MemoryStorage(), debounceMs: 0, durationWaitMs: 0 });
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, [[2.0, 2.5, 3.0, 3.3, 3.6], [5.0, 5.5]]), true);
  e.setGeminiKey('test-key');
  const first = e.model.items.findIndex((it) => !it.gap && it.text && /boats/.test(it.text));
  // "The brackets start earlier": each bracketed word, as shown too late; the line itself isn't marked.
  reply = { fixes: [{ line: 1, brackets: true, fix: ['late'] }], speakers: [], summary: '' };
  let out = await e.readTimingNotes([], [{ items: [first], text: 'a note' }]);
  assert.ok(!('problem' in out));
  if ('problem' in out) return;
  assert.deepEqual(out.fixes, [2, 3, 4].map((word) => ({ item: first, fix: ['late'], word })));
  // Gemini also marking the whole line for a note about its brackets: that goes; the person's own mark stays.
  reply = { fixes: [{ line: 1, brackets: true, fix: ['fast'] }, { line: 1, fix: ['fast', 'early'] }], speakers: [], summary: '' };
  out = await e.readTimingNotes([], [{ items: [first], text: 'a note' }]);
  if ('problem' in out) return assert.fail(out.problem);
  assert.deepEqual(out.fixes, [2, 3, 4].map((word) => ({ item: first, fix: ['fast'], word })));
  out = await e.readTimingNotes([{ item: first, fix: ['long'] }], [{ items: [first], text: 'a note' }]);
  if ('problem' in out) return assert.fail(out.problem);
  assert.deepEqual(out.fixes, [{ item: first, fix: ['long'] }, ...[2, 3, 4].map((word) => ({ item: first, fix: ['fast'], word }))]);
  // "They come in at 0:02.2": no fix named, so the time says which way; it goes on the group's first word.
  reply = { fixes: [{ line: 1, brackets: true, fix: [], at: '0:02.2' }], speakers: [], summary: '' };
  out = await e.readTimingNotes([], [{ items: [first], text: 'they come in at 0:02.2' }]);
  if ('problem' in out) return assert.fail(out.problem);
  assert.deepEqual(out.fixes[0], { item: first, fix: ['late'], word: 2, start: 2.2 });
  assert.equal(out.fixes[1].start, undefined);
  // Asked of the AI: those words, where each started, the time on the first; nothing about the line itself.
  const asked = e.aiRequest(out.fixes)!;
  assert.deepEqual(asked.lines[0].lineFix, []);
  assert.deepEqual(asked.lines[0].wordFixes, [{ word: 2, fix: ['late'], was: 3, wasEnd: 3.3, start: 2.2 }, { word: 3, fix: ['late'], was: 3.3, wasEnd: 3.6 }, { word: 4, fix: ['late'], was: 3.6, wasEnd: 5 }]);
  // The AI's answer: the brackets moved, and the line's other words too (timed again): those stay as they were.
  assert.equal(e.saveAiTiming(req.key, [[1.6, 2.1, 2.2, 2.6, 2.9], [5.0, 5.5]]), true);
  const kept = parseTiming(e.ownTimingFile()!.text)!;
  assert.deepEqual(kept.lines[0]!.map((w) => w.t), [2.0, 2.5, 2.2, 2.6, 2.9]);
  // A time for a whole line goes with the line.
  reply = { fixes: [{ line: 2, fix: ['early'], at: '0:05.6' }], speakers: [], summary: '' };
  out = await e.readTimingNotes([], [{ items: [first], text: 'it starts at 0:05.6' }]);
  if ('problem' in out) return assert.fail(out.problem);
  const line2 = e.aiRequest(out.fixes)!.lines[1];
  assert.deepEqual([line2.fix, line2.start], [['early'], 5.6]);
  // A time Gemini gives when no note has one is its own guess: dropped, the fix stays ("the brackets start
  // too late" came back with a time after them, and they moved later: Say My Name, 2026-12-03).
  reply = { fixes: [{ line: 1, brackets: true, fix: ['late'], at: '0:04' }], speakers: [], summary: '' };
  out = await e.readTimingNotes([], [{ items: [first], text: 'the brackets start too late' }]);
  if ('problem' in out) return assert.fail(out.problem);
  assert.deepEqual(out.fixes, [2, 3, 4].map((word) => ({ item: first, fix: ['late'], word })));
});

test('words in brackets moved under the line keep the lines fixed before as they are', async () => {
  const echo: LrcRecord = { ...upload, syncedLyrics: '[00:02.00]Paper boats sail down (the river)\n[00:08.00]drift away now\n[00:12.00]under the bridge\n[00:16.00]',
    plainLyrics: 'Paper boats sail down (the river)\ndrift away now\nunder the bridge' };
  const fetch = (async (url: string) => fakeResponse({ status: url.includes('lrclib') ? 200 : 404, body: url.includes('/search') ? [echo] : url.includes('lrclib') ? echo : {} })) as unknown as FetchLike;
  const e = new LyricsEngine({ fetch, storage: new MemoryStorage(), debounceMs: 0, durationWaitMs: 0 });
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const req = e.aiRequest()!;
  const shown = (re: RegExp) => e.model.items.find((it) => !it.gap && it.text && re.test(it.text))!;
  assert.equal(e.saveAiTiming(req.key, [[2.0, 2.3, 2.6, 2.9, 3.6, 4.0], [8.0, 8.4, 8.8], [12.0, 12.4, 12.8]]), true);
  // Line 2 marked and timed again: it starts at 7.5 now.
  e.aiRequest([{ item: e.model.items.indexOf(shown(/drift/)), fix: ['late'] }]);
  assert.equal(e.saveAiTiming(req.key, [[2.0, 2.3, 2.6, 2.9, 3.6, 4.0], [7.5, 7.9, 8.3], [12.0, 12.4, 12.8]]), true);
  // Then line 1's brackets, marked shown too late: the AI's answer has them under the line's other words, and
  // line 2 as it first heard it. Line 2 stays as it was fixed.
  const first = e.model.items.indexOf(shown(/boats/));
  e.aiRequest([4, 5].map((word) => ({ item: first, fix: ['late'], word })));
  assert.equal(e.saveAiTiming(req.key, [[2.0, 2.3, 2.6, 2.9, 2.7, 3.1], [8.0, 8.4, 8.8], [12.0, 12.4, 12.8]]), true);
  assert.deepEqual(shown(/boats/).words!.map((w) => w.t), [2.0, 2.3, 2.6, 2.9, 2.7, 3.1]);
  assert.deepEqual(shown(/drift/).words!.map((w) => w.t), [7.5, 7.9, 8.3]);
});

test('a line’s word timing made here can be adjusted by hand: kept, shown, and checked', async () => {
  const storage = new MemoryStorage();
  const e = engine(storage);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const first = e.model.items.findIndex((it) => !it.gap && it.text && /boats/.test(it.text));
  assert.equal(e.lineTiming(first), null); // (LRCLIB's own timing: nothing made here yet)
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, 2.9, 3.2, 3.6], [], [6.2, 6.7]], [4.2, null, 7.1]), true);
  const lt = e.lineTiming(first)!;
  assert.equal(lt.words.length, 5);
  assert.deepEqual(lt.t, [2.1, 2.5, 2.9, 3.2, 3.6]);
  // The last three words a little earlier.
  const t = lt.t.map((x, j) => (j >= 2 && x != null ? Math.round((x - 0.2) * 100) / 100 : x));
  const end = lt.end.map((x) => (x != null ? Math.round((x - 0.2) * 100) / 100 : x));
  assert.equal(e.setLineTiming(first, t, end), true);
  assert.deepEqual(e.model.items[first].words!.map((w) => w.t), [2.1, 2.5, 2.7, 3, 3.4]);
  assert.ok(e.model.mine);
  assert.equal(e.ownTimingMade(req.key), 'ai'); // (still the AI's: timing again with AI redoes it)
  // Starts out of order, or an end before its start: refused, nothing changes.
  assert.equal(e.setLineTiming(first, [2.1, 2.0, 2.7, 3, 3.4], end), false);
  assert.equal(e.setLineTiming(first, t, [null, null, null, null, 3.0]), false);
  assert.equal(e.setLineTiming(first, t.slice(1), end.slice(1)), false);
  assert.deepEqual(e.lineTiming(first)!.t, [2.1, 2.5, 2.7, 3, 3.4]);
  // Kept: the song played again shows it.
  const again = engine(storage);
  again.setTrack(song);
  await until(() => again.model.kind === 'synced' && !!again.model.mine);
  assert.deepEqual(again.model.items[first].words!.map((w) => w.t), [2.1, 2.5, 2.7, 3, 3.4]);
});

test('the AI’s timing of the person’s own lyrics can be adjusted by hand too', async () => {
  const e = engine(new MemoryStorage());
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const req0 = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req0.key, [[2.1, 2.5, 2.9, 3.2, 3.6], [], [6.2, 6.7]]), true);
  assert.equal(e.saveYourWords(e.yourWordsDraft().replace('drift away', 'drift far away')), true);
  assert.deepEqual(e.yourWordsShown(), { timed: true });
  const first = e.model.items.findIndex((it) => !it.gap && it.text && /boats/.test(it.text));
  const lt = e.lineTiming(first)!;
  assert.ok(lt && lt.t[0] != null);
  const t = lt.t.map((x) => (x != null ? Math.round((x + 0.1) * 100) / 100 : x));
  const end = lt.end.map((x) => (x != null ? Math.round((x + 0.1) * 100) / 100 : x));
  assert.equal(e.setLineTiming(first, t, end), true);
  assert.equal(e.model.items[first].words![0].t, Math.round((lt.t[0]! + 0.1) * 100) / 100);
  assert.deepEqual(e.yourWordsShown(), { timed: true });
});

test('the word a note names is found by its letters, and the same one among the AI’s words', () => {
  const shown = [{ text: 'Go ' }, { text: 'g-g-go, ' }, { text: 'go ' }, { text: 'now' }];
  assert.equal(wordNamed(shown, 'G-G-GO', 2), 1);
  assert.equal(wordNamed(shown, 'go', 3), 2); // (its place, when it's that word)
  assert.equal(wordNamed(shown, 'go', 4), 0); // (else the first)
  assert.equal(wordNamed(shown, 'later', 1), -1);
  assert.equal(wordNamed(shown, '', 1), -1);
  // The second "go" shown is the second "go" the AI is asked (a name in front isn't sung: left out).
  assert.equal(sameWordIn(shown.map((w) => w.text), 2, ['', 'Go ', 'g-g-go, ', 'go ', 'now']), 3);
  assert.equal(sameWordIn(shown.map((w) => w.text), 3, ['Go ', 'go']), -1);
});

test('after the AI times a song again with lines marked, it says how many of them it changed', async () => {
  const e = engine(new MemoryStorage());
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, null, 3.2, 3.6], [], [6.2, 6.7]]), true);
  assert.equal(e.markResult(req.key), null); // (nothing marked)
  const first = e.model.items.findIndex((it) => !it.gap && it.text && /boats/.test(it.text));
  const last = e.model.items.findIndex((it) => !it.gap && it.text && /drift/.test(it.text));
  e.aiRequest([{ item: first, fix: ['early'] }, { item: last, fix: ['fast'] }]);
  e.aiRequest(); // (asking whether it can be timed doesn't forget the marks)
  assert.equal(e.saveAiTiming(req.key, [[2.5, 2.8, null, 3.3, 3.7], [], [6.25, 6.75]]), true);
  assert.deepEqual(e.markResult(req.key), { marked: 2, changed: 1 });
  assert.equal(e.markResult(req.key), null); // (said once)
});

test('the AI’s timing picked in "Choose lyrics" shows as it is now: timed again, or gone once deleted', async () => {
  const storage = new MemoryStorage();
  const store = (x: LyricsEngine) => (x as unknown as { store: { set(k: string, v: unknown): void; get(k: string): unknown } }).store;
  const e = engine(storage);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const req = e.aiRequest()!;
  e.saveAiTiming(req.key, [[2.1, 2.5, 2.9, 3.2, 3.6], [], [6.2, 6.7]]);
  const copy = { at: Date.now(), r: e.model.mine ? (e as unknown as { showing: LrcRecord }).showing : null, k: 'x' };
  store(e).set('pick|' + req.key, copy); // (as picking it in "Choose lyrics" keeps it)
  e.aiRequest();
  e.saveAiTiming(req.key, [[2.3, 2.6, 2.9, 3.2, 3.6], [], [6.2, 6.7]]);
  store(e).set('pick|' + req.key, copy); // (a copy from before)
  const again = engine(storage);
  again.setTrack(song);
  await until(() => again.model.kind === 'synced' && !!again.model.mine);
  assert.equal(again.model.items.find((it) => it.words)!.words![0].t, 2.3);
  again.deleteOwnTiming();
  await until(() => again.model.kind === 'synced' && !again.model.mine);
  assert.equal(store(again).get('pick|' + req.key), null);
});

test('an answer the AI was still working on is dropped once its timing is deleted; the same answer again is told apart', async () => {
  const plain: LrcRecord = { ...upload, syncedLyrics: null };
  const e = engine(new MemoryStorage(), plain);
  e.setTrack(song);
  await until(() => e.model.kind === 'plain');
  const req = e.aiRequest()!;
  const starts = [[2.1, 2.5, 2.9, 3.2, 3.6], [], [6.2, 6.7]];
  assert.equal(e.saveAiTiming(req.key, starts), true);
  assert.equal(e.aiSameAsBefore(req.key), false);
  // Asked again, nothing marked: the same answer.
  e.aiRequest();
  assert.equal(e.saveAiTiming(req.key, starts), true);
  assert.equal(e.aiSameAsBefore(req.key), true);
  assert.equal(e.aiSameAsBefore(req.key), false); // (said once)
  // Asked again, then deleted before the answer came: the answer is dropped.
  e.aiRequest();
  e.deleteOwnTiming();
  await until(() => e.model.kind === 'plain');
  assert.equal(e.saveAiTiming(req.key, starts), false);
  assert.equal(e.model.kind, 'plain');
  assert.equal(e.model.mine, undefined);
  // Asked again after that: kept as usual.
  e.aiRequest();
  assert.equal(e.saveAiTiming(req.key, starts), true);
  assert.equal(e.model.kind, 'synced');
});

test('lyrics put right keep the AI’s word timing for the words that stay', async () => {
  const e = engine(new MemoryStorage());
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, 2.9, 3.2, 3.6], [], [6.2, 6.7]]), true);
  // A word taken out of the first line, one added to the last.
  const draft = e.yourWordsDraft().replace('on the river', 'the river').replace('drift away', 'drift far away');
  assert.equal(e.saveYourWords(draft), true);
  assert.equal(e.model.kind, 'synced');
  assert.deepEqual(e.yourWordsShown(), { timed: true });
  const lines = e.model.items.filter((it) => it.words);
  assert.deepEqual(lines[0].words!.map((w) => w.t), [2.1, 2.5, 3.2, 3.6]);
  assert.equal(lines[1].words![0].t, 6.2);
  assert.equal(lines[1].words![2].t, 6.7);
  assert.ok(e.localSync()); // (timed here by the AI: t-sync-test until checked)
  // Lyrics given with only their lines timed: no word timing here, so no t-sync label.
  const plainEngine = engine(new MemoryStorage());
  plainEngine.setTrack(song);
  await until(() => plainEngine.model.kind === 'synced');
  assert.equal(plainEngine.saveYourWords('[00:02.00]Paper boats the river\n[00:06.00]drift away'), true);
  assert.equal(plainEngine.localSync(), null);
});

test('the AI’s timing adjusted, then fixed with the hand timer: still the AI’s, with only the lines fixed', async () => {
  const storage = new MemoryStorage();
  const e = engine(storage);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, 2.9, 3.2, 3.6], [], [6.2, 6.7]], [4.2, null, 7.1]), true);
  const first = e.model.items.findIndex((it) => !it.gap && it.text && /boats/.test(it.text));
  const lt = e.lineTiming(first)!;
  assert.equal(e.setLineTiming(first, lt.t.map((x) => (x != null ? x + 0.1 : x)), lt.end.map((x) => (x != null ? x + 0.1 : x))), true);
  assert.equal(e.startTiming(), true);
  assert.equal(e.timing!.from, 'ai');
  e.pickWord(2, 0);
  assert.equal(e.markStart(6.1), '');
  assert.equal(e.saveTiming(), true);
  assert.equal(e.ownTimingMade(req.key), 'ai');
  assert.equal(e.handFixedLines(), 2); // (the line adjusted, and the one timed by hand)
});

test('the same song from another service, named a little differently, keeps the lyrics and timing made for it', async () => {
  const storage = new MemoryStorage();
  const e = engine(storage, null);
  e.setTrack(song);
  await until(() => e.model.kind === 'none');
  assert.equal(e.saveYourWords('Paper boats on the river\ndrift away'), true);
  // Spotify's names for it: the guest among the artists, the edit in the title.
  const twin = engine(storage, null);
  twin.setTrack({ title: 'Paper Boats - Radio Edit', artist: 'Demo Band, Guest', duration: 31, key: 'demo band|paper boats' });
  await until(() => twin.model.kind === 'plain');
  assert.equal(twin.yourWordsText(), 'Paper boats on the river\ndrift away');
  // Without the name it's kept under, it's a song of its own.
  const other = engine(storage, null);
  other.setTrack({ title: 'Paper Boats - Radio Edit', artist: 'Demo Band, Guest', duration: 31 });
  await until(() => other.model.kind === 'none');
});

test('own lyrics given on Spotify: the AI times them on YouTube Music, and Spotify shows them timed', async () => {
  const storage = new MemoryStorage(), key = 'demo band|paper boats';
  const e = engine(storage); // (LRCLIB has lyrics for it too)
  e.setTrack({ title: 'Paper boats', artist: 'Demo Band', duration: 30 });
  await until(() => e.model.kind === 'synced');
  assert.equal(e.saveYourWords('Paper boats on my river\ndrift far away'), true);
  // Something else played in between; then YouTube Music's names, with the song the lyrics were given for.
  e.setTrack({ ...song, title: 'Another Song' });
  e.setTrack({ title: 'Paper Boats', artist: 'Demo Band & Guest', duration: 31, videoId: 'abcdefghijk', key });
  await until(() => !!e.yourWordsShown());
  const req = e.aiRequest()!;
  assert.equal(req.key, key);
  assert.deepEqual(req.lines.map((l) => l.words), [['Paper', 'boats', 'on', 'my', 'river'], ['drift', 'far', 'away']]);
  assert.ok(req.lines.every((l) => l.t == null)); // (no line times: the whole song is listened to)
  assert.equal(e.saveAiTiming(req.key, [[2, 2.5, 3, 3.3, 3.6], [6, 6.4, 6.8]]), true);
  const back = engine(storage);
  back.setTrack({ title: 'Paper boats', artist: 'Demo Band', duration: 30 });
  await until(() => back.model.kind === 'synced' && !!back.yourWordsShown());
  assert.deepEqual(back.yourWordsShown(), { timed: true });
  assert.deepEqual(back.model.items.filter((it) => it.words).map((it) => it.words!.map((w) => w.t)), [[2, 2.5, 3, 3.3, 3.6], [6, 6.4, 6.8]]);
});

test('lyrics in Cyrillic are timed by the AI in Latin letters, and shown as they are', async () => {
  // (Made-up words.)
  const cyr: LrcRecord = { ...upload, syncedLyrics: '[00:02.00]Папирни бродови плове\n[00:06.00]низ реку\n[00:09.00]', plainLyrics: 'Папирни бродови плове\nниз реку' };
  const fetch = (async (url: string) => fakeResponse({ status: url.includes('lrclib') ? 200 : 404, body: url.includes('/search') ? [cyr] : url.includes('lrclib') ? cyr : {} })) as unknown as FetchLike;
  const e = new LyricsEngine({ fetch, storage: new MemoryStorage(), debounceMs: 0, durationWaitMs: 0 });
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const req = e.aiRequest()!;
  assert.ok(req);
  assert.deepEqual(req.lines.map((l) => l.words), [['Papirni', 'brodovi', 'plove'], ['niz', 'reku']]);
  assert.equal(e.saveAiTiming(req.key, [[2.0, 2.6, 3.2], [6.0, 6.5]]), true);
  const first = e.model.items.find((it) => !it.gap && it.text)!;
  assert.equal(first.text, 'Папирни бродови плове');
  assert.deepEqual(first.words!.map((w) => w.t), [2.0, 2.6, 3.2]);
  // A word marked goes to the AI as the same word, in Latin letters.
  const asked = e.aiRequest([{ item: e.model.items.indexOf(first), fix: ['late'], word: 1 }])!;
  assert.equal(asked.lines[0].word, 1);
});

test('the AI’s timing kept once another song is on clears a source picked before, so it shows the next time', async () => {
  const storage = new MemoryStorage();
  const store = (x: LyricsEngine) => (x as unknown as { store: { set(k: string, v: unknown): void; get(k: string): unknown } }).store;
  const e = engine(storage);
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  const req = e.aiRequest()!;
  store(e).set('pick|' + req.key, { at: Date.now(), r: (e as unknown as { showing: LrcRecord }).showing, k: 'lrclib:1' }); // (a source picked)
  e.setTrack({ ...song, title: 'Another Song' });
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, 2.9, 3.2, 3.6], [], [6.2, 6.7]]), true);
  assert.equal(store(e).get('pick|' + req.key), null);
  const again = engine(storage);
  again.setTrack(song);
  await until(() => again.model.kind === 'synced' && !!again.model.mine);
  assert.equal(again.model.items.find((it) => it.words)!.words![0].t, 2.1);
});

test('timing by hand opens on the upload the AI timed, even when the song now finds another', async () => {
  // (2026-12-11, Barbaras Rhabarberbar: the AI timed one upload; another spelling of the artist found another,
  // so the hand timer opened with none of the AI's times.)
  const storage = new MemoryStorage();
  const a = engine(storage);
  a.setTrack(song);
  await until(() => a.model.kind === 'synced');
  const req = a.aiRequest()!;
  assert.equal(a.saveAiTiming(req.key, [[2.0, 2.3, 2.6, 2.9, 3.2], [], [6.0, 6.4]]), true);
  // Later the song finds another upload (other lines), but LRCLIB still has the one timed.
  const other: LrcRecord = { ...upload, id: 777, syncedLyrics: '[00:02.00]Something else entirely\n[00:06.00]and more\n[00:09.00]', plainLyrics: 'Something else entirely\nand more' };
  for (let i = storage.length - 1; i >= 0; i--) { const k = storage.key(i)!; if (!/mytiming|pick/.test(k)) storage.removeItem(k); }
  const asked: string[] = [];
  const fetch = (async (url: string) => {
    asked.push(url);
    if (/\/get\/123456/.test(url)) return fakeResponse({ status: 200, body: upload });
    if (url.includes('lrclib')) return fakeResponse({ status: 200, body: url.includes('/search') ? [other] : other });
    return fakeResponse({ status: 404, body: {} });
  }) as unknown as FetchLike;
  const e = new LyricsEngine({ fetch, storage, debounceMs: 0, durationWaitMs: 0 });
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  assert.equal(e.ownTimingMade(e.key), 'ai');
  assert.equal(e.canTimeWords(), true);
  await e.fetchTimedUpload();
  assert.ok(asked.some((u) => /\/get\/123456/.test(u)));
  assert.equal(e.startTiming(), true);
  assert.equal(e.timing!.base.id, 123456);
  assert.equal(e.timing!.from, 'ai');
  assert.deepEqual(e.timing!.starts[0], [2.0, 2.3, 2.6, 2.9, 3.2]);
});

test('timed again by the AI, a song keeps the upload it was timed on, not the one its other name finds', async () => {
  // (2026-12-11, Smack That: lines marked on Spotify, as "Akon, Eminem", went to the AI on the upload that name
  // finds, and the answer replaced the timing made on the upload "Akon" finds on YouTube Music.)
  const storage = new MemoryStorage();
  const a = engine(storage);
  a.setTrack(song);
  await until(() => a.model.kind === 'synced');
  assert.equal(a.saveAiTiming(a.aiRequest()!.key, [[2.0, 2.3, 2.6, 2.9, 3.2], [], [6.0, 6.4]]), true);
  const other: LrcRecord = { ...upload, id: 777, syncedLyrics: '[00:02.00]Something else entirely\n[00:06.00]and more\n[00:09.00]', plainLyrics: 'Something else entirely\nand more' };
  for (let i = storage.length - 1; i >= 0; i--) { const k = storage.key(i)!; if (!/mytiming|pick/.test(k)) storage.removeItem(k); }
  const fetch = (async (url: string) => {
    if (/\/get\/123456/.test(url)) return fakeResponse({ status: 200, body: upload });
    if (url.includes('lrclib')) return fakeResponse({ status: 200, body: url.includes('/search') ? [other] : other });
    return fakeResponse({ status: 404, body: {} });
  }) as unknown as FetchLike;
  const e = new LyricsEngine({ fetch, storage, debounceMs: 0, durationWaitMs: 0 });
  e.setTrack(song);
  await until(() => e.model.kind === 'synced' && e.aiRequest(null, true) != null);
  assert.equal(e.aiRequest(null, true)!.lrclib, 123456);
});

test("the upload a song was timed on is found by its id when LRCLIB's search misses it", async () => {
  // (2026-12-11, MILION: the video's title found nothing on LRCLIB, so the AI-timed upload was nowhere among
  // the lyrics found, though the song showed "Timed by AI, words from LRCLIB".)
  const storage = new MemoryStorage();
  const a = engine(storage);
  a.setTrack(song);
  await until(() => a.model.kind === 'synced');
  assert.equal(a.saveAiTiming(a.aiRequest()!.key, [[2.0, 2.3, 2.6, 2.9, 3.2], [], [6.0, 6.4]]), true);
  for (let i = storage.length - 1; i >= 0; i--) { const k = storage.key(i)!; if (!/mytiming|pick/.test(k)) storage.removeItem(k); }
  const asked: string[] = [];
  const fetch = (async (url: string) => {
    asked.push(url);
    if (/\/get\/123456/.test(url)) return fakeResponse({ status: 200, body: upload });
    if (url.includes('lrclib')) return fakeResponse({ status: url.includes('/search') ? 200 : 404, body: url.includes('/search') ? [] : {} });
    return fakeResponse({ status: 404, body: {} });
  }) as unknown as FetchLike;
  const e = new LyricsEngine({ fetch, storage, debounceMs: 0, durationWaitMs: 0 });
  e.setTrack(song);
  await until(() => e.model.kind === 'synced' && !!e.choices && !e.gathering);
  assert.ok(asked.some((u) => /\/get\/123456/.test(u)));
  assert.ok(e.choices!.some((c) => c.source === 'LRCLIB'));
});

test('asking whether the AI may time a song only looks: it doesn\'t change what an answer is checked against', async () => {
  const e = engine();
  e.setTrack(song);
  await until(() => e.model.kind === 'synced');
  // (Nothing asked yet: an answer is refused, also after the menus looked.)
  assert.equal(e.aiCanTime(), true);
  assert.equal(e.canMarkWrong(), false);
  assert.equal(e.saveAiTiming(e.key, [[2.1, 2.5, 2.9, 3.2, 3.6], [], [6.2, 6.7]]), false);
  const req = e.aiRequest()!;
  assert.equal(e.aiCanTime(), true);
  assert.equal(e.saveAiTiming(req.key, [[2.1, 2.5, 2.9, 3.2, 3.6], [], [6.2, 6.7]]), true);
});
