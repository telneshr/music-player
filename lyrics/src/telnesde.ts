/* Word timings from telnes.de, the user's own site (its code: Documents\telnes\telnes-de). It keeps
   only the times (a "telnes timing 2" file, see owntiming.ts) for an LRCLIB upload, by its id, never
   lyrics: the words come from LRCLIB here. A timing is used only when it was made for exactly the
   words LRCLIB has now (the same upload and the same text check). */
import { parseTiming, textCheck, textLines, type OwnTiming } from './owntiming.ts';
import { candidates } from './match.ts';
import { norm } from './text.ts';
import type { FetchLike } from './lrclib.ts';
import type { LrcRecord } from './types.ts';

/** Where telnes.de's API answers. */
export const TELNES_DE = 'https://telnes.de';
/** Lets telnes read (it ships in the app, so it keeps out passers-by, not the determined). */
const READ_KEY = '5ykdNBnFk2jttPqpBfqD5WoDJ-GGN76w';
const TIMEOUT_MS = 10000;

export type SharedTiming = { f: OwnTiming } | 'none' | 'mismatch' | 'failed';

/** The timing telnes.de has for this LRCLIB upload, checked against the upload's words. */
export async function sharedTiming(fetchFn: FetchLike, base: LrcRecord, signal?: AbortSignal): Promise<SharedTiming> {
  const id = Number(base.id);
  if (!(id > 0)) return 'none';
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  const t = setTimeout(stop, TIMEOUT_MS);
  if (signal) signal.addEventListener('abort', stop, { once: true });
  let text: string;
  try {
    const res = await fetchFn(`${TELNES_DE}/api/timing/${id}`, { headers: { 'X-Telnes-Key': READ_KEY }, signal: ctl.signal });
    if (res.status === 404) return 'none';
    if (!res.ok) return 'failed';
    text = await res.text();
  } catch {
    return 'failed';
  } finally {
    clearTimeout(t);
    if (signal) signal.removeEventListener('abort', stop);
  }
  return checkShared(base, text);
}

/** The names of telnes.de's songs that match one playing, with its LRCLIB upload: for when LRCLIB gave this
 *  PC another upload of the song than the one timed there (it often holds several, 2026-12-24). The same
 *  title (without "feat." and the like), an artist in common, and the same version (a remix or a live one
 *  isn't the song). Its length is checked by whoever uses the timing. Null: none; 'failed': no answer. */
export async function sharedUpload(fetchFn: FetchLike, title: string, artist: string, signal?: AbortSignal): Promise<number | null | 'failed'> {
  const want = candidates(title, artist).map((c) => norm(c.t));
  // (The shortest of the names, so that one with fewer words is found as well.)
  const q = want.filter(Boolean).sort((a, b) => a.length - b.length)[0];
  if (!q) return null;
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  const t = setTimeout(stop, TIMEOUT_MS);
  if (signal) signal.addEventListener('abort', stop, { once: true });
  try {
    const res = await fetchFn(`${TELNES_DE}/api/search?q=${encodeURIComponent(q)}`, { signal: ctl.signal });
    const list: unknown = res.ok ? await res.json() : null;
    if (!Array.isArray(list)) return 'failed';
    const hit = list.find((x) => x && x.timed === true && Number(x.lrclib) > 0 && sameSong(title, artist, String(x.title || ''), String(x.artists || '')));
    return hit ? Number(hit.lrclib) : null;
  } catch {
    return 'failed';
  } finally {
    clearTimeout(t);
    if (signal) signal.removeEventListener('abort', stop);
  }
}
// Names as compared: no accents, and one way to write "đ" (d, dj).
const plain = (s: string) => norm(s).replace(/đ|dj/g, 'd');
const artistsOf = (s: string) => s.split(/\s*(?:,|;|&|\/|•|\s+x\s+|\bfeat\.?|\bft\.?|\bfeaturing\b|\band\b)\s*/i).map((a) => plain(a.replace(/\s*-\s*topic$/i, ''))).filter(Boolean);
const OTHER_VERSION = /\b(remix|live|acoustic|instrumental|karaoke|cover|sped|slowed|nightcore|extended)\b/g;
const versionOf = (s: string) => [...new Set(norm(s).match(OTHER_VERSION) || [])].sort().join(' ');
export function sameSong(title: string, artist: string, title2: string, artist2: string): boolean {
  if (versionOf(title) !== versionOf(title2)) return false;
  const mine = candidates(title, artist), theirs = candidates(title2, artist2);
  const names = (list: typeof mine) => new Set(list.map((c) => plain(c.t)).filter(Boolean));
  const people = (list: typeof mine) => new Set(list.flatMap((c) => artistsOf(c.a)));
  const a = names(mine), b = names(theirs), p = people(mine), q = people(theirs);
  return [...a].some((x) => b.has(x)) && [...p].some((x) => q.has(x));
}

/** The score telnes.de has for a song's lyrics: for which source, out of 10, notes, explicit. */
export interface SiteReview { source: string; score: number; notes: string[]; explicit: boolean | null }

