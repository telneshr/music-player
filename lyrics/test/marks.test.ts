import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropMarks } from '../src/lyrics.ts';
import { HEADING, SECTION, sungPart } from '../src/text.ts';
import type { Line } from '../src/types.ts';

// Made-up lines only.
test('headings written out and lone repeat marks are not shown; square-bracket headings stay (they can name a singer)', () => {
  for (const h of ['Ref.', 'Ref:', 'Refren x2', 'Pripjev', '(x2)', 'x4', 'Chorus 2']) assert.equal(sungPart(h), null, h);
  assert.equal(sungPart('[Chorus: Ana]'), '[Chorus: Ana]');
  assert.equal(sungPart('Lanterns over water'), 'Lanterns over water');
  assert.equal(sungPart('(lanterns over water)'), '(lanterns over water)');
});

test('a repeat mark at a line\'s end and a heading\'s name at its start are taken out of the line', () => {
  assert.equal(sungPart('Lanterns over water x4'), 'Lanterns over water');
  assert.equal(sungPart('Lanterns over water (x3)'), 'Lanterns over water');
  assert.equal(sungPart('Ref: lanterns over water'), 'lanterns over water');
  assert.equal(sungPart('Box x4 room'), 'Box x4 room');
});

test('the line sung again keeps its last word lit until the repeats end', () => {
  const lines: Line[] = [
    { t: 1, text: 'Ref.' },
    { t: 2, text: 'Lanterns over water x4', words: [
      { t: 2, end: 2.4, text: 'Lanterns ' }, { t: 2.5, end: 2.8, text: 'over ' }, { t: 2.9, end: 3.3, text: 'water ' }, { t: 3.5, end: 9.8, text: 'x4' },
    ] },
    { t: 10, text: 'Ref: paper boats', words: [{ t: 10, text: 'Ref: ' }, { t: 10.2, text: 'paper ' }, { t: 10.6, text: 'boats' }] },
  ];
  const out = dropMarks(lines);
  assert.deepEqual(out.map((l) => l.text), ['Lanterns over water', 'paper boats']);
  assert.deepEqual(out[0].words!.map((w) => w.text.trim()), ['Lanterns', 'over', 'water']);
  assert.equal(out[0].words![2].end, 9.8);
  assert.deepEqual(out[1].words!.map((w) => w.text.trim()), ['paper', 'boats']);
});

test('section headings are not sung, also pasted with their brackets doubled', () => {
  for (const h of ['[Chorus]', '[Intro: Some Singer]', '[Intro: Some Singer]]', '[[Verse 2]]', 'Refren x2']) assert.equal(HEADING.test(h), true, h);
  for (const l of ['Paper boats [on] the river', 'drift away]']) assert.equal(HEADING.test(l), false, l);
  // ...as a part named by a singer, its number written on: "[Strofa1:Some Singer]".
  for (const h of ['[Strofa1:Some Singer]', '[Verse2: Ana]', '[Intro:Some Singer]', '[Chorus]']) assert.equal(SECTION.test(h), true, h);
  for (const l of ['[Breakers: Ana]', 'Hooked on paper boats']) assert.equal(SECTION.test(l), false, l);
});

test('a line of only dots or music marks is a break, as an empty line is', () => {
  // (Ego: LRCLIB's own copy leaves "..." out; the AI's timing, made on the plain LRC, showed it.)
  const out = dropMarks([{ t: 1, text: '...' }, { t: 10, text: 'one two' }, { t: 16, text: '…' }, { t: 20, text: '♪ ♪' }, { t: 30, text: 'Wait...' }, { t: 33, text: '-' }]);
  assert.deepEqual(out.map((l) => [l.t, l.text]), [[1, ''], [10, 'one two'], [16, ''], [20, ''], [30, 'Wait...'], [33, '-']]);
});
