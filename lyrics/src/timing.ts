/* Comparing the timings of different uploads of a song, and fitting one version's timing to another. */
import { borrowedTr, parseLRC, parseLyricsfile, splitTranslations } from './parse.ts';
import { backgroundFlags, lyricsLang, mostlyMain, syllables } from './estimate.ts';
import { cleanText, lineLike, lowerBound, norm, SECTION } from './text.ts';
import { hasSynced } from './record.ts';
import type { Line, LrcRecord, Word } from './types.ts';

// The sung lines of an LRCLIB entry, parsed once per upload object (comparing uploads asks for the
// same ones many times).
const timedCache = new WeakMap<LrcRecord, { moves: LrcRecord['moves']; lines: Line[] }>();
export function timedLines(r: LrcRecord): Line[] {
  const hit = timedCache.get(r);
  if (hit && hit.moves === r.moves) return hit.lines;
  let lines: Line[] = [];
  try {
    if (r.lyricsfile) { const lf = parseLyricsfile(r.lyricsfile); if (lf && lf.lines) lines = lf.lines; }
    if (!lines.length && r.syncedLyrics) lines = parseLRC(r.syncedLyrics);
  } catch { lines = []; }
  lines = applyMoves(lines, r.moves).filter((l) => l.text);
  timedCache.set(r, { moves: r.moves, lines });
  return lines;
}
export function lineTimes(r: LrcRecord): number[] { return timedLines(r).map((l) => l.t); }

// Lines moved to where the other uploads agree they are (see lineConsensus): [from, to] in seconds.
export function applyMoves(lines: Line[], moves: LrcRecord['moves']): Line[] {
  if (!moves || !moves.length) return lines;
  const out = lines.map((l) => ({ ...l }));
  for (const [from, to] of moves) {
    const l = out.find((x) => x.text && Math.abs(x.t - from) < 0.01);
    if (!l) continue;
    const d = to - from;
    l.t += d; if (l.end != null) l.end += d;
    if (l.words) l.words = l.words.map((w) => ({ ...w, t: w.t + d, end: w.end != null ? w.end + d : w.end, ...(w.syl ? { syl: w.syl.map(([at, t]): [number, number] => [at, t + d]) } : {}) }));
  }
  return out.sort((a, b) => a.t - b.t);
}

// Pair two uploads' lines by their text, in order (choruses repeat, so a plain lookup isn't enough).
// Texts are compared normalised; near-identical spellings (one letter apart) count as the same line.
function lineKey(l: Line | { text: string; _k?: Line['_k'] }): NonNullable<Line['_k']> {
  if (l._k) return l._k;
  const s = norm(l.text).replace(/ /g, ''), g = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) { const b = s.slice(i, i + 2); g.set(b, (g.get(b) || 0) + 1); }
  return (l._k = { s, g, n: Math.max(0, s.length - 1) });
}
function sameLine(a: { text: string }, b: { text: string }): boolean {
  const A = lineKey(a), B = lineKey(b);
  if (A.s === B.s) return true;
  if (A.n < 2 || B.n < 2 || Math.abs(A.n - B.n) > 0.25 * Math.max(A.n, B.n)) return false;
  let c = 0; for (const [k, v] of A.g) { const w = B.g.get(k); if (w) c += Math.min(v, w); }
  return 2 * c / (A.n + B.n) >= 0.8;
}
export function pairLines(P: { text: string }[], O: { text: string }[]): [number, number][] {
  const n = P.length, m = O.length, W = m + 1, dp = new Uint16Array((n + 1) * W);
  const eq = new Uint8Array(n * m);
  // Exact twins first (cheap); the slower spelling check only for lines that have no exact twin.
  const at = new Map<string, number[]>();
  for (let k = 0; k < m; k++) { const key = lineKey(O[k]).s; (at.get(key) || at.set(key, []).get(key)!).push(k); }
  const rowHit = new Uint8Array(n), colHit = new Uint8Array(m);
  for (let i = 0; i < n; i++) for (const k of at.get(lineKey(P[i]).s) || []) { eq[i * m + k] = 1; rowHit[i] = 1; colHit[k] = 1; }
  // Lines come in about the same order in every upload: look for a spelling twin only nearby.
  for (let i = 0; i < n; i++) {
    if (rowHit[i]) continue;
    const mid = Math.round(i * m / n), lo = Math.max(0, mid - 12), hi = Math.min(m, mid + 13);
    for (let k = lo; k < hi; k++) if (!colHit[k] && sameLine(P[i], O[k])) eq[i * m + k] = 1;
  }
  for (let i = n - 1; i >= 0; i--) for (let k = m - 1; k >= 0; k--) {
    const c = i * W + k;
    dp[c] = Math.max(dp[c + W], dp[c + 1], eq[i * m + k] ? dp[c + W + 1] + 1 : 0);
  }
  const pairs: [number, number][] = [];
  for (let i = 0, k = 0; i < n && k < m;) {
    const c = i * W + k;
    if (eq[i * m + k] && dp[c] === dp[c + W + 1] + 1) { pairs.push([i, k]); i++; k++; }
    else if (dp[c + W] >= dp[c + 1]) i++; else k++;
  }
  return pairs;
}

