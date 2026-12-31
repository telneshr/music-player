/* AMLL TTML DB (github.com/amll-dev/amll-ttml-db): a free library of lyrics timed word by word by
   hand and checked by its reviewers, mostly for songs on NetEase Cloud Music. What its contributors
   made is shared under CC0. It asks, without requiring it, that apps link to it or name the person
   who timed each file: the credit line does both.
   It has no search. Its list of songs (about 2 MB, names and artists only) is read when the lyrics
   start and again once a day, and kept in memory; songs are looked for in it here, so nothing about
   what's playing leaves the app until a song is found in it. Then that one song's file is read.
   The list has no song lengths, and a file ends where its last line does, so another version of a
   song is told apart by its name ("Remix", "Live") and by its timing: lines past this song's end, or
   ending long before it. LYRICS_PRIORITY says when these lyrics are shown. */
import { scoreResult, type Cand } from './match.ts';
import { lengthKnown, markGuest, nameToAsk, parseTTML, readingsInTTML, timingOf, toLyricsfile } from './unison.ts';
import { norm, variantOf } from './text.ts';
import { isEastern } from './readings.ts';
import type { FetchLike } from './lrclib.ts';
import type { Store } from './cache.ts';
import type { Line, LrcRecord, Media, UnisonCredit } from './types.ts';

/** Where its files are read from (the lyrics page may reach this folder only). */
export const AMLL_DB = 'https://raw.githubusercontent.com/amll-dev/amll-ttml-db/refs/heads/main/';
const INDEX_PATH = 'metadata/raw-lyrics-index.jsonl';
const DAY_MS = 24 * 60 * 60 * 1000;
const REFRESH_MS = DAY_MS; // the list of songs is read again after this long
const RETRY_MS = 60 * 1000; // and, when it couldn't be read, tried again after this long
const KEEP_MS = 30 * DAY_MS; // how long lyrics found here are used before reading the file again
const MISS_MS = DAY_MS; // and how long a song found in the list whose file didn't fit isn't tried
const INDEX_TIMEOUT_MS = 20000;
const FILE_TIMEOUT_MS = 6000;
const MATCH_MIN = 90; // a song's name and artist must agree this well (see scoreResult)
const TRY_MAX = 2; // songs in the list tried at most, best first
// Lyrics ending before this share of the song are for a shorter version (or only part of the song).
const EARLY_SHARE = 0.6;

// The platforms whose folders hold each song's latest file, by the song's id there. NetEase's is
// the one its reviewers check, so it's read first.
const FOLDERS = [['ncm', 'ncmMusicId', 'ncm-lyrics'], ['am', 'appleMusicId', 'am-lyrics'], ['spotify', 'spotifyId', 'spotify-lyrics'], ['qq', 'qqMusicId', 'qq-lyrics']] as const;
type Platform = typeof FOLDERS[number][0];
const ID = /^[A-Za-z0-9]{1,40}$/;
const RAW_FILE = /^[A-Za-z0-9_-]{1,80}\.ttml$/;
/** A GitHub login, as GitHub allows them. */
export const isGithubLogin = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(s);

/** One song in the list. */
export interface AmllSong {
  names: string[];
  artists: string[];
  ids: Partial<Record<Platform, string>>;
  /** The file as it was first sent in (when no platform folder has it). */
  raw: string;
  /** Who timed it: their GitHub login, or ''. */
  by: string;
  /** Set when the list is read: names and artists as compared. */
  n?: { artists: string[] };
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim().slice(0, 300));

/** The list of songs (one JSON object a line, oldest first): a song sent in again replaces the one before. */
export function readIndex(text: string): AmllSong[] {
  const songs = new Map<string, AmllSong>();
  for (const row of text.split('\n')) {
    if (!row.trim()) continue;
    let j: any;
    try { j = JSON.parse(row); } catch { continue; }
    if (!j || !Array.isArray(j.metadata)) continue;
    const meta = new Map<string, string[]>();
    for (const kv of j.metadata) if (Array.isArray(kv) && typeof kv[0] === 'string') meta.set(kv[0], strings(kv[1]));
    const names = meta.get('musicName') || [], artists = meta.get('artists') || [];
    if (!names.length || !artists.length) continue;
    const ids: AmllSong['ids'] = {};
    for (const [p, key] of FOLDERS) { const id = (meta.get(key) || []).find((x) => ID.test(x)); if (id) ids[p] = id; }
    const raw = typeof j.rawLyricFile === 'string' && RAW_FILE.test(j.rawLyricFile) ? j.rawLyricFile : '';
    if (!raw && !Object.keys(ids).length) continue;
    const login = (meta.get('ttmlAuthorGithubLogin') || [])[0];
    const song: AmllSong = { names, artists, ids, raw, by: isGithubLogin(login) ? login : '', n: { artists: artists.map(norm).filter(Boolean) } };
    const same = FOLDERS.map(([p]) => ids[p] && p + ':' + ids[p]).find(Boolean) || 'raw:' + raw;
    songs.delete(same); // (so the list stays in the order songs were last sent in)
    songs.set(same, song);
  }
  return [...songs.values()];
}

