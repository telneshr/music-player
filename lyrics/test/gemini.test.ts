/* Gemini's translations: what it's asked, and how its answers land on the lines. All lines are made up. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Gemini, trFor } from '../src/gemini.ts';
import { MemoryStorage, Store } from '../src/cache.ts';
import { lineLike, sameLine } from '../src/text.ts';
import type { FetchLike } from '../src/lrclib.ts';

const SONG = { title: 'Made Up', artist: 'Nobody' };
const answer = (body: unknown) => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(body) }] } }] }), text: async () => '' });
const refused = (status: number, text = '') => ({ ok: false, status, json: async () => ({}), text: async () => text });

function gemini(reply: (prompt: string, model: string, call: number) => unknown) {
  const prompts: string[] = [], models: string[] = [], bodies: any[] = [];
  const fetch = (async (url: string, init?: { body?: string }) => {
    const body = JSON.parse(init?.body || '{}'), prompt = body.contents[0].parts[0].text as string;
    bodies.push(body);
    const model = decodeURIComponent(url.split('/models/')[1].split(':')[0]);
    prompts.push(prompt); models.push(model);
    return reply(prompt, model, prompts.length);
  }) as unknown as FetchLike;
  const g = new Gemini(new Store(new MemoryStorage()), { fetch });
  g.setKey('test-key');
  return { g, prompts, models, bodies };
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
  assert.match(prompts[1], /whole song, as it is sung:\n\["un","deux"\]/);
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

test('a line Gemini says is in the language gets no translation, even reworded, and is not asked for again', async () => {
  const { g, prompts } = gemini((_p, _m, call) => answer(call === 1
    ? { language: 'English, Spanish', lines: [
      { n: 1, language: 'English', translation: 'I want to stay out all night' },
      { n: 2, language: 'Spanish', translation: 'the sky is ours' },
      { n: 3, language: 'English, Spanish', translation: 'dance with me, my love' },
      { n: 4, language: 'English (American)', translation: 'those will become the old days' }] }
    : { language: 'Spanish', lines: [] }));
  const out = await g.translate(['I wanna stay out all night', 'el cielo es nuestro', 'dance with me, mi amor', 'those would be the old days'], 'English', SONG);
  assert.ok('t' in out);
  assert.deepEqual(out.t, { 'el cielo es nuestro': 'the sky is ours', 'dance with me, mi amor': 'dance with me, my love' });
  assert.equal(prompts.length, 1, 'the English lines are not asked for again');
  assert.match(prompts[0], /never reword a line that is in English/);
});

test('a line made of the words of the lines in that language gets no translation, whatever Gemini called it', async () => {
  const { g } = gemini(() => answer({ language: 'English, Spanish', lines: [
    { n: 1, language: 'English', translation: '' },
    { n: 2, language: 'English', translation: '' },
    { n: 3, language: 'Spanish', translation: 'the moon is singing' },
    { n: 4, language: 'Spanish', translation: 'the moon is singing' },
    { n: 5, language: 'Spanish', translation: 'everyone is dancing' }] }));
  const out = await g.translate(['lift your lamps up to the sky', 'wave your arms up to the sky', 'lift your arms up', 'la luna cantando', 'everybody bailando'], 'English', SONG);
  assert.ok('t' in out);
  assert.deepEqual(out.t, { 'la luna cantando': 'the moon is singing', 'everybody bailando': 'everyone is dancing' });
});

test('a line with no words from another language gets no translation, whatever its verse was called', async () => {
  const { g, prompts } = gemini(() => answer({ language: 'English, Patois', lines: [
    { n: 1, language: 'Patois', otherWords: [], translation: 'because I set the heavy boxes down' },
    { n: 2, language: 'Patois', otherWords: ['mi', 'deh'], translation: 'I am over there' },
    { n: 3, language: 'Patois', otherWords: ['elsewhere'], translation: 'the lanterns are lit tonight' },
  ] }));
  const out = await g.translate(['cause I drop the heavy crates', 'mi deh pon di corner', 'lanterns burning late tonight'], 'English', SONG);
  assert.ok('t' in out);
  assert.deepEqual(out.t, { 'mi deh pon di corner': 'I am over there' });
  assert.equal(prompts.length, 1, 'those lines are not asked for again');
  assert.match(prompts[0], /otherWords lists the words of that one line that are not English/);
});

test('the song is sent as it is sung, and its story and tricky phrases are asked for before any line', async () => {
  const { g, prompts, bodies } = gemini(() => answer({ language: 'French', about: 'x', meanings: [], lines: [{ n: 1, language: 'French', otherWords: ['un'], translation: 'one' }, { n: 2, language: 'French', otherWords: ['deux'], translation: 'two' }] }));
  const out = await g.translate(['un', 'deux'], 'English', SONG, ['un', 'deux'], ['un', 'deux', 'un', 'deux', 'un']);
  assert.ok('t' in out);
  assert.deepEqual(out.t, { un: 'one', deux: 'two' });
  assert.match(prompts[0], /whole song, as it is sung:\n\["un","deux","un","deux","un"\]\n\nThe lines to translate:\n\[\{"n":1,"text":"un"\},\{"n":2,"text":"deux"\}\]$/);
  const schema = bodies[0].generationConfig.responseSchema;
  assert.deepEqual(schema.propertyOrdering, ['language', 'about', 'meanings', 'lines'], 'the answer is written in this order');
});

test('a song already in the language asks once and translates nothing', async () => {
  const { g, prompts } = gemini(() => answer({ language: 'English', lines: [{ n: 1, translation: '' }] }));
  const out = await g.translate(['hello there'], 'English', SONG);
  assert.ok('t' in out);
  assert.deepEqual(out.t, {});
  assert.equal(prompts.length, 1);
});

test('a model at its limit hands over to the next, and only all of them at their limit is a problem', async () => {
  const one = gemini((_p, model) => (model === 'gemini-3.1-flash-lite' ? refused(429) : answer({ language: 'French', lines: [{ n: 1, translation: 'first' }] })));
  const out = await one.g.translate(['un'], 'English', SONG);
  assert.ok('t' in out);
  assert.deepEqual(out.t, { un: 'first' });
  assert.deepEqual(one.models, ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite'], 'translations ask the quick Lite models first');

  const all = gemini(() => refused(429));
  const none = await all.g.translate(['un'], 'English', SONG);
  assert.ok('problem' in none);
  assert.match(none.problem, /rate limit/);
});

test('all of them past the day\'s allowance: said so, not "in a minute"', async () => {
  const day = gemini(() => refused(429, '{"quotaId": "GenerateRequestsPerDayPerProjectPerModel-FreeTier"}'));
  assert.deepEqual(await day.g.translate(['un'], 'English', SONG), { problem: 'Gemini has no free requests left today, try again tomorrow' });
  const some = gemini((_p, model) => refused(429, model === 'gemini-3.1-flash-lite' ? '{"quotaId": "PerMinute"}' : '{"quotaId": "PerDay"}'));
  assert.deepEqual(await some.g.translate(['un'], 'English', SONG), { problem: 'Gemini rate limit, try again in a minute' });
});

test('a model past its allowance for the day is not asked first again for an hour', async () => {
  let now = 1_000_000;
  const models: string[] = [];
  const fetch = (async (url: string) => {
    const model = decodeURIComponent(url.split('/models/')[1].split(':')[0]);
    models.push(model);
    if (model === 'gemini-flash-latest') return refused(429, '{"quotaId": "GenerateRequestsPerDayPerProjectPerModel-FreeTier"}');
    if (model === 'gemini-3.6-flash') return refused(429, '{"quotaId": "GenerateRequestsPerMinutePerProjectPerModel-FreeTier"}');
    return answer({ explanation: 'It means something.' });
  }) as unknown as FetchLike;
  const g = new Gemini(new Store(new MemoryStorage()), { fetch, now: () => now });
  g.setKey('test-key');
  const ask = () => g.explain(['deux'], ['deux'], 'English', SONG);
  assert.deepEqual(await ask(), { text: 'It means something.' });
  assert.deepEqual(models, ['gemini-flash-latest', 'gemini-3.6-flash', 'gemini-3.5-flash']);
  models.length = 0; now += 2 * 60 * 1000;
  await ask();
  assert.deepEqual(models, ['gemini-3.6-flash', 'gemini-3.5-flash'], 'the minute is over, the day is not');
  models.length = 0; now += 61 * 60 * 1000;
  await ask();
  assert.deepEqual(models, ['gemini-flash-latest', 'gemini-3.6-flash', 'gemini-3.5-flash'], 'an hour later it is asked first again');
});

test('explaining sends the lines with the whole song, and says when there is nothing to show', async () => {
  const { g, prompts } = gemini(() => answer({ explanation: '  It means something.  ' }));
  const out = await g.explain(['deux'], ['un', 'deux'], 'English', SONG);
  assert.deepEqual(out, { text: 'It means something.' });
  assert.match(prompts[0], /whole song, for context:\n\["un","deux"\]/);
  assert.match(prompts[0], /Explain:\n\["deux"\]$/);
  const empty = gemini(() => answer({ explanation: '' }));
  assert.ok('problem' in await empty.g.explain(['deux'], ['deux'], 'English', SONG));
});

test('a model that takes too long or is overloaded hands over, and goes to the back of the line', async () => {
  const models: string[] = [];
  const fetch = (async (url: string, init?: { signal?: AbortSignal }) => {
    const model = decodeURIComponent(url.split('/models/')[1].split(':')[0]);
    models.push(model);
    if (model === 'gemini-flash-latest') return new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
    if (model === 'gemini-3.6-flash') return refused(503);
    return answer({ explanation: 'It means something.' });
  }) as unknown as FetchLike;
  const g = new Gemini(new Store(new MemoryStorage()), { fetch, modelLimitMs: 20 });
  g.setKey('test-key');
  assert.deepEqual(await g.explain(['deux'], ['deux'], 'English', SONG), { text: 'It means something.' });
  assert.deepEqual(models, ['gemini-flash-latest', 'gemini-3.6-flash', 'gemini-3.5-flash']);
  models.length = 0;
  assert.deepEqual(await g.explain(['deux'], ['deux'], 'English', SONG), { text: 'It means something.' });
  assert.deepEqual(models, ['gemini-3.5-flash'], 'the two that failed wait their turn');
});

test('every model overloaded says so, instead of saying no model is available', async () => {
  const { g } = gemini(() => refused(503));
  const out = await g.explain(['deux'], ['deux'], 'English', SONG);
  assert.ok('problem' in out);
  assert.match(out.problem, /overloaded/);
});

test('a line only borrows the translation of one spelt almost the same', () => {
  const map = { t: { 'je reviens demain matin': 'I come back tomorrow morning' } };
  assert.equal(trFor('Je reviens, demain matin!', map, lineLike), 'I come back tomorrow morning');
  assert.equal(trFor('je reviens demain soir', map, lineLike), '');
});

test('a line handed back with small changes, or respelled, is not a translation', () => {
  assert.ok(sameLine('We painted the harbour grey, oh', 'We painted the harbor gray,'), 'British to American spelling, a filler dropped');
  assert.ok(sameLine("I'm walking to the centre", 'I’m walking to the center.'), 'curly apostrophe and spelling');
  assert.ok(sameLine('Oh oh oh', 'oh, oh'));
  assert.ok(!sameLine('Je reviens demain matin', 'I come back tomorrow morning'));
  assert.ok(!sameLine('Te espero en la estación', 'I wait for you at the station'));
  assert.ok(!sameLine('Hello', 'Hello, my friend, how are you'), 'more said than the line');
});

test('answers that only respell the line are left out', async () => {
  const { g } = gemini(() => answer({ language: 'English, French', lines: [
    { n: 1, translation: 'Our favorite color' }, { n: 2, translation: 'I come back tomorrow morning' },
  ] }));
  const out = await g.translate(['Our favourite colour', 'Je reviens demain matin'], 'English', SONG);
  assert.ok('t' in out);
  assert.deepEqual(out.t, { 'Je reviens demain matin': 'I come back tomorrow morning' });
});

test('a line spelt with letters English lacks is translated even when Gemini calls it English', async () => {
  const { g, prompts, models } = gemini((_p, _m, call) => answer(call === 1
    ? { language: 'English, Finnish', lines: [
      { n: 1, language: 'English', otherWords: [], translation: '' },
      { n: 2, language: 'Finnish', otherWords: ['kissa', 'juoksee'], translation: 'the cat runs' },
      { n: 3, language: 'English', otherWords: [], translation: '' }] }
    : call === 2
      ? { language: 'Finnish', lines: [{ n: 1, language: 'Finnish', otherWords: [], translation: '' }] }
      : { language: 'Finnish', lines: [{ n: 1, language: 'Finnish', otherWords: ['tää', 'paluu'], translation: 'this is the return of Mikko and Pekka' }] }));
  const out = await g.translate(['Tää on Mikko ja Pekan paluu', 'kissa juoksee', 'we light the lanterns'], 'English', SONG);
  assert.ok('t' in out);
  assert.deepEqual(out.t, { 'kissa juoksee': 'the cat runs', 'Tää on Mikko ja Pekan paluu': 'this is the return of Mikko and Pekka' });
  assert.equal(prompts.length, 3, 'asked again, then once more with a fuller model; the English line never');
  assert.match(prompts[1], /\[\{"n":1,"text":"Tää on Mikko ja Pekan paluu"\}\]$/);
  assert.ok(!/gemini-flash-lite|lite/.test(models[2]), 'the last try is a fuller model');
  assert.match(prompts[0], /mostly names still has its other words listed and translated/);
});

test("the artist's own name doesn't make a line foreign", async () => {
  const { g, prompts } = gemini(() => answer({ language: 'English, Finnish', lines: [
    { n: 1, language: 'English', otherWords: [], translation: '' },
    { n: 2, language: 'Finnish', otherWords: ['kissa'], translation: 'the cat' }] }));
  const out = await g.translate(['Pörrö is dancing tonight', 'kissa'], 'English', { title: 'Made Up', artist: 'Pörrö' });
  assert.ok('t' in out);
  assert.deepEqual(out.t, { kissa: 'the cat' });
  assert.equal(prompts.length, 1);
});

test('lines handed back unchanged go to the other Lite model next, not the slow fuller ones', async () => {
  const { g, models } = gemini((_p, model) => answer(model === 'gemini-3.1-flash-lite'
    ? { language: 'French', lines: [{ n: 1, translation: 'un' }, { n: 2, translation: 'deux' }] }
    : { language: 'French', lines: [{ n: 1, translation: 'first' }, { n: 2, translation: 'second' }] }));
  const out = await g.translate(['un', 'deux'], 'English', SONG);
  assert.ok('t' in out);
  assert.deepEqual(out.t, { un: 'first', deux: 'second' });
  assert.deepEqual(models, ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite']);
});
