/* The version picker: compares timings with made-up loudness readings. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VersionPicker } from '../src/picker.ts';
import { MemoryStorage, Store } from '../src/cache.ts';
import type { LrcRecord, Media } from '../src/types.ts';
import { placeholderLines, synced, times } from './helpers.ts';

function setup(duration: number) {
  let clock = 1000;
  const applied: LrcRecord[] = [];
  const store = new Store(new MemoryStorage());
  const media: Media = { title: 'Placeholder', artist: 'Demo Band', album: '', duration };
  const picker = new VersionPicker({ store, media, perfNow: () => clock, now: () => clock, apply: (r) => applied.push(r) });
  // Plays from 0 with a short loud burst where each of `singing` starts, 30 readings a second.
  const play = (singing: number[], seconds: number) => {
    for (let s = 0; s < seconds; s++) {
      const ts: number[] = [], es: number[] = [];
      for (let k = 0; k < 30; k++) {
        const t = s + k / 30;
        ts.push(t);
        es.push(singing.some((x) => t >= x && t < x + 0.1) ? 1 : 0.05);
      }
      clock += 1000;
      picker.push(ts, es);
    }
  };
  return { picker, applied, store, play };
}

const lines = placeholderLines(14);

test('switches to the timing that matches the singing, and remembers it', () => {
  const { picker, applied, store, play } = setup(100);
  const late = times(14, 13.6, 4);
  const first = synced('Placeholder', 'Demo Band', 100, lines, times(14, 10, 4), { alts: [synced('Placeholder', 'Demo Band', 100, lines, late)] });
  picker.start(first, 'k');
  assert.equal(picker.wanted, true);
  play(late, 60);
  assert.equal(applied.length, 1);
  assert.equal(picker.wanted, false);
  const saved = store.get<{ r: LrcRecord }>('k');
  assert.equal(saved!.r.picked, true);
});

test('keeps the first timing when it is the one that fits', () => {
  const { picker, applied, store, play } = setup(100);
  const right = times(14, 10, 4);
  const first = synced('Placeholder', 'Demo Band', 100, lines, right, { alts: [synced('Placeholder', 'Demo Band', 100, lines, times(14, 13.6, 4))] });
  picker.start(first, 'k');
  play(right, 60);
  assert.equal(applied.length, 0);
  assert.equal(store.get<{ r: LrcRecord }>('k')!.r.picked, true);
});

test('an upload of another length is also tried moved by the difference', () => {
  const { picker, applied, play } = setup(112);
  const first = synced('Placeholder', 'Demo Band', 100, lines, times(14, 10, 4));
  picker.start(first, 'k');
  assert.equal(picker.wanted, true);
  play(times(14, 22, 4), 70);
  assert.equal(applied.length, 1);
  assert.equal(applied[0].shift, 12);
});

test('a timing already chosen is not compared again, and one timing has nothing to compare', () => {
  const { picker } = setup(100);
  picker.start(synced('Placeholder', 'Demo Band', 100, lines, times(14, 10, 4), { picked: true, alts: [synced('Placeholder', 'Demo Band', 100, lines, times(14, 13, 4))] }), 'k');
  assert.equal(picker.wanted, false);
  picker.start(synced('Placeholder', 'Demo Band', 100, lines, times(14, 10, 4)), 'k');
  assert.equal(picker.wanted, false);
});
