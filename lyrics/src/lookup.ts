/* Finding a song's lyrics on LRCLIB: candidate names, the upload that fits this version, other
   uploads of it (timing families, word timing, translations), another version's timing fitted to
   this one, and the local cache. Versions are told apart by length and metadata (names, words). */
import type { Lrclib } from './lrclib.ts';
import type { Store } from './cache.ts';
import type { Gemini } from './gemini.ts';
import { candidates, extraGuest, pick, scoreResult, type Cand } from './match.ts';
import { hasAny, hasSynced, hasWordTiming, lyricWords, otherRecording } from './record.ts';
import { FILLER, MESSY, NOISE, norm, searchTitle, tagMatch, taggedTitle, variantOf, versionTag } from './text.ts';
import { splitTranslations } from './parse.ts';
import {
  asLineTimed, borrowWordTimes, closeTiming, copyOf, fitOtherVersion, fitRecord, isWordSplit, lineConsensus, lineTimes, manyShortLines, otherEnds,
  overruns, textOffset, timedLines, timingEnd, timingsAgree, translationsFrom,
} from './timing.ts';
import type { LrcRecord, Media } from './types.ts';

// Bumped when the search for differently-timed entries changes: saved results from before are
// looked up again.
export const ALT_VERSION = 2;
const MISS_TTL = 6 * 3600 * 1000;
// Raised when matching gets better, so songs it now finds aren't kept as "not found" from before.
const MISS_VERSION = 2;
// Raised when telling word-by-word uploads from songs with many one-word lines changes: such songs
// saved before had every other upload set aside, so no other timing to compare, and are looked up again.
export const SPLIT_VERSION = 1;
// Raised when word timing can be found in more places (another length of the same recording):
// songs saved with line timing only are looked up once more.
export const WORD_VERSION = 1;
// Bumped when an upload timed word by word may no longer stand in for one that fits the song's length
// better (see lengthNoWorse): saved word-timed results of another length are looked up once more.
export const WORD_LENGTH_VERSION = 1;
// Raised when telling another version with a guest apart gets better (see extraGuest): a saved upload
// crediting one is looked up once more.
export const GUEST_VERSION = 1;
const WEEK = 7 * 86400000;

/** Whether an upload timed word by word may stand in for `base`: never a worse fit to the song's length
 *  `ref` just for word timing (LRCLIB's is often rough, and telnes can time words itself). One clearly
 *  shorter than what plays may still be this recording, when YouTube's entry runs on past the song
 *  (a video's ending, a silence); the callers check its lines fall where ours do. */
export function lengthNoWorse(x: LrcRecord, base: LrcRecord, ref: number): boolean {
  if (!(ref > 0) || !x.duration) return true;
  const off = (y: LrcRecord) => (y.duration ? Math.abs(y.duration - ref) : 0);
  return off(x) <= off(base) + 0.5 || x.duration < ref - 3;
}

export interface CacheEntry { hit: boolean; at: number; r?: LrcRecord; durFor?: number; ai?: boolean; mv?: number; ws?: number; wv?: number; wl?: number; gv?: number }

export interface FinderDeps {
  lrclib: Lrclib;
  store: Store;
  gemini?: Gemini | null;
  /** What is playing; read live (the song's length may arrive while the lookup runs). */
  media: Media;
  now?: () => number;
  /** How long to wait for the song's length when the host hasn't said it yet (ms). */
  durationWaitMs?: number;
}

export const cacheKeyOf = (artist: string, title: string) => norm(artist) + '|' + norm(title);

// Does a Lyricsfile carry more than its LRC (word timing, or lines that end before the next starts)?
function lyricsfileNeeded(r: LrcRecord): boolean {
  if (!r.lyricsfile) return false;
  if (hasWordTiming(r)) return true;
  if (!r.syncedLyrics) return /start_ms/.test(r.lyricsfile); // unsynced uploads' Lyricsfiles carry no timing
  const st = [...r.lyricsfile.matchAll(/^\s*-?\s*start_ms:\s*(\d+)/gm)].map((m) => +m[1]);
  const en = [...r.lyricsfile.matchAll(/^\s*end_ms:\s*(\d+)/gm)].map((m) => +m[1]);
  if (!en.length) return false;
  for (let i = 0; i + 1 < st.length && i < en.length; i++) if (st[i + 1] - en[i] > 300) return true;
  return false;
}
// Are two uploads' words mostly the same (however timed or broken into lines)?
function sameWords(a: LrcRecord, b: LrcRecord): boolean {
  const A = lyricWords(a), B = lyricWords(b);
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return A.size + B.size > n && n / (A.size + B.size - n) >= 0.75;
}
// What is kept of an upload in the cache.
export function slimOf(r: LrcRecord): LrcRecord {
  const s: LrcRecord = {
    id: r.id, trackName: r.trackName, artistName: r.artistName, duration: r.duration, instrumental: !!r.instrumental,
    lyricsfile: lyricsfileNeeded(r) ? r.lyricsfile : null, syncedLyrics: r.syncedLyrics || null,
    // Plain text is only needed when there's no timing.
    plainLyrics: hasSynced(r) ? null : r.plainLyrics || null,
  };
  if (r.fit) s.fit = r.fit;
  if (r.shift) s.shift = r.shift;
  if (r.trs) s.trs = r.trs;
  if (typeof r.hasWordSync === 'boolean') s.hasWordSync = r.hasWordSync;
  if (r.fam) s.fam = 1;
  if (r.votes) s.votes = r.votes;
  if (r.moves && r.moves.length) s.moves = r.moves;
  if (r.bulk) s.bulk = true;
  if (r.anchors && r.anchors.length) { s.anchors = r.anchors; s.anchorsFrom = r.anchorsFrom; }
  if (r.full) s.full = r.full;
  if (r.picked) s.picked = true;
  return s;
}

