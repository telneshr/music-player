/* LRCLIB's own translation under another source's lyrics. All lines are made up. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { LyricsEngine } from '../src/engine.ts';
import { MemoryStorage } from '../src/cache.ts';
import { fakeResponse } from '../demo/fake-lrclib.ts';
import { otherPlaceholderLines, synced, times } from './helpers.ts';
import type { FetchLike } from '../src/lrclib.ts';
import type { LrcRecord } from '../src/types.ts';

const N = 12, T = times(N, 10, 4), LINES = otherPlaceholderLines(N);
const ENGLISH = LINES.map((_, i) => `and the boat number ${i} waits for you`);
const SPANISH = LINES.map((_, i) => `el barco numero ${i} espera junto al puerto`);
const both = (a: string[], b: string[]) => a.map((x, i) => `${x} / ${b[i]}`);
const ttmlOf = (lines: string[]) => '<tt><body><div>' + lines.map((l, i) => {
  const ws = l.split(' '), d = 3 / ws.length;
  return `<p begin="${T[i]}s" end="${T[i] + 3}s">` + ws.map((w, k) => `<span begin="${(T[i] + k * d).toFixed(3)}s" end="${(T[i] + (k + 1) * d).toFixed(3)}s">${w}</span>`).join(' ') + '</p>';
}).join('') + '</div></body></tt>';

function setup(records: LrcRecord[], o: { sung?: string[]; lrclib?: Promise<void> } = {}) {
  const asked = { ai: 0 };
  const fetch = (async (url: string, init?: { body?: string }) => {
    if (url.includes('generativelanguage')) {
      const prompt = JSON.parse(init!.body!).contents[0].parts[0].text as string;
      const answer = (data: unknown) => fakeResponse({ status: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify(data) }] } }] } });
      if (prompt.startsWith('A desktop media player')) return answer([]);
      asked.ai++;
      const list = JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1)) as { n: number; text: string }[];
      return answer({ language: 'Other', lines: list.map((l) => ({ n: l.n, translation: `ai: ${l.n}` })) });
    }
    if (url.includes('api.betterlyrics.org')) return fakeResponse({ status: 200, body: { ttml: ttmlOf(o.sung || LINES) } });
    if (!url.includes('lrclib')) return fakeResponse({ status: 404, body: {} });
    if (o.lrclib) await o.lrclib;
    return fakeResponse({ status: 200, body: url.includes('/search') ? records : records[0] });
  }) as unknown as FetchLike;
  const storage = new MemoryStorage();
  const start = () => {
    const e = new LyricsEngine({ fetch, storage, debounceMs: 0, durationWaitMs: 0 });
    e.setGeminiKey('test-key-for-this-test-only');
    e.setTrack({ title: 'Paper Boats', artist: 'Demo Band', album: '', duration: 100, videoId: 'abcdefghijk' });
    return e;
  };
  return { e: start(), asked, start };
}
async function until(cond: () => boolean, ms = 8000) {
  const t0 = Date.now();
  while (!cond()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); }
}
const ready = (e: LyricsEngine) => until(() => e.model.kind === 'synced' && !e.gathering);
const shown = (e: LyricsEngine) => e.model.items.filter((it) => !it.gap).map((it) => e.trOf(it));
const record = (lines: string[], extra: Partial<LrcRecord> = {}) => synced('Paper Boats', 'Demo Band', 100, lines, T, extra);

test('LRCLIB\'s translation shows under word-synced lyrics from Better Lyrics, and no AI is asked', async () => {
  const { e, asked } = setup([record(both(LINES, ENGLISH))]);
  await ready(e);
  assert.equal(e.model.credit!.api, true);
  assert.equal(e.model.hasWords, true);
  assert.deepEqual(shown(e), ENGLISH);
  assert.equal(asked.ai, 0);
});

test('a line written a little differently still gets its own', async () => {
  const other = LINES.map((l, i) => (i === 5 ? l.split(' ').slice(0, 3).join(' ') + ' oh' : l));
  const { e } = setup([record(both(other, ENGLISH))]);
  await ready(e);
  assert.deepEqual(shown(e), ENGLISH);
});

test('it comes in when LRCLIB answers after the lyrics are shown, and an AI waits for it', async () => {
  let answer = () => {};
  const { e, asked } = setup([record(both(LINES, ENGLISH))], { lrclib: new Promise<void>((r) => { answer = r; }) });
  await until(() => e.model.kind === 'synced');
  assert.equal(e.hasBuiltinTr(), false);
  const done = e.toggleTranslation();
  assert.equal(e.translating, true);
  answer();
  await done;
  assert.deepEqual(shown(e), ENGLISH);
  assert.equal(e.translationVisible(), true);
  assert.equal(e.translating, false);
  assert.equal(asked.ai, 0);
});

test('LRCLIB not answering: the AI is asked after a moment', async () => {
  const { e, asked } = setup([], { lrclib: new Promise<void>(() => {}) });
  await until(() => e.model.kind === 'synced');
  await e.toggleTranslation();
  assert.equal(asked.ai, 1);
  assert.match(shown(e)[0], /^ai:/);
});

test('a saved AI translation gives way to it, unless it was asked for again', async () => {
  const records: LrcRecord[] = [record(LINES)];
  const { e, start } = setup(records);
  await ready(e);
  await e.toggleTranslation();
  assert.match(shown(e)[0], /^ai:/);
  records[0] = record(both(LINES, ENGLISH));
  const e2 = start();
  await ready(e2);
  assert.match(shown(e2)[0], /^ai:/);
  e2.searchAgain();
  await until(() => e2.hasBuiltinTr());
  assert.deepEqual(shown(e2), ENGLISH);
  await e2.retranslate();
  assert.match(shown(e2)[0], /^ai:/);
  assert.ok(e2.trChoices().some((c) => c.id === 'own'));
  e2.chooseTr('own');
  assert.deepEqual(shown(e2), ENGLISH);
});

test('only a translation into English is taken: not Spanish beside an English song, nor the same words in other letters', async () => {
  const spanish = setup([record(both(ENGLISH, SPANISH))], { sung: ENGLISH });
  await ready(spanish.e);
  assert.equal(spanish.e.hasBuiltinTr(), false);
  const spelled = LINES.map((l) => l.replace(/[aeiou]/g, (v) => v + v));
  const letters = setup([record(both(LINES, spelled))]);
  await ready(letters.e);
  assert.equal(letters.e.hasBuiltinTr(), false);
  const other = setup([record(both(LINES, ENGLISH))]);
  other.e.setOptions({ translateTo: 'Croatian' });
  await ready(other.e);
  assert.equal(other.e.hasBuiltinTr(), false);
});
