/* LRC and Lyricsfile parsing, and translations included in the lyrics. */
import { load, CORE_SCHEMA } from 'js-yaml';
import { cleanText, norm } from './text.ts';
import type { Line, LrcRecord, Word } from './types.ts';

export function parseLRC(src: string): Line[] {
  let offset = 0;
  const out: Line[] = [];
  const tsRe = /\[(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  for (const raw of String(src).split(/\r?\n/)) {
    const off = raw.match(/^\[offset:\s*([+-]?\d+)\s*\]/i);
    if (off) { offset = parseInt(off[1], 10) / 1000; continue; }
    const stamps: number[] = [];
    let m: RegExpExecArray | null, last = 0;
    tsRe.lastIndex = 0;
    while ((m = tsRe.exec(raw)) && m.index === last) {
      const frac = m[3] ? parseInt(m[3].padEnd(3, '0'), 10) / 1000 : 0;
      stamps.push(parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + frac);
      last = tsRe.lastIndex;
    }
    if (!stamps.length) continue;
    let body = raw.slice(last);
    // Enhanced LRC word tags: <mm:ss.xx>word
    let words: Word[] | null = null;
    const wRe = /<(\d+):(\d{1,2})(?:[.:](\d{1,3}))?>([^<]*)/g;
    if (/<\d+:\d{1,2}/.test(body)) {
      words = [];
      let wm: RegExpExecArray | null;
      while ((wm = wRe.exec(body))) {
        const frac = wm[3] ? parseInt(wm[3].padEnd(3, '0'), 10) / 1000 : 0;
        const t = parseInt(wm[1], 10) * 60 + parseInt(wm[2], 10) + frac;
        if (wm[4] !== '') words.push({ t, text: wm[4] });
      }
      const ws = words.map((w) => ({ t: w.t as number | null, end: null as number | null, text: w.text }));
      bgWords(ws);
      words = ws.map((w) => ({ t: w.t as number, ...(w.end != null ? { end: w.end } : {}), text: w.text }));
      body = words.map((w) => w.text).join('');
      if (!words.length) words = null;
    } else body = bgMarks(body);
    for (const t of stamps) out.push({ t: t - offset, text: cleanText(body), words: stamps.length === 1 ? words : null });
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

export interface Lyricsfile {
  instrumental?: boolean;
  lines: Line[];
  plain: string | null;
}

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x);

/* "[bg:(Throne, throne)]", "[bg: oh]": Unison's (Apple Music's) mark for backing vocals inside a line. They become
   the words in round brackets, as backing vocals are written everywhere else; the mark itself was shown as text
   ("claim our throne [bg:]", Rise Up by TheFatRat, 2026-12-11). */
export function bgMarks(text: string): string {
  return text.replace(/\s*\[bg:\s*([^\]]*)\]/gi, (_m, inner: string) => {
    const t = inner.trim();
    return t ? ' ' + (/^\(.*\)$/.test(t) ? t : '(' + t + ')') : '';
  });
}
/** The same for timed words: " [bg:" and "]" may be words of their own, or stuck to the first and last ones. */
function bgWords(ws: { t: number | null; end: number | null; text: string }[]): void {
  let open = -1;
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i];
    if (open < 0 && /\[bg:/i.test(w.text)) { open = i; w.text = w.text.replace(/\[bg:\s*/i, ''); }
    if (open < 0 || !/\]\s*$/.test(w.text)) continue;
    w.text = w.text.replace(/\]\s*$/, '');
    const span = ws.slice(open, i + 1).filter((x) => /\S/.test(x.text));
    if (span.length && !/^\s*\(/.test(span[0].text)) {
      span[0].text = span[0].text.replace(/^(\s*)/, '$1(');
      const last = span[span.length - 1];
      last.text = last.text.replace(/(\s*)$/, ')$1');
    }
    open = -1;
  }
  // Marks that were words of their own are left empty: their space goes to the word before; the closing one's
  // time ends the word before it.
  for (let i = ws.length - 1; i >= 0; i--) {
    if (/\S/.test(ws[i].text)) continue;
    const prev = ws[i - 1];
    if (prev) {
      if (ws[i].text && !/\s$/.test(prev.text)) prev.text += ' ';
      if (prev.end == null && ws[i].t != null && !ws[i].text) prev.end = ws[i].t;
    }
    ws.splice(i, 1);
  }
}

// A word's later syllables, as toLyricsfile keeps them (a timing made here; no upload has them).
const sylOf = (x: unknown, offset: number): Pick<Word, 'syl'> =>
  Array.isArray(x) && x.length > 0 && x.every((p) => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number' && Number.isFinite(n)))
    ? { syl: (x as [number, number][]).map(([at, t]) => [at, t / 1000 - offset]) } : {};

// LRCLIB's Lyricsfile (YAML): lines with start_ms / end_ms, optionally words with their own times.
// (Read with the core schema only: an upload is anyone's text, and needs no YAML extras.)
export function parseLyricsfile(yamlText: string): Lyricsfile | null {
  const doc = /^\s*\{/.test(yamlText) ? JSON.parse(yamlText) : load(yamlText, { schema: CORE_SCHEMA }); // (Unison's lyrics are kept as JSON)
  if (!isObj(doc)) return null;
  const meta = isObj(doc.metadata) ? doc.metadata : {};
  if (meta.instrumental) return { instrumental: true, lines: [], plain: null };
  const offset = (Number(meta.offset_ms) || 0) / 1000;
  const lines = Array.isArray(doc.lines) ? doc.lines : [];
  const out: Line[] = [];
  for (const ln of lines) {
    if (!isObj(ln) || typeof ln.start_ms !== 'number') continue;
    const t = ln.start_ms / 1000 - offset;
    const end = typeof ln.end_ms === 'number' ? ln.end_ms / 1000 - offset : null;
    let words: Word[] | null = null;
    const lw = Array.isArray(ln.words) ? (ln.words as unknown[]).filter((w): w is Obj => isObj(w) && w.text != null) : [];
    const timed = lw.filter((w) => typeof w.start_ms === 'number').length;
    if (lw.length && timed >= Math.ceil(lw.length / 2)) {
      const ws = lw.map((w) => ({
        t: typeof w.start_ms === 'number' ? w.start_ms / 1000 - offset : null,
        end: typeof w.end_ms === 'number' ? w.end_ms / 1000 - offset : null,
        text: String(w.text),
        ...sylOf(w.syl, offset),
      }));
      bgWords(ws);
      // Fill words without a start time by spacing them between known neighbours.
      for (let i = 0; i < ws.length; i++) {
        if (ws[i].t != null) continue;
        let j = i; while (j < ws.length && ws[j].t == null) j++;
        const a = i > 0 ? (ws[i - 1].end ?? ws[i - 1].t as number) : t;
        const b = j < ws.length ? ws[j].t as number : (end ?? a + 0.4 * (j - i + 1));
        for (let k = i; k < j; k++) ws[k].t = a + (b - a) * (k - i + 1) / (j - i + 1);
        i = j - 1;
      }
      words = ws as Word[];
    }
    const text = words ? cleanText(words.map((w) => w.text).join('')) : cleanText(bgMarks(String(ln.text ?? '')));
    out.push({ t, end, text, words, ...(typeof ln.agent === 'string' && /^v\d{1,4}$/.test(ln.agent) ? { agent: ln.agent } : {}) });
  }
  out.sort((a, b) => a.t - b.t);
  const plain = typeof doc.plain === 'string' ? doc.plain : null;
  return { lines: out, plain };
}

/* Some LRCLIB entries include a translation, either as "(original) / (translation)"
   on every line, or as a second line with the same timestamp. Split those so only the
   sung part is highlighted and the translation is shown small underneath. */
const PAIR_PAREN = /^\((.+)\)\s*[\/|]\s*\((.+)\)$/;
const PAIR_PLAIN = /^(.+?)\s+[\/|]\s+(.+)$/;
const PAIR_CARET = /^(.+?)\s*\^\s*(.+)$/; // "original^translation"

export function splitTranslations<T extends { text: string; tr?: string; t?: number; words?: Word[] | null }>(lines: T[], timed: boolean): T[] {
  let out = lines.slice();
  if (timed) {
    // Original + translation sharing one timestamp. A line with its own word timing is never a translation:
    // two such lines starting together are two sung lines (2026-12-11, Stereo Hearts on Better Lyrics: two
    // lines 0.007 s apart, one shown small under the other as its translation). Both are sung at once
    // there (an ad-lib over the chorus), so both stay as they are, each lit by its own words' times.
    const wordTimed = (l: T | undefined) => !!(l && l.words && l.words.some((w) => w.text.trim()));
    const merged: T[] = [];
    for (let i = 0; i < out.length; i++) {
      const a = out[i], b = out[i + 1];
      if (b && a.text && b.text && !wordTimed(b) && Math.abs((b.t as number) - (a.t as number)) < 0.02 && norm(a.text) !== norm(b.text)) {
        merged.push({ ...a, tr: b.text }); i++;
      } else merged.push(a);
    }
    out = merged;
  }
  const text = out.filter((l) => l.text && !l.tr);
  if (text.length < 4) return out;
  for (const re of [PAIR_PAREN, PAIR_PLAIN, PAIR_CARET]) {
    const hits = text.filter((l) => re.test(l.text)).length;
    if (hits / text.length < 0.6) continue;
    return out.map((l) => {
      const m = l.text && !l.tr && l.text.match(re);
      if (!m) return l;
      // Word timing (if any) covered both halves, so it no longer applies; the fill is estimated instead.
      return { ...l, text: cleanText(m[1]), tr: cleanText(m[2]), words: null };
    });
  }
  return out;
}

// Translations another upload of the song includes, for the lines of the one shown (see findAlternatives).
export function borrowedTr(lines: Line[], r: LrcRecord | null): Line[] {
  if (!r || !r.trs || lines.some((l) => l.tr)) return lines;
  const trs = r.trs;
  return lines.map((l) => (l.text && trs[norm(l.text)] ? { ...l, tr: trs[norm(l.text)] } : l));
}
