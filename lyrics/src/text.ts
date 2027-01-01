/* Text helpers shared by parsing, matching and timing (ported from the lyrics wallpaper). */
import { fixLookalikes } from './latin.ts';

// A line of only a heading, like [Chorus] or [Verse 2: Ray Dalton], or a repeat mark (x2): not sung, so
// not timed. (A line in round brackets is sung: a backing vocal.)
// Also a heading written out, as in "Ref.", "Refren:", "Chorus 2", "Strofa", "Pripjev x2".
// (A heading pasted with its brackets doubled, "[Intro: Name]]", is one too.)
export const HEADING = /^\s*(\[+[^\]]*\]+|\(?\s*[x×]\s*\d+\s*\)?|\(?\s*(ref|refren|refrain|pripjev|pripev|chorus|pre-?chorus|post-?chorus|verse|strofa|kitica|bridge|intro|outro|hook|interlude|instrumental)\s*\.?\s*\d*\s*[:.]?\s*\)?\s*(\(?\s*[x×]\s*\d+\s*\)?)?)\s*$/i;
// A word that isn't sung: a repeat mark (x4) or a heading's name at a line's start ("Ref:"). Not timed.
export const UNSUNG = /^\(?\s*[x×]\s*\d+\s*\)?$|^(ref|refren|refrain|pripjev|pripev|chorus)\s*[.:]$/i;
export const REPEAT_MARK = /^\(?\s*[x×]\s*\d+\s*\)?$/i;
export const LEAD_LABEL = /^(ref|refren|refrain|pripjev|pripev|chorus)\s*[.:]$/i;
/** What a line shows, without what isn't sung: a repeat mark at its end ("x4") or a heading's name at
 *  its start ("Ref:"). Null: nothing in it is sung (a heading written out, a mark alone). Headings in
 *  square brackets stay: they can name the singer (see singerLabels). */
export function sungPart(text: string): string | null {
  const txt = cleanText(text);
  if (!txt || /^\[/.test(txt)) return text;
  if (HEADING.test(txt)) return null;
  const ws = txt.split(' ');
  let a = 0, b = ws.length;
  if (b - a > 1 && REPEAT_MARK.test(ws[b - 1]) && ws.slice(a, b - 1).some((w) => /\p{L}/u.test(w))) b--;
  if (b - a > 1 && LEAD_LABEL.test(ws[a])) a++;
  return a === 0 && b === ws.length ? text : ws.slice(a, b).join(' ');
}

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
// A speaker's name written before their part, as some lyrics do ("Ana:" on a line of its own, or
// "Marko: and then a line"): one to three capitalised words (joined by "i", "and", "&", "x") ending in
// a colon, that aren't a heading ("Refren:").
const NAME_LABEL = /^(\p{Lu}[\p{L}'’.-]*(?:\s+(?:\p{Lu}[\p{L}'’.-]*|i|and|&|x)){0,2})\s*:(?:\s+(.*))?$/u;
/** The speakers lyrics name this way (their names as norm gives them): only when they name two or more
 *  different ones, since one stray "Mama:" is more likely sung. */
export function writtenSpeakers(texts: string[]): string[] {
  const found = new Set<string>(), labels = new Set<string>();
  for (const t of texts) {
    const txt = cleanText(t), m = txt.match(NAME_LABEL);
    if (!m || HEADING.test(txt) || LEAD_LABEL.test(m[1] + ':') || SECTION.test(m[1])) continue;
    labels.add(norm(m[1]));
    for (const w of norm(m[1]).split(' ')) if (w.length >= 2 && !['i', 'and', 'x'].includes(w)) found.add(w);
  }
  return labels.size >= 2 ? [...found] : [];
}
// (A number may follow with no space: "[Strofa1: Iggy Biznis]".) Without brackets a heading is the word
// alone, a number or "x2" after it, or a name after a colon ("Verse 2", "Chorus:", "Verse 1: Iggy"): a sung
// line that starts with one of the words isn't one ("Break it down by shapes and sizes", My Type by Saint
// Motel, 2026-12-15: it was hidden as a heading, in every source's lyrics and in the user's own).
const SECTION_WORD = '(?:verse|chorus|hook|bridge|intro|outro|refren|refrain|strofa|pre-?chorus|post-?chorus|coro|estribillo|interlude|drop|break)';
export const SECTION = new RegExp(
  `^(?:[\\[\\(]\\s*${SECTION_WORD}(?:\\b|(?=\\d))[^\\]\\)]*[\\]\\)]\\s*:?` +
  `|${SECTION_WORD}\\s*\\d*\\s*\\(?(?:[x×]\\s*\\d+)?\\)?\\s*(?::.*)?)$`, 'i');

