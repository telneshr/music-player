/* Chinese, Japanese and Korean in Latin letters (hangul.ts, kana.ts, readings.ts), and how the engine shows them.
   Everyday words, titles and made-up lines only. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readHangul } from '../src/hangul.ts';
import { readKana, readKanaWord } from '../src/kana.ts';
import { asName, hanLanguage, latinOf, latinWords, readLine, sentPieces } from '../src/readings.ts';
import { parseTTML, readingsInTTML } from '../src/unison.ts';
import { apiRecordOf, BetterLyricsApi } from '../src/betterlyrics.ts';
import { LyricsEngine } from '../src/engine.ts';
import { MemoryStorage, Store } from '../src/cache.ts';
import { toLatin } from '../src/latin.ts';
import { fakeFetch, fakeResponse } from '../demo/fake-lrclib.ts';
import { DEMO_SONGS } from '../demo/songs.ts';
import type { FetchLike } from '../src/lrclib.ts';
import type { Media, Word } from '../src/types.ts';

const all = () => true;
const ko = (w: string) => readHangul(w).join('');
const kana = (w: string) => readKana(w).map((p) => p.latin).join('');
const words = (s: string): Word[] => s.split('|').map((text, i) => ({ t: i, end: i + 1, text }));
const joined = (ws: Word[]) => ws.map((w) => w.text).join('');

test('Korean is written as it is said (the Revised Romanization)', () => {
  const says: Record<string, string> = {
    한국어: 'hangugeo', 아파트: 'apateu', 사랑해: 'saranghae', 독립: 'dongnip', 신라: 'silla', 종로: 'jongno', 왕십리: 'wangsimni', 별내: 'byeollae',
    압구정: 'apgujeong', 백마: 'baengma', 같이: 'gachi', 해돋이: 'haedoji', 굳이: 'guji', 좋다: 'jota', 좋아: 'joa', 놓는: 'nonneun', 많이: 'mani', 싫어: 'sireo',
    잃다: 'ilta', 없어: 'eopseo', 앉아: 'anja', 읽고: 'ilgo', 못해: 'motae', 괜찮아: 'gwaenchana', 끓여: 'kkeuryeo', 앉히다: 'anchida', 닫히다: 'dachida', 꽃잎: 'kkonnip', 삶: 'sam',
  };
  for (const [w, s] of Object.entries(says)) assert.equal(ko(w), s, w);
  assert.deepEqual(readHangul('한국어'), ['han', 'gu', 'geo'], 'one reading per character');
});

test('kana is written in Hepburn, beat by beat', () => {
  const says: Record<string, string> = {
    とうきょう: 'toukyou', がっこう: 'gakkou', まっちゃ: 'matcha', レモン: 'remon', パーティー: 'paatii', こんや: "kon'ya", チェック: 'chekku', ウィスキー: 'wisukii', ファイト: 'faito', デュエット: 'dyuetto', ジャズ: 'jazu', あっ: 'a',
  };
  for (const [w, s] of Object.entries(says)) assert.equal(kana(w), s, w);
  assert.equal(readKanaWord('は')[0].latin, 'wa', 'the particle');
  assert.equal(readKanaWord('は', true)[0].latin, 'ha', 'not where a line begins');
  for (const w of Object.keys(says)) assert.equal(readKana(w).map((p) => p.text).join(''), w);
});

test('a line keeps its other words and signs', () => {
  const said = (t: string, han: 'zh' | 'ja' | '' = '') => { const p = readLine(t, han, all, { zh: (r) => [...r].map(() => 'mā') }); return p && latinOf(p); };
  assert.equal(said('아파트, uh-huh'), 'apateu, uh-huh');
  assert.equal(said('ラブbaby！'), 'rabu baby!');
  assert.equal(said('你好，世界（好）', 'zh'), 'mā mā, mā mā (mā)');
  assert.equal(said('Paper boats'), null, 'nothing to change');
});

test('a line that can\'t all be read is left alone, never half read', () => {
  assert.equal(readLine('きれいな花', 'ja', all), null);
  assert.equal(readLine('你好', 'zh', all), null);
  assert.equal(readLine('你好', '', all, { zh: () => ['nǐ', 'hǎo'] }), null, 'nothing says which language it is');
  assert.equal(readLine('你好', 'zh', all, { zh: () => ['nǐ'] }), null, 'a reading too short');
  assert.equal(readLine('花', 'ja', all, { ja: () => [{ text: '花火', latin: 'hanabi' }] }), null, 'a reading of something else');
});

test('Chinese characters are Japanese in a song with kana, else Chinese', () => {
  assert.equal(hanLanguage(['你好', '再见']), 'zh');
  assert.equal(hanLanguage(['きれいな花', '東京']), 'ja');
  assert.equal(hanLanguage(['hello', null]), '');
});

test('each piece lights up when its characters are sung', () => {
  const ws = words('한|국|어 |노래 |ba|by');
  const out = latinWords(ws, readLine(joined(ws), '', all)!);
  assert.deepEqual(out.map((w) => [w.text, w.t, w.end]), [['han', 0, 1], ['gu', 1, 2], ['geo ', 2, 3], ['no', 3, 3.5], ['rae ', 3.5, 4], ['ba', 4, 5], ['by', 5, 6]]);
  // Two characters read as one word: from the first to the last.
  const jp = latinWords(words('今|日|だ'), readLine('今日だ', 'ja', all, { ja: () => [{ text: '今日', latin: 'kyou' }, { text: 'だ', latin: 'da' }] })!);
  assert.deepEqual(jp.map((w) => [w.text, w.t, w.end]), [['kyou ', 0, 2], ['da', 2, 3]]);
  // Background vocals stay background vocals, and signs don't get a time of their own.
  const bg = latinWords([{ t: 0, end: 1, text: '나 ' }, { t: 1, end: 2, text: '(너)', bg: true }], readLine('나 (너)', '', all)!);
  assert.deepEqual(bg.map((w) => [w.text, !!w.bg]), [['na ', false], ['(neo)', true]]);
});

test('times never run backwards, whatever the words', () => {
  for (const s of ['노래, |노|래... |«노래» |la', '「|노|래|」', '(|노래|) x|y |노래!']) {
    const ws = words(s), out = latinWords(ws, readLine(joined(ws), '', all)!);
    assert.equal(out.every((w, i) => (w.end as number) >= w.t && (!i || w.t >= out[i - 1].t)), true, s);
  }
});

const TT = (body: string, head = '') => `<tt><head>${head}</head><body><div>${body}</div></body></tt>`;
test('readings people sent with the lyrics are read, beside the line or in the file\'s head', () => {
  const inline = TT('<p begin="1s" end="3s"><span begin="1s" end="2s">你</span><span begin="2s" end="3s">好</span><span ttm:role="x-translation" xml:lang="en">hello</span><span ttm:role="x-roman">nei hou</span></p>');
  assert.deepEqual(readingsInTTML(inline, parseTTML(inline)), { 你好: [[2, 'nei hou']] });
  assert.equal(parseTTML(inline)[0].text, '你好', 'the line itself is as it was');
  const bg = TT('<p begin="1s" end="3s"><span begin="1s" end="2s">你好</span><span ttm:role="x-bg"><span begin="2s" end="3s">好</span><span ttm:role="x-roman">hou</span></span><span ttm:role="x-roman">nei hou</span></p>');
  assert.deepEqual(Object.values(readingsInTTML(bg, parseTTML(bg))!), [[[5, 'nei hou (hou)']]]);
  const head = '<metadata><iTunesMetadata><transliterations><transliteration xml:lang="ja-Latn"><text for="L1"><span begin="1s" end="2s">kyou</span> <span begin="2s" end="3s">wa</span></text></transliteration></transliterations></iTunesMetadata></metadata>';
  const timed = TT('<p begin="1s" end="3s" itunes:key="L1"><span begin="1s" end="2s">今日</span><span begin="2s" end="3s">は</span></p>', head);
  const got = readingsInTTML(timed, parseTTML(timed))!;
  assert.deepEqual(Object.values(got), [[[2, 'kyou '], [3, 'wa']]]);
  assert.deepEqual(sentPieces('今日は', Object.values(got)[0]), [{ from: 0, to: 2, latin: 'kyou ' }, { from: 2, to: 3, latin: 'wa' }]);
  assert.equal(readingsInTTML(TT('<p begin="1s" end="2s">Paper<span ttm:role="x-roman">paper</span></p>'), [{ t: 1, text: 'Paper' }]), null, 'nothing for lines in Latin letters');
});

test('a sent reading goes character by character when it has as many words', () => {
  assert.deepEqual(sentPieces('你好 baby', [[6, 'nei hou baby']])!.map((p) => [p.from, p.latin]), [[0, 'nei '], [1, 'hou '], [3, 'baby']]);
  assert.deepEqual(sentPieces('노래 하자', [[4, 'norae haja']])!.map((p) => [p.from, p.latin]), [[0, 'norae '], [3, 'haja']]);
  assert.deepEqual(sentPieces('君の名', [[3, 'kimi no']])!.length, 1, 'else it is the whole line\'s');
  assert.equal(sentPieces('君の名は', [[3, 'kimi no na']]), null, 'one for another line');
});

const media = { title: '你好', artist: 'Demo', album: '', duration: 100, videoId: 'abcdefghijk' } as Media;
test('lyrics saved before readings were read are asked for once more, and stay as they are', async () => {
  const ttml = TT('<p begin="1s" end="3s"><span begin="1s" end="2s">你</span><span begin="2s" end="3s">好</span><span ttm:role="x-roman">nei hou</span></p>');
  const store = new Store(new MemoryStorage()), old = apiRecordOf(ttml, media)!;
  delete old.sentReads;
  store.set('betterapi|abcdefghijk', { at: Date.now(), r: old, v: 3, tr: true });
  let asked = 0;
  const api = new BetterLyricsApi(store, { fetch: (async () => { asked++; return fakeResponse({ status: 200, body: { ttml } }); }) as unknown as FetchLike, durationWaitMs: 0 });
  const signal = new AbortController().signal;
  assert.deepEqual(await api.readings(media, signal), { 你好: [[2, 'nei hou']] });
  assert.deepEqual(await api.readings(media, signal), { 你好: [[2, 'nei hou']] });
  assert.equal(asked, 1);
  assert.equal((await api.find(media, signal))!.lyricsfile, old.lyricsfile);
});

async function playing(id: string, options = {}) {
  const s = DEMO_SONGS.find((x) => x.id === id)!;
  const e = new LyricsEngine({ fetch: fakeFetch(DEMO_SONGS.flatMap((x) => x.records)), storage: new MemoryStorage(), debounceMs: 0, durationWaitMs: 0, onChange: () => {}, onNotice: () => {} });
  e.setOptions(options);
  e.setTrack({ title: s.title, artist: s.artist, album: s.album, duration: s.duration });
  for (let i = 0; e.model.kind !== 'synced'; i++) { if (i > 400) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); }
  return e;
}

test('the button is there for a Korean song; what a line shows follows the setting', async () => {
  const e = await playing('lamp');
  const line = e.model.items.find((it) => it.text)!.text!, was = JSON.stringify(e.model);
  assert.equal(e.canLatinize(), true);
  assert.equal(e.latinLine(line), null, 'off until it is pressed');
  assert.equal(e.shownName('종이 등'), '종이 등');
  e.toggleLatin();
  assert.deepEqual([e.latinLine(line)!.latin, e.latinLine(line)!.look], ['jageun jongi deungeul mandeureo', 'under']);
  assert.equal(e.shownName('종이 등'), 'Jongi Deung');
  for (const look of ['only', 'above', 'under'] as const) { e.setOptions({ latinLook: look }); assert.equal(e.latinLine(line)!.look, look); }
  e.setOptions({ latinOff: ['ko'] });
  assert.equal(e.latinLine(line), null);
  assert.equal(e.canLatinize(), false, 'no button for a language left out');
  assert.equal(JSON.stringify(e.model), was, 'the lyrics and their times are untouched');
});

test('Cyrillic is replaced as before, unless the setting says otherwise or it is left out', async () => {
  const e = await playing('lanterns', { latinLetters: true });
  assert.equal(e.latinLine('љубав и њива')!.look, 'only');
  assert.equal(e.shown('љубав'), 'ljubav');
  e.setOptions({ latinLook: 'under' });
  assert.equal(e.latinLine('љубав и њива')!.look, 'under');
  e.setOptions({ latinOff: ['cyrillic'] });
  assert.equal(e.latinLine('љубав и њива'), null);
  assert.equal(e.shown('љубав'), 'љубав');
  assert.equal(e.shown('Αθήνα'), 'Athina');
});

test('another song\'s name in Chinese characters alone stays: nothing says how to read it', async () => {
  const e = await playing('boat', { latinLetters: true });
  e.useReaders({ zh: (r) => [...r].map(() => 'mā') });
  assert.equal(e.shownName('紅蓮華'), '紅蓮華');
  assert.equal(e.shownName('レモン'), 'Remon');
});

test('what the AI hears for its timing hasn\'t changed', () => {
  for (const s of ['こんにちは', '你好', '한국어']) assert.equal(toLatin(s), s);
  assert.equal(asName('qíng tiān (live)'), 'Qíng Tiān (Live)');
});
