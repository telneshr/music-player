/* Estimated word timing for lines that only have line timing (ported as tuned in the wallpaper). */
import type { Word } from './types.ts';

// Rough syllable count: good enough to pace an estimated word-by-word fill. Counted the way the
// lyrics' language is sung (see lyricsLang): English and French leave most final e's silent ("time",
// "makes", "parle"); Serbo-Croatian (and other Slavic) has a syllable for every vowel ("pao", "rekao")
// and for r between consonants ("srce", "prst"). Otherwise each group of vowels counts once.
export function syllables(w: string, lang = ''): number {
  const s = w.toLowerCase();
  const cjk = s.match(/[぀-ヿ㐀-鿿가-힯]/g);
  if (cjk) return cjk.length;
  if (lang === 'en') return sylEn(s);
  if (lang === 'fr') return sylFr(s);
  if (lang === 'sc') return sylSlavic(s);
  const v = s.match(/[aeiouyàáâãäåæăèéêëěìíîïòóôõöøœùúûüůýÿąęıőűаеёиоуыэюяіїєαεηιουωάέήίόύώϊϋΐΰ]+/g);
  if (v) return v.length;
  // Scripts that don't write most vowels (Arabic, Hebrew, Devanagari, Thai...): about a syllable
  // for every two or three letters.
  const letters = (s.match(/\p{L}/gu) || []).length;
  return Math.max(1, Math.round(letters / 2.5));
}
function sylEn(s: string): number {
  let w = s.replace(/[^a-z]/g, '');
  if (w.length <= 3) return 1;
  w = w.replace(/(?:[^laeiouy]es|[^laeiouy]ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  return Math.max(1, (w.match(/[aeiouy]{1,2}/g) || []).length);
}
function sylFr(s: string): number {
  const w = s.replace(/[^a-zàâäæçéèêëîïôœùûüÿ]/g, '');
  if (!w) return 1;
  const w2 = w.length > 3 ? w.replace(/(?<=[^aeiouyàâäéèêëîïôœùûü])(es|e|ent)$/, '') : w;
  return Math.max(1, (w2.match(/[aeiouyàâäæéèêëîïôœùûüÿ]+/g) || []).length);
}
function sylSlavic(s: string): number {
  const w = s.replace(/[^a-zčćžšđа-яёђјљњћџіїєґ]/g, '');
  if (!w) return 1;
  let n = (w.match(/[aeiouаеёиоуыэюяіїє]/g) || []).length;
  n += (w.match(/(?:(?<=[^aeiouаеёиоуыэюяіїє])|^)[rр](?=[^aeiouаеёиоуыэюяіїєrр])/g) || []).length;
  return Math.max(1, n);
}

// Which language the lyrics are in (only to count syllables right): the most common short words,
// and letters only some languages use. '' when unsure.
const LANG_WORDS: Record<string, string> = {
  en: "the and you i me my your it to a in of is that i'm don't we all be on this what so can just know oh baby when now like never no with for are it's can't got get go want love yeah up down let's gonna wanna",
  de: 'ich und die der das du nicht ist ein eine mich mir dich dir wir es zu auf mit sich auch wie was so noch nur bin hab kein keine wenn aber sie er im den dem von für alles immer nie mein dein',
  fr: "je tu il elle le la les et un une des de du que qui pas ne mon ma mes ton ta tes est c'est moi toi nous vous dans pour sur avec plus comme mais j'ai oui suis",
  es: 'el la los las y que de en un una mi tu te me no es por con para lo se yo como más pero quiero si ya muy todo eres estoy del al',
  nl: 'ik je jij de het een en niet is dat van op mijn zijn we wij maar met voor ook als nog wat er dan mij me naar',
  sc: 'je i da ne se mi ti sam si sa na u za od to me te ja moj moja tvoj tvoja sve kad kao ali što šta nije bez samo mene tebe još ovo sad ni bi će',
};
const LANG_SETS = Object.fromEntries(Object.entries(LANG_WORDS).map(([k, v]) => [k, new Set(v.split(' '))]));
const LANG_MARKS: Record<string, RegExp> = { sc: /[čćžšđ]|[а-яёђјљњћџ]/g, de: /[äöüß]/g, fr: /[éèêàçùûœ]/g, es: /[ñ¿¡áíóú]/g, nl: /\bij|ij\b/g };
export function lyricsLang(lines: { text?: string }[]): string {
  const text = lines.map((l) => l.text || '').join(' ').toLowerCase().replace(/[’`]/g, "'");
  const words = text.match(/[\p{L}\p{N}_']+/gu) || [];
  if (!words.length) return '';
  const score: Record<string, number> = {};
  for (const [k, set] of Object.entries(LANG_SETS)) { let n = 0; for (const x of words) if (set.has(x)) n++; score[k] = n; }
  for (const [k, rx] of Object.entries(LANG_MARKS)) score[k] += 3 * (text.match(rx) || []).length;
  const best = Object.keys(score).reduce((a, b) => (score[b] > score[a] ? b : a));
  return score[best] >= Math.max(3, 0.08 * words.length) ? best : '';
}

// For lines with only line-level timing: spread the words over the time the line is
// likely being sung (not the whole gap until the next line), weighted by syllables.
// Singers usually breathe at a comma, so when the line has time to spare, part of that
// spare time is spent as a pause after each comma instead of stretching every word.
export const PAUSE_AFTER = /[,;:…!?.–—]["'’”)\]]*\s*$/;
// Pacing constants, checked in the wallpaper against 79 hand-timed songs, judged only while each
// line is really sung: the estimate lights the right word about 60% of the time, off by a third of a
// second on average. Comma pauses (pauseFrac, pauseMax) come from real LRCLIB timings: where one
// upload splits a line at its comma, the second part starts when it's really sung.
export const EST = {
  base: 0.25, basePause: 0.1, lastSpan: 0, pauseMin: 0.35, pauseFrac: 1.0, pauseMax: 0.8, holdLastFrac: 0.45, holdLastMax: 0.7,
  holdCommaFrac: 0.3, holdCommaMax: 0.25, dense: 3, rateQ: 0.25, rateMul: 0.98, stretch: 0, alpha: 1, fFirst: 0.85, fLast: 1, fShort: 0.8, fLastRoomy: 1.15, pauseTotal: 1.6,
  fElong: 1.6, fInterj: 1.6, fElongMax: 4, pauseRel: 0.35, gapRatio: 2.5, pauseRelGap: 0.15,
  localW: 3, localQ: 0.5, localMax: 3, localMin: 1.8,
};

// Words in parentheses are background vocals ("(oh, oh)" after a line, an echo in the middle of
// one): sung over the main words, not after them. Which words those are, in order.
// (Parentheses that open the line aren't counted: the line starts with them, so its timing is
// theirs, and they're sung in order with the rest - see leadingParens.)
export function backgroundFlags(parts: string[]): boolean[] {
  let depth = 0;
  const lead = leadingParens(parts);
  return parts.map((p, i) => {
    const w = p.trim();
    if (w.startsWith('(')) depth++;
    const inBg = depth > 0 && i >= lead;
    if (/\)[,.!?;:…"'’]*$/.test(w)) depth = Math.max(0, depth - 1);
    return inBg;
  });
}
// How many words the parentheses that open a line take ("(Oh, oh) I wanna..." -> 2); 0 if none.
export function leadingParens(parts: string[]): number {
  if (!parts.length || !parts[0].trim().startsWith('(')) return 0;
  let depth = 0;
  for (let i = 0; i < parts.length; i++) {
    const w = parts[i].trim();
    if (w.startsWith('(')) depth++;
    if (/\)[,.!?;:…"'’]*$/.test(w)) depth = Math.max(0, depth - 1);
    if (depth === 0) return i + 1;
  }
  return parts.length;
}
// Background parts that are only a small share of the line run over the main words. A line that's
// mostly in parentheses (call and response) is sung in order, highlight and all.
export function mostlyMain(bg: boolean[]): boolean {
  const n = bg.filter(Boolean).length;
  return n > 0 && n < bg.length / 2;
}

// rate = this song's own seconds per syllable (see songRate), so rap fills fast and ballads slowly.
export function estimateWords(text: string, t: number, end: number, rate = 0.26, lang = ''): Word[] | null {
  const parts = text.match(/\S+\s*/g);
  if (!parts || !parts.length) return null;
  const bg = backgroundFlags(parts);
  if (!mostlyMain(bg)) return estimateSung(parts, t, end, rate, lang);
  // The main words get the line as if the background weren't there; each background part runs
  // alongside them: one at the end of the line from the middle of the line on (that's where they
  // come in), one in the middle right after the words it echoes, one at the start with the start.
  const main = estimateSung(parts.filter((_, i) => !bg[i]), t, end, rate, lang);
  if (!main) return null;
  const mainEnd = main[main.length - 1].end as number, span = Math.max(0.3, mainEnd - t);
  const out: Word[] = []; let k = 0;
  for (let i = 0; i < parts.length;) {
    if (!bg[i]) { out.push(main[k++]); i++; continue; }
    let j = i; while (j < parts.length && bg[j]) j++;
    const seg = parts.slice(i, j), syl = seg.map((p) => Math.max(0.5, syllables(p, lang)));
    const prev = k > 0 ? main[k - 1] : null, last = j >= parts.length;
    let a: number, b: number;
    if (!prev) { a = t; b = t + Math.min(span, Math.max(0.6, syl.reduce((x, y) => x + y, 0) * rate)); }
    else if (last) { a = Math.min(t + span * 0.5, mainEnd - 0.4); b = mainEnd; }
    else { a = prev.end as number; b = Math.min(mainEnd, a + Math.max(0.5, syl.reduce((x, y) => x + y, 0) * rate)); }
    if (b - a < 0.3) b = a + 0.3;
    const tot = syl.reduce((x, y) => x + y, 0);
    let at = a;
    seg.forEach((p, q) => { const d = (b - a) * syl[q] / tot; out.push({ t: at, end: at + d, text: p, bg: true }); at += d; });
    i = j;
  }
  // A very short line: squeeze everything into it.
  const over = Math.max(...out.map((w) => w.end as number));
  if (over > end && end > t) { const f = (end - t) / (over - t); for (const w of out) { w.t = t + (w.t - t) * f; w.end = t + ((w.end as number) - t) * f; } }
  return out;
}

// Words written drawn out ("sooo", "yeahhh", "nooo"): sung several times longer than they're written
// (hand-timed songs: three in four such words, 3.8 times their share). Sounds like "oh", "yeah" are held
// a little longer too.
export const INTERJ = /^\W*(o+h+|o{2,}|a+h+|ye+a+h*|whoa|woah|e+h|ay+|ai+|m{2,}|hm+)\W*$/i;
export function drawnOut(p: string): number {
  let f = INTERJ.test(p) ? EST.fInterj : 1;
  for (const m of p.toLowerCase().matchAll(/(\p{L})\1{2,}/gu)) f *= 1 + EST.fElong * (m[0].length - 2);
  return Math.min(EST.fElongMax, f);
}

function estimateSung(parts: string[], t: number, end: number, rate: number, lang: string): Word[] {
  const breaks = parts.map((p, i) => i < parts.length - 1 && PAUSE_AFTER.test(p));
  const nb = breaks.filter(Boolean).length;
  const raw0 = parts.map((p) => syllables(p, lang));
  // (Drawn-out words count as more syllables: the line takes longer, not just that word.)
  const raw = raw0.map((n, i) => n * drawnOut(parts[i]));
  const rawTotal = raw.reduce((a, b) => a + b, 0);
  const avail = end - t - 0.15;
  // Dense lines (rap: 3+ syllables a second over the whole line) run straight through their commas.
  const dense = rawTotal / Math.max(0.5, avail) >= EST.dense;
  // Time to spare after the words (a pause follows the line): singers hold its last word longer.
  const roomy = avail > rawTotal * rate + EST.base + 0.6;
  // Each word's share of the line: its syllables (a long word isn't sung quite in proportion), short
  // little words ("the", "to", "i") quicker, the first word quicker, and the word that ends a phrase
  // (the line's last, or the one before a comma) held longer.
  const wt = raw.map((n, i) => {
    let x = Math.max(0.5, n) ** EST.alpha;
    if (raw0[i] === 1 && parts[i].replace(/[^\p{L}\p{N}_]/gu, '').length <= 3 && !INTERJ.test(parts[i])) x *= EST.fShort;
    if (i === 0) x *= EST.fFirst;
    if (i === parts.length - 1) x *= EST.fLast * (roomy ? EST.fLastRoomy : 1);
    else if (breaks[i] && !dense) x *= EST.fLast;
    return x;
  });
  const total = wt.reduce((a, b) => a + b, 0);
  const speech = Math.max(0.6, rawTotal * rate + EST.base + EST.lastSpan * rate);
  // Breaths at commas come out of the line's spare time at the song's plain pace.
  // (Not the silence after the line: before a long break the next line is far away, and that time
  // isn't the singer's to spend at the commas.)
  const need = rawTotal * rate;
  const spare = Math.min(avail - Math.max(0.6, need + EST.basePause), (avail > EST.gapRatio * need ? EST.pauseRelGap : EST.pauseRel) * need);
  // (At most 1.6 s in all: a line with four commas doesn't stop at each for most of a second.)
  const pause = nb && !dense && spare > EST.pauseMin ? Math.min(EST.pauseMax, spare * EST.pauseFrac / nb, EST.pauseTotal / nb) : 0;
  // The pace already comes from the song itself, so only a little stretch; time left over is a
  // pause after the line (no highlight running through silence).
  const room = avail - pause * nb;
  const sing = Math.max(0.3, Math.min(room, speech + EST.stretch * Math.max(0, room - speech)));
  // Singers hold the last word of a line (and the word before a comma) a little longer.
  const left = Math.max(0, room - sing);
  const holdLast = dense ? 0 : Math.min(EST.holdLastMax, left * EST.holdLastFrac);
  // (Before a long break the time left over is that break, not time to hold the word before a comma.)
  const leftComma = avail > EST.gapRatio * need ? Math.min(left - holdLast, EST.pauseRelGap * need) : left - holdLast;
  const holdComma = dense || !nb ? 0 : Math.min(EST.holdCommaMax, leftComma * EST.holdCommaFrac / nb);
  let at = t;
  const out: Word[] = parts.map((p, i) => {
    let d = sing * wt[i] / total;
    if (i === parts.length - 1) d += holdLast; else if (breaks[i]) d += holdComma;
    const w = { t: at, end: at + d, text: p };
    at += d + (breaks[i] ? pause : 0);
    return w;
  });
  // A line shorter than the shortest fill (a fraction of a second): squeeze the fill into it.
  const last = out[out.length - 1].end as number;
  if (last > end && end > t) { const f = (end - t) / (last - t); for (const w of out) { w.t = t + (w.t - t) * f; w.end = t + ((w.end as number) - t) * f; } }
  return out;
}

// How fast this song is sung: seconds per syllable, from lines that follow each other closely
// (a lower quantile, so lines followed by a pause don't count as "slow").
export function songRate(lines: { t: number; text: string }[], lang = lyricsLang(lines)): number {
  const r: number[] = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    const l = lines[i], n = lines[i + 1];
    if (!l.text || !n.text) continue;
    const syl = (l.text.match(/\S+/g) || []).reduce((a, w) => a + syllables(w, lang), 0);
    const dt = n.t - l.t;
    if (syl >= 4 && dt > 0.4 && dt < 12) r.push(dt / syl);
  }
  if (r.length < 6) return 0.26;
  r.sort((a, b) => a - b);
  return Math.min(0.45, Math.max(0.13, r[Math.floor(r.length * EST.rateQ)] * EST.rateMul));
}