// A version after a dash, as Spotify names it, in brackets, as YouTube Music and LRCLIB do:
// "Old Town Road (feat. Billy Ray Cyrus) - Remix" -> "Old Town Road (feat. Billy Ray Cyrus) (Remix)".
// (Read as nothing, Spotify's remix found the original's lyrics, without the verse added: 2026-12-13.)
// A remaster, a radio edit or a single version isn't another song: "- Remastered 2011", "- Radio Edit" stay,
// and go where a title's tail goes. (Toca Toca - Radio Edit, 2026-12-13: asked for as "Toca Toca (Radio Edit)",
// Unison's "Toca Toca" was turned down as another version.)
const SAME_SONG = /\b(remaster|radio|single|original|album\s+version|mono|stereo|clean|explicit)/i;
const DASH_VERSION = /\s+[-–—]\s+([^-–—()[\]]*\b(remix|mix|edit|version|versi[oó]n|live|acoustic|unplugged|instrumental|karaoke|sped up|slowed|rework|bootleg|vip|extended|club|dub|demo)\b[^-–—()[\]]*)$/i;
export function dashVersion(t: unknown): string {
  const s = String(t || '');
  return SAME_SONG.test(s.match(DASH_VERSION)?.[1] || '') ? s : s.replace(DASH_VERSION, ' ($1)');
}

// Title without anything in brackets ("Song (Some Version)" -> "song").
export function core(s: unknown): string {
  return norm(dashVersion(s).replace(/\s*[\(\[\{][^\)\]\}]*[\)\]\}]/g, ' '));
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
  t = dashVersion(t);
  return t.replace(/\s*[\(\[][^\)\]]*[\)\]]/g, '').trim() || t;
}

// A title's own version name, from its brackets ("Song (Coast 2014) [feat. X]" -> "coast 2014"),
// without featured artists, "Official Video", "Explicit" and the like. Spelt differently it can be
// another recording (one spelling sung in English, the other in Spanish).
export function versionTag(t: unknown): string {
  const s = dashVersion(t).replace(NOISE, ' ').replace(FEAT, ' ');
  return norm((s.match(/[\(\[\{][^\)\]\}]*[\)\]\}]/g) || []).join(' '));
}
// The title with its version name but without featured artists and the like.
export function taggedTitle(t: unknown): string {
  return dashVersion(t).replace(NOISE, '').replace(FEAT, '').replace(/\s*\|.*$/, '').replace(/\s+/g, ' ').trim();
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

// Is `tr` only the line again: the same words give or take punctuation, a filler like "oh", or a
// spelling (British and American English)? Then it isn't a translation.
export function sameLine(line: string, tr: string): boolean {
  const a = norm(line).split(' ').filter(Boolean), b = norm(tr).split(' ').filter(Boolean);
  if (!b.length) return true;
  if (!a.length) return false;
  const left = a.slice();
  let shared = 0;
  for (const w of b) {
    const i = left.findIndex((x) => x === w || spelledLike(x, w));
    if (i >= 0) { shared++; left.splice(i, 1); }
  }
  return shared >= b.length * 0.85 && shared >= a.length * 0.6;
}

// The same word spelled another way ("colour" and "color", "realise" and "realize", "centre" and "center").
function spelledLike(x: string, y: string): boolean {
  const n = Math.min(x.length, y.length);
  if (n < 3 || x[0] !== y[0] || Math.abs(x.length - y.length) > 2) return false;
  return editDistance(x, y) <= (n >= 5 ? 2 : 1);
}

/** The same word with its spelling put right (one letter, or two of a long word, added, left out or changed).
 *  Small letters and digits only; a number is never another number. */
export function respelled(x: string, y: string): boolean {
  const long = Math.max(x.length, y.length), most = long >= 8 ? 2 : long >= 4 ? 1 : 0;
  return most > 0 && Math.abs(x.length - y.length) <= most && !/\d/.test(x + y) && editDistance(x, y) <= most;
}

function editDistance(x: string, y: string): number {
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[y.length];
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

// Letters English doesn't use, and scripts other than Latin. (Not é, è, ï or ç: English borrows those.)
const NOT_ENGLISH = /[äöüåøæßčćžšđłńśźżőűğışñõãœ\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Devanagari}]/iu;

/** Is the line plainly not in `lang`, by its spelling alone? Only known for English: a word spelt with
    letters English doesn't have isn't English. Words of `names` (the song's title and artist) are
    names and don't count. A model can take a line that's mostly names for English; this can't.
    (A Latin word with a lookalike Cyrillic or Greek letter inside is still a Latin word.) */
export function plainlyNotIn(lang: string, line: string, names = ''): boolean {
  if (norm(lang).split(' ')[0] !== 'english') return false;
  const words = (s: string) => fixLookalikes(s).toLowerCase().split(/[^\p{L}\p{M}]+/u).filter(Boolean);
  const skip = new Set(words(names));
  return words(line).some((w) => !skip.has(w) && NOT_ENGLISH.test(w));
}

/** Are these lines' translations English, and the lines themselves not? An upload doesn't say what it holds beside
    each line: it can be English words with Spanish beside them, or the same words in Latin letters. Told by the
    small words nearly every English line has. Lines that are the same on both sides don't count. */
const ENGLISH_SMALL = /(?:^| )(?:the|you|your|and|my|are|with|that|this|what|have|of|it|we|not|when|will|from|i m|don t|can t)(?= |$)/;
export function translatedToEnglish(lines: { text: string; tr?: string }[]): boolean {
  const L = lines.filter((l) => l.tr && !sameLine(l.text, l.tr));
  if (L.length < 4) return false;
  const share = (f: (l: { text: string; tr?: string }) => string) => L.filter((l) => ENGLISH_SMALL.test(norm(f(l)))).length / L.length;
  const tr = share((l) => l.tr as string);
  return tr >= 0.4 && share((l) => l.text) < tr / 2;
}
