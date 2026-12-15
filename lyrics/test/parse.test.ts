/* LRC and Lyricsfile parsing, and translations included in the lyrics. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLRC, parseLyricsfile, splitTranslations, borrowedTr } from '../src/parse.ts';
import { norm, SECTION } from '../src/text.ts';
import type { Line } from '../src/types.ts';
import { toLyricsfile } from '../demo/songs.ts';

const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test('LRC: timestamps, fractions, sorting, blank lines', () => {
  const lines = parseLRC([
    '[ti:Made Up]',
    '[00:12.50]second placeholder line',
    '[00:05.2]first placeholder line',
    '[01:02.345]third line here',
    '[01:10.00]',
    'no timestamp, ignored',
  ].join('\n'));
  assert.deepEqual(lines.map((l) => l.text), ['first placeholder line', 'second placeholder line', 'third line here', '']);
  close(lines[0].t, 5.2); close(lines[1].t, 12.5); close(lines[2].t, 62.345); close(lines[3].t, 70);
});

test('LRC: several timestamps on one line (a repeated chorus) and [offset:]', () => {
  const lines = parseLRC('[offset:+500]\n[00:10.00][00:30.00]chorus of the made-up song\n[00:20.00]a verse');
  assert.deepEqual(lines.map((l) => [l.t, l.text]), [[9.5, 'chorus of the made-up song'], [19.5, 'a verse'], [29.5, 'chorus of the made-up song']]);
});

test('LRC: enhanced word tags become word timing', () => {
  const [l] = parseLRC('[00:01.00]<00:01.00>paper <00:01.40>boats <00:02.10>sail');
  assert.equal(l.text, 'paper boats sail');
  assert.deepEqual(l.words!.map((w) => [w.t, w.text]), [[1, 'paper '], [1.4, 'boats '], [2.1, 'sail']]);
});

test('Lyricsfile: lines, word timing, end times', () => {
  const yaml = toLyricsfile([[2, 'paper lanterns drifting'], [6, 'over quiet water']], 'Made Up', 'Nobody');
  const lf = parseLyricsfile(yaml)!;
  assert.equal(lf.lines.length, 2);
  assert.equal(lf.lines[0].text, 'paper lanterns drifting');
  close(lf.lines[0].t, 2); assert.ok(lf.lines[0].end! > 2 && lf.lines[0].end! <= 6);
  assert.equal(lf.lines[0].words!.length, 3);
  assert.ok(lf.lines[0].words!.every((w, i, a) => i === 0 || w.t > a[i - 1].t));
});

test('Lyricsfile: words without a start time are spaced between their neighbours; offset applies', () => {
  const yaml = `metadata:
  title: Made Up
  offset_ms: 1000
lines:
  - text: one two three four
    start_ms: 11000
    end_ms: 15000
    words:
      - { text: "one ", start_ms: 11000, end_ms: 11500 }
      - { text: "two " }
      - { text: "three ", start_ms: 13000 }
      - { text: "four", start_ms: 14000 }
`;
  const lf = parseLyricsfile(yaml)!;
  const w = lf.lines[0].words!;
  close(lf.lines[0].t, 10);
  close(w[0].t, 10); close(w[2].t, 12); close(w[3].t, 13);
  assert.ok(w[1].t > 10.5 && w[1].t < 12, 'filled between its neighbours');
});

test('Lyricsfile: instrumental, unsynced text, and a merge key that does nothing', () => {
  assert.deepEqual(parseLyricsfile('metadata:\n  instrumental: true\n'), { instrumental: true, lines: [], plain: null });
  const lf = parseLyricsfile('metadata:\n  title: x\nplain: "just words"\nlines: []\n')!;
  assert.equal(lf.plain, 'just words');
  // Untrusted YAML: the core schema has no merge keys, so nothing reaches Object.prototype.
  parseLyricsfile('base: &b { polluted: yes }\nlines:\n  - <<: *b\n    start_ms: 1\n    text: hi\n');
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test('translations: "original / translation" on most lines', () => {
  const lines = ['uno dos / one two', 'tres cuatro / three four', 'cinco seis / five six', 'siete / seven', 'ocho nueve / eight nine']
    .map((text, i): Line => ({ t: i * 3, text }));
  const out = splitTranslations(lines, true);
  assert.deepEqual(out.map((l) => [l.text, l.tr]), [['uno dos', 'one two'], ['tres cuatro', 'three four'], ['cinco seis', 'five six'], ['siete', 'seven'], ['ocho nueve', 'eight nine']]);
});

test('translations: "(original) / (translation)" and "original^translation"', () => {
  const paren = ['(a b) / (c d)', '(e f) / (g h)', '(i j) / (k l)', '(m n) / (o p)'].map((text, i): Line => ({ t: i, text }));
  assert.deepEqual(splitTranslations(paren, true).map((l) => l.tr), ['c d', 'g h', 'k l', 'o p']);
  const caret = ['red^crimson', 'blue^azure', 'green^emerald', 'gold^amber'].map((text, i): Line => ({ t: i, text }));
  assert.deepEqual(splitTranslations(caret, true).map((l) => [l.text, l.tr]), [['red', 'crimson'], ['blue', 'azure'], ['green', 'emerald'], ['gold', 'amber']]);
});

test('translations: a second line with the same timestamp', () => {
  const lines: Line[] = [{ t: 1, text: 'original words' }, { t: 1, text: 'translated words' }, { t: 4, text: 'next line' }];
  const out = splitTranslations(lines, true);
  assert.deepEqual(out.map((l) => [l.text, l.tr]), [['original words', 'translated words'], ['next line', undefined]]);
});

test('two word-timed lines starting together are two lines, not a line and its translation', () => {
  const w = (t: number, end: number, text: string) => ({ t, end, text });
  const lines: Line[] = [
    { t: 19.261, text: 'right there baby', words: [w(19.261, 19.54, 'right '), w(19.54, 20.06, 'there '), w(21.09, 21.34, 'a '), w(21.34, 21.58, 'b '), w(21.58, 22.06, 'c '), w(22.06, 22.64, 'baby')] },
    { t: 19.268, text: 'just sing along', words: [w(19.268, 19.4, 'just '), w(19.4, 19.66, 'sing '), w(19.66, 21.51, 'along')] },
    { t: 23, text: 'next line' },
  ];
  const out = splitTranslations(lines, true);
  // (sung at once, as an ad-lib over the chorus: both stay, in time order, with their own times)
  assert.deepEqual(out.map((l) => [l.text, l.tr]), [['right there baby', undefined], ['just sing along', undefined], ['next line', undefined]]);
  close(out[0].t as number, 19.261); close(out[0].words![0].t, 19.261);
});

test('translations: a few slashes are not a translation', () => {
  const lines = ['left / right', 'a plain line', 'another plain line', 'and one more', 'last one'].map((text, i): Line => ({ t: i, text }));
  assert.ok(splitTranslations(lines, true).every((l) => !l.tr));
});

test('translations borrowed from another upload fill lines without one', () => {
  const lines = [{ t: 1, text: 'Sol de prueba' }, { t: 2, text: 'otra línea' }];
  const out = borrowedTr(lines, { trs: { [norm('Sol de prueba')]: 'Test sun' } });
  assert.equal(out[0].tr, 'Test sun');
  assert.equal(out[1].tr, undefined);
});

test('Unison\'s [bg:...] mark becomes backing vocals in brackets, never shown as text', () => {
  const lf = JSON.stringify({ version: '1.0', metadata: {}, lines: [{ text: 'we sail [bg:(far, far)]', start_ms: 1000, words: [
    { text: 'we ', start_ms: 1000 }, { text: 'sail', start_ms: 1300 }, { text: ' [bg:', start_ms: 1600 },
    { text: '(far, ', start_ms: 1800 }, { text: 'far)', start_ms: 2100 }, { text: ']', start_ms: 2500 }] }] });
  const l = parseLyricsfile(lf)!.lines[0];
  assert.equal(l.text, 'we sail (far, far)');
  assert.equal(l.words!.length, 4);
  assert.equal(l.words![3].end, 2.5);
  assert.equal(parseLRC('[00:01.00]hold on [bg: oh no]')[0].text, 'hold on (oh no)');
});

test('a sung line starting with a section word is not a heading (My Type: "Break it down…")', () => {
  for (const s of ['Chorus', 'Verse 2', 'Chorus:', 'Verse 1: Iggy', '[Strofa1: Iggy Biznis]', '(Bridge)', 'Hook x2', 'Chorus (x2)', '[Break]', 'Drop'])
    assert.ok(SECTION.test(s), s);
  for (const s of ['Break it down by shapes and sizes', "Drop it like it's hot", 'Hook me up', 'Intro to love'])
    assert.ok(!SECTION.test(s), s);
});
