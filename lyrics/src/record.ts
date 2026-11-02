/* Facts about one LRCLIB record. */
import { norm, versionTag } from './text.ts';
import type { LrcRecord } from './types.ts';

export function hasSynced(r: LrcRecord | null | undefined): boolean {
  return !!(r && (r.syncedLyrics || (r.lyricsfile && /start_ms/.test(r.lyricsfile))));
}
export function hasAny(r: LrcRecord | null | undefined): boolean {
  return !!(r && (hasSynced(r) || r.plainLyrics || r.instrumental));
}
// Word-by-word timing? (Many Lyricsfiles list "words: []" for every line, which has none.)
// LRCLIB says so itself (hasWordSync); otherwise the Lyricsfile is looked at.
export function hasWordTiming(r: LrcRecord | null | undefined): boolean {
  if (r && typeof r.hasWordSync === 'boolean') return r.hasWordSync && !!r.lyricsfile;
  return !!(r && r.lyricsfile && /\bwords:[ \t]*(\r?\n[ \t]*-|\[[ \t]*\{)/.test(r.lyricsfile));
}
export function lyricsText(r: LrcRecord): string {
  return norm((r.plainLyrics || r.syncedLyrics || r.lyricsfile || '').slice(0, 20000));
}
// Another recording's words, not just another upload's (another language: they share hardly a word,
// as opposed to typos or a missing verse) - only judged when the titles name different versions.
const wordSets = new WeakMap<LrcRecord, Set<string>>();
export function lyricWords(x: LrcRecord): Set<string> {
  let w = wordSets.get(x);
  if (!w) { w = new Set(norm(String(x.syncedLyrics || x.plainLyrics || '').replace(/\[[^\]]*\]/g, ' ')).split(' ').filter(Boolean)); wordSets.set(x, w); }
  return w;
}
export function otherRecording(a: LrcRecord | null, b: LrcRecord | null): boolean {
  if (!a || !b || versionTag(a.trackName) === versionTag(b.trackName)) return false;
  const A = lyricWords(a), B = lyricWords(b);
  if (A.size < 10 || B.size < 10) return false;
  let n = 0; for (const w of A) if (B.has(w)) n++;
  return n / (A.size + B.size - n) < 0.3;
}
