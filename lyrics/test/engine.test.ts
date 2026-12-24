/* The engine end to end (host input -> lookup -> lyrics model), translations, and labels. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { LyricsEngine } from '../src/engine.ts';
import { MemoryStorage } from '../src/cache.ts';
import { singerLabels, fillHoles, buildLyrics, buildItems } from '../src/lyrics.ts';
import { handleHostMessage } from '../src/app.ts';
import { fakeFetch, fakeResponse } from '../demo/fake-lrclib.ts';
import { DEMO_SONGS } from '../demo/songs.ts';
import type { FetchLike } from '../src/lrclib.ts';
import { placeholderLines, otherPlaceholderLines, times, synced } from './helpers.ts';

const records = DEMO_SONGS.flatMap((s) => s.records);
const song = (id: string) => DEMO_SONGS.find((s) => s.id === id)!;

function engine(fetch: FetchLike, storage = new MemoryStorage()) {
  const changes: string[] = [], notices: string[] = [];
  const e = new LyricsEngine({ fetch, storage, debounceMs: 0, durationWaitMs: 0, onChange: (w) => changes.push(w), onNotice: (m) => notices.push(m) });
  return { e, changes, notices, storage };
}
async function until(cond: () => boolean, ms = 8000) {
  const t0 = Date.now();
  while (!cond()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); }
}
const play = (e: LyricsEngine, id: string) => { const s = song(id); e.setTrack({ title: s.title, artist: s.artist, album: s.album, duration: s.duration }); };

test('setTrack finds the lyrics; setPlayback moves them', async () => {
  const { e } = engine(fakeFetch(records));
  play(e, 'lanterns');
  assert.equal(e.model.kind, 'loading');
  assert.equal(e.statusText(), 'Finding lyrics…');
  await until(() => e.model.kind === 'synced');
  assert.equal(e.model.source, 'lyricsfile');
  assert.ok(e.model.hasWords);
  e.setPlayback({ position: 11.0, playing: true, at: Date.now() });
  const i = e.indexAt(e.lyricTime());
  assert.equal(e.model.items[i].text, 'Every light a little louder');
});

test('statuses: unsynced, instrumental, nothing found, fitted timing', async () => {
  const { e } = engine(fakeFetch(records));
  play(e, 'letters'); await until(() => e.model.kind === 'plain');
  assert.equal(e.statusText(), 'Unsynced lyrics');
  play(e, 'interlude'); await until(() => e.model.kind === 'instrumental');
  assert.equal(e.statusText(), 'Instrumental');
  play(e, 'missing'); await until(() => e.model.kind === 'none');
  assert.equal(e.statusText(), 'No lyrics on LRCLIB, Unison, Better Lyrics, lrc.red or AMLL');
  play(e, 'harbor'); await until(() => e.model.kind === 'synced');
  assert.equal(e.statusText(), 'Timing fitted from another version');
});

test('LRCLIB down: "Waiting for LRCLIB…", and the lookup tries again', async () => {
  let down = true;
  const inner = fakeFetch(records);
  const fetch: FetchLike = async (url, init) => (down ? fakeResponse({ status: 503, headers: { 'Retry-After': '0.05' } }) : inner(url, init));
  const { e } = engine(fetch);
  play(e, 'northbound');
  await until(() => e.model.kind === 'error');
  assert.equal(e.statusText(), 'Waiting for LRCLIB…');
  down = false;
  // (The first retry comes 10 s later; run it now.)
  (e as unknown as { runLookup: (j: object) => Promise<void> }).runLookup({ title: song('northbound').title, artist: song('northbound').artist, key: e.key, ctl: (e as unknown as { ctl: AbortController }).ctl, attempt: 1 });
  await until(() => e.model.kind === 'synced');
});

test('nothing found while the AI couldn\'t answer: it\'s asked the next time the song plays', async () => {
  let up = false, asked = 0;
  const inner = fakeFetch(records);
  const fetch: FetchLike = async (url, init) => {
    if (!url.includes('generativelanguage')) return inner(url, init);
    asked++;
    return up ? fakeResponse({ status: 200, body: { candidates: [{ content: { parts: [{ text: '[]' }] } }] } }) : fakeResponse({ status: 429, body: {} });
  };
  const { e } = engine(fetch);
  e.setGeminiKey('k');
  const again = async () => {
    play(e, 'missing'); await until(() => e.model.kind === 'none');
    const n = asked;
    asked = 0;
    play(e, 'northbound'); await until(() => e.model.kind === 'synced');
    (e.gemini as unknown as { cooldownUntil: number }).cooldownUntil = 0;
    return n;
  };
  assert.ok(await again() > 0);
  up = true;
  assert.ok(await again() > 0);
  assert.equal(await again(), 0); // (it did answer: nothing to find)
});

test('a translation included in the lyrics is shown, and the button hides it', async () => {
  const { e } = engine(fakeFetch(records));
  play(e, 'papersun'); await until(() => e.model.kind === 'synced');
  const first = e.model.items.find((it) => !it.gap)!;
  assert.equal(first.text, 'Sol de papel sobre la mesa');
  assert.equal(first.tr, 'Paper sun upon the table');
  assert.ok(e.canTranslate() && e.translationVisible());
  await e.toggleTranslation();
  assert.equal(e.translationVisible(), false);
  await e.toggleTranslation();
  assert.equal(e.translationVisible(), true);
});

test('Gemini translation: asked with the key the host gave, and the key is never stored', async () => {
  const seen: { url: string; key?: string }[] = [];
  const KEY = 'test-key-for-this-test-only';
  const fetch = fakeFetch(records, { onRequest: (url, init) => seen.push({ url, key: init?.headers?.['x-goog-api-key'] }) });
  const { e, storage } = engine(fetch);
  play(e, 'northbound'); await until(() => e.model.kind === 'synced');
  assert.equal(e.canTranslate(), false, 'no key, no translation included: nothing to translate with');
  e.setGeminiKey(KEY);
  assert.equal(e.canTranslate(), true);
  await e.toggleTranslation();
  assert.ok(e.translationVisible());
  assert.ok(e.model.items.some((it) => it.aiTr && it.aiTr.startsWith('(demo translation)')));
  // The key went only to Gemini...
  assert.ok(seen.some((s) => s.url.startsWith('https://generativelanguage.googleapis.com/') && s.key === KEY));
  assert.ok(seen.filter((s) => s.url.includes('lrclib')).every((s) => !s.key && !s.url.includes(KEY)));
  // ...and nowhere in storage.
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i)!;
    assert.ok(!k.includes(KEY) && !(storage.getItem(k) || '').includes(KEY), 'key found in storage under ' + k);
  }
  // The translation itself is kept, so the next time needs no Gemini request.
  play(e, 'lanterns'); await until(() => e.model.kind === 'synced' && !e.translating);
  const before = seen.length;
  play(e, 'northbound'); await until(() => e.model.kind === 'synced' && e.hasAiTr());
  const n = seen.slice(before).filter((s) => s.url.includes('generativelanguage')).length;
  assert.equal(n, 0);
  e.setGeminiKey(null);
  assert.equal(e.gemini.enabled, false);
});

test('host messages (WebView2) reach the same functions', () => {
  const calls: string[] = [];
  const host = {
    setTrack: () => { calls.push('track'); }, setPlayback: () => { calls.push('playback'); },
    setGeminiKey: () => { calls.push('key'); }, setOptions: () => { calls.push('options'); },
    toggleTranslation: async () => { calls.push('toggle'); },
  };
  handleHostMessage(host, { type: 'setTrack', track: { title: 'x', artist: 'y' } });
  handleHostMessage(host, JSON.stringify({ type: 'setPlayback', playback: { position: 1, playing: true } }));
  handleHostMessage(host, { type: 'toggleTranslation' });
  handleHostMessage(host, 'not json');
  handleHostMessage(host, { type: 'unknown' });
  assert.deepEqual(calls, ['track', 'playback', 'toggle']);
});

test('singer labels: a line naming the singers becomes a label, colours only for two or more', () => {
  const lines = [
    { t: 1, text: 'Ana:' }, { t: 2, text: 'first verse line' }, { t: 3, text: 'second verse line' },
    { t: 4, text: '[Marko]' }, { t: 5, text: 'his line' },
    { t: 6, text: '[Chorus]' }, { t: 7, text: 'Ana i Marko' }, { t: 8, text: 'both sing this' },
  ];
  const out = singerLabels(lines, null, { title: 'Made Up Duet', artist: 'Ana & Marko' });
  assert.deepEqual(out.map((l) => [l.text, l.who || '', l.sc ?? null]), [
    ['first verse line', 'Ana', 0], ['second verse line', '', 0], ['his line', 'Marko', 1], ['both sing this', 'Ana i Marko', -1],
  ]);
  // A name sung twice is a lyric, not a label.
  const twice = singerLabels([{ t: 1, text: 'Ana, Ana' }], null, { title: 'x', artist: 'Ana' });
  assert.equal(twice[0].text, 'Ana, Ana');
});

test('singer labels: an artist calling out their own name is a sung line, not a label', () => {
  const media = { title: 'Made Up Song', artist: 'Ana & Marko' };
  const texts = (out: { text: string; who?: string }[]) => out.map((l) => [l.text, l.who || '']);
  // The only name in the song, bare: sung.
  const called = singerLabels([{ t: 1, text: 'a line' }, { t: 2, text: 'Ana' }, { t: 3, text: 'another line' }], null, media);
  assert.deepEqual(texts(called), [['a line', ''], ['Ana', ''], ['another line', '']]);
  // Marked as a label, it is one even alone.
  const marked = singerLabels([{ t: 1, text: '[Ana]' }, { t: 2, text: 'her line' }], null, media);
  assert.deepEqual(texts(marked), [['her line', 'Ana']]);
  // With word timing a bare name is sung, even where the song has labels.
  const timed = singerLabels([
    { t: 1, text: '[Marko]' }, { t: 2, text: 'his line' },
    { t: 3, text: 'Ana', words: [{ t: 3, end: 3.6, text: 'Ana' }] }, { t: 4, text: 'a line' },
  ], null, media);
  assert.deepEqual(texts(timed), [['his line', 'Marko'], ['Ana', ''], ['a line', '']]);
  // Lyrics from Unison or Better Lyrics mark their singers themselves: a bare name there is sung.
  const record = { unison: { id: 0, video: '', name: '', key: '', confidence: 'high', timing: 'line', api: true } } as never;
  const theirs = singerLabels([{ t: 1, text: 'Ana' }, { t: 2, text: 'a line' }, { t: 3, text: 'Marko' }, { t: 4, text: 'a line' }], record, media);
  assert.deepEqual(texts(theirs), [['Ana', ''], ['a line', ''], ['Marko', ''], ['a line', '']]);
  // A name shouted ("Akon!", Smack That) is sung, even where the song labels its singers by bare names.
  const shout = singerLabels([
    { t: 1, text: 'Marko' }, { t: 2, text: 'his line' }, { t: 3, text: 'Ana' }, { t: 4, text: 'her line' },
    { t: 5, text: 'Ana!' }, { t: 6, text: 'his line again' },
  ], null, media);
  assert.deepEqual(texts(shout), [['his line', 'Marko'], ['her line', 'Ana'], ['Ana!', ''], ['his line again', '']]);
});

test('speakers the lyrics name themselves (not credited): names not lit, the first on the left, others on the right, until a break', () => {
  const media = { title: 'Made Up Song', artist: 'The Placeholders' };
  const lines = [
    { t: 1, text: 'all of us together' },
    { t: 3, text: 'Lina:' },
    { t: 5, text: 'her first line here' },
    { t: 7, text: 'her second line' },
    { t: 9, text: '' },
    { t: 15, text: 'the chorus again' },
    { t: 17, text: 'Toma: his only line', words: [{ t: 17, text: 'Toma: ' }, { t: 18, text: 'his ' }, { t: 18.4, text: 'only ' }, { t: 18.8, text: 'line' }] },
    { t: 20, text: 'and his next' },
  ];
  const items = buildItems(singerLabels(lines, null, media), 60).filter((x) => !x.gap);
  assert.deepEqual(items.map((x) => x.text), ['all of us together', 'her first line here', 'her second line', 'the chorus again', 'his only line', 'and his next']);
  assert.deepEqual(items.map((x) => x.side ?? ''), ['', 'left', 'left', '', 'right', 'right']);
  assert.deepEqual(items.map((x) => x.who || ''), ['', 'Lina', '', '', 'Toma', '']);
  // His line starts where its first sung word does, its words timed as they were.
  const his = items[4];
  assert.equal(his.t, 18);
  assert.deepEqual(his.words!.map((w) => w.t), [18, 18.4, 18.8]);
  // One name alone may be sung ("Mama: ..."): no speakers then.
  const one = buildItems(singerLabels([{ t: 1, text: 'Mama: come home' }, { t: 3, text: 'a line' }], null, media), 60);
  assert.deepEqual(one.filter((x) => !x.gap).map((x) => [x.text, x.side ?? '']), [['Mama: come home', ''], ['a line', '']]);
});

test('speakers set by hand: kept for the song, the first on the left, others on the right, cleared again', async () => {
  const storage = new MemoryStorage();
  let { e } = engine(fakeFetch(records), storage);
  play(e, 'lanterns'); await until(() => e.model.kind === 'synced');
  const sung = () => e.model.items.map((it, i) => [it, i] as const).filter(([it]) => !it.gap && it.text);
  const [a, b, c] = sung().map(([, i]) => i);
  assert.equal(e.setSpeaker([a, b], 'Lina'), true);
  assert.equal(e.setSpeaker([c], 'Toma'), true);
  const side = (i: number) => e.model.items[i].side ?? '';
  assert.deepEqual([side(a), side(b), side(c)], ['left', 'left', 'right']);
  assert.deepEqual([e.model.items[a].who, e.model.items[b].who, e.model.items[c].who], ['Lina', '', 'Toma']);
  assert.deepEqual(e.speakerNames(), ['Lina', 'Toma']);
  // Lines no one in particular sings stay in the middle.
  e.setSpeaker([b], '');
  assert.equal(side(b), '');
  // Played again later, they are kept.
  ({ e } = engine(fakeFetch(records), storage));
  play(e, 'lanterns'); await until(() => e.model.kind === 'synced');
  assert.deepEqual([side(a), side(c)], ['left', 'right']);
  // As the lyrics say: none left, nothing kept.
  e.setSpeaker([a, b, c], null);
  assert.deepEqual(sung().map(([it]) => it.side ?? ''), sung().map(() => ''));
  assert.deepEqual(e.speakerNames(), []);
});

test('lines put left, right or in the middle by hand: no names, more singers on the right each a colour', async () => {
  const { e } = engine(fakeFetch(records), new MemoryStorage());
  play(e, 'lanterns'); await until(() => e.model.kind === 'synced');
  const [a, b, c] = e.model.items.map((it, i) => [it, i] as const).filter(([it]) => !it.gap && it.text).map(([, i]) => i);
  const side = (i: number) => e.model.items[i].side ?? '';
  // Only one line put on the right: it goes there, with no one on the left.
  assert.equal(e.setSpeaker([a], 'v2'), true);
  assert.deepEqual([side(a), side(b), side(c)], ['right', '', '']);
  e.setSpeaker([b], 'v1');
  e.setSpeaker([c], 'v3');
  assert.deepEqual([side(a), side(b), side(c)], ['right', 'left', 'right']);
  // No names shown, and the two singers on the right told apart by colour.
  assert.deepEqual([a, b, c].map((i) => e.model.items[i].who || ''), ['', '', '']);
  assert.deepEqual([a, b, c].map((i) => e.model.items[i].sc), [1, 0, 2]);
  assert.deepEqual(e.speakerNames(), []);
  assert.deepEqual(e.placesSet([a, b, c]), ['v2', 'v1', 'v3']);
  e.setSpeaker([c], 'v1000');
  assert.equal(side(c), '');
  e.setSpeaker([a, b, c], null);
  assert.deepEqual(e.placesSet([a, b, c]), [undefined, undefined, undefined]);
});

test('a line’s words in brackets: under the line as it is, or on the left or right, kept for the song', async () => {
  const storage = new MemoryStorage();
  let { e } = engine(fakeFetch(records), storage);
  play(e, 'lanterns'); await until(() => e.model.kind === 'synced');
  const [a, b] = e.model.items.map((it, i) => [it, i] as const).filter(([it]) => !it.gap && it.text).map(([, i]) => i);
  assert.deepEqual(e.bracketSides([a, b]), [undefined, undefined]);
  assert.equal(e.setBracketSide([a], 'right'), true);
  ({ e } = engine(fakeFetch(records), storage));
  play(e, 'lanterns'); await until(() => e.model.kind === 'synced');
  assert.deepEqual(e.bracketSides([a, b]), ['right', undefined]);
  assert.equal(e.model.items[a].side ?? '', ''); // (the line itself stays where it was)
  e.setBracketSide([a], null);
  assert.deepEqual(e.bracketSides([a, b]), [undefined, undefined]);
});

test('sections an upload left out are filled in from the complete text, marked as not timed', () => {
  const all = placeholderLines(12);
  const T = times(12, 10, 4);
  // The timed upload lacks lines 5-7: a 16-second hole between lines 4 and 8.
  const timed = all.map((text, i) => ({ t: T[i], text })).filter((_, i) => i < 5 || i > 7);
  const out = fillHoles(timed, all.join('\n'));
  assert.equal(out.length, 12);
  const filled = out.filter((l) => l.fill);
  assert.deepEqual(filled.map((l) => l.text), all.slice(5, 8));
  assert.equal(filled[0].who, 'Not timed on LRCLIB');
  assert.ok(filled.every((l) => l.t > T[4] && l.t < T[8]));
});

test('lyrics timed for a longer version are marked as such', async () => {
  const words = placeholderLines(12);
  // Last line at 109 s; the upload's own length says nothing more (so it can't be moved or stretched).
  const longer = synced('Long Placeholder', 'Demo Band', 110, words, times(12, 10, 9));
  const { e } = engine(fakeFetch([longer]));
  e.setTrack({ title: 'Long Placeholder', artist: 'Demo Band', duration: 100 });
  await until(() => e.model.kind === 'synced');
  assert.equal(e.statusText(), 'Lyrics from a longer version');
  const m = buildLyrics(longer, { title: 'Long Placeholder', artist: 'Demo Band', album: '', duration: 120 });
  assert.equal(m.kind, 'synced');
});

test('setTrack(null) clears everything', async () => {
  const { e } = engine(fakeFetch(records));
  play(e, 'lanterns'); await until(() => e.model.kind === 'synced');
  e.setTrack(null);
  assert.equal(e.key, '');
  assert.equal(e.model.kind, null);
});

test('LRCLIB lyrics that are another song: passed over for a source with the right words', async () => {
  const { otherSongsWords } = await import('../src/engine.ts');
  const right = placeholderLines(12), wrong = otherPlaceholderLines(12);
  const lrclib = synced('Paper Boats', 'Demo Band', 120, wrong, times(12));
  const curated = { ...synced('Paper Boats', 'Demo Band', 120, right, times(12)), unison: { api: true } as never };
  assert.equal(otherSongsWords(lrclib, [curated]), true);
  // The same words (timed differently) are the same song; one's own lyrics are never passed over.
  assert.equal(otherSongsWords(synced('Paper Boats', 'Demo Band', 120, right, times(12, 11)), [curated]), false);
  assert.equal(otherSongsWords({ ...lrclib, mine: true } as never, [curated]), false);
  assert.equal(otherSongsWords(lrclib, [null, undefined]), false);
});
