/* Shared data shapes. */

/** One word with its timing (seconds). */
export interface Word {
  t: number;
  end?: number | null;
  text: string;
  /** Background vocals (in parentheses) that run over the main words: not highlighted. */
  bg?: boolean;
  /** Background vocals or opening parentheses that keep the highlight, a little smaller. */
  bgTimed?: boolean;
  /** Timed by another upload (see applyAnchors). */
  from?: boolean;
  /** Timed by syllable: where its later syllables start (see syllable.ts). The word stays one; the view draws its pieces. */
  syl?: [at: number, t: number][];
  /** Set by the view: the word's element. */
  el?: HTMLElement;
  /** Set by the view: the word's letters, each its own element (a held word, or every word with a letter effect on). */
  letters?: HTMLElement[];
  /** Set by the view: the held word this is (part of), and the element that glows for it. */
  held?: { t: number; end: number; el: HTMLElement; first: Word };
  /** Set by the view: where those letters are. */
  letterGeo?: { key: number; pad: number; h: number; lefts: number[]; widths: number[]; total: number };
  /** Set by the view: background vocals drawn on their own line, under the main words. */
  under?: boolean;
}

/** A parsed line. */
export interface Line {
  t: number;
  end?: number | null;
  text: string;
  words?: Word[] | null;
  /** Translation shown small under the line. */
  tr?: string;
  /** Small label above the line (who sings, or "Not timed on LRCLIB"). */
  who?: string;
  /** What the timing file calls the line (L1, L2, …): its translations go by it. */
  key?: string;
  /** Singer colour index (0-3), -1 for several singers, null for none. */
  sc?: number | null;
  /** Who sings it, as the timing file says: v1, v2, ... and from v1000 on not one singer (v1000 everyone,
      v2000 someone else): those go in the middle. */
  agent?: string;
  /** Its place (agent) was set by hand: shown there even with no singer on the other side. */
  handSide?: boolean;
  /** Who sings it, as the lyrics name them ("Ana:" before their part) or as set by hand; '' for no one in particular. */
  speaker?: string;
  /** Filled in from the complete text: timing guessed. */
  fill?: boolean;
  /** Word times borrowed from another upload (see applyAnchors). */
  borrowed?: Word[] | null;
  /** Cache for lineKey. */
  _k?: { s: string; g: Map<string, number>; n: number };
}

/** A display item of synced lyrics: a sung line or an instrumental gap. */
export interface Item {
  t: number;
  end: number;
  gap?: boolean;
  text?: string;
  tr?: string;
  aiTr?: string;
  aiOver?: boolean;
  who?: string;
  sc?: number | null;
  fill?: boolean;
  /** Real word timing. */
  words?: Word[] | null;
  /** Estimated (or borrowed) word timing. */
  est?: Word[] | null;
  /** When the line is still being sung after the next one has started: until when. */
  until?: number;
  /** In a duet, the side its singer is on. Otherwise centred. */
  side?: 'left' | 'right';
  /** Who sings it (see Line.speaker). */
  speaker?: string;
  /** Set by the view. */
  show?: Word[] | null;
  /** Set by the view: the same words in Latin letters on a line of their own, under the original. */
  latin?: Word[] | null;
  geo?: unknown;
}

/** A plain (unsynced) line. */
export interface PlainItem {
  text: string;
  tr?: string;
  aiTr?: string;
  /** aiTr goes before tr (the AI was asked again for this song). */
  aiOver?: boolean;
}

export interface Fit {
  from: number | string | undefined;
  a: number;
  b: number;
  cands: [number, number][] | null;
}

/** Who to credit for lyrics from Unison, and how they are timed. */
export interface UnisonCredit {
  id: number;
  video: string;
  /** The submitter's name, and their id for the link to them. */
  name: string;
  key: string;
  confidence: string;
  timing: 'syllable' | 'word' | 'line' | 'plain';
  /** From the Better Lyrics API rather than a Unison entry: no page or submitter to link to. */
  api?: boolean;
  /** From lrc.red (api is set too): the song's ISRC, for the link to its page there. */
  lrcred?: string;
  /** From AMLL TTML DB (api is set too): who timed it, as their GitHub login, or ''. */
  amll?: string;
  /** It credits a guest the song playing doesn't have (see extraGuest): shown only when nothing else is. */
  guest?: boolean;
  /** Finer than plain word timing: split into syllables, several singers marked, or background vocals timed. */
  detailed?: boolean;
}

