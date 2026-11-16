/* Version picker (ported from the wallpaper). When a song has differently-timed uploads, or only an
   upload of another length that could be moved or stretched to fit, each one's line starts are
   compared with the vocal onsets heard so far, and the view switches once to the one that clearly
   fits best. The choice is remembered. Only loudness levels are used: no audio is kept. */
import { fitRecord, closeTiming, lineTimes, lrcOf, textOffset, timedLines, timingEnd } from './timing.ts';
import { hasWordTiming } from './record.ts';
import { ALT_VERSION, SPLIT_VERSION, WORD_VERSION, slimOf, type CacheEntry } from './lookup.ts';
import { lowerBound } from './text.ts';
import { parseLRC } from './parse.ts';
import type { Store } from './cache.ts';
import type { LrcRecord, Media } from './types.ts';

const WINDOW = 50; // seconds of audio history to compare against

interface Version { r: LrcRecord; times: number[] }

export interface PickerDeps {
  store: Store;
  media: Media;
  /** Monotonic clock (ms). */
  perfNow: () => number;
  /** Wall clock (ms). */
  now: () => number;
  /** Show this timing instead. */
  apply: (r: LrcRecord) => void;
}

function refit(r: LrcRecord, a2: number, b2: number): LrcRecord {
  const f = r.fit!, L = parseLRC(r.syncedLyrics || '').filter((l) => l.text);
  return { ...r, alts: undefined, picked: undefined, syncedLyrics: lrcOf(L.map((l) => l.text), L.map((l) => ((l.t - f.b) / f.a) * a2 + b2)), fit: { ...f, a: a2, b: b2 } };
}

function score(times: number[], ts: number[], os: number[], pre: Float64Array): number | null {
  const n = ts.length, T0 = ts[0] + 1.5, T1 = ts[n - 1] - 1.0;
  const use: [number, number][] = [];
  for (let i = 0; i < times.length; i++) {
    const t = times[i];
    if (t < T0 + 0.5 || t > T1 - 0.5) continue;
    const gap = i ? t - times[i - 1] : 3;
    use.push([t, 0.4 + Math.min(1, Math.max(0, gap - 1.5) / 1.5)]); // lines after a pause are the clearest onsets
  }
  if (use.length < 4) return null;
  const meanIn = (a: number, b: number) => { const i = lowerBound(ts, a), j = lowerBound(ts, b); return j > i ? (pre[j] - pre[i]) / (j - i) : 0; };
  const peakIn = (a: number, b: number) => { let m = 0; for (let i = lowerBound(ts, a); i < n && ts[i] <= b; i++) if (os[i] > m) m = os[i]; return m; };
  let best = 0;
  // Small tolerance only: the clock is accurate, and entries can differ by just half a second.
  for (let d = -0.2; d <= 0.2001; d += 0.05) {
    let sc = 0, W = 0;
    for (const [t, w] of use) { const x = t + d; sc += w * peakIn(x - 0.04, x + 0.09) / (meanIn(x - 1.2, x + 1.2) + 1e-6); W += w; }
    best = Math.max(best, sc / W);
  }
  return best;
}

export class VersionPicker {
  private list: Version[] | null = null;
  private cur = 0;
  private key = '';
  private lastEval = 0;
  private wins: number[] = [];
  private since = 0;
  private ts: number[] = [];
  private os: number[] = [];
  private slow = 0;
  /** What happened last, for the test log. Never holds lyrics. */
  note = '';
  private readonly d: PickerDeps;

  constructor(deps: PickerDeps) { this.d = deps; }

  /** Is there more than one timing to choose between, so audio levels are worth sending? */
  get wanted(): boolean { return !!this.list; }

  stop(): void { this.list = null; this.ts = []; this.os = []; this.slow = 0; this.wins = []; }

  /** The song's lyrics were chosen: collect the timings to compare. */
  start(r: LrcRecord | null | undefined, key: string): void {
    this.stop();
    this.key = key; this.cur = 0; this.since = this.d.perfNow(); this.note = '';
    if (!r || r.picked || !timedLines(r).length) return;
    const D = this.d.media.duration, dur = r.duration || 0;
    const list: Version[] = [r, ...(r.alts || [])].map((x) => ({ r: x, times: lineTimes(x).map((t) => t + (x.shift || 0)) }));
    // Only an upload of another version (different length)? The extra length is usually at the
    // start (a longer intro) or at the end (a longer outro): let the audio decide between the two.
    const diff = D > 0 && dur > 0 ? Math.round((D - dur) * 10) / 10 : 0;
    if (!r.fit && !r.shift && Math.abs(diff) > 3 && Math.abs(diff) <= 25 && !list.some((v) => (v.r.duration || 0) > 0 && Math.abs((v.r.duration || 0) - D) <= 3)) {
      list.push({ r: { ...r, alts: undefined, shift: diff }, times: lineTimes(r).map((t) => t + diff) });
    }
    // Another version's timing (no words of this version to fit it to): it may be the same song at
    // another pace (a remake, a sped-up version), so the audio can also try it stretched to this length.
    const k = D > 0 && dur > 0 ? D / Math.max(dur, timingEnd(r) + 3) : 1;
    if (!r.fit && !r.shift && Math.abs(diff) > 25 && k >= 0.7 && k <= 1.4 && !this.d.store.get('nofit:' + key)) {
      const L = timedLines(r), v = { ...fitRecord(r, r, L.map((l) => l.text), L.map((l) => l.t), k, 0, null, D), votes: r.votes };
      if (L.length && L[L.length - 1].t * k <= D - 1) list.push({ r: v, times: lineTimes(v) });
    }
    // A fitted timing: its other fits.
    if (r.fit && r.fit.cands) {
      for (const [a, b] of r.fit.cands) {
        if (Math.abs(a - r.fit.a) < 0.005 && Math.abs(b - r.fit.b) < 0.3) continue;
        const v = refit(r, a, b); list.push({ r: v, times: lineTimes(v) });
      }
    }
    if (list.length > 1) { this.list = list; this.note = 'comparing ' + list.length + ' timings'; }
  }

