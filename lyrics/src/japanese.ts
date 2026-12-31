/* Japanese with kanji in Latin letters. How a kanji is said depends on its word and the song, so that's asked for:
   of the AI, or of the offline dictionary when it was downloaded. Both answer in kana, word by word, and the kana
   is written in Latin letters here (kana.ts), so both come out the same way. An answer counts for a line only
   when its words are exactly the line's. */
import { JAPANESE, type PlacedWord } from './readings.ts';
import { japaneseWords, KANA, readKana } from './kana.ts';

/** A word as it's written, and as it's said in kana. */
export type JaWord = [text: string, kana: string];
/** The dictionary's: the word, its reading, what kind of word it is, and which of that kind. */
export type JaToken = [text: string, kana: string, kind: string, sort: string];

const LETTER = /[\p{L}\p{N}]/u;
const hira = (s: string) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
// The same sound, written another way: the particles は, へ and を.
const SOUND: Record<string, string> = { は: 'わ', へ: 'え', を: 'お', づ: 'ず', ぢ: 'じ' };
const alike = (a: string, b: string) => a === b || (SOUND[a] || a) === (SOUND[b] || b);

/** A word in pieces that light up on their own: its kana beat by beat, the kanji between them as one. */
export function wordPieces(text: string, kana: string): { text: string; latin: string }[] {
  const beats = readKana(kana), w = hira(text), said = hira(kana);
  // (The beats at the end that are the word's own kana, 行って: って, then those at its start, お母さん: お.)
  let back = 0, chars = 0;
  for (let i = beats.length - 1; i >= 0; i--) {
    const n = beats[i].text.length, b = hira(beats[i].text), a = w.slice(w.length - chars - n, w.length - chars);
    if (chars + n > w.length || a.length !== n || ![...a].every((c, k) => alike(c, b[k]))) break;
    chars += n; back++;
  }
  let front = 0, lead = 0;
  while (front < beats.length - back) {
    const n = beats[front].text.length, a = w.slice(lead, lead + n), b = said.slice(lead, lead + n);
    if (lead + n > w.length - chars || ![...a].every((c, k) => alike(c, b[k]))) break;
    lead += n; front++;
  }
  const stem = text.slice(lead, text.length - chars), mid = beats.slice(front, beats.length - back).map((b) => b.latin).join('');
  // (Kanji with no sound left for them, or sounds with no kanji: the word stays one piece.)
  if (!stem !== !mid) return [{ text, latin: beats.map((b) => b.latin).join('') }];
  const out = beats.slice(0, front).map((b, i, all) => ({ text: text.slice(all.slice(0, i).reduce((n, x) => n + x.text.length, 0)).slice(0, b.text.length), latin: b.latin }));
  if (stem) out.push({ text: stem, latin: mid });
  let at = text.length - chars;
  for (const b of beats.slice(beats.length - back)) { out.push({ text: text.slice(at, at + b.text.length), latin: b.latin }); at += b.text.length; }
  return out;
}

/** An answer's words, each at its place in the line; null when they aren't the line's, or a reading isn't kana. */
export function placeWords(line: string, words: JaWord[]): PlacedWord[] | null {
  const out: PlacedWord[] = [];
  let pos = 0;
  for (const [written, kana] of words) {
    const text = String(written || '').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}ー]+$/gu, '');
    if (!text || !JAPANESE.test(text)) continue; // (signs, and words in other letters: the line has them itself)
    const from = line.indexOf(text, pos);
    if (from < 0 || JAPANESE.test(line.slice(pos, from))) return null;
    const said = String(kana || '').normalize('NFKC').replace(/[^\p{L}ー]/gu, '');
    if (!said || [...said].some((c) => LETTER.test(c) && !KANA.test(c) && c !== 'ー')) return null;
    pos = from + text.length;
    out.push({ from, to: pos, pieces: wordPieces(text, said) });
  }
  return out.length && !JAPANESE.test(line.slice(pos)) ? out : null;
}

/* A reading people sent for a line is in Latin letters already, but often for the whole line at once, and cut into
   syllables ("ha na wo mi te"). It's laid along the line: the line's own kana say where each part belongs, and
   what's between them is how the kanji are said. */

