/* Word timing made here, by tapping along (see the view's timing mode), kept as a file with no lyrics
   in it: only when each word of each line starts, tied to the LRCLIB upload whose text was timed.
   The words come from that upload whenever the timing is shown, so the file can be kept or shared
   without the lyrics. It looks like this (times in seconds):

     telnes timing 1
     song: Paper Boats
     artist: Demo Band
     length: 100.00
     text: lrclib 123456
     check: 9f2c1a3b
     L1 12.40 12.71 12.95 13.30 | 14.10
     L2 -
     L3 15.02 15.40

   One "L" line per line of the upload's text, in order, with one time per word (words are what's
   between spaces). "| 14.10": where the line goes quiet, when that was marked. "-": a line that
   isn't sung (a "[Chorus]" heading, say), left out. "check" tells a changed text apart: the timing
   is still used when every line has as many words as before, and not otherwise. */
import { parseLyricsfile } from './parse.ts';
import { toLyricsfile } from './unison.ts';
import type { Line, LrcRecord } from './types.ts';

export const TIMING_FIRST_LINE = 'telnes timing 1';
const HOLD_MAX_S = 4; // a line's last word, with no end marked, lasts until the next line, at most this long

export interface OwnTiming {
  song: string;
  artist: string;
  length: number;
  /** The LRCLIB upload whose text was timed. */
  lrclib: number;
  check: string;
  /** Per line of that text: each word's start (seconds), and where it goes quiet; null: not sung. */
  lines: ({ starts: number[]; end: number | null } | null)[];
}

/** The upload's text as lines (no timestamps, no empty lines): what a timing numbers. */
export function textLines(r: LrcRecord): string[] {
  let src: string[] = [];
  // (Time tags go, and lines of only a tag like [ar:Artist]; a heading like [Chorus] is text.)
  if (r.syncedLyrics) src = r.syncedLyrics.split(/\r?\n/).filter((l) => !/^\s*\[[a-z#]+:[^\]]*\]\s*$/i.test(l))
    .map((l) => l.replace(/^(\s*\[\d+:\d+(?:[.:]\d+)?\])+/, '').replace(/<\d+:\d+(?:[.:]\d+)?>/g, ''));
  else if (r.plainLyrics) src = r.plainLyrics.split(/\r?\n/);
  else if (r.lyricsfile) {
    try { const lf = parseLyricsfile(r.lyricsfile); src = lf ? lf.lines.map((l) => l.text) : []; } catch { src = []; }
  }
  return src.map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
}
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

export function formatTiming(f: OwnTiming): string {
  const out = [TIMING_FIRST_LINE, 'song: ' + oneLine(f.song), 'artist: ' + oneLine(f.artist), 'length: ' + sec(f.length),
    'text: lrclib ' + f.lrclib, 'check: ' + f.check];
  f.lines.forEach((l, i) => out.push(`L${i + 1} ` + (l ? l.starts.map(sec).join(' ') + (l.end != null ? ' | ' + sec(l.end) : '') : '-')));
  return out.join('\n') + '\n';
}

/** A timing file, or null when it isn't one (or doesn't make sense: times going backwards). */
export function parseTiming(text: string): OwnTiming | null {
  const rows = String(text || '').split(/\r?\n/).map((r) => r.trim()).filter(Boolean);
  if (rows[0] !== TIMING_FIRST_LINE) return null;
  const head: Record<string, string> = {};
  const lines: OwnTiming['lines'] = [];
  for (const row of rows.slice(1)) {
    const m = row.match(/^L(\d+)\s+(.*)$/);
    if (!m) { const h = row.match(/^(\w+):\s*(.*)$/); if (h) head[h[1]] = h[2]; continue; }
    if (Number(m[1]) !== lines.length + 1) return null;
    if (m[2] === '-') { lines.push(null); continue; }
    const [a, b] = m[2].split('|');
    const starts = a.trim().split(/\s+/).map(Number);
    const end = b != null && b.trim() ? Number(b) : null;
    if (!starts.length || starts.some((t) => !Number.isFinite(t) || t < 0) || (end != null && !Number.isFinite(end))) return null;
    lines.push({ starts, end });
  }
  const id = Number((head.text || '').match(/^lrclib (\d{1,12})$/)?.[1]);
  if (!(id > 0) || !/^[0-9a-f]{8}$/.test(head.check || '') || !lines.length) return null;
  const all = lines.flatMap((l) => (l ? l.starts : []));
  if (all.some((t, i) => i > 0 && t < all[i - 1])) return null;
  return { song: head.song || '', artist: head.artist || '', length: Number(head.length) || 0, lrclib: id, check: head.check, lines };
}

/** The upload's words with this timing, as a record shown like any other; null when they don't fit. */
export function applyTiming(r: LrcRecord, f: OwnTiming): LrcRecord | null {
  const text = textLines(r);
  if (text.length !== f.lines.length) return null;
  if (textCheck(text) !== f.check && text.some((l, i) => f.lines[i] && wordsOf(l).length !== f.lines[i]!.starts.length)) return null;
  const firstOf = (i: number) => { for (let k = i; k < f.lines.length; k++) if (f.lines[k]) return f.lines[k]!.starts[0]; return null; };
  const out: Line[] = [];
  text.forEach((l, i) => {
    const lt = f.lines[i];
    if (!lt) return;
    const ws = wordsOf(l);
    if (ws.length !== lt.starts.length) return; // (only when the text changed: that line is left out)
    const next = firstOf(i + 1);
    const end = lt.end != null ? lt.end : Math.min(next != null ? next : Infinity, lt.starts[lt.starts.length - 1] + HOLD_MAX_S);
    const words = ws.map((w, j) => ({ t: lt.starts[j], end: j + 1 < ws.length ? lt.starts[j + 1] : Math.max(end, lt.starts[j] + 0.1), text: w }));
    // (No space after a line's last word.)
    words[words.length - 1].text = words[words.length - 1].text.trimEnd();
    out.push({ t: lt.starts[0], end: words[words.length - 1].end, text: l, words });
  });
  if (!out.length) return null;
  return {
    id: 'mine:' + f.lrclib, trackName: r.trackName, artistName: r.artistName, albumName: r.albumName,
    duration: r.duration, instrumental: false, syncedLyrics: null, plainLyrics: null,
    lyricsfile: toLyricsfile(out), hasWordSync: true, mine: f.lrclib,
  };
}
