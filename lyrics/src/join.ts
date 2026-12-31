/* Combining two sources' lyrics for one song: the first one's lines up to a line, the second one's from
   there on. For a song where one source has the start and another the rest, or where one goes wrong partway.
   Only by the person's choice (see joinmenu.ts): telnes suggests which two and where, and never does it alone.

   Both sources' lines come here as each is shown on its own (its singers' names read, its translation split
   off, moved by hand if it was), so what belongs to a line stays with it. Then:
   - Their times can differ by the same amount all through (another release, with a longer silence before the
     song). The lines both have say by how much, and one source is moved to the other's times.
   - Which lines of the first are already in the second is told by the words, in order and at about the same
     time (a chorus comes back): sources break lines differently, so a line can be another's one and a half.
     Where such a line lies across the switch, the switch moves up to where it starts: no words twice, none lost. */
import { pairLines } from './timing.ts';
import { shiftLines } from './lyrics.ts';
import { toLyricsfile } from './unison.ts';
import { norm } from './text.ts';
import type { JoinedLine, JoinedPart, Line, LrcRecord } from './types.ts';

/** One source's lyrics, to combine with another's. */
export interface JoinSide {
  /** Which of the lyrics found it is (see LyricsChoice). */
  key: string;
  source: string;
  detail: string;
  r: LrcRecord;
  /** Its lines as shown, moved by hand if they were. */
  lines: Line[];
  /** Its place in the usual order (the lower, the better: its times are the ones kept)… */
  rank: number;
  /** …unless the person moved the whole timing of these: then they're right as they are. */
  moved?: boolean;
}

export interface Joined {
  /** The first source's lines, then the second's, at the times of the one kept. */
  a: Line[];
  b: Line[];
  /** Which of the first source's lines each in a is (-1: a break taken from the second). */
  from: number[];
  /** The second source's line it goes on from (it can be earlier than asked for, see above). */
  cut: number;
  /** When that is (seconds). */
  at: number;
  /** How far each was moved to fit the other (seconds, later when more than 0): one of them 0. */
  shiftA: number;
  shiftB: number;
  /** Their times were lined up on lines both have. (Not: too few are the same, and each kept its own.) */
  fits: boolean;
}

const PAIRS_MIN = 4; // so many lines both have say how far apart the times are
const EVEN_S = 0.4; // that far around the middle one, most of them agree: the same difference all through
const NEAR = 9; // otherwise the lines nearest to the switch say it, if those agree
const SAME_S = 0.15; // less apart than this is only how each person taps, not another start
const REACH_S = 8; // the same words further apart than this are the chorus coming back
const OWN_SHARE = 0.34; // with fewer of its words than this in the other source, a line isn't there
const STRAY = 0.2; // so few of a line's words on the other side of the switch can be a chance match
const SOON_S = 0.3; // a line the other hasn't got, starting this close to the switch, is that line written differently

const EDGE_S = 1.5; // a first line moved to a little before the song starts begins with it instead

/** Lines moved to the other source's times, none lost: one just at the start of the song stays at its start. */
function moved(lines: Line[], sh: number): Line[] {
  const edge = (t: number) => Math.max(t, -sh);
  const held = sh >= 0 ? lines : lines.map((l) => (l.t >= -sh || l.t + sh < -EDGE_S ? l
    : { ...l, t: -sh, ...(l.words ? { words: l.words.map((w) => ({ ...w, t: edge(w.t), ...(w.end != null ? { end: edge(w.end) } : {}) })) } : {}) }));
  return shiftLines(held, sh);
}
const words = (l: Line) => norm(l.text).split(' ').filter(Boolean);
const middle = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[s.length >> 1]; };
const evenly = (xs: number[]) => { const m = middle(xs); return { m, even: middle(xs.map((x) => Math.abs(x - m))) <= EVEN_S }; };

