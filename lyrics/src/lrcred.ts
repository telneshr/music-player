/* lrc.red: a library of timed lyrics (by line, and for many songs by word or syllable), each song
   found by its ISRC. It's the library behind the Better Lyrics API, so their answers often agree,
   but it also has songs that API doesn't hand out. Its terms ask apps to name themselves (the host
   sends the app's name, a link and a way to reach its maker) and to link to lrc.red wherever its
   lyrics show: the credit line links to the song's page there. A song is found with one search by
   name and artist, the hit of the same length is taken, and its TTML file read: two requests. */
import { norm } from './text.ts';
import { isEastern } from './readings.ts';
import { extraGuest, scoreResult } from './match.ts';
import { lengthKnown, markGuest, nameToAsk, parseTTML, timingOf, toLyricsfile, translationsInTTML, readingsInTTML } from './unison.ts';
import type { FetchLike } from './lrclib.ts';
import type { Store } from './cache.ts';
import type { LrcRecord, Media, UnisonCredit } from './types.ts';

export const LRC_RED = 'https://lrc.red';
const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_MS = 30 * DAY_MS; // how long lyrics found here are used before asking again
const MISS_MS = DAY_MS; // and how long a song it didn't have isn't asked about
const TIMEOUT_MS = 6000;
const MATCH_MIN = 90; // a hit's name and artist must agree this well (see scoreResult)
const LENGTH_OFF_S = 3; // and its length this closely

/** An ISRC: two letters, three letters or digits, seven digits (the id of a song's page there). */
export const isIsrc = (s: unknown): s is string => typeof s === 'string' && /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(s);
/** The song's page on lrc.red. */
export const lrcRedPage = (isrc: string) => LRC_RED + '/s/' + isrc;

interface Hit { isrc?: unknown; title?: unknown; artist?: unknown; album?: unknown; duration?: unknown }

/** The hit that is this song, or null: the same name and artist, and the same length. */
export function pickHit(hits: Hit[], media: Pick<Media, 'title' | 'artist'>, duration: number): Hit | null {
  const c = nameToAsk({ title: media.title, artist: media.artist, album: '', duration });
  if (!c || !(duration > 0)) return null;
  let best: Hit | null = null, bestScore = -Infinity, bestExtra = true;
  for (const h of hits) {
    if (!h || !isIsrc(h.isrc) || typeof h.title !== 'string' || typeof h.artist !== 'string') continue;
    const len = Number(h.duration);
    if (!(len > 0) || Math.abs(len - duration) > LENGTH_OFF_S) continue;
    // Scored as an upload whose words hold its own title (the hit has no words yet), so only the
    // name, artist and length count.
    const s = scoreResult({ trackName: h.title, artistName: h.artist, duration: len, plainLyrics: h.title }, c, duration) - Math.abs(len - duration);
    // (Among those that are this song, one without a guest the player doesn't name comes first.)
    const extra = extraGuest(media.title, media.artist, h.title, h.artist);
    if (s >= MATCH_MIN && (extra === bestExtra ? s > bestScore : !extra)) { best = h; bestScore = s; bestExtra = extra; }
  }
  return best;
}

/** Its TTML file as a lyrics record, or null when it has nothing to show. */
export function lrcRedRecordOf(ttml: string, hit: { isrc: string; title?: unknown; artist?: unknown; album?: unknown; duration?: unknown }): LrcRecord | null {
  const lines = parseTTML(ttml);
  if (!lines.some((l) => l.text)) return null;
  const timing = timingOf(lines), sentTrs = translationsInTTML(ttml, lines), sentReads = readingsInTTML(ttml, lines);
  const credit: UnisonCredit = { id: 0, video: '', name: '', key: '', confidence: 'high', timing, api: true, lrcred: hit.isrc };
  const len = Number(hit.duration);
  return {
    id: 'lrcred:' + hit.isrc,
    trackName: typeof hit.title === 'string' ? hit.title : undefined,
    artistName: typeof hit.artist === 'string' ? hit.artist : undefined,
    albumName: typeof hit.album === 'string' ? hit.album : undefined,
    duration: len > 0 ? Math.round(len * 100) / 100 : undefined, instrumental: false,
    syncedLyrics: null, plainLyrics: null, lyricsfile: toLyricsfile(lines), hasWordSync: timing !== 'line', unison: credit,
    ...(sentTrs ? { sentTrs } : {}), ...(sentReads ? { sentReads } : {}),
  };
}

export interface LrcRedOptions {
  fetch?: FetchLike;
  now?: () => number;
  base?: string;
  /** How long to wait for the song's length before giving up on asking (ms). */
  durationWaitMs?: number;
}
// (v: set since another version with a guest isn't taken first: one saved before is looked for again.)
// (tr: saved since its translations are read too, 2026-12-28; rd: and its readings in Latin letters, 2026-12-31.)
interface Saved { at: number; r: LrcRecord | null; v?: number; tr?: boolean; rd?: boolean }
const LOOK_VERSION = 1;

export class LrcRed {
  private readonly store: Store;
  private fetchFn: FetchLike;
  private readonly now: () => number;
  private readonly base: string;
  private readonly durationWaitMs: number;
  private pauseUntil = 0;

  constructor(store: Store, o: LrcRedOptions = {}) {
    this.store = store;
    this.fetchFn = o.fetch || ((url, init) => globalThis.fetch(url, init as RequestInit) as any);
    this.now = o.now || (() => Date.now());
    this.base = o.base || LRC_RED;
    this.durationWaitMs = o.durationWaitMs ?? 2500;
  }

