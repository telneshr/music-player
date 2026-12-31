/* Chinese, Japanese and Korean in Latin letters (hangul.ts, kana.ts, readings.ts), and how the engine shows them.
   Everyday words, titles and made-up lines only. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readHangul } from '../src/hangul.ts';
import { readKana, readKanaWord } from '../src/kana.ts';
import { joinTokens, placeSent, placeWords, wordPieces, wordsWithin, type JaToken, type JaWord } from '../src/japanese.ts';
import { readPinyin, setSimplified } from '../src/pinyin.ts';
import { Gemini } from '../src/gemini.ts';
import { asName, hanLanguage, latinOf, latinWords, readLine, sentPieces, withTones } from '../src/readings.ts';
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
  assert.equal(readLine('花', 'ja', all, { ja: () => null }), null, 'a dictionary that doesn\'t know it');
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
  const jp = latinWords(words('今|日|だ'), readLine('今日だ', 'ja', all, { ja: (l) => placeWords(l, [['今日', 'きょう'], ['だ', 'だ']]) })!);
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
  assert.deepEqual([e.latinLine(line)!.latin, e.latinLine(line)!.look], ['jageun jongi deungeul mandeureo', 'above']);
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
  assert.equal(e.shownName('紅蓮華'), '紅蓮華');
  assert.equal(e.shownName('レモン'), 'Remon');
});

test('what the AI hears for its timing hasn\'t changed', () => {
  for (const s of ['こんにちは', '你好', '한국어']) assert.equal(toLatin(s), s);
  assert.equal(asName('qíng tiān (live)'), 'Qíng Tiān (Live)');
});

const py = (s: string) => (readPinyin(s) || []).join(' ');
test('Chinese is read by its words, not character by character', () => {
  for (const [s, want] of [['晴天', 'qíng tiān'], ['音乐', 'yīn yuè'], ['快乐', 'kuài lè'], ['银行', 'yín háng'], ['了解', 'liǎo jiě'], ['长大', 'zhǎng dà'], ['觉得', 'jué de'],
    ['慢慢地', 'màn màn de'], ['突然地', 'tū rán de'], ['跑得快', 'pǎo de kuài'], ['得到', 'dé dào'], ['只想', 'zhǐ xiǎng'], ['一只', 'yī zhī'], ['还有', 'hái yǒu'], ['还给你', 'huán gěi nǐ']]) assert.equal(py(s), want, s);
});

test('traditional characters are read as their simplified ones', () => {
  assert.equal(py('音樂'), 'yīn lè', 'not known without Windows');
  setSimplified('樂乐長长還还覺觉為为');
  for (const [s, want] of [['音樂', 'yīn yuè'], ['長大', 'zhǎng dà'], ['還有', 'hái yǒu'], ['覺得', 'jué de'], ['為什麼', 'wèi shén me'], ['看著', 'kàn zhe'], ['著名', 'zhù míng'], ['乾淨', 'gān jìng'], ['乾坤', 'qián kūn'], ['妳', 'nǐ']]) assert.equal(py(s), want, s);
  setSimplified('');
});

test('a sent reading without tones gets them, one in Cantonese stays as it is', () => {
  const ours = readLine('你好，长大', 'zh', all, { zh: readPinyin })!;
  assert.equal(latinOf(withTones(sentPieces('你好，长大', [[5, 'ni hao zhang da']])!, ours)), 'nǐ hǎo, zhǎng dà');
  assert.equal(latinOf(withTones(sentPieces('你好，长大', [[5, 'ni hao chang da']])!, ours)), 'nǐ hǎo, chang dà', 'the character read otherwise stays as sent');
  assert.equal(latinOf(withTones(sentPieces('你好，长大', [[5, 'nei hou zoeng daai']])!, ours)), 'nei hou zoeng daai');
});

const ja = (line: string, words: JaWord[]) => { const p = readLine(line, 'ja', all, { ja: (l) => placeWords(l, words) }); return p && p.map((x) => x.latin).join('|').trim(); };
test('a Japanese word lights up beat by beat where its kana are, and its kanji together', () => {
  assert.deepEqual(wordPieces('食べました', 'たべました').map((p) => [p.text, p.latin]), [['食', 'ta'], ['べ', 'be'], ['ま', 'ma'], ['し', 'shi'], ['た', 'ta']]);
  assert.deepEqual(wordPieces('お母さん', 'おかあさん').map((p) => [p.text, p.latin]), [['お', 'o'], ['母', 'kaa'], ['さ', 'sa'], ['ん', 'n']]);
  assert.deepEqual(wordPieces('今日', 'きょう').map((p) => p.latin), ['kyou']);
  assert.equal(ja('花を見て、歌う', [['花', 'はな'], ['を', 'お'], ['見て', 'みて'], ['歌う', 'うたう']]), 'hana| o| mi|te|, |uta|u');
  assert.equal(ja('3人でBaby', [['3人', 'さんにん'], ['で', 'で']]), 'sannin| de| Baby');
});

test('an answer that isn\'t the line\'s own words, or isn\'t in kana, is no reading', () => {
  assert.equal(ja('花を見て', [['花', 'はな'], ['見て', 'みて']]), null, 'a word left out');
  assert.equal(ja('花を見て', [['花', 'はな'], ['を', 'お'], ['見る', 'みる']]), null, 'a word changed');
  assert.equal(ja('花を見て', [['花', 'hana'], ['を', 'お'], ['見て', 'みて']]), null, 'Latin letters');
  assert.equal(ja('花を見て', [['花', '花'], ['を', 'お'], ['見て', 'みて']]), null, 'kanji');
  assert.equal(ja('花', [['花', '']]), null, 'nothing');
});

test('the dictionary\'s small parts become the words people write', () => {
  const t = (s: string) => s.split(' ').map((x) => x.split('/') as unknown as JaToken);
  assert.deepEqual(joinTokens(t('友達/トモダチ/名詞/一般 は/ハ/助詞/係助詞 東京/トウキョウ/名詞/固有名詞 へ/ヘ/助詞/格助詞 行き/イキ/動詞/自立 まし/マシ/助動詞/* た/タ/助動詞/*')),
    [['友達', 'トモダチ'], ['は', 'ワ'], ['東京', 'トウキョウ'], ['へ', 'エ'], ['行きました', 'イキマシタ']]);
  assert.deepEqual(joinTokens(t('二/ニ/名詞/数 人/ニン/名詞/接尾')), [['二人', 'フタリ']]);
  assert.equal(joinTokens(t('𠮷/*/名詞/一般')), null, 'a kanji it doesn\'t know');
});

