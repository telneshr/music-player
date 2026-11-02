/* Text helpers shared by parsing, matching and timing (ported from the lyrics wallpaper). */

export function cleanText(s: unknown): string {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

export function norm(s: unknown): string {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, 'and').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

// Brackets that only describe the upload ("(Official Video)", "[HD]", "(Remastered)").
export const NOISE = /\s*[\(\[\{][^\)\]\}]*\b(official|video|audio|lyrics?|visuali[sz]er|music\s*video|mv|hd|hq|4k|remaster(ed)?|explicit|clean|color\s*coded|full\s*album|topic|live\s*performance|performance\s*video)\b[^\)\]\}]*[\)\]\}]/gi;
export const FEAT = /\s*[\(\[]\s*(feat\.?|ft\.?|featuring|with)\s+[^\)\]]*[\)\]]/gi;
// Titles that look like a video's rather than a song's.
export const MESSY = /[\(\[\|]|\s[-–—]\s|official|lyric|video|vevo|topic|remaster|\bhd\b|\bmv\b/i;
// Section headers ("[Chorus]", "Verse 2:"), never sung.
export const SECTION = /^[\[\(]?\s*(verse|chorus|hook|bridge|intro|outro|refren|refrain|strofa|pre-?chorus|post-?chorus|coro|estribillo|interlude|drop|break)\b[^\]\)]*[\]\)]?:?$/i;

// Title without anything in brackets ("Song (Some Version)" -> "song").
export function core(s: unknown): string {
  return norm(String(s || '').replace(/\s*[\(\[\{][^\)\]\}]*[\)\]\}]/g, ' '));
}
export function tokens(s: string): Set<string> {
  return new Set(s.split(' ').filter(Boolean));
}
// Title words without fillers: "The Theme From the Show" ~ "The Show - Main Theme".
export const FILLER = new Set(['the', 'a', 'an', 'of', 'from', 'to', 'in', 'on', 'for', 'and', 'main', 'song']);
export function jaccard(a: string, b: string): number {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const x of A) if (B.has(x)) n++;
  return n / (A.size + B.size - n);
}
export function jaccardCore(a: string, b: string): number {
  const f = (s: string) => s.split(' ').filter((w) => w && !FILLER.has(w)).join(' ');
  return jaccard(f(a), f(b));
}

// The title LRCLIB's field search is asked with: without anything in brackets.
export function searchTitle(t: string): string {
  return t.replace(/\s*[\(\[][^\)\]]*[\)\]]/g, '').trim() || t;
}

// A title's own version name, from its brackets ("Song (Coast 2014) [feat. X]" -> "coast 2014"),
// without featured artists, "Official Video", "Explicit" and the like. Spelt differently it can be
// another recording (one spelling sung in English, the other in Spanish).
export function versionTag(t: unknown): string {
  const s = String(t || '').replace(NOISE, ' ').replace(FEAT, ' ');
  return norm((s.match(/[\(\[\{][^\)\]\}]*[\)\]\}]/g) || []).join(' '));
}
// The title with its version name but without featured artists and the like.
export function taggedTitle(t: unknown): string {
  return String(t || '').replace(NOISE, '').replace(FEAT, '').replace(/\s*\|.*$/, '').replace(/\s+/g, ' ').trim();
}
// Does a result carry the version name we asked for? 1 yes, 0 nothing asked, -1 has none, -2 has another.
export function tagMatch(want: unknown, title: unknown): -2 | -1 | 0 | 1 {
  const Q = tokens(versionTag(want));
  if (!Q.size) return 0;
  const R = tokens(versionTag(title));
  return [...Q].every((w) => R.has(w)) ? 1 : R.size ? -2 : -1;
}

// The "which version" words of a title: "Song (Some DJ Radio Edit)" -> "edit", "Song" -> "".
const VARIANT = /\b(remix|mix|edit|version|versi[oó]n|live|acoustic|unplugged|instrumental|karaoke|sped|slowed|rework|bootleg|vip|cover|remaster(ed)?|demo|extended|club|dub)\b/gi;
export function variantOf(title: unknown): string {
  const extra = String(title || '').match(/[\(\[][^\)\]]*[\)\]]|\s[-–—]\s.*$/g) || [];
  const words = extra.join(' ').replace(NOISE, ' ').match(VARIANT) || [];
  return [...new Set(words.map((w) => w.toLowerCase().replace(/ed$/, '').replace('versión', 'version')))].sort().join(' ');
}

// How alike two lines are (letter pairs), so a line still matches when another upload of the
// same song spells it a little differently.
export function lineLike(a: string, b: string): number {
  a = norm(a).replace(/ /g, ''); b = norm(b).replace(/ /g, '');
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const m = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) { const g = a.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); }
  let n = 0;
  for (let i = 0; i < b.length - 1; i++) { const g = b.slice(i, i + 2), c = m.get(g); if (c) { n++; m.set(g, c - 1); } }
  return 2 * n / (a.length + b.length - 2);
}

export function lowerBound(arr: ArrayLike<number>, x: number): number {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < x) lo = m + 1; else hi = m; }
  return lo;
}

// "A, B & A" -> "A, B" (players sometimes repeat a name).
export function dedupeArtists(s: unknown): string {
  const parts = String(s || '').split(/(\s*(?:\/|,|;|&|\bx\b|\band\b)\s*)/i);
  const seen = new Set<string>(); let out = '';
  for (let i = 0; i < parts.length; i += 2) {
    const name = parts[i].trim(), k = norm(name);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out += (out ? (parts[i - 1] || ', ') : '') + name;
  }
  return out || cleanText(s);
}
