/* Subtitles a person wrote for a song's video, used as the translation of its lyrics. The video's
   timing can differ from the song's (an intro, a longer ending), so the subtitles are first moved to
   where they fit the sung lines best, and only used when most of them then fall on a line. */

/** One subtitle: shown from t to end (seconds, the video's clock). A line break may split it in two. */
export interface Cue { t: number; end: number; text: string }

/** Where the subtitles fit: moved by `offset` seconds, and the translation for each item ('' for none). */
export interface SubsFit { offset: number; tr: string[] }

type Span = { t: number; end?: number; gap?: boolean; text?: string };

const RANGE = 45;   // how far the video can run ahead of or behind the song (seconds)
const STEP = 0.1;
const MIN_FIT = 0.55;   // of the subtitles' time, at least this much must fall on sung lines
const MIN_PLACED = 0.6; // and this share of them must land on a line

export function alignSubs(items: Span[], cues: Cue[]): SubsFit | null {
  const lines = items
    .map((it, i) => ({ i, t: it.t, end: Math.max(it.end ?? it.t, it.t + 0.4) }))
    .filter((l) => !items[l.i].gap && !!items[l.i].text);
  const cs = cues.filter((c) => c && c.text && c.text.trim() && c.end > c.t).sort((a, b) => a.t - b.t);
  if (lines.length < 3 || cs.length < 3) return null;
  const total = cs.reduce((s, c) => s + (c.end - c.t), 0);
  const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

  // How much of the subtitles' time falls on sung lines, with them moved by d.
  const score = (d: number) => {
    let s = 0;
    for (const c of cs) {
      const t0 = c.t + d, t1 = c.end + d;
      // A subtitle over two lines counts for all the time it's on either.
      let on = 0;
      for (const l of lines) { if (l.t >= t1) break; on += overlap(t0, t1, l.t, l.end); }
      s += Math.min(c.end - c.t, on);
    }
    return s;
  };
  let bestD = 0, bestS = -1;
  for (let k = -RANGE / STEP; k <= RANGE / STEP; k++) {
    const d = Math.round(k) * STEP;
    // Nearer is better when two places fit about as well (a chorus repeats).
    const s = score(d) - Math.abs(d) * total * 0.0005;
    if (s > bestS) { bestS = s; bestD = d; }
  }
  if (score(bestD) < total * MIN_FIT) return null;

  const tr: string[][] = items.map(() => []);
  let placed = 0;
  for (const c of cs) {
    const t0 = c.t + bestD, t1 = c.end + bestD, dur = c.end - c.t;
    const on = lines.map((l) => ({ l, o: overlap(t0, t1, l.t, l.end) })).filter((x) => x.o > 0);
    if (!on.length) continue;
    const parts = c.text.split(/\n+/).map((p) => p.trim()).filter(Boolean);
    const big = on.filter((x) => x.o >= dur * 0.25);
    if (parts.length >= 2 && big.length === parts.length) {
      // Two lines sung while one two-line subtitle shows: one half for each.
      big.forEach((x, j) => tr[x.l.i].push(parts[j]));
      placed++;
      continue;
    }
    const top = on.reduce((a, b) => (b.o > a.o ? b : a));
    if (top.o < Math.min(0.3, dur * 0.3)) continue;
    tr[top.l.i].push(parts.join(' '));
    placed++;
  }
  const withTr = tr.filter((x) => x.length).length;
  if (placed < cs.length * MIN_PLACED || withTr < lines.length * 0.4) return null;
  return {
    offset: Math.round(bestD * 10) / 10,
    tr: tr.map((x) => x.filter((p, j) => p !== x[j - 1]).join(' ').replace(/\s+/g, ' ').trim()),
  };
}
