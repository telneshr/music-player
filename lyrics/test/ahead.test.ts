/* The next song made ready ahead of time, translation staying on, and explanations. Demo songs only. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { LyricsEngine } from '../src/engine.ts';
import { MemoryStorage } from '../src/cache.ts';
import { fakeFetch, fakeResponse } from '../demo/fake-lrclib.ts';
import { DEMO_SONGS } from '../demo/songs.ts';
import type { FetchLike } from '../src/lrclib.ts';

const records = DEMO_SONGS.flatMap((s) => s.records);
const song = (id: string) => DEMO_SONGS.find((s) => s.id === id)!;
const track = (id: string) => { const s = song(id); return { title: s.title, artist: s.artist, album: s.album, duration: s.duration }; };

const isGemini = (url: string) => url.includes('generativelanguage');

// Counts the requests, and answers Gemini with a translation of every line it's asked about.
function setup(geminiReply?: (prompt: string) => unknown) {
  let lrclib = 0, gemini = 0;
  const inner = fakeFetch(records);
  const fetch: FetchLike = async (url, init) => {
    if (!isGemini(url)) { if (url.includes('lrclib.net')) lrclib++; return inner(url, init); }
    const prompt = JSON.parse((init as { body: string }).body).contents[0].parts[0].text as string;
    // Naming a song LRCLIB has no timing for is a separate question from translating it.
    const naming = prompt.startsWith('A desktop media player');
    if (!naming) gemini++;
    if (!geminiReply) return inner(url, init);
    const reply = naming ? [] : geminiReply(prompt);
    return fakeResponse({ status: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }] } });
  };
  const notices: string[] = [];
  const e = new LyricsEngine({ fetch, storage: new MemoryStorage(), debounceMs: 0, durationWaitMs: 0, onNotice: (m) => notices.push(m) });
  return { e, notices, counts: () => ({ lrclib, gemini }) };
}
async function until(cond: () => boolean, ms = 8000) {
  const t0 = Date.now();
  while (!cond()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 15)); }
}
const settle = () => new Promise((r) => setTimeout(r, 120));
const at = (e: LyricsEngine, position: number) => e.setPlayback({ position, playing: true, at: Date.now() });
// Numbered lines come last in the prompt: each gets a made-up translation.
const translated = (prompt: string) => {
  const list = JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1)) as { n: number; text: string }[];
  return { language: 'Other', lines: list.map((l) => ({ n: l.n, translation: 'in English: ' + l.text })) };
};

test('the next song is looked up once this one has played a while, and then starts with no waiting', async () => {
  const { e, counts } = setup();
  e.setTrack(track('lanterns'));
  await until(() => e.model.kind === 'synced');
  e.setUpcoming(track('northbound'));
  at(e, 5);
  await settle();
  const before = counts().lrclib;
  at(e, 20);
  await until(() => counts().lrclib > before);
  await until(() => !(e as unknown as { prep: unknown }).prep);
  const ready = counts().lrclib;
  e.setTrack(track('northbound'));
  await until(() => e.model.kind === 'synced');
  assert.equal(counts().lrclib, ready, 'nothing more was asked when the song started');
});

test('a quick skip looks nothing up ahead of time, and neither does a paused song', async () => {
  const { e, counts } = setup();
  e.setTrack(track('lanterns'));
  await until(() => e.model.kind === 'synced');
  const before = counts().lrclib;
  e.setUpcoming(track('northbound'));
  at(e, 10);
  await settle();
  e.setPlayback({ position: 60, playing: false, at: Date.now() });
  await settle();
  assert.equal(counts().lrclib, before);
});

test('a song that starts while it is being looked up ahead uses that answer', async () => {
  const { e, counts } = setup();
  e.setTrack(track('lanterns'));
  await until(() => e.model.kind === 'synced');
  e.setUpcoming(track('northbound'));
  at(e, 20);
  e.setTrack(track('northbound')); // straight away, with the lookup under way
  await until(() => e.model.kind === 'synced');
  const once = counts().lrclib;
  await settle();
  assert.equal(counts().lrclib, once);
  assert.equal(e.media.title, song('northbound').title);
});

test('another song starting cancels the lookup ahead of time', async () => {
  const { e } = setup();
  e.setTrack(track('lanterns'));
  await until(() => e.model.kind === 'synced');
  e.setUpcoming(track('northbound'));
  at(e, 20);
  e.setTrack(track('harbor'));
  await until(() => e.model.kind === 'synced');
  assert.equal(e.media.title, song('harbor').title);
});

test('nothing is translated ahead of time unless Translate is on', async () => {
  const { e, counts } = setup(translated);
  e.setGeminiKey('k');
  e.setTrack(track('lanterns'));
  await until(() => e.model.kind === 'synced');
  e.setUpcoming(track('northbound'));
  at(e, 20);
  await until(() => !(e as unknown as { prep: unknown }).prep);
  at(e, song('lanterns').duration - 5);
  await settle();
  assert.equal(counts().gemini, 0);
});

test('with Translate on, the next song is translated near the end of this one, once', async () => {
  const { e, counts } = setup(translated);
  e.setGeminiKey('k');
  e.setTrack(track('lanterns'));
  await until(() => e.model.kind === 'synced');
  await e.toggleTranslation();
  assert.equal(counts().gemini, 1);
  e.setUpcoming(track('northbound'));
  at(e, 20);
  await until(() => !(e as unknown as { prep: unknown }).prep);
  await settle();
  assert.equal(counts().gemini, 1, 'not yet: the song is not nearly over');
  at(e, song('lanterns').duration - 20);
  await until(() => counts().gemini === 2);
  await settle();
  e.setTrack(track('northbound'));
  await until(() => e.model.kind === 'synced' && e.hasAiTr());
  await settle();
  assert.equal(counts().gemini, 2, 'nothing more was asked when the song started');
  assert.ok(e.translationVisible());
});

test('Translate stays on for a song that was not ready, and Original turns it off', async () => {
  const { e, counts } = setup(translated);
  e.setGeminiKey('k');
  e.setTrack(track('lanterns'));
  await until(() => e.model.kind === 'synced');
  await e.toggleTranslation();
  e.setTrack(track('northbound'));
  await until(() => e.hasAiTr());
  assert.equal(counts().gemini, 2);
  await e.toggleTranslation(); // Original
  assert.ok(!e.translationVisible());
  e.setTrack(track('letters'));
  await until(() => e.model.kind === 'plain');
  await settle();
  assert.equal(counts().gemini, 2);
  assert.ok(!e.hasAiTr());
});

test('a song Gemini says needs no translation is not asked about again', async () => {
  const { e, counts, notices } = setup(() => ({ language: 'English', lines: [] }));
  e.setGeminiKey('k');
  e.setTrack(track('lanterns'));
  await until(() => e.model.kind === 'synced');
  await e.toggleTranslation();
  assert.equal(counts().gemini, 1);
  assert.deepEqual(notices, ['Already in English']);
  await e.toggleTranslation();
  assert.equal(counts().gemini, 1);
  assert.equal(notices.length, 2);
});

test('an explanation is saved, so asking again costs nothing', async () => {
  const { e, counts } = setup(() => ({ explanation: 'It means something.' }));
  e.setGeminiKey('k');
  e.setTrack(track('lanterns'));
  await until(() => e.model.kind === 'synced');
  const line = e.model.items.find((it) => !it.gap)!.text as string;
  assert.deepEqual(await e.explain([line]), { text: 'It means something.' });
  assert.deepEqual(await e.explain([line]), { text: 'It means something.' });
  assert.equal(counts().gemini, 1);
});
