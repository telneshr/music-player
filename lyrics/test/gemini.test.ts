/* Gemini's translations: what it's asked, and how its answers land on the lines. All lines are made up. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Gemini, trFor } from '../src/gemini.ts';
import { MemoryStorage, Store } from '../src/cache.ts';
import { lineLike } from '../src/text.ts';
import type { FetchLike } from '../src/lrclib.ts';

const SONG = { title: 'Made Up', artist: 'Nobody' };
const answer = (body: unknown) => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(body) }] } }] }), text: async () => '' });
const refused = (status: number) => ({ ok: false, status, json: async () => ({}), text: async () => '' });

function gemini(reply: (prompt: string, model: string, call: number) => unknown) {
  const prompts: string[] = [], models: string[] = [];
  const fetch = (async (url: string, init?: { body?: string }) => {
    const prompt = JSON.parse(init?.body || '{}').contents[0].parts[0].text as string;
    const model = decodeURIComponent(url.split('/models/')[1].split(':')[0]);
    prompts.push(prompt); models.push(model);
    return reply(prompt, model, prompts.length);
  }) as unknown as FetchLike;
  const g = new Gemini(new Store(new MemoryStorage()), { fetch });
  g.setKey('test-key');
  return { g, prompts, models };
}

test('a skipped line does not shift the others onto the wrong lines', async () => {
  const { g } = gemini((_p, _m, call) => answer(call === 1
    ? { language: 'French', lines: [{ n: 1, translation: 'first' }, { n: 3, translation: 'third' }] }
    : { language: 'French', lines: [{ n: 1, translation: 'second' }] }));
  const out = await g.translate(['un', 'deux', 'trois'], 'English', SONG);
  assert.ok('t' in out);
  assert.deepEqual(out.t, { un: 'first', trois: 'third', deux: 'second' });
});

test('a line left out is asked for again once, with the whole song for context', async () => {
  const { g, prompts } = gemini((_p, _m, call) => answer(call === 1
    ? { language: 'French', lines: [{ n: 1, translation: 'first' }, { n: 2, translation: '' }] }
    : { language: 'French', lines: [{ n: 1, translation: '' }] }));
  const out = await g.translate(['un', 'deux'], 'English', SONG);
  assert.ok('t' in out);
  assert.deepEqual(out.t, { un: 'first' }, 'still nothing the second time: it stays untranslated');
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /whole song, for context:\n\["un","deux"\]/);
  assert.match(prompts[1], /\[\{"n":1,"text":"deux"\}\]$/);
});

test('numbers outside the list and answers equal to the line are ignored', async () => {
  const { g } = gemini((_p, _m, call) => answer(call === 1
    ? { language: 'French', lines: [{ n: 9, translation: 'nowhere' }, { n: 1, translation: 'first' }, { n: 2, translation: 'Deux' }] }
    : { language: 'French', lines: [] }));
  const out = await g.translate(['un', 'deux'], 'English', SONG);
  assert.ok('t' in out);
  assert.deepEqual(out.t, { un: 'first' });
});

test('a song already in the language asks once and translates nothing', async () => {
  const { g, prompts } = gemini(() => answer({ language: 'English', lines: [{ n: 1, translation: '' }] }));
  const out = await g.translate(['hello there'], 'English', SONG);
  assert.ok('t' in out);
  assert.deepEqual(out.t, {});
  assert.equal(prompts.length, 1);
});

test('a model at its limit hands over to the next, and only all of them at their limit is a problem', async () => {
  const one = gemini((_p, model) => (model === 'gemini-flash-latest' ? refused(429) : answer({ language: 'French', lines: [{ n: 1, translation: 'first' }] })));
  const out = await one.g.translate(['un'], 'English', SONG);
  assert.ok('t' in out);
  assert.deepEqual(out.t, { un: 'first' });
  assert.deepEqual(one.models, ['gemini-flash-latest', 'gemini-3.5-flash']);

  const all = gemini(() => refused(429));
  const none = await all.g.translate(['un'], 'English', SONG);
  assert.ok('problem' in none);
  assert.match(none.problem, /rate limit/);
});

test('a line only borrows the translation of one spelt almost the same', () => {
  const map = { t: { 'je reviens demain matin': 'I come back tomorrow morning' } };
  assert.equal(trFor('Je reviens, demain matin!', map, lineLike), 'I come back tomorrow morning');
  assert.equal(trFor('je reviens demain soir', map, lineLike), '');
});
