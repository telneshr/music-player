/* Mistral and DeepSeek as further keys: what they're sent, how their answers are read, and who answers instead.
   All songs and lines are made up; no key is real. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Gemini, toJsonSchema } from '../src/gemini.ts';
import { MemoryStorage, Store } from '../src/cache.ts';
import type { FetchLike } from '../src/lrclib.ts';

const SONG = { title: 'Made Up', artist: 'Nobody' };
const mistralSays = (body: unknown) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(body) } }] }), text: async () => '' });
const geminiSays = (body: unknown) => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(body) }] } }] }), text: async () => '' });
const refused = (status: number) => ({ ok: false, status, json: async () => ({}), text: async () => '' });

function both(reply: (to: 'mistral' | 'gemini', body: any) => unknown, keys: { gemini?: boolean; first?: boolean } = {}) {
  const calls: { to: string; body: any; auth: string }[] = [];
  const fetch = (async (url: string, init?: { body?: string; headers?: Record<string, string> }) => {
    const to = url.includes('mistral.ai') ? 'mistral' : 'gemini', body = JSON.parse(init?.body || '{}');
    calls.push({ to, body, auth: (init?.headers || {}).Authorization || '' });
    return reply(to, body);
  }) as unknown as FetchLike;
  const g = new Gemini(new Store(new MemoryStorage()), { fetch });
  if (keys.gemini) g.setKey('test-gemini');
  g.setChatKey('mistral', 'test-mistral');
  if (keys.first) g.first = 'mistral';
  return { g, calls };
}

test("Gemini's schema becomes JSON Schema: lower-case types, no property order", () => {
  assert.deepEqual(
    toJsonSchema({ type: 'OBJECT', properties: { n: { type: 'INTEGER' }, fix: { type: 'ARRAY', items: { type: 'STRING', enum: ['early', 'late'] } } }, required: ['n'], propertyOrdering: ['n', 'fix'] }),
    { type: 'object', properties: { n: { type: 'integer' }, fix: { type: 'array', items: { type: 'string', enum: ['early', 'late'] } } }, required: ['n'] });
});

test('with only a Mistral key, Mistral is asked, with the prompt and a JSON schema', async () => {
  const { g, calls } = both(() => mistralSays({ explanation: 'It is about nothing.' }));
  assert.equal(g.enabled, true);
  const out = await g.explain(['a made-up line'], ['a made-up line'], 'English', SONG);
  assert.deepEqual(out, { text: 'It is about nothing.' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].to, 'mistral');
  assert.equal(calls[0].auth, 'Bearer test-mistral');
  assert.equal(calls[0].body.model, 'mistral-medium-latest');
  assert.match(calls[0].body.messages[0].content, /a made-up line/);
  assert.equal(calls[0].body.response_format.type, 'json_schema');
  assert.equal(calls[0].body.response_format.json_schema.schema.properties.explanation.type, 'string');
});

test('an answer that is a list goes in an object and comes back out of it', async () => {
  const { g, calls } = both(() => mistralSays({ items: [{ title: 'Made Up', artist: 'Nobody' }] }));
  const list = await g.identify({ title: 'Nobody - Made Up (Official Video)', artist: 'Nobody VEVO', album: '' });
  assert.deepEqual(list.map((x) => x.t), ['Made Up']);
  const schema = calls[0].body.response_format.json_schema.schema;
  assert.equal(schema.type, 'object');
  assert.equal(schema.properties.items.type, 'array');
  assert.equal(calls[0].body.model, 'mistral-small-latest');
});

test('a model that thinks first: only the text pieces are read', async () => {
  const { g } = both(() => ({ ok: true, status: 200, text: async () => '', json: async () => ({ choices: [{ message: { content: [{ type: 'thinking', thinking: [{ type: 'text', text: '{not json' }] }, { type: 'text', text: '{"explanation":"Plain."}' }] } }] }) }));
  assert.deepEqual(await g.explain(['x y'], ['x y'], 'English', SONG), { text: 'Plain.' });
});

test('Gemini first by default; Mistral answers when Gemini is out of allowance', async () => {
  const { g, calls } = both((to) => (to === 'gemini' ? refused(429) : mistralSays({ explanation: 'From Mistral.' })), { gemini: true });
  assert.deepEqual(await g.explain(['x'], ['x'], 'English', SONG), { text: 'From Mistral.' });
  assert.ok(calls.some((c) => c.to === 'gemini'));
  assert.equal(calls[calls.length - 1].to, 'mistral');
});

test('Mistral first when chosen; out of credit (402), Gemini answers, and Mistral rests', async () => {
  const { g, calls } = both((to) => (to === 'mistral' ? refused(402) : geminiSays({ explanation: 'From Gemini.' })), { gemini: true, first: true });
  assert.deepEqual(await g.explain(['x'], ['x'], 'English', SONG), { text: 'From Gemini.' });
  assert.equal(calls[0].to, 'mistral');
  const before = calls.length;
  await g.explain(['y'], ['y'], 'English', SONG);
  assert.equal(calls.slice(before).filter((c) => c.to === 'mistral').length, 0);
});

test('only Mistral, and it refuses the key: that is the problem said', async () => {
  const { g } = both(() => refused(401));
  const out = await g.explain(['x'], ['x'], 'English', SONG);
  assert.deepEqual(out, { problem: 'Mistral key rejected' });
});

test('a translation asks Medium, which did better at it than Small', async () => {
  const { g, calls } = both(() => mistralSays({ language: 'French', lines: [{ n: 1, translation: 'first' }] }));
  const out = await g.translate(['un'], 'English', SONG);
  assert.ok('t' in out && out.t.un === 'first');
  assert.equal(calls[0].body.model, 'mistral-medium-latest');
});
