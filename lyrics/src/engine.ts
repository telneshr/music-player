/* The lyrics engine: takes the host's song and playback reports, finds the lyrics, keeps the clock,
   and handles translations. It draws nothing itself (see view.ts), so it also runs in tests. */
import { Lrclib, type FetchLike } from './lrclib.ts';
import { BetterLyricsApi } from './betterlyrics.ts';
import { LrcRed } from './lrcred.ts';
import { Amll } from './amll.ts';
import { FIRST_AMLL, FIRST_API, FIRST_LRCLIB, FIRST_LRCRED, Unison, chooseLyrics, rankOf } from './unison.ts';
import { asLineTimed, matchTranslations, timedLines, translatedLines } from './timing.ts';
import { applyTiming, fillLine, formatTiming, parseTiming, textCheck, textLines, textLineTimes, withoutSyllables, wordsOf, type OwnTiming, type WordTime } from './owntiming.ts';
import { readReview, readShift, readSpeakers, sharedTiming, sharedUpload, type SharedTiming, siteSong, SHIFT_ENTRY, SHIFT_MAX_MS, type SiteReview, type SiteShift, type SiteSpeakers } from './telnesde.ts';
import { toLyricsfile } from './unison.ts';
import { syllablesHeard, type SyllableStart } from './syllable.ts';
import { lyricsLang } from './estimate.ts';
import { parseLRC, parseLyricsfile } from './parse.ts';
import type { UploadDraft } from './publish.ts';
import { Store, type KeyValueStorage } from './cache.ts';
import { Gemini, trFor } from './gemini.ts';
import { Finder, ALT_VERSION, cacheKeyOf, type CacheEntry } from './lookup.ts';
import { buildLyrics, MUSIC_END, PLACE, shownLines, speakerKeys } from './lyrics.ts';
import { joinedName, type JoinSide } from './join.ts';
import { PlaybackClock } from './clock.ts';
import { VersionPicker } from './picker.ts';
import { hasAny, hasSynced, hasWordTiming } from './record.ts';
import { toLatin } from './latin.ts';
import { readPinyin, setSimplified } from './pinyin.ts';
import { joinTokens, kanjiIn, placeSent, placeWords, wordsWithin, type JaToken, type JaWord } from './japanese.ts';
import { asName, hanLanguage, isEastern, latinOf, lettersChange, lettersIn, readingKey, readLine, sentPieces, withTones, type LatinLang, type Piece, type PlacedWord, type Readers } from './readings.ts';
import { HEARABLE, unitsOf, unitStarts, unspaced } from './units.ts';
import { HEADING, UNSUNG } from './text.ts';
import { cleanText, lineLike, norm, plainlyNotIn, respelled, sameLine, sungPart, translatedToEnglish } from './text.ts';
import type { LyricsHost, LyricsOptions, PlaybackInfo, TrackInfo } from './host.ts';
import type { Item, Line, LrcRecord, LyricsModel, Media, UnisonCredit, Word } from './types.ts';

/** What can be wrong with a line the AI timed: it starts too early, too late, a word stays lit too long,
 *  words go too fast. */
// ("again": nothing in particular, it's just heard again: a line the AI left untimed, say. The app takes
// it as a line marked with nothing wrong in particular.)
export const FIXES = ['early', 'late', 'long', 'fast', 'again'];

// A word's letters and digits only, small (commas, a stutter's hyphens and the like don't count).
const letterKey = (w: string) => w.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/** Which of a line's words (shown) a note names: by its letters, the one at pos (from 1) if that's it,
 *  else the first; -1 when none is. */
export function wordNamed(words: { text: string }[] | null | undefined, word: unknown, pos: unknown): number {
  const k = typeof word === 'string' ? letterKey(word) : '';
  if (!words || !k) return -1;
  const p = Math.round(Number(pos)) - 1;
  if (p >= 0 && p < words.length && letterKey(words[p].text) === k) return p;
  return words.findIndex((w) => letterKey(w.text) === k);
}
/** The same word (the n-th with its letters) among other words of the line: the AI's, for one shown. */
// (The AI is given Cyrillic and Greek in Latin letters: compared that way.)
export function sameWordIn(shown: string[], at: number, words: string[]): number {
  const key = (w: string) => letterKey(toLatin(w));
  const k = key(shown[at] || '');
  if (!k) return -1;
  let n = 0;
  for (let j = 0; j < at; j++) if (key(shown[j]) === k) n++;
  for (let j = 0; j < words.length; j++) if (key(words[j]) === k && n-- === 0) return j;
  return -1;
}

export const LINE_LEAD = 0.15; // lines move into place this much early; the word fill stays exact
// LRCLIB is run by volunteers and is sometimes slow or briefly down. When it can't be reached,
// the song shows "Waiting for LRCLIB…" and the lookup quietly tries again (10 s, 30 s, 1 min,
// then every 2 min) for as long as the song plays; the lyrics appear as soon as it answers.
const RETRY_AFTER = [10, 30, 60, 120];
// 3: Gemini names each line's language, and lines in the language asked for get no translation, so
// those saved before (which could reword such lines) are asked for again.
// 4: lines made of the words of the song's lines in that language get none either (a model could give
// them another line's translation).
// 5: Gemini lists a line's words from other languages first, and a line with none gets no translation,
// even in a verse in another language.
// 6: Gemini is given the song as it's sung, and says what it's about and what its tricky phrases mean
// before translating, so lines are translated in context.
// 7: a line spelt with letters English doesn't have is never taken as English (a model could, for a
// line that's mostly names). Version 6 translations are kept; a song of theirs missing such a line
// asks for the missing lines once.
const TR_VERSION = 7;
const OLDEST_TR = 6;
// The next song's lyrics are looked up once this one has played this long, so a quick skip costs
// nothing, and its translation this close to the end, as that's a Gemini request per song.
const PREPARE_AFTER_S = 15;
const TRANSLATE_AHEAD_S = 60;
const EXPLAIN_LIMIT_MS = 90000;
// LRCLIB can have a translation someone wrote for the song: it's waited for this long before an AI is asked for one.
const LENT_WAIT_MS = 4000;
// Who can have one, the first going before the others.
const LENDERS = ['LRCLIB', 'Better Lyrics', 'lrc.red'] as const;
type Lender = typeof LENDERS[number];
// Reading notes on the AI's timing: Gemini may try a few models.
const NOTES_LIMIT_MS = 60000;

// aiOver: the AI was asked again for this song, so its translation goes before the one in the lyrics.
type TextItem = { text?: string; tr?: string; aiTr?: string; aiOver?: boolean };
// by: the AI that translated it ('' when more than one did; not kept before 2026-12-28).
type SavedTr = { t: Record<string, string>; v?: number; same?: boolean; over?: boolean; by?: string };
/** An entry of the Translate button's menu. */
export type TrChoice = { id: 'show' | 'hide' | 'again' | 'own'; label: string };
// A translation worth showing: one that only repeats the line (or spells it the British or American way) isn't.
const useful = (text: string | undefined, tr: string | undefined): string => (text && tr && !sameLine(text, tr) ? tr : '');
const textItemsOf = (m: LyricsModel): TextItem[] => (m.kind === 'plain' ? m.plain : m.items.filter((it) => !it.gap));
const trackKey = (artist: string, title: string) => (artist + '|' + title).toLowerCase();
const keyOf = (track: TrackInfo | null | undefined, artist: string, title: string) =>
  (track && typeof track.key === 'string' && track.key.includes('|') ? track.key.toLowerCase() : trackKey(artist, title));
const shortHash = (text: string) => { let h = 5381; for (let i = 0; i < text.length; i++) h = (h * 33 + text.charCodeAt(i)) >>> 0; return h.toString(36); };

export type ChangeKind = 'lyrics' | 'status' | 'translation' | 'track' | 'choices' | 'timing';

/** One of the lyrics found for the song, to choose from. */
export interface LyricsChoice {
  key: string;
  /** Where they're from ("Unison", "LRCLIB"…), or "Automatic" for the one LYRICS_PRIORITY picks. */
  source: string;
  /** How they're timed, and anything else that tells them apart ("another upload"). */
  detail: string;
  /** How long the song they're timed for is ("3:52"; '' when not known). */
  length: string;
  /** Shown now. */
  current: boolean;
  /** An LRCLIB upload whose words look like another song's (see otherSongsWords): still offered, marked. */
  doubt?: boolean;
}
// The lyrics a person picked for a song stay its lyrics until they pick "Automatic" (or for this long
// unplayed: the store keeps the songs played most recently).
interface OwnPick { at: number; r: LrcRecord; k: string }
// Two sources' lyrics combined by the person (see join.ts), kept for good. before: what they had picked until then.
// shift: how far they were moved by hand as a whole (ms); not in "hshift:…", which keeps one source's own move.
interface JoinedEntry { at: number; r: LrcRecord; before?: string; shift?: number }
// Word timing tapped here, kept for good: the store never drops keys like "mytiming:…" (see Store.prune).
interface OwnTimingEntry { at: number; file: string; r: LrcRecord; checked?: boolean }
/** Words the AI wrote down for a song with no lyrics: the lyrics made of them, and the hint it was given. */
interface AiWrittenEntry { at: number; r: LrcRecord; hint: string; language: string; checked?: boolean }
/** Lyrics the person gave for a song with none: their text as given, what the AI timed of it (per line,
 *  as a timing file has it), and the lyrics shown. Kept for good, like a timing ("yourwords:…"). */
// hand: lines of the AI's timing of them fixed by hand since (it leaves them as they are, unless marked).
// (guess: the rows of the text whose time telnes guessed, see withLineTimes.)
// (from, before: a copy of a source's lyrics, see WordsFrom; before: the person's pick for the song until the copy was made.)
interface YourWordsEntry { at: number; text: string; timed: OwnTiming['lines'] | null; r: LrcRecord; checked?: boolean; hand?: number[]; guess?: string[]; from?: WordsFrom; before?: OwnPick }
/** Where the words of the person's own copy of a source's lyrics are from ("Time the words with AI" on lyrics other
 *  than LRCLIB's): the source's name, and who to credit (two for combined lyrics). changed: the person changed the text since. */
export interface WordsFrom { name: string; parts: { id?: number | string; credit?: UnisonCredit }[]; changed?: boolean }
const fromOf = (r: LrcRecord): WordsFrom => ({
  name: sourceOf(r),
  parts: (r.joined ? r.joined.parts : [{ id: r.id, credit: r.unison }]).map((p) => ({ ...(p.id != null ? { id: p.id } : {}), ...(p.credit ? { credit: p.credit } : {}) })),
});
// What a rewritten entry of the person's lyrics keeps of where they're from.
const copyOf = (y: YourWordsEntry | null | undefined): Pick<YourWordsEntry, 'from' | 'before'> => ({ ...(y?.from ? { from: y.from } : {}), ...(y?.before ? { before: y.before } : {}) });
// A copy of a source's lyrics is made only when the AI timed this share of the lines it was asked for, or heard all of them.
const COPY_TIMED_SHARE = 0.9;
/** A note on the lyrics, as a bullet point: something good, or a problem. */
// timing/words: out of 10, 0 = not scored. (Older scores kept two notes, timingNote/wordsNote: read as bullets.)
// The person's score of a song's lyrics (v 2, 2026-12-08: one score; older ones with a timing and a words score are dropped).
interface SongReview { v: 2; source: string; score: number; notes: string[]; explicit: boolean | null; at: number }
// A line starting with a time, as in an .lrc file: [01:23.45]
// (joinedRow: lines joined in the box leave the second one's time in the middle: it goes, a space stays.)
const joinedRow = (row: string) => {
  const lead = row.match(/^(?:\s*\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\])*/)![0], rest = row.slice(lead.length);
  const clean = rest.replace(/\s*\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]\s*/g, ' ');
  return clean === rest ? row : lead + clean.trim();
};
const LRC_TIME = /^\s*\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/;
const lrcTime = (t: number) => { const c = Math.max(0, Math.round(t * 100)); return `[${String(Math.floor(c / 6000)).padStart(2, '0')}:${String(Math.floor(c / 100) % 60).padStart(2, '0')}.${String(c % 100).padStart(2, '0')}]`; };
/** A line the AI wrote: when it starts and ends, its words, each word's start (null: not placed) and
 *  when its last word ends. */
export interface AiWrittenLine { t: number; end: number; text: string; starts: (number | null)[] | null; ends?: (number | null)[] | null; letters?: LettersHeard[number] | null }
// How many times a line is sung: its last word a repeat mark ("x4", "(x4)"), 2 to 8 times, after words.
function repeatsOf(words: string[]): number {
  if (words.length < 2) return 1;
  const m = /^\(?\s*[x×]\s*(\d+)\s*\)?$/i.exec(words[words.length - 1].trim());
  const n = m ? Number(m[1]) : 1;
  return n >= 2 && n <= 8 && words.slice(0, -1).some((w) => /\p{L}/u.test(w)) ? n : 1;
}
// The AI's word ends for a line: each word's (a list), or before, only the last word's (a number).
const wordEnds = (e: unknown, n: number): (number | null)[] =>
  Array.isArray(e) ? Array.from({ length: n }, (_, j) => (typeof e[j] === 'number' && Number.isFinite(e[j]) ? e[j] : null))
    : Array.from({ length: n }, (_, j) => (j === n - 1 && typeof e === 'number' && Number.isFinite(e) ? e : null));
// Starts and ends as a timing's words: an end only after its start, and not past the next word's start.
const withEnds = (st: (number | null)[], en: (number | null)[]): { t: number | null; end: number | null }[] =>
  st.map((t, j) => {
    const e = en[j], next = st.slice(j + 1).find((x) => x != null);
    return { t, end: t != null && e != null && e > t && (next == null || e <= next) ? e : null };
  });
// A word as compared when lyrics are put right: letters and digits only, small.
const wordKey = (w: string) => w.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
// A word's timing for the word it's put on. Its syllables start at letters of it: each stays where the letters before
// it, or from it on, are written the same; where one of them has no such place, the word is whole.
const timeFor = (w: WordTime, was: string, now: string): WordTime => {
  const a = was.trim(), b = now.trim();
  if (!w.syl || a === b) return { ...w };
  const syl = w.syl.map(([at, t]): SyllableStart => {
    const back = b.length - (a.length - at);
    return [back > 0 && a.slice(at) === b.slice(back) ? back : at < b.length && a.slice(0, at) === b.slice(0, at) ? at : 0, t];
  });
  return syl.every(([at], k) => at > (k ? syl[k - 1][0] : 0)) ? { ...w, syl } : { t: w.t, end: w.end };
};
const SUNG_PER_LETTER = 0.12; // seconds, about: where the second half of a line cut in two starts, when no word is timed
const REBROKEN_MAX = 4; // lines looked at together, where a line was cut in two (or more) or lines were joined
const REBROKEN_LIKE = 0.7; // and how many of their words must be the same, when some were changed as well
/** Word timing kept through a change of the lyrics: each new line takes the timing of the old line it
 *  is (the same line, or a like one, in order), word for word where the words are the same, or only
 *  spelled differently (a word Notepad had "corrected", put back: each lost its time, 2027-01-01); words added get none, and a line with no word kept gets none (the AI can time those). A line cut in two, or
 *  lines joined, keep every word's time too (Enter pressed in a line too long: 2026-12-30, its second half
 *  lost its times). */
export function carryTiming(oldLines: string[], oldTimed: (WordTime[] | null)[], newLines: string[]): (WordTime[] | null)[] {
  return carryLines(oldLines, oldTimed, newLines).map((l) => l.timed);
}
/** The same, with the old lines each new one comes from: its first and its last word kept (-1: none). */
function carryLines(oldLines: string[], oldTimed: (WordTime[] | null)[], newLines: string[]): { timed: WordTime[] | null; from: number; to: number }[] {
  type W = { key: string; line: number; at: number; text: string };
  const wordsIn = (ls: string[], i: number): W[] => wordsOf(ls[i]).map((text, at) => ({ key: wordKey(text), line: i, at, text })).filter((w) => w.key);
  const olds = oldLines.map((_, i) => i).filter((i) => !HEADING.test(oldLines[i])), news = newLines.map((_, i) => i).filter((i) => !HEADING.test(newLines[i]));
  const ow = olds.map((i) => wordsIn(oldLines, i)), nw = news.map((i) => wordsIn(newLines, i));
  const out: { timed: WordTime[] | null; from: number; to: number }[] = newLines.map(() => ({ timed: null, from: -1, to: -1 }));
  // The words both have, in order (longest common run of words; one spelled differently counts for less).
  const common = (n: W[], o: W[]): [W, W][] => {
    const like = n.map((x) => o.map((y) => (x.key === y.key ? 10 : respelled(x.key, y.key) ? 6 : 0)));
    const L = Array.from({ length: n.length + 1 }, () => new Array<number>(o.length + 1).fill(0)), pairs: [W, W][] = [];
    for (let a = n.length - 1; a >= 0; a--) for (let b = o.length - 1; b >= 0; b--)
      L[a][b] = Math.max(L[a + 1][b], L[a][b + 1], like[a][b] ? L[a + 1][b + 1] + like[a][b] : 0);
    for (let a = 0, b = 0; a < n.length && b < o.length;) {
      if (like[a][b] && L[a][b] === L[a + 1][b + 1] + like[a][b]) pairs.push([n[a++], o[b++]]); else if (L[a + 1][b] >= L[a][b + 1]) a++; else b++;
    }
    return pairs;
  };
  const take = (pairs: [W, W][]) => {
    for (const [n, o] of pairs) {
      const l = out[n.line], ot = oldTimed[o.line];
      if (l.from < 0) l.from = o.line;
      l.to = o.line;
      if (!ot || ot.length !== wordsOf(oldLines[o.line]).length || ot[o.at].t == null) continue;
      l.timed ??= wordsOf(newLines[n.line]).map(() => ({ t: null, end: null }));
      l.timed[n.at] = timeFor(ot[o.at], o.text, n.text);
    }
  };
  // Lines from i (new) and j (old) with the same words but for where the lines end: how many of each, or null.
  const rebroken = (i: number, j: number): { n: number; o: number; pairs: [W, W][] } | null => {
    const joined = (ws: W[][], from: number, n: number) => ws.slice(from, from + n).flat();
    const sizes: [number, number][] = [];
    for (let n = 1; n <= REBROKEN_MAX && i + n <= nw.length; n++) for (let o = 1; o <= REBROKEN_MAX && j + o <= ow.length; o++) if (n + o > 2) sizes.push([n, o]);
    sizes.sort((x, y) => x[0] + x[1] - y[0] - y[1]);
    for (const [n, o] of sizes) {
      const a = joined(nw, i, n), b = joined(ow, j, o);
      if (a.length > 1 && a.length === b.length && a.every((w, k) => w.key === b[k].key)) return { n, o, pairs: a.map((w, k) => [w, b[k]]) };
    }
    // Some words changed as well: more alike together than the first line is alone.
    const share = (a: W[], b: W[], pairs: unknown[]) => pairs.length / Math.max(1, a.length, b.length);
    let best: { n: number; o: number; pairs: [W, W][] } | null = null, most = Math.max(REBROKEN_LIKE, share(nw[i], ow[j], common(nw[i], ow[j])) + 0.1);
    for (const [n, o] of sizes) {
      if (n > 1 && o > 1) continue;
      const a = joined(nw, i, n), b = joined(ow, j, o), pairs = common(a, b), like = share(a, b, pairs);
      const all = n > 1 ? new Set(pairs.map((x) => x[0].line)).size === n : new Set(pairs.map((x) => x[1].line)).size === o;
      if (all && like >= most) { best = { n, o, pairs }; most = like + 0.01; }
    }
    return best;
  };
  // Only the line breaks changed: word for word, one after the other.
  const every = (ls: string[], on: number[]): W[] => on.flatMap((line) => wordsOf(ls[line]).map((t, at) => ({ key: t.trim(), line, at, text: t })));
  const was = every(oldLines, olds), now = every(newLines, news);
  if (was.length === now.length && was.every((w, k) => w.key === now[k].key)) { take(now.map((w, k) => [w, was[k]])); return out; }
  let p = 0;
  for (let i = 0; i < news.length; i++) {
    const l = newLines[news[i]];
    for (let j = p; j < Math.min(olds.length, p + 6); j++) {
      const o = oldLines[olds[j]], same = norm(o) === norm(l), cut = same ? null : rebroken(i, j);
      if (cut) { take(cut.pairs); i += cut.n - 1; p = j + cut.o; break; }
      if (!same && !(lineLike(o, l) >= 0.5)) continue;
      take(common(nw[i], ow[j]));
      p = j + 1;
      break;
    }
  }
  return out;
}

/** Timing the words by hand: a line is picked, then a word, then where it starts and ends. */
export interface TimingSession {
  key: string;
  /** The LRCLIB upload whose words are timed. */
  base: LrcRecord;
  lines: string[];
  /** When each line starts, where the upload is timed by line. */
  lineTimes: (number | null)[];
  words: string[][];
  starts: (number | null)[][];
  ends: (number | null)[][];
  /** Starts marked since it was opened; the others are from before (the AI's, or marked earlier). */
  marked: boolean[][];
  /** The words as they were when it was opened: one left where it is keeps its syllables. */
  was: OwnTiming['lines'];
  /** Who made the timing it opened with; of the AI's, the lines fixed by hand since. */
  from: 'hand' | 'ai' | null;
  /** The person's own lyrics are timed (kept with them), not LRCLIB's. */
  yours?: boolean;
  handBefore: number[];
  /** Lines changed since it was opened. */
  touched: boolean[];
  /** The line and word picked (-1: none yet). */
  line: number;
  word: number;
  /** Anything marked since it was opened (or last saved). */
  changed: boolean;
  /** Something to say about the last mark that didn't stop it (see markStart). */
  note?: string;
}
// The timer's words to keep: a word not moved keeps the syllables the AI timed.
const timerLines = (s: TimingSession): OwnTiming['lines'] => s.lines.map((_, i) => (s.starts[i].some((t) => t != null)
  ? s.starts[i].map((t, j): WordTime => {
    const end = t != null ? s.ends[i][j] : null, o = s.was[i]?.[j];
    return { t, end, ...(o && o.syl && o.t === t && o.end === end ? { syl: o.syl } : {}) };
  }) : null));
const PICK_BEFORE_S = 0.5; // picking a line or word goes this far before it, to hear it come in
/** Which words of a line are in brackets: a backing voice, sung over the others (it may start before the
 *  word before it, or go on into the next line). A line all in brackets is just the line. */
