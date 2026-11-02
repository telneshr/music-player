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
