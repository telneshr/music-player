/* Candidate titles, and scoring LRCLIB results against what is playing. */
import { cleanText, core, dashVersion, FEAT, jaccard, jaccardCore, NOISE, norm, tagMatch, tokens, variantOf } from './text.ts';
import { hasAny, hasSynced, hasWordTiming, lyricsText } from './record.ts';
import { overruns } from './timing.ts';
import type { LrcRecord } from './types.ts';

export interface Cand { t: string; a: string; ai?: boolean }

// The names to search with: as given, cleaned of "(Official Video)" and the like, without featured
// artists, the first artist only, and "Artist - Title" titles split.
const VIDEO_TAIL = /\s+[-–—]\s+(?:official\b|(?:music|lyrics?)\s*video\b|video\s*(?:oficial|ufficiale|officiel)\b|(?:official\s*)?audio\b|lyrics?\b|visuali[sz]er\b).*$/i;

export function candidates(title: string, artist: string): Cand[] {
  const list: Cand[] = [];
  const add = (t: string, a: string) => {
    t = cleanText(t); a = cleanText(a);
    if (!t) return;
    if (!list.some((c) => norm(c.t) === norm(t) && norm(c.a) === norm(a))) list.push({ t, a });
  };
  const a0 = cleanText(artist).replace(/\s*-\s*topic$/i, '').replace(/vevo$/i, '').trim();
  add(title, artist);
  const t1 = dashVersion(title).replace(NOISE, '').replace(/\s*\|.*$/, '').trim();
  add(t1, a0);
  const t2 = t1.replace(FEAT, '').replace(/\s+[-–]\s+.*(remaster|version|edit|mix|live).*$/i, '').trim();
  add(t2, a0);
  const firstArtist = a0.split(/\s*(?:,|&|\s+x\s+|\bfeat\.?|\bft\.?|\bfeaturing\b|\band\b)\s*/i)[0];
  add(t2, firstArtist);
  // "Song - Official Music Video - Some Contest 2023": after the dash comes the video's name, not the song's.
  const t3 = t2.replace(VIDEO_TAIL, '').trim();
  add(t3, a0);
  // "Artist - Title" titles (YouTube & co.)
  const dash = t3.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dash) { add(dash[2], dash[1]); add(dash[2].replace(FEAT, ''), dash[1].split(/\s*(?:,|&|feat\.?|ft\.?)\s*/i)[0]); }
  return list;
}

// Score a search result against what we asked for. Returns -Infinity when the title
// or artist clearly doesn't match, so e.g. a translated version with a different
// title is never picked just because the artist and length fit.
export function scoreResult(r: LrcRecord, c: Cand, duration: number): number {
  if (!hasAny(r)) return -Infinity;
  const tq = core(c.t) || norm(c.t), tr = core(r.trackName) || norm(r.trackName);
  const named = !!c.a && inBrackets(c.t, r.trackName);
  let s: number;
  // ("Song - TV Size", as Gemini may name it, is LRCLIB's "Song (TV Size)".)
  if (tq === tr || norm(c.t) === norm(r.trackName)) s = 60;
  else if (named) s = 54;
  else { const j = Math.max(jaccard(tq, tr), jaccardCore(tq, tr)); if (j < 0.6) return -Infinity; s = 60 * j - 10; }
  // Penalise extra words in the result's full title, e.g. "(Spanish Version)", "(Live)".
  if (norm(r.trackName) !== norm(c.t) && /\b(version|versi[oó]n|live|remix|mix|edit|acoustic|instrumental|karaoke|cover|translation|traduc|sped|slowed)\b/i.test(r.trackName || '') &&
      !/\b(version|versi[oó]n|live|remix|mix|edit|acoustic|instrumental|karaoke|cover|sped|slowed)\b/i.test(c.t)) s -= 25;
  if (c.a) {
    const aq = norm(c.a), ar = norm(r.artistName);
    if (aq === ar) s += 35;
    else if (ar.includes(aq) || aq.includes(ar) || jaccard(aq, ar) >= 0.5) s += 20;
    else return -Infinity;
  }
  // The version name in brackets: the same one, none, or another. (Not when the brackets are the title.)
  if (!named) s += [-12, -4, 0, 8][tagMatch(c.t, r.trackName) + 2];
  if (hasSynced(r)) s += 30; else if (r.instrumental) s += 5;
  // Word timing only settles a tie: LRCLIB's word timing is often rough, and an upload that fits the
  // song's length better is worth more (telnes can time the words itself).
  if (hasWordTiming(r)) s += 1;
  // Songs almost always contain their own title; translations usually don't.
  const sung = named ? norm(r.trackName) : tq;
  if (!r.instrumental && sung.length >= 3) {
    const lt = lyricsText(r);
    if (lt.includes(sung)) s += 15; else if ([...tokens(sung)].every((w) => w.length < 3 || lt.includes(w))) s += 8; else s -= 10;
  }
  // The closer the length, the better, a little even within 2 s (whole seconds: LRCLIB's lengths are rounded).
  if (duration > 0 && r.duration) { const d = Math.abs(r.duration - duration); s += d <= 2 ? 15 - 2 * Math.floor(d) : d <= 5 ? 5 : d <= 15 ? -15 : -45; }
  if (overruns(r, duration)) s -= 60; // timed for a longer version
  return s;
}