/** One of the two sources in joined lyrics (see join.ts): who to credit, and how much of them is from it. */
export interface JoinedPart {
  source: string;
  /** Its own id: an LRCLIB upload's number, or as the source's module names it. */
  id?: number | string;
  credit?: UnisonCredit;
  /** How its lines are timed (word: all of them by word). */
  timing: 'word' | 'line';
  /** How many lines are from it, gaps included. */
  lines: number;
  /** How far they were moved to fit the other source's (seconds). */
  shift?: number;
  /** A translation came with it. */
  tr?: boolean;
}
/** What belongs to a line of joined lyrics beside its words and times. */
export type JoinedLine = Partial<Pick<Line, 'tr' | 'who' | 'sc' | 'speaker' | 'fill' | 'borrowed'>>;
/** Lyrics joined from two sources: the first up to `at` (seconds), the second from there on. a, b and cut say
    how they were made (each source's lyrics, and the second one's line), to change them; more: by line number. */
export interface JoinedFrom { at: number; cut: number; a: string; b: string; parts: JoinedPart[]; more: Record<number, JoinedLine> }

/** A line's reading in Latin letters as a source sent it: up to which of the line's characters (spaces not
    counted) each part goes, and the part with its spaces. */
export type SentReading = [to: number, latin: string][];

/** An LRCLIB record (as the API returns it), plus what this engine adds to it. */
export interface LrcRecord {
  id?: number | string;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
  lyricsfile?: string | null;
  hasWordSync?: boolean;
  // Added here:
  /** Words the AI wrote down here, for a song no source had lyrics for (a test). */
  aiWritten?: boolean;
  /** Lyrics the person gave here, for a song no source had lyrics for. */
  yourWords?: boolean;
  fit?: Fit;
  shift?: number;
  trs?: Record<string, string>;
  /** Translations a source sends with the lyrics: by language (en-US), then by line (norm of its text). */
  sentTrs?: Record<string, Record<string, string>>;
  /** Readings in Latin letters a source sends with the lyrics (pinyin, romaji): by line (norm of its text). */
  sentReads?: Record<string, SentReading>;
  fam?: number;
  votes?: number;
  moves?: [number, number][] | null;
  bulk?: boolean;
  anchors?: [number, number, number][];
  anchorsFrom?: number | string;
  full?: string;
  alts?: LrcRecord[];
  altv?: number;
  /** The audio already chose this timing. */
  picked?: boolean;
  /** From Unison instead of LRCLIB (see unison.ts). */
  unison?: UnisonCredit;
  /** Timed here, by tapping along, on the words of this LRCLIB upload (see owntiming.ts). */
  mine?: number;
  /** Two sources' lyrics joined by the person (see join.ts). */
  joined?: JoinedFrom;
}

/** What the host says is playing. */
export interface Media {
  title: string;
  artist: string;
  album: string;
  /** Seconds; 0 when unknown. */
  duration: number;
  /** The YouTube video, when the host knows it. */
  videoId?: string;
}

export type LyricsKind = 'synced' | 'plain' | 'instrumental' | 'none' | 'loading' | 'error' | null;

/** Lyrics ready to show. */
export interface LyricsModel {
  kind: LyricsKind;
  items: Item[];
  plain: PlainItem[];
  hasWords: boolean;
  source: '' | 'lyricsfile' | 'lrc';
  matchDuration: number;
  trackId: number | string;
  shift: number;
  timingEnd: number;
  fit: boolean;
  /** Lyrics from Unison: who to credit. */
  credit?: UnisonCredit;
  /** Timed by the person here, on the words of this LRCLIB upload. */
  mine?: number;
}