  private keyOf(m: Media) { return 'lrcred|' + (m.videoId || norm(m.artist) + '|' + norm(m.title)); }
  /** Forgets what was saved for this song, so it's asked anew (the "Search again" button). */
  forget(m: Media): void { this.store.remove(this.keyOf(m)); }

  /** Set by the host: it asks, so it can name the app as lrc.red's terms ask. */
  useFetch(fetch: FetchLike): void { this.fetchFn = fetch; }

  /** Its lyrics for this song, or null. Never fails: without it, the other sources' answers stand. */
  async find(media: Media, signal: AbortSignal): Promise<LrcRecord | null> {
    return markGuest(await this.found(media, signal), media);
  }

  private async found(media: Media, signal: AbortSignal): Promise<LrcRecord | null> {
    if (!media.title || !media.artist) return null;
    const m = { ...media }, key = this.keyOf(m);
    const saved = this.store.get<Saved>(key);
    const stale = !!saved && !!saved.r && saved.v !== LOOK_VERSION && extraGuest(media.title, media.artist, saved.r.trackName, saved.r.artistName);
    if (saved && !stale && this.now() - saved.at < (saved.r ? KEEP_MS : MISS_MS)) return saved.r;
    try {
      if (this.now() < this.pauseUntil) return saved ? saved.r : null;
      if (!(media.duration > 0)) await lengthKnown(media, signal, this.durationWaitMs, this.now);
      const duration = media.duration > 0 ? media.duration : 0;
      const c = duration && !signal.aborted ? nameToAsk(m) : null; // (without the length it could be another version)
      if (!c) return saved ? saved.r : null;
      const found = await this.ask(`/search.json?q=${encodeURIComponent(c.t + ' ' + c.a)}`, signal, 'json') as { hits?: unknown } | null;
      const hit = found && Array.isArray(found.hits) ? pickHit(found.hits as Hit[], m, duration) : null;
      let r: LrcRecord | null = null;
      if (hit && !signal.aborted) {
        const ttml = await this.ask(`/s/${hit.isrc}.ttml`, signal, 'text');
        r = typeof ttml === 'string' ? lrcRedRecordOf(ttml, hit as Hit & { isrc: string }) : null;
      }
      if (signal.aborted) return saved ? saved.r : null;
      this.store.set(key, { at: this.now(), r, v: LOOK_VERSION, tr: true, rd: true } satisfies Saved);
      return r;
    } catch {
      return saved ? saved.r : null;
    }
  }

  /** The translations in this song's file. For lyrics saved before those were read the file is read once more,
   *  and only the translations are taken: the lyrics and their timing stay as they are. */
  async translations(media: Media, signal: AbortSignal): Promise<LrcRecord['sentTrs'] | null> {
    const key = this.keyOf(media), saved = this.store.get<Saved>(key), isrc = saved?.r?.unison?.lrcred;
    if (!saved || !saved.r) return null;
    if (saved.tr || !isIsrc(isrc)) return saved.r.sentTrs || null;
    if (this.now() < this.pauseUntil) return null;
    try {
      const ttml = await this.ask(`/s/${isrc}.ttml`, signal, 'text');
      if (signal.aborted) return null;
      const sentTrs = (typeof ttml === 'string' && lrcRedRecordOf(ttml, { isrc })?.sentTrs) || undefined;
      this.store.set(key, { ...saved, r: { ...saved.r, ...(sentTrs ? { sentTrs } : {}) }, tr: true } satisfies Saved);
      return sentTrs || null;
    } catch { return null; }
  }
  /** The readings in Latin letters sent with this song's lyrics. For Chinese, Japanese and Korean lyrics saved before
   *  those were read it's asked once more, and only the readings are taken, as with the translations. */
  async readings(media: Media, signal: AbortSignal): Promise<LrcRecord['sentReads'] | null> {
    const key = this.keyOf(media), saved = this.store.get<Saved>(key), isrc = saved?.r?.unison?.lrcred;
    if (!saved || !saved.r) return null;
    if (saved.rd || saved.r.sentReads || !isIsrc(isrc) || !isEastern(saved.r.lyricsfile)) return saved.r.sentReads || null;
    if (this.now() < this.pauseUntil) return null;
    try {
      const ttml = await this.ask(`/s/${isrc}.ttml`, signal, 'text');
      if (signal.aborted) return null;
      const sentReads = (typeof ttml === 'string' && lrcRedRecordOf(ttml, { isrc })?.sentReads) || undefined, now = this.store.get<Saved>(key) || saved;
      this.store.set(key, { ...now, r: { ...saved.r, ...now.r, ...(sentReads ? { sentReads } : {}) }, rd: true } satisfies Saved);
      return sentReads || null;
    } catch { return null; }
  }
  /** The translations again, as far as they're saved. */
  savedTranslations(media: Media): LrcRecord['sentTrs'] | null { return this.store.get<Saved>(this.keyOf(media))?.r?.sentTrs || null; }

  // The answer, or null when lrc.red hasn't got it. Throws when it couldn't be asked.
  private async ask(path: string, signal: AbortSignal, as: 'json' | 'text'): Promise<unknown> {
    const ctl = new AbortController(), stop = () => ctl.abort();
    signal.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, TIMEOUT_MS);
    try {
      const res = await this.fetchFn(this.base + path, { signal: ctl.signal });
      if (res.status === 429) {
        const wait = Number(res.headers.get('Retry-After'));
        this.pauseUntil = this.now() + (wait > 0 ? wait : 60) * 1000;
      }
      if (res.status === 404) return null;
      if (!res.ok) throw new Error('lrc.red HTTP ' + res.status);
      return as === 'json' ? await res.json() : await res.text();
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
    }
  }
}