export function bracketVoice(words: string[]): boolean[] {
  let depth = 0;
  const f = words.map((p) => {
    const w = p.trim();
    if (w.startsWith('(')) depth++;
    const inside = depth > 0;
    if (/\)[,.!?;:…"'’]*$/.test(w)) depth = Math.max(0, depth - 1);
    return inside;
  });
  return f.every(Boolean) ? f.map(() => false) : f;
}

/** When the AI heard each character of each word asked (per line, per word; null: a word it moved after). */
export type LettersHeard = ((number | null)[] | null)[][];
/** Where a word's later parts start (see units.ts), for a word whose first starts at t. */
type PartsHeard = ({ t: number; syl: SyllableStart[] } | null)[];
const PART_MIN_S = 0.1; // a part shorter than this lights up with the one before it (see syllable.ts)
// A line's words with the parts the AI timed of the ones written without spaces. next: the next line's start.
function withParts(ws: WordTime[], parts: PartsHeard | null | undefined, next: number | null): WordTime[] {
  if (!parts) return ws;
  return ws.map((w, j) => {
    const p = parts[j];
    if (w.t == null || !p || Math.abs(p.t - w.t) > 0.021) return w;
    const after = ws.slice(j + 1).find((x) => x.t != null)?.t ?? null;
    // (A line's last word with no end of its own lasts a while at most, and its parts can go on for longer.)
    const last = p.syl[p.syl.length - 1][1];
    const end = w.end ?? after ?? Math.max(last + PART_MIN_S, Math.min(next ?? Infinity, last + PART_LAST_S));
    const syl = p.syl.filter(([, t]) => end - t >= PART_MIN_S - 1e-6);
    return syl.length ? { t: w.t, end: w.end ?? (after == null ? Math.round(end * 100) / 100 : null), syl } : w;
  });
}
const PART_LAST_S = 0.6;
// Where the parts of a line's words were shown, and whether an answer moved any of them (0.1 s or more).
const partsKey = (ws: Word[] | null | undefined): string => JSON.stringify((ws || []).map((w) => w.syl || []));
function partsMoved(was: string, now: PartsHeard | null | undefined): boolean {
  const old = JSON.parse(was) as SyllableStart[][];
  return (now || []).some((p, j) => (p ? p.syl : []).some(([at, t]) => { const o = old[j]?.find(([a]) => a === at); return !o || Math.abs(o[1] - t) >= 0.1; }));
}

// A line's words with the syllables of its long ones, from when their letters were heard. next: the next line's start.
function withSyllables(ws: WordTime[], words: string[], heard: LettersHeard[number] | null | undefined, next: number | null, lang: string): WordTime[] {
  if (!heard) return ws;
  return ws.map((w, j) => {
    if (w.t == null) return w;
    const syl = syllablesHeard(words[j], w.t, w.end ?? ws.slice(j + 1).find((x) => x.t != null)?.t ?? next, heard[j], lang);
    return syl ? { ...w, syl } : w;
  });
}

/* The AI's answer with the timing kept before (old): lines kept (keep: fixed by hand) stay; asked with
   lines marked, only those change, the others stay as they are shown. (The AI places every line it
   heard: a line fixed by an earlier mark, not marked this time, went back to how it was, so fixing one
   line undid another.) Lines next to a marked one change too where they must, to keep the words in
   order. oldAi: the old timing is the AI's (a line of a timing by hand isn't dropped for none). */
function mergeAnswer(lines: string[], starts: ((number | null)[] | null)[], ends: (number | (number | null)[] | null)[] | null | undefined,
  old: OwnTiming['lines'] | null, oldAi: boolean, marked: Set<number>, keep: (i: number) => boolean, letters?: (LettersHeard[number] | null)[] | null, parts?: (PartsHeard | null)[] | null): OwnTiming['lines'] {
  const lang = lyricsLang(lines.map((text) => ({ text })));
  const onlyMarked = marked.size > 0 && !!old;
  const fresh = (i: number) => {
    const st = starts[i], words = wordsOf(lines[i]), n = words.length;
    if (!st || st.length !== n || !st.some((t) => t != null)) return null;
    const next = starts.slice(i + 1).map((l) => (l || []).find((t) => t != null)).find((t) => t != null) ?? null;
    const ws = withParts(withSyllables(withEnds(st, wordEnds(ends ? ends[i] : null, n)), words, letters?.[i], next, lang), parts?.[i], next);
    // (A word that stayed where it was keeps the syllables it had.)
    return ws.map((w, j) => { const o = old?.[i]?.length === n ? old[i]![j] : null; return !w.syl && o && o.syl && o.t === w.t && o.end === w.end ? { ...w, syl: o.syl } : w; });
  };
  const pick = (i: number, near: Set<number>) => {
    if (old && keep(i)) return old[i];
    if (onlyMarked && !marked.has(i) && !near.has(i) && old![i]) return old![i];
    return fresh(i) ?? (old && (oldAi || !marked.has(i)) ? old[i] : null);
  };
  // (Words in brackets left out: a second voice, sung over the line's others. Counted, brackets moved under
  // the line took every line from the AI's answer, undoing lines fixed before: Say My Name, 2026-12-03.)
  const voices = lines.map((l) => bracketVoice(wordsOf(l)));
  const inOrder = (ls: OwnTiming['lines']) => {
    let last = -Infinity;
    for (let i = 0; i < ls.length; i++) for (let j = 0; j < (ls[i] || []).length; j++) {
      const w = ls[i]![j];
      if (w.t == null || voices[i][j]) continue;
      if (w.t < last) return false;
      last = w.t;
    }
    return true;
  };
  let picked = lines.map((_, i) => pick(i, new Set()));
  if (onlyMarked && !inOrder(picked)) {
    const near = new Set<number>();
    for (const q of marked) for (let d = -2; d <= 2; d++) if (d) near.add(q + d);
    picked = lines.map((_, i) => pick(i, near));
    if (!inOrder(picked)) picked = lines.map((_, i) => (old && keep(i) ? old[i] : fresh(i) ?? (old ? old[i] : null)));
  }
  return picked;
}
const clockOf = (t: number) => { const c = Math.max(0, Math.round(t * 100) / 100); return Math.floor(c / 60) + ':' + (c % 60).toFixed(2).padStart(5, '0'); };
const OFFER_MAX = 10;
// (Rounded before it's split up: 179.6 s was "2:60".)
export const lengthText = (s: number | undefined) => { const r = Math.round(s || 0); return s && s > 0 ? Math.floor(r / 60) + ':' + String(r % 60).padStart(2, '0') : ''; };
// Tells apart the same upload timed by word and by line.
export const choiceKeyOf = (r: LrcRecord) => String(r.id) + (hasWordTiming(r) ? ':w' : hasSynced(r) ? ':l' : ':p');
// How far apart (seconds) the length of the song timed on telnes.de and of the one playing may be, when it was
// found by its name: more, and it's another edit, where the times don't fit.
const SHARED_LENGTH_S = 3;
const SHARED_AGAIN_MS = 5 * 60000;
// The sources telnes.de knows (as sourceOf names them); the person's own words and timings aren't among them.
const AMLL_AGAIN_MS = 65 * 1000; // (a little after AMLL's list may be read again)
const SITE_SOURCES = ['LRCLIB', 'Better Lyrics', 'Unison', 'lrc.red', 'AMLL TTML DB'];
const sourceOf = (r: LrcRecord) => (r.joined ? joinedName(r) : r.yourWords ? 'Your lyrics' : r.aiWritten ? 'The AI’s words' : r.mine ? 'Your timing' : !r.unison ? 'LRCLIB' : r.unison.lrcred ? 'lrc.red' : r.unison.amll != null ? 'AMLL TTML DB' : r.unison.api ? 'Better Lyrics' : 'Unison');
/** How a copy of a source's lyrics was made, after the source's name: by whom it was changed and timed. */
export const copyMade = (y: { timed: boolean; from?: WordsFrom; hand?: boolean }): string =>
  (y.from?.changed ? ', changed by you' : '') + (y.timed ? ', timed by AI' + (y.hand ? ' and you' : '') : '');
/** How an answer is timed, as telnes.de keeps it (syllable timing counts as word by word). */
export function timingTypeOf(r: LrcRecord): 'word' | 'line' | 'plain' | 'instrumental' {
  if (r.instrumental && !hasSynced(r) && !r.plainLyrics) return 'instrumental';
  const t = r.unison ? r.unison.timing : hasWordTiming(r) ? 'word' : hasSynced(r) ? 'line' : 'plain';
  return t === 'syllable' ? 'word' : t;
}
/** How an answer is timed, in words. */
export function timingText(r: LrcRecord): string {
  const t = r.unison ? r.unison.timing : hasWordTiming(r) ? 'word' : hasSynced(r) ? 'line' : 'plain';
  if (r.joined && new Set(r.joined.parts.map((p) => p.timing)).size > 1) return 'partly timed by word';
  if (r.fit) return 'timing fitted from another version';
  if (t === 'plain') return r.instrumental ? 'instrumental' : 'not timed';
  return 'timed by ' + t;
}

export interface EngineOptions {
  fetch?: FetchLike;
  storage?: KeyValueStorage;
  /** Wall clock (ms since 1970). */
  now?: () => number;
  /** Monotonic clock for playback (ms), performance.now by default. */
  perfNow?: () => number;
  /** Called when something the view shows has changed. */
  onChange?: (what: ChangeKind) => void;
  /** Called with short messages for the user ("Translation failed"). */
  onNotice?: (msg: string) => void;
  /** Wait for the song's length up to this long before choosing an upload (ms). */
  durationWaitMs?: number;
  /** Delay before looking up a song not seen before (ms): a quick skip doesn't start a lookup. */
  debounceMs?: number;
  lrclibBase?: string;
}

const emptyModel = (kind: LyricsModel['kind']): LyricsModel =>
  ({ kind, items: [], plain: [], hasWords: false, source: '', matchDuration: 0, trackId: 0, shift: 0, timingEnd: 0, fit: false });

// How long lyrics LRCLIB has already answered with wait for the other sources' answers (ms).
const UNISON_GRACE_MS = 1200;

/** Lyrics from LRCLIB that are another song's: their words share hardly any with every other source's
 *  ("Anyway" by Baby Lasagna: both its LRCLIB entries held his "Rim Tim Tagi Dim", while Better Lyrics
 *  had the right words). Uploads can be wrong; the other sources are curated. Never for lyrics of the
 *  person's own. */
export function otherSongsWords(r: LrcRecord | null, others: (LrcRecord | null | undefined)[]): boolean {
  if (!r || r.unison || r.mine || r.yourWords || r.aiWritten) return false;
  const words = (x: LrcRecord) => new Set(textLines(x).join(' ').toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}']+/gu) || []);
  const mine = words(r);
  if (mine.size < 8) return false;
  const known = others.filter((o): o is LrcRecord => !!o && o !== r).map(words).filter((w) => w.size >= 8);
  if (!known.length) return false;
  // (Words in common out of all the words of both: the same song, however timed or spelled, shares far more.)
  const share = (o: Set<string>) => { let n = 0; for (const w of mine) if (o.has(w)) n++; return n / (mine.size + o.size - n); };
  return known.every((o) => share(o) < 0.25);
}
// How soon "Search again" can be pressed again.
const SEARCH_AGAIN_GAP_MS = 10000;
const videoIdOf = (track: TrackInfo | null | undefined) => { const v = String((track && track.videoId) || ''); return /^[\w-]{6,20}$/.test(v) ? v : ''; };

export class LyricsEngine implements LyricsHost {
  readonly store: Store;
  readonly lrclib: Lrclib;
  readonly gemini: Gemini;
  readonly unison: Unison;
  readonly betterApi: BetterLyricsApi;
  readonly lrcRed: LrcRed;
  readonly amll: Amll;
  readonly finder: Finder;
  /** Every lyrics found for the song playing, to choose from, as the sources answer (null: none yet). */
  choices: LyricsChoice[] | null = null;
  /** Some source hasn't answered yet (the choices may grow). */
  gathering = false;
  /** The lyrics shown are the ones the person picked for this song. */
  ownPick = false;
  private offered: { key: string; auto: LrcRecord | null; recs: Map<string, LrcRecord> } | null = null;
  // The sources' answers last offered, to offer again when the person's own lyrics or timing change.
  private lastOffer: { key: string; best: LrcRecord | null; answers: [string, LrcRecord | null | undefined][] } | null = null;
  // Songs the person asked the AI to write the words of over a source's lyrics: they show as their pick.
  private readonly writeOver = new Set<string>();
  readonly clock = new PlaybackClock();
  readonly picker: VersionPicker;
  readonly media: Media = { title: '', artist: '', album: '', duration: 0 };
  /** Song key ('' when nothing plays). */
  key = '';
  model: LyricsModel = emptyModel(null);
  private showing: LrcRecord | null = null; // the record behind the model
  options: Required<LyricsOptions> = { translateTo: 'English', showTranslations: true, offsetMs: 0, latinLetters: false, latinLook: 'auto', latinOff: [], lineByLine: false, syllables: true, speakerColours: true, letterEffect: 'off' };
  private tr = { key: '', on: null as boolean | null };
  private readonly asking = new Set<string>(); // songs whose translation the person is waiting for
  private trFill: unknown = null;
  private searchedAgainAt = -Infinity;
  private ctl: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | 0 = 0;
  private recheckKey = '';
  private readonly lengthWaits: (() => void)[] = []; // (what to do once this song's length is known)
  private asked: { title: string; artist: string } | null = null;
  // Stays on from song to song once Translate is pressed, until Original is.
  private trFollow = false;
  private upcoming: { key: string; title: string; artist: string; album: string; duration: number; videoId: string } | null = null;
  private readonly upcomingMedia: Media = { title: '', artist: '', album: '', duration: 0 };
  private readonly upcomingFinder: Finder;
  private prep: { key: string; ctl: AbortController; done: Promise<void> } | null = null;
  private preparedKey = '';
  private trAhead: { key: string; done: Promise<void> } | null = null;
  private trAheadAsked = '';
  // The lines each has a translation for, whichever source's lyrics are shown (see lend), and their answers to come.
  private lent: { key: string; lines: Partial<Record<Lender, () => Line[]>>; heard: Promise<unknown> } | null = null;
  private lentFrom = new WeakMap<LyricsModel, Lender>(); // whose translation is under lyrics that had none
  // Lyrics reported as wrong are hidden for the rest of that play.
  private reportedKey = '';
  /** Set by the host: sends a report about an LRCLIB upload, and says whether LRCLIB took it. */
  reporter: ((trackId: number) => Promise<boolean>) | null = null;
  private readonly now: () => number;
  private readonly perfNow: () => number;
  private readonly onChange: (what: ChangeKind) => void;
  private readonly onNotice: (msg: string) => void;
  private readonly debounceMs: number;
  private readonly fetchFn: FetchLike;

  constructor(o: EngineOptions = {}) {
    this.fetchFn = o.fetch || ((url, init) => globalThis.fetch(url, init as RequestInit) as any);
    this.now = o.now || (() => Date.now());
    this.perfNow = o.perfNow || (() => performance.now());
    const tell = o.onChange || (() => {});
    this.onChange = (what) => { tell(what); if (what === 'lyrics' || what === 'translation') this.followJapanese(); };
    this.onNotice = o.onNotice || (() => {});
    this.debounceMs = o.debounceMs ?? 150;
    this.store = new Store(o.storage);
    this.lrclib = new Lrclib({ fetch: o.fetch, now: this.now, base: o.lrclibBase });
    this.gemini = new Gemini(this.store, { fetch: o.fetch, now: this.now });
    this.unison = new Unison(this.store, { fetch: o.fetch, now: this.now, durationWaitMs: o.durationWaitMs });
    this.betterApi = new BetterLyricsApi(this.store, { fetch: o.fetch, now: this.now, durationWaitMs: o.durationWaitMs });
    this.lrcRed = new LrcRed(this.store, { fetch: o.fetch, now: this.now, durationWaitMs: o.durationWaitMs });
    this.amll = new Amll(this.store, { fetch: o.fetch, now: this.now, durationWaitMs: o.durationWaitMs });
    this.finder = new Finder({ lrclib: this.lrclib, store: this.store, gemini: this.gemini, media: this.media, now: this.now, durationWaitMs: o.durationWaitMs });
    // Its own idea of "the song", sharing LRCLIB's one-at-a-time queue and the saved results.
    this.upcomingFinder = new Finder({ lrclib: this.lrclib, store: this.store, gemini: this.gemini, media: this.upcomingMedia, now: this.now, durationWaitMs: o.durationWaitMs });
    this.picker = new VersionPicker({
      store: this.store, media: this.media, perfNow: this.perfNow, now: this.now,
      apply: (r) => { this.showing = r; this.model = this.build(r); this.applyCachedTr(); this.onChange('lyrics'); },
    });
    this.clock.snapOK = (c) => this.snapOK(c);
    const prune = setTimeout(() => { try { this.store.prune(0); } catch { /* storage unavailable */ } }, 20000);
    (prune as { unref?: () => void }).unref?.(); // (in Node, as in the tests: don't keep the process alive)
  }

  /* ---------- host input ---------- */

  setTrack(track: TrackInfo | null): void {
    const title = cleanText(track && track.title);
    const artist = cleanText(track && track.artist);
    const album = cleanText(track && track.album);
    const duration = track && Number(track.duration) > 0 ? Number(track.duration) : 0;
    const videoId = videoIdOf(track);
    if (!title) { this.endTrack(); return; }
    const key = keyOf(track, artist, title);
    if (key === this.key) {
      // The same song: perhaps its album or length arrived.
      if (album) this.media.album = album;
      if (videoId) this.media.videoId = videoId;
      if (duration > 0 && Math.abs(duration - this.media.duration) > 0.5) {
        const had = this.media.duration > 0;
        this.media.duration = duration;
        if (!had) { this.durationKnown(); for (const go of this.lengthWaits.splice(0)) go(); }
        this.onChange('track');
      }
      return;
    }
    this.key = key;
    this.lengthWaits.length = 0;
    this.reportedKey = '';
    this.dropChoices();
    this.ownPick = false;
    this.stopTiming();
    this.picker.stop();
    Object.assign(this.media, { title, artist, album, duration, videoId });
    this.showing = null;
    this.clock.reset(0, this.perfNow());
    this.tr = { key: '', on: null };
    this.asked = { title, artist };
    this.recheckKey = '';
    this.model = emptyModel('loading');
    this.onChange('track');
    this.onChange('lyrics');
    this.abort();
    const ctl = this.ctl = new AbortController();
    if (this.upcoming && this.upcoming.key === key) this.upcoming = null;
    // The song was already being looked up ahead of time: that finishes, and its answer is used.
    if (this.prep && this.prep.key === key) {
      const lookup = () => { if (this.key === key && !ctl.signal.aborted) void this.runLookup({ title, artist, key, ctl, attempt: 0 }); };
      void this.prep.done.then(lookup, lookup);
      return;
    }
    this.cancelPrep();
    // Songs looked up before load straight away; new ones after a moment, so a quick skip doesn't
    // start a lookup. The song's length is waited for inside the lookup, while the first searches run.
    const known = this.store.get<CacheEntry>(cacheKeyOf(artist, title));
    const instant = !!(known && known.hit && known.r && known.r.altv === ALT_VERSION) || !!this.ownPickFor(key);
    this.timer = setTimeout(() => this.runLookup({ title, artist, key, ctl, attempt: 0 }), instant ? 0 : this.debounceMs);
  }

  setPlayback(p: PlaybackInfo): void {
    if (!p || typeof p !== 'object') return;
    const now = this.perfNow();
    const playing = !!p.playing;
    this.clock.setPlaying(playing, now);
    if (typeof p.position === 'number' && Number.isFinite(p.position)) {
      // How long ago the position was read (the report spent that long on its way).
      const age = typeof p.at === 'number' && Number.isFinite(p.at) ? Math.min(60000, Math.max(0, this.now() - p.at)) : 0;
      this.clock.observeAt(p.position, now, age / 1000);
    }
    this.prepareUpcoming();
  }

  /** The song after this one, as far as the queue says, or null. */
  setUpcoming(track: TrackInfo | null): void {
    const title = cleanText(track && track.title);
    const artist = cleanText(track && track.artist);
    const key = title ? keyOf(track, artist, title) : '';
    if (key === (this.upcoming ? this.upcoming.key : '')) return;
    if (this.prep && this.prep.key !== this.key) this.cancelPrep();
    this.upcoming = key && key !== this.key
      ? { key, title, artist, album: cleanText(track && track.album), duration: track && Number(track.duration) > 0 ? Number(track.duration) : 0, videoId: videoIdOf(track) }
      : null;
    this.prepareUpcoming();
  }

  private cancelPrep() {
    if (this.prep) this.prep.ctl.abort();
    this.prep = null;
  }

  private prepareUpcoming() {
    const next = this.upcoming;
    if (!next || !this.key || !this.clock.playing) return;
    // This song's own lyrics go first, and there's no asking while LRCLIB can't be reached.
    if (this.model.kind === 'loading' || this.model.kind === 'error') return;
    if (this.preparedKey === next.key) { this.translateUpcoming(next); return; }
    if (this.prep || this.position() < PREPARE_AFTER_S) return;
    const ctl = new AbortController();
    Object.assign(this.upcomingMedia, { title: next.title, artist: next.artist, album: next.album, duration: next.duration, videoId: next.videoId });
    const job = { key: next.key, ctl, done: Promise.resolve() };
    // Tried once per song either way: if it fails, the song looks for itself when it starts.
    const finished = () => {
      if (this.prep === job) this.prep = null;
      if (!ctl.signal.aborted) this.preparedKey = next.key;
    };
    this.prep = job;
    // (A song with lyrics the person picked needs nobody asked.)
    job.done = this.ownPickFor(next.key) ? Promise.resolve().then(finished) : Promise.all([
      this.upcomingFinder.lookup({ title: next.title, artist: next.artist, album: next.album }, ctl.signal),
      this.unison.find(this.upcomingMedia, ctl.signal),
      this.betterApi.find(this.upcomingMedia, ctl.signal),
      this.lrcRed.find(this.upcomingMedia, ctl.signal),
      this.amll.find(this.upcomingMedia, ctl.signal),
    ]).then(finished, finished);
  }

  private translateUpcoming(next: { key: string; title: string; artist: string }) {
    if (!this.trFollow || !this.gemini.enabled || this.trAheadAsked === next.key) return;
    if (!(this.media.duration > 0) || this.media.duration - this.position() > TRANSLATE_AHEAD_S) return;
    this.trAheadAsked = next.key;
    if ([this.betterApi, this.lrcRed].some((x) => this.sentInto(x.savedTranslations(this.upcomingMedia)))) return; // (one was sent with the lyrics)
    const found = this.store.get<CacheEntry>(cacheKeyOf(next.artist, next.title));
    if (!found || !found.hit || !found.r) return;
    const items = textItemsOf(buildLyrics(found.r, this.upcomingMedia));
    const done = this.askTr(next.key, items, next, true).then(() => {}, () => {});
    this.trAhead = { key: next.key, done };
  }

  /** Vocal-range loudness readings at song positions (seconds), for the version picker. */
  pushAudio(times: number[], levels: number[]): void {
    if (this.model.kind !== 'synced') return;
    const shift = this.options.offsetMs / 1000;
    this.picker.push(shift ? times.map((t) => t + shift) : times, levels);
  }

  setGeminiKey(key: string | null): void {
    this.gemini.setKey(key);
    this.onChange('translation');
  }

  /** Mistral's or DeepSeek's key (the same help as Gemini's). */
  setChatKey(who: 'mistral' | 'deepseek', key: string | null): void {
    this.gemini.setChatKey(who, key);
    this.onChange('translation');
  }

  setOptions(o: LyricsOptions): void {
    if (!o) return;
    const lang = this.options.translateTo;
    if (typeof o.translateTo === 'string' && o.translateTo.trim()) this.options.translateTo = o.translateTo.trim();
    if (typeof o.showTranslations === 'boolean') this.options.showTranslations = o.showTranslations;
    if (typeof o.offsetMs === 'number' && Number.isFinite(o.offsetMs)) this.options.offsetMs = o.offsetMs;
    if (typeof o.latinLetters === 'boolean') this.options.latinLetters = o.latinLetters;
    if (o.latinLook === 'auto' || o.latinLook === 'only' || o.latinLook === 'under' || o.latinLook === 'above') this.options.latinLook = o.latinLook;
    if (Array.isArray(o.latinOff)) this.options.latinOff = o.latinOff.filter((l) => typeof l === 'string');
    if (typeof o.lineByLine === 'boolean') this.options.lineByLine = o.lineByLine;
    if (typeof o.syllables === 'boolean') this.options.syllables = o.syllables;
    if (typeof o.speakerColours === 'boolean') this.options.speakerColours = o.speakerColours;
    if (o.letterEffect === 'off' || o.letterEffect === 'pop' || o.letterEffect === 'trail') this.options.letterEffect = o.letterEffect;
    if (this.options.translateTo !== lang) this.newLanguage();
    this.onChange('translation');
  }

  /** Text as it's shown: Cyrillic and Greek in Latin letters when that's turned on. Only ever for showing, never
   *  for looking up lyrics. (Chinese, Japanese and Korean are read a whole line at a time: latinLine, shownName.) */
  shown(text: string | null | undefined): string {
    return this.options.latinLetters ? lettersIn(String(text || ''), this.wantsLatin) : String(text || '');
  }
  /** A song's, artist's or album's name as it's shown: there the Latin letters always take the original's place. */
  shownName(text: string | null | undefined): string {
    const s = String(text || '');
    if (!this.options.latinLetters || !isEastern(s)) return this.shown(s);
    const pieces = this.namePieces(s);
    return this.shown(pieces ? asName(latinOf(pieces)) : s);
  }

  /** What can read Chinese characters (see readings.ts). */
  private readonly readers: Readers = { zh: readPinyin, ja: (line) => this.jaWords(line) };
  /** Traditional characters and their simplified ones, from Windows (see pinyin.ts). */
  setSimplified(pairs: string): void { setSimplified(pairs); this.newReadings(); }
  // Something can be read now that couldn't be: what's on screen is drawn again if it shows.
  private newReadings() {
    this.readKept.clear();
    this.onChange(this.options.latinLetters ? 'translation' : 'track');
  }
  private readonly wantsLatin = (l: LatinLang): boolean => !this.options.latinOff.includes(l);
  // Readings made by people that came with this song's lyrics, whichever source had them.
  private sentReads: { key: string; by: NonNullable<LrcRecord['sentReads']> } = { key: '', by: {} };
  private readonly readKept = new Map<string, Piece[] | null>();
  private readKeptFor = '';
  private hanKept: { model: LyricsModel; lang: 'zh' | 'ja' | '' } | null = null;
  // Which language this song's Chinese characters are in.
  private hanLang(): 'zh' | 'ja' | '' {
    if (this.hanKept?.model !== this.model) this.hanKept = { model: this.model, lang: hanLanguage(this.textItems().map((it) => it.text)) };
    return this.hanKept.lang || (hanLanguage([this.media.title, this.media.artist]) === 'ja' ? 'ja' : '');
  }
  private gotReads(key: string, by: LrcRecord['sentReads'] | null | undefined) {
    if (!by || this.key !== key) return;
    this.sentReads = { key, by: this.sentReads.key === key ? { ...by, ...this.sentReads.by } : by };
    this.newReadings();
  }
  private readsHeard: { key: string; done: Promise<unknown> } = { key: '', done: Promise.resolve() };

  /* Japanese: how its kanji are said is asked of the AI once per song and kept ("reads:…", never in the lyrics
     themselves), or of the offline dictionary when that was downloaded, which also answers without internet. The
     AI knows the song, so its answer counts first. A reading people sent with the lyrics beats both. */
  private ja: { key: string; ai: Record<string, JaWord[]>; dict: Record<string, JaWord[]>; tried: Set<string>; asking: boolean } = { key: '', ai: {}, dict: {}, tried: new Set(), asking: false };
  private jaDictionary: ((lines: string[]) => Promise<(JaToken[] | null)[] | null>) | null = null;
  private jaTold = false;
  /** The offline dictionary, or null when it isn't there. */
  useJapaneseDictionary(read: ((lines: string[]) => Promise<(JaToken[] | null)[] | null>) | null): void {
    this.jaDictionary = read;
    this.ja.dict = {};
    for (const t of [...this.ja.tried]) if (t.startsWith('dict ')) this.ja.tried.delete(t);
    this.newReadings();
  }
  private jaNow() {
    if (this.ja.key !== this.key) this.ja = { key: this.key, ai: this.store.get<{ r: Record<string, JaWord[]> }>('reads:' + this.key)?.r || {}, dict: {}, tried: new Set(), asking: false };
    return this.ja;
  }
  // (A line and its timed words can have their spaces in other places.)
  private readonly jaKey = (line: string) => line.replace(/\s+/g, '');
  private jaKnown(line: string): PlacedWord[] | null {
    const { ai, dict } = this.jaNow(), k = this.jaKey(line);
    return (ai[k] && placeWords(line, ai[k])) || (dict[k] && placeWords(line, dict[k])) || null;
  }
  private jaWords(line: string): PlacedWord[] | null {
    return this.jaKnown(line) || wordsWithin(line, this.jaNames().map((n) => [n, this.jaKnown(n)]));
  }
  private jaNames(): string[] { return [this.media.title, this.media.artist, this.media.album].filter(kanjiIn); }
  // The lines (and the song's names) in Japanese with kanji that nobody sent a reading for.
  private jaLines(): string[] {
    if (!this.key || !this.wantsLatin('ja') || this.hanLang() !== 'ja') return [];
    const sent = this.sentReads.key === this.key ? this.sentReads.by : {}, own = this.showing?.sentReads || {};
    const lines = this.textItems().map((it) => it.text || '').filter((t) => kanjiIn(t) && !own[readingKey(t)] && !sent[readingKey(t)]);
    return [...new Set([...lines, ...this.jaNames()])];
  }
  private followJapanese() {
    if (!this.options.latinLetters) return;
    const lines = this.jaLines(), ja = this.jaNow(), song = this.key;
    if (!lines.length) return;
    const untried = (who: string) => lines.filter((l) => !ja.ai[this.jaKey(l)] && !ja.tried.has(who + ' ' + l));
    // (Not the artist: the dictionary gets most names wrong, 米津玄師 as "Yonetsu Genshi", and the original is better.)
    const read = this.jaDictionary, forDict = read ? untried('dict').filter((l) => l !== this.media.artist) : [];
    if (read && forDict.length) {
      forDict.forEach((l) => ja.tried.add('dict ' + l));
      void read(forDict).then((all) => {
        if (this.ja !== ja || this.jaDictionary !== read || !all) return;
        let got = 0;
        all.forEach((tokens, i) => {
          const l = forDict[i], words = l && tokens ? joinTokens(tokens) : null;
          if (words && placeWords(l, words)) { ja.dict[this.jaKey(l)] = words; got++; }
        });
        if (got) this.newReadings();
      }, () => {});
    }
    if (!ja.asking && untried('ai').length) void this.askJapanese(song, ja);
  }
  private async askJapanese(song: string, ja: typeof this.ja) {
    ja.asking = true;
    try {
      // (A reading sent with the lyrics may still be on its way.)
      if (this.readsHeard.key === song) await Promise.race([this.readsHeard.done, new Promise((r) => setTimeout(r, 6000))]);
      if (this.ja !== ja || this.key !== song || !this.options.latinLetters) return;
      const lines = this.jaLines().filter((l) => !ja.ai[this.jaKey(l)] && !ja.tried.has('ai ' + l));
      if (!lines.length) return;
      if (!this.gemini.enabled) {
        if (!this.jaDictionary && !this.jaTold) { this.jaTold = true; this.onNotice('Reading Japanese kanji needs an AI key or the offline dictionary. Both are in Settings.'); }
        return;
      }
      lines.forEach((l) => ja.tried.add('ai ' + l));
      const out = await this.gemini.readJapanese(lines, this.songNames());
      if ('problem' in out) { if (this.key === song && this.options.latinLetters && !this.jaDictionary) this.onNotice('The Japanese couldn’t be read: ' + out.problem); return; }
      const r = Object.fromEntries(Object.entries(out.r).map(([l, w]) => [this.jaKey(l), w]));
      if (!Object.keys(r).length) return;
      const before = this.store.get<{ r: Record<string, JaWord[]> }>('reads:' + song)?.r;
      this.store.set('reads:' + song, { at: this.now(), by: out.by, r: { ...before, ...r } });
      Object.assign(ja.ai, r);
      if (this.ja === ja && this.key === song) this.newReadings();
    } catch (e) { console.warn('Japanese readings failed', e); } finally { ja.asking = false; }
  }
  /** The pieces of a line's reading in Latin letters, or null when it has none. line: its whole text, when `text`
   *  is that text as its timed words have it. */
  private linePieces(text: string, line = text): Piece[] | null {
    if (!isEastern(text)) return null;
    const han = this.hanLang(), about = [this.key, han, this.options.latinOff.join()].join('|');
    if (this.readKeptFor !== about) { this.readKeptFor = about; this.readKept.clear(); }
    const k = text + '\n' + line;
    let p = this.readKept.get(k);
    if (p === undefined) {
      const rk = readingKey(line), sent = this.showing?.sentReads?.[rk] || (this.sentReads.key === this.key ? this.sentReads.by[rk] : undefined);
      const lang: LatinLang = /[가-힣]/.test(text) ? 'ko' : /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) ? 'ja' : han || 'zh';
      const placed = sent && lang === 'ja' ? placeSent(text, sent.map((x) => x[1]).join(' ')) : null;
      const given = !sent || !this.wantsLatin(lang) ? null : (placed && readLine(text, 'ja', this.wantsLatin, { ja: () => placed })) || sentPieces(text, sent);
      p = given && lang !== 'zh' ? given : readLine(text, han, this.wantsLatin, this.readers);
      if (given && lang === 'zh') p = p ? withTones(given, p) : given;
      this.readKept.set(k, p);
    }
    return p;
  }
  // (A name of another song, in the queue, says nothing of its language when it's in Chinese characters alone.)
  private namePieces(name: string): Piece[] | null {
    const m = this.media, own = [m.title, m.artist, m.album].some((x) => x && (x.includes(name) || name.includes(x)));
    return own ? this.linePieces(name) : readLine(name, '', this.wantsLatin, this.readers);
  }
  /** How a line looks with the Latin letters on, or null when they change nothing in it. pieces: for Chinese,
   *  Japanese and Korean, which part is for which characters (see latinWords). */
  latinLine(text: string | null | undefined, line = text): { latin: string; pieces: Piece[] | null; look: 'only' | 'under' | 'above' } | null {
    if (!this.options.latinLetters || !text) return null;
    const pieces = this.linePieces(text, line || text), look = this.options.latinLook;
    if (!pieces && !lettersChange(text, this.wantsLatin)) return null;
    return { latin: pieces ? this.shown(latinOf(pieces)) : this.shown(text), pieces, look: look === 'auto' ? (pieces ? 'above' : 'only') : look };
  }

  /** Would the Latin letters button change anything for this song? */
  canLatinize(): boolean {
    const other = (s: string | null | undefined) => lettersChange(s, this.wantsLatin);
    return [this.media.title, this.media.artist].some((s) => other(s) || (isEastern(s) && !!this.namePieces(s)))
      || this.textItems().some((it) => other(it.text) || other(it.tr) || other(it.aiTr) || (!!it.text && !!this.linePieces(it.text)))
      || this.jaLines().length > 0; // (they can be asked for)
  }

  toggleLatin(): void {
    this.options.latinLetters = !this.options.latinLetters;
    if (this.options.latinLetters && this.gemini.enabled && !this.jaDictionary && this.jaLines().some((l) => !this.jaKnown(l))) this.onNotice('Asking the AI how the Japanese is read…');
    this.onChange('translation');
  }

  /* ---------- time ---------- */

  /** Song position (s) as shown. */
  position(now = this.perfNow()): number { return this.clock.position(now); }
  /** Time used for the lyrics: song position + offset. */
  lyricTime(now = this.perfNow()): number { return this.position(now) + this.options.offsetMs / 1000; }

  /** Index of the line shown at lyric time t (lines move in LINE_LEAD early). */
  indexAt(t: number): number {
    const it = this.model.items;
    let lo = 0, hi = it.length - 1, ans = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (it[mid].t <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
    return ans;
  }
  // Can the clock jump straight to the estimate without it being visible?
  private snapOK(c: number): boolean {
    const m = this.model;
    if (m.kind !== 'synced' || !m.items.length) return true;
    const idx = this.indexAt(c + this.options.offsetMs / 1000 + LINE_LEAD);
    if (idx < 0) return true;
    const cur = m.items[idx];
    return !!(cur && cur.gap && cur.end - c > 1.2);
  }

  /* ---------- status ---------- */

  /** Lyrics timed for a longer version (their lines run past this song's end). */
  longerVersion(): boolean {
    const m = this.model;
    return m.kind === 'synced' && !m.fit && !m.shift && this.media.duration > 0 && m.timingEnd > this.media.duration + 1;
  }
  statusText(): string {
    const m = this.model;
    switch (m.kind) {
      case 'loading': return 'Finding lyrics…';
      case 'none': return this.reportedKey && this.reportedKey === this.key ? 'Lyrics reported · hidden for this play'
        : 'No lyrics on LRCLIB, Unison, Better Lyrics, lrc.red or AMLL' + (this.gemini.problem ? ' · ' + this.gemini.problem : '');
      case 'instrumental': return 'Instrumental';
      case 'plain': return this.copyText() || (this.showing && this.showing.yourWords ? 'Your lyrics · not timed yet' : 'Unsynced lyrics');
      case 'error': return 'Waiting for LRCLIB…';
      case 'synced': return this.aiWordsShown() ? '' // (the credit says that they are, and may be wrong)
        : this.copyText() ? this.copyText()
        : this.showing && this.showing.yourWords ? (this.showing.hasWordSync ? 'Your lyrics · words timed by AI' : 'Your lyrics')
        : m.fit ? 'Timing fitted from another version'
        : this.longerVersion() ? 'Lyrics from a longer version'
        : this.media.duration > 0 && m.matchDuration > 0 && Math.abs(this.media.duration - m.matchDuration) > 3
        ? (m.shift ? 'Lyrics from another version · moved to fit' : 'Lyrics from another version · timing may differ') : '';
      default: return '';
    }
  }

  /* ---------- wrong lyrics ---------- */

  /** Can these lyrics be reported (to LRCLIB, or on Unison's page), or, when their timing was fitted here, be shown without it? */
  canReport(): boolean {
    const m = this.model;
    return !!this.key && (m.kind === 'synced' || m.kind === 'plain') && ((!!m.credit && !m.credit.api) || (Number(m.trackId) > 0 && (!!this.reporter || m.fit)));
  }

  /** Reports the lyrics as wrong to LRCLIB and hides them for the rest of this play. The saved copy
      goes too, so the next play looks the song up again, and shows the upload if it has been fixed. */
  async report(): Promise<void> {
    const m = this.model, id = Number(m.trackId), asked = this.asked, song = this.key;
    if (!song || !asked || !(id > 0) || (m.kind !== 'synced' && m.kind !== 'plain')) return;
    this.abort();
    this.picker.stop();
    this.store.remove(cacheKeyOf(asked.artist, asked.title));
    // (A pick of these lyrics goes too: the next play looks the song up again.)
    this.store.remove(this.pickKey(song));
    this.ownPick = false;
    this.dropChoices();
    this.reportedKey = song;
    this.model = emptyModel('none');
    this.onChange('lyrics');
    if (!this.reporter) return;
    this.onNotice('Reporting to LRCLIB…');
    const ok = await this.reporter(id).catch(() => false);
    if (this.key === song) this.onNotice(ok ? 'Reported to LRCLIB. Thanks!' : 'Couldn’t reach LRCLIB, so nothing was reported. The lyrics stay hidden for this play.');
  }

  /** Can "Search again" be pressed now? (Not while a search runs, and once in a while: each press asks
      every source again, and LRCLIB asks apps to go easy on it.) */
  canSearchAgain(): boolean {
    return !!this.key && !!this.asked && this.model.kind !== 'loading' && this.now() - this.searchedAgainAt >= SEARCH_AGAIN_GAP_MS;
  }

  /** The "Search again" button: forgets what every source said about this song, and asks them all
      anew, so lyrics added or fixed since (or an answer that came too late) can show. */
  searchAgain(): void {
    const asked = this.asked, song = this.key;
    if (!asked || !this.canSearchAgain()) return;
    this.searchedAgainAt = this.now();
    this.abort();
    this.cancelPrep();
    this.picker.stop();
    this.store.remove(cacheKeyOf(asked.artist, asked.title));
    this.unison.forget(this.media);
    this.betterApi.forget(this.media);
    this.lrcRed.forget(this.media);
    this.amll.forget(this.media);
    this.dropChoices();
    this.showing = null;
    this.recheckKey = '';
    this.reportedKey = '';
    this.model = emptyModel('loading');
    this.onChange('lyrics');
    const ctl = this.ctl = new AbortController();
    void this.runLookup({ ...asked, key: song, ctl, attempt: 0, offer: true });
  }

  /* ---------- choosing the lyrics ---------- */

  /* ---------- timing the words here ---------- */

  /** Tapping along, while it lasts. */
  timing: TimingSession | null = null;

  private timingKey(song: string) { return 'mytiming:' + song; }
  private ownTimingFor(song: string): LrcRecord | null {
    const e = song ? this.store.get<OwnTimingEntry>(this.timingKey(song)) : null;
    return e && e.r && e.r.mine ? e.r : null;
  }
  // The LRCLIB upload whose words can be timed: the one shown, then the one this song's timing here was made
  // on, then the one LRCLIB found for the song. (2026-12-11: the one found can be another upload than the
  // AI timed, as for another spelling of the artist, and then the hand timer opened with none of its times.)
  private timingBase(): LrcRecord | null {
    const lrclibOne = (r: LrcRecord | null | undefined) => (r && !r.unison && !r.mine && Number(r.id) > 0 && textLines(r).length ? r : null);
    const saved = this.asked ? this.store.get<CacheEntry>(cacheKeyOf(this.asked.artist, this.asked.title)) : null;
    const id = this.ownTimingUpload(), t = this.timedUpload;
    const timed = t && t.key === this.key && Number(t.r.id) === id ? t.r : null;
    // Never another upload than the one timed here: lines marked and timed again by the AI went onto the
    // upload found for the song's other name, and replaced the timing (Smack That, 2026-12-11: "Akon, Eminem"
    // on Spotify found another upload than "Akon" on YouTube Music). Until that one is fetched, none.
    const found = lrclibOne(saved && saved.r);
    return lrclibOne(this.showing) || timed || (found && (!id || Number(found.id) === id) ? found : null);
  }
  /** The upload fetched for the timing here, when the one found for the song is another (see timingBase). */
  private timedUpload: { key: string; r: LrcRecord } | null = null;
  // The LRCLIB upload this song's timing here was made on (0: none).
  private ownTimingUpload(): number {
    const e = this.key ? this.store.get<OwnTimingEntry>(this.timingKey(this.key)) : null;
    const f = e ? parseTiming(e.file) : null;
    return f && f.lrclib > 0 ? f.lrclib : 0;
  }
  /** Before timing by hand: fetches the upload this song's timing was made on, when the one at hand is another. */
  async fetchTimedUpload(): Promise<void> {
    const key = this.key, id = this.ownTimingUpload();
    if (!key || !id || this.yoursToTime()) return;
    const b = this.timingBase();
    if (b && Number(b.id) === id) return;
    const r = await this.uploadById(id, new AbortController().signal);
    if (r && this.key === key) this.timedUpload = { key, r };
  }
  /** One LRCLIB upload by its id, or null (none, no words, or LRCLIB not answering). */
  private async uploadById(id: number, signal: AbortSignal): Promise<LrcRecord | null> {
    let got: any;
    try { got = await this.lrclib.byId(id, signal); } catch { return null; }
    if (!got || typeof got !== 'object') return null;
    const r: LrcRecord = { id: Number(got.id) || id, trackName: got.trackName, artistName: got.artistName, albumName: got.albumName, duration: got.duration, instrumental: !!got.instrumental, plainLyrics: got.plainLyrics ?? null, syncedLyrics: got.syncedLyrics ?? null };
    return textLines(r).length ? r : null;
  }
  // The person's own lyrics shown: those are timed by hand (with what the AI timed of them), not LRCLIB's.
  private yoursToTime(): YourWordsEntry | null {
    const s = this.showing;
    return s && s.yourWords && this.key ? this.yourWordsFor(this.key) : null;
  }
  /** Can the words be timed here (LRCLIB has the song's text, or the person's own lyrics are shown)? */
  canTimeWords(): boolean { return !!this.key && !this.timing && (!!this.yoursToTime() || !!this.timingBase() || !!this.ownTimingUpload()); }

  /** Opens timing by hand, with what was timed here before for this song. */
  startTiming(): boolean {
    const y = this.yoursToTime();
    const base = y ? this.yourRecord(y.text) : this.timingBase();
    if (!this.key || !base) return false;
    const lines = textLines(base), words = lines.map(wordsOf);
    if (!lines.length) return false;
    const starts = words.map((w) => w.map((): number | null => null)), ends = words.map((w) => w.map((): number | null => null));
    const e = y ? null : this.store.get<OwnTimingEntry>(this.timingKey(this.key));
    const f = e ? parseTiming(e.file) : null;
    let from: 'hand' | 'ai' | null = null, handBefore: number[] = [];
    const was: OwnTiming['lines'] = words.map(() => null);
    const fill = (ls: OwnTiming['lines']) => ls.forEach((l, i) => { if (l && l.length === words[i].length) { was[i] = l; l.forEach((w, j) => { starts[i][j] = w.t; ends[i][j] = w.end; }); } });
    if (y) {
      if (y.timed && y.timed.length === lines.length) { from = 'ai'; handBefore = y.hand || []; fill(y.timed); }
    } else if (f && f.lrclib === Number(base.id) && f.lines.length === lines.length) {
      from = f.made === 'ai' ? 'ai' : 'hand';
      handBefore = f.hand || [];
      fill(f.lines);
    }
    this.picker.stop();
    this.timing = { key: this.key, base, lines, lineTimes: textLineTimes(base), words, starts, ends, marked: words.map((w) => w.map(() => false)), was, from, ...(y ? { yours: true } : {}), handBefore, touched: words.map(() => false), line: -1, word: -1, changed: false };
    this.onChange('timing');
    return true;
  }
  stopTiming(): void {
    if (!this.timing) return;
    this.timing = null;
    this.onChange('timing');
  }
  // Where the song should go for a line: a little before its first timed word, or its own start.
  private lineSeek(i: number): number | null {
    const s = this.timing!;
    const first = s.starts[i].find((t) => t != null);
    const at = first != null ? first : s.lineTimes[i];
    return at != null ? Math.max(0, at - PICK_BEFORE_S) : null;
  }
  /** Picks a line. Returns where to move the song (a little before the line), or null. */
  /** The hand timer's line for a line shown (model.items), or null: matched by its words, in order. */
  timingLineOf(item: number): number | null {
    const s = this.timing, items = this.model.items;
    if (!s || !items[item]) return null;
    let p = 0, found: number | null = null;
    items.forEach((it, k) => {
      if (it.gap || !it.text || found != null || k > item) return;
      for (let q = p; q < Math.min(s.lines.length, p + 4); q++) {
        const x = sungPart(s.lines[q]);
        if (x != null && (norm(x) === norm(it.text) || lineLike(x, it.text) >= 0.6)) { p = q + 1; if (k === item) found = q; return; }
      }
    });
    return found;
  }
  pickLine(i: number): number | null {
    const s = this.timing;
    if (!s || i < 0 || i >= s.lines.length) return null;
    s.line = i;
    s.word = -1;
    this.onChange('timing');
    return this.lineSeek(i);
  }
  /** Picks a word (and its line). Returns where to move the song, or null to leave it: a little before
      the word when it's timed, the line's start when it's on another line, otherwise where it is. */
  pickWord(i: number, j: number): number | null {
    const s = this.timing;
    if (!s || !s.words[i] || j < 0 || j >= s.words[i].length) return null;
    const otherLine = s.line !== i;
    s.line = i;
    s.word = j;
    this.onChange('timing');
    const own = s.starts[i][j];
    if (own != null) return Math.max(0, own - PICK_BEFORE_S);
    return otherLine ? this.lineSeek(i) : null;
  }
  // The timed words just before and after a word in its line, in reading order: their start, and where they
  // are. Words in brackets are a voice of their own, sung over the others: a word in brackets is kept in
  // order with the bracketed words of its line only, and the others with each other, the brackets left out.
  // (Words of other lines don't count: a line's words may go on after the next line starts, and the AI's
  // times for that line may be what's wrong.)
  private aroundWord(i: number, j: number): [{ t: number; i: number; j: number } | null, { t: number; i: number; j: number } | null] {
    const s = this.timing!;
    const voice = bracketVoice(s.words[i]);
    const bg = (_a: number, b: number) => voice[b];
    const mine = bg(i, j), lo = i, hi = i;
    let prev: { t: number; i: number; j: number } | null = null, next: { t: number; i: number; j: number } | null = null;
    for (let a = i; a >= lo && prev == null; a--) for (let b = a === i ? j - 1 : s.words[a].length - 1; b >= 0; b--) if (s.starts[a][b] != null && bg(a, b) === mine) { prev = { t: s.starts[a][b]!, i: a, j: b }; break; }
    for (let a = i; a <= hi && next == null; a++) for (let b = a === i ? j + 1 : 0; b < s.words[a].length; b++) if (s.starts[a][b] != null && bg(a, b) === mine) { next = { t: s.starts[a][b]!, i: a, j: b }; break; }
    return [prev, next];
  }
  // Where a time marked before came from, for the problems shown.
  private whoseStart(i: number, j: number): string {
    const s = this.timing!;
    if (s.marked[i][j]) return '';
    return s.from === 'ai' && !s.handBefore.includes(i) ? ', the AI’s time' : s.from ? ', marked before' : '';
  }
  /** The picked word starts here. Returns a problem to show, or ''. */
  markStart(at = this.position()): string {
    const s = this.timing;
    if (!s || s.word < 0) return 'Click a word first.';
    const i = s.line, j = s.word;
    const [prev, next] = this.aroundWord(i, j);
    if (prev != null && at < prev.t) return `That’s before “${s.words[prev.i][prev.j].trim()}” starts (${clockOf(prev.t)}${this.whoseStart(prev.i, prev.j)}). Click that word and move its start first.`;
    if (next != null && at > next.t) return `That’s after “${s.words[next.i][next.j].trim()}” starts (${clockOf(next.t)}${this.whoseStart(next.i, next.j)}). Click that word and move its start first.`;
    s.starts[i][j] = at;
    s.marked[i][j] = true;
    s.touched[i] = true;
    if (s.ends[i][j] != null && s.ends[i][j]! <= at) s.ends[i][j] = null;
    // The word before (of the same voice) can't end after this one starts.
    if (prev != null && prev.i === i && s.ends[i][prev.j] != null && s.ends[i][prev.j]! > at) s.ends[i][prev.j] = at;
    s.changed = true;
    // The line now starting before the line before it, or after the next: kept, but said (the lines show in
    // the order they start, so they'd swap until the other one is moved too).
    const firstOf = (a: number) => { const ts = (s.starts[a] || []).filter((t): t is number => t != null); return ts.length ? Math.min(...ts) : null; };
    // (The nearest lines with a word timed: headings and lines not timed have none.)
    let up = i - 1, down = i + 1;
    while (up >= 0 && firstOf(up) == null) up--;
    while (down < s.lines.length && firstOf(down) == null) down++;
    const mineFirst = firstOf(i), before = up >= 0 ? firstOf(up) : null, after = down < s.lines.length ? firstOf(down) : null;
    const whose = (a: number) => { const ts = s.starts[a]; const b = ts.findIndex((t) => t != null && t === firstOf(a)); return b >= 0 ? this.whoseStart(a, b) : ''; };
    s.note = mineFirst == null ? '' : after != null && mineFirst > after
      ? `This line now starts after the next one does (${clockOf(after)}${whose(down)}). Move that line’s first word too, or the two show the other way round.`
      : before != null && mineFirst < before
        ? `This line now starts before the one above it (${clockOf(before)}${whose(up)}). Move that line’s first word too, or the two show the other way round.`
        : '';
    this.onChange('timing');
    return '';
  }
  /** What the last mark left to say (it was kept), once; '' for nothing. */
  takeTimingNote(): string {
    const s = this.timing, n = s && s.note ? s.note : '';
    if (s) s.note = '';
    return n;
  }
  /** The picked word ends here; then the next word is picked, to go on from here. Returns a problem to show, or ''.
      A line's last word may go on after the next line starts (a held note under the next line); a word
      within a line can't end after the next word of that line starts (of its voice: words in brackets may
      go on under the others, and the others under them). */
  markEnd(at = this.position()): string {
    const s = this.timing;
    if (!s || s.word < 0) return 'Click a word first.';
    const i = s.line, j = s.word, start = s.starts[i][j];
    if (start == null) return 'Mark where the word starts first.';
    if (at <= start) return `That’s before this word starts (${clockOf(start)}${this.whoseStart(i, j)}). If it starts earlier, find where and press Start first.`;
    const [, next] = this.aroundWord(i, j);
    if (next != null && next.i === i && at > next.t) return `That’s after “${s.words[next.i][next.j].trim()}” starts (${clockOf(next.t)}${this.whoseStart(next.i, next.j)}). Click that word and move its start first.`;
    s.ends[i][j] = at;
    s.touched[i] = true;
    s.changed = true;
    if (j + 1 < s.words[i].length) s.word = j + 1;
    else if (i + 1 < s.lines.length) { s.line = i + 1; s.word = 0; }
    this.onChange('timing');
    return '';
  }
  /** Moves the picked word's start or end by `by` seconds (to fine-tune it once marked), keeping the word
      picked. Returns a problem to show, or ''. The same limits as marking it: a start stays between the
      words around it (of its voice) and before its own end; an end stays after its start and before the
      next word of the line. A word with no end of its own ends where the next word starts: that's moved. */
  nudgeWord(which: 'start' | 'end', by: number): string {
    const s = this.timing;
    if (!s || s.word < 0) return 'Click a word first.';
    const i = s.line, j = s.word, st = s.starts[i][j];
    if (st == null) return 'Mark where the word starts first.';
    const round = (t: number) => Math.round(t * 1000) / 1000;
    if (which === 'start') {
      const to = round(Math.max(0, st + by)), en = s.ends[i][j];
      if (en != null && to > en - 0.05) return `That’s past where this word ends (${clockOf(en)}). Move its end first.`;
      return this.markStart(to);
    }
    const [, next] = this.aroundWord(i, j);
    const sameLine = next != null && next.i === i ? next : null;
    const from = s.ends[i][j] ?? (sameLine ? sameLine.t : null);
    if (from == null) return 'Mark where the word ends first.';
    const to = round(from + by);
    if (to < st + 0.05) return `That’s before this word starts (${clockOf(st)}). Move its start first.`;
    if (sameLine != null && to > sameLine.t) return `That’s after “${s.words[i][sameLine.j].trim()}” starts (${clockOf(sameLine.t)}${this.whoseStart(i, sameLine.j)}). Click that word and move its start first.`;
    s.ends[i][j] = to;
    s.touched[i] = true;
    s.changed = true;
    this.onChange('timing');
    return '';
  }
  /** Picks the word before or after the picked one, across lines (skipping lines with no words). */
  stepWord(dir: -1 | 1): boolean {
    const s = this.timing;
    if (!s) return false;
    let i = s.line < 0 ? 0 : s.line, j = s.word + dir;
    if (s.line < 0 || s.word < 0) j = 0;
    while (i >= 0 && i < s.words.length && (j < 0 || j >= s.words[i].length)) {
      i += dir;
      if (i >= 0 && i < s.words.length) j = dir > 0 ? 0 : s.words[i].length - 1;
    }
    if (i < 0 || i >= s.words.length) return false;
    s.line = i;
    s.word = j;
    this.onChange('timing');
    return true;
  }
  /** Forgets the picked word's start and end. */
  clearWord(): void {
    const s = this.timing;
    if (!s || s.word < 0) return;
    s.starts[s.line][s.word] = null;
    s.ends[s.line][s.word] = null;
    s.marked[s.line][s.word] = false;
    s.touched[s.line] = true;
    s.changed = true;
    this.onChange('timing');
  }
  timingProgress(): { done: number; total: number } {
    const s = this.timing;
    if (!s) return { done: 0, total: 0 };
    let done = 0, total = 0;
    s.starts.forEach((l) => { total += l.length; done += l.filter((t) => t != null).length; });
    return { done, total };
  }
  /** Is there anything to keep (a word timed)? */
  canSaveTiming(): boolean { return this.timingProgress().done > 0; }

  /** Keeps the timing for this song and shows it: before any source's lyrics, from now on. Fixes to the
   *  AI's timing keep it the AI's, with the lines changed listed as fixed by hand: the AI leaves them as
   *  they are, unless they're marked as timed wrong. */
  saveTiming(): boolean {
    const s = this.timing;
    if (!s || !this.canSaveTiming() || s.key !== this.key) return false;
    const hand = [...new Set([...s.handBefore, ...s.touched.flatMap((t, i) => (t ? [i] : []))])].sort((a, b) => a - b);
    if (s.yours) return this.saveYourTiming(s, hand);
    const f: OwnTiming = {
      song: this.media.title, artist: this.media.artist, length: this.media.duration || s.base.duration || 0,
      lrclib: Number(s.base.id), check: textCheck(s.lines), ...(s.from === 'ai' ? { made: 'ai' as const, hand } : {}),
      lines: timerLines(s),
    };
    const r = applyTiming(s.base, f);
    if (!r) return false;
    this.store.set(this.timingKey(this.key), { at: this.now(), file: formatTiming(f), r } satisfies OwnTimingEntry);
    this.store.remove(this.pickKey(this.key)); // (a pick made before would hide it)
    this.timing = null;
    this.ownPick = false;
    this.reoffer();
    this.picker.stop();
    this.showing = r;
    this.model = this.build(r);
    this.applyCachedTr();
    this.onChange('timing');
    this.onChange('lyrics');
    return true;
  }
  // Timed by hand, the person's own lyrics: kept with them (as the AI's timing of them is), the lines
  // changed listed as fixed by hand.
  private saveYourTiming(s: TimingSession, hand: number[]): boolean {
    const y = this.yourWordsFor(s.key);
    if (!y || textCheck(textLines(this.yourRecord(y.text))) !== textCheck(s.lines)) return false;
    const timed: OwnTiming['lines'] = timerLines(s);
    const f: OwnTiming = { song: this.media.title, artist: this.media.artist, length: this.media.duration || s.base.duration || 0, lrclib: 0, check: textCheck(s.lines), made: 'ai', lines: timed };
    const applied = applyTiming(s.base, f);
    if (!applied) return false;
    const r: LrcRecord = { ...applied, id: 'your-words', mine: undefined, yourWords: true };
    this.store.set(this.yourKey(s.key), { at: this.now(), text: y.text, timed, r, ...(y.guess ? { guess: y.guess } : {}), ...(hand.length ? { hand } : {}), ...copyOf(y) } satisfies YourWordsEntry);
    this.timing = null;
    this.showing = r;
    this.model = this.build(r);
    this.applyCachedTr();
    this.onChange('timing');
    this.onChange('lyrics');
    return true;
  }
  /** The timing file for the words timed here for this song (no lyrics in it), to save somewhere. */
  ownTimingFile(): { name: string; text: string } | null {
    const e = this.key ? this.store.get<OwnTimingEntry>(this.timingKey(this.key)) : null;
    if (!e || !parseTiming(e.file)) return null;
    return { name: [this.media.artist, this.media.title].filter(Boolean).join(' - ') || 'timing', text: e.file };
  }
  /** What goes to telnes.de for this song (the app sends it; it waits there to be approved), for songs the
   *  person checked: a timing made here for an LRCLIB upload (by hand or by the AI) that they said is right
   *  goes as telnes-sync, times only; otherwise, lyrics they scored (t✓) send which source they came from.
   *  Null for anything else (and the person's own words never go: they aren't on LRCLIB). */
  telnesDeDraft(): string | null {
    const key = this.key, asked = this.asked, s = this.showing;
    // (an instrumental the person checked goes too: its source and score, marked as instrumental)
    if (!key || !asked || !s || (this.model.kind !== 'synced' && this.model.kind !== 'instrumental')) return null;
    const names = { key: cacheKeyOf(asked.artist, asked.title), title: this.media.title || asked.title, artists: this.media.artist || asked.artist, album: this.media.album || '', ...(this.media.videoId ? { video: this.media.videoId } : {}) };
    const e = s.mine ? this.store.get<OwnTimingEntry>(this.timingKey(key)) : null, f = e ? parseTiming(e.file) : null;
    const r = this.review(), src = this.shownSource();
    // The check goes along, with its score if any (what people without developer mode see): at most 20 notes, as telnes.de keeps.
    const review = r && r.current ? { review: { score: r.score, notes: r.notes.slice(0, 20), explicit: r.explicit } } : {};
    if (e && f && f.lrclib > 0 && e.checked) {
      // Who sings which line, as set by hand here: by line number, never the words (always sent, so
      // taking them all away reaches the site too). Speakers the lyrics name come with LRCLIB's words.
      const nums = this.lineNumbers(), set = this.speakersFor(key) || {};
      const speakers = Object.entries(set).filter(([k]) => nums.has(k)).map(([k, who]) => ({ line: nums.get(k)!, who }));
      return JSON.stringify({ ...names, lrclib: f.lrclib, timing: withoutSyllables(e.file), source: 'telnes-sync', timingType: 'word', speakers, ...review });
    }
    if (r && r.current && src && SITE_SOURCES.includes(src)) return JSON.stringify({ ...names, source: src, timingType: timingTypeOf(s), ...review, ...this.shiftDraft() });
    return null;
  }
  /** The song shown as telnes.de keys it, and how its lyrics shown are timed (only for lyrics from a source
   *  the site knows, or a timing made here that the person checked): to fill in a fact the site lacks. */
  siteFacts(): { key: string; timingType: 'word' | 'line' | 'plain' | 'instrumental' } | null {
    const asked = this.asked, s = this.showing, key = this.key;
    if (!key || !asked || !s || (this.model.kind !== 'synced' && this.model.kind !== 'instrumental')) return null;
    const e = s.mine ? this.store.get<OwnTimingEntry>(this.timingKey(key)) : null;
    if (s.mine) return e && e.checked ? { key: cacheKeyOf(asked.artist, asked.title), timingType: 'word' } : null;
    const src = this.shownSource();
    return src && SITE_SOURCES.includes(src) ? { key: cacheKeyOf(asked.artist, asked.title), timingType: timingTypeOf(s) } : null;
  }
  // Songs whose timing telnes.de was asked for this session (once each; once more when LRCLIB's upload comes later).
  // No answer isn't "none there": then it's asked again, SHARED_AGAIN_MS later (the time from which it may be).
  private sharedTried = new Map<string, number>();
  /** Quietly uses telnes.de's timing (approved there, so it shows as telnes sync) for a song with no timing
   *  or words of the person's own on this PC, and no source picked by them: on another PC, or after a new
   *  install, the songs timed here come back by themselves. Never replaces anything made or chosen here. */
  autoSharedTiming(): void {
    const key = this.key, s = this.showing;
    // (plain lyrics too: a song LRCLIB has only untimed words for is where a timing from the site helps most)
    if (!key || !s || (this.model.kind !== 'synced' && this.model.kind !== 'plain') || s.mine || s.yourWords || s.aiWritten) return;
    if (this.ownTimingMade(key) !== null || this.store.get(this.yourKey(key)) || this.store.get(this.pickKey(key)) || this.checkedSource(key) || this.timing) return; // (marked t✓: looked at and chosen)
    const tried = (k: string) => (this.sharedTried.get(k) ?? 0) > this.now();
    const base = this.timingBase(), byName = this.media.duration > 0 && !tried(key), byId = !!base && !tried(key + '|' + base.id);
    if (!byName && !byId) return;
    const until = (at: number) => { if (byName) this.sharedTried.set(key, at); if (base) this.sharedTried.set(key + '|' + base.id, at); };
    until(Infinity);
    const again = () => until(this.now() + SHARED_AGAIN_MS);
    this.getSharedTiming(byName, true).then((r) => { if (r === 'failed') again(); }, again);
  }
  /** Can a timing be fetched from telnes.de for LRCLIB's upload at hand (and there's no timing by hand)? */
  canGetSharedTiming(): boolean { return !!this.key && !this.timing && !!this.timingBase() && this.ownTimingMade(this.key) !== 'hand'; }
  /** Fetches telnes.de's timing for the LRCLIB upload, and keeps and shows it as this song's own timing,
   *  only if it was made for exactly the words LRCLIB has. With "byName", when there's none for the upload at
   *  hand (or none at hand): the one telnes.de has for this song, with the upload it was made on, if the song
   *  it was timed for is as long as this one. "quietly": nobody asked for it, so a t✓ mark also keeps it away. */
  async getSharedTiming(byName = false, quietly = false): Promise<'ok' | 'none' | 'mismatch' | 'failed'> {
    const key = this.key, { title, artist, duration } = this.media;
    let base = this.timingBase();
    if (!key || this.timing || this.ownTimingMade(key) === 'hand' || (!base && !byName)) return 'none';
    const made = this.ownTimingMade(key), picked = this.store.get(this.pickKey(key)), words = () => this.store.get<YourWordsEntry>(this.yourKey(key))?.at, given = words();
    let got: SharedTiming = base ? await sharedTiming(this.siteFetch, base) : 'none';
    if (byName && (got === 'none' || got === 'mismatch') && this.key === key) {
      const id = await sharedUpload(this.siteFetch, title, artist);
      if (id === 'failed') got = 'failed'; // (not "none there": asked again later)
      else if (id && !(base && Number(base.id) === id) && this.key === key) {
        const other = await this.uploadById(id, new AbortController().signal);
        const its: SharedTiming = other ? await sharedTiming(this.siteFetch, other) : 'none';
        if (!other || its === 'failed') got = 'failed'; // (telnes.de names it, so no answer isn't "none there" either)
        else if (typeof its !== 'string' && its.f.length > 0 && duration > 0 && Math.abs(its.f.length - duration) <= SHARED_LENGTH_S) { base = other; got = its; }
      }
    }
    if (typeof got === 'string' || !base) return typeof got === 'string' ? got : 'none';
    if (this.key !== key || this.timing) return 'failed';
    // (Made or picked here while telnes.de was being asked: that stays.)
    if (this.ownTimingMade(key) !== made || (!picked && this.store.get(this.pickKey(key))) || words() !== given || (quietly && (this.checkedSource(key) || this.showing?.aiWritten))) return 'none';
    const r = applyTiming(base, got.f);
    if (!r) return 'mismatch';
    // (checked: it was approved on telnes.de, so it's telnes sync here too)
    this.store.set(this.timingKey(key), { at: this.now(), file: formatTiming(got.f), r, checked: true } satisfies OwnTimingEntry);
    this.timedUpload = { key, r: base }; // (its words stay at hand: the upload found for the song can be another)
    this.store.remove(this.pickKey(key)); // (a pick made before would hide it)
    this.ownPick = false;
    this.reoffer();
    this.picker.stop();
    this.showing = r;
    this.model = this.build(r);
    this.applyCachedTr();
    this.onChange('lyrics');
    this.useSiteSpeakers(); // (its speakers, if they came before the timing)
    return 'ok';
  }
  /* ---------- timing the words by AI, on this PC (the app's AiTiming) ---------- */

  /** Whether this song's own timing was made by hand or by the AI (null: there's none). */
  ownTimingMade(song: string): 'hand' | 'ai' | null {
    const e = song ? this.store.get<OwnTimingEntry>(this.timingKey(song)) : null;
    const f = e ? parseTiming(e.file) : null;
    return f ? (f.made === 'ai' ? 'ai' : 'hand') : null;
  }
  // What was asked of the AI, by song: the upload whose words it times (the answer can come after the song).
  private aiAsked = new Map<string, { base: LrcRecord; song: string; artist: string; length: number; reps?: number[]; units?: (number[][] | null)[]; copy?: { text: string; from: WordsFrom; k: string } }>();
  // Songs whose copy the AI timed while the person picked other lyrics for them: kept, not shown (see aiKeptAside).
  private aiAside = new Set<string>();
  // Lines marked as timed wrong when the AI was asked again: each one's word times as they were shown
  // (by the AI's line); and, once it answered, how many of them it changed (see markResult).
  // (brackets: only the line's words in brackets were marked, these: the others are kept as they were.)
  private aiMarks = new Map<string, Map<number, { old: number[]; words?: { at: number; was: number; end?: number }[]; line?: boolean; brackets?: boolean[]; parts?: string }>>();
  private markResults = new Map<string, { marked: number; changed: number }>();
  // Songs whose last answer from the AI was the same timing as before (see aiSameAsBefore).
  private aiSame = new Set<string>();
  // Shown: LRCLIB's lyrics, or the AI's timing (never a source timed by people). A timing by hand only
  // for lines marked as timed wrong (marking): the AI times those, and leaves the others as they are.
  private aiMayTime(key: string, marking = false): boolean {
    const s = this.showing, made = this.ownTimingMade(key);
    if (s && s.yourWords) return !!this.yourWordsFor(key); // (the person's own lyrics)
    if (!s) return false;
    if (made === 'hand') return marking && !!s.mine;
    return s.mine ? made === 'ai' : !s.unison && Number(s.id) > 0;
  }
  // Shown: another source's lyrics, or combined ones. The AI times a copy of their text, which becomes the person's own
  // lyrics (see saveAiCopy); only when they ask, so never for the automatic timing (aiWanted). Not where that would take
  // the place of something of theirs: lyrics they gave, a timing made or fixed by hand, or one they said is right.
  private aiMayCopy(key: string): boolean {
    const s = this.showing, k = this.model.kind;
    return !!key && !!s && !!(s.unison || s.joined) && !s.yourWords && !s.mine && !s.aiWritten && (k === 'synced' || k === 'plain')
      && !this.yourWordsFor(key) && !this.timingSettled(key);
  }
  private timingSettled(key: string): boolean {
    const e = this.store.get<OwnTimingEntry>(this.timingKey(key)), f = e ? parseTiming(e.file) : null;
    return !!f && (f.made !== 'ai' || !!(f.hand && f.hand.length) || !!e!.checked);
  }
  /** Would timing the words shown by AI make a copy of a source's lyrics (rather than time LRCLIB's or the person's own)? */
  aiCopies(): boolean { return !!this.key && !this.timing && this.aiMayCopy(this.key); }
  /** Lines of the AI's timing shown that were fixed by hand (0: none, or not the AI's). */
  handFixedLines(): number {
    const e = this.key ? this.store.get<OwnTimingEntry>(this.timingKey(this.key)) : null, f = e ? parseTiming(e.file) : null;
    return f && f.made === 'ai' && f.hand ? f.hand.length : 0;
  }

  // The lyrics whose words the AI times: the person's own, if shown, else LRCLIB's.
  private aiBase(key: string): LrcRecord | null {
    const s = this.showing;
    if (s && s.yourWords) { const y = this.yourWordsFor(key); return y ? this.yourRecord(y.text) : null; }
    return this.timingBase();
  }
  /** Can lines of the lyrics shown be marked as timed wrong, to be timed again: the AI timed them. */
  canMarkWrong(): boolean {
    const s = this.showing, key = this.key;
    if (!s || !key || this.model.kind !== 'synced' || !this.aiCanTime(true)) return false;
    if (s.yourWords) { const y = this.yourWordsShown(); return !!(y && y.timed); }
    return !!s.mine && this.ownTimingMade(key) != null;
  }
  /** For each line shown (model.items), which line of the lyrics the AI is asked to time it is (by
   *  aiRequest's lines): null for a gap, or where it can't be told. */
  aiLinesOfItems(): (number | null)[] {
    const base = this.key ? this.aiBase(this.key) : null, items = this.model.items;
    if (!base) return items.map(() => null);
    const ls = textLines(base);
    let p = 0;
    return items.map((it) => {
      if (it.gap || !it.text) return null;
      for (let q = p; q < Math.min(ls.length, p + 4); q++) {
        const s = sungPart(ls[q]);
        if (s != null && (norm(s) === norm(it.text) || lineLike(s, it.text) >= 0.6)) { p = q + 1; return q; }
      }
      return null;
    });
  }
  /** Whether the AI may time the words shown (what aiRequest would ask for), without asking: only
   *  looks. (aiRequest notes what it asked for, to check the answer against: menus asking it only to
   *  offer the AI replaced that note, so when the lyrics shown changed while the AI listened, its answer
   *  was refused. Run Away, 2026-12-16: back on Spotify, no timing came.) */
  aiCanTime(marking = false): boolean { return !!this.aiTimable(marking); }
  private aiTimable(marking: boolean): LrcRecord | null {
    const key = this.key;
    if (!key || this.timing) return null;
    const base = !marking && this.aiMayCopy(key) ? this.yourRecord(this.copyTextOf(this.showing!)) : this.aiMayTime(key, marking) ? this.aiBase(key) : null;
    if (!base) return null;
    // Lyrics in Cyrillic or Greek go to the AI in Latin letters, the only ones it knows (shown as they are):
    // the Serbian upload of Igraj i pobedi, all Cyrillic, wasn't offered at all (2026-12-03).
    const all = toLatin(textLines(base).join(' ')).normalize('NFKD').toLowerCase().replace(/\s+/g, '');
    if (!all || ((all.match(/[a-z]/g) || []).length < all.length * 0.6 && !this.aiHearsText(textLines(base).join(' ')))) return null;
    return base;
  }
  // The characters the AI hears as they are, beside Latin letters: the app says, by the model picked in its
  // settings (MMS none, Omnilingual most of the world's scripts).
  private aiHears = new Set<string>();
  setAiHears(chars: string | null | undefined): void { this.aiHears = new Set(String(chars || '')); }
  // Most of a text in letters it hears, of any script (signs it doesn't know, like Arabic's vowel marks, don't count).
  private aiHearsText(text: string): boolean {
    if (!this.aiHears.size) return false;
    let all = 0, heard = 0;
    for (const c of toLatin(text).normalize('NFC').toLowerCase()) {
      if (/\s/.test(c)) continue;
      const known = this.aiHears.has(c) || /\p{Script=Latin}/u.test(c);
      if (!known && /\p{M}/u.test(c)) continue;
      all++;
      if (known) heard++;
    }
    return heard > 0 && heard >= all * 0.6;
  }
  // The parts a word goes to the AI in: more than one only where it's written without spaces, in characters the AI hears.
  private aiUnits(word: string): string[] {
    return this.aiHears.size && unspaced(word) && [...word].some((c) => HEARABLE.test(c) && this.aiHears.has(c)) ? unitsOf(word) : [word];
  }
  /** What the AI needs to time this song's words: LRCLIB's lines, each with when it starts (as shown, so
   *  in the song's own time; null for lyrics not timed by line: then the AI finds the lines itself, from
   *  the whole song), split into words as a timing numbers them. Null when it mustn't: over
   *  LRCLIB's lyrics (its word timing is often rough), a timing the AI made here, or the person's own lyrics;
   *  for another source's lyrics, a copy of their text is timed (copy), never the source's entry itself (see
   *  aiMayCopy); never over words timed by hand; and only for words in Latin letters
   *  (the model knows a to z), or in others it hears as they are (see setAiHears; a script written
   *  without spaces goes character by character, see units.ts).
   *  fixes: lines shown (model.items) the person marked as timed wrong, and what's wrong with each
   *  ("early", "late", "long", "fast"): they go with where they start now, to be timed differently.
   *  marking: asked for lines marked (a timing by hand may be, for those lines only).
   *  text: which words these are (a check, not the words); the answer names it, as another text can be asked for meanwhile. */
  aiRequest(fixes?: { item: number; fix: string[]; word?: number; start?: number }[] | null, marking = !!(fixes && fixes.length)): { key: string; lrclib: number; length: number; text: string; copy?: boolean; lines: { t: number | null; words: string[]; stop?: number; fix?: string[]; was?: number; wasEnd?: number; word?: number; at?: number; start?: number; lineFix?: string[]; wordFixes?: { word: number; fix: string[]; was: number; wasEnd?: number; start?: number }[]; shown?: (number | null)[]; shownEnd?: (number | null)[]; guess?: boolean }[] } | null {
    const key = this.key, base = this.aiTimable(marking);
    if (!key || !base) return null;
    const lines = textLines(base), times = textLineTimes(base), sh = base.shift || 0;
    // A line marked to be sung more than once ("Doso ovdje x4"): its words go that many times over.
    const reps = lines.map((l) => (HEADING.test(l) ? 1 : repeatsOf(wordsOf(l))));
    // Where the singing stops after a line, as LRCLIB marks it (an empty timed line before the next one).
    const empty = base.syncedLyrics ? parseLRC(base.syncedLyrics).filter((l) => !(l.text || '').trim()).map((l) => l.t) : [];
    const stopOf = (i: number): number | undefined => {
      const t = times[i];
      if (t == null) return undefined;
      const next = times.slice(i + 1).find((x): x is number => x != null && x > t) ?? Infinity;
      const s = empty.find((e) => e > t + 0.5 && e < next);
      return s == null ? undefined : Math.round((s + sh) * 100) / 100;
    };
    const s = this.showing, copy = !marking && s && this.aiMayCopy(key) ? { text: this.copyTextOf(s), from: fromOf(s), k: choiceKeyOf(s) } : null;
    this.aiAsked.set(key, { base, song: this.media.title, artist: this.media.artist, length: this.media.duration || base.duration || 0, reps, ...(copy ? { copy } : {}) });
    const out: { t: number | null; words: string[]; stop?: number; fix?: string[]; was?: number; wasEnd?: number; word?: number; at?: number; start?: number; lineFix?: string[]; wordFixes?: { word: number; fix: string[]; was: number; wasEnd?: number; start?: number }[]; shown?: (number | null)[]; shownEnd?: (number | null)[]; guess?: boolean }[] = lines.map((l, i) => {
      if (HEADING.test(l)) return { t: times[i] != null ? Math.round((times[i]! + sh) * 100) / 100 : null, words: [] };
      let words = wordsOf(l).map((w) => (UNSUNG.test(w.trim()) ? '' : toLatin(w.trim())));
      if (reps[i] > 1) { const sung = words.slice(0, -1); words = Array.from({ length: reps[i] }, () => sung).flat(); }
      const stop = stopOf(i);
      return { t: times[i] != null ? Math.round((times[i]! + sh) * 100) / 100 : null, words, ...(stop != null ? { stop } : {}) };
    });
    // Words written without spaces: their parts are what the AI is asked for (put in place of them at the end).
    const units = out.map((l) => { const u = l.words.map((w) => this.aiUnits(w)); return u.some((x) => x.length > 1) ? u : null; });
    if (fixes && fixes.length) {
      const of = this.aiLinesOfItems(), marks = new Map<number, { old: number[]; words?: { at: number; was: number; end?: number }[]; line?: boolean; parts?: string }>();
      this.aiMarks.set(key, marks);
      // Where the timing shown starts each line: when only the lines marked are heard again, the others
      // tell the AI how far the song is from LRCLIB's times.
      of.forEach((q, i) => {
        const it = this.model.items[i];
        if (q == null || !it || !out[q] || out[q].at != null || !out[q].words.length) return;
        // A line with no time of its own (added to the lyrics after they were timed): what's shown is only
        // a guess, the lines around it spread evenly, so it goes from where the line before ends, marked a
        // guess: the AI looks for it in the whole gap to the next line, not around the guess (Catch Me If
        // You Can, 2026-12-13: two lines added were looked for in 2 s each, and placed wrong).
        if (times[q] == null && !(it.words && it.words.length) && this.model.items.some((x) => x.words && x.words.length)) {
          for (let j = i - 1; j >= 0; j--) {
            const p = this.model.items[j];
            if (!p || p.gap || !p.text || !Number.isFinite(p.t) || !(p.words && p.words.length)) continue;
            const lw = p.words && p.words.length ? p.words[p.words.length - 1] : null;
            const end = p.end ?? (lw ? lw.end ?? lw.t + 0.3 : p.t + 1);
            if (Number.isFinite(end)) out[q] = { ...out[q], at: Math.round(end * 100) / 100, guess: true };
            return;
          }
        }
        const at = it.words && it.words.length ? it.words[0].t : it.t;
        if (Number.isFinite(at)) out[q] = { ...out[q], at: Math.round(at * 100) / 100 };
      });
      // Per line asked: what's wrong with the line itself, and with words of it (a note can name several).
      // (start: when a note says it starts, in the song: of the line, or of a word.)
      const per = new Map<number, { it: Item; line: Set<string>; start?: number; words: { at: number; fix: Set<string>; was: number; end?: number; start?: number }[] }>();
      for (const f of fixes) {
        const q = of[f.item], it = this.model.items[f.item], fix = f.fix.filter((x) => FIXES.includes(x));
        if (q == null || !it || !fix.length || !out[q].words.length) continue;
        const p = per.get(q) ?? { it, line: new Set<string>(), words: [] };
        per.set(q, p);
        // About one word shown (a note naming it): that word of what the AI is asked, where it started.
        const at = f.word != null && it.words && it.words[f.word] ? sameWordIn(it.words.map((w) => w.text), f.word, out[q].words) : -1;
        if (at < 0) { fix.forEach((x) => p.line.add(x)); if (f.start != null) p.start = f.start; continue; }
        // (A word sent in parts is most of its line: a mark on it is about the line, unless it's where a later one starts.)
        if (units[q] && units[q]![at].length > 1 && (at === out[q].words.findIndex((w) => /[\p{L}\p{N}]/u.test(w)) || fix.some((x) => x !== 'early' && x !== 'late'))) {
          fix.forEach((x) => p.line.add(x));
          if (f.start != null && at === 0) p.start = f.start;
          continue;
        }
        const had = p.words.find((w) => w.at === at);
        if (had) { fix.forEach((x) => had.fix.add(x)); if (f.start != null) had.start = f.start; continue; }
        // (Where it went out as shown: its end, or the next word's start, or the line's end.)
        const w = it.words![f.word!], end = w.end ?? it.words![f.word! + 1]?.t ?? it.end;
        p.words.push({ at, fix: new Set(fix), was: Math.round(w.t * 100) / 100, ...(end != null && Number.isFinite(end) ? { end: Math.round(end * 100) / 100 } : {}), ...(f.start != null ? { start: f.start } : {}) });
      }
      for (const [q, { it, line, words, start }] of per) {
        const old = it.words && it.words.length ? it.words.map((w) => w.t) : [it.t];
        const lineWas = Math.round((it.words && it.words.length ? it.words[0].t : it.t) * 100) / 100;
        const marked = { words: words.map(({ at, was, end }) => ({ at, was, ...(end != null ? { end } : {}) })), line: line.size > 0 };
        if (!words.length) out[q] = { ...out[q], fix: [...line], was: lineWas, ...(start != null ? { start } : {}) };
        else if (words.length === 1 && !line.size) out[q] = { ...out[q], fix: [...words[0].fix], was: words[0].was, ...(words[0].end != null ? { wasEnd: words[0].end } : {}), word: words[0].at, ...(words[0].start != null ? { start: words[0].start } : {}) };
        else {
          const all = new Set([...line, ...words.flatMap((w) => [...w.fix])]);
          out[q] = { ...out[q], fix: [...all], was: lineWas, lineFix: [...line], ...(start != null ? { start } : {}),
            wordFixes: words.sort((a, b) => a.at - b.at).map((w) => ({ word: w.at, fix: [...w.fix], was: w.was, ...(w.end != null ? { wasEnd: w.end } : {}), ...(w.start != null ? { start: w.start } : {}) })) };
        }
        // Marked about the line as a whole: where each of its words was shown (start, and where it went out),
        // so "a word stays lit too long" or "words go too fast" changes the line from what was seen each
        // time. (Without it the AI only heard the line again and could give the same timing back: Light It
        // Up, 2026-12-03, a line marked twice that stayed as it was.)
        if (line.size && it.words && it.words.length) {
          const texts = it.words.map((w) => w.text), n = out[q].words.length;
          const s: (number | null)[] = Array(n).fill(null), e: (number | null)[] = Array(n).fill(null);
          it.words.forEach((w, f) => {
            const j = sameWordIn(texts, f, out[q].words);
            if (j < 0 || s[j] != null || !Number.isFinite(w.t)) return;
            const end = w.end ?? it.words![f + 1]?.t ?? it.end;
            s[j] = Math.round(w.t * 100) / 100;
            if (end != null && Number.isFinite(end) && end > w.t) e[j] = Math.round(end * 100) / 100;
          });
          if (s.some((x) => x != null)) out[q] = { ...out[q], shown: s, shownEnd: e };
        }
        // (Only words in brackets marked: the line's other words stay where they are; see keepAiTiming.)
        const bv = bracketVoice(out[q].words);
        const bracketsOnly = words.length > 0 && !line.size && words.every((w) => bv[w.at]) && bv.some((b, j) => !b && !!out[q].words[j]);
        marks.set(q, { old, ...(words.length ? marked : {}), ...(bracketsOnly ? { brackets: bv } : {}), ...(units[q] ? { parts: partsKey(it.words) } : {}) });
      }
    }
    if (units.some(Boolean)) {
      const starts = units.map((u) => (u ? u.map(unitStarts) : null));
      this.aiAsked.get(key)!.units = starts;
      units.forEach((u, q) => {
        if (!u) return;
        const l = out[q], first = u.map((_, j) => u.slice(0, j).reduce((n, x) => n + x.length, 0));
        const shownAs = l.shown ? this.partsShown(l.shown, l.shownEnd || [], starts[q]!, this.model.items[this.aiLinesOfItems().indexOf(q)]) : null;
        out[q] = { ...l, words: u.flat(), ...(l.word != null ? { word: first[l.word] } : {}),
          ...(l.wordFixes ? { wordFixes: l.wordFixes.map((w) => ({ ...w, word: first[w.word] })) } : {}), ...(shownAs || {}) };
      });
    }
    return { key, lrclib: Number(base.id) || 0, length: this.media.duration || base.duration || 0, text: textCheck(lines), ...(copy ? { copy: true } : {}), lines: out };
  }
  // Where a line's words were shown, for the parts of them the AI is asked for (null where not known).
  private partsShown(shown: (number | null)[], ends: (number | null)[], starts: number[][], it: Item | undefined): { shown: (number | null)[]; shownEnd: (number | null)[] } {
    const s: (number | null)[] = [], e: (number | null)[] = [];
    starts.forEach((ats, j) => {
      const syl = shown[j] == null || ats.length < 2 ? undefined : it?.words?.find((w) => w.syl && Math.abs(w.t - shown[j]!) < 0.011)?.syl;
      const from = ats.map((at, k) => (k === 0 ? shown[j] : syl?.find(([c]) => c === at)?.[1] ?? null));
      from.forEach((t, k) => {
        s.push(t == null ? null : Math.round(t * 100) / 100);
        const next = from.slice(k + 1).find((x) => x != null) ?? ends[j] ?? null;
        e.push(t != null && next != null && next > t ? Math.round(next * 100) / 100 : null);
      });
    });
    return { shown: s, shownEnd: e };
  }
  // The AI's answer for words sent in parts (see units.ts), as the lyrics' words again: from where the first
  // part heard starts to where the last ends, with where the others start.
  private foldParts(key: string, starts: ((number | null)[] | null)[], ends?: (number | (number | null)[] | null)[] | null, letters?: (LettersHeard[number] | null)[] | null) {
    const units = this.aiAsked.get(key)?.units;
    if (!units) return { starts, ends, letters, parts: null };
    const parts: (PartsHeard | null)[] = starts.map(() => null);
    const st = starts.slice(), en = ends ? ends.slice() : null, le = letters ? letters.slice() : letters;
    units.forEach((u, i) => {
      const s = starts[i], e = ends ? ends[i] : null;
      if (!u || !s) return;
      if (s.length !== u.reduce((n, x) => n + x.length, 0)) { st[i] = null; return; }
      const words: (number | null)[] = [], wordEnd: (number | null)[] = [], own: LettersHeard[number] = [], syls: PartsHeard = [];
      let p = 0;
      for (const ats of u) {
        const t = s.slice(p, p + ats.length), first = t.findIndex((x) => x != null);
        let last = t.length - 1;
        while (last >= 0 && t[last] == null) last--;
        const t0 = first < 0 ? null : t[first]!;
        words.push(t0);
        wordEnd.push(last >= 0 && Array.isArray(e) ? e[p + last] ?? null : null);
        own.push(ats.length === 1 && letters?.[i] ? letters[i]![p] ?? null : null);
        const syl: SyllableStart[] = [];
        let before = t0 ?? 0;
        for (let k = first + 1; first >= 0 && k <= last; k++) {
          const x = t[k];
          if (x == null || x - before < PART_MIN_S - 1e-6) continue;
          syl.push([ats[k], x]);
          before = x;
        }
        syls.push(t0 != null && syl.length ? { t: t0, syl } : null);
        p += ats.length;
      }
      st[i] = words; if (en) en[i] = wordEnd; if (le) le[i] = own; parts[i] = syls;
    });
    // (A line sent several times over: its words are the first time's.)
    const reps = this.aiAsked.get(key)?.reps;
    if (reps) reps.forEach((n, i) => { const p = parts[i]; if (n > 1 && p) parts[i] = p.slice(0, p.length / n); });
    return { starts: st, ends: en, letters: le, parts };
  }
  // The AI's answer as the lyrics' lines have it: a line sent several times over (marked x4) gets its
  // words from the first time, and its mark starts with the second, lasting until the last ends: the
  // line stays lit while it's sung again.
  private foldRepeats(key: string, starts: ((number | null)[] | null)[], ends?: (number | (number | null)[] | null)[] | null) {
    const reps = this.aiAsked.get(key)?.reps;
    if (!reps || !reps.some((r) => r > 1)) return { starts, ends };
    const st = starts.slice(), en = ends ? ends.slice() : null;
    reps.forEach((n, i) => {
      const s = starts[i];
      if (n <= 1 || !s || s.length % n) return;
      const k = s.length / n, e = en && Array.isArray(en[i]) && (en[i] as (number | null)[]).length === s.length ? (en[i] as (number | null)[]) : null;
      const later = s.slice(k).find((t) => t != null) ?? null;
      st[i] = [...s.slice(0, k), later];
      if (en) en[i] = e ? [...e.slice(0, k), later != null ? [...e].reverse().find((t) => t != null) ?? null : null] : null;
    });
    return { starts: st, ends: en };
  }
  // Songs whose AI timing the person deleted: the automatic timing leaves them (also after the app
  // started again) until the person asks the AI themself.
  private aiOffKey(song: string) { return 'aioff:' + song; }
  /** Should the automatic AI timing do this song: it may, and hasn't timed every line it can yet. */
  aiWanted(): boolean {
    const key = this.key, s = this.showing;
    if (!key || !s || !this.aiMayTime(key) || this.store.get(this.aiOffKey(key))) return false;
    if (this.localSync()?.checked) return false; // (the person said this timing is right: a line left untimed stays so)
    const base = this.aiBase(key);
    if (!base) return false;
    if (s.yourWords) {
      const y = this.yourWordsFor(key), ls = textLines(base);
      return !!y && (!y.timed || y.timed.some((l, i) => !l && !HEADING.test(ls[i] || '')));
    }
    if (!s.mine) return true;
    const e = this.store.get<OwnTimingEntry>(this.timingKey(key)), f = e ? parseTiming(e.file) : null;
    if (!f || f.lrclib !== Number(base.id)) return true;
    const times = textLineTimes(base);
    const lines = textLines(base);
    return f.lines.some((l, i) => !l && times[i] != null && !HEADING.test(lines[i] || ''));
  }
  /** letters: when each character was heard, for timing long words by syllable.
   *  Keeps what the AI timed: each word's start (null where it couldn't place it; a line null when it
   *  heard too little of it) and, per line, when its last word ends (where the voice stops), with what
   *  it timed before for lines it didn't hear this time. Shows it at once when that song is still on.
   *  False when nothing was kept. of: which words the answer is for (aiRequest's text), and whether only part
   *  of the song was heard. */
  saveAiTiming(key: string, starts0: ((number | null)[] | null)[], ends0?: (number | (number | null)[] | null)[] | null, letters?: (LettersHeard[number] | null)[] | null, of: { text?: string; partly?: boolean } = {}): boolean {
    if (this.aiOutdated(key, of.text)) return false;
    // (An answer kept: the person asked for it, so the automatic timing may do the song again.)
    const kept = this.keepAiTiming(key, starts0, ends0, letters, of.partly);
    if (kept) this.store.remove(this.aiOffKey(key));
    return kept;
  }
  /** An answer for other words than the AI was last asked about for this song (asked again meanwhile, for another source's). */
  aiOutdated(key: string, text: string | undefined): boolean {
    const asked = this.aiAsked.get(key);
    return !!text && !!asked && text !== textCheck(textLines(asked.base));
  }
  /** Whether the copy the AI just timed for this song waits in "Choose lyrics" (once): other lyrics were picked meanwhile. */
  aiKeptAside(key: string): boolean { return this.aiAside.delete(key); }
  private keepAiTiming(key: string, starts0: ((number | null)[] | null)[], ends0?: (number | (number | null)[] | null)[] | null, letters0?: (LettersHeard[number] | null)[] | null, partly = false): boolean {
    const asked = this.aiAsked.get(key);
    const whole = this.foldParts(key, starts0, ends0, letters0), { letters, parts } = whole;
    const { starts, ends } = this.foldRepeats(key, whole.starts, whole.ends);
    const marks = this.aiMarks.get(key), marked = new Set(marks?.keys() ?? []);
    if (asked && asked.copy) return this.saveAiCopy(key, starts, ends, letters, parts, partly);
    if (asked && asked.base.yourWords) { this.noteMarks(key, starts, ends, parts); return this.saveAiYourWords(key, asked.base, starts, ends, marked, letters, parts); }
    if (!asked || (this.ownTimingMade(key) === 'hand' && !marked.size)) { this.noteMarks(key, starts, ends, parts); return false; }
    const { base } = asked, lines = textLines(base);
    if (starts.length !== lines.length) { this.noteMarks(key, starts, ends, parts); return false; }
    const e = this.store.get<OwnTimingEntry>(this.timingKey(key)), before = e ? parseTiming(e.file) : null;
    const old = before && before.lrclib === Number(base.id) && before.lines.length === lines.length ? before : null;
    // Lines where only the words in brackets were marked: the rest of the line was right, so it stays as
    // it was (timed again, the line's other words moved too: Say My Name, 2026-12-02, "the line isn't
    // wrong, the brackets are").
    if (marks && old) for (const [q, m] of marks) {
      const was = old.lines[q], now = starts[q];
      if (!m.brackets || !was || !now || was.length !== now.length || m.brackets.length !== now.length) continue;
      const e0 = ends ? ends[q] : null;
      const ws = Array.isArray(e0) ? [...e0] : now.map((_, j) => (j === now.length - 1 && typeof e0 === 'number' ? e0 : null));
      for (let j = 0; j < now.length; j++) {
        if (m.brackets[j] || was[j].t == null) continue;
        now[j] = was[j].t;
        ws[j] = was[j].end;
      }
      if (ends) ends[q] = ws;
    }
    this.noteMarks(key, starts, ends, parts);
    // Lines fixed by hand (all of a timing by hand) stay as they are, unless marked as timed wrong.
    const hand = new Set(old ? (old.made === 'ai' ? old.hand || [] : old.lines.flatMap((l, i) => (l ? [i] : []))) : []);
    const keep = (i: number) => hand.has(i) && !marked.has(i);
    const picked = mergeAnswer(lines, starts, ends, old ? old.lines : null, !old || old.made === 'ai', marked, keep, letters, parts);
    const f: OwnTiming = {
      song: asked.song, artist: asked.artist, length: asked.length, lrclib: Number(base.id), check: textCheck(lines), made: 'ai',
      hand: [...hand].filter(keep),
      lines: picked,
    };
    const r = applyTiming(base, f);
    if (!r) return false;
    const file = formatTiming(f);
    this.noteSame(key, !!e && e.file === file);
    this.store.set(this.timingKey(key), { at: this.now(), file, r } satisfies OwnTimingEntry);
    // (Another song on by now: a source picked for this one before would hide the timing the next time it
    // plays, though the toast says it shows then; Mešaj mala, 2026-12-04.)
    if (key !== this.key) { this.store.remove(this.pickKey(key)); return true; }
    if (this.timing || !this.aiMayTime(key)) return true; // (people's timing came in meanwhile)
    this.store.remove(this.pickKey(key)); // (a pick made before would hide it)
    this.ownPick = false;
    this.reoffer();
    this.picker.stop();
    this.showing = r;
    this.model = this.build(r);
    this.markCurrent();
    this.applyCachedTr();
    this.onChange('lyrics');
    return true;
  }

  // How many of the lines marked as timed wrong the AI's new answer changed (a word moved 0.1 s or more;
  // a word marked: it starts or ends 0.1 s or more from where it did).
  private noteMarks(key: string, starts: ((number | null)[] | null)[], ends?: (number | (number | null)[] | null)[] | null, parts?: (PartsHeard | null)[] | null) {
    const marks = this.aiMarks.get(key);
    if (!marks) return;
    this.aiMarks.delete(key);
    let changed = 0;
    for (const [q, { old, words, line, parts: was }] of marks) {
      const now = starts[q];
      const lineMoved = !!now && (now.some((t, i) => t != null && (old[i] == null || Math.abs(t - old[i]) >= 0.1)) || (was != null && partsMoved(was, parts?.[q])));
      // (Words marked: whether one of them starts or ends elsewhere; and the line, if it was marked too.)
      if (words && words.length) {
        const e = ends ? ends[q] : null;
        const moved = words.some((word) => {
          const t = now ? now[word.at] : null;
          const end = Array.isArray(e) ? e[word.at] ?? (now ? now[word.at + 1] : null) : now && word.at === now.length - 1 ? e : now ? now[word.at + 1] : null;
          return (t != null && Math.abs(t - word.was) >= 0.1) || (end != null && word.end != null && Math.abs(end - word.end) >= 0.1);
        });
        if (moved || (line && lineMoved)) changed++;
        continue;
      }
      if (lineMoved) changed++;
    }
    this.markResults.set(key, { marked: marks.size, changed });
  }
  private noteSame(key: string, same: boolean) { if (same) this.aiSame.add(key); else this.aiSame.delete(key); }
  /** Whether the AI's last answer for this song was the timing it had already (once): asked again with
   *  nothing marked, it hears the song the same way. */
  aiSameAsBefore(key: string): boolean { const s = this.aiSame.has(key); this.aiSame.delete(key); return s; }
  // Its timing deleted: an answer the AI was still working on is dropped when it comes.
  private forgetAiAsk(key: string) { this.aiAsked.delete(key); this.aiMarks.delete(key); this.aiSame.delete(key); }

  /** After the AI timed a song again with lines marked as timed wrong: how many it changed (once). */
  markResult(key: string): { marked: number; changed: number } | null {
    const r = this.markResults.get(key) ?? null;
    this.markResults.delete(key);
    return r;
  }

  // ---------- words the AI writes down, for a song with no lyrics (a test) ----------
  private writtenKey(song: string) { return 'aiwords:' + song; }
  private aiWrittenFor(song: string): AiWrittenEntry | null {
    const e = song ? this.store.get<AiWrittenEntry>(this.writtenKey(song)) : null;
    return e && e.r && e.r.aiWritten ? e : null;
  }
  /** What the AI needs to write this song's words down: only for a song no source has lyrics for (or
   *  whose words it wrote before: to write them again, with a hint). Null otherwise. */
  // Some of the song's lyrics (a source's, or the person's; never the AI's own), for the AI writing its
  // words to see: lines spread over the song, each once, about this many letters (the AI reads ~200 words).
  knownWords(max = 420): string {
    const s = this.showing, o = this.lastOffer;
    const r = s && !s.aiWritten ? s : o && o.key === this.key && o.best && !o.best.aiWritten ? o.best : null;
    if (!r) return '';
    const seen = new Set<string>(), lines: string[] = [];
    for (const l of textLines(r)) {
      const t = sungPart(l);
      if (t == null || HEADING.test(t)) continue;
      const c = cleanText(t).trim(), k = norm(c);
      if (k && !seen.has(k)) { seen.add(k); lines.push(c); }
    }
    if (!lines.length) return '';
    const avg = lines.reduce((n, l) => n + l.length + 1, 0) / lines.length;
    const m = Math.max(1, Math.min(lines.length, Math.floor(max / avg)));
    const out: string[] = [];
    let len = 0;
    for (let j = 0; j < m; j++) {
      const l = lines[Math.floor((j * lines.length) / m)];
      if (len + l.length + 1 > max) break;
      out.push(l);
      len += l.length + 1;
    }
    return out.join('\n');
  }

  aiWriteRequest(over = false): { key: string; length: number; hint: string; known: string } | null {
    const key = this.key, m = this.model;
    if (!key || this.timing) return null;
    const written = !!(this.showing && this.showing.aiWritten);
    // (over: asked over the lyrics shown; the AI's words then show as the person's pick.)
    const shown = over && !!this.asked && (m.kind === 'synced' || m.kind === 'plain');
    if (!(m.kind === 'none' && !this.reportedKey) && !written && !shown) return null;
    const length = this.media.duration || 0;
    if (!(length > 20)) return null;
    const e = this.aiWrittenFor(key);
    return { key, length, hint: e ? e.hint : '', known: this.knownWords() };
  }
  /** The AI is asked to write the words over the lyrics shown: once written, they show as the person's pick. */
  writeOverShown(): void { if (this.key && this.model.kind !== 'none') this.writeOver.add(this.key); }

  /** Keeps the words the AI wrote for a song, as its lyrics (only while no source has any), and shows
   *  them at once when that song is still on. False when there was nothing to keep. */
  saveAiWritten(key: string, lines: AiWrittenLine[], hint: string, language: string): boolean {
    const ok = lines.filter((l) => l && typeof l.text === 'string' && l.text.trim() && Number.isFinite(l.t)).sort((a, b) => a.t - b.t);
    if (!key || !ok.length) return false;
    const out: Line[] = [];
    let anyWords = false;
    const lang = lyricsLang(ok);
    ok.forEach((l, i) => {
      const text = l.text.replace(/\s+/g, ' ').trim(), ws = wordsOf(text), next = i + 1 < ok.length ? ok[i + 1].t : null;
      const st = l.starts && l.starts.length === ws.length && l.starts.some((t) => t != null) ? l.starts : null;
      if (st) {
        const timed = withEnds(st, wordEnds(l.ends, ws.length)), filled = fillLine(timed, l.t, next);
        const syls = withSyllables(timed, ws, l.letters, next, lang);
        if (filled) {
          anyWords = true;
          const words: Word[] = ws.map((w, j) => ({ t: filled[j].t, end: filled[j].end, text: w, ...(syls[j].syl ? { syl: syls[j].syl } : {}) }));
          words[words.length - 1].text = words[words.length - 1].text.trimEnd();
          out.push({ t: words[0].t, end: words[words.length - 1].end, text, words });
          return;
        }
      }
      out.push({ t: l.t, end: Math.max(l.end, l.t + 0.5), text, words: null });
    });
    const r: LrcRecord = {
      id: 'ai-words', trackName: this.media.title, artistName: this.media.artist, duration: this.media.duration || 0,
      instrumental: false, syncedLyrics: null, plainLyrics: null, lyricsfile: toLyricsfile(out), hasWordSync: anyWords, aiWritten: true,
    };
    this.store.set(this.writtenKey(key), { at: this.now(), r, hint: String(hint || '').slice(0, 600), language: String(language || '') } satisfies AiWrittenEntry);
    const over = this.writeOver.delete(key);
    if (key !== this.key || this.timing) return true;
    if (over && !(this.model.kind === 'none' || (this.showing && this.showing.aiWritten))) {
      // Asked for over a source's lyrics: they show as the person's pick (the others stay to choose from).
      this.store.set(this.pickKey(key), { at: this.now(), r, k: choiceKeyOf(r) } satisfies OwnPick);
      this.ownPick = true;
      this.picker.stop();
      this.showing = r;
      this.model = this.build(r);
      this.reoffer();
      this.applyCachedTr();
      this.onChange('lyrics');
      return true;
    }
    if (!(this.model.kind === 'none' || (this.showing && this.showing.aiWritten))) return true; // (lyrics came meanwhile)
    this.picker.stop();
    this.reoffer();
    this.showing = r;
    this.model = this.build(r);
    this.markCurrent();
    this.applyCachedTr();
    this.onChange('lyrics');
    return true;
  }
  /** Forgets the words the AI wrote for this song. */
  deleteAiWritten(): void {
    const asked = this.asked;
    if (!this.key || !asked) return;
    this.store.remove(this.writtenKey(this.key));
    this.abort();
    this.picker.stop();
    this.dropChoices();
    this.showing = null;
    this.model = emptyModel('loading');
    this.onChange('lyrics');
    const ctl = this.ctl = new AbortController();
    void this.runLookup({ ...asked, key: this.key, ctl, attempt: 0 });
  }

  // ---------- lyrics the person gives, for a song with none ----------
  private yourKey(song: string) { return 'yourwords:' + song; }
  private yourWordsFor(song: string): YourWordsEntry | null {
    const e = song ? this.store.get<YourWordsEntry>(this.yourKey(song)) : null;
    return e && typeof e.text === 'string' && e.r && e.r.yourWords ? e : null;
  }
  // The lyrics as given (no timing by the AI): with times when most lines start with one, as in an .lrc file.
  private yourRecord(text: string): LrcRecord {
    const lines = text.split('\n').filter((l) => l.trim());
    const synced = lines.length > 0 && lines.filter((l) => LRC_TIME.test(l)).length >= lines.length / 2;
    return {
      id: 'your-words', trackName: this.media.title, artistName: this.media.artist, duration: this.media.duration || 0,
      instrumental: false, syncedLyrics: synced ? text : null, plainLyrics: synced ? null : text, yourWords: true,
    };
  }
  /** Can the person give this song's lyrics: none shown, or any shown (a source's they'd rather put right,
   *  the AI's, or their own), once looked up and while not timing by hand. */
  canGiveWords(): boolean {
    const k = this.model.kind;
    return !!this.key && !!this.asked && !this.timing && (k === 'none' || k === 'synced' || k === 'plain');
  }
  /** A source's lyrics are shown (not the person's, nor the AI's words). */
  showsSourceLyrics(): boolean { const s = this.showing; return !!s && !s.yourWords && !s.aiWritten && (this.model.kind === 'synced' || this.model.kind === 'plain'); }
  /** The lyrics the person gave for this song, to change them ('' if none). */
  yourWordsText(): string { const e = this.yourWordsFor(this.key); return e ? e.text : ''; }
  /** What the box to give lyrics starts with: theirs, given before; else the lyrics shown (a source's), to
   *  put right, with each line's time as in an .lrc file when they have them (so they stay timed). */
  yourWordsDraft(): string {
    const given = this.yourWordsText(), s = this.showing;
    if (given || !s || s.aiWritten) return given;
    return this.textWithTimes(s, s.shift || 0, false);
  }
  // A source's lyrics as text, each line with its time (moved by sh) when they have them.
  // (early: lines moved to before the song's start stay, at its start.)
  private textWithTimes(s: LrcRecord, sh: number, early: boolean): string {
    const f = s.lyricsfile ? parseLyricsfile(s.lyricsfile) : null;
    const ls = f ? f.lines : s.syncedLyrics ? parseLRC(s.syncedLyrics) : null;
    if (ls && ls.length) {
      return ls.filter((l) => l.t + sh >= 0 || (early && l.text.trim())).map((l) => (lrcTime(l.t + sh) + l.text.replace(/\s+/g, ' ')).trimEnd()).join('\n');
    }
    return textLines(s).join('\n');
  }
  // The text of a source's lyrics as the person's own copy has it, its times where they show (moved by hand too).
  private copyTextOf(s: LrcRecord): string {
    return this.textWithTimes(s, (s.shift || 0) + this.handShiftOf(s), true).replace(/\n{3,}/g, '\n\n').trim().split('\n').map(joinedRow).join('\n');
  }
  // What the status line says of a copy of a source's lyrics ('' when none is shown).
  private copyText(): string {
    const y = this.yourWordsShown();
    return y && y.from ? 'Your lyrics · words from ' + y.from.name + copyMade(y) : '';
  }
  // Where the person's lyrics are from, after they changed the text: still the source, as long as a line of its is in them.
  private copyChanged(key: string, text: string): Pick<YourWordsEntry, 'from' | 'before'> {
    const y = this.yourWordsFor(key);
    if (!y || !y.from || y.text === text) return copyOf(y);
    const had = new Set(textLines(this.yourRecord(y.text)).filter((l) => !HEADING.test(l)).map(norm));
    return textLines(this.yourRecord(text)).some((l) => norm(l) && had.has(norm(l))) ? { ...copyOf(y), from: { ...y.from, changed: true } } : {};
  }
  // The word timing made here (by the AI or by hand) of the lyrics shown, with their lines: of the person's lyrics, or of LRCLIB's.
  // (hand: its lines fixed by hand. checked: the person said it's right.)
  private aiTimingShown(key: string): { lines: string[]; timed: OwnTiming['lines']; hand: number[]; checked: boolean } | null {
    const s = this.showing;
    if (!s) return null;
    if (s.yourWords) {
      const y = this.yourWordsFor(key);
      return y && y.timed ? { lines: textLines(this.yourRecord(y.text)), timed: y.timed, hand: y.hand || [], checked: !!y.checked } : null;
    }
    if (!s.mine) return null;
    const e = this.store.get<OwnTimingEntry>(this.timingKey(key)), f = e ? parseTiming(e.file) : null, lines = e ? textLines(e.r) : [];
    return f && f.lines.length === lines.length ? { lines, timed: f.lines, hand: f.made === 'ai' ? f.hand || [] : f.lines.flatMap((l, i) => (l ? [i] : [])), checked: !!e!.checked } : null;
  }
  /** Keeps the lyrics the person gave for this song, and shows them: from then on over any source's (a
   *  source can still be chosen in "Choose lyrics"). Empty: forgets them. False when there's nothing to keep. */
  saveYourWords(text: string): boolean {
    const key = this.key;
    if (!this.canGiveWords()) return false;
    let clean = String(text || '').replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 20000).split('\n').map(joinedRow).join('\n');
    if (!clean) { if (this.yourWordsFor(key)) this.deleteYourWords(); return false; }
    const before = this.aiTimingShown(key);
    const guess = [...(this.yourWordsFor(key)?.guess || [])];
    if (!before) clean = this.withLineTimes(clean, [], guess);
    let r = this.yourRecord(clean), timed: OwnTiming['lines'] | null = null;
    const lines = textLines(r);
    if (!lines.length) return false;
    // The word timing made here of the lyrics shown stays for the words that stay.
    let hand: number[] = [], checked = false;
    if (before) {
      const kept = carryLines(before.lines, before.timed, lines), carried = kept.map((l) => l.timed);
      const f: OwnTiming = { song: this.media.title, artist: this.media.artist, length: r.duration || 0, lrclib: 0, check: textCheck(lines), made: 'ai', lines: carried };
      const applied = carried.some((l) => l) ? applyTiming(r, f) : null;
      if (applied) {
        r = { ...applied, id: 'your-words', mine: undefined, yourWords: true };
        timed = carried;
        hand = kept.flatMap((l, i) => (l.timed && before.hand.includes(l.from) ? [i] : []));
        // Only the line breaks changed: every word is where the person said it's right.
        const flat = (ls: string[]) => ls.join(' ').replace(/\s+/g, ' ').trim(), times = (ls: OwnTiming['lines']) => JSON.stringify(ls.flatMap((l) => l || []));
        checked = before.checked && flat(before.lines) === flat(lines) && times(before.timed) === times(carried);
        clean = this.withLineTimes(clean, carried, guess);
        this.carryLineSettings(key, before.lines, lines, kept);
      }
    }
    const rows = new Set(clean.split('\n')), guessed = guess.filter((x) => rows.has(x)); // (one the person changed is theirs)
    this.store.set(this.yourKey(key), { at: this.now(), text: clean, timed, r, ...(guessed.length ? { guess: guessed } : {}), ...(hand.length ? { hand } : {}), ...(checked ? { checked } : {}), ...this.copyChanged(key, clean) } satisfies YourWordsEntry);
    this.store.remove(this.pickKey(key)); // (a source picked before would hide them)
    this.ownPick = false;
    this.picker.stop();
    this.reoffer();
    this.showing = r;
    this.model = this.build(r);
    this.markCurrent();
    this.applyCachedTr();
    this.onChange('lyrics');
    return true;
  }
  // Lyrics with a time at each line's start: a line without one (the second half of a line cut in two) gets
  // its first word's, or, with no word timed, a guess by how long the lines are, up to the next one's time.
  // (Without a time it would be left out, and the AI wouldn't know where to look for it.)
  private withLineTimes(text: string, timed: OwnTiming['lines'], guess: string[]): string {
    if (!this.yourRecord(text).syncedLyrics) return text;
    const rows = text.split('\n'), isText = (row: string) => textLines({ ...this.yourRecord(row), syncedLyrics: row }).length > 0;
    let i = 0;
    const out = rows.map((row) => {
      if (!isText(row)) return row;
      const t = timed[i++]?.find((w) => w.t != null)?.t;
      return t == null || LRC_TIME.test(row) ? row : lrcTime(t) + row.trimStart();
    });
    const at = (row: string) => parseLRC(row)[0]?.t ?? null, size = (row: string) => wordKey(row.replace(LRC_TIME, '')).length;
    for (let a = 0; a < out.length; a++) {
      const from = LRC_TIME.test(out[a]) ? at(out[a]) : null;
      if (from == null || !isText(out[a])) continue;
      let b = a + 1;
      while (b < out.length && !LRC_TIME.test(out[b])) b++;
      const loose = [];
      for (let k = a + 1; k < b; k++) { if (!isText(out[k]) || HEADING.test(out[k])) break; loose.push(k); } // (the lines right under it)
      if (!loose.length) continue;
      const all = size(out[a]) + loose.reduce((n, k) => n + size(out[k]), 0), next = b < out.length ? at(out[b]) : null;
      const span = Math.min(all * SUNG_PER_LETTER, next != null ? Math.max(0, next - from) : Infinity); // (music may follow)
      let sung = size(out[a]);
      for (const k of loose) { const n = size(out[k]); out[k] = lrcTime(from + (span * sung) / Math.max(1, all)) + out[k].trimStart(); guess.push(out[k]); sung += n; }
    }
    return out.join('\n');
  }
  // A line cut in two, or lines joined: what was set by hand for the line before (who sings it, the side of
  // its words in brackets, music after it) goes for what it became.
  private carryLineSettings(key: string, before: string[], lines: string[], kept: { from: number; to: number }[]): void {
    const old = speakerKeys(before.map((text) => ({ text }))), now = speakerKeys(lines.map((text) => ({ text })));
    const carry = <T>(k: string, set: Record<string, T> | null, from: (l: { from: number; to: number }, i: number) => number) => {
      if (!set) return;
      const next = { ...set };
      // (Every line's own, or none: a line that comes again is counted, and the count may have moved.)
      kept.forEach((l, i) => {
        if (l.from < 0 || !now[i]) return;
        const j = from(l, i), v = j >= 0 && old[j] ? set[old[j]] : undefined;
        if (v != null) next[now[i]] = v; else delete next[now[i]];
      });
      if (JSON.stringify(next) !== JSON.stringify(set)) this.store.set(k, { at: this.now(), set: next });
    };
    carry(this.speakersKey(key), this.speakersFor(key), (l) => l.from);
    carry(this.bracketsKey(key), this.bracketSidesFor(key), (l) => l.from);
    carry(this.musicKey(key), this.musicFor(key), (l, i) => (kept[i + 1]?.from === l.to ? -1 : l.to)); // (after its last part)
  }
  /** Forgets the lyrics the person gave for this song, and looks it up as usual. */
  deleteYourWords(): void {
    const asked = this.asked;
    if (!this.key || !asked) return;
    const y = this.yourWordsFor(this.key), pick = this.ownPickFor(this.key);
    this.store.remove(this.yourKey(this.key));
    // (A copy of a source's lyrics: back to the source, as it was picked before.)
    if (y && y.before && (!pick || pick.r.yourWords)) this.store.set(this.pickKey(this.key), { ...y.before, at: this.now() } satisfies OwnPick);
    this.abort();
    this.picker.stop();
    this.dropChoices();
    this.showing = null;
    this.model = emptyModel('loading');
    this.onChange('lyrics');
    const ctl = this.ctl = new AbortController();
    void this.runLookup({ ...asked, key: this.key, ctl, attempt: 0 });
  }
  /** What "Upload to LRCLIB" would send for the lyrics shown, or null: only the person's own (lyrics they
   *  gave here, or words timed here, by hand or by the AI, over LRCLIB's lyrics), never a source's or the
   *  words the AI wrote. A timing that misses some of LRCLIB's lines isn't offered: it would replace
   *  them with fewer. The person's own lyrics then go without the timing (as they gave them). */
  uploadDraft(): UploadDraft | null {
    const s = this.showing, key = this.key, asked = this.asked;
    if (!key || !s || !asked || this.timing || s.aiWritten || !(s.yourWords || s.mine)) return null;
    const timedLines = (r: LrcRecord): Line[] | null => {
      const f = r.lyricsfile ? parseLyricsfile(r.lyricsfile) : null;
      const ls = f ? f.lines : r.syncedLyrics ? parseLRC(r.syncedLyrics) : [];
      return ls.filter((l) => l.text.trim()).length ? ls.filter((l) => l.text.trim()) : null;
    };
    // Every line has a time of its own: its words timed, or the lyrics' own line time (a line placed
    // between others, its time only a guess, doesn't count), or it's a heading.
    const complete = (r: LrcRecord, timed: OwnTiming['lines'] | null) => {
      const ls = textLines(r), ts = textLineTimes(r);
      return !!timed && timed.length === ls.length && ls.every((l, i) => HEADING.test(l) || ts[i] != null || (timed[i] && timed[i]!.some((w) => w.t != null)));
    };
    const kind = (ls: Line[] | null): UploadDraft['timing'] => (!ls ? 'none' : ls.some((l) => l.words && l.words.length) ? 'word' : 'line');
    if (s.yourWords) {
      const y = this.yourWordsFor(key);
      if (!y) return null;
      const given = this.yourRecord(y.text), guess = new Set(y.guess || []);
      const bare = guess.size ? this.yourRecord(y.text.split('\n').map((row) => (guess.has(row) ? row.replace(LRC_TIME, '') : row)).join('\n')) : given;
      // (The AI timed only some lines: they go as given, and without times if telnes guessed one.)
      const lines = complete(bare, y.timed) ? timedLines(s) : guess.size ? null : timedLines(given);
      return {
        trackName: asked.title, artistName: asked.artist, albumName: this.media.album || '', duration: this.media.duration || 0,
        plain: textLines(given).join('\n'), lines, timing: kind(lines), update: false,
      };
    }
    const base = this.timingBase(), lines = timedLines(s);
    const own = this.store.get<OwnTimingEntry>(this.timingKey(key)), f = own ? parseTiming(own.file) : null;
    if (!base || !lines || !f || !complete(base, f.lines)) return null;
    return {
      trackName: base.trackName || asked.title, artistName: base.artistName || asked.artist, albumName: base.albumName || this.media.album || '',
      duration: base.duration || this.media.duration || 0, plain: textLines(base).join('\n'), lines, timing: kind(lines), update: true,
    };
  }
  /** The person's own lyrics are shown: whether the AI timed their words. Null: they aren't. */
  // ---------- a timing made on this PC, checked by the person ----------
  // Where the shown lyrics' own timing is kept, when it was made here (by hand or by the AI).
  private localKey(): string | null {
    const s = this.showing, key = this.key;
    if (!key || !s || this.model.kind !== 'synced') return null;
    if (s.yourWords) return s.hasWordSync ? this.yourKey(key) : null; // (lines the person timed themself: not t-sync)
    if (s.aiWritten) return this.writtenKey(key);
    if (s.mine) return this.timingKey(key);
    return null;
  }
  /** The lyrics showing were timed on this PC (by hand or by the AI): whether the person said the timing
   *  is right. Null: they weren't (a source's timing, or not timed). A new timing starts unchecked. */
  localSync(): { checked: boolean } | null {
    const k = this.localKey(), e = k ? this.store.get<{ checked?: boolean }>(k) : null;
    return e ? { checked: !!e.checked } : null;
  }
  /** Says the timing made here is right (or, with false, that it isn't checked after all). */
  checkLocalSync(yes: boolean): void {
    const k = this.localKey(), e = k ? this.store.get<Record<string, unknown>>(k) : null;
    if (!k || !e) return;
    this.store.set(k, { ...e, checked: yes });
    this.onChange('lyrics');
  }

  // ---------- the person's own score of the song's lyrics (t✓) ----------
  /** Where the shown lyrics came from, in words ("LRCLIB", "Your timing", ...). Null: nothing timed shows. */
  shownSource(): string | null {
    return this.key && this.showing ? sourceOf(this.showing) : null;
  }
  /** The person's score of this song's lyrics, if they gave one: the source they scored, one score out of
   *  10 (0: not scored), their notes (plain bullet points) and whether the song is explicit (null: not said).
   *  "current" says the same source still shows. A score kept in the old way (timing and words) is dropped. */
  review(): (SongReview & { current: boolean }) | null {
    if (!this.key) return null;
    const k = 'review:' + this.key;
    const r = this.store.get<SongReview>(k);
    if (!r) return null;
    if (r.v !== 2) { this.store.remove(k); return null; }
    const notes = (Array.isArray(r.notes) ? r.notes : []).filter((x): x is string => typeof x === 'string' && !!x.trim());
    return { v: 2, source: r.source, score: Number(r.score) || 0, notes, explicit: typeof r.explicit === 'boolean' ? r.explicit : null, at: r.at, current: r.source === this.shownSource() };
  }
  /** Keeps the score, notes and explicit mark for the source showing now (null forgets them). The score is
   *  1-10, or 0 for not scored; notes are bullets (at most 50, each up to 300 letters). With none of
   *  them it is still a check. (It doesn't check a timing made here: that stays the person's own "The timing is right".) */
  setReview(r: { score: number; notes: string[]; explicit: boolean | null } | null): void {
    if (!this.key) return;
    const k = 'review:' + this.key;
    if (!r) { this.store.remove(k); this.onChange('lyrics'); return; }
    const source = this.shownSource();
    if (!source) return;
    const score = Number(r.score) > 0 ? Math.max(1, Math.min(10, Math.round(Number(r.score)))) : 0;
    const notes = (Array.isArray(r.notes) ? r.notes : []).map((x) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)).filter(Boolean).slice(0, 50);
    const explicit = typeof r.explicit === 'boolean' ? r.explicit : null;
    // (A check with nothing else is kept: t✓ means the lyrics were looked at and the best source chosen, 2026-12-10.)
    this.store.set(k, { v: 2, source, score, notes, explicit, at: this.now() } satisfies SongReview);
    this.onChange('lyrics');
  }

  // ---------- does telnes.de answer? ----------
  // From 12 to 24 December 2026 it refused every telnes, and nobody could tell: songs only looked unchecked.
  private siteFails = 0;
  /** fetch, for what's asked of telnes.de: counts the requests in a row it didn't answer ("not there" is an answer). */
  private readonly siteFetch: FetchLike = async (url, init) => {
    const said = (ok: boolean) => { if (ok) this.siteFails = 0; else if (globalThis.navigator?.onLine !== false) this.siteFails++; };
    try {
      const res = await this.fetchFn(url, init);
      said(res.ok || res.status === 404);
      return res;
    } catch (e) { said(false); throw e; }
  };
  /** telnes.de doesn't answer telnes (two requests in a row: one alone can be the connection). */
  siteSilent(): boolean { return this.siteFails >= 2; }

  // ---------- scores from telnes.de: what people without developer mode see (they can't score) ----------
  private siteReviews = new Map<string, SiteReview | null>();
  // Songs asked for: from when they may be asked again (never this session, or SHARED_AGAIN_MS after no answer).
  private siteTried = new Map<string, number>();
  /** telnes.de's score for this song (after loadSiteReview), with "current": its lyrics are the ones showing. */
  siteReview(): (SiteReview & { current: boolean }) | null {
    const k = this.siteKey();
    const r = k ? this.siteReviews.get(k) : null;
    return r ? { ...r, current: r.source === this.shownSource() } : null;
  }
  /** Asks telnes.de for this song's score, once per song in a session (again later when it didn't answer);
   *  tells onChange('lyrics') when one comes. */
  loadSiteReview(): void {
    const k = this.siteKey();
    if (!k || (this.siteTried.get(k) ?? 0) > this.now()) return;
    this.siteTried.set(k, Infinity);
    const shown = this.showing as { id?: unknown } | null;
    const id = shown && Number(shown.id) > 0 ? Number(shown.id) : 0;
    const song = this.key;
    const again = () => { this.siteTried.set(k, this.now() + SHARED_AGAIN_MS); };
    siteSong(this.siteFetch, k, id).then((answer) => {
      if (answer === 'failed') { again(); return; }
      const shift = readShift(answer);
      if (shift && song) {
        this.siteShifts.set(song, shift);
        if (this.key === song && this.showing && String(this.showing.id) === shift.entry && this.handShift().site) this.rebuildShown();
      }
      const sp = readSpeakers(answer);
      if (sp && song) { this.siteSpeakers.set(song, sp); this.useSiteSpeakers(); }
      const r = readReview(answer);
      if (!r) return;
      this.siteReviews.set(k, r);
      if (this.siteKey() === k) this.onChange('lyrics');
    }).catch(again);
  }

  // ---------- who sings which line, from telnes.de ----------
  private siteSpeakers = new Map<string, SiteSpeakers>();
  /** Each line's key (see speakerKeys) to its number among the words LRCLIB has (textLines of the upload
   *  shown), lined up in order: the lyrics can show a line a little differently (a "Name:" label taken
   *  off), and headings or gaps come in between. What can't be lined up is left out. */
  private lineNumbers(): Map<string, number> {
    const out = new Map<string, number>(), s = this.showing, m = this.model;
    if (!s || m.kind !== 'synced') return out;
    const lines = textLines(s).map((t) => norm(t)), keys = speakerKeys(m.items.map((it) => ({ text: it.gap ? '' : it.text || '' })));
    let j = 0;
    for (const k of keys) {
      if (!k) continue;
      const text = k.slice(0, k.lastIndexOf('#'));
      for (let x = j; x < lines.length && x < j + 8; x++) {
        if (lines[x] === text || (text && lines[x].endsWith(' ' + text))) { out.set(k, x); j = x + 1; break; }
      }
    }
    return out;
  }
  /** telnes.de's speakers, used for this song when the timing shown is the site's upload's (telnes sync)
   *  and nothing was set here by hand (what came from the site before is replaced by what's there now). */
  private useSiteSpeakers(): void {
    const key = this.key, sp = key ? this.siteSpeakers.get(key) : null;
    if (!key || !sp || this.model.kind !== 'synced') return;
    const e = this.store.get<OwnTimingEntry>(this.timingKey(key)), f = e ? parseTiming(e.file) : null;
    if (!e || !e.checked || !f || f.lrclib !== sp.lrclib || !(this.showing && this.showing.mine)) return;
    const had = this.store.get<{ at: number; set: Record<string, string>; site?: boolean }>(this.speakersKey(key));
    if (had && had.set && Object.keys(had.set).length && !had.site) return; // (set here: never replaced)
    const byLine = new Map<number, string>();
    for (const [k, n] of this.lineNumbers()) byLine.set(n, k);
    const set: Record<string, string> = {};
    for (const { line, who } of sp.list) { const k = byLine.get(line); if (k) set[k] = who.replace(/\s+/g, ' ').trim(); }
    if (JSON.stringify(set) === JSON.stringify(had ? had.set : {})) return;
    if (Object.keys(set).length) this.store.set(this.speakersKey(key), { at: this.now(), set, site: true });
    else this.store.remove(this.speakersKey(key));
    this.model = this.build(this.showing);
    this.markCurrent();
    this.applyCachedTr();
    this.onChange('lyrics');
  }
  /** The song's name on telnes.de (as telnesDeDraft sends it). */
  private siteKey(): string | null { return this.key && this.asked ? cacheKeyOf(this.asked.artist, this.asked.title) : null; }
  // ---------- tying the AI's timing of the person's own words to an LRCLIB upload ----------
  private linkCheck: { key: string; id: number; r: LrcRecord } | null = null;
  /** Can the timing of the person's own words be tied to an LRCLIB upload (they're shown, and timed)? */
  canLinkLrclib(): boolean { const y = this.key ? this.yourWordsFor(this.key) : null; return !!y && !!y.timed && !!(this.showing && this.showing.yourWords); }
  /** Fetches LRCLIB upload "id" and compares its lines with the person's timed words. "fits": the same
   *  number of lines, and the same number of words in each, so every word time has its word; "differ":
   *  the lines whose text isn't exactly the same (shown to the person before they link). Nothing changes yet. */
  async checkLrclibLink(id: number): Promise<{ ok: true; name: string; artist: string; lines: number; differ: { line: number; yours: string; theirs: string }[] }
    | { ok: false; why: 'none' | 'failed' | 'plain' | 'count' | 'words'; yours?: number; theirs?: number; line?: number }> {
    const key = this.key, y = key ? this.yourWordsFor(key) : null;
    this.linkCheck = null;
    if (!key || !y || !y.timed || !(id > 0)) return { ok: false, why: 'none' };
    let got: any;
    try { got = await this.lrclib.byId(id, new AbortController().signal); } catch { return { ok: false, why: 'failed' }; }
    if (!got || typeof got !== 'object') return { ok: false, why: 'none' };
    if (this.key !== key) return { ok: false, why: 'failed' };
    const r: LrcRecord = { id: Number(got.id) || id, trackName: got.trackName, artistName: got.artistName, albumName: got.albumName, duration: got.duration, instrumental: !!got.instrumental, plainLyrics: got.plainLyrics ?? null, syncedLyrics: got.syncedLyrics ?? null };
    if (!r.syncedLyrics && !r.plainLyrics) return { ok: false, why: 'plain' };
    const mine = textLines(this.yourRecord(y.text)), theirs = textLines(r);
    if (mine.length !== theirs.length) return { ok: false, why: 'count', yours: mine.length, theirs: theirs.length };
    const bad = mine.findIndex((l, i) => wordsOf(l).length !== wordsOf(theirs[i]).length);
    if (bad >= 0) return { ok: false, why: 'words', line: bad + 1 };
    const same = (a: string) => a.normalize('NFC').replace(/\s+/g, ' ').trim();
    const differ = mine.map((l, i) => ({ line: i + 1, yours: l, theirs: theirs[i] })).filter((d) => same(d.yours) !== same(d.theirs));
    this.linkCheck = { key, id: Number(r.id), r };
    return { ok: true, name: String(r.trackName || ''), artist: String(r.artistName || ''), lines: theirs.length, differ };
  }
  /** Ties the timing to the upload checked last: it becomes this song's own timing for that upload's
   *  words (as made by the AI), and the person's own words are put away. Its score (if any) goes along. */
  linkLrclib(): boolean {
    const key = this.key, c = this.linkCheck, y = key ? this.yourWordsFor(key) : null;
    this.linkCheck = null;
    if (!key || !c || c.key !== key || !y || !y.timed) return false;
    const mine = textLines(this.yourRecord(y.text)).map(wordsOf), theirs = textLines(c.r).map(wordsOf);
    const lines = y.timed.map((l, i) => l && l.map((w, j) => timeFor(w, mine[i]?.[j] ?? '', theirs[i]?.[j] ?? '')));
    const f: OwnTiming = { song: this.media.title, artist: this.media.artist, length: this.media.duration || c.r.duration || 0, lrclib: c.id, check: textCheck(textLines(c.r)), made: 'ai', lines };
    const r = applyTiming(c.r, f);
    if (!r) return false;
    const review = this.store.get<SongReview>('review:' + key);
    this.store.set(this.timingKey(key), { at: this.now(), file: formatTiming(f), r, ...(y.checked ? { checked: true } : {}) } satisfies OwnTimingEntry);
    this.store.remove(this.pickKey(key));
    this.store.remove(this.yourKey(key));
    this.ownPick = false;
    this.reoffer();
    this.showing = r;
    this.model = this.build(r);
    this.applyCachedTr();
    if (review && review.source === 'Your lyrics') this.store.set('review:' + key, { ...review, source: sourceOf(r) });
    this.onChange('lyrics');
    return true;
  }
  /** The words shown were written down by the AI. */
  aiWordsShown(): boolean { return !!this.showing && !!this.showing.aiWritten; }
  /** (from: they're a copy of a source's lyrics. hand: some of the AI's timing of them was fixed by hand.) */
  yourWordsShown(): { timed: boolean; from?: WordsFrom; hand?: boolean } | null {
    const s = this.showing;
    if (!s || !s.yourWords) return null;
    const y = this.yourWordsFor(this.key);
    return { timed: !!s.hasWordSync, ...(y && y.from ? { from: y.from, hand: !!(y.hand && y.hand.length) } : {}) };
  }
  /** Forgets the AI's timing of the person's lyrics; the lyrics stay, as they gave them. A copy of a source's
   *  lyrics whose text they never changed goes too: the source's own show again. */
  deleteYourTiming(): void {
    const key = this.key, y = this.yourWordsFor(key);
    if (!y || !y.timed) return;
    this.forgetAiAsk(key);
    this.store.set(this.aiOffKey(key), { at: this.now() });
    if (y.from && !y.from.changed) { this.deleteYourWords(); return; }
    const r = this.yourRecord(y.text);
    this.store.set(this.yourKey(key), { at: this.now(), text: y.text, timed: null, r, ...(y.guess ? { guess: y.guess } : {}), ...copyOf(y) } satisfies YourWordsEntry);
    if (!(this.showing && this.showing.yourWords) || this.timing) return;
    this.showing = r;
    this.model = this.build(r);
    this.markCurrent();
    this.applyCachedTr();
    this.onChange('lyrics');
  }
  // What the AI timed of a source's lyrics (see aiMayCopy): a copy of their text becomes the person's own lyrics, with this
  // timing. Nothing is kept before this, so the song stays as it was when the AI is stopped or fails, when only part of
  // the song was heard, or when the person gave lyrics or settled a timing meanwhile. Other lyrics they picked stay shown.
  private saveAiCopy(key: string, starts: ((number | null)[] | null)[], ends: (number | (number | null)[] | null)[] | null | undefined, letters: (LettersHeard[number] | null)[] | null | undefined, parts: (PartsHeard | null)[] | null, partly: boolean): boolean {
    const asked = this.aiAsked.get(key)!, { base } = asked, copy = asked.copy!, lines = textLines(base);
    if (starts.length !== lines.length || this.yourWordsFor(key) || this.timingSettled(key) || (key === this.key && this.timing)) return false;
    const sung = lines.flatMap((l, i) => (!HEADING.test(l) && wordsOf(l).some((w) => !UNSUNG.test(w.trim())) ? [i] : []));
    if (partly && sung.filter((i) => starts[i]?.some((t) => t != null)).length < sung.length * COPY_TIMED_SHARE) return false;
    const timed = mergeAnswer(lines, starts, ends, null, true, new Set(), () => false, letters, parts);
    const applied = applyTiming(base, { song: asked.song, artist: asked.artist, length: asked.length, lrclib: 0, check: textCheck(lines), made: 'ai', lines: timed });
    if (!applied) return false;
    const r: LrcRecord = { ...applied, id: 'your-words', mine: undefined, yourWords: true };
    const pick = this.ownPickFor(key), other = !!pick && pick.k !== copy.k;
    this.store.set(this.yourKey(key), { at: this.now(), text: copy.text, timed, r, from: copy.from, ...(pick && !other ? { before: pick } : {}) } satisfies YourWordsEntry);
    if (!this.yourWordsFor(key)) return false; // (no room for it)
    this.aiAsked.set(key, { ...asked, copy: undefined }); // (once: deleted, a second answer doesn't bring it back)
    this.noteSame(key, false);
    if (other) { this.aiAside.add(key); if (key === this.key) this.reoffer(); return true; }
    this.store.remove(this.pickKey(key));
    if (key !== this.key) return true;
    this.ownPick = false;
    this.reoffer();
    this.picker.stop();
    this.showing = r;
    this.model = this.build(r);
    this.markCurrent();
    this.applyCachedTr();
    this.onChange('lyrics');
    return true;
  }
  // What the AI timed of the person's lyrics: kept with them, and shown when that song is still on.
  private saveAiYourWords(key: string, base: LrcRecord, starts: ((number | null)[] | null)[], ends: (number | (number | null)[] | null)[] | null | undefined, marked: Set<number>, letters?: (LettersHeard[number] | null)[] | null, parts?: (PartsHeard | null)[] | null): boolean {
    const e = this.yourWordsFor(key), lines = textLines(base);
    if (!e || starts.length !== lines.length || textCheck(textLines(this.yourRecord(e.text))) !== textCheck(lines)) return false;
    const old = e.timed && e.timed.length === lines.length ? e.timed : null;
    const before = e.timed ? JSON.stringify(e.timed) : '';
    const hand = new Set(old ? e.hand || [] : []), keep = (i: number) => hand.has(i) && !marked.has(i);
    const timed = mergeAnswer(lines, starts, ends, old, true, marked, keep, letters, parts);
    const f: OwnTiming = { song: this.media.title, artist: this.media.artist, length: base.duration || 0, lrclib: 0, check: textCheck(lines), made: 'ai', lines: timed };
    const applied = applyTiming(base, f);
    if (!applied) return false;
    this.noteSame(key, before === JSON.stringify(timed));
    const r: LrcRecord = { ...applied, id: 'your-words', mine: undefined, yourWords: true };
    const stillHand = [...hand].filter(keep);
    this.store.set(this.yourKey(key), { at: this.now(), text: e.text, timed, r, ...(e.guess ? { guess: e.guess } : {}), ...(stillHand.length ? { hand: stillHand } : {}), ...copyOf(e) } satisfies YourWordsEntry);
    if (key !== this.key) { this.store.remove(this.pickKey(key)); return true; } // (as in keepAiTiming)
    if (this.timing || !(this.showing && this.showing.yourWords)) return true;
    this.showing = r;
    this.model = this.build(r);
    this.markCurrent();
    this.applyCachedTr();
    this.onChange('lyrics');
    return true;
  }

  // ---------- who sings which lines, set by hand ----------
  // Kept for good per song, by line (see speakerKeys): a name, or '' for no one in particular. They
  // go over what the lyrics say, for any lyrics of the song shown.
  private speakersKey(song: string) { return 'speakers:' + song; }
  private speakersFor(song: string): Record<string, string> | null {
    const e = song ? this.store.get<{ at: number; set: Record<string, string> }>(this.speakersKey(song)) : null;
    return e && e.set && typeof e.set === 'object' ? e.set : null;
  }
  private build(r: LrcRecord | null): LyricsModel {
    const sh = this.handShiftOf(r);
    const m = buildLyrics(r && sh ? { ...r, shift: (r.shift || 0) + sh } : r, this.media, this.speakersFor(this.key), this.musicFor(this.key));
    if (r && sh) m.shift = r.shift || 0; // (moved by hand, not fitted to another version: not said as such)
    if (r && r.joined) this.sentWithJoined(r, m);
    this.lend(m);
    return m;
  }
  // The translations the two sources of joined lyrics sent with them, in the language asked for.
  private sentWithJoined(r: LrcRecord, m: LyricsModel) {
    const all = Object.values(r.sentTrs || {}), into = this.sentInto(r.sentTrs) || {};
    for (const it of m.items) {
      const k = it.gap || !it.text ? '' : norm(it.text);
      if (k && (!it.tr || all.some((t) => t[k] === it.tr))) it.tr = into[k] || '';
    }
  }
  /** Puts a translation someone wrote under lyrics that have none, before the AI's: LRCLIB's entry's first ("Nân",
   *  Alis: Better Lyrics has the word timing, LRCLIB the English, 2026-12-27), then the ones Better Lyrics and
   *  lrc.red send with their lyrics (the user's choice over the AI's, 2026-12-28). LRCLIB's only into English, as
   *  nothing says which language an upload's second half is in. */
  private lend(m: LyricsModel): boolean {
    const lent = this.lent;
    if (!lent || lent.key !== this.key || m.kind !== 'synced') return false;
    const items = m.items.filter((it) => !it.gap && it.text), had = this.lentFrom.get(m);
    if (!had && items.some((it) => it.tr)) return false;
    for (const name of LENDERS) {
      if (name === had) return false; // (none better came)
      const lines = lent.lines[name]?.() || [];
      if (!lines.length || (name === 'LRCLIB' && norm(this.options.translateTo).split(' ')[0] !== 'english')) continue;
      const trs = matchTranslations(lines, items.map((it) => ({ t: it.t, text: it.text as string })));
      if (!trs || !Object.keys(trs).length) continue;
      for (const it of items) it.tr = trs[norm(it.text)] || '';
      this.lentFrom.set(m, name);
      return true;
    }
    return false;
  }
  // Another language to translate into: the translations in the one before go, and those there are in the new one come.
  private newLanguage() {
    const lent = this.lentFrom.has(this.model);
    for (const it of this.textItems()) { delete it.aiTr; it.aiOver = false; if (lent) it.tr = ''; }
    this.lentFrom.delete(this.model);
    if (!this.key) return;
    if (this.showing && this.showing.joined && this.model.kind === 'synced') this.sentWithJoined(this.showing, this.model);
    this.lend(this.model);
    this.applyCachedTr();
    this.followTranslation();
  }
  // The translations sent with lyrics in the language asked for, or null.
  private sentInto(all: LrcRecord['sentTrs'] | null): Record<string, string> | null {
    const want = norm(this.options.translateTo).split(' ')[0];
    for (const [lang, t] of Object.entries(all || {})) {
      try { if (norm(new Intl.DisplayNames(['en'], { type: 'language' }).of(lang.split('-')[0])).split(' ')[0] === want) return t; } catch { /* no language's name */ }
    }
    return null;
  }
  // The answers of those that can have a translation, or a moment without them.
  private async lentHeard(): Promise<void> {
    if (!this.lent || this.lent.key !== this.key) return;
    let timer: ReturnType<typeof setTimeout> | 0 = 0;
    await Promise.race([this.lent.heard, new Promise<void>((done) => { timer = setTimeout(done, LENT_WAIT_MS); })]);
    if (timer) clearTimeout(timer);
  }

  // ---------- a whole entry moved by hand (Fireball's lrc.red lines all came late, 2026-12-12) ----------
  // Kept per song, for one entry (its id): other entries of the song, and other songs, aren't moved.
  // telnes.de can hold one too (approved there); one set here goes before it, 0 included.
  private handShiftKey(song: string) { return 'hshift:' + song; }
  private siteShifts = new Map<string, SiteShift>();
  private static shiftable(r: LrcRecord | null): r is LrcRecord {
    return !!r && r.id != null && r.id !== '' && !r.mine && !r.yourWords && !r.aiWritten;
  }
  private handShiftMs(r: LrcRecord | null): { ms: number; site: boolean } {
    if (!LyricsEngine.shiftable(r) || !this.key) return { ms: 0, site: false };
    if (r.joined) { const j = this.joinedFor(this.key); return { ms: (j && j.r.id === r.id && j.shift) || 0, site: false }; }
    const entry = String(r.id);
    const own = this.store.get<{ at: number; entry: string; ms: number }>(this.handShiftKey(this.key));
    if (own && own.entry === entry && Number.isFinite(own.ms)) return { ms: own.ms, site: false };
    const site = this.siteShifts.get(this.key);
    return site && site.entry === entry ? { ms: site.ms, site: true } : { ms: 0, site: false };
  }
  private handShiftOf(r: LrcRecord | null): number { return this.handShiftMs(r).ms / 1000; }
  /** Can the lyrics shown be moved as a whole (timed lyrics from a source, not a timing made here)? */
  canShift(): boolean { return this.model.kind === 'synced' && LyricsEngine.shiftable(this.showing); }
  /** How far the lyrics shown are moved (ms, later when more than 0), and whether telnes.de's move is the one used. */
  handShift(): { ms: number; site: boolean } { return this.handShiftMs(this.showing); }
  /** Moves the lyrics shown by ms in all (null: back to none here, telnes.de's if it has one). */
  setHandShift(ms: number | null): void {
    const r = this.showing, key = this.key;
    if (!key || !this.canShift() || !r) return;
    const v = Math.max(-SHIFT_MAX_MS, Math.min(SHIFT_MAX_MS, Math.round((ms || 0) / 10) * 10));
    if (r.joined) {
      const j = this.joinedFor(key);
      if (!j) return;
      this.store.set(this.joinedKey(key), { ...j, shift: v } satisfies JoinedEntry);
    } else if (ms == null) this.store.remove(this.handShiftKey(key));
    else {
      this.store.set(this.handShiftKey(key), { at: this.now(), entry: String(r.id), ms: v });
    }
    this.rebuildShown();
  }
  private rebuildShown(): void {
    this.model = this.build(this.showing);
    this.markCurrent();
    this.applyCachedTr();
    this.onChange('lyrics');
  }
  /** The move to send to telnes.de with the song: the one set here for the entry shown, if any. */
  private shiftDraft(): { shift: SiteShift } | Record<string, never> {
    const r = this.showing;
    if (!this.key || !LyricsEngine.shiftable(r)) return {};
    const own = this.store.get<{ entry: string; ms: number }>(this.handShiftKey(this.key));
    // (An id telnes.de wouldn't take stays out: it would refuse the whole song for it.)
    return own && own.entry === String(r.id) && SHIFT_ENTRY.test(own.entry) ? { shift: { entry: own.entry, ms: own.ms } } : {};
  }

  /** The speakers named in this song's lyrics now, in order, and any set by hand before. */
  speakerNames(): string[] {
    const out: string[] = [], seen = new Set<string>();
    const add = (n: string) => { const k = norm(n); if (k && !seen.has(k)) { seen.add(k); out.push(n.trim()); } };
    for (const it of this.model.items) if (it.speaker) add(it.speaker);
    for (const v of Object.values(this.speakersFor(this.key) || {})) if (v && !PLACE.test(v)) add(v);
    return out;
  }
  /** Where these lines (model.items) were put by hand (an agent, see setSpeakers), or undefined. */
  placesSet(items: number[]): (string | undefined)[] {
    const set = this.speakersFor(this.key) || {}, m = this.model;
    const keys = speakerKeys(m.items.map((it) => ({ text: it.gap ? '' : it.text || '' })));
    return items.map((i) => { const v = keys[i] ? set[keys[i]] : undefined; return v != null && PLACE.test(v) ? v : undefined; });
  }

  /** Sets who sings these lines (model.items): a name, '' for no one in particular, or null for as the lyrics say. */
  setSpeaker(items: number[], name: string | null): boolean { return this.setSpeakers([{ items, name }]); }

  /** The same for several parts at once (later parts win). */
  setSpeakers(parts: { items: number[]; name: string | null }[]): boolean {
    const key = this.key, m = this.model;
    if (!key || m.kind !== 'synced' || !this.showing) return false;
    const keys = speakerKeys(m.items.map((it) => ({ text: it.gap ? '' : it.text || '' })));
    const set = { ...(this.speakersFor(key) || {}) };
    let any = false;
    for (const p of parts) {
      const who = p.name == null ? null : p.name.replace(/\s+/g, ' ').trim().slice(0, 40);
      for (const i of p.items) {
        const k = keys[i];
        if (!k) continue;
        if (who == null) delete set[k]; else set[k] = who;
        any = true;
      }
    }
    if (!any) return false;
    if (Object.keys(set).length) this.store.set(this.speakersKey(key), { at: this.now(), set });
    else this.store.remove(this.speakersKey(key));
    this.model = this.build(this.showing);
    this.markCurrent();
    this.applyCachedTr();
    this.onChange('lyrics');
    return true;
  }

  // ---------- music parts put by hand ----------
  // Where the lyrics show no instrumental break but the person does: after a line, or at the end of the
  // song. Kept for good per song, by line (see speakerKeys; MUSIC_END for the end), so it holds for
  // re-timed lyrics too.
  private musicKey(song: string) { return 'music:' + song; }
  private musicFor(song: string): Record<string, boolean> | null {
    const e = song ? this.store.get<{ at: number; set: Record<string, boolean> }>(this.musicKey(song)) : null;
    return e && e.set && typeof e.set === 'object' ? e.set : null;
  }
  /** Whether a music part was put by hand after this line (model.items index), or (item: 'end') at the end of the song. */
  musicPartSet(item: number | 'end'): boolean {
    const set = this.musicFor(this.key);
    if (!set) return false;
    if (item === 'end') return !!set[MUSIC_END];
    const k = speakerKeys(this.model.items.map((it) => ({ text: it.gap ? '' : it.text || '' })))[item];
    return !!k && !!set[k];
  }
  /** Puts a music part after this line (model.items index) or at the end of the song, or takes it away. */
  setMusicPart(item: number | 'end', on: boolean): boolean {
    const key = this.key, m = this.model;
    if (!key || m.kind !== 'synced' || !this.showing) return false;
    const k = item === 'end' ? MUSIC_END : speakerKeys(m.items.map((it) => ({ text: it.gap ? '' : it.text || '' })))[item];
    if (!k) return false;
    const set = { ...(this.musicFor(key) || {}) };
    if (on) set[k] = true; else delete set[k];
    if (Object.keys(set).length) this.store.set(this.musicKey(key), { at: this.now(), set });
    else this.store.remove(this.musicKey(key));
    this.model = this.build(this.showing);
    this.markCurrent();
    this.applyCachedTr();
    this.onChange('lyrics');
    return true;
  }

  // ---------- where a line's words in brackets go, set by hand ----------
  // They show on their own row under the line's other words: as the line is (the default), or on the
  // left or the right. Kept for good per song, by line (see speakerKeys).
  private bracketsKey(song: string) { return 'brackets:' + song; }
  private bracketSidesFor(song: string): Record<string, 'left' | 'right'> | null {
    const e = song ? this.store.get<{ at: number; set: Record<string, 'left' | 'right'> }>(this.bracketsKey(song)) : null;
    return e && e.set && typeof e.set === 'object' ? e.set : null;
  }
  /** Where these lines' (model.items) words in brackets were put: 'left', 'right', or undefined (as the line is). */
  bracketSides(items: number[]): ('left' | 'right' | undefined)[] {
    const set = this.bracketSidesFor(this.key) || {};
    const keys = speakerKeys(this.model.items.map((it) => ({ text: it.gap ? '' : it.text || '' })));
    return items.map((i) => { const v = keys[i] ? set[keys[i]] : undefined; return v === 'left' || v === 'right' ? v : undefined; });
  }
  /** Puts these lines' words in brackets on the left or the right under them, or (null) as the line is. */
  setBracketSide(items: number[], side: 'left' | 'right' | null): boolean {
    const key = this.key, m = this.model;
    if (!key || m.kind !== 'synced') return false;
    const keys = speakerKeys(m.items.map((it) => ({ text: it.gap ? '' : it.text || '' })));
    const set = { ...(this.bracketSidesFor(key) || {}) };
    let any = false;
    for (const i of items) {
      const k = keys[i];
      if (!k) continue;
      if (side == null) delete set[k]; else set[k] = side;
      any = true;
    }
    if (!any) return false;
    if (Object.keys(set).length) this.store.set(this.bracketsKey(key), { at: this.now(), set });
    else this.store.remove(this.bracketsKey(key));
    this.onChange('lyrics');
    return true;
  }

  /* ---------- adjusting a line's word timing by hand ---------- */
  // The timing made here that the lyrics shown have: over LRCLIB's lyrics (by the AI or by hand), or the
  // AI's of the person's own lyrics; with the lyrics it times.
  private adjustSource(): { base: LrcRecord; lines: OwnTiming['lines']; f?: OwnTiming; y?: YourWordsEntry } | null {
    const key = this.key, s = this.showing;
    if (!key || !s || this.timing || this.model.kind !== 'synced') return null;
    if (s.yourWords) {
      const y = this.yourWordsFor(key);
      return y && y.timed ? { base: this.yourRecord(y.text), lines: y.timed, y } : null;
    }
    if (!s.mine) return null;
    const e = this.store.get<OwnTimingEntry>(this.timingKey(key)), f = e ? parseTiming(e.file) : null, base = this.timingBase();
    if (!f || !base || f.lrclib !== Number(base.id) || f.lines.length !== textLines(base).length) return null;
    return { base, lines: f.lines, f };
  }
  /** A line shown (model.items) whose words were timed here: its words (as the lyrics have them) with
   *  when each starts and ends (null: not timed; an end null: it lasts until the next word), to adjust
   *  by hand. Null when it can't be. */
  lineTiming(item: number): { words: string[]; t: (number | null)[]; end: (number | null)[] } | null {
    const src = this.adjustSource(), q = src ? this.aiLinesOfItems()[item] : null;
    if (!src || q == null) return null;
    const l = src.lines[q], words = wordsOf(textLines(src.base)[q] || '');
    if (!l || l.length !== words.length || !l.some((w) => w.t != null)) return null;
    return { words, t: l.map((w) => w.t), end: l.map((w) => w.end) };
  }
  /** Keeps new times for a line's words (as lineTiming gives them: starts in order, each end after its
   *  start) and shows them. The timing stays the AI's, if it was: timing again with AI redoes the line. */
  setLineTiming(item: number, t: (number | null)[], end: (number | null)[]): boolean {
    const key = this.key, src = this.adjustSource(), q = src ? this.aiLinesOfItems()[item] : null;
    if (!src || q == null) return false;
    const old = src.lines[q];
    if (!old || t.length !== old.length || end.length !== old.length) return false;
    const r2 = (x: number | null | undefined) => (x == null ? null : Math.round(x * 100) / 100);
    let last = -Infinity;
    for (let j = 0; j < t.length; j++) {
      const a = r2(t[j]), b = r2(end[j]);
      if (a == null) continue;
      if (!Number.isFinite(a) || a < 0 || a < last || (b != null && !(b > a))) return false;
      last = a;
    }
    const lines = src.lines.slice();
    lines[q] = t.map((a, j) => ({ t: r2(a), end: a == null ? null : r2(end[j]) }));
    let r: LrcRecord | null;
    if (src.y) {
      const f: OwnTiming = { song: this.media.title, artist: this.media.artist, length: src.base.duration || 0, lrclib: 0, check: textCheck(textLines(src.base)), made: 'ai', lines };
      const applied = applyTiming(src.base, f);
      r = applied ? { ...applied, id: 'your-words', mine: undefined, yourWords: true } : null;
      if (r) this.store.set(this.yourKey(key), { at: this.now(), text: src.y.text, timed: lines, r, ...(src.y.guess ? { guess: src.y.guess } : {}), hand: [...new Set([...(src.y.hand || []), q])], ...copyOf(src.y) } satisfies YourWordsEntry);
    } else {
      const f: OwnTiming = { ...src.f!, lines, ...(src.f!.made === 'ai' ? { hand: [...(src.f!.hand || []), q] } : {}) };
      r = applyTiming(src.base, f);
      if (r) this.store.set(this.timingKey(key), { at: this.now(), file: formatTiming(f), r } satisfies OwnTimingEntry);
    }
    if (!r) return false;
    if (this.ownPick) this.store.remove(this.pickKey(key)); // (a pick of it from before would hide it)
    this.ownPick = false;
    this.reoffer();
    this.showing = r;
    this.model = this.build(r);
    this.markCurrent();
    this.applyCachedTr();
    this.onChange('lyrics');
    return true;
  }

  /** Forgets the words timed here for this song, and looks it up as usual. */
  deleteOwnTiming(): void {
    const asked = this.asked;
    if (!this.key || !asked) return;
    if (this.ownTimingMade(this.key) === 'ai') this.store.set(this.aiOffKey(this.key), { at: this.now() });
    this.store.remove(this.timingKey(this.key));
    this.forgetAiAsk(this.key);
    this.abort();
    this.picker.stop();
    this.dropChoices();
    this.showing = null;
    this.model = emptyModel('loading');
    this.onChange('lyrics');
    const ctl = this.ctl = new AbortController();
    void this.runLookup({ ...asked, key: this.key, ctl, attempt: 0 });
  }

  private pickKey(song: string) { return 'pick|' + song; }
  private ownPickFor(song: string): OwnPick | null {
    const p = song ? this.store.get<OwnPick>(this.pickKey(song)) : null;
    return p && p.r && typeof p.k === 'string' ? p : null;
  }

  // ---------- two sources' lyrics combined by the person (see join.ts, joinmenu.ts) ----------
  // Kept on their own ("joined:…"), and picked for the song: the sources' lyrics, and any words or timing made
  // here, stay as they are. telnes.de isn't sent them: it knows one source for a song (see SITE_SOURCES).
  private joinedKey(song: string) { return 'joined:' + song; }
  private joinedFor(song: string): JoinedEntry | null {
    const e = song ? this.store.get<JoinedEntry>(this.joinedKey(song)) : null;
    return e && e.r && e.r.joined && Array.isArray(e.r.joined.parts) ? e : null;
  }
  /** The combined lyrics kept for this song, or null. */
  joinedKept(): LrcRecord | null { return this.joinedFor(this.key)?.r ?? null; }
  /** The combined lyrics, when they're the ones shown. */
  joinedShown(): LrcRecord | null { return this.key && this.showing && this.showing.joined ? this.showing : null; }
  /** The sources' timed lyrics found for the song, best first, as each shows on its own: those that can be combined. */
  joinSides(): JoinSide[] {
    const o = this.offered;
    if (!o || o.key !== this.key) return [];
    return (this.choices || []).flatMap((c): JoinSide[] => {
      const r = o.recs.get(c.key);
      if (!r || c.doubt || !SITE_SOURCES.includes(c.source) || !hasSynced(r)) return [];
      const sh = this.handShiftOf(r), lines = shownLines(sh ? { ...r, shift: (r.shift || 0) + sh } : r, this.media);
      if (lines.filter((l) => l.text).length < 2) return [];
      const sent = r.sentTrs || (c.source === 'Better Lyrics' ? this.betterApi : c.source === 'lrc.red' ? this.lrcRed : null)?.savedTranslations(this.media);
      return [{ key: c.key, source: c.source, detail: c.detail, r: sent ? { ...r, sentTrs: sent } : r, lines, rank: rankOf(r), ...(sh ? { moved: true } : {}) }];
    });
  }
  /** Can two sources be combined for this song (cheap: asked for the menus)? */
  canJoin(): boolean {
    const o = this.offered;
    return !!o && o.key === this.key && !this.timing
      && (this.choices || []).filter((c) => !c.doubt && SITE_SOURCES.includes(c.source) && hasSynced(o.recs.get(c.key))).length > 1;
  }
  /** Which of the lyrics found is shown (its key among the choices). */
  shownKey(): string { return this.showing ? choiceKeyOf(this.showing) : ''; }
  /** Keeps these combined lyrics for the song, and shows them. */
  keepJoined(r: LrcRecord): boolean {
    const key = this.key, o = this.lastOffer;
    if (!key || !r.joined || !o || o.key !== key) return false;
    const pick = this.ownPickFor(key), before = pick ? (pick.r.joined ? this.joinedFor(key)?.before : pick.k) : undefined;
    const had = this.joinedFor(key), shift = (had && had.r.id === r.id && had.shift) || 0; // (the same two, joined elsewhere: still moved)
    this.store.set(this.joinedKey(key), { at: this.now(), r, ...(before ? { before } : {}), ...(shift ? { shift } : {}) } satisfies JoinedEntry);
    this.offerChoices(o.best, o.answers);
    this.choose(choiceKeyOf(r));
    return true;
  }
  /** Forgets them. If they were shown, the song goes back to what the person had picked before, or to "Automatic". */
  deleteJoined(): void {
    const key = this.key, asked = this.asked, e = this.joinedFor(key), shown = !!this.joinedShown(), o = this.lastOffer;
    if (!key || !asked || !e) return;
    this.store.remove(this.joinedKey(key));
    if (this.ownPickFor(key)?.r.joined) this.store.remove(this.pickKey(key));
    if (!shown) { this.reoffer(); return; }
    if (o && o.key === key && !this.gathering) {
      this.offerChoices(o.best, o.answers);
      const was = e.before && this.offered!.recs.has(e.before) ? e.before : 'auto';
      if (was !== 'auto' || this.offered!.auto) { this.choose(was); return; }
    }
    // (The sources haven't all answered yet: looked up as usual.)
    this.abort();
    this.picker.stop();
    this.dropChoices();
    this.ownPick = false;
    this.showing = null;
    this.model = emptyModel('loading');
    this.onChange('lyrics');
    const ctl = this.ctl = new AbortController();
    void this.runLookup({ ...asked, key, ctl, attempt: 0 });
  }

  private dropChoices() {
    const had = !!this.choices || this.gathering;
    this.choices = null; this.offered = null; this.gathering = false; this.lastOffer = null;
    if (had) this.onChange('choices');
  }

  // Every answer the sources gave, best first as LYRICS_PRIORITY ranks them, plus the line timing of
  // an upload timed by word (LRCLIB's word timing is sometimes off where its line timing isn't), and
  // LRCLIB's other uploads of the song. Labelled by source and timing only.
  private offerChoices(best: LrcRecord | null, answers: [string, LrcRecord | null | undefined][]) {
    const key = this.key;
    this.lastOffer = { key, best, answers };
    // The person's own come first: their lyrics, their timing, the words the AI wrote.
    const y = this.yourWordsFor(key), mine = y ? null : this.ownTimingFor(key), w = this.aiWrittenFor(key);
    const auto = (y && y.r) || mine || best || (w && w.r) || null;
    const both = this.joinedFor(key);
    answers = [['Your lyrics', y ? y.r : null], ['Your timing', mine], ['The AI’s words', w ? w.r : null], ...(both ? [[joinedName(both.r), both.r] as [string, LrcRecord]] : []), ...answers];
    const recs = new Map<string, LrcRecord>(), list: LyricsChoice[] = [];
    // (LRCLIB uploads sharing few words with every curated source: "Anyway", Baby Lasagna, 2026-12-10.)
    const curated = answers.filter(([s, r]) => s !== 'LRCLIB' && !s.startsWith('Your') && !s.startsWith('The AI') && !r?.joined).map(([, r]) => r);
    const add = (r: LrcRecord | null | undefined, source: string, extra = '') => {
      if (!r || !hasAny(r) || list.length >= OFFER_MAX) return;
      const key = choiceKeyOf(r);
      if (recs.has(key)) return;
      const few = r.unison && !r.unison.api && r.unison.confidence === 'low' ? 'few votes so far' : '';
      const doubt = source === 'LRCLIB' && otherSongsWords(r, curated);
      recs.set(key, r);
      list.push({ key, source, detail: [doubt ? 'probably a different song' : '', timingText(r), extra, few].filter(Boolean).join(' · '), length: lengthText(r.duration), current: false, doubt });
    };
    const withLines = (r: LrcRecord | null | undefined, source: string, extra = '') => {
      add(r, source, extra);
      if (r && hasWordTiming(r) && r.syncedLyrics) add(asLineTimed(r), source, extra || 'same upload');
    };
    for (const [source, r] of answers) {
      if (source !== 'LRCLIB') { add(r, source, source === 'Your lyrics' && y && y.from ? 'from ' + y.from.name : ''); continue; }
      withLines(r, source);
      for (const x of (r && r.alts) || []) withLines(x, source, 'another upload');
    }
    const rank = (r: LrcRecord | undefined) => (r && (r.mine || r.yourWords) ? -1 : r && r.joined ? -0.5 : rankOf(r));
    list.sort((x, y) => rank(recs.get(x.key)) - rank(recs.get(y.key)) || 0);
    this.offered = { key: this.key, auto, recs };
    this.choices = list.length ? [{ key: 'auto', source: 'Automatic', detail: auto ? sourceOf(auto) + ', ' + timingText(auto) : 'none found', length: '', current: false }, ...list] : null;
    this.markCurrent();
  }
  // The person's own lyrics or timing changed: the same answers, offered again (once the lyrics shown are set).
  private reoffer() {
    const key = this.key;
    queueMicrotask(() => {
      const o = this.lastOffer;
      if (!o || o.key !== key || this.key !== key) return;
      this.offerChoices(o.best, o.answers);
      this.onChange('choices');
    });
  }
  private markCurrent() {
    if (!this.choices) return;
    const k = this.ownPick && this.showing ? choiceKeyOf(this.showing) : 'auto';
    for (const c of this.choices) c.current = c.key === k;
  }

  /** Shows these lyrics (a key of choices), and keeps them for this song; "auto" goes back to the ranking. */
  choose(key: string): void {
    const o = this.offered, asked = this.asked;
    if (!o || o.key !== this.key || !asked) return;
    const r = key === 'auto' ? o.auto : o.recs.get(key);
    if (key !== 'auto' && !r) return;
    this.picker.stop();
    if (key === 'auto') {
      this.store.remove(this.pickKey(this.key));
      this.ownPick = false;
    } else {
      const { alts: _alts, picked: _picked, ...keep } = r!;
      this.store.set(this.pickKey(this.key), { at: this.now(), r: keep, k: key } satisfies OwnPick);
      this.ownPick = true;
    }
    this.showing = r || null;
    this.model = this.build(r || null);
    if (!this.ownPick && this.model.kind === 'synced' && r) this.picker.start(r, cacheKeyOf(asked.artist, asked.title));
    this.markCurrent();
    this.applyCachedTr();
    this.onChange('lyrics');
    this.onChange('choices');
  }

  /** Lyrics whose timing was fitted here from another version: shown as unsynced lines for this play instead. */
  unsync(): void {
    const m = this.model;
    if (m.kind !== 'synced') return;
    const plain = m.items.filter((it) => !it.gap && it.text).map((it: TextItem) => ({ text: it.text as string, tr: it.tr, aiTr: it.aiTr, aiOver: it.aiOver }));
    if (!plain.length) return;
    this.picker.stop();
    this.model = { ...emptyModel('plain'), plain, source: m.source, trackId: m.trackId, matchDuration: m.matchDuration };
    const lender = this.lentFrom.get(m);
    if (lender) this.lentFrom.set(this.model, lender);
    this.onChange('lyrics');
  }

  /* ---------- lookup ---------- */

  private abort() {
    if (this.ctl) this.ctl.abort();
    if (this.timer) clearTimeout(this.timer);
    this.timer = 0;
  }

  private endTrack() {
    this.abort();
    this.cancelPrep();
    this.picker.stop();
    this.dropChoices();
    this.ownPick = false;
    this.stopTiming();
    this.key = '';
    Object.assign(this.media, { title: '', artist: '', album: '', duration: 0 });
    this.model = emptyModel(null);
    this.clock.setPlaying(false, this.perfNow());
    this.onChange('track');
    this.onChange('lyrics');
  }

  // The song's length arrived after its lyrics were chosen (found instantly from the cache, or the
  // host was slow to say). If they're from an upload of a different length, look once more:
  // with the length known, the right upload is usually there.
  private durationKnown() {
    const m = this.model;
    if (!this.key || !this.asked || m.kind !== 'synced' || this.recheckKey === this.key || this.ownPick || m.mine || this.showing?.yourWords) return;
    if (!(this.media.duration > 0) || (!this.finder.lengthOff(m.matchDuration) && !(m.timingEnd > this.media.duration + 2))) return;
    const c = this.store.get<CacheEntry>(cacheKeyOf(this.asked.artist, this.asked.title));
    if (c && c.durFor && Math.abs(c.durFor - this.media.duration) <= 2) return; // already looked with this length
    this.recheckKey = this.key;
    this.abort();
    const ctl = this.ctl = new AbortController();
    void this.runLookup({ ...this.asked, key: this.key, ctl, attempt: 0, recheck: true });
  }

  // (offer: "Search again", which offers every answer to choose from once all have come.)
  private async runLookup(job: { title: string; artist: string; key: string; ctl: AbortController; attempt: number; recheck?: boolean; offer?: boolean }): Promise<void> {
    const { title, artist, key, ctl } = job;
    let failed = false;
    try {
      // Lyrics the person picked for this song are shown without asking anyone (unless searching
      // again, when they stay shown while the others are gathered).
      let own = job.recheck ? null : this.ownPickFor(key);
      // A pick of words timed here, or of the person's lyrics, shows them as they are now: timed again,
      // or (deleted) not picked any more.
      if (own && (own.r.mine || own.r.yourWords || own.r.aiWritten)) {
        const now = own.r.mine ? this.ownTimingFor(key) : own.r.aiWritten ? this.aiWrittenFor(key)?.r ?? null : this.yourWordsFor(key)?.r ?? null;
        own = now ? { ...own, r: now } : null;
        if (!own) this.store.remove(this.pickKey(key));
      }
      if (own) { own.at = this.now(); this.store.set(this.pickKey(key), own); }
      // Then lyrics the person gave, then words timed here: shown before any source's.
      const yours = job.recheck || own ? null : this.yourWordsFor(key);
      const mine = job.recheck || yours ? null : this.ownTimingFor(key);
      // (By hand or by the AI: "Search again" still offers every source's.)
      const fixed = own ? own.r : yours ? yours.r : mine;
      // (Lyrics shown without asking: the sources are still asked, quietly, for the lyrics to choose from.)
      if (fixed && !job.offer && !job.recheck) void this.allSources({ title, artist, key, ctl, only: true }).catch(() => null);
      const r = fixed && !job.offer ? fixed : await this.allSources({ title, artist, key, ctl });
      if (ctl.signal.aborted || this.key !== key) return;
      // Looked again with the song's length known: only switch if that found a different upload.
      if (job.recheck && (!r || !hasSynced(r) || (r.id === this.model.trackId && (r.shift || 0) === (this.model.shift || 0)))) return;
      // No source has lyrics for it: words the AI wrote for it, if it did.
      const none = !own && !yours && !job.offer && (!r || (!textLines(r).length && !hasSynced(r)));
      const written = none ? this.aiWrittenFor(key) : null;
      const shown = fixed || (written ? written.r : null) || r;
      this.ownPick = !!own;
      this.showing = shown;
      this.model = this.build(shown);
      this.markCurrent();
      // (Words timed here shown: the upload they were timed on is fetched now, for timing them again.)
      if (shown && shown.mine) void this.fetchTimedUpload().then(() => { if (this.key === key) this.onChange('timing'); });
      if (this.model.kind === 'synced' && !fixed && !shown!.mine && !shown!.aiWritten && !shown!.yourWords) this.picker.start(shown, cacheKeyOf(artist, title));
      else this.picker.stop();
    } catch (err) {
      if (ctl.signal.aborted || this.key !== key) return;
      console.warn('Lyrics lookup failed', err);
      if (job.recheck) return; // keep the lyrics we already show
      failed = true;
      this.model = emptyModel('error');
      const wait = Math.max(RETRY_AFTER[Math.min(job.attempt, RETRY_AFTER.length - 1)] * 1000, this.lrclib.pauseUntil - this.now());
      job.attempt++;
      this.timer = setTimeout(() => { if (this.key === key && !ctl.signal.aborted) void this.runLookup(job); }, wait);
      (this.timer as { unref?: () => void }).unref?.();
    }
    if (failed && job.attempt > 1) return; // still waiting: nothing new to draw
    this.applyCachedTr();
    this.onChange('lyrics');
    this.followTranslation();
    if (!job.recheck && this.model.kind === 'synced') this.durationKnown(); // the length may have arrived meanwhile
  }

  // The source the person marked t✓ for this song ("looked at, the best source chosen"), when it's one that can be asked.
  private checkedSource(key: string): string | null {
    const r = this.store.get<SongReview>('review:' + key);
    return r && r.v === 2 && SITE_SOURCES.includes(r.source) ? r.source : null;
  }

  // Every song is asked of Unison, the Better Lyrics API, lrc.red, AMLL and LRCLIB at the same time, and
  // LYRICS_PRIORITY says which is shown. An answer no source still to answer could beat shows at
  // once (LRCLIB's lookup still finishes, and is saved). Once LRCLIB has answered, the others get a
  // moment; if one takes longer, its lyrics replace those shown only if they rank higher.
  // A song marked t✓ shows the source it was marked for, whatever the ranking says, as long as that source has
  // it ("California Dreamin'", marked for AMLL, came up with Better Lyrics once the pick was gone, 2026-12-24).
  // Each answer goes into the lyrics to choose from as it comes (only: just that, for lyrics shown without asking).
  private async allSources(job: { title: string; artist: string; key: string; ctl: AbortController; only?: boolean }): Promise<LrcRecord | null> {
    const { title, artist, key, ctl } = job, signal = ctl.signal;
    // (undefined: not heard from yet)
    let u: LrcRecord | null | undefined, a: LrcRecord | null | undefined, d: LrcRecord | null | undefined, h: LrcRecord | null | undefined, l: LrcRecord | null | undefined;
    let failed = false, failure: unknown = null;
    const fromUnison = this.unison.find(this.media, signal).then((r) => (u = r));
    const fromApi = this.betterApi.find(this.media, signal).then((r) => (a = r));
    const fromRed = this.lrcRed.find(this.media, signal).then((r) => (d = r));
    const fromAmll = this.amll.find(this.media, signal).then((r) => (h = r));
    // (LRCLIB's search can miss the upload this song's timing here was made on, as for a video's title,
    // "Marko KOFS - MILION (Official Music Video)" for MILION, 2026-12-11: that upload is then fetched by its
    // id, so it's among the lyrics found, as the timing says.)
    const timedId = this.key === key ? this.ownTimingUpload() : 0;
    const fromLrclib = this.finder.lookup({ title, artist, album: this.media.album }, signal).catch((e) => { failed = true; failure = e; return null; })
      .then(async (r) => (l = !r && !failed && timedId > 0 ? await this.uploadById(timedId, signal) : r));
    // (Its translation goes under the lyrics shown, whoever's they are, also when it answers after them.)
    if (this.key === key) {
      const lent = { key, lines: {} as Partial<Record<Lender, () => Line[]>>, heard: Promise.resolve() as Promise<unknown> };
      const has = (name: Lender, lines: () => Line[]) => {
        if (signal.aborted || this.lent !== lent) return;
        lent.lines[name] = lines;
        if (this.lend(this.model)) this.onChange('translation');
      };
      const sent = (name: Lender, answer: Promise<LrcRecord | null>, from: BetterLyricsApi | LrcRed) => answer.then(async (r) => {
        const all = r && !signal.aborted ? r.sentTrs || await from.translations(this.media, signal) : null;
        // (Read each time: the language can be changed while the song plays.)
        if (r && all) has(name, () => { const trs = this.sentInto(all); return trs ? timedLines(r).map((x) => ({ ...x, tr: trs[norm(x.text)] || '' })) : []; });
      });
      lent.heard = Promise.allSettled([
        fromLrclib.then((r) => { const lines = r ? translatedLines(r) : []; if (translatedToEnglish(lines)) has('LRCLIB', () => lines); }),
        sent('Better Lyrics', fromApi, this.betterApi), sent('lrc.red', fromRed, this.lrcRed),
      ]);
      this.lent = lent;
      const reads = (answer: Promise<LrcRecord | null>, from: BetterLyricsApi | LrcRed | Amll) => answer
        .then(async (r) => { if (r && !signal.aborted) this.gotReads(key, r.sentReads || await from.readings(this.media, signal)); }).catch(() => null);
      this.readsHeard = { key, done: Promise.allSettled([reads(fromApi, this.betterApi), reads(fromRed, this.lrcRed), reads(fromAmll, this.amll),
        fromUnison.then((r) => this.gotReads(key, r?.sentReads))]) };
    }
    const dur = () => this.media.duration;
    const curated = () => chooseLyrics(chooseLyrics(chooseLyrics(u, a, dur()), d, dur()), h, dur());
    // (Read each time: it can be marked while the sources still answer.)
    const marked = () => this.checkedSource(key);
    const liked = () => (marked() && [u, a, d, h, l].find((r) => r && sourceOf(r) === marked() && !r.unison?.guest
      && chooseLyrics(r, null, dur()) && !(r === l && otherSongsWords(r, [u, a, d, h])))) || null;
    const best = () => { const b = liked() || chooseLyrics(curated(), l, dur()); return b !== liked() && otherSongsWords(b, [u, a, d, h]) ? curated() || b : b; };
    const all = [fromUnison, fromApi, fromRed, fromAmll, fromLrclib];
    const offer = () => {
      if (signal.aborted || this.key !== key) return;
      this.offerChoices(best(), [['Unison', u], ['Better Lyrics', a], ['lrc.red', d], ['AMLL TTML DB', h], ['LRCLIB', l]]);
      this.onChange('choices');
    };
    this.gathering = true;
    this.onChange('choices');
    for (const heard of all) void heard.then(offer, () => {});
    void Promise.allSettled(all).then(() => { if (signal.aborted || this.key !== key) return; this.gathering = false; offer(); });
    const replaceIfBetter = (late: LrcRecord | null) => {
      if (signal.aborted || this.key !== key || this.ownPick || (this.showing && (this.showing.mine || this.showing.yourWords || this.showing.aiWritten)) || !late || job.only) return;
      if (late !== liked()) {
        if (this.showing && sourceOf(this.showing) === marked()) return;
        // (A late source also replaces LRCLIB lyrics that turn out to be another song's.)
        if (chooseLyrics(late, this.showing, dur()) !== late && !otherSongsWords(this.showing, [late])) return;
      }
      this.showing = late;
      this.picker.stop();
      this.model = this.build(late);
      this.applyCachedTr();
      this.onChange('lyrics');
    };
    // AMLL can only tell versions apart by the song's length. A song that waits (after a restart) has none
    // until it plays, and AMLL's list can fail to load: it's asked once more when that can have changed.
    void fromAmll.then((r) => {
      const why = r || signal.aborted ? null : this.amll.unanswered(this.media);
      const again = () => {
        if (signal.aborted || this.key !== key) return;
        void this.amll.find(this.media, signal).then((late) => { if (!late) return; h = late; offer(); replaceIfBetter(late); });
      };
      if (why === 'length') { if (this.media.duration > 0) again(); else this.lengthWaits.push(again); }
      else if (why === 'again') (setTimeout(again, AMLL_AGAIN_MS) as { unref?: () => void }).unref?.();
    });
    if (job.only) return null;
    await new Promise<void>((resolve) => {
      let grace: ReturnType<typeof setTimeout> | 0 = 0;
      const check = () => {
        const couldBeat = Math.min(u === undefined ? 0 : Infinity, a === undefined ? FIRST_API : Infinity,
          d === undefined ? FIRST_LRCRED : Infinity, h === undefined ? FIRST_AMLL : Infinity, l === undefined ? FIRST_LRCLIB : Infinity);
        const b = best(), heard: Record<string, unknown> = { Unison: u, 'Better Lyrics': a, 'lrc.red': d, 'AMLL TTML DB': h, LRCLIB: l };
        const checked = marked(), toCome = !!checked && heard[checked] === undefined; // (the marked source hasn't answered yet: it gets the same moment)
        if (liked() || (!toCome && (couldBeat === Infinity || (b && rankOf(b) < couldBeat)))) { if (grace) clearTimeout(grace); resolve(); }
        else if ((l !== undefined || (toCome && b)) && !grace) grace = setTimeout(resolve, UNISON_GRACE_MS);
      };
      for (const heard of [fromUnison, fromApi, fromRed, fromAmll, fromLrclib]) void heard.then(check);
    });
    if (u === undefined) void fromUnison.then(replaceIfBetter);
    if (a === undefined) void fromApi.then(replaceIfBetter);
    if (d === undefined) void fromRed.then(replaceIfBetter);
    if (h === undefined) void fromAmll.then(replaceIfBetter);
    if (l === undefined && marked() === 'LRCLIB') void fromLrclib.then(replaceIfBetter);
    const chosen = best();
    if (failed && !chosen) throw failure;
    return chosen;
  }

  /* ---------- translations ---------- */

  private textItems(): TextItem[] { return textItemsOf(this.model); }
  hasBuiltinTr(): boolean { return this.textItems().some((it) => useful(it.text, it.tr)); }
  hasAiTr(): boolean { return this.textItems().some((it) => useful(it.text, it.aiTr)); }
  /** The translation to show under a line, if it has one worth showing. */
  trOf(it: TextItem): string { return it.aiOver ? useful(it.text, it.aiTr) : useful(it.text, it.tr) || useful(it.text, it.aiTr); }
  /** Are translations shown (when there are any)? */
  trShown(): boolean {
    if (this.tr.key === this.key && this.tr.on !== null) return this.tr.on;
    return this.trFollow || this.options.showTranslations;
  }
  get translating(): boolean { return this.asking.has(this.key); }
  /** Is there something to translate with (a translation in the lyrics or saved, or an AI key)? */
  canTranslate(): boolean {
    const k = this.model.kind;
    return (k === 'synced' || k === 'plain') && (this.hasBuiltinTr() || this.hasAiTr() || this.gemini.enabled || this.hasSavedTr());
  }
  private hasSavedTr(): boolean { const map = this.savedTr(); return !!map && Object.keys(map.t).length > 0; }
  /** Is a translation on screen now? */
  translationVisible(): boolean { return this.trShown() && (this.hasBuiltinTr() || this.hasAiTr()); }

  // Where the translation someone wrote is from: lent to these lyrics, or in them.
  private writtenBy(): string { return this.lentFrom.get(this.model) || (this.showing && this.showing.joined ? this.showing.joined.parts.filter((p) => p.tr).map((p) => p.source).join(' + ') : '') || (this.showing && !this.showing.mine ? sourceOf(this.showing) : 'LRCLIB'); }
  /** Whose translation is on screen: a source's name, the AI's, or both when the AI filled in lines (null: none is). */
  translationFrom(): { source: string; ai: string } | null {
    if (!this.translationVisible()) return null;
    let source = '', ai = '';
    for (const it of this.textItems()) {
      const shown = this.trOf(it);
      if (!shown) continue;
      if (it.aiOver || !useful(it.text, it.tr)) ai = this.savedTr()?.by || 'AI';
      else source = this.writtenBy();
      if (source && ai) break;
    }
    return source || ai ? { source, ai } : null;
  }

  private trCacheKey(key = this.key) { return 'tr:' + norm(this.options.translateTo || 'English') + ':' + key; }
  // Translations saved by an earlier version (see TR_VERSION) are asked for again.
  private savedTr(key = this.key) {
    const map = this.store.get<SavedTr>(this.trCacheKey(key));
    return map && ((map.v || 0) >= OLDEST_TR || map.same) && map.t ? map : null; // (a song that needed none has nothing wrong saved)
  }

  // Translations fetched earlier for this song come back without asking Gemini again.
  private applyCachedTr() {
    if (!this.key || this.hasAiTr() || !this.trShown()) return;
    const map = this.savedTr();
    if (!map) return;
    const { missing, olderMissed } = this.putSaved(map);
    // The lyrics changed to another upload with different lines while translations are on:
    // translate the new lines too (once), instead of quietly dropping the translation.
    // So is a song translated before version 7 that missed a line plainly in another language.
    if (((this.tr.key === this.key && this.tr.on) || olderMissed) && missing > 0 && this.trFill !== this.model && this.gemini.enabled && !this.translating) {
      this.trFill = this.model;
      const song = this.key;
      void this.aiTranslate(true).then((ok) => { if (ok && this.key === song) this.onChange('translation'); }, () => {});
    }
  }

  // Puts a saved translation on the lines shown: the ones with none in the lyrics, or every line once
  // the AI was asked again. Says how many of those it has nothing for.
  private putSaved(map: SavedTr): { missing: number; olderMissed: boolean } {
    let found = 0, missing = 0, olderMissed = false;
    const lang = this.options.translateTo || 'English', names = `${this.media.title} ${this.media.artist}`;
    const items = this.textItems();
    for (const it of items) {
      if (!it.text || (!map.over && useful(it.text, it.tr))) continue;
      const x = trFor(it.text, map, lineLike);
      if (x) { it.aiTr = x; found++; }
      else { missing++; if ((map.v || 0) < 7 && !map.same && plainlyNotIn(lang, it.text, names)) olderMissed = true; }
    }
    // (Lines it doesn't know at all, another upload's: the lyrics' own translation stays.)
    for (const it of items) it.aiOver = !!map.over && found > 0;
    return { missing, olderMissed };
  }

  // Asks Gemini for the lines with no translation yet and saves the answer. `ahead`: for a song that
  // isn't playing yet, so nothing is said about it. `again`: every line anew, whatever is saved, and
  // the answer takes the saved one's place (nothing is touched when there's none).
  private async askTr(key: string, items: TextItem[], song: { title: string; artist: string }, quiet: boolean, ahead = true, again = false): Promise<SavedTr | null> {
    const lang = this.options.translateTo || 'English';
    const ck = this.trCacheKey(key), saved = this.savedTr(key);
    const over = again || !!(saved && saved.over);
    const all = [...new Set(items.filter((it) => it.text && (over || !useful(it.text, it.tr))).map((it) => it.text as string))];
    if (!all.length) return null;
    // Gemini already said this song needs none, so it isn't asked again (unless the person does).
    if (!again && saved && saved.same) { if (!quiet) this.onNotice(`Already in ${lang}`); return null; }
    const lines = !again && saved ? all.filter((l) => !trFor(l, saved, lineLike)) : all;
    if (!lines.length) return saved;
    const out = await this.gemini.translate(lines, lang, song, all, items.filter((it) => it.text).map((it) => it.text as string));
    if ('problem' in out) { if (!ahead) this.onNotice(out.problem); return null; }
    // Even a single line in another language is translated (the rest stays as it is).
    if (!Object.keys(out.t).length) {
      const same = norm(out.language).split(' ').includes(norm(lang).split(' ')[0]);
      if (same && !saved) this.store.set(ck, { t: {}, at: this.now(), language: out.language, v: TR_VERSION, same: true });
      // Asked again and nothing new: the older translation counts as asked, so it isn't asked every play.
      const older = again ? null : this.savedTr(key); // (read again, as below)
      if (older && (older.v || 0) < TR_VERSION) this.store.set(ck, { ...older, v: TR_VERSION });
      if (!quiet) this.onNotice(same ? `Already in ${lang}` : `Gemini couldn’t translate this ${out.language ? out.language + ' ' : ''}song`);
      return null;
    }
    // (Read again: the song may have been translated anew while this was being asked.)
    const now = again ? null : this.savedTr(key);
    const by = now && Object.keys(now.t).length && now.by !== out.by ? '' : out.by;
    const merged = { t: { ...out.t, ...(now ? now.t : {}) }, at: this.now(), language: out.language, v: TR_VERSION, over: again || !!(now && now.over), by };
    this.store.set(ck, merged); // only real translations are kept (never the key)
    return merged;
  }

  // The song's name as it is now: the answer may come after another song has started.
  private songNames(): { title: string; artist: string } { return { title: this.media.title, artist: this.media.artist }; }

  private async aiTranslate(quiet: boolean): Promise<boolean> {
    const song = this.key, lang = this.options.translateTo;
    const map = await this.askTr(song, this.textItems(), this.songNames(), quiet, false);
    if (this.key !== song) return false;
    if (this.options.translateTo !== lang) return this.hasBuiltinTr() || this.hasAiTr() || this.aiTranslate(quiet); // (another language was picked meanwhile)
    if (!map) return false;
    this.putSaved(map);
    return this.hasAiTr();
  }

  // Translate stays on: a song with no translation yet gets one when its lyrics arrive. If it was
  // already being fetched ahead of time, that's waited for rather than asked twice.
  private followTranslation() {
    if (!this.trFollow || !this.gemini.enabled || this.translating || !this.key) return;
    if (this.hasBuiltinTr() || this.hasAiTr() || !this.textItems().length) return;
    const song = this.key;
    this.tr = { key: song, on: true };
    this.asking.add(song);
    this.onChange('status');
    const ahead = this.trAhead && this.trAhead.key === song ? this.trAhead.done : Promise.resolve();
    void ahead.then(() => this.lentHeard()).then(() => (this.key === song ? this.hasBuiltinTr() || this.aiTranslate(true) : false)).catch(() => false).then((ok) => {
      this.asking.delete(song);
      if (this.key !== song) return;
      this.onChange(ok ? 'translation' : 'status');
    });
  }

  /** Show the translation (asking Gemini when there's none yet), or hide it. */
  async toggleTranslation(): Promise<void> {
    if (this.translating || !this.key) return;
    const song = this.key;
    const showing = this.translationVisible();
    this.tr.key = song;
    if (showing) { this.tr.on = false; this.trFollow = false; this.onChange('translation'); return; }
    // A saved one is shown as it is: it isn't in the lines yet if translations were off.
    const was = this.tr.on;
    this.tr.on = true;
    this.applyCachedTr();
    if (!this.hasBuiltinTr() && !this.hasAiTr()) {
      this.tr.on = was;
      if (!this.gemini.enabled) return;
      this.trFollow = true;
      this.asking.add(song); this.onChange('status');
      let ok = false;
      try {
        await this.lentHeard();
        ok = this.key === song && (this.hasBuiltinTr() || await this.aiTranslate(false));
      } catch (e) { console.warn('Translation failed', e); this.onNotice('Translation failed'); }
      this.asking.delete(song);
      if (this.key !== song || !ok) { this.onChange('status'); return; }
    }
    this.tr = { key: song, on: true };
    this.trFollow = true;
    this.onChange('translation');
  }

  /** "Translate again": asks the AI anew, and its answer takes the saved translation's place. Until it
   *  comes, and if none does, what's on screen stays. */
  async retranslate(): Promise<void> {
    if (this.translating || !this.key) return;
    if (!this.gemini.enabled) { this.onNotice('Add an AI key in Settings to translate lyrics.'); return; }
    const song = this.key, lang = this.options.translateTo;
    this.asking.add(song); this.onChange('status');
    let map: SavedTr | null = null;
    try { map = await this.askTr(song, this.textItems(), this.songNames(), false, false, true); }
    catch (e) { console.warn('Translation failed', e); this.onNotice('Translation failed'); }
    this.asking.delete(song);
    if (this.key !== song || !map || this.options.translateTo !== lang) { this.onChange('status'); return; }
    for (const it of this.textItems()) delete it.aiTr; // (no line keeps the old one's)
    this.putSaved(map);
    this.tr = { key: song, on: true };
    this.onChange('translation');
    this.onNotice('Translated again');
  }

  /** Back to the translation that came with the lyrics, after the AI was asked again. */
  useOwnTranslation(): void {
    if (!this.key || !this.hasBuiltinTr()) return;
    // (None saved: the language to translate into was changed since.)
    const map = this.savedTr();
    if (map) this.store.set(this.trCacheKey(), { ...map, over: false });
    for (const it of this.textItems()) it.aiOver = false;
    this.tr = { key: this.key, on: true };
    this.onChange('translation');
  }

  /** What the Translate button's menu offers now. Nothing while a translation is on its way. */
  trChoices(): TrChoice[] {
    if (!this.key || this.translating || !this.canTranslate()) return [];
    const list: TrChoice[] = [this.translationVisible() ? { id: 'hide', label: 'Show the original' } : { id: 'show', label: 'Show translation' }];
    // (Also when the AI said it needs none: it can be wrong.)
    // (With a translation someone wrote on the lines, the AI hasn't been asked yet: not "again".)
    const written = this.hasBuiltinTr(), over = this.textItems().some((it) => it.aiOver);
    if (written || this.hasAiTr() || this.savedTr()) list.push({ id: 'again', label: written && !over ? 'Translate with AI instead' : 'Translate again' });
    if (written && over) list.push({ id: 'own', label: 'Use the translation from ' + this.writtenBy() });
    return list;
  }

  chooseTr(id: TrChoice['id']): void {
    if (id === 'again') void this.retranslate();
    else if (id === 'own') this.useOwnTranslation();
    else if ((id === 'hide') === this.translationVisible()) void this.toggleTranslation();
  }

  /* ---------- notes on the AI's timing, read by Gemini ---------- */

  /** Gemini reads the person's notes on the AI's timing (each about some lines shown, by model.items, or
   *  the whole song when none), with the marks they gave: which lines to time again and for what (the
   *  marks it keeps and adds), who sings which lines, and what it understood. Nothing changes here. */
  async readTimingNotes(marks: { item: number; fix: string[] }[], notes: { items: number[]; text: string }[]): Promise<
    { fixes: { item: number; fix: string[]; word?: number; start?: number }[]; speakers: { items: number[]; name: string }[]; summary: string; unread: number[] } | { problem: string }> {
    const key = this.key, items = this.model.items;
    if (!key || this.model.kind !== 'synced') return { problem: 'No lyrics shown' };
    if (!this.gemini.enabled) return { problem: 'No AI key' };
    const of = this.aiLinesOfItems(), markOf = new Map(marks.map((m) => [m.item, m.fix.filter((f) => FIXES.includes(f))]));
    // The lines as shown, numbered from 1, a music break between parts.
    const nums: number[] = [], numOf = new Map<number, number>(), rows: string[] = [];
    const clock = (t: number) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
    items.forEach((it, i) => {
      if (it.gap || !it.text) { if (rows.length && rows[rows.length - 1] !== '(music)') rows.push('(music)'); return; }
      nums.push(i);
      numOf.set(i, nums.length);
      const fx = markOf.get(i);
      rows.push(`${nums.length}. ${clock(it.t)} ${it.speaker ? '[' + it.speaker + '] ' : ''}${it.text}${of[i] == null ? ' (not timed by the AI)' : ''}${fx && fx.length ? ' (marked: ' + fx.join(', ') + ')' : ''}`);
    });
    const about = notes.filter((n) => n.text.trim()).map((n) => {
      const ls = n.items.map((i) => numOf.get(i)).filter((x): x is number => x != null);
      return (ls.length ? 'About line' + (ls.length > 1 ? 's ' : ' ') + ls.join(', ') : 'About the whole song') + ': ' + JSON.stringify(n.text.trim().slice(0, 400));
    });
    if (!about.length) return { problem: 'No notes' };
    let timer: ReturnType<typeof setTimeout> | 0 = 0;
    const late = new Promise<{ problem: string }>((resolve) => { timer = setTimeout(() => resolve({ problem: 'The AI didn’t answer' }), NOTES_LIMIT_MS); });
    const out = await Promise.race([this.gemini.readNotes(rows, about, this.media), late]);
    if (timer) clearTimeout(timer);
    if ('problem' in out) return out;
    if (this.key !== key || this.model.items !== items) return { problem: 'The lyrics changed meanwhile' };
    // Only line numbers shown, fixes the AI knows for lines it timed, parts that run forwards.
    const d = out.data, item = (n: unknown) => { const k = Math.round(Number(n)); return k >= 1 && k <= nums.length ? nums[k - 1] : -1; };
    // One entry per word named (a note can be about several words of a line, each its own way), and one
    // for the line itself.
    const fixes = new Map<string, { item: number; fix: string[]; word?: number; start?: number }>();
    // A time a note gives ("2:08", "2:08.5"): where that starts, in the song.
    const timeOf = (s: unknown) => { const m = String(s ?? '').trim().match(/^(\d{1,2}):([0-5]?\d(?:\.\d+)?)$/); const t = m ? Number(m[1]) * 60 + Number(m[2]) : NaN; return Number.isFinite(t) ? Math.round(t * 100) / 100 : undefined; };
    // Only when a note gives one: Gemini sees the lines' starts to the second only, and a time it made up
    // for "the brackets start too late" (none in the note) went over the fix, the words moving to it, later
    // than they were (Say My Name, 2026-12-03).
    const noteTimes = notes.some((n) => /\d:[0-5]\d/.test(n.text));
    // ...and with no other fix, it says which way: earlier ("late": shown after it's sung) or later.
    const way = (fx: string[], start: number | undefined, was: number) => (fx.length || start == null || Math.abs(start - was) < 0.1 ? fx : [start < was ? 'late' : 'early']);
    const add = (i: number, w: number, fx: string[], start?: number) => {
      const k = i + ':' + w, had = fixes.get(k);
      fixes.set(k, { item: i, fix: [...new Set([...(had ? had.fix : []), ...fx])], ...(w >= 0 ? { word: w } : {}), ...(start != null ? { start } : had && had.start != null ? { start: had.start } : {}) });
    };
    // The person's own marks always stay (Gemini is asked to keep them, but left 6 of 14 out once: Light It
    // Up, 2026-12-01); what it reads in the notes is added to them.
    for (const [i, fx] of markOf) if (of[i] != null && fx.length) fixes.set(i + ':-1', { item: i, fix: [...fx] });
    // (Lines Gemini gave a fix about their brackets, and lines it gave one about the whole line.)
    const bracketLines = new Set<number>(), wholeLines = new Set<number>();
    for (const f of (Array.isArray(d.fixes) ? d.fixes : []).slice(0, 200)) {
      const i = item(f && f.line);
      if (i < 0 || of[i] == null) continue;
      const fx = [...new Set((Array.isArray(f.fix) ? f.fix : []).map(String).filter((x: string) => FIXES.includes(x)))] as string[];
      if (fx.includes('early') && fx.includes('late')) fx.splice(fx.indexOf('late'), 1);
      const start = noteTimes ? timeOf(f.at) : undefined, ws = items[i].words, w = wordNamed(ws, f.word, f.pos);
      // About the line's words in brackets (a second voice): a fix on each of them, the time on each group's
      // first word; one group when a word of it is named, else all of them. The line's other words stay.
      if (f.brackets && ws && ws.length) {
        const br = bracketVoice(ws.map((x) => x.text)), groups: number[][] = [];
        br.forEach((b, j) => { if (!b) return; if (j > 0 && br[j - 1] && !ws[j].text.trim().startsWith('(')) groups[groups.length - 1].push(j); else groups.push([j]); });
        const these = w >= 0 && br[w] ? groups.filter((g) => g.includes(w)) : groups;
        if (these.length) {
          for (const g of these) {
            const gx = way(fx, start, ws[g[0]].t);
            if (gx.length) g.forEach((j, n) => add(i, j, gx, n === 0 ? start : undefined));
          }
          bracketLines.add(i);
          continue;
        }
      }
      const gx = way(fx, start, w >= 0 && ws && ws[w] ? ws[w].t : items[i].t);
      if (!gx.length) continue;
      add(i, w, gx, start);
      if (w < 0) wholeLines.add(i);
    }
    // A note about a line's brackets is about them only: a fix Gemini also gave the whole line goes (the
    // person's own marks stay). ("The bracket ends too early" came back as the brackets shown too late
    // and the whole line too fast: Say My Name, 2026-12-02, the bracket moved onto a word of the line.)
    for (const i of bracketLines) {
      if (!wholeLines.has(i)) continue;
      const own = markOf.get(i);
      if (own && own.length) fixes.set(i + ':-1', { item: i, fix: [...own] });
      else fixes.delete(i + ':-1');
    }
    // (A word named wins over the line's own start: "early" / "late" of the line go when a word of it has one.)
    for (const [k, f] of fixes) {
      if (f.word != null) continue;
      const wordsMoved = [...fixes.values()].some((g) => g.item === f.item && g.word != null && g.fix.some((x) => x === 'early' || x === 'late'));
      if (wordsMoved) f.fix = f.fix.filter((x) => x !== 'early' && x !== 'late');
      if (!f.fix.length) fixes.delete(k);
    }
    const speakers: { items: number[]; name: string }[] = [];
    for (const s of (Array.isArray(d.speakers) ? d.speakers : []).slice(0, 60)) {
      const a = item(s && s.from), b = item(s && (s.to ?? s.from));
      if (a < 0 || b < 0 || a > b) continue;
      speakers.push({ items: nums.filter((i) => i >= a && i <= b), name: String((s && s.name) ?? '').replace(/\s+/g, ' ').trim().slice(0, 40) });
    }
    const summary = String(d.summary || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    // Lines a note was about that got nothing (the note asked what no fix does): said, not dropped unseen.
    const fixed = new Set([...fixes.values()].map((f) => f.item)), named = new Set(speakers.flatMap((s) => s.items));
    const unread = [...new Set(notes.flatMap((n) => n.items))].filter((i) => of[i] != null && !fixed.has(i) && !named.has(i)).sort((a, b) => a - b);
    return { fixes: [...fixes.values()].sort((x, y) => x.item - y.item || (x.word ?? -1) - (y.word ?? -1)), speakers, summary, unread };
  }

  /* ---------- explanations ---------- */

  /** Gemini on what these lines mean, in the language translations go into. Saved, so asking again is free. */
  async explain(lines: string[]): Promise<{ text: string } | { problem: string }> {
    const lang = this.options.translateTo || 'English';
    const ck = 'ex:' + norm(lang) + ':' + this.key + ':' + shortHash(lines.join('\n'));
    const saved = this.store.get<{ text: string }>(ck);
    if (saved && saved.text) return { text: saved.text };
    const whole = [...new Set(this.textItems().map((it) => it.text).filter(Boolean) as string[])];
    let timer: ReturnType<typeof setTimeout> | 0 = 0;
    const late = new Promise<{ problem: string }>((resolve) => { timer = setTimeout(() => resolve({ problem: 'The AI didn’t answer. Try again in a moment.' }), EXPLAIN_LIMIT_MS); });
    const out = await Promise.race([this.gemini.explain(lines, whole, lang, this.media), late]);
    if (timer) clearTimeout(timer);
    if ('text' in out) this.store.set(ck, { text: out.text, at: this.now() });
    return out;
  }
}