// A word of the first source's line found in the second: in which line of it, and whether the word starts or ends
// its line in the first (from, to) and in the second (starts, ends).
interface Hit { k: number; from: boolean; to: boolean; starts: boolean; ends: boolean }

/** Two sources' lines, ready to be joined at any line of the second. */
export class Joint {
  readonly a: JoinSide;
  readonly b: JoinSide;
  private readonly A: Line[];
  private readonly B: Line[];
  // Lines both have: their numbers, and how much later the second has it.
  private readonly pairs: { i: number; k: number; d: number }[];
  private readonly even: number | null;
  // For each of the first's lines, where its words are in the second.
  private readonly found: Hit[][];
  private readonly end: { lines: number; from: number };

  constructor(a: JoinSide, b: JoinSide) {
    this.a = a; this.b = b; this.A = a.lines; this.B = b.lines;
    // (Lines whose times telnes guessed say nothing about the source's.)
    const sung = (ls: Line[]) => ls.map((l, i) => ({ l, i })).filter(({ l }) => l.text && !l.fill);
    const P = sung(this.A), O = sung(this.B);
    this.pairs = P.length && O.length ? pairLines(P.map((x) => x.l), O.map((x) => x.l)).map(([p, o]) => ({ i: P[p].i, k: O[o].i, d: O[o].l.t - P[p].l.t })) : [];
    const all = this.pairs.length >= PAIRS_MIN ? evenly(this.pairs.map((x) => x.d)) : null;
    this.even = all && all.even ? all.m : null;
    this.found = this.wordsFound();
    this.end = this.after();
  }

  /** How much later the second source has the lines around its line k, or null when that can't be told. */
  private apart(k: number): number | null {
    if (this.even != null) return this.even;
    if (this.pairs.length < PAIRS_MIN) return null;
    const near = evenly([...this.pairs].sort((x, y) => Math.abs(x.k - k) - Math.abs(y.k - k)).slice(0, NEAR).map((x) => x.d));
    return near.even ? near.m : null;
  }

  private wordsFound(): Hit[][] {
    type W = { w: string; line: number; t: number; first: boolean; last: boolean };
    const list = (ls: Line[]) => ls.flatMap((l, line): W[] => words(l).map((w, i, all) => ({ w, line, t: l.t, first: !i, last: i === all.length - 1 })));
    const P = list(this.A), O = list(this.B), n = P.length, m = O.length, out: Hit[][] = this.A.map(() => []);
    if (!n || !m || n * m > 4_000_000) return out;
    const off = this.even ?? (this.pairs.length ? middle(this.pairs.map((x) => x.d)) : 0);
    const same = (i: number, k: number) => P[i].w === O[k].w && Math.abs(O[k].t - off - P[i].t) <= REACH_S;
    const W = m + 1, dp = new Uint16Array((n + 1) * W);
    for (let i = n - 1; i >= 0; i--) for (let k = m - 1; k >= 0; k--) {
      const c = i * W + k;
      dp[c] = Math.max(dp[c + W], dp[c + 1], same(i, k) ? dp[c + W + 1] + 1 : 0);
    }
    for (let i = 0, k = 0; i < n && k < m;) {
      const c = i * W + k;
      if (same(i, k) && dp[c] === dp[c + W + 1] + 1) {
        out[P[i].line].push({ k: O[k].line, from: P[i].first, to: P[i].last, starts: O[k].first, ends: O[k].last });
        i++; k++;
      }
      else if (dp[c + W] >= dp[c + 1]) i++; else k++;
    }
    return out;
  }
  // Where a line's words are in the second source: before its line k, from there on, or not there (null).
  private sideOf(i: number, k: number): { before: number; after: number; first: number; across: boolean } | null {
    const hits = this.found[i], n = words(this.A[i]).length;
    if (!hits.length || hits.length < n * OWN_SHARE) return null;
    const early = hits.filter((x) => x.k < k), late = hits.filter((x) => x.k >= k), before = early.length, after = late.length;
    // (A word or two on the other side can be a chance match, unless that's just where the second breaks its line.)
    const across = !!before && !!after && (Math.min(before, after) > hits.length * STRAY
      || (before < after ? early[0].from && early[before - 1].ends : late[0].starts && late[after - 1].to));
    return { before, after, first: Math.min(...hits.map((x) => x.k)), across };
  }

