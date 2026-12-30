/* Long words timed by syllable. The AI on this PC hears when every letter comes (see the app's AiTiming),
   so a word drawn out over several notes can light up syllable by syllable. Only words that last a while:
   in a quick one the syllables pass faster than they can be seen, and the AI's times are only good to
   about a tenth of a second. (Checked 2026-12-30 on the one song kept here that people had timed by syllable,
   43 syllables: typically 0.07 s off, two in three within 0.1 s; sharing words out by their letters, 0.10 s
   and two in five. Too little to say more.)

   A word stays one word everywhere (its index, its start and its end): the syllables are kept with it,
   and only the view takes it apart, as it draws the line. */
import { hasOtherLetters, toLatin } from './latin.ts';
import { unspaced } from './units.ts';
import type { Word } from './types.ts';

/** Where a word's later syllables start: the character of the word (without the spaces around it), and when. */
export type SyllableStart = [at: number, t: number];

const WORD_MIN_S = 0.5; // a word shorter than this stays whole
const PIECE_MIN_S = 0.1; // and one with a syllable shorter than this
const SAME_START_S = 0.021; // the letters are the word's as it's placed now (the AI counts in 0.02 s)

const VOWEL = /[aeiouyàáâãäåæăèéêëěìíîïòóôõöőøœùúûüůűýÿąęįıūēāīō]/;
const VOWEL_SC = /[aeiouáéíóúàèìòùâêîôûȁȅȉȍȕāēīōū]/;
const LETTER = /\p{L}/u, HANGUL = /[가-힣]/;
// Two consonants that start a syllable together: "ta-ble", "se-stra", "mo-ther".
const PAIR = /^(?:[bcdfgkptvgh][lr]|[cspt]h|wh|qu|tw)$/;
const PAIR_SC = /^(?:[bcčćdđfghkpstvzžš][lrvj]|[sšzž][bcčdgkmnpt]|lj|nj|dž|mn)$/;
// English: an e that isn't sung inside a word made of two ("some-thing", "lone-ly").
const SILENT_INSIDE = /e(?=(?:things?|times?|one|body|where|how|ly|ness|ment|less|ful)$)/;

/** Where a word's later syllables start (indexes into it): none for a word of one syllable, or one it
 *  can't tell for. w: in Latin letters, accents joined on. lang: see lyricsLang. */