export interface Offset { med: number; mad: number; n: number; bad: number }
// How far apart two timings of the same song are, lined up by text: the median gap, how evenly
// (median deviation from it) and how many lines pair up. Comparing by time alone can't tell
// "9 seconds later" from "four lines further on" in a song with a line every two seconds.
const offsetCache = new WeakMap<LrcRecord, WeakMap<LrcRecord, { o: Offset | null; moves: LrcRecord['moves'] }>>();
export function textOffset(a: LrcRecord, b: LrcRecord): Offset | null {
  let row = offsetCache.get(a);
  if (!row) offsetCache.set(a, (row = new WeakMap()));
  const hit = row.get(b);
  if (hit && hit.moves === b.moves) return hit.o;
  const o = textOffsetNow(a, b);
  row.set(b, { o, moves: b.moves });
  return o;
}
function textOffsetNow(a: LrcRecord, b: LrcRecord): Offset | null {
  const P = timedLines(a), O = timedLines(b);
  if (P.length < 4 || O.length < 4) return null;
  const pairs = pairLines(P, O);
  if (pairs.length < Math.max(4, Math.min(P.length, O.length) * 0.5)) return null;
  const d = pairs.map(([i, k]) => O[k].t - P[i].t).sort((x, y) => x - y);
  const med = d[d.length >> 1];
  const dev = d.map((x) => Math.abs(x - med)).sort((x, y) => x - y);
  // bad: share of lines more than a second off (a few badly placed lines hide in the median)
  return { med, mad: dev[dev.length >> 1], n: pairs.length, bad: dev.filter((x) => x > 1).length / dev.length };
}
// Do two uploads start or end with other words (another ending, another intro)? Each one's first and
// last four lines are looked for anywhere in the other: an upload that just stops earlier (its last
// lines are the other's) isn't another ending.
export function otherEnds(a: LrcRecord, b: LrcRecord): boolean {
  const A = timedLines(a).map((l) => l.text).filter((x) => norm(x)), B = timedLines(b).map((l) => l.text).filter((x) => norm(x));
  if (A.length < 8 || B.length < 8) return false;
  const missing = (xs: string[], ys: string[]) => xs.filter((x) => ys.some((y) => lineLike(x, y) >= 0.8)).length < 2;
  return (missing(A.slice(-4), B) && missing(B.slice(-4), A)) || (missing(A.slice(0, 4), B) && missing(B.slice(0, 4), A));
}
// An upload by its line timing alone: word timing can join short lines into longer ones, and then
// doesn't compare line for line with other uploads.
export const asLineTimed = (x: LrcRecord): LrcRecord => (x.syncedLyrics ? { ...x, lyricsfile: null, hasWordSync: false } : x);
// Two timings of the same recording that agree to about half a second, hardly a line further off.
export function closeTiming(a: LrcRecord, b: LrcRecord): boolean {
  const o = textOffset(a, b);
  return !!o && Math.abs(o.med) <= 0.6 && o.mad <= 0.35 && o.bad <= 0.1;
}
// Uploads timed word by word but saved one or two words per line (karaoke-style exports): they can't
// be shown as they are, but their word times can fill in the line-timed upload that is shown.
// Told apart from songs that simply have many short lines ("Freedom!" over and over) by their pace:
// a word-split upload's lines follow each other within a second or so, sung lines take longer.
export function isWordSplit(x: LrcRecord): boolean {
  if (!manyShortLines(x)) return false;
  const L = timedLines(x);
  const gaps = L.slice(1).map((l, i) => l.t - L[i].t).filter((g) => g > 0).sort((a, b) => a - b);
  return gaps.length > 0 && gaps[gaps.length >> 1] <= 1.2;
}
// Lots of one-word lines, whatever their pace (on its own, what counted as word-split before).
export function manyShortLines(x: LrcRecord): boolean {
  const L = timedLines(x);
  if (L.length < 30) return false;
  const n = L.map((l) => l.text.split(/\s+/).filter(Boolean).length);
  return n.filter((k) => k === 1).length >= Math.max(15, L.length * 0.3) && n.reduce((a, b) => a + b, 0) / L.length <= 3.5;
}
const wordKey = (w: string) => norm(w).replace(/ /g, '');
// Word times for the shown upload's lines, taken from another upload of the same recording:
// [line, word, seconds] for every word that upload timed (a word-split upload: as they are), or
// only where its lines start inside ours (an upload that splits lines at a pause: moved to our timing).
// Null if the two don't line up well.
export function borrowWordTimes(r: LrcRecord, fine: LrcRecord, asIs = true): [number, number, number][] | null {
  const P = timedLines(r), F = timedLines(fine);
  const pw: { k: string; li: number; wi: number }[] = [], fw: { k: string; t: number | null }[] = [];
  P.forEach((l, li) => l.text.split(/\s+/).filter(Boolean).forEach((w, wi) => pw.push({ k: wordKey(w), li, wi })));
  F.forEach((l) => l.text.split(/\s+/).filter(Boolean).forEach((w, wi) => fw.push({ k: wordKey(w), t: wi === 0 ? l.t : null })));
  const n = pw.length, m = fw.length;
  if (n < 20 || m < 20 || n * m > 600000) return null;
  const W = m + 1, dp = new Uint16Array((n + 1) * W);
  for (let i = n - 1; i >= 0; i--) for (let k = m - 1; k >= 0; k--) {
    const c = i * W + k;
    dp[c] = pw[i].k && pw[i].k === fw[k].k ? dp[c + W + 1] + 1 : Math.max(dp[c + W], dp[c + 1]);
  }
  const out: [number, number, number][] = [], starts: number[] = [];
  let paired = 0;
  for (let i = 0, k = 0; i < n && k < m;) {
    const c = i * W + k;
    if (pw[i].k && pw[i].k === fw[k].k && dp[c] === dp[c + W + 1] + 1) {
      paired++;
      const ft = fw[k].t;
      if (ft != null) { out.push([pw[i].li, pw[i].wi, Math.round(ft * 100) / 100]); if (pw[i].wi === 0) starts.push(ft - P[pw[i].li].t); }
      i++; k++;
    } else if (dp[c + W] >= dp[c + 1]) i++; else k++;
  }
  // The same recording, timed consistently: most words found, line starts close to each other.
  if (paired < n * 0.6 || starts.length < 5) return null;
  starts.sort((a, b) => a - b);
  const q = (f: number) => starts[Math.min(starts.length - 1, Math.floor(starts.length * f))];
  if (Math.abs(q(0.5)) > 0.6 || q(0.9) - q(0.1) > 1.2) return null;
  const sh = asIs ? 0 : q(0.5);
  // Keep times that fit their line (not before it starts by much, not after the next line).
  return out.filter(([, wi]) => asIs || wi > 0).map(([li, wi, t]): [number, number, number] => [li, wi, Math.round((t - sh) * 100) / 100])
    .filter(([li, wi, t]) => (wi > 0 ? t > P[li].t + 0.1 : t >= P[li].t - 0.6) && (li + 1 >= P.length || t < P[li + 1].t - 0.05));
}
// Put borrowed word times into the parsed lines: anchors where the other upload timed a word, the
// words in between spread by syllables. The line starts with its first word if that was timed.
export function applyAnchors(lines: Line[], anchors: [number, number, number][] | undefined, rate = 0.26, lang = lyricsLang(lines)): Line[] {
  if (!anchors || !anchors.length) return lines;
  const byLine = new Map<number, Map<number, number>>();
  for (const [li, wi, t] of anchors) { if (!byLine.has(li)) byLine.set(li, new Map()); byLine.get(li)!.set(wi, t); }
  let k = -1;
  return lines.map((l, i) => {
    if (!l.text) return l;
    k++;
    const A = byLine.get(k);
    if (!A || l.words) return l;
    const all = l.text.match(/\S+\s*/g) || [];
    if (!all.length) return l;
    const next = lines.slice(i + 1).find((x) => x.t > l.t);
    // Background vocals (in parentheses) run over the main words: the main words are paced among
    // themselves, and each background part starts where the other upload starts it (an upload that
    // gives it a line of its own), or where estimateWords would put it.
    const bg = backgroundFlags(all), mixed = mostlyMain(bg);
    const mi = all.map((_, wi) => wi).filter((wi) => !mixed || !bg[wi]);
    const parts = mi.map((wi) => all[wi]);
    const T: (number | null)[] = mi.map((wi) => (A.has(wi) ? A.get(wi)! : null));
    const t0 = T[0] != null && Math.abs(T[0] - l.t) <= 1 ? T[0] : l.t;
    T[0] = t0;
    const syl = parts.map((p) => syllables(p, lang));
    for (let a = 0; a < T.length;) {
      let b = a + 1; while (b < T.length && T[b] == null) b++;
      const ta = T[a] as number;
      const tb = b < T.length ? T[b] as number : Math.min(next ? next.t - 0.1 : Infinity, ta + syl.slice(a, b).reduce((x, y) => x + y, 0) * rate + 0.3);
      const total = syl.slice(a, b).reduce((x, y) => x + y, 0) || 1;
      // Much more time than the words need (ad-libs only the other upload has, a held note):
      // the words follow at the song's pace and the pause comes after them.
      const step = tb - ta > total * rate * 1.6 + 0.3 ? rate : (tb - ta) / total;
      let at = ta;
      for (let j = a; j < b; j++) { T[j] = at; at += step * syl[j]; }
      a = b;
    }
    const TT = T as number[];
    for (let j = 1; j < TT.length; j++) if (!(TT[j] > TT[j - 1])) TT[j] = TT[j - 1] + 0.05; // keep the order
    if (!mixed) return { ...l, t: t0, borrowed: parts.map((p, j) => ({ t: TT[j], text: p })) };
    const main: Word[] = mi.map((wi, j) => ({ t: TT[j], text: all[wi] }));
    const lastEnd = TT[TT.length - 1] + syl[syl.length - 1] * rate + 0.2, lineEnd = next ? next.t - 0.05 : lastEnd + 2;
    const out: Word[] = []; let mk = 0;
    for (let wi = 0; wi < all.length;) {
      if (!bg[wi]) { out.push(main[mk++]); wi++; continue; }
      let wj = wi; while (wj < all.length && bg[wj]) wj++;
      const seg = all.slice(wi, wj), ss = seg.map((p) => Math.max(0.5, syllables(p, lang)));
      const prev = mk > 0 ? main[mk - 1] : null, last = wj >= all.length;
      let a: number | null = A.has(wi) ? A.get(wi)! : null; // timed by the other upload
      const from = a != null;
      if (a == null) a = !prev ? t0 : last ? Math.min(t0 + (lastEnd - t0) * 0.5, lastEnd - 0.4) : prev.t + syllables(prev.text, lang) * rate;
      let at = Math.max(t0, a);
      seg.forEach((p, q) => { const d = ss[q] * rate; out.push({ t: at, end: Math.min(lineEnd, at + Math.max(0.15, d)), text: p, bg: true, from }); at += d; });
      wi = wj;
    }
    return { ...l, t: t0, borrowed: out };
  });
}

