/* The local result cache: lyrics found for each song, kept in the view's local storage. */

/** The part of the Web Storage API the cache uses (localStorage, or a stand-in in tests). */
export interface KeyValueStorage {
  readonly length: number;
  key(i: number): string | null;
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

/** A storage that forgets everything when the page closes (when local storage is unavailable). */
export class MemoryStorage implements KeyValueStorage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
}

export const CACHE_PREFIX = 'yl1:'; // bumped when matching changes, so old (possibly wrong) matches are looked up again
// Saved lyrics are kept for the most recently played songs only (a few KB each), so local
// storage never fills up. Other entries (translations) stay.
export const KEEP_SONGS = 300;
const SONG_DATA = /^(ai):/; // per-song lookups that are cheap to redo
// Never dropped: "mytiming:…", "review:…", "tr:…" and the like, and "pick|…", the lyrics the person chose for
// a song. Picks used to count as saved lyrics, and every source keeps an entry of its own for each song, so a
// pick was gone after some 60 other songs.
const KEPT = /^([a-z0-9]+:|pick\|)/;

export class Store {
  readonly storage: KeyValueStorage;
  constructor(storage?: KeyValueStorage) {
    this.storage = storage || defaultStorage();
  }
  get<T = any>(k: string): T | null {
    try { const v = this.storage.getItem(CACHE_PREFIX + k); return v ? JSON.parse(v) : null; } catch { return null; }
  }
  set(k: string, v: unknown): void {
    try { this.storage.setItem(CACHE_PREFIX + k, JSON.stringify(v)); }
    catch {
      // Storage full: forget the songs not played for the longest time and try once more.
      try { this.prune(0.6); this.storage.setItem(CACHE_PREFIX + k, JSON.stringify(v)); } catch { /* give up quietly */ }
    }
  }
  remove(k: string): void {
    try { this.storage.removeItem(CACHE_PREFIX + k); } catch { /* storage unavailable */ }
  }
  private keys(): string[] {
    const out: string[] = [];
    for (let i = 0; i < this.storage.length; i++) { const k = this.storage.key(i); if (k != null) out.push(k); }
    return out;
  }
  /** Forget all but the most recently played songs (fraction: keep that share instead). */
  prune(fraction = 0): number {
    const songs: [number, string][] = [], extra: string[] = [];
    for (const k of this.keys()) {
      if (!k.startsWith(CACHE_PREFIX)) continue;
      const rest = k.slice(CACHE_PREFIX.length);
      if (SONG_DATA.test(rest)) { extra.push(k); continue; }
      if (KEPT.test(rest)) continue;
      let at = 0;
      try { at = JSON.parse(this.storage.getItem(k) || 'null').at || 0; } catch { /* unreadable: goes first */ }
      songs.push([at, k]);
    }
    songs.sort((a, b) => a[0] - b[0]);
    const keep = fraction ? Math.floor(songs.length * fraction) : KEEP_SONGS;
    const drop = songs.slice(0, Math.max(0, songs.length - keep));
    drop.forEach(([, k]) => this.storage.removeItem(k));
    if (extra.length > keep * 3) extra.slice(0, extra.length - keep * 3).forEach((k) => this.storage.removeItem(k));
    return drop.length;
  }
}

function defaultStorage(): KeyValueStorage {
  try {
    const ls = globalThis.localStorage;
    if (ls) { const k = CACHE_PREFIX + '__probe'; ls.setItem(k, '1'); ls.removeItem(k); return ls; }
  } catch { /* storage blocked */ }
  return new MemoryStorage();
}