const abortError = () => new DOMException('Aborted', 'AbortError');

export class Finder {
  private readonly api: Lrclib;
  private readonly store: Store;
  private readonly gemini: Gemini | null;
  private readonly media: Media;
  private readonly now: () => number;
  private readonly durationWaitMs: number;

  constructor(d: FinderDeps) {
    this.api = d.lrclib; this.store = d.store; this.gemini = d.gemini || null; this.media = d.media;
    this.now = d.now || (() => Date.now());
    this.durationWaitMs = d.durationWaitMs ?? 2500;
  }

  private save(key: string, r: LrcRecord, alts?: LrcRecord[]): LrcRecord {
    const slim = slimOf(r);
    if (alts && alts.length) slim.alts = alts.map(slimOf);
    slim.altv = ALT_VERSION;
    this.store.set(key, { hit: true, at: this.now(), r: slim, durFor: this.media.duration > 0 ? Math.round(this.media.duration) : 0, ws: SPLIT_VERSION, wv: WORD_VERSION, wl: WORD_LENGTH_VERSION, gv: GUEST_VERSION } satisfies CacheEntry);
    return slim;
  }
  private hasExtraGuest(x: LrcRecord): boolean { return extraGuest(this.media.title, this.media.artist, x.trackName, x.artistName); }
  // Is this upload's length clearly different from the song playing (when we know it)?
  lengthOff(d: number | undefined): boolean { return this.media.duration > 0 && (d || 0) > 0 && Math.abs((d as number) - this.media.duration) > 3; }