export function syllableStarts(w: string, lang = ''): number[] {
  const s = w.toLowerCase(), n = s.length;
  if (n !== w.length) return [];
  // Korean: each block of letters is a syllable.
  if (HANGUL.test(s)) return [...s].flatMap((c, i) => (i > 0 && HANGUL.test(c) && LETTER.test(s.slice(0, i)) ? [i] : []));
  const slavic = lang === 'sc', vowel = slavic ? VOWEL_SC : VOWEL;
  const isV = (i: number) => vowel.test(s[i]) && !(s[i] === 'y' && LETTER.test(s[i + 1] || '') && VOWEL.test(s[i + 1]))
    && !(s[i] === 'u' && s[i - 1] === 'q');
  // Letters at the end that aren't sung as a syllable of their own.
  let last = n;
  while (last > 0 && !LETTER.test(s[last - 1])) last--;
  const core = s.slice(0, last), silent = new Set<number>();
  if (lang === 'en') {
    const m = core.match(/[^aeiouyl](?:e|es|ed)$/);
    // ("wanted", "kisses": sung. "loved", "times": not.)
    if (m && !/(?:[td]ed|(?:s|z|x|ch|sh|c|g)es)$/.test(core)) silent.add(m.index! + 1);
    if (/[aeiouy]l(?:e|es|ed)$/.test(core)) silent.add(core.lastIndexOf('e'));
    const inside = core.match(SILENT_INSIDE);
    if (inside && inside.index! > 1 && !isV(inside.index! - 1)) silent.add(inside.index!);
  } else if (lang === 'fr') {
    const m = core.match(/[^aeiouyàâäéèêëîïôœùûü](?:e|es|ent)$/);
    if (m) silent.add(m.index! + 1);
  }
  // The heart of each syllable: a vowel (or vowels sung as one); in Serbo-Croatian every vowel, and an r between consonants.
  const hearts: { from: number; to: number }[] = [];
  for (let i = 0; i < last; i++) {
    if (silent.has(i)) continue;
    if (isV(i)) {
      const p = hearts[hearts.length - 1];
      if (!slavic && p && p.to === i - 1) p.to = i; else hearts.push({ from: i, to: i });
    } else if (slavic && s[i] === 'r' && LETTER.test(s[i + 1] || '') && !isV(i + 1) && s[i + 1] !== 'j' && (i === 0 || (LETTER.test(s[i - 1]) && !isV(i - 1)))) hearts.push({ from: i, to: i });
  }
  const pair = slavic ? PAIR_SC : PAIR, out: number[] = [];
  for (let k = 1; k < hearts.length; k++) {
    const a = hearts[k - 1].to + 1, b = hearts[k].from;
    for (let i = a; i < b; i++) if (!LETTER.test(s[i]) && !/['’]/.test(s[i])) return []; // ("la-la": a word of parts, left whole)
    // The consonants between: the last goes with the vowel after it, and one more where the two start a syllable together.
    let cut = b > a ? b - 1 : b;
    if (cut - 1 >= a && pair.test(s.slice(cut - 1, cut + 1))) cut--;
    if (slavic && cut - 1 >= a && /^[sšzž][ptk][rlvj]$/.test(s.slice(cut - 1, cut + 2))) cut--;
    if (/['’]/.test(s[cut])) cut++;
    out.push(cut);
  }
  return out;
}

/** The syllables of a word the AI timed, or undefined when it stays whole. word: as shown. t, end: where it
 *  is. letters: when each of its characters was heard (the word in Latin letters, NFC). */
export function syllablesHeard(word: string, t: number, end: number | null, letters: (number | null)[] | null | undefined, lang: string): SyllableStart[] | undefined {
  if (!Array.isArray(letters) || end == null || end - t < WORD_MIN_S) return undefined;
  const text = word.trim(), latin = toLatin(text).normalize('NFC');
  if (letters.length !== latin.length) return undefined;
  const first = letters.find((x) => x != null);
  if (first == null || Math.abs(first - t) > SAME_START_S) return undefined;
  const cuts = syllableStarts(latin, lang);
  if (!cuts.length) return undefined;
  const out: SyllableStart[] = [];
  for (const c of cuts) {
    const at = letters[c];
    if (at == null) return undefined;
    // The same place in the word as it's written ("љ" is "lj").
    let i = c;
    if (hasOtherLetters(text) || latin !== text) {
      i = 1;
      while (i < text.length && toLatin(text.slice(0, i)).normalize('NFC').length < c) i++;
      if (toLatin(text.slice(0, i)).normalize('NFC') !== latin.slice(0, c)) return undefined;
    }
    out.push([i, at]);
  }
  return fits(text, t, end, out) ? out : undefined;
}

function fits(text: string, t: number, end: number, syl: SyllableStart[]): boolean {
  let at = 0, before = t;
  for (const [i, x] of syl) {
    if (!Number.isInteger(i) || i <= at || i >= text.length || !Number.isFinite(x) || x - before < PIECE_MIN_S - 1e-6) return false;
    at = i; before = x;
  }
  return end - before >= PIECE_MIN_S - 1e-6;
}

/** A line's words as they're drawn: a word timed by syllable in its pieces, with no space between them.
 *  onlyUnspaced: just the ones in a script written without spaces, where a "word" is a whole line (see units.ts). */
export function inSyllables(ws: Word[], onlyUnspaced = false): Word[] {
  if (!ws.some((w) => w.syl)) return ws;
  return ws.flatMap((w) => {
    if (onlyUnspaced && !unspaced(w.text)) return [w];
    const text = w.text.trim(), lead = w.text.length - w.text.trimStart().length;
    if (!w.syl || !w.syl.length || w.end == null || !fits(text, w.t, w.end, w.syl)) return [w];
    const { syl, ...whole } = w, from = [0, ...syl.map(([i]) => lead + i)], ts = [w.t, ...syl.map(([, x]) => x)];
    return from.map((a, k): Word => ({ ...whole, text: w.text.slice(a, from[k + 1]), t: ts[k], end: k + 1 < ts.length ? ts[k + 1] : w.end }));
  });
}