/** telnes.de's score for a song, found by telnes' song key, else by the LRCLIB upload shown. Null: none. */
export async function sharedReview(fetchFn: FetchLike, key: string, lrclib: number, signal?: AbortSignal): Promise<SiteReview | null> {
  return readReview(await siteSong(fetchFn, key, lrclib, signal));
}

/** Who sings which line, as set by hand and approved on telnes.de: line numbers of an LRCLIB upload's
 *  lines (textLines, from 0), never words; "who" a name or a place (v1 left, v2 right...). */
export interface SiteSpeakers { lrclib: number; list: { line: number; who: string }[] }
export function readSpeakers(song: unknown): SiteSpeakers | null {
  if (!song || typeof song !== 'object') return null;
  const s = song as { lrclib?: unknown; speakers?: unknown };
  const lrclib = Number(s.lrclib);
  if (!(lrclib > 0) || !Array.isArray(s.speakers)) return null;
  const list = s.speakers.filter((x): x is { line: number; who: string } => !!x && typeof x === 'object'
    && Number.isInteger((x as { line?: unknown }).line) && (x as { line: number }).line >= 0 && typeof (x as { who?: unknown }).who === 'string')
    .map((x) => ({ line: x.line, who: x.who.slice(0, 40) }));
  return { lrclib, list };
}

/** telnes.de's facts about a song (with the app's key: its score and speakers too), by song key, else by
 *  the LRCLIB upload shown. Null: none; 'failed': no answer (which isn't "none": it's asked again later). */
export async function siteSong(fetchFn: FetchLike, key: string, lrclib: number, signal?: AbortSignal): Promise<unknown> {
  const ask = async (q: string): Promise<unknown> => {
    const ctl = new AbortController();
    const stop = () => ctl.abort();
    const t = setTimeout(stop, TIMEOUT_MS);
    if (signal) signal.addEventListener('abort', stop, { once: true });
    try {
      const res = await fetchFn(`${TELNES_DE}/api/song?${q}`, { headers: { 'X-Telnes-Key': READ_KEY }, signal: ctl.signal });
      return res.ok ? await res.json() : res.status === 404 ? null : 'failed';
    } catch {
      return 'failed';
    } finally {
      clearTimeout(t);
      if (signal) signal.removeEventListener('abort', stop);
    }
  };
  let song = await ask('key=' + encodeURIComponent(key));
  if (song === 'failed') return song;
  if (!readReview(song) && lrclib > 0) { const other = await ask('lrclib=' + lrclib); if (other && (other !== 'failed' || !song)) song = other; }
  return song;
}

/** A whole lyrics entry moved by hand: which entry (its id, as "lrcred:…" or an LRCLIB number) and by how
 *  much (ms, later when more than 0). The site keeps one per song. */
export interface SiteShift { entry: string; ms: number }
/** An entry's id. Better Lyrics' without a video is "betterlyrics:artist|title", so letters of any script
 *  and spaces come in it (telnes.de checks the same way). */
export const SHIFT_ENTRY = /^(?:\d{1,12}|(?:lrcred|betterlyrics|unison|amll):[\p{L}\p{N}\p{M}_.| -]{1,160})$/u;
export const SHIFT_MAX_MS = 30000;
export function readShift(song: unknown): SiteShift | null {
  if (!song || typeof song !== 'object') return null;
  const x = (song as { shift?: unknown }).shift as { entry?: unknown; ms?: unknown } | null | undefined;
  if (!x || typeof x !== 'object' || typeof x.entry !== 'string' || !SHIFT_ENTRY.test(x.entry)) return null;
  const ms = Number(x.ms);
  if (!Number.isInteger(ms) || ms === 0 || Math.abs(ms) > SHIFT_MAX_MS) return null;
  return { entry: x.entry, ms };
}

/** A song answer's review, checked; null when it has none (or it's odd). */
export function readReview(song: unknown): SiteReview | null {
  if (!song || typeof song !== 'object') return null;
  const s = song as { source?: unknown; review?: unknown };
  const r = s.review as { score?: unknown; notes?: unknown; explicit?: unknown } | null | undefined;
  if (!r || typeof r !== 'object' || typeof s.source !== 'string' || !s.source) return null;
  // (No score, or 0, is a check without one: 2026-12-10.)
  const score = r.score == null ? 0 : Number(r.score);
  if (!Number.isInteger(score) || score < 0 || score > 10) return null;
  const notes = (Array.isArray(r.notes) ? r.notes : []).filter((x): x is string => typeof x === 'string' && !!x.trim()).slice(0, 20);
  return { source: s.source, score, notes, explicit: typeof r.explicit === 'boolean' ? r.explicit : null };
}

/** A timing file for this upload, if it was made for exactly its words now. */
export function checkShared(base: LrcRecord, text: string): SharedTiming {
  const f = parseTiming(text);
  if (!f) return 'failed';
  const lines = textLines(base);
  if (f.lrclib !== Number(base.id) || f.check !== textCheck(lines) || f.lines.length !== lines.length) return 'mismatch';
  return { f };
}