  // Resolve once cond() is true, or after ms at the latest. Throws if the lookup was cancelled.
  private waitFor(cond: () => boolean, ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const t0 = Date.now();
      const tick = () => {
        if (signal.aborted) { reject(abortError()); return; }
        if (cond() || Date.now() - t0 >= ms) { resolve(); return; }
        setTimeout(tick, 30);
      };
      tick();
    });
  }

  /** The best record for this song (or null: nothing on LRCLIB). Throws when LRCLIB can't be asked. */
  async lookup(meta: { title: string; artist: string; album: string }, signal: AbortSignal): Promise<LrcRecord | null> {
    const media = this.media, store = this.store;
    const cacheKey = cacheKeyOf(meta.artist, meta.title);
    const useAI = !!(this.gemini && this.gemini.enabled);
    const cached = store.get<CacheEntry>(cacheKey);
    const again = async (onFail: (e: unknown) => LrcRecord | null) => {
      store.remove(cacheKey);
      let r: LrcRecord | null = null;
      try { r = await this.lookup(meta, signal); } catch (e) { if (signal.aborted) throw e; return onFail(e); }
      return r || onFail(null);
    };
    // Saved from another version of the song, with a guest the one playing doesn't have: look again
    // once. Never over the listener's own pick.
    if (cached && cached.hit && cached.r && !cached.r.picked && cached.gv !== GUEST_VERSION &&
        extraGuest(meta.title, meta.artist, cached.r.trackName, cached.r.artistName)) {
      const old = cached.r;
      return again(() => { store.set(cacheKey, { ...cached, gv: GUEST_VERSION }); return old; });
    }
    if (cached && cached.hit && cached.r && hasSynced(cached.r) && cached.r.altv !== ALT_VERSION) {
      // Saved with an older way of finding differently-timed entries: look the song up once more
      // from scratch. If that fails, keep what we had.
      const old = cached.r;
      return again(() => { store.set(cacheKey, { ...cached, r: { ...old, altv: ALT_VERSION } }); return old; });
    }
    if (cached && cached.hit && cached.r && hasSynced(cached.r) && !cached.r.fit && !(cached.r.alts && cached.r.alts.length) &&
        cached.ws !== SPLIT_VERSION && manyShortLines(cached.r)) {
      const old = cached.r;
      return again(() => { store.set(cacheKey, { ...cached, ws: SPLIT_VERSION }); return old; });
    }
    if (cached && cached.hit && cached.r && hasSynced(cached.r) && !hasWordTiming(cached.r) && !cached.r.fit && !cached.r.picked &&
        cached.wv !== WORD_VERSION) {
      const old = cached.r;
      return again(() => { store.set(cacheKey, { ...cached, wv: WORD_VERSION }); return old; });
    }
    // Saved timed word by word from an upload whose length doesn't fit what played (it used to win for
    // its word timing alone): look again once. Never over the listener's own pick.
    if (cached && cached.hit && cached.r && hasWordTiming(cached.r) && !cached.r.picked && cached.wl !== WORD_LENGTH_VERSION &&
        (cached.durFor || 0) > 0 && (cached.r.duration || 0) > 0 && Math.abs((cached.r.duration as number) - (cached.durFor as number)) > 1) {
      const old = cached.r;
      return again(() => { store.set(cacheKey, { ...cached, wl: WORD_LENGTH_VERSION }); return old; });
    }
    // Only unsynced words were found (or another version's timing, fitted): look again after an update
    // and otherwise once a week, as timed uploads keep being added to LRCLIB. If that fails, keep these.
    if (cached && cached.hit && cached.r && !cached.r.instrumental && (!hasSynced(cached.r) || cached.r.fit) &&
        ((cached.r.altv || 0) !== ALT_VERSION || this.now() - (cached.at || 0) > WEEK)) {
      const old = cached.r;
      return again(() => { store.set(cacheKey, { ...cached, at: this.now(), r: { ...old, altv: ALT_VERSION } }); return old; });
    }
    // Matched before the song's length was known (or for a different length) and it doesn't fit:
    // look once more, now that the length can pick the right upload. If that fails, keep what we had.
    if (cached && cached.hit && cached.r && hasSynced(cached.r) && (this.lengthOff(cached.r.duration) || overruns(cached.r, media.duration)) &&
        !(cached.durFor && Math.abs(cached.durFor - media.duration) <= 2)) {
      const old = cached.r;
      store.remove(cacheKey);
      let r: LrcRecord | null = null;
      try { r = await this.lookup(meta, signal); } catch (e) { store.set(cacheKey, cached); throw e; }
      if (r) return r;
      store.set(cacheKey, { ...cached, durFor: Math.round(media.duration) });
      return old;
    }
    if (cached && cached.hit && this.now() - (cached.at || 0) > WEEK) store.set(cacheKey, { ...cached, at: this.now() }); // recently played: keep (see prune)
    if (cached && (cached.hit || (this.now() - cached.at < MISS_TTL && cached.mv === MISS_VERSION && (cached.ai || !useAI)))) return cached.hit ? cached.r || null : null;

    const api = (path: 'get' | 'search', params: Record<string, string | number | undefined>) => this.api.get(path, params, signal);

    // Start the search right away: it doesn't need the song's length (which may still be on its way),
    // and the steps below (word-timing check, differently-timed uploads) reuse its answer.
    // (Not when Gemini names the song first: "Artist - Song (Official Video)" isn't worth searching as is.)
    const pre = candidates(meta.title, meta.artist)[0];
    let lengths: number[] | null = null; // lengths of the matching timed uploads, once the search is back
    if (pre && pre.a && !(useAI && (MESSY.test(meta.title) || MESSY.test(meta.artist)))) {
      api('search', { track_name: searchTitle(pre.t), artist_name: pre.a }).catch(() => null).then((list) => {
        const c = { t: searchTitle(pre.t), a: pre.a };
        lengths = (Array.isArray(list) ? list as LrcRecord[] : []).filter((x) => x && hasSynced(x) && (x.duration || 0) > 0 && scoreResult(x, c, 0) >= 60 && variantOf(x.trackName) === variantOf(pre.t)).map((x) => x.duration as number);
      });
    }
    // The song's length picks the right upload among many (a live album's copy can be 15 s longer),
    // so give the host a moment to report it - unless every matching upload has the same length
    // anyway (most songs), in which case it can't change the choice.
    const oneLength = () => !!lengths && lengths.length > 0 && Math.max(...lengths) - Math.min(...lengths) <= 3;
    if (!(media.duration > 0)) await this.waitFor(() => media.duration > 0 || oneLength(), this.durationWaitMs, signal);
    const dur = media.duration > 0 ? Math.round(media.duration) : undefined;
    let fallback: LrcRecord | null = null, otherVersion: LrcRecord | null = null;
    const seen = new Map<unknown, LrcRecord>(); // every upload the searches brought (see fitOtherVersion)
    const look = (list: unknown) => { if (Array.isArray(list)) for (const x of list as LrcRecord[]) if (x && x.id != null) seen.set(x.id, x); return list; };
    const durOk = (r: LrcRecord | null) => !(media.duration > 0 && r && (r.duration || 0) > 0) || Math.abs((r!.duration as number) - media.duration) <= 3;
    // (An upload whose lines run past the end of this song was timed for a longer version, whatever
    // length it gives: kept for the end, where it may be fitted to this one, see fitOtherVersion.)
    const accept = (r: LrcRecord | null): LrcRecord | null => {
      if (r && hasSynced(r)) { if (!overruns(r, media.duration)) return r; if (!otherVersion) otherVersion = r; return null; }
      if (r && hasAny(r) && !fallback) fallback = r;
      return null;
    };
    const tried = new Set<string>();

    // /api/get only returns exact title + artist matches. If that entry has only line timing,
    // check whether another entry for the same song has word-by-word timing.
    const upgrade = async (r: LrcRecord | null, c: Cand): Promise<LrcRecord | null> => {
      if (!r || hasWordTiming(r)) return r;
      const ref = media.duration || r.duration || 0;
      const lengthFits = (x: LrcRecord) => !(ref && x.duration && Math.abs(x.duration - ref) > 3);
      // Another length can still be this recording: YouTube's entry can run on past the song (a
      // video's ending, a silence), or be cut short of it. Its lines then fall where ours do.
      const sameTiming = (x: LrcRecord) => closeTiming(r, asLineTimed(x)) && !overruns(x, media.duration);
      const clean = !this.hasExtraGuest(r);
      const fits = (x: LrcRecord) => hasWordTiming(x) && !otherRecording(r, x) && !(clean && this.hasExtraGuest(x) && !sameWords(r, x)) && lengthNoWorse(x, r, ref) &&
        (lengthFits(x) ? scoreResult(x, c, ref) >= 60 : sameTiming(x) && scoreResult(x, c, 0) >= 60);
      // Only a nicety: if LRCLIB is too busy to answer this, show what we have.
      try {
        const s = await api('search', { track_name: searchTitle(r.trackName || c.t), artist_name: r.artistName || c.a });
        const better = Array.isArray(s) ? (s as LrcRecord[]).filter(fits) : [];
        if (better.length) return pick(better, c, ref);
        // A search brings 20 uploads at most, and on a popular song its copies can crowd out the one
        // timed word by word. LRCLIB's exact match can still have it.
        const exact = await api('get', { track_name: r.trackName || c.t, artist_name: r.artistName || c.a, duration: dur }) as LrcRecord | null;
        if (exact && fits(exact)) return exact;
      } catch (e) { if (signal.aborted) throw e; }
      return r;
    };

    const tryCand = async (c: Cand, first: boolean, last: boolean): Promise<LrcRecord | null> => {
      const k = norm(c.t) + '|' + norm(c.a);
      if (tried.has(k)) return null;
      tried.add(k);
      if (c.a) {
        // The search first: one answer brings every upload of the song (lyrics included). LRCLIB's
        // exact match is asked only when that has none of the right length (LRCLIB wants one request
        // at a time, so fewer requests is faster too).
        const list = look(await api('search', { track_name: searchTitle(c.t), artist_name: c.a }));
        let p = pick(list, c, media.duration);
        // That search goes by the title without brackets. When what it brings lacks the version name
        // asked for, ask with it too.
        const tt = taggedTitle(c.t);
        if (tagMatch(c.t, p ? p.trackName : '') < 0 && norm(tt) !== norm(searchTitle(c.t))) {
          const more = look(await api('search', { track_name: tt, artist_name: c.a }).catch((e) => { if (signal.aborted) throw e; return null; }));
          if (Array.isArray(more)) p = pick([...(Array.isArray(list) ? list : []), ...more], c, media.duration);
        }
        if (p && hasSynced(p) && (media.duration > 0 ? Math.abs((p.duration || 0) - media.duration) <= 2 && !overruns(p, media.duration) : oneLength())) return upgrade(p, c);
        const r = await api('get', { track_name: c.t, artist_name: c.a, album_name: first ? meta.album : undefined, duration: dur });
        if (accept(r)) return upgrade(r, c);
        if (dur) {
          // Same song, but maybe another edit (radio edit, remaster...). Only take it right away if the length matches.
          const r2 = await api('get', { track_name: c.t, artist_name: c.a });
          if (hasSynced(r2)) { if (durOk(r2) && !overruns(r2, media.duration)) return upgrade(r2, c); if (!otherVersion) otherVersion = r2; }
          else accept(r2);
        }
        if (accept(p)) return p;
      }
      if (last || !c.a) {
        const p = pick(look(await api('search', { q: (c.a ? c.a + ' ' : '') + c.t })), c, media.duration);
        if (accept(p)) return p;
      }
      // LRCLIB's free-text search needs every word to be in the upload: with the artist known, try
      // the title without fillers.
      const bare = norm(c.t).split(' ').filter((w) => w && !FILLER.has(w)).join(' ');
      if (c.a && bare && bare !== norm(c.t) && bare.split(' ').length >= 2) {
        const p = pick(look(await api('search', { q: c.a + ' ' + bare })), c, media.duration);
        if (accept(p)) return p;
      }
      return null;
    };

    const run = async (list: Cand[]) => {
      for (let i = 0; i < list.length; i++) {
        const r = await tryCand(list[i], i === 0 && !list[i].ai, i === list.length - 1);
        if (r) return r;
      }
      return null;
    };

    // Some songs have several LRCLIB entries with different timing: the best-backed one is shown,
    // with the others' help (see findAlternatives).
    const finish = async (r: LrcRecord) => {
      let alts: LrcRecord[] = [];
      if (hasSynced(r) && !r.fit) {
        try { const f = await this.findAlternatives(r, signal); r = f.primary; alts = f.alts; } catch (e) { if (signal.aborted) throw e; }
      }
      const slim = this.save(cacheKey, r, alts);
      // The other uploads couldn't be compared (e.g. LRCLIB busy): show this one now, but look again
      // next time instead of keeping it for good.
      if (hasSynced(r) && !r.fam && !r.fit) { const c = store.get<CacheEntry>(cacheKey); if (c && c.r) { c.r.altv = 0; store.set(cacheKey, c); } }
      return slim;
    };
    const messy = MESSY.test(meta.title) || MESSY.test(meta.artist);
    let aiDone = false;
    if (useAI && messy) {
      // Titles like "Artist - Song (Official Video)": let Gemini name the song first.
      const ai = await this.gemini!.identify(meta, signal); aiDone = true;
      const r = await run(ai);
      if (r) return finish(r);
    }
    let r = await run(candidates(meta.title, meta.artist));
    if (r) return finish(r);
    if (useAI && !aiDone) {
      r = await run(await this.gemini!.identify(meta, signal));
      if (r) return finish(r);
    }
    // Nothing timed of this length. With this version's words (an unsynced upload of this length),
    // another version's timing fitted to them (see fitOtherVersion) beats unsynced lyrics; without
    // them, the other version's timing as it is.
    let fitted: LrcRecord | null = null, unsure = false;
    const fb = fallback as LrcRecord | null;
    if (fb && fb.trackName && media.duration > 0) {
      // The other versions: every upload of the song by its title without the version part.
      const c = { t: fb.trackName, a: fb.artistName || '' };
      try { look(await api('search', { track_name: searchTitle(c.t), artist_name: c.a })); } catch (e) { if (signal.aborted) throw e; unsure = true; }
      const ov = otherVersion as LrcRecord | null;
      if (ov && !seen.has(ov.id)) seen.set(ov.id, ov);
      const pool = [...seen.values()].filter((x) => hasSynced(x) && !x.instrumental && scoreResult(x, c, 0) >= 60 &&
        variantOf(x.trackName) === variantOf(c.t) && !isWordSplit(x));
      fitted = fitOtherVersion(fb, pool, media.duration);
    }
    if (fitted) return finish(fitted);
    if (fb) {
      const slim = this.save(cacheKey, fb);
      // LRCLIB too busy to ask for the other versions: look again next time, not in a week.
      if (unsure) { const c = store.get<CacheEntry>(cacheKey); if (c && c.r) { c.r.altv = 0; store.set(cacheKey, c); } }
      return slim;
    }
    // Nothing of this length at all: another version's upload (stretched when it can't fit as it is).
    if (media.duration > 0) {
      const ov = otherVersion as LrcRecord | null;
      if (ov && !seen.has(ov.id)) seen.set(ov.id, ov);
      const o = otherVersionFrom([...seen.values()], candidates(meta.title, meta.artist)[0], media.duration);
      if (o) otherVersion = o;
    }
    if (otherVersion) return finish(otherVersion);
    // (An AI that couldn't answer hasn't been asked: then it is the next time the song plays.)
    store.set(cacheKey, { hit: false, at: this.now(), ai: useAI && !this.gemini!.problem, mv: MISS_VERSION } satisfies CacheEntry);
    return null;
  }

  /* ---------- differently-timed entries of the same song ---------- */
  async findAlternatives(r: LrcRecord, signal: AbortSignal): Promise<{ primary: LrcRecord; alts: LrcRecord[] }> {
    const media = this.media;
    const api = (path: 'get' | 'search', params: Record<string, string | number | undefined>) => this.api.get(path, params, signal);
    const ref = media.duration || r.duration || 0;
    // A free-text search also finds uploads with messy names ("Artist - Song (official audio)"),
    // which are often timed differently. (LRCLIB answers them one after the other.)
    const freeText = api('search', { q: (r.artistName ? r.artistName + ' ' : '') + searchTitle(r.trackName || '') }).catch((e) => { if (signal.aborted) throw e; return null; });
    const res0 = await api('search', { track_name: searchTitle(r.trackName || ''), artist_name: r.artistName });
    const more = await freeText;
    if (!Array.isArray(res0)) return { primary: r, alts: [] };
    let res = res0 as LrcRecord[];
    if (Array.isArray(more)) for (const x of more as LrcRecord[]) if (!res.some((y) => y.id === x.id)) res.push(x);
    // Searched by the title without brackets: if hardly any upload carries our version name, its
    // uploads may not be among the answers at all, so ask for them by name too.
    if (versionTag(r.trackName) && res.filter((x) => x.id !== r.id && tagMatch(r.trackName, x.trackName) > 0).length < 2) {
      let tagged: unknown = null;
      try { tagged = await api('search', { track_name: taggedTitle(r.trackName), artist_name: r.artistName }); } catch (e) { if (signal.aborted) throw e; }
      if (Array.isArray(tagged)) for (const x of tagged as LrcRecord[]) if (!res.some((y) => y.id === x.id)) res.push(x);
    }
    // Another version with a guest, however many upload it, says nothing about ours: its uploads are set
    // aside, and those with its words that don't name the guest ("most uploads agree" chose JID's verse
    // for "Enemy" without them).
    if (!this.hasExtraGuest(r)) {
      const theirs = res.filter((x) => this.hasExtraGuest(x) && !sameWords(x, r));
      if (theirs.length) res = res.filter((x) => sameWords(x, r) || !theirs.some((y) => y === x || sameWords(x, y)));
    }
    const c = { t: r.trackName || '', a: r.artistName || '' };
    // The host names a version ("Song (Long Ending)") and our upload has that name: uploads with
    // another name ("(Short Ending)") aren't this version, however alike their timing - only the end
    // differs; nor are those without a name whose start or end has other words (there, the same song
    // with the other ending). (Without a name and with the same words: often the same song.)
    const want = media.title || r.trackName, named = tagMatch(want, r.trackName) > 0;
    const otherVersion = (x: LrcRecord) => {
      if (!named) return false;
      const m = tagMatch(want, String(x.trackName || '').replace(/^.+?\s+[-–—]\s+/, ''));
      return m === -2 || (m === -1 && otherEnds(r, x));
    };
    // "Artist - Song (official audio)" uploads: judged by the song part.
    const songPart = (x: LrcRecord): LrcRecord => {
      const dm = String(x.trackName || '').match(/^(.+?)\s+[-–—]\s+(.+)$/);
      return dm && norm(dm[1]) === norm(r.artistName) ? { ...x, trackName: dm[2].replace(NOISE, '').trim() || dm[2] } : x;
    };
    // The same song's other uploads (same version, similar length).
    const fine: LrcRecord[] = [];
    const same = res.filter((x) => {
      if (!hasSynced(x) || (r.id && x.id === r.id)) return false;
      if (otherRecording(r, x)) return false; // another version's words (e.g. another language)
      if (otherVersion(x)) return false; // another version by name (or by its ending)
      if (isWordSplit(x)) { fine.push(x); return false; } // can't be shown as lines (see borrowWordTimes)
      if (ref && x.duration && Math.abs(x.duration - ref) > 3) return false;
      if (overruns(x, ref)) return false;
      const xs = songPart(x);
      return scoreResult(xs, c, ref) >= 60 && variantOf(xs.trackName) === variantOf(r.trackName);
    });
    // Text check: if our upload's words disagree with the others while those agree with each other
    // (e.g. one machine-transcribed upload), use the text most uploads agree on.
    const all = [r, ...same];
    const words = all.map((x) => new Set(norm(String(x.syncedLyrics || x.plainLyrics || '').replace(/\[[^\]]*\]/g, ' ')).split(' ').filter(Boolean)));
    const agree = (i: number, j: number) => { const A = words[i], B = words[j]; if (!A.size || !B.size) return false; let n = 0; for (const w of A) if (B.has(w)) n++; return n / (A.size + B.size - n) >= 0.75; };
    const votes = all.map((_, i) => all.reduce((n, __, j) => n + (i !== j && agree(i, j) ? 1 : 0), 0));
    let primary = r;
    let best = 0;
    for (let i = 1; i < all.length; i++) if (votes[i] > votes[best]) best = i;
    if (best > 0 && votes[best] >= 2 && votes[0] < votes[best] && !agree(0, best)) {
      primary = all[best];
      same.splice(best - 1, 1, r); // the old pick becomes just another upload
    }
    // Group the other uploads into timing families (most uploads are copies of another one) and
    // keep one of each, most common first: a timing many people uploaded is more likely right.
    interface Fam { x: LrcRecord; T?: number[]; n: number; bulk?: boolean }
    const pT = lineTimes(primary);
    const fams: Fam[] = [];
    const close = (y: LrcRecord) => ref && y.duration ? Math.abs(y.duration - ref) : 9;
    let own = 0, ownBulk = false; // other uploads with the same timing as ours
    for (const x of same) {
      if (x === r && primary !== r) continue; // its text was the odd one out
      if (ref && x.duration && Math.abs(x.duration - ref) > 3) continue;
      const xs = songPart(x);
      if (scoreResult(xs, c, ref) < 60) continue;
      // Never a remix, live or other edit as an "alternative timing".
      if (variantOf(xs.trackName) !== variantOf(r.trackName) || variantOf(xs.trackName) !== variantOf(media.title || r.trackName)) continue;
      const T = lineTimes(x);
      if (T.length < 4) continue;
      // A third of a second is already clearly visible, so only near-identical timings count as copies.
      const alike = (A: number[]) => copyOf(A, T);
      if (alike(pT)) { own++; continue; } // same timing as the one we use
      const fam = fams.find((g) => alike(g.T!));
      if (fam) { fam.n++; if (close(x) < close(fam.x) - 0.5) fam.x = x; } else fams.push({ x, T, n: 1 });
    }
    // Copies made in bulk (the same timing uploaded again and again with all sorts of lengths)
    // say nothing about which version is right, however many there are: they count as one.
    if (ref) {
      const far = res.filter((x) => hasSynced(x) && x.duration && Math.abs(x.duration - ref) > 10 && variantOf(x.trackName) === variantOf(r.trackName)).map(lineTimes);
      const bulk = (T: number[]) => { let n = 0; for (const F of far) if (copyOf(T, F) && ++n >= 2) return true; return false; };
      for (const g of fams) if (bulk(g.T!)) { g.n = 1; g.bulk = true; }
      if (bulk(pT)) { own = 0; ownBulk = true; }
    }
    fams.sort((a, b) => b.n - a.n);
    // Clearly more uploads share another timing than ours (e.g. ours is the only one with a
    // 40-second hole): start with that one.
    let support = own + 1, primaryBulk = ownBulk;
    if (fams.length && (overruns(primary, ref) || (fams[0].n >= 2 && fams[0].n >= own + 3))) {
      const top = fams.shift()!;
      if (!overruns(primary, ref)) fams.unshift({ x: primary, n: own + 1, bulk: ownBulk });
      primary = top.x; support = top.n; primaryBulk = !!top.bulk;
    }
    // Timings that agree roughly (the same performance timed by different people, a second or two
    // apart) back each other up; compared by text, not by time. When clearly more independent
    // timings agree elsewhere than with ours, or ours is only a bulk-copied one that two or more
    // agreeing timings contradict, start with theirs.
    const G: Fam[] = [{ x: primary, n: support, bulk: primaryBulk }, ...fams];
    const root = G.map((_, i) => i);
    const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i])));
    for (let i = 0; i < G.length; i++) for (let j = i + 1; j < G.length; j++) {
      if (find(i) === find(j)) continue;
      const o = textOffset(G[i].x, G[j].x);
      if (o && Math.abs(o.med) <= 2 && o.mad <= 1) root[find(j)] = find(i);
    }
    const size = (i: number) => G.filter((_, j) => find(j) === find(i)).length;
    const allBulk = (i: number) => G.every((g, j) => find(j) !== find(i) || g.bulk);
    const switchTo = (k: number) => {
      primary = G[k].x; support = G[k].n; primaryBulk = !!G[k].bulk;
      fams.length = 0; G.forEach((g, i) => { if (i !== k) fams.push(g); });
      fams.sort((a, b) => b.n - a.n);
    };
    let bestI = 0;
    for (let i = 1; i < G.length; i++) if (size(i) > size(bestI)) bestI = i;
    if (find(bestI) !== find(0) && (size(bestI) >= size(0) + 2 || (allBulk(0) && size(bestI) >= 2 && size(bestI) > size(0)))) {
      const members = G.map((_, i) => i).filter((i) => find(i) === find(bestI)).sort((a, b) => G[b].n - G[a].n || close(G[a].x) - close(G[b].x));
      switchTo(members[0]);
    }
    // How good a timing is: how far, on average, all uploads of the song are from it (each copy counts
    // as an upload, a bulk-copied timing once). Distance: overall offset, unevenness, the share of
    // lines more than a second off and how much of the other's text it leaves out. Text is counted
    // in words: uploads often break the same words into lines differently.
    const weight = (g: Fam) => (g.bulk ? 1 : g.n);
    const wordsOf = G.map((g) => timedLines(g.x).reduce((a, l) => a + l.text.split(/\s+/).filter(Boolean).length, 0));
    const dist = (i: number, j: number) => {
      const o = textOffset(G[i].x, G[j].x);
      return o ? Math.abs(o.med) + 0.5 * o.mad + 3 * o.bad + 3 * Math.max(0, 1 - wordsOf[i] / (wordsOf[j] || 1)) : 2;
    };
    const costIn = (members: number[]) => (i: number) => { let sum = 0, w = 0; for (const j of members) { w += weight(G[j]); if (j !== i) sum += weight(G[j]) * dist(i, j); } return w ? sum / w : 0; };
    // A timing copied in bulk is a weaker witness than uploads made for this very recording: when two
    // or more such uploads share a timing that roughly agrees with the bulk copy, theirs is shown.
    if (primaryBulk) {
      const p0 = G.findIndex((g) => g.x === primary);
      const ownI = G.map((_, i) => i).filter((i) => find(i) === find(p0) && !G[i].bulk);
      // Hand-made timings agreeing closely (to a few tenths of a second, hardly a line off) count together.
      const tight = (i: number, j: number) => { const o = textOffset(G[i].x, G[j].x); return !!o && Math.abs(o.med) <= 0.3 && o.mad <= 0.25 && o.bad <= 0.05; };
      const backed = (i: number) => G[i].n + ownI.filter((j) => j !== i && tight(i, j)).reduce((n, j) => n + G[j].n, 0);
      const cost = costIn(G.map((_, i) => i).filter((i) => find(i) === find(p0)));
      const k = ownI.filter((i) => backed(i) >= 2).sort((a, b) => cost(a) - cost(b))[0];
      if (k !== undefined) switchTo(k);
    }
    // Among timings that roughly agree, the one closest to all uploads is the best guess; switch when
    // that's clearly another one (ours ran a second behind three uploads that agree with each other,
    // or had a few lines placed seconds early).
    {
      const ci = G.findIndex((g) => g.x === primary);
      const members = G.map((_, i) => i).filter((i) => find(i) === find(ci));
      if (members.length >= 3) {
        const cost = costIn(members);
        const bestM = members.filter((i) => !G[i].bulk).sort((x, y) => cost(x) - cost(y) || G[y].n - G[x].n)[0];
        if (bestM !== undefined && bestM !== ci && cost(ci) - cost(bestM) > (G[ci].bulk ? 0 : 0.08)) switchTo(bestM);
      }
    }
    // Each timing's backing: its own copies plus the other timings agreeing with it.
    const backing = (g: Fam) => { const i = G.indexOf(g); return g.n + (i >= 0 ? size(i) - 1 : 0); };
    support = backing(G.find((g) => g.x === primary) || { x: primary, n: support });
    // The most complete text of this version (often an upload without timing): it fills sections
    // the timed upload left out (see fillHoles).
    const count = (t: unknown) => String(t || '').split(/\r?\n/).filter((l) => l.trim()).length;
    let full: string | null = null, fullN = Math.max(count(primary.plainLyrics), lineTimes(primary).length) + 4;
    for (const x of res) {
      if (!x.plainLyrics || x.instrumental || count(x.plainLyrics) < fullN) continue;
      if (ref && x.duration && Math.abs(x.duration - ref) > 3) continue;
      if (variantOf(x.trackName) !== variantOf(r.trackName) || scoreResult({ ...x, syncedLyrics: null, lyricsfile: null }, c, ref) < 60) continue;
      full = x.plainLyrics; fullN = count(full);
    }
    primary = { ...primary, fam: 1, votes: support };
    if (full) primary.full = full;
    let alts: LrcRecord[] = fams.slice(0, 5).map((g) => ({ ...g.x, votes: backing(g), bulk: !!g.bulk || undefined }));
    // Single misplaced lines: fixed where the other timings agree.
    const reps = [primary, ...fams.map((g) => g.x)];
    const p1 = primary;
    primary = lineConsensus(primary, reps.filter((x) => x !== p1));
    alts = alts.map((a) => lineConsensus(a, reps.filter((x) => x.id !== a.id)));
    // Real word-by-word timing beats estimated word times: when the timing chosen has only line starts
    // and an upload timed word by word agrees with it to about half a second, show that one (moved onto
    // the chosen line starts when those are better backed: more uploads, or the word timing is only a
    // bulk copy). Also an upload of another length, when it's this recording: YouTube's entry can run
    // on past the song (a video's ending, a silence), and then the song's own uploads are shorter.
    if (!hasWordTiming(primary)) {
      const pp = primary;
      const agrees = (a: LrcRecord) => hasWordTiming(a) && lengthNoWorse(a, pp, ref) && (closeTiming(pp, a) || closeTiming(pp, asLineTimed(a)));
      const w = alts.find(agrees) || res.find((a) => a.id !== pp.id && !otherRecording(pp, a) && !otherVersion(a) && !overruns(a, ref) &&
        variantOf(a.trackName) === variantOf(r.trackName) && scoreResult(songPart(a), c, 0) >= 60 && agrees(a));
      if (w) {
        const o = textOffset(w, primary) || textOffset(asLineTimed(w), primary);
        const sh = o && ((primary.votes || 1) > (w.votes || 1) || w.bulk) && Math.abs(o.med) >= 0.1 ? Math.round(o.med * 100) / 100 : 0;
        const old = { ...primary }; delete old.fam; delete old.full;
        alts = [old, ...alts.filter((a) => a !== w)];
        primary = { ...w, fam: 1, votes: Math.max(primary.votes || 1, w.votes || 1), bulk: undefined };
        if (sh) primary.shift = (w.shift || 0) + sh;
        if (full) primary.full = full;
      }
    }
    // A translation another upload of the same lines includes ("original^translation",
    // "original / translation"), when ours has none: shown under our lines.
    const near = (f: LrcRecord) => !(ref && f.duration && Math.abs(f.duration - ref) > 3) && variantOf(f.trackName) === variantOf(r.trackName);
    if (!splitTranslations(timedLines(primary), true).some((l) => l.tr)) {
      for (const x of res) {
        if (x === primary || x.id === primary.id || !hasSynced(x) || !near(x) || otherVersion(x)) continue;
        const trs = translationsFrom(x, primary);
        if (trs) { primary = { ...primary, trs }; break; }
      }
    }
    // Word times from other uploads of the same recording: a word-split upload's as they are; or,
    // from uploads that break our lines into more parts, where those parts start (a pause mid-line).
    if (!hasWordTiming(primary) && !isWordSplit(primary)) {
      for (const f of fine) {
        if (!near(f)) continue;
        const anchors = borrowWordTimes(primary, f, true);
        if (anchors && anchors.length) { primary = { ...primary, anchors, anchorsFrom: f.id }; break; }
      }
      if (!primary.anchors) {
        const pn = lineTimes(primary).length, seenT = [lineTimes(primary)], got = new Map<string, number[]>();
        // (Background vocals in parentheses: an upload that gives even one of them a line of its own
        // tells when it comes in.)
        const bgLines = timedLines(primary).some((l) => /\S\s*\(/.test(l.text));
        for (const f of res) {
          if (!hasSynced(f) || f.id === primary.id || !near(f) || fine.includes(f)) continue;
          const T = lineTimes(f);
          if (T.length < pn + (bgLines ? 1 : 3) && T.length < pn * 1.1) continue;
          if (seenT.some((S) => S.length === T.length && copyOf(T, S))) continue; // (a copy that adds lines still tells something)
          seenT.push(T);
          for (const [li, wi, t] of borrowWordTimes(primary, f, false) || []) {
            const key = li + ':' + wi; if (!got.has(key)) got.set(key, []); got.get(key)!.push(t);
          }
          if (seenT.length > 3) break;
        }
        const anchors = [...got].map(([key, ts]): [number, number, number] => { const [li, wi] = key.split(':').map(Number); ts.sort((a, b) => a - b); return [li, wi, ts[ts.length >> 1]]; })
          .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        if (anchors.length) primary = { ...primary, anchors, anchorsFrom: 'lines' };
      }
    }
    return { primary, alts };
  }
}