  /** The first source's lyrics up to line k of the second's, which go on from there. */
  at(k: number): Joined {
    // (Not after the first source's end: what the second has from there would be in neither.)
    let cut = Math.max(0, Math.min(this.B.length, k, this.end.from));
    // A line of the first with words on both sides of the switch: the switch goes up to where it starts.
    for (let again = true; again;) {
      again = false;
      for (let i = 0; i < this.A.length; i++) {
        const s = this.sideOf(i, cut);
        if (!s || !s.across) continue;
        cut = s.first; again = true;
      }
    }
    while (cut < this.B.length && !this.B[cut].text) cut++;
    const d = this.apart(cut), fits = d != null, gap = d != null && Math.abs(d) >= SAME_S ? Math.round(d * 100) / 100 : 0;
    const keepA = !!this.a.moved !== !!this.b.moved ? !!this.a.moved : this.a.rank < this.b.rank;
    const shiftA = gap && !keepA ? gap : 0, shiftB = gap && keepA ? -gap : 0;
    const until = this.B[cut] ? this.B[cut].t - (d ?? 0) : Infinity; // (in the first source's own times)
    const first = this.A.flatMap((l, i) => {
      const s = l.text ? this.sideOf(i, cut) : null;
      return (s ? s.before >= s.after : l.t < until - (l.text ? SOON_S : 0)) ? moved([l], shiftA).map((x) => ({ l: x, i })) : [];
    });
    const any = first.some((x) => x.l.text), a = any ? first.map((x) => x.l) : [], from = any ? first.map((x) => x.i) : [], b = moved(this.B.slice(cut), shiftB);
    // An instrumental break the second source marks just before the switch comes along, when the first doesn't.
    const pause = cut > 0 && !this.B[cut - 1].text ? shiftLines([this.B[cut - 1]], shiftB)[0] : null, last = a[a.length - 1];
    if (pause && last && last.text && last.end == null && b.length && pause.t > (last.words?.[last.words.length - 1]?.t ?? last.t) + 1 && pause.t < b[0].t) { a.push(pause); from.push(-1); }
    return { a: this.sameSingers(tidyEnd(a, b[0])), b: this.named(a, b), from, cut, at: b.length ? b[0].t : 0, shiftA, shiftB, fits };
  }

  /** The line of the second source to switch at, for the switch to come at line i of the first (as it was given). */
  lineFor(i: number): number {
    const hits = this.found[i].map((x) => x.k), s = this.sideOf(i, 0);
    if (s) { // (its words' first line, leaving out a chance match far from the others)
      const m = middle(hits);
      return Math.min(...hits.filter((x) => Math.abs(x - m) <= 2));
    }
    const from = this.A[i].t + (this.even ?? this.apart(this.B.length >> 1) ?? 0) - SOON_S;
    const k = this.B.findIndex((l) => l.text && l.t >= from);
    return k < 0 ? this.B.length : k;
  }

  /** Lines the first source has before anything of the second. */
  before(): number { return this.at(0).a.filter((l) => l.text && !l.fill).length; }
  /** Lines the second source has after everything of the first, and the first of them. */
  after(): { lines: number; from: number } {
    const all = this.found.flat(), lastA = [...this.A].reverse().find((l) => l.text);
    const end = lastA ? Math.max(lastA.t, lastA.words?.[lastA.words.length - 1]?.t ?? 0) + (this.apart(this.B.length) ?? 0) + SOON_S : 0;
    let from = all.length ? Math.max(...all.map((x) => x.k)) + 1 : 0;
    while (from < this.B.length && (!this.B[from].text || this.B[from].t <= end)) from++;
    return { lines: this.B.slice(from).filter((l) => l.text && !l.fill).length, from };
  }