test('a reading sent for a whole line in syllables is laid along it, and written in words', () => {
  const said = (line: string, sent: string) => { const w = placeSent(line, sent), p = w && readLine(line, 'ja', all, { ja: () => w }); return p && p.map((x) => x.latin).join('|').trim(); };
  assert.equal(said('花を見て歌う', 'ha na wo mi te u ta u'), 'hana| o| mi|te| uta|u');
  assert.equal(said('僕は紙の舟', 'boku wa kami no fune'), 'boku| wa| kami| no| fune');
  assert.equal(said('僕は紙の舟', 'bo ku ha ka mi no fu ne'), 'boku| wa| kami| no| fune');
  assert.equal(said('物を取りに', 'mo no wo to ri ni'), 'mono| o| to|ri| ni');
  assert.equal(said('戻らない', 'mo do ra na i'), 'modo|ra|na|i');
  assert.equal(said('教えてくれた', 'o shi e te ku re ta'), 'oshi|e|te| ku|re|ta');
  assert.equal(said('帰るように', 'ka e ru yo u ni'), 'kae|ru| yo|u| ni');
  assert.equal(said('恋をした', 'koi o shita'), 'koi| o| shi|ta');
  assert.equal(said('君がいない', 'ki mi ga i na i'), 'kimi| ga| i|na|i');
  assert.equal(said('言えずにいた', 'i e zu ni i ta'), 'i|e|zu| ni| i|ta');
  assert.equal(latinOf(readLine('きみがいない', 'ja', all)!), 'kimi ga inai');
  assert.equal(latinOf(readLine('ここにいた', 'ja', all)!), 'koko ni ita');
  assert.equal(said('東京、Baby！', 'tōkyō Baby!'), 'toukyou|,| Baby|!'.replace(',| ', ', |'));
  assert.equal(said('3人で行った', 'san nin de itta'), 'sannin| de| i|tta');
  assert.equal(said('ありがとう', 'arigato'), 'a|ri|ga|to|u');
  assert.equal(said('花を見て', 'umi wo mite'), 'umi| o| mi|te', 'the kanji are said as sent');
  assert.equal(said('花を見て', 'kimi no koe'), null, 'one of another line');
});

test('names put together from others, or cut from one, are read from those', () => {
  const known: [string, ReturnType<typeof placeWords>][] = [['米津玄師', placeWords('米津玄師', [['米津', 'よねづ'], ['玄師', 'けんし']])], ['紙の舟', placeWords('紙の舟', [['紙', 'かみ'], ['の', 'の'], ['舟', 'ふね']])]];
  const said = (s: string) => { const p = readLine(s, 'ja', all, { ja: (l) => wordsWithin(l, known) }); return p && asName(latinOf(p)); };
  assert.equal(said('米津玄師 · 紙の舟'), 'Yonezu Kenshi · Kami No Fune');
  assert.equal(said('舟'), 'Fune');
  assert.equal(said('米津玄師 · 花'), null, 'one of them isn\'t known');
});

