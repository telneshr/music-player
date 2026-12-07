/* LRCLIB client.
   LRCLIB's rules for apps (lrclib.net/docs): one request at a time, waiting for each to finish,
   with a short pause in between (200-500 ms); when it answers "too many requests" (429) or "busy"
   (503), wait as long as it says (Retry-After) before asking again. Every request names this app
   in the Lrclib-Client header (browsers don't let a page set User-Agent). */

export const LRCLIB_API = 'https://lrclib.net/api';
export const LRCLIB_CLIENT = 'telnes-ytmusic-desktop';
export const LRC_GAP = 200; // ms between the end of one request and the start of the next

export type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal; method?: string; body?: string }) => Promise<{
  status: number; ok: boolean; headers: { get(name: string): string | null }; json(): Promise<any>; text(): Promise<string>;
}>;

export interface LrclibOptions {
  fetch?: FetchLike;
  /** Wall-clock milliseconds (Date.now by default). */
  now?: () => number;
  /** Waits ms (rejects when the signal aborts). */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  base?: string;
  gapMs?: number;
  /** Per-attempt timeouts in ms (first try, second try). */
  timeouts?: [number, number];
}

const abortError = () => new DOMException('Aborted', 'AbortError');

export function sleepFor(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) { reject(abortError()); return; }
    const stop = () => { clearTimeout(t); reject(abortError()); };
    const t = setTimeout(() => { if (signal) signal.removeEventListener('abort', stop); resolve(); }, Math.max(0, ms));
    if (signal) signal.addEventListener('abort', stop, { once: true });
  });
}

/** Seconds from a Retry-After header: a number of seconds or an HTTP date. NaN when absent. */
export function retryAfterSeconds(h: string | null, nowMs: number): number {
  if (h == null || h.trim() === '') return NaN;
  const s = Number(h.trim());
  if (Number.isFinite(s)) return Math.max(0, s);
  const d = Date.parse(h);
  return Number.isFinite(d) ? Math.max(0, (d - nowMs) / 1000) : NaN;
}

export type Params = Record<string, string | number | undefined | null>;

export class Lrclib {
  private readonly fetchFn: FetchLike;
  private readonly now: () => number;
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly base: string;
  private readonly gap: number;
  private readonly timeouts: [number, number];
  private chain: Promise<unknown> = Promise.resolve();
  private lastEnd = 0;
  /** No request starts before this time (ms, wall clock): set by Retry-After and failures. */
  pauseUntil = 0;
  // Answers are kept for the song being looked up: the lookup asks LRCLIB the same things several
  // times (the same search for word timing, alternatives, the fallback).
  private memo: { signal: AbortSignal | null; map: Map<string, Promise<any>> } = { signal: null, map: new Map() };

  constructor(opts: LrclibOptions = {}) {
    this.fetchFn = opts.fetch || ((url, init) => globalThis.fetch(url, init as RequestInit) as any);
    this.now = opts.now || (() => Date.now());
    this.sleep = opts.sleep || sleepFor;
    this.base = opts.base || LRCLIB_API;
    this.gap = opts.gapMs ?? LRC_GAP;
    this.timeouts = opts.timeouts || [9000, 12000];
  }

  /** GET /api/<path>; null for 404. Same question for the same lookup (signal): asked once. */
  get(path: 'get' | 'search', params: Params, signal: AbortSignal): Promise<any> {
    if (this.memo.signal !== signal) this.memo = { signal, map: new Map() };
    const key = path + '?' + Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => k + '=' + String(v).toLowerCase().replace(/\s+/g, ' ').trim()).sort().join('&');
    let p = this.memo.map.get(key);
    if (!p) {
      p = this.request(path, params, signal);
      this.memo.map.set(key, p);
      const memo = this.memo, pp = p;
      p.catch(() => { if (memo.map.get(key) === pp) memo.map.delete(key); }); // a failure is asked again next time
    }
    return p.then((v) => (Array.isArray(v) ? v.slice() : v)); // callers may add to the list
  }

  /** GET /api/get/<id>: one upload, by its id; null when there's none. (In the same line as the others.) */
  byId(id: number, signal: AbortSignal): Promise<any> {
    return this.request('get/' + Math.floor(id), {}, signal);
  }

  /** Runs one request after the previous one has finished, the gap, and any Retry-After pause. */
  private queue<T>(signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T> {
    const p = this.chain.then(async () => {
      await this.sleep(Math.max(this.lastEnd + this.gap, this.pauseUntil) - this.now(), signal); // a skipped song's requests drop out here
      try { return await run(); } finally { this.lastEnd = this.now(); }
    });
    this.chain = p.catch(() => {});
    return p;
  }

  private async request(path: string, params: Params, signal: AbortSignal): Promise<any> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    for (let attempt = 0; attempt < 2; attempt++) {
      const got = await this.queue(signal, async () => {
        const ctl = new AbortController();
        const onAbort = () => ctl.abort();
        signal.addEventListener('abort', onAbort);
        const timer = setTimeout(() => ctl.abort(), this.timeouts[attempt ? 1 : 0]);
        try {
          const res = await this.fetchFn(`${this.base}/${path}?${qs}`, { headers: { 'Lrclib-Client': LRCLIB_CLIENT }, signal: ctl.signal });
          // The whole answer is read before the next request starts.
          return { status: res.status, ok: res.ok, wait: retryAfterSeconds(res.headers.get('Retry-After'), this.now()), data: res.ok ? await res.json() : null };
        } catch (err) {
          // No answer at all (a network hiccup, a timeout, or a refusal the page isn't allowed to
          // read): one more try after a short pause; if that fails too, give LRCLIB a real rest.
          if (!signal.aborted) this.pauseUntil = Math.max(this.pauseUntil, this.now() + (attempt ? 10000 : 1500));
          if (attempt || signal.aborted) throw err;
          return null;
        } finally {
          clearTimeout(timer);
          signal.removeEventListener('abort', onAbort);
        }
      });
      if (!got) continue; // no answer: tried once more (after the pause above)
      if (got.status === 404) return null;
      if (got.status === 429 || got.status >= 500) {
        const sec = got.wait > 0 ? got.wait : got.status === 429 ? 30 : 1.5;
        this.pauseUntil = Math.max(this.pauseUntil, this.now() + sec * 1000);
        if (got.status !== 429 && attempt === 0 && sec <= 5) continue; // briefly busy: once more, after its pause
        throw new LrclibError(got.status, sec);
      }
      if (!got.ok) throw new LrclibError(got.status, 0);
      return got.data;
    }
    return null;
  }
}

export class LrclibError extends Error {
  readonly status: number;
  readonly retryAfter: number;
  constructor(status: number, retryAfter: number) {
    super('LRCLIB HTTP ' + status);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}
