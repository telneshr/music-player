import test from 'node:test';
import assert from 'node:assert/strict';
import { hasOtherLetters, toLatin } from '../src/latin.ts';

test('Serbian letters, including the two-letter ones', () => {
  assert.equal(toLatin('љубав и њива'), 'ljubav i njiva');
  assert.equal(toLatin('Џем, ћуфте, ђак'), 'Džem, ćufte, đak');
});

test('a capital stays one capital in a word, and all capitals in a word in capitals', () => {
  assert.equal(toLatin('Љубав'), 'Ljubav');
  assert.equal(toLatin('ЉУБАВ'), 'LJUBAV');
});

test('Russian and Ukrainian letters', () => {
  assert.equal(toLatin('Привет, мир'), 'Privet, mir');
  assert.equal(toLatin('Щука и съезд'), 'Ščuka i sezd');
  assert.equal(toLatin('їжак'), 'jižak');
});

test('Greek: pairs of letters first, accents dropped', () => {
  assert.equal(toLatin('Αθήνα'), 'Athina');
  assert.equal(toLatin('Μουσική'), 'Mousiki');
  assert.equal(toLatin('μπάλα και αντί'), 'bala kai anti');
});

test('Latin text, numbers and other alphabets are left alone', () => {
  assert.equal(toLatin('Drive 2 (Live)'), 'Drive 2 (Live)');
  assert.equal(toLatin('こんにちは'), 'こんにちは');
  assert.equal(toLatin(''), '');
  assert.equal(toLatin(null), '');
});

test('text in another alphabet is noticed, so the button only shows when it would do something', () => {
  assert.equal(hasOtherLetters('Систем'), true);
  assert.equal(hasOtherLetters('Αθήνα'), true);
  assert.equal(hasOtherLetters('Život bez straha'), false);
  assert.equal(hasOtherLetters(undefined), false);
});

test('a line is plainly not English only by letters English lacks, and not by names', async () => {
  const { plainlyNotIn } = await import('../src/text.ts');
  assert.equal(plainlyNotIn('English', 'Tää on Mikko'), true);
  assert.equal(plainlyNotIn('English', 'a café for Zoë and Chloé'), false, 'é is borrowed; ë stays allowed too');
  assert.equal(plainlyNotIn('English', 'Pörrö is here', 'Made Up Pörrö'), false);
  assert.equal(plainlyNotIn('English', 'привет'), true);
  assert.equal(plainlyNotIn('Finnish', 'Tää on Mikko'), false, 'only known for English');
});