// The ways a beat is written by others: its own first, then what costs a little more to believe.
const OTHERS: [RegExp, string][] = [[/^shi/, 'si'], [/^chi/, 'ti'], [/^tsu/, 'tu'], [/^fu/, 'hu'], [/^ji/, 'zi'], [/^ji/, 'di'], [/^zu/, 'du'], [/^sh/, 'sy'], [/^ch/, 'ty'], [/^j/, 'zy'], [/^j/, 'jy'], [/^tch/, 'cch'], [/^n$/, 'm']];
function spelt(text: string, latin: string): [string, number][] {
  const t = hira(text), own = latin.toLowerCase().replace(/[^a-z]/g, '');
  const out: [string, number][] = [[own, 0]];
  if (t === 'は') out.push(['wa', 0]); else if (t === 'へ') out.push(['e', 0]); else if (t === 'を') out.push(['wo', 0], ['o', 0]);
  for (const [a, b] of OTHERS) if (a.test(own)) out.push([own.replace(a, b), .1]);
  if (/^[うおいえあー]$/.test(t)) out.push(['', 2]); // (a long vowel, left out: "arigato")
  return out;
}
const LONG: Record<string, string> = { ā: 'aa', ī: 'ii', ū: 'uu', ē: 'ee', ō: 'ou', â: 'aa', î: 'ii', û: 'uu', ê: 'ee', ô: 'ou' };

