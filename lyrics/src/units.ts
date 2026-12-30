/* Lyrics in scripts written without spaces between the words (Chinese, Japanese, Thai...), for the AI's
   timing. What stands between two spaces there is a whole line, or half of one, so the AI is given its parts,
   each as a word of its own: a Chinese or Japanese character (a small kana, or the bar that draws one out,
   goes with the one before it), a Thai, Lao, Khmer or Burmese word (the browser knows those languages' words).
   Everywhere else it stays the one word it is (its place in the line, its start and its end: timing files and
   telnes.de count them by the spaces); where its parts start is kept with it, as a long word's syllables are
   (see syllable.ts), and nothing on screen gets a space. */

const HAN_KANA = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const WORDS_JOINED = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const JOINS_BEFORE = /[ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶㇰ-ㇿーｰ\p{M}]/u;
const OPENS = /[\p{Ps}\p{Pi}]/u;
const SPOKEN = /[\p{L}\p{N}]/u;

/** Is any of this in a script written without spaces? */
export const unspaced = (text: string): boolean => HAN_KANA.test(text) || WORDS_JOINED.test(text);
/** A character as the AI's list has it: a letter or a sign on one (Hindi's and Thai's vowels are). */
export const HEARABLE = /[\p{L}\p{M}]/u;

const segmenters = new Map<string, Intl.Segmenter | null>();
function wordsIn(run: string): string[] {
  const lang = /\p{Script=Lao}/u.test(run) ? 'lo' : /\p{Script=Khmer}/u.test(run) ? 'km' : /\p{Script=Myanmar}/u.test(run) ? 'my' : 'th';
  if (!segmenters.has(lang)) { try { segmenters.set(lang, new Intl.Segmenter(lang, { granularity: 'word' })); } catch { segmenters.set(lang, null); } }
  const s = segmenters.get(lang);
  return s ? [...s.segment(run)].map((x) => x.segment) : [run];
}

/** The parts of a word (what's between two spaces) the AI times one by one: put together they're the word
 *  again. Just the word, unless it's in a script written without spaces. */
export function unitsOf(word: string): string[] {
  if (!unspaced(word)) return [word];
  // Runs of one kind: characters that stand alone, words written together, and anything else.
  const parts: { text: string; kind: 'one' | 'run' | 'sign' }[] = [];
  let joined = '';
  const flush = () => { if (joined) for (const text of wordsIn(joined)) parts.push({ text, kind: 'one' }); joined = ''; };
  for (const c of word) {
    const last = parts[parts.length - 1];
    if (WORDS_JOINED.test(c) || (joined && /\p{M}/u.test(c))) { joined += c; continue; }
    flush();
    if (last && last.kind !== 'sign' && JOINS_BEFORE.test(c)) { last.text += c; continue; }
    if (HAN_KANA.test(c)) parts.push({ text: c, kind: 'one' });
    else if (SPOKEN.test(c) || (last && last.kind === 'run' && /['’\-]/.test(c))) { if (last && last.kind === 'run') last.text += c; else parts.push({ text: c, kind: 'run' }); }
    else parts.push({ text: c, kind: 'sign' });
  }
  flush();
  // Signs go with the part before them, an opening bracket or quote with the one after.
  const out: string[] = [];
  let before = '';
  parts.forEach((p, i) => {
    if (p.kind !== 'sign') { out.push(before + p.text); before = ''; return; }
    if (parts.slice(i + 1).some((x) => x.kind !== 'sign') && (!out.length || before || OPENS.test(p.text))) before += p.text;
    else if (out.length) out[out.length - 1] += p.text;
    else before += p.text;
  });
  if (before) { if (out.length) out[out.length - 1] += before; else out.push(before); }
  return out;
}

/** Where each of those parts starts in the word. */
export function unitStarts(units: string[]): number[] {
  let at = 0;
  return units.map((u) => { const from = at; at += u.length; return from; });
}
