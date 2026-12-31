/* Lyrics and names in Latin letters, for reading or singing along: Chinese, Japanese and Korean beside the
   Cyrillic and Greek of latin.ts. Only ever for showing: the lyrics and their times stay as they are, and
   what the AI hears for its timing goes by latin.ts alone.
   A reading is a list of pieces, each saying which characters of the line it's for, so it can light up at
   their times (see latinWords). A line with a character nothing here can read has no reading at all, rather
   than one with a hole in it. */
import { CYRILLIC, GREEK, hasOtherLetters, toLatin } from './latin.ts';
import { HANGUL, readHangul } from './hangul.ts';
import { KANA, kanaWords, readKanaWord } from './kana.ts';
import { syllables } from './estimate.ts';
import { norm } from './text.ts';
import type { SentReading, Word } from './types.ts';

/** The languages the Latin letters button knows, as its setting names them (each can be left out). */
export type LatinLang = 'zh' | 'ja' | 'ko' | 'cyrillic' | 'greek';
export const LATIN_LANGS: readonly LatinLang[] = ['zh', 'ja', 'ko', 'cyrillic', 'greek'];

/** latin: with the spaces around it. same: the line's own characters, only passed on. */
export interface Piece { from: number; to: number; latin: string; same?: boolean }

/** What reads Chinese characters, when there is something that does. */
export interface Readers {
  /** Chinese: one reading per character, or null. */
  zh?: (run: string) => string[] | null;
  /** Japanese with kanji: a line's words at their places, all of its Japanese covered (see japanese.ts). Or null. */
  ja?: (line: string) => PlacedWord[] | null;
}
/** A word read out: where it is in the line, and its pieces, together the word again. */
export interface PlacedWord { from: number; to: number; pieces: { text: string; latin: string }[] }

const HAN = /[\p{Script=Han}々〆]/u;
export const JAPANESE = /[\p{Script=Han}々〆\p{Script=Hiragana}\p{Script=Katakana}ー]/u;
const SIGNS: Record<string, string> = {
  '、': ',', '，': ',', '。': '.', '．': '.', '！': '!', '？': '?', '：': ':', '；': ';', '（': '(', '）': ')', '「': '“', '」': '”', '『': '“', '』': '”',
  '《': '“', '》': '”', '〈': '“', '〉': '”', '【': '[', '】': ']', '［': '[', '］': ']', '・': ' ', '～': '~', '〜': '~', '…': '…', '\u3000': ' ',
};
const OPENING = /[\p{Ps}\p{Pi}]/u, LETTER = /[\p{L}\p{N}]/u;

/** Is any of this in Chinese characters, kana or Hangul? */
export const isEastern = (text: string | null | undefined): boolean => !!text && (HANGUL.test(text) || JAPANESE.test(text));

/** The language the Chinese characters of a song are in: Japanese when it has kana in a fair part of the lines
 *  that aren't in another script, otherwise Chinese. Null: it has none to go by ('' for no such characters). */
export function hanLanguage(texts: (string | null | undefined)[]): 'zh' | 'ja' | '' {
  let kana = 0, han = 0;
  for (const t of texts) if (t) { if (KANA.test(t)) kana++; else if (HAN.test(t)) han++; }
  return !kana && !han ? '' : kana >= Math.max(1, (kana + han) * 0.15) ? 'ja' : 'zh';
}

/** A line's pieces, or null when nothing in it changes, or not all of it can be read. han: the language of its
 *  Chinese characters ('' when that isn't known: then those can't be read). */