/** The words of a line with the reading sent for it, or null when the two don't fit together. */
export function placeSent(line: string, sent: string): PlacedWord[] | null {
  const said = sent.normalize('NFC').toLowerCase().replace(/[āīūēōâîûêô]/g, (c) => LONG[c]).replace(/[^a-z0-9]/g, '');
  type Part = { from: number; text: string; latin: string; kanji?: boolean };
  const parts: Part[] = [];
  for (const m of line.matchAll(/([\p{Script=Hiragana}\p{Script=Katakana}ー]+)|((?:[\p{Script=Han}々〆]|\p{N})+)|(\p{L}+)/gu)) {
    if (m[1]) { let at = m.index; for (const b of readKana(m[1])) { parts.push({ from: at, text: b.text, latin: b.latin }); at += b.text.length; } }
    else if (m[2]) parts.push({ from: m.index, text: m[2], latin: '', kanji: true });
    else parts.push({ from: m.index, text: m[3], latin: m[3].normalize('NFD').toLowerCase().replace(/[^a-z]/g, '') });
  }
  if (!said || !parts.length || said.length > 400) return null;
  // (Where it has a space, a part more likely ends: "mo no wo to ri" is もの を とり.)
  const cuts = new Set<number>([0, said.length]);
  { let at = 0; for (const x of sent.normalize('NFC').toLowerCase().replace(/[āīūēōâîûêô]/g, (c) => LONG[c]).split(/[^a-z0-9']+/)) cuts.add(at += x.replace(/[^a-z0-9]/g, '').length); }
  // The likeliest way to share the letters out: best[k][j] is the cost with the first k parts on the first j letters.
  const best = parts.map(() => new Float64Array(said.length + 1).fill(Infinity)), back = parts.map(() => new Int32Array(said.length + 1));
  parts.forEach((p, k) => {
    for (let j = 0; j <= said.length; j++) {
      const was = k ? best[k - 1][j] : j ? Infinity : 0;
      if (was === Infinity) continue;
      const put = (to: number, price: number) => { const cost = price + (cuts.has(to) ? 0 : .3); if (was + cost < best[k][to]) { best[k][to] = was + cost; back[k][to] = j; } };
      if (p.kanji) {
        const n = [...p.text].length;
        for (let len = 1; len <= Math.min(said.length - j, n * 9); len++) put(j + len, (len / n - 3) ** 2 * .1);
      } else for (const [x, cost] of JAPANESE.test(p.text) ? spelt(p.text, p.latin) : [[p.latin, 0] as [string, number]]) if (said.startsWith(x, j)) put(j + x.length, cost);
    }
  });
  if (best[parts.length - 1][said.length] === Infinity) return null;
  for (let k = parts.length - 1, j = said.length; k >= 0; k--) {
    const from = back[k][j], heard = said.slice(from, j), p = parts[k];
    if (p.kanji) p.latin = heard; else if (hira(p.text) === 'を') p.latin = 'o'; else if (/^(?:wa|e)$/.test(heard) && /^[はへハヘ]$/.test(p.text)) p.latin = heard;
    j = from;
  }
  // Written in words again: where the browser would part the line, but never within what's one part here.
  const starts = new Set<number>();
  for (const m of line.matchAll(/(?:[\p{Script=Hiragana}\p{Script=Katakana}ー\p{Script=Han}々〆]|\p{N})+/gu)) {
    let at = m.index;
    for (const w of japaneseWords(m[0])) {
      starts.add(at);
      if (w === 'は' && at > m.index) { const p = parts.find((x) => x.from === at); if (p) p.latin = 'wa'; }
      at += w.length;
    }
  }
  const out: PlacedWord[] = [];
  for (const p of parts) {
    if (!JAPANESE.test(p.text)) continue;
    const last = out[out.length - 1], piece = { text: p.text, latin: p.latin };
    if (last && last.to === p.from && !starts.has(p.from)) { last.pieces.push(piece); last.to += p.text.length; }
    else out.push({ from: p.from, to: p.from + p.text.length, pieces: [piece] });
  }
  return out.length ? out : null;
}

/** Is there a character here whose reading depends on its word? */
export const kanjiIn = (text: string | null | undefined): text is string => !!text && /[\p{Script=Han}々〆]/u.test(text);

/** The words of a name put together from others ("artist · album"), or cut from one, by where those are in it.
 *  Null when some of its Japanese stays unread. */
export function wordsWithin(text: string, known: [name: string, words: PlacedWord[] | null][]): PlacedWord[] | null {
  const out: PlacedWord[] = [];
  const free = (from: number, to: number) => out.every((w) => w.to <= from || w.from >= to);
  for (const [name, words] of known) {
    if (!words) continue;
    const at = text.indexOf(name), cut = at < 0 ? name.indexOf(text) : 0;
    if (at < 0 && cut < 0) continue;
    for (const w of words) {
      const from = w.from + (at < 0 ? -cut : at), to = from + w.to - w.from;
      if (from >= 0 && to <= text.length && free(from, to)) out.push({ ...w, from, to });
    }
  }
  const left = [...text].length ? text.split('').some((c, i) => JAPANESE.test(c) && free(i, i + 1)) : true;
  return out.length && !left ? out.sort((a, b) => a.from - b.from) : null;
}

/** The dictionary cuts a word finer than it's written in Latin letters (食べ|まし|た): put together again. Null when
 *  it doesn't know how a word with kanji is said. */
export function joinTokens(tokens: JaToken[]): JaWord[] | null {
  const out: JaWord[] = [];
  let before: JaToken | null = null;
  for (const t of tokens) {
    const [text, kana, kind, sort] = t;
    let said = kana && kana !== '*' ? kana : '';
    if (!said) { if (/\p{Script=Han}/u.test(text)) return null; said = text; }
    // (The particles, as they're said.)
    if (kind === '助詞') said = text === 'は' ? 'ワ' : text === 'へ' ? 'エ' : /^(?:には|では|とは)$/.test(text) ? said.slice(0, -1) + 'ワ' : said;
    const verb = !!before && /^(?:動詞|助動詞|形容詞)$/.test(before[2]);
    const on = !!before && JAPANESE.test(text) && JAPANESE.test(before[0]) && (
      /[っッ]$/.test(before[0]) || (kind === '助動詞' && verb && !/^(?:だ|です|でしょ|だろ|なら)$/.test(text)) || (kind === '助動詞' && before[2] === '助動詞')
      || (sort === '接続助詞' && verb && /^(?:て|で|ば|ちゃ|じゃ)$/.test(text)) || (kind === '動詞' && sort === '接尾') || (kind === '名詞' && sort === '接尾') || before[2] === '接頭詞');
    const people = kind === '名詞' && sort === '接尾' && text === '人' && before && ({ 一: 'ヒトリ', 二: 'フタリ' } as Record<string, string>)[before[0]];
    if (people) { const last = out[out.length - 1]; last[0] += text; last[1] = last[1].slice(0, last[1].length - before![1].length) + people; } else if (on) { const last = out[out.length - 1]; last[0] += text; last[1] += said; } else out.push([text, said]);
    before = t;
  }
  return out;
}