// The AI as a stand-in: answers from a table of words, whatever else it's asked.
const TABLE: Record<string, JaWord[]> = { 'きれいな花': [['きれいな', 'きれいな'], ['花', 'はな']], '小さな舟': [['小さな', 'ちいさな'], ['舟', 'ふね']] };
const aiFetch = (asked: string[][], table = TABLE): FetchLike => (async (_url: string, init: { body: string }) => {
  const q = JSON.parse(init.body).contents[0].parts[0].text as string;
  const lines = JSON.parse(q.slice(q.lastIndexOf('The lines:\n') + 11)) as { n: number; text: string }[];
  asked.push(lines.map((l) => l.text));
  const answer = { lines: lines.filter((l) => table[l.text]).map((l) => ({ n: l.n, words: table[l.text].map(([w, k]) => ({ w, k })) })) };
  return fakeResponse({ status: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] } });
}) as unknown as FetchLike;

test('the AI\'s answer counts line by line, and lines left out are asked for once more', async () => {
  const asked: string[][] = [], g = new Gemini(new Store(new MemoryStorage()), { fetch: aiFetch(asked) });
  g.setKey('test');
  const out = await g.readJapanese(['きれいな花', '知らない', '小さな舟'], { title: 'Demo', artist: 'Demo' });
  assert.ok('r' in out);
  assert.deepEqual(Object.keys(out.r), ['きれいな花', '小さな舟']);
  assert.deepEqual(asked, [['きれいな花', '知らない', '小さな舟'], ['知らない']]);
});

const KANJI = '[00:01.00]きれいな花\n[00:04.00]小さな舟\n[00:08.00]ゆらゆら\n[00:12.00]';
async function japanese(o: { key?: string; storage?: MemoryStorage; notices?: string[]; asked?: string[][]; latin?: boolean }) {
  const record = { id: 991, trackName: '舟', artistName: 'Demo', albumName: 'Demo', duration: 14, instrumental: false, plainLyrics: '', syncedLyrics: KANJI };
  const lrclib = fakeFetch([record as never]), ai = aiFetch(o.asked || [], { ...TABLE, 舟: [['舟', 'ふね']] });
  const e = new LyricsEngine({ fetch: ((url: string, init: never) => (String(url).includes('googleapis') ? ai(url, init) : lrclib(url, init))) as FetchLike,
    storage: o.storage || new MemoryStorage(), debounceMs: 0, durationWaitMs: 0, onNotice: (m) => o.notices?.push(m) });
  if (o.key) e.setGeminiKey(o.key);
  e.setOptions({ latinLetters: o.latin ?? true });
  e.setTrack({ title: '舟', artist: 'Demo', album: 'Demo', duration: 14 });
  await until(() => e.model.kind === 'synced');
  return e;
}
const until = async (ok: () => boolean) => { for (let i = 0; !ok(); i++) { if (i > 400) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); } };

test('kanji are asked of the AI once per song, and the answer is kept beside the lyrics, never in them', async () => {
  const storage = new MemoryStorage(), asked: string[][] = [];
  const e = await japanese({ key: 'test', storage, asked });
  const was = JSON.stringify(e.model);
  await until(() => !!e.latinLine('きれいな花'));
  assert.equal(e.latinLine('きれいな花')!.latin, 'kireina hana');
  assert.equal(e.latinLine('ゆらゆら')!.latin, 'yurayura');
  assert.equal(e.shownName('舟'), 'Fune');
  assert.equal(JSON.stringify(e.model), was);
  assert.equal(asked.length, 1);
  const again = await japanese({ key: 'test', storage, asked });
  assert.equal(again.latinLine('小さな舟')!.latin, 'chiisana fune', 'there at once the next time');
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(asked.length, 1, 'and not asked again');
});

test('nothing is asked while the button is off, but it is offered', async () => {
  const asked: string[][] = [], e = await japanese({ key: 'test', asked, latin: false });
  assert.equal(e.canLatinize(), true);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(asked.length, 0);
});

test('without an AI key the offline dictionary reads them, and without either it says what to do, once', async () => {
  const notices: string[] = [], e = await japanese({ notices });
  await until(() => notices.length > 0);
  assert.match(notices[0], /AI key or the offline dictionary/);
  assert.equal(e.latinLine('小さな舟'), null);
  const words: Record<string, JaToken[]> = { 小さな舟: [['小さな', 'チイサナ', '連体詞', '*'], ['舟', 'フネ', '名詞', '一般']] };
  e.useJapaneseDictionary(async (lines) => lines.map((l) => words[l] || null));
  await until(() => !!e.latinLine('小さな舟'));
  assert.equal(e.latinLine('小さな舟')!.latin, 'chiisana fune');
  assert.equal(e.latinLine('きれいな花'), null, 'a line it can\'t read stays');
  e.useJapaneseDictionary(null);
  assert.equal(e.latinLine('小さな舟'), null, 'gone with it');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(notices.length, 1);
});