  /** Vocal-range loudness readings at song positions t (seconds). */
  push(times: number[], levels: number[]): void {
    if (!this.list) return;
    for (let i = 0; i < times.length; i++) {
      const e = levels[i];
      if (!(e > 0)) continue;
      const o = Math.max(0, e - this.slow);
      this.slow += (e - this.slow) * 0.06;
      const t = times[i];
      if (this.ts.length && t < this.ts[this.ts.length - 1] - 0.5) { this.ts = []; this.os = []; } // seeked back
      this.ts.push(t); this.os.push(o);
    }
    if (this.ts.length > 4000 || (this.ts.length && this.ts[0] < this.ts[this.ts.length - 1] - WINDOW)) {
      const last = this.ts[this.ts.length - 1];
      let k = 0; while (k < this.ts.length && this.ts[k] < last - WINDOW) k++;
      this.ts.splice(0, k); this.os.splice(0, k);
    }
    this.tick();
  }

  private tick(): void {
    const list = this.list, now = this.d.perfNow();
    if (!list) return;
    if (now - this.since > 150000) { this.list = null; this.note = 'no clear answer, keeping the first timing'; return; }
    if (now - this.lastEval < 5000) return;
    this.lastEval = now;
    const ts = this.ts, os = this.os, n = ts.length;
    if (n < 300 || ts[n - 1] - ts[0] < 20) return;
    const pre = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + os[i];
    const scores = list.map((v) => score(v.times, ts, os, pre));
    if (scores.some((x) => x === null)) return;
    const vals = scores as number[];
    const order = vals.map((x, i) => [x, i] as [number, number]).sort((a, b) => b[0] - a[0]);
    this.note = 'scores ' + vals.map((x) => x.toFixed(2)).join(' / ');
    // Switching away from the best text match needs a clearer win than keeping it, three times in a row.
    const clear = order[0][0] >= order[1][0] * 1.2 && (order[0][1] === this.cur || order[0][0] >= vals[this.cur] * 1.3);
    this.wins.push(clear ? order[0][1] : -1);
    if (this.wins.length > 5) this.wins.shift();
    const same = (k: number) => this.wins.length >= k && this.wins.slice(-k).every((w) => w >= 0 && w === this.wins[this.wins.length - 1]);
    if (!same(3)) return;
    let win = this.wins[this.wins.length - 1];
    // Leaving a timing that more uploads share takes more: a much clearer win, five times in a row
    // (voices-only songs fool the onset check easily). Two or more uploads more: the audio doesn't
    // overrule them (e.g. five agreeing uploads against one).
    const vc = list[this.cur].r.votes || 1, vw = list[win].r.votes || 1;
    if (win !== this.cur && vc >= vw + 2) { this.list = null; this.note = 'kept: more uploads agree'; return; }
    // A bulk-copied timing never replaces one made for this recording on the audio's word alone
    // (beats fool the onset check when timings differ by a second here and there).
    if (win !== this.cur && list[win].r.bulk && !list[this.cur].r.bulk) { this.list = null; this.note = 'kept: the other timing is a bulk copy'; return; }
    if (win !== this.cur && vc > vw && !(same(5) && order[0][1] === win && order[0][0] >= vals[this.cur] * 1.5)) return;
    let chosen = list[win].r, others = list.filter((_, i) => i !== win).map((v) => v.r);
    // The audio prefers a timing with only line starts that's within half a second of one timed word
    // by word: keep the word timing, moved onto the line starts the audio prefers.
    if (!hasWordTiming(chosen) && !chosen.fit) {
      const k = list.findIndex((v, i) => i !== win && hasWordTiming(v.r) && !v.r.fit && closeTiming(v.r, chosen));
      if (k >= 0) {
        const w = list[k].r, o = textOffset(w, chosen);
        const sh = Math.round(((chosen.shift || 0) + (o ? o.med : 0)) * 100) / 100;
        others = list.filter((_, i) => i !== k).map((v) => v.r);
        chosen = { ...w, shift: Math.abs(sh) >= 0.05 ? sh : undefined };
        if (k === this.cur && Math.abs((chosen.shift || 0) - (w.shift || 0)) < 0.05) { win = k; chosen = w; }
        else win = -1; // (a timing not in the list)
      }
    }
    this.note = win === this.cur ? 'kept the first timing' : 'switched timing';
    if (win !== this.cur) this.d.apply(chosen);
    // Remember the choice so this song loads the right timing straight away next time.
    const saved = slimOf(chosen);
    saved.alts = others.map(slimOf); saved.picked = true; saved.altv = ALT_VERSION;
    const D = this.d.media.duration;
    this.d.store.set(this.key, { hit: true, at: this.d.now(), r: saved, durFor: D > 0 ? Math.round(D) : 0, ws: SPLIT_VERSION, wv: WORD_VERSION } satisfies CacheEntry);
    this.list = null;
  }
}