// No upload of this length at all, not even unsynced words: the upload of another version of the
// song that most uploads share. As it is when it fits this length; moved when the lengths are a few
// seconds apart (a longer intro); stretched to this length when its lines would run past the end and
// the lengths are near enough to be the same song at another pace; otherwise as it is.
export function otherVersionFrom(list: LrcRecord[], c: Cand | undefined, D: number): LrcRecord | null {
  if (!c || !c.a || !(D > 0)) return null;
  const pool = list.filter((x) => hasSynced(x) && !x.instrumental && (x.duration || 0) > 0 && scoreResult(x, c, 0) >= 60 &&
    variantOf(x.trackName) === variantOf(c.t) && !isWordSplit(x));
  let best: LrcRecord | null = null, bv = -1;
  for (const x of pool) {
    const T = lineTimes(x), v = pool.filter((y) => y !== x && copyOf(T, lineTimes(y))).length;
    if (T.length >= 4 && v > bv) { bv = v; best = x; }
  }
  if (!best || timingEnd(best) <= D - 1) return best;
  const bestR = best;
  const L = timedLines(bestR), T = L.map((l) => l.t), tEnd = T[T.length - 1];
  // Its real length, from the uploads of that timing (when none gives one past its last line, it's
  // unknown: then as it is).
  const lens = pool.filter((x) => (x.duration as number) > tEnd + 1 && (x === bestR || timingsAgree(T, lineTimes(x)))).map((x) => x.duration as number).sort((a, b) => a - b);
  if (!lens.length) return bestR;
  const Do = lens[lens.length >> 1], k = D / Do, b = D - Do;
  // A few seconds apart: a shorter intro, most likely (moved, like any upload of another length).
  if (Math.abs(b) <= 25 && T[0] + b >= -0.5 && tEnd + b <= D - 1) return { ...bestR, duration: Do, shift: Math.round(b * 10) / 10 };
  if (k < 0.6 || k > 1.6 || tEnd * k > D - 1) return bestR;
  return fitRecord(bestR, bestR, L.map((l) => l.text), T, k, 0, [[+k.toFixed(4), 0]], D);
}
