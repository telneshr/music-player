/* Word timing made here (see the view's timing mode), kept as a file with no lyrics in it: only when
   words start and end, tied to the LRCLIB upload whose text was timed. The words come from that
   upload whenever the timing is shown, so the file can be kept or shared without the lyrics. It
   looks like this (times in seconds):

     telnes timing 2
     song: Paper Boats
     artist: Demo Band
     length: 100.00
     text: lrclib 123456
     check: 9f2c1a3b
     L1 12.40-12.71 12.71 ~ 13.30-14.10
     L2 -
     L3 15.02-15.40 15.40-16.00

   One "L" line per line of the upload's text, in order, with one entry per word (words are what's
   between spaces): "start-end", "start" (no end marked) or "~" (not timed). "-": no word of that
   line timed. Words not timed are spread out between the ones that are, and a line with none keeps
   the upload's line timing. "check" tells a changed text apart: the timing is still used when every
   line has as many words as before, and not otherwise. "made: ai" (after "check") marks a timing the
   AI on this PC made (see the app's AiTiming): it only stands in for LRCLIB's lyrics, and never for a
   timing done by hand. "hand: 3 7" (after "made: ai") lists lines of it fixed by hand since: the AI
   keeps them as they are unless they're marked as timed wrong. "S3 2:4=13.52" (after the "L" lines): the
   second word of line 3 is timed by syllable, the next one starting at its 4th character (from 0) at 13.52
   (more of them after commas; the AI's, for long words, and for each character of Chinese or Japanese, where a
   "word" is all that stands between two spaces: see units.ts). Copies of telnes from before leave those rows out,
   and telnes.de isn't sent them. Files from before ("telnes timing 1": a start
   per word and "| end" for the line) are still read. */
import { parseLyricsfile } from './parse.ts';
import { toLyricsfile } from './unison.ts';
import type { Line, LrcRecord, Word } from './types.ts';
import type { SyllableStart } from './syllable.ts';

export const TIMING_FIRST_LINE = 'telnes timing 2';
const OLD_FIRST_LINE = 'telnes timing 1';
const HOLD_MAX_S = 4; // a line's last word, with no end marked, lasts until the next line, at most this long
const STEP_S = 0.3; // words not timed, with nothing to spread them between, this far apart

/** (syl: where its later syllables start, for a word timed by syllable.) */
export interface WordTime { t: number | null; end: number | null; syl?: SyllableStart[] }
export interface OwnTiming {
  song: string;
  artist: string;
  length: number;
  /** The LRCLIB upload whose text was timed. */
  lrclib: number;
  check: string;
  /** Made by the AI here (not by hand). */
  made?: 'ai';
  /** Of a timing the AI made: lines (from 0) fixed by hand since, which it leaves as they are. */
  hand?: number[];
  /** Per line of that text: each word's start and end (seconds, or null when not marked); null: none timed. */
  lines: (WordTime[] | null)[];
}