// YouTube can name a song after what it was made for, with the song's own name in brackets:
// "Hello Neighbor Song (Get Out)" is LRCLIB's "Get Out". Brackets naming a version ("(Live)",
// "(Remix)") or the upload ("(Official Video)") never count as the title.
export function inBrackets(asked: string, trackName: string | undefined): boolean {
  const want = norm(trackName);
  if (want.length < 2) return false;
  return [...String(asked || '').matchAll(/[\(\[]([^\(\)\[\]]+)[\)\]]/g)].some((m) =>
    norm(m[1]) === want && !variantOf(`x (${m[1]})`) && !m[0].match(NOISE) && !m[0].match(FEAT));
}

// A title that says what the song is from: "Song - From the series X", "Song (From \"X\")".
const FROM_CREDIT = /(?:\s[-–—]\s+|[(\[]\s*)from\s+((?:["“'‘]|(?=[^)\]]*\b(?:series|soundtrack|motion picture|film|movie)\b))[^)\]]*)/i;
const GUEST_IN_TITLE = /[(\[]\s*(?:feat\.?|ft\.?|featuring|with)\s+([^)\]]+)|\s(?:feat\.|ft\.|featuring)\s+([^()[\]]+)/gi;
const guestsIn = (title: string) => [...title.matchAll(GUEST_IN_TITLE)].map((m) => m[1] || m[2]);

/** Is this answer another version of the song, with a guest the one playing doesn't have ("Enemy" with
 *  JID, for "Enemy - From the series Arcane League of Legends": the same name and length, other words)?
 *  Only said for a title that names what it is from, played with its artists named one by one: a single
 *  artist may be all the player says of a song with a guest. */
export function extraGuest(title: string, artist: string, trackName: string | undefined, artistName: string | undefined): boolean {
  const from = FROM_CREDIT.exec(title);
  if (!from) return false;
  const artists = String(artist).split(/\s*(?:,|;|&|\/|•|\bfeat\.?|\bft\.?)\s*/i).map(norm).filter(Boolean);
  if (artists.length < 2) return false;
  // A word among the answer's artists (and the guests its title names) that isn't one of ours. (Words,
  // not names: uploads join names with commas, slashes, dots, "x" or only spaces.)
  const known = new Set(norm([artist, ...guestsIn(title), from[1], 'music topic and x feat ft featuring with'].join(' ')).split(' '));
  return norm([artistName || '', ...guestsIn(String(trackName || ''))].join(' ')).split(' ').some((w) => !!w && !known.has(w));
}

export function pick(results: unknown, c: Cand, duration: number): LrcRecord | null {
  if (!Array.isArray(results)) return null;
  let best: LrcRecord | null = null, bestScore = -Infinity;
  for (const r of results as LrcRecord[]) {
    const s = scoreResult(r, c, duration);
    if (s > bestScore) { bestScore = s; best = r; }
  }
  return bestScore >= 60 ? best : null;
}
