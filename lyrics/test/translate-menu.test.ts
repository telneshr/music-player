/* The Translate button's menu, and "Translate again". Demo songs only. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { LyricsEngine, lengthText } from '../src/engine.ts';
import { MemoryStorage } from '../src/cache.ts';
import { fakeFetch, fakeResponse } from '../demo/fake-lrclib.ts';
import { DEMO_SONGS } from '../demo/songs.ts';
import type { FetchLike } from '../src/lrclib.ts';

const records = DEMO_SONGS.flatMap((s) => s.records);
const track = (id: string) => { const s = DEMO_SONGS.find((x) => x.id === id)!; return { title: s.title, artist: s.artist, album: s.album, duration: s.duration }; };

// A stand-in for the AI: every answer is marked with `ai.round`, `ai.only` keeps just that many lines,
// `ai.fail` answers with an error, and `ai.wait` holds the answer back until it settles.
function setup(key = 'test-key-for-this-test-only') {
  const ai = { round: 'one', only: Infinity, fail: false, wait: null as Promise<void> | null, asked: 0 };
  const inner = fakeFetch(records);
  const fetch: FetchLike = async (url, init) => {
    if (!url.includes('generativelanguage')) return inner(url, init);
    const prompt = JSON.parse((init as { body: string }).body).contents[0].parts[0].text as string;
    const answer = (data: unknown) => fakeResponse({ status: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify(data) }] } }] } });
    if (prompt.startsWith('A desktop media player')) return answer([]); // (naming a song, not translating it)
    ai.asked++;
    if (ai.wait) await ai.wait;
    if (ai.fail) return fakeResponse({ status: 500, body: {} });
    const list = JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1)) as { n: number; text: string }[];
    return answer({ language: 'Other', lines: list.slice(0, ai.only).map((l) => ({ n: l.n, translation: `${ai.round}: ${l.text}` })) });
  };
  const notices: string[] = [], storage = new MemoryStorage();
  const e = new LyricsEngine({ fetch, storage, debounceMs: 0, durationWaitMs: 0, onNotice: (m) => notices.push(m) });
  if (key) e.setGeminiKey(key);
  return { e, ai, notices, storage };
}
async function until(cond: () => boolean, ms = 8000) {
  const t0 = Date.now();
  while (!cond()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 15)); }
}
async function playing(e: LyricsEngine, id: string) {
  e.setTrack(track(id));
  await until(() => e.model.kind === 'synced');
}
const ids = (e: LyricsEngine) => e.trChoices().map((c) => c.id);
const shown = (e: LyricsEngine) => (e.translationVisible() ? e.model.items.filter((it) => !it.gap).map((it) => e.trOf(it)).filter(Boolean) : []);
const saved = (storage: MemoryStorage) => {
  for (let i = 0; i < storage.length; i++) if (storage.key(i)!.includes(':tr:')) return JSON.parse(storage.getItem(storage.key(i)!)!);
  return null;
};

test('menu: nothing to translate with, then one entry, then show or hide and translate again', async () => {
  const { e } = setup('');
  await playing(e, 'northbound');
  assert.deepEqual(ids(e), [], 'no key and no translation: no button, no menu');
  e.setGeminiKey('test-key-for-this-test-only');
  assert.deepEqual(e.trChoices(), [{ id: 'show', label: 'Show translation' }]);
  e.chooseTr('show');
  assert.equal(e.translating, true);
  assert.deepEqual(ids(e), [], 'no second request while one is on its way');
  await until(() => !e.translating);
  assert.deepEqual(e.trChoices(), [{ id: 'hide', label: 'Show the original' }, { id: 'again', label: 'Translate again' }]);
  e.chooseTr('hide');
  assert.deepEqual(ids(e), ['show', 'again']);
});

test('a song length is rounded before it is written: never 2:60', () => {
  assert.deepEqual([179.6, 180, 59.7, 61.2, 0, undefined].map(lengthText), ['3:00', '3:00', '1:00', '1:01', '', '']);
});

test('a saved translation shows again without asking, even with no key', async () => {
  const { e, ai } = setup();
  e.setOptions({ showTranslations: false });
  await playing(e, 'northbound');
  await e.toggleTranslation();
  await e.toggleTranslation(); // the original
  await playing(e, 'lanterns');
  await playing(e, 'northbound'); // loaded with translations off, so nothing is on the lines yet
  e.setGeminiKey(null);
  assert.equal(e.hasAiTr(), false);
  assert.deepEqual(ids(e), ['show', 'again']);
  const asked = ai.asked;
  await e.toggleTranslation();
  assert.ok(shown(e).length > 0 && shown(e).every((t) => t.startsWith('one: ')));
  assert.equal(ai.asked, asked);
});

test('translate again asks the AI anew and replaces the saved translation', async () => {
  const { e, ai, storage, notices } = setup();
  await playing(e, 'northbound');
  await e.toggleTranslation();
  const asked = ai.asked, lines = shown(e).length;
  ai.round = 'two';
  await e.retranslate();
  assert.ok(ai.asked > asked, 'the saved one was not used instead of the AI');
  assert.equal(shown(e).length, lines);
  assert.ok(shown(e).every((t) => t.startsWith('two: ')));
  assert.ok(Object.values(saved(storage).t as Record<string, string>).every((t) => t.startsWith('two: ')));
  assert.equal(notices.at(-1), 'Translated again');
});

test('translate again that gets fewer lines leaves none of the old ones', async () => {
  const { e, ai, storage } = setup();
  await playing(e, 'northbound');
  await e.toggleTranslation();
  ai.round = 'two';
  ai.only = 2;
  await e.retranslate();
  assert.ok(shown(e).length > 0 && shown(e).every((t) => t.startsWith('two: ')));
  assert.ok(Object.values(saved(storage).t as Record<string, string>).every((t) => t.startsWith('two: ')));
});

test('a failed translate again keeps the old one, on screen and saved, with a message', async () => {
  const { e, ai, storage, notices } = setup();
  await playing(e, 'northbound');
  await e.toggleTranslation();
  const before = shown(e), record = JSON.stringify(saved(storage)), said = notices.length;
  ai.fail = true;
  await e.retranslate();
  assert.deepEqual(shown(e), before);
  assert.equal(JSON.stringify(saved(storage)), record);
  assert.equal(e.translating, false);
  assert.ok(notices.length > said && notices.at(-1) !== 'Translated again');
});

test('lyrics with their own translation: asking again goes before it, stays, and can be switched back', async () => {
  const { e, ai } = setup();
  await playing(e, 'papersun');
  const own = shown(e);
  assert.ok(own.length > 0);
  assert.deepEqual(ids(e), ['hide', 'again']);
  ai.round = 'two';
  await e.retranslate();
  assert.ok(shown(e).every((t) => t.startsWith('two: ')));
  assert.deepEqual(ids(e), ['hide', 'again', 'own']);
  await playing(e, 'lanterns');
  await playing(e, 'papersun');
  assert.ok(shown(e).length > 0 && shown(e).every((t) => t.startsWith('two: ')), 'the next play shows the new one');
  e.chooseTr('own');
  assert.deepEqual(shown(e), own);
  assert.deepEqual(ids(e), ['hide', 'again']);
  await playing(e, 'lanterns');
  await playing(e, 'papersun');
  assert.deepEqual(shown(e), own);
});

test('translate again with no key says where to add one, and changes nothing', async () => {
  const { e, ai, notices } = setup('');
  await playing(e, 'papersun');
  const own = shown(e);
  await e.retranslate();
  assert.equal(notices.at(-1), 'Add an AI key in Settings to translate lyrics.');
  assert.equal(ai.asked, 0);
  assert.deepEqual(shown(e), own);
});

test('a song changed mid-way is not busy, and the old song is not asked twice', async () => {
  const { e, ai } = setup();
  await playing(e, 'northbound');
  await e.toggleTranslation();
  await e.toggleTranslation(); // the original, so the next song is left alone
  let release!: () => void;
  ai.wait = new Promise<void>((r) => (release = r));
  const again = e.retranslate();
  await playing(e, 'papersun');
  assert.equal(e.translating, false);
  await playing(e, 'northbound');
  assert.equal(e.translating, true);
  const asked = ai.asked;
  await e.retranslate();
  assert.equal(ai.asked, asked);
  ai.wait = null;
  release();
  await again;
  assert.equal(e.translating, false);
});

test('the lyrics’ own translation comes back after the language was changed, too', async () => {
  const { e } = setup();
  await playing(e, 'papersun');
  const own = shown(e);
  await e.retranslate();
  assert.deepEqual(ids(e), ['hide', 'again', 'own']);
  e.setOptions({ translateTo: 'German' }); // (the AI's was in the language before, so it goes)
  assert.deepEqual(ids(e), ['hide', 'again']);
  assert.deepEqual(shown(e), own);
});