// The upload's lines (no timestamps, no empty lines), each with when it starts if the upload says.
function linesOf(r: LrcRecord): { text: string; t: number | null }[] {
  let src: { text: string; t: number | null }[] = [];
  // (Time tags go, and lines of only a tag like [ar:Artist]; a heading like [Chorus] is text.)
  if (r.syncedLyrics) {
    src = r.syncedLyrics.split(/\r?\n/).filter((l) => !/^\s*\[[a-z#]+:[^\]]*\]\s*$/i.test(l)).map((l) => {
      const m = l.match(/^\s*\[(\d+):(\d+(?:[.:]\d+)?)\]/);
      const t = m ? Number(m[1]) * 60 + Number(m[2].replace(':', '.')) : null;
      return { text: l.replace(/^(\s*\[\d+:\d+(?:[.:]\d+)?\])+/, '').replace(/<\d+:\d+(?:[.:]\d+)?>/g, ''), t: Number.isFinite(t) ? t : null };
    });
  } else if (r.plainLyrics) src = r.plainLyrics.split(/\r?\n/).map((text) => ({ text, t: null }));
  else if (r.lyricsfile) {
    try { const lf = parseLyricsfile(r.lyricsfile); src = lf ? lf.lines.map((l) => ({ text: l.text, t: null })) : []; } catch { src = []; }
  }
  return src.map((l) => ({ text: l.text.replace(/\s+/g, ' ').trim(), t: l.t })).filter((l) => l.text);
}
/** The upload's text as lines (no timestamps, no empty lines): what a timing numbers. */
export const textLines = (r: LrcRecord): string[] => linesOf(r).map((l) => l.text);
/** When each of those lines starts, where the upload is timed by line (null where it isn't). */
export const textLineTimes = (r: LrcRecord): (number | null)[] => linesOf(r).map((l) => l.t);
/** A line's words, each with the space after it. */
export const wordsOf = (line: string): string[] => line.match(/\S+\s*/g) || [];

/** A short fingerprint of the text (FNV-1a): tells whether the upload's text has changed. */
export function textCheck(lines: string[]): string {
  let h = 0x811c9dc5;
  for (const ch of lines.join('\n').normalize('NFC')) { h ^= ch.codePointAt(0)!; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

const sec = (t: number) => (Math.round(t * 100) / 100).toFixed(2);
const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();
const timed = (l: WordTime[] | null | undefined) => !!l && l.some((w) => w.t != null);

export function formatTiming(f: OwnTiming): string {
  const out = [TIMING_FIRST_LINE, 'song: ' + oneLine(f.song), 'artist: ' + oneLine(f.artist), 'length: ' + sec(f.length),
    'text: lrclib ' + f.lrclib, 'check: ' + f.check, ...(f.made === 'ai' ? ['made: ai'] : []),
    ...(f.made === 'ai' && f.hand && f.hand.length ? ['hand: ' + [...new Set(f.hand)].sort((a, b) => a - b).map((i) => i + 1).join(' ')] : [])];
  f.lines.forEach((l, i) => out.push(`L${i + 1} ` + (timed(l) ? l!.map((w) => (w.t == null ? '~' : sec(w.t) + (w.end != null ? '-' + sec(w.end) : ''))).join(' ') : '-')));
  f.lines.forEach((l, i) => {
    const s = (l || []).flatMap((w, j) => (w.t != null && w.syl && w.syl.length ? [`${j + 1}:${w.syl.map(([at, t]) => at + '=' + sec(t)).join(',')}`] : []));
    if (s.length) out.push(`S${i + 1} ` + s.join(' '));
  });
  return out.join('\n') + '\n';
}
/** A timing file without its syllables, as telnes.de takes it. */
export const withoutSyllables = (file: string): string => file.replace(/^S\d+ .*(?:\r?\n|$)/gm, '');

const num = (s: string) => (/^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN);

/** A timing file, or null when it isn't one (or doesn't make sense: a word ending before it starts). Times
 *  may go back: words in brackets are sung over the others (they may start before words ahead of them), and
 *  a line's words may go on after the next line starts, or a line be timed before the one above it while
 *  it's being fixed (lines show in the order they start). */
export function parseTiming(text: string): OwnTiming | null {
  const rows = String(text || '').split(/\r?\n/).map((r) => r.trim()).filter(Boolean);
  const old = rows[0] === OLD_FIRST_LINE;
  if (rows[0] !== TIMING_FIRST_LINE && !old) return null;
  const head: Record<string, string> = {};
  const lines: OwnTiming['lines'] = [], syls: [number, string][] = [];
  for (const row of rows.slice(1)) {
    const s = row.match(/^S(\d+)\s+(.*)$/);
    if (s) { syls.push([Number(s[1]) - 1, s[2]]); continue; }
    const m = row.match(/^L(\d+)\s+(.*)$/);
    if (!m) { const h = row.match(/^(\w+):\s*(.*)$/); if (h) head[h[1]] = h[2]; continue; }
    if (Number(m[1]) !== lines.length + 1) return null;
    if (m[2] === '-') { lines.push(null); continue; }
    let words: WordTime[];
    if (old) {
      // "starts | line end": each word lasts until the next one starts.
      const [a, b] = m[2].split('|');
      const starts = a.trim().split(/\s+/).map(num);
      const end = b != null && b.trim() ? num(b.trim()) : null;
      if (end != null && !Number.isFinite(end)) return null;
      words = starts.map((t, j) => ({ t, end: j + 1 < starts.length ? starts[j + 1] : end }));
    } else {
      words = m[2].split(/\s+/).map((p) => {
        if (p === '~') return { t: null, end: null };
        const [a, b] = p.split('-');
        return { t: num(a), end: b != null ? num(b) : null };
      });
    }
    if (!words.length || words.some((w) => (w.t != null && !Number.isFinite(w.t)) || (w.end != null && !(Number.isFinite(w.end) && w.t != null && w.end > w.t)))) return null;
    lines.push(words);
  }
  // (Syllables that make no sense are left out: the word is still timed.)
  for (const [i, row] of syls) for (const part of row.split(/\s+/)) {
    const m = part.match(/^(\d+):((?:\d+=\d+(?:\.\d+)?)(?:,\d+=\d+(?:\.\d+)?)*)$/), w = m ? lines[i]?.[Number(m[1]) - 1] : null;
    if (!m || !w || w.t == null) continue;
    const syl = m[2].split(',').map((p): SyllableStart => { const [at, t] = p.split('='); return [Number(at), Number(t)]; });
    if (syl.every(([at, t], k) => at > (k ? syl[k - 1][0] : 0) && t > (k ? syl[k - 1][1] : w.t!))) w.syl = syl;
  }
  const id = Number((head.text || '').match(/^lrclib (\d{1,12})$/)?.[1]);
  if (!(id > 0) || !/^[0-9a-f]{8}$/.test(head.check || '') || !lines.length) return null;
  const hand = head.made === 'ai' && head.hand ? head.hand.split(/\s+/).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= lines.length).map((n) => n - 1) : [];
  return { song: head.song || '', artist: head.artist || '', length: Number(head.length) || 0, lrclib: id, check: head.check, ...(head.made === 'ai' ? { made: 'ai' as const } : {}), ...(hand.length ? { hand } : {}), lines };
}

/** The words timed here, with those left untimed spread out between the ones that are. */
export function fillLine(ws: WordTime[], lineStart: number | null, nextStart: number | null): { t: number; end: number }[] | null {
  const known = ws.map((w, j) => (w.t != null ? j : -1)).filter((j) => j >= 0);
  if (!known.length) return null;
  const t: number[] = ws.map((w) => (w.t == null ? NaN : w.t));
  // Before the first timed word: from the line's own start (when it's earlier), else a step apart.
  const k0 = known[0];
  if (k0 > 0) {
    const from = lineStart != null && lineStart < t[k0] - 0.05 * k0 ? lineStart : t[k0] - STEP_S * k0;
    for (let j = 0; j < k0; j++) t[j] = Math.max(0, from + ((t[k0] - from) * j) / k0);
  }
  // Between two timed words: evenly.
  for (let a = 0; a < known.length - 1; a++) {
    const i = known[a], k = known[a + 1];
    for (let j = i + 1; j < k; j++) t[j] = t[i] + ((t[k] - t[i]) * (j - i)) / (k - i);
  }
  // After the last: up to its end mark, or the next line (a few seconds at most).
  const kl = known[known.length - 1], n = ws.length;
  const lastEnd = ws[n - 1].end;
  const limit = Math.min(nextStart != null ? nextStart : Infinity, t[kl] + HOLD_MAX_S);
  if (kl < n - 1) {
    const to = lastEnd != null && lastEnd > t[kl] ? lastEnd : Number.isFinite(limit) && limit > t[kl] + 0.2 * (n - kl) ? limit : t[kl] + STEP_S * (n - kl);
    for (let j = kl + 1; j < n; j++) t[j] = t[kl] + ((to - t[kl]) * (j - kl)) / (n - kl);
  }
  return t.map((s, j) => {
    const mark = ws[j].end;
    // (Up to the next word that starts after it: words in brackets, sung over the others, may start sooner.)
    let next = Number.isFinite(limit) ? limit : s + HOLD_MAX_S;
    for (let k = j + 1; k < n; k++) if (t[k] > s) { next = t[k]; break; }
    const end = mark != null && mark > s ? mark : next;
    return { t: s, end: Math.max(end, s + 0.1) };
  });
}

/** The upload's words with this timing, as a record shown like any other; null when they don't fit. */
export function applyTiming(r: LrcRecord, f: OwnTiming): LrcRecord | null {
  const text = textLines(r), times = textLineTimes(r);
  if (text.length !== f.lines.length) return null;
  const sameText = textCheck(text) === f.check;
  if (!sameText && text.some((l, i) => f.lines[i] && wordsOf(l).length !== f.lines[i]!.length)) return null;
  // Where a line starts: its first timed word, else the upload's line timing.
  const startOf = (i: number) => { const l = f.lines[i]; const w = l && l.find((x) => x.t != null); return w ? w.t! : times[i]; };
  const nextOf = (i: number) => { for (let k = i + 1; k < text.length; k++) { const s = startOf(k); if (s != null) return s; } return null; };
  const out: Line[] = [];
  let anyWords = false;
  // A line with no time at all (lyrics not timed by line, and no word of it timed): placed evenly
  // between the lines around it, so it still shows (lit as a whole).
  const guess: (number | null)[] = text.map((_, i) => startOf(i) ?? null);
  for (let a = 0; a < text.length; a++) {
    if (guess[a] != null) continue;
    let b = a;
    while (b + 1 < text.length && guess[b + 1] == null) b++;
    const n = b - a + 1, prevLine = a > 0 ? f.lines[a - 1] : null;
    const prevEnd = prevLine ? prevLine.reduce((m, w) => Math.max(m, w.end ?? w.t ?? -1), -1) : -1;
    const next = b + 1 < text.length ? guess[b + 1]! : null;
    let from = a > 0 ? Math.max(guess[a - 1]! + 0.5, prevEnd) : next != null ? Math.max(0, next - 2 * n) : 0;
    const to = next != null ? next : from + 2 * n;
    if (from > to) from = to;
    for (let i = a; i <= b; i++) guess[i] = Math.round((from + ((to - from) * (i - a)) / n) * 100) / 100;
    a = b;
  }
  text.forEach((l, i) => {
    const lt = f.lines[i], ws = wordsOf(l);
    const filled = timed(lt) && lt!.length === ws.length ? fillLine(lt!, times[i], nextOf(i)) : null;
    if (!filled) {
      // No word timed here: the upload's line timing, or a guess.
      const t = times[i] ?? guess[i];
      if (t != null) out.push({ t, text: l, words: null });
      return;
    }
    anyWords = true;
    const words: Word[] = ws.map((w, j) => ({ t: filled[j].t, end: filled[j].end, text: w, ...(sameText && lt![j].syl ? { syl: lt![j].syl } : {}) }));
    // (No space after a line's last word.)
    words[words.length - 1].text = words[words.length - 1].text.trimEnd();
    out.push({ t: words[0].t, end: words[words.length - 1].end, text: l, words });
  });
  if (!anyWords) return null;
  out.sort((a, b) => a.t - b.t);
  return {
    id: 'mine:' + f.lrclib, trackName: r.trackName, artistName: r.artistName, albumName: r.albumName,
    duration: r.duration, instrumental: false, syncedLyrics: null, plainLyrics: null,
    lyricsfile: toLyricsfile(out), hasWordSync: true, mine: f.lrclib,
  };
}
