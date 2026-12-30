/* Lyrics in scripts the AI hears as they are (Chinese, Japanese, Korean, Thai...): what it's asked for, and
   that its answer is kept without a word more in the line. All lines are made up. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { unitsOf } from '../src/units.ts';
import { inSyllables, syllableStarts } from '../src/syllable.ts';
import { applyTiming, parseTiming, textCheck, textLines, withoutSyllables, wordsOf } from '../src/owntiming.ts';
import { MemoryStorage } from '../src/cache.ts';
import { LyricsEngine } from '../src/engine.ts';
import { fakeResponse } from '../demo/fake-lrclib.ts';
import type { FetchLike } from '../src/lrclib.ts';
import type { LrcRecord } from '../src/types.ts';

const ZH = ['纸船漂在河上', '河水 慢慢地走', '哈哈哈 x2', 'baby船走了'];
const chars = (...t: string[]) => [...new Set(t.join('').normalize('NFC'))].filter((c) => /[\p{L}\p{M}]/u.test(c) && !/\p{Script=Latin}/u.test(c)).join('');
const uploadOf = (lines: string[]): LrcRecord => ({
  id: 123456, trackName: 'Paper Boats', artistName: 'Demo Band', duration: 30,
  syncedLyrics: lines.map((l, i) => `[00:${String(2 + 4 * i).padStart(2, '0')}.00]${l}`).join('\n'), plainLyrics: lines.join('\n'),
});
const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(ok(), 'it never got there'); };
async function on(lines: string[], hears = chars(...lines), storage = new MemoryStorage()): Promise<LyricsEngine> {
  const upload = uploadOf(lines);
  const fetch = (async (url: string) => (url.includes('lrclib') ? fakeResponse({ status: 200, body: url.includes('/search') ? [upload] : upload }) : fakeResponse({ status: 404, body: {} }))) as unknown as FetchLike;
  const e = new LyricsEngine({ fetch, storage, debounceMs: 0, durationWaitMs: 0 });
  e.setAiHears(hears);
  e.setTrack({ title: 'Paper Boats', artist: 'Demo Band', album: '', duration: 30, videoId: 'abcdefghijk' });
  await until(() => e.model.kind === 'synced');
  return e;
}
const fileOf = (e: LyricsEngine) => parseTiming(e.ownTimingFile()!.text)!;

test('a line without spaces comes apart into what is sung one by one, with nothing lost', () => {
  const cases: [string, string[]][] = [
    ['你好，世界！', ['你', '好，', '世', '界！']], ['「きょうは」ラーメン', ['「きょ', 'う', 'は」', 'ラー', 'メ', 'ン']],
    ['(哈哈哈)', ['(哈', '哈', '哈)']], ['baby船走', ['baby', '船', '走']], ['"爱"你', ['"爱"', '你']], ['2026年', ['2026', '年']],
    ['か\u3099', ['か\u3099']], ['สวัสดีครับ', ['สวัสดี', 'ครับ']], ['사랑해', ['사랑해']], ['مرحبا', ['مرحبا']], ['नमस्ते', ['नमस्ते']], ['river', ['river']], ['...', ['...']], ['', ['']],
  ];
  for (const [w, units] of cases) { assert.deepEqual(unitsOf(w), units); assert.equal(units.join(''), w); }
});

test('the AI is only offered for a script it hears, and the lines go to it in their parts', async () => {
  const none = await on(ZH, '');
  assert.equal(none.aiCanTime(), false); // (MMS: a to z only)
  assert.equal(none.aiRequest(), null);
  none.setAiHears(chars(...ZH)); // (the other model picked meanwhile)
  assert.equal(none.aiCanTime(), true);
  none.setAiHears(chars('水上')); // (too few of its characters)
  assert.equal(none.aiCanTime(), false);
  const e = await on(ZH), req = e.aiRequest()!;
  assert.deepEqual(req.lines.map((l) => l.words), [['纸', '船', '漂', '在', '河', '上'], ['河', '水', '慢', '慢', '地', '走'], ['哈', '哈', '哈', '哈', '哈', '哈'], ['baby', '船', '走', '了']]);
  for (const lines of [['사랑해 너를', '종이배가 간다'], ['مرحبا يا بحر'], ['नमस्ते नदी'], ['שלום לנהר']]) {
    const k = await on(lines), l = k.aiRequest()!;
    assert.deepEqual(l.lines.map((x) => x.words), lines.map((x) => x.split(' '))); // (written with spaces: as they are)
    assert.equal((await on(lines, '')).aiCanTime(), false);
  }
});

test('Latin and Cyrillic songs ask for just the same, whatever the AI hears', async () => {
  for (const lines of [['Paper boats on the river', "don't drift away x2"], ['Лађе од папира', 'низ реку иду']]) {
    const a = await on(lines, ''), b = await on(lines, chars(...ZH));
    assert.deepEqual(b.aiRequest(), a.aiRequest());
    assert.ok(a.aiRequest());
  }
});

test('its answer is one word for each stretch between spaces, with its characters in the S rows', async () => {
  const storage = new MemoryStorage(), e = await on(ZH, undefined, storage), req = e.aiRequest()!;
  const ok = e.saveAiTiming(req.key,
    [[2, 2.4, 2.45, 3, null, 4], [6.1, 6.5, 7.2, 7.6, 8, 8.4], [10, 10.3, 10.6, 11, 11.3, 11.6], [14, 14.6, 15, 15.4]],
    [[null, null, null, null, null, 4.6], [null, 6.9, null, null, null, 9], [null, null, 10.9, null, null, 12], [null, null, null, null]]);
  assert.equal(ok, true);
  const f = fileOf(e), up = uploadOf(ZH), text = textLines(up);
  assert.equal(f.check, textCheck(text));
  assert.deepEqual(f.lines.map((l) => l!.length), text.map((l) => wordsOf(l).length)); // (words as they always counted)
  assert.deepEqual(f.lines[0], [{ t: 2, end: 4.6, syl: [[1, 2.4], [3, 3], [5, 4]] }]); // (one too short, and one not heard, go with the one before)
  assert.deepEqual(f.lines[1], [{ t: 6.1, end: 6.9, syl: [[1, 6.5]] }, { t: 7.2, end: 9, syl: [[1, 7.6], [2, 8], [3, 8.4]] }]);
  assert.deepEqual(f.lines[2], [{ t: 10, end: 10.9, syl: [[1, 10.3], [2, 10.6]] }, { t: 11, end: 12 }]); // (sung twice: lit until the second ends)
  assert.deepEqual(f.lines[3], [{ t: 14, end: 16, syl: [[4, 14.6], [5, 15], [6, 15.4]] }]); // (no end heard: a moment after its last)
  // Shown: every character lights up, and the line reads as it did.
  const it = e.model.items.filter((x) => x.words);
  assert.deepEqual(it.map((x) => x.text), text.map((l) => l.replace(' x2', '')));
  const shown = inSyllables(it[0].words!, true);
  assert.deepEqual(shown.map((w) => w.text), ['纸', '船漂', '在河', '上']);
  // Older copies, and telnes.de, read the same file with one time for each of those words.
  const plain = parseTiming(withoutSyllables(e.ownTimingFile()!.text))!;
  assert.deepEqual(plain.lines.map((l) => l!.map((w) => w.t)), f.lines.map((l) => l!.map((w) => w.t)));
  assert.ok(applyTiming(up, plain));
  // Started again: the same.
  const again = await on(ZH, undefined, storage);
  assert.deepEqual(inSyllables(again.model.items.find((x) => x.words)!.words!, true).map((w) => [w.text, w.t]), shown.map((w) => [w.text, w.t]));
});

test('a line the AI could not place stays untimed, and an answer of another length is refused', async () => {
  const e = await on(ZH), req = e.aiRequest()!;
  assert.equal(e.saveAiTiming(req.key, [null, [6.1, 6.5], [null, null, null, null, null, null], [14, 14.6, 15, 15.4]]), true);
  assert.deepEqual(fileOf(e).lines.map((l) => !!l), [false, false, false, true]);
});

test('a line marked wrong is asked for by its characters, from where each was shown', async () => {
  const e = await on(ZH), req = e.aiRequest()!;
  const starts = [[2, 2.4, 2.7, 3, 3.5, 4], [6.1, 6.5, 7.2, 7.6, 8, 8.4], [10, 10.3, 10.6, 11, 11.3, 11.6], [14, 14.6, 15, 15.4]];
  e.saveAiTiming(req.key, starts, starts.map((s) => s.map((_, j) => (j === s.length - 1 ? s[j] + 0.4 : null))));
  const item = (t: string) => e.model.items.findIndex((x) => x.text === t);
  const m = e.aiRequest([{ item: item(ZH[0]), fix: ['long'], word: 0 }, { item: item(ZH[1]), fix: ['late'], word: 1 }])!;
  assert.deepEqual([m.lines[0].fix, m.lines[0].word, m.lines[0].was], [['long'], undefined, 2]); // (all of the line: a mark on the line)
  assert.deepEqual(m.lines[0].shown, starts[0]);
  assert.deepEqual(m.lines[0].shownEnd, [2.4, 2.7, 3, 3.5, 4, 4.4]);
  assert.deepEqual([m.lines[1].fix, m.lines[1].word, m.lines[1].was], [['late'], 2, 7.2]); // (the second word is its third character on)
  assert.equal(m.lines[1].words.length, 6);
  // Only a character inside the first line moves: it counts as changed, and the lines not marked stay.
  const now = starts.map((s) => s.slice()); now[0][3] = 3.2; now[3][0] = 13;
  e.saveAiTiming(m.key, now, starts.map((s) => s.map((_, j) => (j === s.length - 1 ? s[j] + 0.4 : null))));
  assert.deepEqual(e.markResult(m.key), { marked: 2, changed: 1 });
  assert.equal(fileOf(e).lines[3]![0].t, 14);
});

test('a Korean word goes by its blocks when it is drawn out, and Arabic is never taken apart', () => {
  assert.deepEqual(syllableStarts('사랑해'), [1, 2]);
  assert.deepEqual(syllableStarts('(사랑해)'), [2, 3]);
  assert.deepEqual(syllableStarts('مرحبا'), []);
});

test('the list of characters the app ships: no Latin, Cyrillic or Greek among them, and enough for the scripts it says', async () => {
  const { letters, latin } = JSON.parse(readFileSync(new URL('../../src/YTMusicDesktop/omni-letters.json', import.meta.url), 'utf8')) as { letters: Record<string, number>; latin: Record<string, number> };
  const all = Object.keys(letters), ids = [...Object.values(letters), ...Object.values(latin)];
  assert.equal(Object.keys(latin).length, 26);
  assert.ok(all.every((c) => c.length === 1 && /^[\p{L}\p{M}]$/u.test(c) && !/[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}]/u.test(c)));
  assert.ok(new Set(ids).size === ids.length && ids.every((i) => i >= 4 && i < 10288));
  for (const l of ['纸船漂在河上', '紙船漂在河上', '紙の船が川をゆく', 'カミノフネ', '종이배가 간다', 'قارب من ورق', 'סירת נייר', 'कागज़ की नाव', 'เรือกระดาษ', 'কাগজের নৌকা', 'காகித படகு', 'ქაღალდის ნავი', 'Թղթե նավակ']) {
    const e = await on([l], all.join(''));
    assert.equal(e.aiCanTime(), true, l);
    assert.equal(e.aiRequest()!.lines[0].words.join('').replace(/\s/g, ''), l.replace(/\s/g, ''));
  }
});