  // "v1" can be one singer in one source and the other singer in the other: the lines both have tell.
  private sameSingers(a: Line[]): Line[] {
    const seen = new Map<string, Map<string, number>>();
    for (const { i, k } of this.pairs) {
      const x = this.A[i].agent, y = this.B[k].agent;
      if (!x || !y) continue;
      const m = seen.get(x) || new Map<string, number>();
      m.set(y, (m.get(y) || 0) + 1); seen.set(x, m);
    }
    const to = new Map<string, string>();
    for (const [x, m] of seen) {
      const [best, n] = [...m].sort((p, q) => q[1] - p[1])[0], all = [...m.values()].reduce((s, v) => s + v, 0);
      if (n >= 2 && n / all >= 0.7) to.set(x, best);
    }
    if (new Set(to.values()).size < to.size) return a; // (two of its singers would be one: left as they are)
    return a.map((l) => (l.agent && to.has(l.agent) && to.get(l.agent) !== l.agent ? { ...l, agent: to.get(l.agent) } : l));
  }
  // The second source's first line says who sings it, when its name stood above a line left out.
  private named(a: Line[], b: Line[]): Line[] {
    const l = b[0], last = [...a].reverse().find((x) => x.text);
    return l && l.speaker && !l.who && norm(l.speaker) !== norm(last && last.speaker) ? [{ ...l, who: l.speaker }, ...b.slice(1)] : b;
  }
}

// The last line before the switch ends where the next one starts, not after it: each source is right about
// its own next line only. (A line with words sung after that stays as it is: a second voice.)
function tidyEnd(a: Line[], next: Line | undefined): Line[] {
  if (!next) return a;
  return a.map((l) => {
    if (!l.text || l.t >= next.t || (l.words || []).some((w) => w.t >= next.t)) return l;
    const cap = (t: number | null | undefined) => (t != null && t > next.t ? next.t : t);
    return { ...l, end: cap(l.end), ...(l.words ? { words: l.words.map((w) => (w.end != null && w.end > next.t ? { ...w, end: next.t } : w)) } : {}) };
  });
}

/** Which two to combine, and where: a source that has lines before (or after) everything of the lyrics shown;
 *  else the other way round; else simply the next best source from the line now playing on. sides: best first. */
export function suggestJoin(sides: JoinSide[], shown: string, now: number): { a: string; b: string; cut: number; why: 'start' | 'end' | null; lines: number } | null {
  if (sides.length < 2) return null;
  const s = sides.find((x) => x.key === shown) || sides[0], others = sides.filter((x, i) => x.source !== s.source && sides.findIndex((y) => y.source === x.source) === i);
  if (!others.length) others.push(...sides.filter((x) => x !== s).slice(0, 1)); // (only another upload of the same source)
  type Idea = { a: string; b: string; cut: number; why: 'start' | 'end'; lines: number };
  const ideas = (o: JoinSide, x: JoinSide): Idea[] => { // (what o has that x hasn't)
    const start = new Joint(o, x), end = new Joint(x, o), tail = end.after();
    return [
      ...(start.at(0).fits ? [{ a: o.key, b: x.key, cut: 0, why: 'start' as const, lines: start.before() }] : []),
      ...(end.at(tail.from).fits ? [{ a: x.key, b: o.key, cut: tail.from, why: 'end' as const, lines: tail.lines }] : []),
    ].filter((i) => i.lines > 0);
  };
  const most = (list: Idea[]) => list.reduce<Idea | null>((m, i) => (!m || i.lines > m.lines ? i : m), null);
  const found = most(others.flatMap((o) => ideas(o, s))) || most(others.flatMap((o) => ideas(s, o)));
  if (found) return found;
  const o = others[0], texts = o.lines.flatMap((l, i) => (l.text ? [i] : []));
  const next = texts.findIndex((i) => o.lines[i].t >= now);
  return { a: s.key, b: o.key, cut: texts[Math.max(Math.min(1, texts.length - 1), next < 0 ? texts.length - 1 : next)] ?? 0, why: null, lines: 0 };
}

