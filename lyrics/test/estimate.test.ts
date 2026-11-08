/* Estimated word timing: syllables by language, comma pauses, drawn-out words, background vocals. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { syllables, lyricsLang, estimateWords, songRate, backgroundFlags, leadingParens, drawnOut } from '../src/estimate.ts';
import { buildItems } from '../src/lyrics.ts';
import type { Word } from '../src/types.ts';

const dur = (w: Word) => (w.end as number) - w.t;

test('syllables are counted the way the language is sung', () => {
  assert.equal(syllables('time', 'en'), 1);
  assert.equal(syllables('makes', 'en'), 1);
  assert.equal(syllables('lantern', 'en'), 2);
  assert.equal(syllables('parle', 'fr'), 1);
  assert.equal(syllables('rekao', 'sc'), 3);  // a syllable for every vowel
  assert.equal(syllables('srce', 'sc'), 2);   // r between consonants
  assert.equal(syllables('time', ''), 2);     // unknown language: vowel groups
  assert.equal(syllables('東京', ''), 2);      // one per CJK character
});

test('the language is told from common words and letters', () => {
  assert.equal(lyricsLang([{ text: 'I know you want it and the night is ours' }, { text: 'so baby let it go' }]), 'en');
  assert.equal(lyricsLang([{ text: 'je ne sais pas pourquoi tu es là' }, { text: 'mais moi je suis avec toi' }]), 'fr');
  assert.equal(lyricsLang([{ text: 'ja sam tvoja i sve što imam je tu' }, { text: 'ne znam kad ćeš doći' }]), 'sc');
  assert.equal(lyricsLang([{ text: 'zorvan pelku mirada' }]), '');
});

test('estimated words run in order inside the line, and finish before the next line', () => {
  const ws = estimateWords('paper lanterns on the quiet water', 10, 14, 0.26, 'en')!;
  assert.equal(ws.length, 6);
  assert.equal(ws[0].t, 10);
  for (let i = 1; i < ws.length; i++) assert.ok(ws[i].t >= (ws[i - 1].end as number) - 1e-9);
  assert.ok((ws[ws.length - 1].end as number) <= 14);
  // Longer words get more time than short little words.
  assert.ok(dur(ws[1]) > dur(ws[2]), 'lanterns longer than on');
});

test('a comma gives a breath when the line has time to spare', () => {
  const ws = estimateWords('counting the markers, one by one', 0, 4.5, 0.26, 'en')!;
  const comma = ws.findIndex((w) => w.text.includes(','));
  const pause = ws[comma + 1].t - (ws[comma].end as number);
  assert.ok(pause > 0.3, `pause after the comma ${pause.toFixed(2)} s`);
  // Before a long instrumental break, that silence isn't the singer's to spend at the comma.
  const beforeBreak = estimateWords('counting the markers, one by one', 0, 30, 0.26, 'en')!;
  assert.ok(beforeBreak[comma + 1].t - (beforeBreak[comma].end as number) < pause / 2);
  assert.ok((beforeBreak[beforeBreak.length - 1].end as number) < 5, 'and the fill doesn\'t run through the break');
  // Without time to spare (a dense line) it runs straight through.
  const fast = estimateWords('counting the markers, one by one', 0, 1.6, 0.26, 'en')!;
  assert.ok(fast[comma + 1].t - (fast[comma].end as number) < 1e-9);
  // At most 1.6 s of pauses in a line, however many commas.
  const many = estimateWords('one, two, three, four, five, six', 0, 4, 0.26, 'en')!;
  const total = many.slice(1).reduce((a, w, i) => a + (w.t - (many[i].end as number)), 0);
  assert.ok(total > 0 && total <= 1.6 + 1e-9, `total pauses ${total.toFixed(2)} s`);
});

test('drawn-out words count as longer', () => {
  assert.ok(drawnOut('sooo') > 2);
  assert.ok(drawnOut('oh') > 1 && drawnOut('oh') < 2);
  assert.equal(drawnOut('so'), 1);
  const plain = estimateWords('the night is so long', 0, 4, 0.26, 'en')!;
  const longer = estimateWords('the night is sooo long', 0, 4, 0.26, 'en')!;
  assert.ok(dur(longer[3]) > 1.5 * dur(plain[3]));
});

test('background vocals in parentheses run over the main words', () => {
  const parts = 'the road keeps humming (humming low)'.match(/\S+\s*/g)!;
  assert.deepEqual(backgroundFlags(parts), [false, false, false, false, true, true]);
  const ws = estimateWords('the road keeps humming (humming low)', 0, 5, 0.26, 'en')!;
  const bg = ws.filter((w) => w.bg), main = ws.filter((w) => !w.bg);
  assert.equal(bg.length, 2);
  // The main words are paced as if the background weren't there...
  const alone = estimateWords('the road keeps humming', 0, 5, 0.26, 'en')!;
  main.forEach((w, i) => assert.ok(Math.abs(w.t - alone[i].t) < 1e-9));
  // ...and the echo comes in during the second half of the main words, not after them.
  assert.ok(bg[0].t < (main[main.length - 1].end as number));
});