/* ---------- another version's timing, fitted to this one ----------
   Often LRCLIB has timing only for another version of a song: the original of a remake, the
   full song for a TV-size edit. When an upload of this length has the words (unsynced), its
   lines are matched to a timed upload's lines by their text. If they're the same lines from start
   to end, the timing is moved when the lengths are a few seconds apart (a shorter intro), and
   stretched to this length when they're further apart (the same song at another pace). If they're
   only part of it (an edit), the matched lines keep their timing, moved earlier if they'd run past
   the end. Lines only this version has are spaced between their neighbours. */
const FIT_LINE = 3; // seconds per line for lines before or after everything the other version has
export function lrcOf(texts: string[], times: number[]): string {
  return texts.map((x, i) => {
    const t = Math.max(0, times[i]), m = Math.floor(t / 60);
    return '[' + String(m).padStart(2, '0') + ':' + (t - m * 60).toFixed(2).padStart(5, '0') + ']' + x;
  }).join('\n');
}
export function fitRecord(src: LrcRecord, other: LrcRecord, texts: string[], base: number[], a: number, b: number, cands: [number, number][] | null, D: number): LrcRecord {
  return {
    id: src.id, trackName: src.trackName, artistName: src.artistName, duration: D, instrumental: false,
    syncedLyrics: lrcOf(texts, base.map((t) => t * a + b)), plainLyrics: null, lyricsfile: null,
    fit: { from: other.id, a: +a.toFixed(4), b: +b.toFixed(2), cands },
  };
}
// Times for n lines from the matched ones ([index, seconds]); the rest spaced between them.
function fillTimes(n: number, known: [number, number][]): number[] {
  const T: number[] = new Array(n).fill(0);
  for (const [i, t] of known) T[i] = t;
  const idx = known.map(([i]) => i);
  for (let i = idx[0] - 1; i >= 0; i--) T[i] = T[i + 1] - FIT_LINE;
  for (let i = idx[idx.length - 1] + 1; i < n; i++) T[i] = T[i - 1] + FIT_LINE;
  for (let q = 0; q + 1 < idx.length; q++) {
    const a = idx[q], b = idx[q + 1];
    for (let i = a + 1; i < b; i++) T[i] = T[a] + (T[b] - T[a]) * (i - a) / (b - a);
  }
  return T;
}
export function fitOtherVersion(textRec: LrcRecord, pool: LrcRecord[], D: number): LrcRecord | null {
  const texts = String(textRec.plainLyrics || '').split(/\r?\n/).map(cleanText).filter((x) => x && !SECTION.test(x));
  if (texts.length < 4 || !(D > 0)) return null;
  const P = texts.map((text) => ({ text }));
  // The timing that pairs the most lines; between equals, the one most uploads share (copies).
  let best: { other: LrcRecord; O: Line[]; pairs: [number, number][]; votes: number } | null = null;
  for (const other of pool) {
    const O = timedLines(other);
    if (O.length < 4) continue;
    const pairs = pairLines(P, O);
    if (pairs.length < texts.length * 0.6) continue; // too different to borrow its timing
    if (best && pairs.length < best.pairs.length) continue;
    const T = lineTimes(other), votes = pool.filter((x) => x !== other && copyOf(T, lineTimes(x))).length;
    if (best && pairs.length === best.pairs.length && votes <= best.votes) continue;
    best = { other, O, pairs, votes };
  }
  if (!best) return null;
  const { other, O, pairs } = best;
  const base = fillTimes(texts.length, pairs.map(([i, k]) => [i, O[k].t]));
  const first = base[0], last = base[base.length - 1], tEnd = O[O.length - 1].t;
  // The other version's real length: what most uploads of that timing say (some give a wrong one).
  const T = lineTimes(other);
  const lens = pool.filter((x) => (x.duration || 0) > tEnd + 1 && (x === other || timingsAgree(T, lineTimes(x)))).map((x) => x.duration as number).sort((a, b) => a - b);
  const Do = lens.length ? lens[lens.length >> 1] : tEnd + 6;
  const cands: [number, number][] = [];
  const add = (a: number, b: number) => {
    if (first * a + b < -0.5 || last * a + b > D - 1) return; // must fit this version
    if (cands.some(([a1, b1]) => Math.abs(a1 - a) < 0.01 && Math.abs(b1 - b) < 0.5)) return;
    cands.push([+a.toFixed(4), +b.toFixed(2)]);
  };
  // The same song from start to end (the paired lines cover the other version's), or a part of it.
  const oSpan = tEnd - O[0].t, whole = oSpan > 0 && O[pairs[pairs.length - 1][1]].t - O[pairs[0][1]].t >= 0.85 * oSpan;
  const k = D / Do, pace = whole && k >= 0.6 && k <= 1.6;
  if (whole && Math.abs(D - Do) <= 25) { add(1, D - Do); add(1, 0); if (pace) add(k, 0); } // a few seconds apart: a longer or shorter intro, most likely
  else if (whole) { if (pace) add(k, 0); add(1, 0); add(1, D - Do); } // far apart: another pace, stretched to this length
  else { add(1, 0); add(1, O[0].t - first); add(1, D - 6 - last); } // an edit: from the start, after the same intro, or ending with it
  if (!cands.length) return null;
  return fitRecord(textRec, other, texts, base, cands[0][0], cands[0][1], cands, D);
}