export function readLine(text: string, han: 'zh' | 'ja' | '', wants: (l: LatinLang) => boolean, readers: Readers = {}): Piece[] | null {
  if (!isEastern(text)) return null;
  if (KANA.test(text)) han = 'ja';
  const out: Piece[] = [];
  let changed = false;
  const add = (from: number, to: number, latin: string, same = false) => { out.push({ from, to, latin, ...(same ? { same } : {}) }); if (!same) changed = true; };
  const words = new Map((han === 'ja' && wants('ja') && JAPANESE.test(text) && readers.ja?.(text) || []).map((w) => [w.from, w]));
  const spaced = (at: number) => at > 0 && !/\s/.test(text[at - 1]);
  for (let i = 0; i < text.length;) {
    let j = i + 1;
    const c = text[i];
    const word = words.get(i);
    if (word) {
      let at = i;
      word.pieces.forEach((p, k) => { add(at, at + p.text.length, (!k && spaced(i) ? ' ' : '') + p.latin); at += p.text.length; });
      i = word.to; continue;
    }
    if (HANGUL.test(c)) {
      while (j < text.length && HANGUL.test(text[j])) j++;
      if (!wants('ko')) { add(i, j, text.slice(i, j), true); i = j; continue; }
      readHangul(text.slice(i, j)).forEach((r, k) => add(i + k, i + k + 1, r));
      i = j; continue;
    }
    if (JAPANESE.test(c) && (han || !HAN.test(c))) {
      while (j < text.length && JAPANESE.test(text[j])) j++;
      const run = text.slice(i, j);
      if (!wants(han as LatinLang)) { add(i, j, run, true); i = j; continue; }
      if (han === 'zh') {
        const r = readers.zh ? readers.zh(run) : null;
        if (!r || r.length !== [...run].length) return null;
        let at = i;
        [...run].forEach((ch, k) => { add(at, at + ch.length, (k || spaced(i) ? ' ' : '') + r[k]); at += ch.length; });
      } else {
        // (Kana alone needs nobody: only its spaces are a guess.)
        if (HAN.test(run)) return null;
        let at = i;
        kanaWords(run).map((w, k) => readKanaWord(w, i === 0 && k === 0)).forEach((word, k) => word.forEach((p, q) => {
          add(at, at + p.text.length, (!q && (k || spaced(i)) ? ' ' : '') + p.latin);
          at += p.text.length;
        }));
      }
      i = j; continue;
    }
    if (HAN.test(c)) return null;
    if (LETTER.test(c)) {
      while (j < text.length && !/\s/.test(text[j]) && !JAPANESE.test(text[j]) && !HANGUL.test(text[j]) && !SIGNS[text[j]]) j++;
      add(i, j, (i > 0 && isEastern(text[i - 1]) ? ' ' : '') + text.slice(i, j), true);
      i = j; continue;
    }
    const sign = SIGNS[c] ?? c;
    add(i, j, sign !== c && /[,.!?:;)”\]]/.test(sign) ? sign + ' ' : sign !== c && /[(“[]/.test(sign) ? ' ' + sign : sign, true);
    i = j;
  }
  if (!changed) return null;
  // (One space at most between two pieces, none before a sign that closes, none at the ends.)
  let end = ' ';
  out.forEach((p, k) => {
    p.latin = p.latin.replace(/\s+/g, ' ');
    if (p.latin.startsWith(' ') && (end === ' ' || OPENING.test(end))) p.latin = p.latin.slice(1);
    if (/^ ?[,.!?:;)”\]]/.test(p.latin) && end === ' ' && k) { const b = out[k - 1]; if (b.latin.endsWith(' ')) b.latin = b.latin.slice(0, -1); }
    if (p.latin) end = p.latin[p.latin.length - 1];
  });
  const last = out[out.length - 1];
  last.latin = last.latin.trimEnd();
  return out;
}

export const latinOf = (pieces: Piece[]): string => pieces.map((p) => p.latin).join('').replace(/\s+/g, ' ').trim();

/* ---------- readings that came with the lyrics ---------- */

/** A reading sent with the lyrics (made by people), as pieces of the line as it's shown. */
export function sentPieces(text: string, sent: SentReading): Piece[] | null {
  const chars: number[] = []; // where each character that isn't a space is
  for (let i = 0; i < text.length; i++) if (!/\s/.test(text[i])) chars.push(i);
  if (!chars.length || !sent.length || sent[sent.length - 1][0] !== chars.length) return null;
  const at = (n: number) => (n >= chars.length ? text.length : chars[n]);
  if (sent.length > 1) return sent.map(([to, latin], k) => ({ from: at(k ? sent[k - 1][0] : 0), to: at(to), latin }));
  // One for the whole line: word by word where the line has as many words, or characters, as it has.
  const latin = sent[0][1], parts = latin.match(/\S+\s*/g) || [];
  const words = [...text.matchAll(/\S+/g)].map((m) => [m.index, m.index + m[0].length]);
  const units = [...text.matchAll(/[\p{Script=Han}々]|[^\s\p{Script=Han}々\p{P}\p{S}][^\s\p{Script=Han}々]*/gu)].map((m) => [m.index, m.index + m[0].length]);
  const fit = [words, units].find((u) => u.length === parts.length);
  if (!fit) return [{ from: 0, to: text.length, latin }];
  return fit.map(([from], k) => ({ from: k ? from : 0, to: fit[k + 1] ? fit[k + 1][0] : text.length, latin: parts[k] }));
}

const bare = (latin: string) => latin.normalize('NFD').replace(/\P{L}/gu, '').toLowerCase().replace(/v/g, 'u');
/** A sent reading of a Chinese line, with the tones most are sent without: a character both read the same way gets
 *  them from ours, the others stay as sent. A reading in another Chinese language (Cantonese) stays whole. */
export function withTones(sent: Piece[], ours: Piece[]): Piece[] {
  const by = new Map(sent.map((p) => [p.from, p])); // (each of its pieces runs to the next: signs are in it)
  if (bare(latinOf(sent)) === bare(latinOf(ours))) return ours;
  let same = 0, all = 0;
  const out = ours.map((p) => {
    const s = by.get(p.from);
    if (p.same || !s) return p;
    all++;
    if (bare(s.latin) === bare(p.latin)) { same++; return p; }
    return { ...p, latin: p.latin.replace(/\S+/, () => s.latin.trim().replace(/[,.!?:;]+$/, '')) };
  });
  return all === ours.filter((p) => !p.same).length && same >= all * 0.6 ? out : sent;
}

