import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heldWords } from '../src/held.ts';
import type { Word } from '../src/types.ts';

// Pieces as [text, start, end]; which pieces come out as part of a held word.
const held = (...ps: [string, number, number][]) => heldWords(ps.map(([text, t, end]): Word => ({ text, t, end }))).map((h) => !!h);

test('a word held for a second is held, a quick one is not', () => {
  assert.deepEqual(held(['so ', 0, 0.3], ['long ', 0.3, 1.4], ['now', 1.4, 1.7]), [false, true, false]);
});

test('syllables of one word are judged together, and held together', () => {
  // No syllable lasts a second, the word does.
  assert.deepEqual(held(['a ', 0, 0.2], ['for', 0.2, 0.6], ['e', 0.6, 1.0], ['ver ', 1.0, 1.5], ['now', 1.5, 1.8]), [false, true, true, true, false]);
  // One long syllable takes the short one before it along.
  const out = heldWords([{ text: 'to', t: 0, end: 0.15 }, { text: 'night', t: 0.15, end: 1.4 }]);
  assert.deepEqual(out.map((h) => h && [h.t, h.end, h.from, h.to]), [[0, 1.4, 0, 1], [0, 1.4, 0, 1]]);
});

test('a short word drawn out counts, a long word sung in the same time does not', () => {
  assert.deepEqual(held(['me ', 0, 0.8], ['beautiful', 0.8, 1.6]), [true, false]);
  assert.deepEqual(held(['beau', 0, 0.3], ['ti', 0.3, 0.55], ['ful', 0.55, 0.9]), [false, false, false]);
});

test('syllables with a real pause between them are not one held word', () => {
  assert.deepEqual(held(['oh-', 0, 0.3], ['oh', 1.2, 1.5]), [false, false]);
  // ...but one of them held on its own still is.
  assert.deepEqual(held(['oh-', 0, 0.3], ['oh', 1.2, 2.4]), [false, true]);
});

test('background vocals are never held words', () => {
  const out = heldWords([{ text: 'stay ', t: 0, end: 1.2 }, { text: '(stay)', t: 1.2, end: 2.6, bgTimed: true }]);
  assert.deepEqual(out.map((h) => !!h), [true, false]);
});

test('a one-syllable word held over half a second counts', () => {
  assert.deepEqual(held(['stay ', 0, 0.6], ['here', 0.6, 0.9]), [true, false]);
  assert.deepEqual(held(['stay ', 0, 0.45]), [false]);
});
