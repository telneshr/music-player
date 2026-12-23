/* DeepSeek as a key: what it's sent, and who answers when it can't. Everything is made up; no key is real. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Gemini } from '../src/gemini.ts';
import { MemoryStorage, Store } from '../src/cache.ts';
import type { FetchLike } from '../src/lrclib.ts';

const SONG = { title: 'Made Up', artist: 'Nobody' };
const says = (content: string) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }), text: async () => '' });
const refused = (status: number) => ({ ok: false, status, json: async () => ({}), text: async () => '' });

function deep(reply: (to: string, body: any) => unknown, others = false) {
  const calls: { to: string; body: any; auth: string }[] = [];
  const fetch = (async (url: string, init?: { body?: string; headers?: Record<string, string> }) => {
    const to = url.includes('deepseek.com') ? 'deepseek' : url.includes('mistral.ai') ? 'mistral' : 'gemini', body = JSON.parse(init?.body || '{}');
    calls.push({ to, body, auth: (init?.headers || {}).Authorization || '' });
    return reply(to, body);
  }) as unknown as FetchLike;
  const g = new Gemini(new Store(new MemoryStorage()), { fetch });
  g.setChatKey('deepseek', 'test-deepseek');
  if (others) { g.setKey('test-gemini'); g.setChatKey('mistral', 'test-mistral'); }
  return { g, calls };
}

test('a quick question: Flash, not thinking, told the shape in words', async () => {
  const { g, calls } = deep(() => says('{"items":[{"title":"Made Up","artist":"Nobody"}]}'));
  assert.equal(g.enabled, true);
  const list = await g.identify({ title: 'Nobody - Made Up (Official Video)', artist: 'Nobody VEVO', album: '' });
  assert.deepEqual(list.map((x) => x.t), ['Made Up']);
  const { body, auth } = calls[0];
  assert.equal(auth, 'Bearer test-deepseek');
  assert.equal(body.model, 'deepseek-flash');
  assert.deepEqual(body.thinking, { type: 'disabled' });
  assert.deepEqual(body.response_format, { type: 'json_object' });
  assert.match(body.messages[0].content, /JSON object only[\s\S]*"items"/);
});

test('Pro answers when Flash is overloaded, and neither thinks first (that takes a minute)', async () => {
  const { g, calls } = deep((_to, body) => (body.model === 'deepseek-flash' ? refused(503) : says('\n\n{"explanation":"Plain."}')));
  assert.deepEqual(await g.explain(['x y'], ['x y'], 'English', SONG), { text: 'Plain.' });
  assert.deepEqual(calls.map((c) => c.body.model), ['deepseek-flash', 'deepseek-v4-pro']);
  assert.ok(calls.every((c) => c.body.thinking.type === 'disabled'));
});

test('first when chosen; with no credit or a blank answer the others are asked', async () => {
  for (const bad of [refused(402), says('   ')]) {
    const { g, calls } = deep((to) => (to === 'mistral' ? says('{"explanation":"From Mistral."}') : to === 'gemini' ? refused(429) : bad), true);
    g.first = 'deepseek';
    assert.deepEqual(await g.explain(['x'], ['x'], 'English', SONG), { text: 'From Mistral.' });
    assert.equal(calls[0].to, 'deepseek');
    assert.ok(calls.some((c) => c.to === 'gemini'));
  }
});

test('first but with no key saved: skipped', async () => {
  const { g, calls } = deep(() => says('{"explanation":"Plain."}'));
  g.first = 'mistral';
  await g.explain(['x'], ['x'], 'English', SONG);
  assert.deepEqual(calls.map((c) => c.to), ['deepseek']);
});

test('no credit is the problem said when nobody else can answer', async () => {
  const { g } = deep(() => refused(402));
  assert.deepEqual(await g.explain(['x'], ['x'], 'English', SONG), { problem: 'DeepSeek needs credit' });
});

test('with every key, DeepSeek is asked after Gemini and before Mistral', async () => {
  const { g, calls } = deep((to) => (to === 'mistral' ? says('{"explanation":"From Mistral."}') : refused(429)), true);
  assert.deepEqual(await g.explain(['x'], ['x'], 'English', SONG), { text: 'From Mistral.' });
  assert.deepEqual([...new Set(calls.map((c) => c.to))], ['gemini', 'deepseek', 'mistral']);
});