/** The files to read for a song, best first: its latest file in each platform's folder, then the one first sent in. */
export function filesOf(s: AmllSong): string[] {
  const out: string[] = [];
  for (const [p, , folder] of FOLDERS) if (s.ids[p]) out.push(folder + '/' + s.ids[p] + '.ttml');
  if (s.raw) out.push('raw-lyrics/' + s.raw);
  return out;
}

/** The songs in the list that are this one, best first: the same name, version and artist. */
export function findSongs(list: AmllSong[], c: Cand): AmllSong[] {
  const aq = norm(c.a), version = variantOf(c.t);
  if (!aq) return [];
  const scored: [number, number, AmllSong][] = [];
  list.forEach((s, i) => {
    const arts = (s.n && s.n.artists) || s.artists.map(norm);
    // (A quick look first: most songs in the list aren't by this artist.)
    if (!arts.some((a) => a === aq || a.includes(aq) || aq.includes(a)) && !norm(s.artists.join(' ')).includes(aq)) return;
    let best = -Infinity;
    for (const name of s.names) {
      if (variantOf(name) !== version) continue;
      for (const artist of [...s.artists, s.artists.join(', ')]) {
        // Scored as an upload whose words hold its own title (it has no words yet), so only the name and artist count.
        best = Math.max(best, scoreResult({ trackName: name, artistName: artist, plainLyrics: name }, c, 0));
      }
    }
    if (best >= MATCH_MIN) scored.push([best, i, s]);
  });
  // The better match first; between equal ones, the one sent in last.
  return scored.sort((a, b) => b[0] - a[0] || b[1] - a[1]).slice(0, TRY_MAX).map((x) => x[2]);
}

const lastEnd = (lines: Line[]) => lines.reduce((m, l) => Math.max(m, l.end ?? l.t, ...(l.words || []).map((w) => w.end ?? w.t)), 0);

/** Its file as a lyrics record, or null when it has nothing to show. */
export function amllRecordOf(ttml: string, song: AmllSong, file: string): LrcRecord | null {
  const lines = parseTTML(ttml);
  if (!lines.some((l) => l.text)) return null;
  const timing = timingOf(lines), sentReads = readingsInTTML(ttml, lines);
  const credit: UnisonCredit = { id: 0, video: '', name: '', key: '', confidence: 'high', timing, api: true, amll: song.by };
  return {
    id: 'amll:' + file, trackName: song.names[0], artistName: song.artists.join(', '), instrumental: false,
    syncedLyrics: null, plainLyrics: null, lyricsfile: toLyricsfile(lines), hasWordSync: timing !== 'line', unison: credit,
    ...(sentReads ? { sentReads } : {}),
  };
}

/** Lyrics timed for this song's length: none past its end, and not ending long before it. */
export function fitsLength(ttml: string, duration: number): boolean {
  const end = lastEnd(parseTTML(ttml, true));
  return duration > 0 && end > 0 && end <= duration + 2 && end >= duration * EARLY_SHARE;
}

export interface AmllOptions {
  fetch?: FetchLike;
  now?: () => number;
  base?: string;
  /** How long to wait for the song's length before giving up on looking (ms). */
  durationWaitMs?: number;
}
// (rd: saved since its readings in Latin letters are read too, 2026-12-31.)
interface Saved { at: number; r: LrcRecord | null; rd?: boolean }

export class Amll {
  private readonly store: Store;
  private readonly fetchFn: FetchLike;
  private readonly now: () => number;
  private readonly base: string;
  private readonly durationWaitMs: number;
  private list: AmllSong[] | null = null;
  private listAt = 0;
  private failedAt = -Infinity;
  private reading: Promise<void> | null = null;
  private pauseUntil = 0;
  private readonly open = new Map<string, 'length' | 'again'>();

  constructor(store: Store, o: AmllOptions = {}) {
    this.store = store;
    this.fetchFn = o.fetch || ((url, init) => globalThis.fetch(url, init as RequestInit) as any);
    this.now = o.now || (() => Date.now());
    this.base = o.base || AMLL_DB;
    this.durationWaitMs = o.durationWaitMs ?? 2500;
  }

  private keyOf(m: Media) { return 'amll|' + (m.videoId || norm(m.artist) + '|' + norm(m.title)); }
  /** Forgets what was saved for this song, so it's looked for anew (the "Search again" button). */
  forget(m: Media): void { this.store.remove(this.keyOf(m)); }

  /** Why this song's last answer was "none" without having looked properly: its length wasn't known yet
   *  ('length'), or the list or its file couldn't be read ('again'). Null: that answer stands. */
  unanswered(m: Media): 'length' | 'again' | null { return this.open.get(this.keyOf(m)) || null; }

