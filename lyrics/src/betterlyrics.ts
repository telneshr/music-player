/* The Better Lyrics API (api.betterlyrics.org), from the project behind Unison: timed lyrics found by
   the song's name, artist, album and length. Songs it hasn't already got ready can need a key, which
   this app doesn't have, so those simply count as not found. The answer has only the timed text: no
   page to link to and nobody to name, so its credit links to the project (see the view's credit
   line). LYRICS_PRIORITY says when it's shown. It takes requests from apps, and from web pages only
   at YouTube Music's address, so in the app the host asks it (see useFetch). */
import { norm } from './text.ts';
import { lengthKnown, nameToAsk, parseTTML, timingOf, toLyricsfile } from './unison.ts';
import type { FetchLike } from './lrclib.ts';
import type { Store } from './cache.ts';
import type { LrcRecord, Media, UnisonCredit } from './types.ts';

export const BETTER_LYRICS_API = 'https://api.betterlyrics.org';
const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_MS = 30 * DAY_MS; // how long lyrics found here are used before asking again
const MISS_MS = DAY_MS; // and how long a song it didn't have isn't asked about
const TIMEOUT_MS = 6000;

/** An answer as a lyrics record, or null when it has nothing to show. */
export function apiRecordOf(ttml: string, media: Pick<Media, 'title' | 'artist' | 'album' | 'duration' | 'videoId'>): LrcRecord | null {
  const lines = parseTTML(ttml);
  if (!lines.some((l) => l.text)) return null;
  const timing = timingOf(lines);
  const credit: UnisonCredit = { id: 0, video: '', name: '', key: '', confidence: 'high', timing, api: true };
  return {
    id: 'betterlyrics:' + (media.videoId || norm(media.artist) + '|' + norm(media.title)),
    trackName: media.title, artistName: media.artist, albumName: media.album || undefined,
    duration: media.duration > 0 ? media.duration : undefined, instrumental: false,
    syncedLyrics: null, plainLyrics: null, lyricsfile: toLyricsfile(lines), hasWordSync: timing !== 'line', unison: credit,
  };
}

export interface BetterLyricsOptions {
  fetch?: FetchLike;
  now?: () => number;
  base?: string;
  /** How long to wait for the song's length before giving up on asking (ms). */
  durationWaitMs?: number;
}
// (v: how the answer was looked for. A song not found before the way of asking changed, below, is
// asked again now instead of waiting out its day.)
interface Saved { at: number; r: LrcRecord | null; v?: number }
const LOOK_VERSION = 3;

export class BetterLyricsApi {
  private readonly store: Store;
  private fetchFn: FetchLike;
  private readonly now: () => number;
  private readonly base: string;
  private readonly durationWaitMs: number;
  private pauseUntil = 0;

  constructor(store: Store, o: BetterLyricsOptions = {}) {
    this.store = store;
    this.fetchFn = o.fetch || ((url, init) => globalThis.fetch(url, init as RequestInit) as any);
    this.now = o.now || (() => Date.now());
    this.base = o.base || BETTER_LYRICS_API;
    this.durationWaitMs = o.durationWaitMs ?? 2500;
  }

  private keyOf(m: Media) { return 'betterapi|' + (m.videoId || norm(m.artist) + '|' + norm(m.title)); }
  /** Forgets what was saved for this song, so it's asked anew (the "Search again" button). */
  forget(m: Media): void { this.store.remove(this.keyOf(m)); }

  /** Set by the host: how to ask, when something other than this page has to. */
  useFetch(fetch: FetchLike): void { this.fetchFn = fetch; }

  /** Its lyrics for this song, or null. Never fails: without it, the other sources' answers stand. */
  async find(media: Media, signal: AbortSignal): Promise<LrcRecord | null> {
    if (!media.title || !media.artist) return null;
    const m = { ...media }, key = this.keyOf(m);
    const saved = this.store.get<Saved>(key);
    if (saved && (saved.r || saved.v === LOOK_VERSION) && this.now() - saved.at < (saved.r ? KEEP_MS : MISS_MS)) return saved.r;
    try {
      return await this.look(m, media, key, signal, saved);
    } catch {
      return saved ? saved.r : null;
    }
  }

  private async look(m: Media, live: Media, key: string, signal: AbortSignal, saved: Saved | null): Promise<LrcRecord | null> {
    if (this.now() < this.pauseUntil) return saved ? saved.r : null;
    if (!(live.duration > 0)) await lengthKnown(live, signal, this.durationWaitMs, this.now);
    const duration = live.duration > 0 ? Math.round(live.duration) : 0;
    const c = duration && !signal.aborted ? nameToAsk(m) : null; // (without the length it could be another version)
    if (!c) return saved ? saved.r : null;
    const params: Record<string, string> = { s: c.t, a: c.a, d: String(duration) };
    // The album as the player names it can lead the API to another entry of the same song: one it
    // hasn't got ready (401), or one with the words but no timing. Then it's asked once more without
    // the album, which finds the song by name, artist and length alone.
    // Last, the song's own name as the album: a single is usually named after its song, and a music
    // video comes with no album at all.
    const more = () => !r && !signal.aborted && this.now() >= this.pauseUntil;
    let r = await this.ask(m.album ? { ...params, al: m.album } : params, m, duration, signal);
    if (more() && m.album) r = await this.ask(params, m, duration, signal);
    if (more() && norm(m.album) !== norm(c.t)) r = await this.ask({ ...params, al: c.t }, m, duration, signal);
    this.store.set(key, { at: this.now(), r, v: LOOK_VERSION } satisfies Saved);
    return r;
  }

  private async ask(params: Record<string, string>, m: Media, duration: number, signal: AbortSignal): Promise<LrcRecord | null> {
    const ctl = new AbortController(), stop = () => ctl.abort();
    signal.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, TIMEOUT_MS);
    try {
      const res = await this.fetchFn(`${this.base}/getLyrics?${new URLSearchParams(params)}`, { signal: ctl.signal });
      if (res.status === 429) {
        const wait = Number(res.headers.get('Retry-After'));
        this.pauseUntil = this.now() + (wait > 0 ? wait : 60) * 1000;
      }
      const missing = res.status === 401 || res.status === 403 || res.status === 404;
      if (!res.ok && !missing) throw new Error('Better Lyrics HTTP ' + res.status);
      const body = missing ? null : await res.json() as { ttml?: unknown } | null;
      return body && typeof body.ttml === 'string' ? apiRecordOf(body.ttml, { ...m, duration }) : null;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
    }
  }
}