/* ---------- as a record ---------- */

const partOf = (s: JoinSide, lines: Line[], shift: number): JoinedPart => ({
  source: s.source, id: s.r.id, timing: lines.every((l) => !l.text || l.words?.length) ? 'word' : 'line', ...(s.r.unison ? { credit: s.r.unison } : {}), lines: lines.length,
  ...(shift ? { shift } : {}), ...(lines.some((l) => l.tr) || s.r.sentTrs ? { tr: true } : {}),
});
// What a timing file has no place for, by line number.
const extrasOf = (l: Line): JoinedLine => ({
  ...(l.tr ? { tr: l.tr } : {}), ...(l.who ? { who: l.who } : {}), ...(l.sc != null ? { sc: l.sc } : {}),
  ...(l.speaker ? { speaker: l.speaker } : {}), ...(l.fill ? { fill: true } : {}), ...(l.borrowed ? { borrowed: l.borrowed } : {}),
});

/** The joined lyrics as a record of their own, or null when one source has no line in them. */
export function joinedRecord(a: JoinSide, b: JoinSide, j: Joined, song: { title: string; artist: string; duration: number }): LrcRecord | null {
  if (!j.a.some((l) => l.text) || !j.b.some((l) => l.text)) return null;
  // (In order of time, as a timing file is read: a second voice of the first can start after the switch.)
  const lines = [...j.a, ...j.b].map((l, i) => ({ l, i })).sort((x, y) => Math.round(x.l.t * 1000) - Math.round(y.l.t * 1000) || x.i - y.i).map((x) => x.l);
  // Singers the two name go by one colour each, whichever source a line is from.
  const names = [...new Set(lines.filter((l) => l.sc != null && l.sc >= 0 && l.speaker).map((l) => norm(l.speaker)))];
  const more: Record<number, JoinedLine> = {};
  lines.forEach((l, i) => {
    const x = extrasOf(l.sc != null && l.sc >= 0 && l.speaker ? { ...l, sc: names.indexOf(norm(l.speaker)) % 4 } : l);
    if (Object.keys(x).length) more[i] = x;
  });
  const sentTrs: NonNullable<LrcRecord['sentTrs']> = {};
  for (const t of [b.r.sentTrs, a.r.sentTrs]) for (const [lang, by] of Object.entries(t || {})) sentTrs[lang] = { ...sentTrs[lang], ...by };
  return {
    id: 'joined:' + a.key + '+' + b.key, trackName: song.title, artistName: song.artist, duration: song.duration || a.r.duration || b.r.duration, instrumental: false,
    syncedLyrics: null, plainLyrics: null, lyricsfile: toLyricsfile(lines), hasWordSync: lines.some((l) => l.words && l.words.length),
    ...(Object.keys(sentTrs).length ? { sentTrs } : {}), ...(a.r.sentReads || b.r.sentReads ? { sentReads: { ...b.r.sentReads, ...a.r.sentReads } } : {}),
    joined: { at: Math.round(j.at * 100) / 100, cut: j.cut, a: a.key, b: b.key, parts: [partOf(a, j.a, j.shiftA), partOf(b, j.b, j.shiftB)], more },
  };
}
/** Its lines, with what was kept beside the timing. */
export const joinedLines = (lines: Line[], r: LrcRecord): Line[] =>
  lines.map((l, i) => (r.joined && r.joined.more[i] ? { ...l, ...r.joined.more[i] } : l));
/** "AMLL TTML DB + Better Lyrics": where joined lyrics are from. */
export const joinedName = (r: LrcRecord): string => (r.joined ? r.joined.parts.map((p) => p.source).join(' + ') : '');
