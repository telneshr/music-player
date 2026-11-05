/* Timing helpers. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isWordSplit } from '../src/timing.ts';
import { placeholderLines, synced, times } from './helpers.ts';

test('a song with many one-word lines is not taken for a word-by-word upload', () => {
  // Every other line a single shouted word, sung at a normal pace (a line every 2.5 s).
  const texts = placeholderLines(20).flatMap((l) => [l.split(' ')[0], l]);
  const song = synced('Placeholder', 'Demo Band', 120, texts, times(texts.length, 1, 2.5));
  assert.equal(isWordSplit(song), false);
});

test('an upload saved one word per line, a word every half second, is word-by-word', () => {
  const words = placeholderLines(10).flatMap((l) => l.split(' '));
  const split = synced('Placeholder', 'Demo Band', 120, words, times(words.length, 5, 0.45));
  assert.equal(isWordSplit(split), true);
});