// One upload's line far from where every other timing puts it (e.g. the first line placed at the
// start of a 15-second intro, all later lines fine): move it where at least two other timings agree.
export function lineConsensus(r: LrcRecord, others: LrcRecord[]): LrcRecord {
  if (!r || !hasSynced(r) || others.length < 2) return r;
  const P = timedLines({ ...r, moves: null });
  if (P.length < 4) return r;
  const votes: number[][] = P.map(() => []);
  for (const o of others) {
    const O = timedLines(o);
    if (O.length < 4) continue;
    const pairs = pairLines(P, O);
    if (pairs.length < Math.max(4, P.length * 0.5)) continue;
    const d = pairs.map(([i, k]) => O[k].t - P[i].t).sort((a, b) => a - b);
    const sh = d[d.length >> 1]; // that upload's overall offset
    for (const [i, k] of pairs) votes[i].push(O[k].t - sh);
  }
  // Where the others agree on a line: their time (null where they don't).
  const agreed = votes.map((v) => {
    v.sort((a, b) => a - b);
    if (v.length < 2 || v[v.length - 1] - v[0] > 1.5) return null;
    return v.length % 2 ? v[v.length >> 1] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
  });
  const spread = votes.map((v) => (v.length ? v[v.length - 1] - v[0] : 99));
  // Off: 3 s or more, or 1.2 s or more where the others agree to within 0.6 s.
  const off = (i: number) => agreed[i] != null && (Math.abs(P[i].t - agreed[i]!) >= 3 || (Math.abs(P[i].t - agreed[i]!) >= 1.2 && spread[i] <= 0.6));
  const fine = (i: number) => i < 0 || i >= P.length || (agreed[i] != null && Math.abs(P[i].t - agreed[i]!) < 1);
  const moves: [number, number][] = [];
  const T = P.map((l) => l.t);
  // Only slips: one or two lines in a row, with the lines around them where the others have them too
  // (a whole section timed differently is another version, not a slip).
  for (let i = 0; i < P.length; i++) {
    if (!off(i)) continue;
    let j = i; while (j + 1 < P.length && off(j + 1)) j++;
    if (j - i < 2 && fine(i - 1) && fine(j + 1)) {
      for (let k = i; k <= j; k++) {
        const at = agreed[k] as number;
        if (at < 0 || (k > 0 && at <= T[k - 1] + 0.3) || (k + 1 < T.length && at >= T[k + 1] - 0.3)) continue; // keep the order
        moves.push([P[k].t, Math.round(at * 100) / 100]); T[k] = at;
      }
    }
    i = j;
  }
  if (!moves.length || moves.length > Math.max(3, P.length * 0.2)) return r; // many lines: another timing, not slips
  return { ...r, moves };
}