/* ---------- lighting up ---------- */

// How long a piece takes to sing, against the others: by its syllables.
const weightOf = (latin: string) => (LETTER.test(latin) ? Math.max(1, syllables(latin.normalize('NFD').replace(/\p{M}/gu, ''))) : 0);

/** A line's timed words in Latin letters: each piece at the time its characters are sung. Several timed
 *  characters read as one word last from the first to the last; pieces within one timed word share its time. */
export function latinWords(words: Word[], pieces: Piece[]): Word[] {
  const text = words.map((w) => w.text).join('');
  // The line as one scale, in syllables: how much of it is sung before each of its characters.
  const load = new Float64Array(text.length + 1);
  for (const p of pieces) for (let i = p.from; i < Math.min(p.to, text.length); i++) load[i + 1] = weightOf(p.latin) / Math.max(1, p.to - p.from);
  for (let i = 1; i <= text.length; i++) load[i] += load[i - 1];
  let n = 0;
  const spans = words.map((w) => { const from = n; n += w.text.length; return { w, from, to: n, a: load[from], b: load[n] }; });
  const sung = spans.filter((s) => s.b > s.a), E = 1e-6;
  const timeIn = (s: typeof spans[number], x: number) => { const end = s.w.end ?? s.w.t; return s.w.t + (end - s.w.t) * Math.min(1, Math.max(0, (x - s.a) / (s.b - s.a))); };
  const out: Word[] = [];
  let before = ''; // (an opening bracket or quote waits for the word after it)
  const put = (latin: string, x0: number, x1: number) => {
    if (!latin) return;
    if (!LETTER.test(latin) || !sung.length) {
      if (out.length && !OPENING.test(latin)) out[out.length - 1].text += latin; else before += latin;
      return;
    }
    const first = sung.find((s) => s.b > x0 + E) || sung[sung.length - 1], last = sung.filter((s) => s.a < x1 - E).pop() || first;
    const t = timeIn(first, x0), { bg, bgTimed } = first.w;
    out.push({ t, end: Math.max(t, timeIn(last, x1)), text: before + latin, ...(bg ? { bg } : {}), ...(bgTimed ? { bgTimed } : {}) });
    before = '';
  };
  for (const p of pieces) {
    const own = p.latin.trim(), a = load[Math.min(p.from, n)], b = load[Math.min(p.to, n)];
    const cuts = p.same && text.slice(p.from, p.to) === own ? spans.filter((s) => s.from > p.from && s.from < p.to).map((s) => s.from) : [];
    if (cuts.length) {
      // The line's own letters keep the times they have ("ba", "by").
      const at = [p.from, ...cuts, p.to], lead = p.latin.indexOf(own);
      at.slice(1).forEach((to, k) => put((k ? '' : p.latin.slice(0, lead)) + own.slice(at[k] - p.from, to - p.from) + (to === p.to ? p.latin.slice(lead + own.length) : ''), load[at[k]], load[to]));
      continue;
    }
    // (Several words for one stretch of the line share it by their syllables.)
    const parts = p.latin.match(/\s*\S+\s*/g) || [p.latin], w = parts.map(weightOf), all = w.reduce((x, y) => x + y, 0) || 1;
    let x = 0;
    parts.forEach((part, k) => { put(part, a + (b - a) * x / all, a + (b - a) * (x + w[k]) / all); x += w[k]; });
  }
  // (A space at the start of a piece goes to the end of the one before it, as timed words have them.)
  out.forEach((w, i) => { if (/^\s/.test(w.text)) { w.text = w.text.trimStart(); if (i && !/\s$/.test(out[i - 1].text)) out[i - 1].text += ' '; } });
  if (before && out.length) out[out.length - 1].text += before;
  return out;
}

/* ---------- Cyrillic and Greek, and names ---------- */

/** Text in Cyrillic or Greek in Latin letters, as latin.ts has it, unless its language is left out. */
export function lettersIn(text: string, wants: (l: LatinLang) => boolean): string {
  if ((CYRILLIC.test(text) && !wants('cyrillic')) || (GREEK.test(text) && !wants('greek'))) return text;
  return toLatin(text);
}
export const lettersChange = (text: string | null | undefined, wants: (l: LatinLang) => boolean): boolean => hasOtherLetters(text) && lettersIn(text!, wants) !== text;

/** A name read out gets capitals: "Qíng Tiān". */
export const asName = (latin: string): string => latin.replace(/(^|[\s(“[])(\p{Ll})/gu, (_, a, b) => a + b.toUpperCase());

/** The key a line's sent reading is kept by, as its translations are. */
export const readingKey = (text: string): string => norm(text);
