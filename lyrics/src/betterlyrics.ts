/* The Better Lyrics API (api.betterlyrics.org), from the project behind Unison: timed lyrics found by
   the song's name, artist, album and length. Songs it hasn't already got ready can need a key, which
   this app doesn't have, so those simply count as not found. The answer has only the timed text: no
   page to link to and nobody to name, so its credit links to the project (see the view's credit
   line). LYRICS_PRIORITY says when it's shown. It takes requests from apps, and from web pages only
   at YouTube Music's address, so in the app the host asks it (see useFetch). */
import { norm } from './text.ts';
import { isEastern } from './readings.ts';
import { lengthKnown, nameToAsk, parseTTML, timingOf, toLyricsfile, translationsInTTML, readingsInTTML } from './unison.ts';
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
  const timing = timingOf(lines), sentTrs = translationsInTTML(ttml, lines), sentReads = readingsInTTML(ttml, lines);
  const credit: UnisonCredit = { id: 0, video: '', name: '', key: '', confidence: 'high', timing, api: true };
  return {
    id: 'betterlyrics:' + (media.videoId || norm(media.artist) + '|' + norm(media.title)),
    trackName: media.title, artistName: media.artist, albumName: media.album || undefined,
    duration: media.duration > 0 ? media.duration : undefined, instrumental: false,
    syncedLyrics: null, plainLyrics: null, lyricsfile: toLyricsfile(lines), hasWordSync: timing !== 'line', unison: credit,
    ...(sentTrs ? { sentTrs } : {}), ...(sentReads ? { sentReads } : {}),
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
// (tr: saved since its translations are read too, 2026-12-28; rd: and its readings in Latin letters, 2026-12-31.)
interface Saved { at: number; r: LrcRecord | null; v?: number; tr?: boolean; rd?: boolean }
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

  /** The translations sent with this song's lyrics. For lyrics saved before those were read it's asked once more,
   *  and only the translations are taken: the lyrics and their timing stay as they are. */
  async translations(media: Media, signal: AbortSignal): Promise<LrcRecord['sentTrs'] | null> {
    const m = { ...media }, key = this.keyOf(m), saved = this.store.get<Saved>(key);
    if (!saved || !saved.r) return null;
    if (saved.tr) return saved.r.sentTrs || null;
    try {
      const r = await this.answer(m, media, signal);
      if (r === undefined || signal.aborted) return null;
      const sentTrs = (r && r.sentTrs) || undefined;
      this.store.set(key, { ...saved, r: { ...saved.r, ...(sentTrs ? { sentTrs } : {}) }, tr: true } satisfies Saved);
      return sentTrs || null;
    } catch { return null; }
  }
  /** The same, as far as they're saved. */
  savedTranslations(media: Media): LrcRecord['sentTrs'] | null { return this.store.get<Saved>(this.keyOf(media))?.r?.sentTrs || null; }

  /** The readings in Latin letters sent with this song's lyrics. For Chinese, Japanese and Korean lyrics saved before
   *  those were read it's asked once more, and only the readings are taken, as with the translations. */
  async readings(media: Media, signal: AbortSignal): Promise<LrcRecord['sentReads'] | null> {
    const m = { ...media }, key = this.keyOf(m), saved = this.store.get<Saved>(key);
    if (!saved || !saved.r) return null;
    if (saved.rd || saved.r.sentReads || !isEastern(saved.r.lyricsfile)) return saved.r.sentReads || null;
    try {
      const r = await this.answer(m, media, signal);
      if (r === undefined || signal.aborted) return null;
      const sentReads = (r && r.sentReads) || undefined, now = this.store.get<Saved>(key) || saved;
      this.store.set(key, { ...now, r: { ...saved.r, ...now.r, ...(sentReads ? { sentReads } : {}) }, rd: true } satisfies Saved);
      return sentReads || null;
    } catch { return null; }
  }

  private async look(m: Media, live: Media, key: string, signal: AbortSignal, saved: Saved | null): Promise<LrcRecord | null> {
    const r = await this.answer(m, live, signal);
    if (r === undefined) return saved ? saved.r : null;
    this.store.set(key, { at: this.now(), r, v: LOOK_VERSION, tr: true, rd: true } satisfies Saved);
    return r;
  }

  // (undefined: it couldn't be asked now.)
  private async answer(m: Media, live: Media, signal: AbortSignal): Promise<LrcRecord | null | undefined> {
    if (this.now() < this.pauseUntil) return undefined;
    if (!(live.duration > 0)) await lengthKnown(live, signal, this.durationWaitMs, this.now);
    const duration = live.duration > 0 ? Math.round(live.duration) : 0;
    const c = duration && !signal.aborted ? nameToAsk(m) : null; // (without the length it could be another version)
    if (!c) return undefined;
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