test('parentheses that open a line are sung in order (and keep a smaller highlight)', () => {
  assert.equal(leadingParens(['(oh, ', 'oh) ', 'here ', 'we ', 'go']), 2);
  assert.deepEqual(backgroundFlags(['(oh, ', 'oh) ', 'here ', 'we ', 'go']), [false, false, false, false, false]);
  const items = buildItems([{ t: 1, text: '(Oh, oh) here we go again' }, { t: 5, text: 'next line' }], 10);
  const est = items.find((i) => i.text?.startsWith('(Oh'))!.est!;
  assert.ok(est[0].bgTimed && est[1].bgTimed && !est[2].bgTimed);
  assert.ok(est.every((w) => !w.bg));
});

test('a line mostly in parentheses (call and response) is sung in order', () => {
  const ws = estimateWords('go (go now) (go now)', 0, 4, 0.26, 'en')!;
  assert.ok(ws.every((w) => !w.bg));
  for (let i = 1; i < ws.length; i++) assert.ok(ws[i].t >= ws[i - 1].t);
});

test('the song sets its own pace: fast lines make a fast rate', () => {
  const mk = (step: number) => Array.from({ length: 12 }, (_, i) => ({ t: i * step, text: 'amber river walking by the window' }));
  const fast = songRate(mk(1.6), 'en'), slow = songRate(mk(4), 'en');
  assert.ok(fast < slow, `${fast} < ${slow}`);
  assert.equal(songRate([{ t: 0, text: 'too few lines' }], 'en'), 0.26);
});

test('buildItems: gaps for long silences, real word timing kept, estimates otherwise', () => {
  const items = buildItems([
    { t: 6, text: 'amber river walking by' },
    { t: 9, text: 'silver window glowing' },
    { t: 30, text: 'after a long instrumental break' },
    { t: 33, text: 'with words', words: [{ t: 33, text: 'with ' }, { t: 33.6, text: 'words' }] },
  ], 40);
  assert.ok(items[0].gap && items[0].t === 0.6, 'intro gap before a late first line');
  assert.ok(items.some((i) => i.gap && i.t > 9 && i.end === 30), 'break before the line at 30 s');
  const timed = items.find((i) => i.text === 'with words')!;
  assert.ok(timed.words && !timed.est);
  assert.ok(items.find((i) => i.text === 'silver window glowing')!.est);
});

test('a line sung on after the next one starts says until when', () => {
  const made = (t: number, end: number, text: string) => ({ t, end, text, words: [{ t: Math.max(t, end - 2), end, text }] });
  const items = buildItems([made(1, 6, 'held'), made(4, 7, 'second'), made(7, 7.05, 'touches'), made(7, 9, 'last'), made(20, 90, 'wild'), made(30, 32, 'end')], 100);
  assert.equal(items[0].until, 6);
  assert.equal(items[0].end, 4); // the next line still starts where it did
  assert.equal(items[0].words![0].end, 6); // and the word goes on filling
  assert.equal(items[1].until, undefined); // ends just as the next begins
  assert.equal(items.find((x) => x.text === 'wild')!.until, 45); // no more than 15 s
});