  /** Starts reading the list of songs, so the first song needn't wait for it. */
  warm(): void { void this.songs().catch(() => null); }

  // The list (an older one while a newer is read), or null when it couldn't be read.
  private songs(): Promise<AmllSong[] | null> {
    const now = this.now();
    if (this.list && now - this.listAt < REFRESH_MS) return Promise.resolve(this.list);
    if (!this.reading && now - this.failedAt >= RETRY_MS && now >= this.pauseUntil) {
      this.reading = this.readList().then(
        (list) => { this.list = list; this.listAt = this.now(); },
        () => { this.failedAt = this.now(); },
      ).finally(() => { this.reading = null; });
    }
    if (this.list) return Promise.resolve(this.list);
    return this.reading ? this.reading.then(() => this.list) : Promise.resolve(null);
  }

  private async readList(): Promise<AmllSong[]> {
    const text = await this.get(INDEX_PATH, new AbortController().signal, INDEX_TIMEOUT_MS);
    if (text == null) throw new Error('AMLL: no list');
    const list = readIndex(text);
    if (!list.length) throw new Error('AMLL: empty list');
    return list;
  }

  /** Its lyrics for this song, or null. Never fails: without it, the other sources' answers stand. */
  async find(media: Media, signal: AbortSignal): Promise<LrcRecord | null> {
    return markGuest(await this.found(media, signal), media);
  }

  private async found(media: Media, signal: AbortSignal): Promise<LrcRecord | null> {
    if (!media.title || !media.artist) return null;
    const m = { ...media }, key = this.keyOf(m);
    const saved = this.store.get<Saved>(key);
    this.open.delete(key);
    if (saved && this.now() - saved.at < (saved.r ? KEEP_MS : MISS_MS)) return saved.r;
    const notYet = (why: 'length' | 'again') => { if (!saved || !saved.r) this.open.set(key, why); return saved ? saved.r : null; };
    try {
      const list = await this.songs();
      if (!list) return notYet('again');
      const c = nameToAsk(m);
      const found = c ? findSongs(list, c) : [];
      if (!found.length || signal.aborted) return saved ? saved.r : null; // not in the list: nothing asked
      if (!(media.duration > 0)) await lengthKnown(media, signal, this.durationWaitMs, this.now);
      const duration = media.duration > 0 ? media.duration : 0;
      if (signal.aborted) return saved ? saved.r : null;
      if (!duration) return notYet('length'); // (without the length it could be another version)
      let r: LrcRecord | null = null;
      for (const song of found) {
        for (const file of filesOf(song)) {
          if (signal.aborted) return saved ? saved.r : null;
          if (this.now() < this.pauseUntil) return notYet('again');
          const ttml = await this.get(file, signal, FILE_TIMEOUT_MS);
          if (ttml == null) continue; // not in that folder
          if (fitsLength(ttml, duration)) r = amllRecordOf(ttml, song, file);
          break; // (the song's other files are the same lyrics)
        }
        if (r) break;
      }
      if (signal.aborted) return saved ? saved.r : null;
      this.store.set(key, { at: this.now(), r, rd: true } satisfies Saved);
      return r;
    } catch {
      return signal.aborted ? (saved ? saved.r : null) : notYet('again');
    }
  }

  /** The readings in Latin letters sent with this song's lyrics. For Chinese, Japanese and Korean lyrics saved before
   *  those were read it's asked once more, and only the readings are taken, as with the translations. */
  async readings(media: Media, signal: AbortSignal): Promise<LrcRecord['sentReads'] | null> {
    const key = this.keyOf(media), saved = this.store.get<Saved>(key), r = saved?.r;
    if (!saved || !r) return null;
    if (saved.rd || r.sentReads || !isEastern(r.lyricsfile)) return r.sentReads || null;
    if (this.now() < this.pauseUntil) return null;
    try {
      const ttml = await this.get(String(r.id).replace(/^amll:/, ''), signal, FILE_TIMEOUT_MS);
      if (signal.aborted) return null;
      const sentReads = (ttml && readingsInTTML(ttml, parseTTML(ttml))) || undefined;
      this.store.set(key, { ...saved, r: { ...r, ...(sentReads ? { sentReads } : {}) }, rd: true } satisfies Saved);
      return sentReads || null;
    } catch { return null; }
  }

  // The file's text, or null when there's no such file. Throws when it couldn't be read.
  private async get(path: string, signal: AbortSignal, timeoutMs: number): Promise<string | null> {
    const ctl = new AbortController(), stop = () => ctl.abort();
    signal.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, timeoutMs);
    try {
      const res = await this.fetchFn(this.base + path, { signal: ctl.signal });
      if (res.status === 429) {
        const wait = Number(res.headers.get('Retry-After'));
        this.pauseUntil = this.now() + (wait > 0 ? wait : 60) * 1000;
      }
      if (res.status === 404) return null;
      if (!res.ok) throw new Error('AMLL HTTP ' + res.status);
      return await res.text();
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
    }
  }
}