// When the last line starts (seconds). An upload whose lines run past the song's end was timed
// for a longer version, whatever its length says.
export function timingEnd(r: LrcRecord): number {
  const T = lineTimes(r);
  return T.length ? T[T.length - 1] + (r.shift || 0) : 0;
}
export function overruns(r: LrcRecord | null | undefined, dur: number): boolean {
  const d = dur > 0 ? dur : (r && r.duration) || 0;
  return !!(r && d > 0 && hasSynced(r) && timingEnd(r) > d + 2);
}
// Is timing B a copy of timing A (near-identical: most lines within 0.06 s, at no real shift)?
export function copyOf(A: number[], B: number[]): boolean {
  if (A.length < 4 || B.length < 4) return false;
  // Copies match almost line for line (to a few hundredths of a second, perhaps with a tiny
  // overall offset); two people timing the same song by hand don't.
  for (const s of [0, -0.05, 0.05, -0.1, 0.1]) {
    let hit = 0;
    for (const a of A) {
      const x = a + s, i = lowerBound(B, x);
      if (Math.min(i < B.length ? B[i] - x : 99, i > 0 ? x - B[i - 1] : 99) < 0.06) hit++;
    }
    if (hit > A.length * 0.7) return true;
  }
  return false;
}
// Do two timings describe the same performance (small shift, few lines more than 1.5 s apart)?
export function timingsAgree(A: number[], B: number[]): boolean {
  if (A.length < 4 || B.length < 4) return false;
  const one = (P: number[], Q: number[]) => {
    let best = { med: Infinity, bad: 1 };
    for (let s = -1.5; s <= 1.5001; s += 0.1) {
      const miss = P.map((a) => { const x = a + s; const i = lowerBound(Q, x); return Math.min(i < Q.length ? Math.abs(Q[i] - x) : 99, i > 0 ? Math.abs(Q[i - 1] - x) : 99); }).sort((p, q) => p - q);
      const med = miss[miss.length >> 1];
      if (med < best.med) best = { med, bad: miss.filter((m) => m > 1.5).length / miss.length };
    }
    return best;
  };
  const x = one(A, B), y = one(B, A);
  return Math.max(x.med, y.med) < 0.4 && Math.max(x.bad, y.bad) < 0.1;
}
// Another upload's translations matched to our lines (same words at about the same time), or null.
export function translationsFrom(x: LrcRecord, p: LrcRecord): Record<string, string> | null {
  return matchTranslations(translatedLines(x), timedLines(p));
}
/** An upload's lines that have a translation: written beside them, or borrowed from another upload (trs). */
export function translatedLines(x: LrcRecord): Line[] {
  const sh = x.shift || 0;
  return borrowedTr(splitTranslations(timedLines(x), true), x).filter((l) => l.tr).map((l) => (sh ? { ...l, t: l.t + sh } : l));
}
/** An upload's translations (X: its lines, with theirs) for other lines of the same song, or null when it isn't line for line the same. */
export function matchTranslations(X: Line[], lines: { t: number; text: string }[]): Record<string, string> | null {
  if (X.length < 4) return null;
  const P = lines.filter((l) => norm(l.text));
  const trs: Record<string, string> = {}; let n = 0;
  for (const l of P) {
    const m = X.find((y) => Math.abs(y.t - l.t) <= 2 && lineLike(y.text, l.text) >= 0.8);
    if (m) { if (m.tr) trs[norm(l.text)] = m.tr; n++; }
  }
  if (n < P.length * 0.6) return null;
  // (The same song line for line: one written a little differently, or with its background words, still has its own.)
  for (const l of P) {
    if (trs[norm(l.text)]) continue;
    const m = X.find((y) => Math.abs(y.t - l.t) <= 0.7 && lineLike(y.text, l.text) >= 0.6);
    if (m && m.tr) trs[norm(l.text)] = m.tr;
  }
  return trs;
}
