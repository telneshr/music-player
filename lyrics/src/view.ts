/* The lyrics view: scrolling lines, and the word fill with its soft edge (ported from the wallpaper). */
import { LINE_LEAD, copyMade, lengthText, type LyricsEngine } from './engine.ts';
import { unisonCurator, unisonNamed, unisonPage } from './unison.ts';
import type { Item, UnisonCredit, Word } from './types.ts';
import { drawJoinMenu } from './joinmenu.ts';
import { joinedName } from './join.ts';
import { candidates } from './match.ts';
import { heldWords } from './held.ts';
import { inSyllables } from './syllable.ts';
import { latinWords } from './readings.ts';
import { unspaced } from './units.ts';
import { uploadBody } from './publish.ts';
import { norm } from './text.ts';

// Duets: soft tints so it's clear who sings (warm gold, sky blue, mint, pink).
const SINGER_COLOURS = ['hsla(40, 95%, 80%, 1)', 'hsla(200, 95%, 80%, 1)', 'hsla(155, 70%, 78%, 1)', 'hsla(325, 85%, 84%, 1)'];

interface Geo {
  key: number;
  ok: boolean;
  t?: number;
  e?: number;
  edge?: (t: number) => number;
  x?: (w: Word, t: number) => number;
  /** How far the fill's edge has got inside this word, in pixels from its first letter. */
  inWord?: (w: Word, t: number) => number;
}

// Scrolling away from the song: how long after the last scroll the lyrics go back to following it.
const RETURN_AFTER_MS = 6000;
const SHIFT_HOLD_MS = 450, SHIFT_REPEAT_MS = 130; // moving the whole timing: a button held down this long goes on by itself, this often
// Bars shown in an instrumental break while the visualizer has levels (as many as the app's small bars).
const GAP_BARS = 6;
const MOST_HELD = 4; // how many lines back one can still be being sung
// A held word gets the letter wave and the glow (held.ts says which are). Only with real word timing:
// a guessed length says nothing about how long the singer holds it.
// The most letters of one taken apart: in one timed piece, and in a word timed in syllables.
const MOST_LETTERS = 16, MOST_LETTERS_SPLIT = 24;
// Scripts whose letters stand alone: splitting joined-up writing would break its shapes.
const LETTERS_APART = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Common}]+$/u;
// A new line: the lines go up one after another, each a moment behind the one above.
// (A long, soft ease: the lines glide into place rather than jump and settle.)
const SCROLL_MS = 1000;
const SCROLL_EASE = 'cubic-bezier(.3, .72, .2, 1)';
const SCROLL_STAGGER_MS = 40;
// The lines around the sung one go out of focus, more the further away they are (in em, so they look
// the same at any size). Drawing lighter during a game, fewer lines and less: blurring is slow there.
const BLUR_EM = 0.016, MOST_BLUR_EM = 0.075;
const SCROLL_LINES = 5; // this far either side of the sung line; the rest can't be seen
const GAP_LEAVES_S = 0.45; // an instrumental break's dots shrink away this long before the singing
// Its bars end by turning into circles. Then, from right to left, each circle grows, jumps up and falls,
// getting smaller as it goes, the next one starting before the last has finished. All this takes
// this long, and it ends after the next line has started, like a line that's still being sung.
const BARS_LEAVE_S = 1.3;
// A line this short with a break on both sides: the first break's bars stay over it, the words
// coming in under them, and then go on as the next break's bars (see staysOver).
const SHORT_LINE_S = 8;
const BARS_AFTER_S = 0.75; // how long after the singing starts the last circle has gone
const BARS_ROUND_UNTIL = 0.22; // the part of that time spent becoming circles
const BARS_TURN = 0.4; // and the part between the first circle's start and the last one's
const CIRCLE_GROW_PART = 0.32; // the part of a circle's own time spent growing, before it jumps
const CIRCLE_EM = 0.17; // a circle's size at first: the bars' width
const CIRCLE_BIG = 1.75; // how many times that it grows to
const CIRCLE_GONE = 0.25; // and how small it is at the end of its fall
const CIRCLES_GONE_S = 0.05; // a moment more, so the last circle is drawn fully gone
const JUMP_EM = 0.34; // how far up a circle jumps before it falls
const JUMP_START = 0.14; // the part of its flight a circle takes to get up to speed
const FALL_EM = 0.72; // only this far: from here down is the next line
// The bars are drawn this often (the circles, which are quicker, every screen frame), each time closer
// to the music's newest level: quickly on the way up, more gently on the way down.
const BARS_FPS = 60;
const BAR_UP_S = 0.02;
const BAR_DOWN_S = 0.04;
const BAR_LOW_EM = 0.2; // a bar's height in silence

// A song position as 1:23.40 (or 1:23).
const clockText = (t: number, fine = true) => {
  const c = Math.max(0, Math.round(t * (fine ? 100 : 1)) / (fine ? 100 : 1));
  return Math.floor(c / 60) + ':' + (fine ? (c % 60).toFixed(2).padStart(5, '0') : String(Math.floor(c % 60)).padStart(2, '0'));
};
// The small menus' icons (24 px, drawn with lines), by what an entry says.
// What can be wrong with a line the AI timed: the mark, its button, its short name beside the line, and what it means.
const FIX_LABELS: [string, string, string, string][] = [
  ['early', 'Starts too early', 'early', 'It lights up before it’s sung'],
  ['late', 'Starts too late', 'late', 'It lights up after the singing starts'],
  ['long', 'A word stays lit too long', 'stuck on a word', 'It sticks on a word, then rushes the rest'],
  ['fast', 'Words go too fast', 'too fast', 'They light up quicker than they’re sung'],
  ['again', 'Just time it again', 'time again', 'Not timed, or wrong some other way: only this part of the song is heard again'],
];
// Each source's own icon, shown before the credit as the lyrics wallpaper shows it: from the source's site
// (lrc.red's is its red square, drawn here). An icon that doesn't load is left out.
const SOURCE_ICONS = {
  lrclib: 'https://lrclib.net/favicon.ico',
  unison: 'https://unison.betterlyrics.org/logo.svg',
  better: 'https://betterlyrics.org/icons/icon-512.png',
  amll: 'https://avatars.githubusercontent.com/amll-dev?s=64',
  lrcred: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect x='6' y='6' width='20' height='20' fill='%23e30613'/%3E%3C/svg%3E",
};
// Drawn icons for lyrics that aren't a source's (24 px, lines).
const OWN_ICONS: Record<string, string> = {
  Automatic: '<path d="M5 20V11M12 20V4M19 20v-6"/>',
  'Your lyrics': '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  'Your timing': '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/>',
  'The AI’s words': '<path d="M12 5l1.8 5.2L19 12l-5.2 1.8L12 19l-1.8-5.2L5 12l5.2-1.8z"/>',
};
// (Lyrics combined from two sources, "AMLL TTML DB + Better Lyrics": one line, then the other.)
const JOINED_ICON = '<path d="M4 6h9M4 10h9M11 14h9M11 18h9"/><path d="M18 4v5M15.8 7.2L18 9.5l2.2-2.3"/>';
const AIS = ['AI', 'Gemini', 'Mistral', 'DeepSeek']; // (who can have translated the lyrics, see translationFrom)
// The app's Translate icon, before who a translation is from.
const TR_ICON = '<svg class="tr-ic" viewBox="0 -960 960 960" aria-hidden="true"><path d="m603-202-34 97q-4 11-14 18t-22 7q-20 0-32.5-16.5T496-133l152-402q5-11 15-18t22-7h30q12 0 22 7t15 18l152 403q8 19-4 35.5T868-80q-13 0-22.5-7T831-106l-34-96H603ZM362-401 188-228q-11 11-27.5 11.5T132-228q-11-11-11-28t11-28l174-174q-35-35-63.5-80T190-640h84q20 39 40 68t48 58q33-33 68.5-92.5T484-720H80q-17 0-28.5-11.5T40-760q0-17 11.5-28.5T80-800h240v-40q0-17 11.5-28.5T360-880q17 0 28.5 11.5T400-840v40h240q17 0 28.5 11.5T680-760q0 17-11.5 28.5T640-720h-76q-21 72-63 148t-83 116l96 98-30 82-122-125Zm266 129h144l-72-204-72 204Z"/></svg>';
const CANT_MARK = 'That line can’t be matched to the lyrics the AI timed.';

// Adjusting a line's timing by hand: how far a word moves a press, and how close words may start.
const ADJUST_STEP = 0.1, MIN_ADJUSTED = 0.05;

const MENU_ICONS: [RegExp, string][] = [
  // (The Translate button's menu. Ahead of the others: "…from the lyrics" isn't about editing them.)
  [/^Show translation|^Use the translation/, '<path d="M3 6h10M8 4v2M11 6c-1 4-4 7-7.5 8M5.5 9c1.2 2.5 3 4 5.5 5M12.5 20l4-9 4 9M14 17h5"/>'],
  [/^Show the original/, '<path d="M4 6h16M4 12h16M4 18h10"/>'],
  [/^Translate again/, '<path d="M20 11a8 8 0 10-2.3 5.7"/><path d="M20 4v7h-7"/>'],
  // (A right-click's two pages about the whole song, as the lyrics menu's two icons.)
  [/^Song lyrics/, '<path d="M4 6h10M4 10h10M4 14h6"/><path d="M18 5v10.5"/><circle cx="16" cy="16" r="2.5"/>'],
  [/^Song timing/, '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/>'],
  [/^Speaker/, '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0115 0"/>'],
  [/^Adjust the timing/, '<path d="M4 8h9M19 8h1M4 16h1M11 16h9"/><circle cx="16" cy="8" r="3"/><circle cx="8" cy="16" r="3"/>'],
  [/^Combine two|^Change the combined/, JOINED_ICON],
  [/^Shift the whole/, '<path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4"/>'],
  [/^Delete\b/, '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'],
  [/^Explain/, '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>'],
  [/^Choose more/, '<path d="M4 7l2 2 3-3M4 15l2 2 3-3M13 8h7M13 16h7"/>'],
  [/with AI|^Write the words/, '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M18.5 15.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z"/>'],
  [/timed wrong/, '<circle cx="12" cy="13" r="8"/><path d="M12 9.5v4M12 16.5h.01M9 2h6"/>'],
  [/yourself/,'<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/>'],
  [/^Save/, '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'],
  [/^Send to/, '<path d="M21 3.5L3 10.5l7.5 3L13.5 21z"/><path d="M21 3.5l-10.5 10"/>'],
  [/^Upload/, '<path d="M12 16V5M7 10l5-5 5 5M5 20h14"/>'],
  [/timing is right|^Done/, '<path d="M5 12.5l4.5 4.5L19 7.5"/>'],
  [/not checked/, '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/>'],
  [/^Link to/, '<path d="M10 14a4.5 4.5 0 006.4 0l3-3a4.5 4.5 0 00-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 00-6.4 0l-3 3a4.5 4.5 0 006.4 6.4l1-1"/>'],
  [/^Score|score of|^Check these lyrics|^Your check/, '<circle cx="5" cy="16" r="1.5"/><circle cx="11" cy="14" r="2.5"/><circle cx="18" cy="11" r="3.5"/>'],
  [/lyrics/, '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>'],
  [/^Open on/, '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5"/>'],
  [/^Search again/, '<path d="M20 11a8 8 0 10-2.3 5.7"/><path d="M20 4v7h-7"/>'],
  [/^Report/, '<path d="M5 21V4M5 4h12l-2 4 2 4H5"/>'],
  [/without timing/, '<path d="M4 6h16M4 12h16M4 18h10"/>'],
  [/^Cancel/, '<path d="M6 6l12 12M18 6L6 18"/>'],
];

/** A menu's entries in groups: without those there aren't now, and without groups left empty. */
const groupsOf = (...groups: (HTMLElement | null)[][]): HTMLElement[][] => groups.map((g) => g.filter((b): b is HTMLElement => !!b)).filter((g) => g.length);

/** The app's words in the language chosen in telnes (its i18n.js), or as they are. */
const tr = (s: string): string => {
  try { const i = (window.parent as unknown as { I18N?: { tr(s: string): string } }).I18N; return i ? i.tr(s) : s; } catch { return s; }
};

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

/** A page of a right-click's menu: the entry that opens it, and what's on it, in groups. */
interface MenuPage { label: string; groups: HTMLElement[][] }
const chevron = (path: string) => {
  const s = el('span', 'lmenu-ic lmenu-chev');
  s.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`; // (fixed shapes)
  return s;
};

/** Where the lyrics shown are from: the credit in words, and the source's page (label, what opens it; pages, for
 *  lyrics from two sources: each one's name before those). */
interface SourceInfo { name: string; icon: string; text: (HTMLElement | string)[]; page: [string, () => void] | null; pages?: [string, string, () => void][] }

/** What each lyrics button can do right now, for a host drawing its own buttons. */
export interface ButtonState {
  translate: { can: boolean; showing: boolean; busy: boolean };
  latin: { can: boolean; on: boolean };
  report: { can: boolean };
  genius: { can: boolean };
}

/** A box in this page's coordinates, which may lie outside it (a host's button). */
type Box = { left: number; top: number; right: number; bottom: number };

export class LyricsView {
  readonly root: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly track: HTMLElement;
  private readonly credit: HTMLElement;
  /** Earlier lines still being sung, which stay lit beside the current one. */
  private held: number[] = [];
  /** The break the song has just come through, whose circles may still be falling. */
  private leavingGap = -1;
  /** The break whose bars are on screen. They're drawn in their own loop, more often than the lines. */
  private barsOf = -1;
  private barsQueued = false;
  private barsDrawnAt = 0; // (ms)
  private barsTime = 0; // the song time they're drawn for
  private barsTold = false;
  private readonly barNear = new Float64Array(GAP_BARS); // each bar on its way to its level, in two steps
  private readonly barShown = new Float64Array(GAP_BARS);
  private readonly np: HTMLElement;
  private readonly npTitle: HTMLElement;
  private readonly npArtist: HTMLElement;
  private readonly npStatus: HTMLElement;
  private readonly trbtn: HTMLButtonElement;
  private readonly latbtn: HTMLButtonElement;
  private readonly rpbtn: HTMLButtonElement;
  private readonly gnbtn: HTMLButtonElement;
  private readonly aiWriteBtn: HTMLButtonElement;
  private readonly giveBtn: HTMLButtonElement;
  private readonly toastEl: HTMLElement;
  private nodes: HTMLElement[] = [];
  /** Unison's credit under the last line, while its lyrics show. */
  private under: HTMLElement | null = null;
  private idx = -2;
  private geoKey = 0;
  private jumping = false;
  private fadeNext = false;
  private toastTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private frameQueued = false;
  private lastWork = 0;
  private lastKind: string | null = null;
  // Where the lyrics are when following the song, and where they are when they aren't.
  private followY = 0;
  private freeY = 0;
  private free = false;
  private returnTimer: ReturnType<typeof setTimeout> | 0 = 0;
  // The small menu on a line, choosing more lines, and the explanation.
  private readonly menu: HTMLElement;
  private menuLine = -1;
  private menuBack: (() => void) | null = null; // gives the focus back to the button that opened it
  // A right-click's menu (openPages): where it was clicked, the way back from one of its pages, and when it last turned to one.
  private menuAt: { x: number; y: number } | null = null;
  private menuUp: (() => void) | null = null;
  private menuTurned = -Infinity;
  private readonly picker: HTMLElement;
  private readonly pickerCount: HTMLElement;
  private readonly pickerGo: HTMLButtonElement;
  private readonly pickerMark: HTMLButtonElement;
  private readonly pickerSpeaker: HTMLButtonElement;
  private choosing = false;
  private lastChosen = -1; // (the line clicked last while choosing: Shift+click chooses from there)
  // Marking lines timed wrong (while choosing): for which song and how many lines, each shown line's line
  // for the AI, the marks, the lines picked now, and whether the next click starts a new pick.
  // (notes: by line, for the pick they were written for; song: the note with nothing picked.)
  private marking: { key: string; count: number; of: (number | null)[]; marks: Map<number, Set<string>>; notes: Map<number, string>; song: string; sel: Set<number>; fresh: boolean } | null = null;
  private readonly marker: HTMLElement;
  // Adjusting a line's word timing by hand: its words to pick from, Earlier / Later, and whether the
  // words after the one picked move with it. Each change is kept and shown at once; Undo puts the line
  // back as it was.
  private readonly adjuster: HTMLElement;
  private readonly adjText: HTMLElement;
  private readonly adjWords: HTMLElement;
  private readonly adjAfter: HTMLInputElement;
  private readonly adjEarlier: HTMLButtonElement;
  private readonly adjLater: HTMLButtonElement;
  private readonly adjUndo: HTMLButtonElement;
  private adjusting: { key: string; item: number; sel: number; after: boolean; t0: (number | null)[]; end0: (number | null)[] } | null = null;
  private readonly markCount: HTMLElement;
  private readonly markChips: HTMLButtonElement[];
  private readonly markNote: HTMLInputElement;
  private readonly markGo: HTMLButtonElement;
  private readonly chosen = new Set<number>();
  private readonly expl: HTMLElement;
  private readonly explLines: HTMLElement;
  private readonly explText: HTMLElement;
  private explTurn = 0;
  private explSong = '';
  private swallowClick = false;

  /** Set by the host: called with a line's start time (seconds) when the line is clicked. */
  onSeek: ((seconds: number) => void) | null = null;
  /** Set by the host: called when the Latin letters button is pressed, so the choice can be remembered. */
  onLatinChange: ((on: boolean) => void) | null = null;
  /** With the Latin letters on, the song's names read differently now: its language was found, or a reading came. */
  onLatinNames: (() => void) | null = null;
  private latinNames = '';
  /** Set by the host when it can open a Genius search in the browser (song title and artist, cleaned up). */
  onGenius: ((title: string, artist: string) => void) | null = null;
  /** Set by the host: opens this page of Unison's (a path such as "song/<video>") in the browser. */
  onUnison: ((page: string) => void) | null = null;
  /** Set by the host: opens this upload's page on LRCLIB in the browser. */
  onLrclib: ((id: number) => void) | null = null;
  /** Set by the host: opens the Better Lyrics site in the browser. */
  onBetterLyrics: (() => void) | null = null;
  /** Opens the song's page on lrc.red (given its ISRC). */
  onLrcRed: ((isrc: string) => void) | null = null;
  /** Opens AMLL TTML DB's page (no login), or the GitHub page of the person who timed the lyrics. */
  onAmll: ((login: string) => void) | null = null;
  /** Saves a timing file (no lyrics in it) where the person chooses. */
  onSaveTiming: ((name: string, text: string) => void) | null = null;
  /** Set by the host when it can time words by AI: given what engine.aiRequest() says, it listens to the
   *  song and hands back the starts (engine.saveAiTiming). */
  onAiTime: ((req: NonNullable<ReturnType<LyricsEngine['aiRequest']>> & { note?: string; fixes?: { item: number; fix: string[]; word?: number; start?: number }[] }) => void) | null = null;
  /** Set by the host: the AI's timing of this song was deleted (it stops timing it, if it still is). */
  onAiForget: ((key: string) => void) | null = null;
  /** Set by the host: asks the AI to write a song's words down (no source has lyrics for it), with a hint. */
  onAiWrite: ((req: { key: string; length: number; hint: string }) => void) | null = null;
  /** Uploads lyrics to LRCLIB (the app does it): what LRCLIB's publish takes, as JSON. */
  onUpload: ((body: string) => void) | null = null;
  /** Opens the person's score card (t✓) for the song's lyrics. */
  onReview: (() => void) | null = null;
  /** Opens the window that ties the AI's timing of the person's own words to an LRCLIB upload. */
  onLinkLrclib: (() => void) | null = null;
  private uploading = false;
  /** Set by the host when it holds telnes.de's write key: sends a song's timing there (engine.telnesDeDraft). */
  onTelnesDe: ((body: string) => void) | null = null;
  /** The app's answer after sending to telnes.de. */
  telnesDeSent(ok: boolean): void {
    this.toast(ok ? 'Sent to telnes.de. It shows there once you approve it on telnes.de/admin.' : 'Couldn’t send it to telnes.de. Try again later.', 4000);
  }
  /** Set by the host: plays (true) or pauses (false) the song. */
  onPlaying: ((playing: boolean) => void) | null = null;
  // Timing the words by hand (see engine.startTiming): pick a line, click a word, mark Start and End.
  private readonly timingBox: HTMLElement;
  private readonly timingHint: HTMLElement;
  private readonly timingLines: HTMLElement;
  private readonly timingPop: HTMLElement;
  private readonly timingStart: HTMLButtonElement;
  private readonly timingEnd: HTMLButtonElement;
  private readonly timingPos: HTMLElement;
  private readonly timingCount: HTMLElement;
  private readonly timingSave: HTMLButtonElement;
  private readonly timingKeys: HTMLElement;
  private readonly timingKeysBtn: HTMLButtonElement;
  private readonly timingNudges: HTMLButtonElement[] = [];
  private readonly timingStepBtns: HTMLButtonElement[] = [];
  // How far − and + (and [ ]) move a word's start or end, in seconds.
  private timingStep = 0.05;
  private timingFor: unknown = null;
  private timingRows: HTMLElement[] = [];
  private timingWords: HTMLElement[][] = [];
  private timingCentered = -1;
  private timingCloseAt = 0;
  private timingTicker = 0;
  // → plays this far and then pauses (0: not doing that).
  private previewUntil = 0;
  // (Until then the song may still report where it was before a seek: not a reason to stop yet.)
  private previewFrom = 0;
  // ("Search again" pressed in the menu, for this song: it opens again by itself once every source has answered.)
  private reopenFor = '';
  /** Whenever a break's bars start or stop moving with the music, so the host can send the levels more often meanwhile. */
  onBars: ((moving: boolean) => void) | null = null;
  /** Whenever what the buttons can do might have changed. */
  onButtons: (() => void) | null = null;
  // Six levels from 0 to 1 while the host has live ones: instrumental breaks then show bars, not dots.
  private levels: number[] | null = null;
  setLevels(levels: number[] | null): void { this.levels = levels; }

  private readonly engine: LyricsEngine;
  // Windows' "Animation effects" being off stops the movement that isn't needed to follow the song.
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)');

  constructor(root: HTMLElement, engine: LyricsEngine) {
    this.root = root;
    this.engine = engine;
    root.classList.add('lyrics-root');
    this.np = el('div', 'np');
    this.npTitle = el('div', 'np-title');
    this.npArtist = el('div', 'np-artist');
    this.npStatus = el('div', 'np-status');
    // No lyrics anywhere: the AI can write the words down (a test).
    this.aiWriteBtn = this.button('trbtn aiwrite', 'Write the words with AI (test)', () => this.aiWrite(null));
    this.aiWriteBtn.title = 'Play the whole song: the AI writes down what it hears, and times it';
    this.giveBtn = this.button('trbtn aiwrite', 'Add the lyrics yourself', () => this.openYourWords(this.giveBtn.getBoundingClientRect()));
    this.giveBtn.title = 'Paste the song’s lyrics: they show for it from then on, and the AI can time them';
    const btns = el('div', 'np-btns');
    btns.append(this.giveBtn, this.aiWriteBtn);
    this.np.append(this.npTitle, this.npArtist, this.npStatus, btns);
    this.stage = el('div', 'stage');
    this.track = el('div', 'track');
    this.stage.appendChild(this.track);
    this.trbtn = el('button', 'trbtn', 'Translate');
    this.trbtn.type = 'button';
    this.trbtn.setAttribute('aria-haspopup', 'menu');
    this.trbtn.addEventListener('click', (ev) => { ev.stopPropagation(); this.translate(undefined, () => this.trbtn.focus()); });
    this.latbtn = el('button', 'trbtn', 'Latin letters');
    this.latbtn.type = 'button';
    this.latbtn.addEventListener('click', (ev) => { ev.stopPropagation(); this.latin(); });
    // Wrong lyrics: a flag, which asks before anything is sent.
    this.rpbtn = this.button('trbtn rpbtn', '', () => this.openReport());
    this.rpbtn.setAttribute('aria-label', 'Report wrong lyrics');
    this.rpbtn.title = 'Report wrong lyrics';
    const flag = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    flag.setAttribute('viewBox', '0 -960 960 960');
    flag.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M280-400v240q0 17-11.5 28.5T240-120q-17 0-28.5-11.5T200-160v-600q0-17 11.5-28.5T240-800h287q14 0 25 9t14 23l10 48h184q17 0 28.5 11.5T800-680v320q0 17-11.5 28.5T760-320H553q-14 0-25-9t-14-23l-10-48H280Z');
    flag.appendChild(path);
    this.rpbtn.appendChild(flag);
    // The song on Genius, for its own lyrics and notes: a search there, opened in the browser.
    this.gnbtn = this.button('trbtn', 'Genius', () => this.genius());
    this.gnbtn.title = 'Look this song up on Genius, in your browser';
    const buttons = el('div', 'lbtns');
    buttons.append(this.rpbtn, this.gnbtn, this.latbtn, this.trbtn);
    this.credit = el('div', 'credit');
    this.credit.hidden = true;
    // (A note at the bottom keeps to the room beside the credit, however wide that is.)
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => this.root.style.setProperty('--credit', this.credit.offsetWidth + 'px')).observe(this.credit);
    this.toastEl = el('div', 'toast');
    this.menu = el('div', 'lmenu');
    // Keys typed in a menu (a name, a note) go no further than it.
    this.menu.addEventListener('keydown', (ev) => ev.stopPropagation());
    // (A double click that turned a right-click's menu to a page doesn't also press what stands there now.)
    this.menu.addEventListener('click', (ev) => { if (ev.detail > 1 && performance.now() - this.menuTurned < 500) { ev.preventDefault(); ev.stopPropagation(); } }, true);
    this.menu.setAttribute('role', 'menu');
    this.menu.hidden = true;
    this.picker = el('div', 'lpicker');
    this.picker.hidden = true;
    this.pickerCount = el('span', 'lpicker-count');
    this.pickerGo = this.button('lpicker-go', 'Explain', () => this.explainChosen());
    this.pickerMark = this.button('lpicker-mark', 'Timed wrong…', () => this.markChosen());
    this.pickerSpeaker = this.button('lpicker-speaker', 'Speaker…', () => this.openSpeakerMenu([...this.chosen].sort((a, b) => a - b), this.picker.getBoundingClientRect()));
    this.picker.append(this.pickerCount, this.pickerGo, this.pickerSpeaker, this.pickerMark, this.button('lpicker-no', 'Cancel', () => this.stopChoosing()));
    this.marker = el('div', 'lmark');
    this.marker.hidden = true;
    this.markCount = el('span', 'lmark-count');
    this.markCount.setAttribute('aria-live', 'polite');
    this.markChips = FIX_LABELS.map(([fix, label, , detail]) => {
      const b = this.button('lmark-chip', label, () => this.toggleMark(fix));
      b.dataset.fix = fix;
      b.title = detail;
      return b;
    });
    this.markNote = document.createElement('input');
    this.markNote.className = 'lmark-note';
    this.markNote.maxLength = 400;
    this.markNote.placeholder = 'A note about the whole song';
    this.markNote.spellcheck = false;
    this.markNote.setAttribute('aria-label', 'A note about the lines picked, or with none picked, the whole song');
    this.markNote.addEventListener('input', () => this.noteTyped());
    this.markNote.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !this.markGo.disabled) { ev.preventDefault(); this.timeMarked(); } });
    this.markGo = this.button('lmark-go', 'Time again with AI', () => this.timeMarked());
    const markTop = el('div', 'lmark-row'), markChips = el('div', 'lmark-chips'), markBottom = el('div', 'lmark-row');
    markChips.append(...this.markChips);
    markTop.append(this.markCount);
    markBottom.append(this.markNote, this.button('lmark-no', 'Cancel', () => this.stopChoosing()), this.markGo);
    this.marker.append(markTop, markChips, markBottom);
    this.adjuster = el('div', 'lmark ladj');
    this.adjuster.hidden = true;
    this.adjuster.setAttribute('role', 'group');
    this.adjuster.setAttribute('aria-label', 'Adjust the timing of a line');
    this.adjText = el('span', 'lmark-count');
    this.adjText.setAttribute('aria-live', 'polite');
    this.adjWords = el('div', 'lmark-chips ladj-words');
    this.adjAfter = document.createElement('input');
    this.adjAfter.type = 'checkbox';
    this.adjAfter.checked = true;
    this.adjAfter.addEventListener('change', () => { if (this.adjusting) { this.adjusting.after = this.adjAfter.checked; this.drawAdjust(); } });
    const after = el('label', 'ladj-after');
    after.append(this.adjAfter, el('span', '', 'The words after it too'));
    this.adjEarlier = this.button('ladj-move', 'Earlier', () => this.nudge(-ADJUST_STEP));
    this.adjLater = this.button('ladj-move', 'Later', () => this.nudge(ADJUST_STEP));
    this.adjEarlier.title = 'Starts ' + ADJUST_STEP + ' s sooner (←)';
    this.adjLater.title = 'Starts ' + ADJUST_STEP + ' s later (→)';
    this.adjUndo = this.button('lmark-no', 'Undo', () => this.undoAdjust());
    const adjTop = el('div', 'lmark-row'), adjMove = el('div', 'lmark-row'), adjBottom = el('div', 'lmark-row');
    adjTop.append(this.adjText);
    adjMove.append(this.adjEarlier, this.adjLater, after);
    adjBottom.append(this.button('lmark-no', 'Play the line', () => this.playAdjusted()), el('span', 'sm-gap'), this.adjUndo, this.button('lmark-go', 'Done', () => this.stopAdjust(true)));
    this.adjuster.append(adjTop, this.adjWords, adjMove, adjBottom);
    this.expl = el('div', 'expl');
    this.expl.hidden = true;
    const head = el('div', 'expl-head');
    const close = this.button('expl-close', '', () => this.closeExplanation());
    close.setAttribute('aria-label', 'Close');
    head.append(el('span', 'expl-title', 'Explanation'), close);
    this.explLines = el('div', 'expl-lines');
    this.explText = el('div', 'expl-text');
    this.expl.append(head, this.explLines, this.explText, el('div', 'expl-note', 'From Gemini, which can be wrong.'));
    this.timingBox = el('div', 'ltiming');
    this.timingBox.hidden = true;
    this.timingHint = el('div', 'ltiming-hint');
    this.timingLines = el('div', 'ltiming-lines');
    this.timingPop = el('div', 'ltiming-pop');
    this.timingStart = this.button('ltiming-mark', 'Start', () => this.markTiming('start'));
    this.timingEnd = this.button('ltiming-mark', 'End', () => this.markTiming('end'));
    this.timingStart.title = 'The word starts where the song is now';
    this.timingEnd.title = 'The word ends where the song is now';
    const clear = this.button('ltiming-clear', 'Clear', () => this.engine.clearWord());
    clear.title = 'Forget this word’s start and end';
    // − and + beside Start and End move them by the step chosen under them, and play that bit.
    const nudge = (which: 'start' | 'end', dir: -1 | 1) => {
      const b = this.button('ltiming-nudge', dir < 0 ? '−' : '+', () => this.nudgeTiming(which, dir));
      b.setAttribute('aria-label', `${which === 'start' ? 'Start' : 'End'} ${dir < 0 ? 'earlier' : 'later'}`);
      b.title = `Move the ${which} ${dir < 0 ? 'earlier' : 'later'} (${which === 'start' ? (dir < 0 ? '[' : ']') : (dir < 0 ? 'Shift [' : 'Shift ]')})`;
      this.timingNudges.push(b);
      return b;
    };
    const startGroup = el('div', 'ltiming-group'), endGroup = el('div', 'ltiming-group');
    startGroup.append(nudge('start', -1), this.timingStart, nudge('start', 1));
    endGroup.append(nudge('end', -1), this.timingEnd, nudge('end', 1));
    const marks = el('div', 'ltiming-row');
    marks.append(startGroup, endGroup, clear);
    const steps = el('div', 'ltiming-row ltiming-steps');
    steps.appendChild(el('span', 'ltiming-steplabel', 'Move by'));
    try { const v = Number(localStorage.getItem('lyrics.timingStep')); if ([0.01, 0.05, 0.1, 0.25].includes(v)) this.timingStep = v; } catch { /* (no storage) */ }
    for (const v of [0.01, 0.05, 0.1, 0.25]) {
      const b = this.button('ltiming-step', v + ' s', () => {
        this.timingStep = v;
        try { localStorage.setItem('lyrics.timingStep', String(v)); } catch { /* (no storage) */ }
        this.placeTimingPop();
      });
      b.dataset.step = String(v);
      this.timingStepBtns.push(b);
      steps.appendChild(b);
    }
    this.timingPop.append(marks, steps);
    this.timingPos = el('span', 'ltiming-pos');
    this.timingCount = el('span', 'ltiming-count');
    this.timingSave = this.button('ltiming-save', 'Save', () => this.saveTiming());
    // The keys, in a sheet of their own over the bar (open at first, then as it was left).
    this.timingKeys = el('div', 'ltiming-keys');
    this.timingKeys.id = 'ltiming-keys';
    const keyGroups: [string, [string[], string][]][] = [
      ['Listen', [[['Space'], 'Play or pause'], [['→'], 'Play the next 5 s'], [['←'], 'Back 5 s'], [['Shift', '←'], 'Back 30 s'], [['Shift', '→'], 'Ahead 5 s'],
        [['.'], 'Play the next 0.5 s'], [[','], 'Back 0.5 s'], [['Shift', ', .'], 'The same by 0.1 s']]],
      ['Mark the word', [[['S'], 'It starts here'], [['E'], 'It ends here'], [['↑', '↓'], 'Word before or after']]],
      ['Fine-tune', [[['[', ']'], 'Start earlier or later'], [['Shift', '[ ]'], 'End earlier or later']]],
    ];
    for (const [head, rows] of keyGroups) {
      this.timingKeys.appendChild(el('div', 'ltiming-keyhead', head));
      for (const [ks, what] of rows) {
        const k = el('span', 'ltiming-keycaps');
        ks.forEach((x) => k.appendChild(el('kbd', '', x)));
        this.timingKeys.append(k, el('span', 'ltiming-keywhat', what));
      }
    }
    this.useLayoutLabels();
    let keysOpen = true;
    try { keysOpen = localStorage.getItem('lyrics.timingKeys') !== '0'; } catch { /* (no storage) */ }
    this.timingKeys.hidden = !keysOpen;
    this.timingKeysBtn = this.button('ltiming-keysbtn', 'Keys', () => {
      this.timingKeys.hidden = !this.timingKeys.hidden;
      this.timingKeysBtn.setAttribute('aria-expanded', String(!this.timingKeys.hidden));
      try { localStorage.setItem('lyrics.timingKeys', this.timingKeys.hidden ? '0' : '1'); } catch { /* (no storage) */ }
    });
    this.timingKeysBtn.setAttribute('aria-controls', 'ltiming-keys');
    this.timingKeysBtn.setAttribute('aria-expanded', String(keysOpen));
    this.timingKeysBtn.title = 'Show or hide the keys';
    const bar = el('div', 'ltiming-bar');
    bar.append(this.timingPos, this.timingCount, el('span', 'ltiming-spacer'), this.timingKeysBtn, this.timingSave, this.button('', 'Close', () => this.cancelTiming()));
    this.timingBox.append(this.timingHint, this.timingLines, this.timingKeys, bar);
    // A click on a word or button doesn't keep the keyboard there, so Space stays play and pause
    // instead of pressing it again. (Tab still reaches them.)
    this.timingBox.addEventListener('mousedown', (ev) => { if ((ev.target as Element).closest('button')) ev.preventDefault(); });
    root.append(this.stage, this.np, this.credit, buttons, this.toastEl, this.picker, this.marker, this.adjuster, this.expl, this.timingBox, this.menu);
    root.addEventListener('wheel', (ev) => this.onWheel(ev), { passive: false });
    root.addEventListener('mousemove', () => { if (this.free && this.returnTimer) this.armReturn(); });
    this.track.addEventListener('contextmenu', (ev) => this.onLineMenu(ev));
    // Off the lines (an instrumental song shows none): the menu for the song itself.
    this.np.addEventListener('contextmenu', (ev) => this.onSongMenu(ev));
    this.stage.addEventListener('contextmenu', (ev) => this.onSongMenu(ev));
    // While choosing, a click picks the line instead of moving the song to it.
    this.track.addEventListener('click', (ev) => {
      if (!this.choosing) return;
      ev.stopPropagation();
      const i = this.lineAt(ev.target);
      if (i < 0) return;
      if (this.marking) this.toggleMarkLine(i);
      // (Shift+click: every line from the one clicked before to this one is chosen.)
      else if (ev.shiftKey && this.lastChosen >= 0 && this.lastChosen !== i) { window.getSelection()?.removeAllRanges(); this.chooseRange(this.lastChosen, i); }
      else this.toggleChosen(i);
    }, true);
    window.addEventListener('mousedown', (ev) => this.onAnyMouseDown(ev), true);
    window.addEventListener('click', (ev) => {
      if (this.swallowClick) { this.swallowClick = false; ev.stopPropagation(); ev.preventDefault(); }
    }, true);
    // (Not a panel being typed in, the lyrics being changed or a note: clicking another app to copy
    // something from it closed it, and what was typed went, 2026-12-13.)
    window.addEventListener('blur', () => { if (!this.menu.querySelector('textarea, input') && !this.menu.classList.contains('joinmenu')) this.closeMenu(); });
    // Ahead of the app's own keys, so Esc closes these instead of leaving the screen.
    window.addEventListener('keydown', (ev) => this.onKey(ev), true);
    window.addEventListener('resize', () => { this.geoKey++; if (engine.model.kind === 'synced') this.layoutTo(this.idx); if (engine.timing) this.placeTimingPop(); if (this.menu.classList.contains('srcmenu') || this.menu.classList.contains('joinmenu')) this.placeSourceMenu(); this.placePages(); });
    if (document.fonts && document.fonts.ready) void document.fonts.ready.then(() => { this.geoKey++; }); // word widths change with the font
  }

  /** Something in the engine changed. */
  update(what: string): void {
    if (what === 'lyrics') this.engine.autoSharedTiming();
    if (what === 'lyrics' || what === 'translation') {
      // Another upload or timing for the same song: fade over instead of a visible jump.
      if (what === 'lyrics' && this.lastKind === 'synced' && this.engine.model.kind === 'synced' && !this.adjusting && !this.shifting) this.fadeNext = true;
      this.lastKind = this.engine.model.kind;
      // The lyrics' choice stays open over a redraw (a pick, or the search finishing), ticking anew.
      const choicesOpen = !this.menu.hidden && this.menu.classList.contains('srcmenu');
      this.render();
      if (choicesOpen) this.openChoices();
      else this.reopenWhenDone();
      if (this.adjusting) this.drawAdjust();
    }
    if (this.onLatinNames && this.engine.options.latinLetters) {
      const e = this.engine, names = [e.key, e.shownName(e.media.title), e.shownName(e.media.artist)].join('\n');
      if (names !== this.latinNames) { this.latinNames = names; this.onLatinNames(); }
    }
    if (what === 'track') { this.markLonger(); if (this.nodes.length && !this.jumping) this.layoutTo(this.idx); }
    if (what === 'timing') this.showTiming();
    if (what === 'choices') {
      this.showCredit();
      // Open: drawn again as answers come. Closed: opens by itself only after "Search again" in it.
      if (!this.menu.hidden && this.menu.classList.contains('srcmenu')) this.openChoices();
      else this.reopenWhenDone();
    }
    this.updateChrome();
  }

  private reopenWhenDone() {
    const e = this.engine;
    if (!this.reopenFor || this.reopenFor !== e.key || e.gathering || e.model.kind === 'loading') return;
    this.reopenFor = '';
    this.openChoices();
  }

  private button(cls: string, text: string, run: () => void): HTMLButtonElement {
    const b = el('button', cls, text);
    b.type = 'button';
    b.addEventListener('click', (ev) => { ev.stopPropagation(); run(); });
    return b;
  }

  toast(msg: string, ms = 2600): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('on');
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toastEl.classList.remove('on'), ms);
  }

  /** The host turned the AI word timing on or off (onAiTime, onAiWrite): its buttons and menus follow. */
  aiChanged(): void {
    if (!this.onAiTime && this.marking) this.stopChoosing();
    this.closeMenu();
    this.showCredit();
    this.updateChrome();
  }

  /* ---------- the buttons, for a host that draws them itself (see useOwnButtons) ---------- */

  /** Hides the buttons in the lyrics; the host shows its own, reads buttonState() and calls these. */
  useOwnButtons(on: boolean): void {
    this.root.classList.toggle('ownbtns', on);
  }

  buttonState(): ButtonState {
    const e = this.engine, m = e.model, has = !!e.key;
    const showLyrics = m.kind === 'synced' || m.kind === 'plain';
    return {
      translate: { can: has && showLyrics && e.canTranslate(), showing: e.translationVisible(), busy: e.translating },
      latin: { can: has && e.canLatinize(), on: e.options.latinLetters },
      report: { can: has && showLyrics && e.canReport() },
      genius: { can: has && !!this.onGenius },
    };
  }

  /** The Translate button: a small menu beside `near` (see report), or away with it when it's up. With only one thing
   *  to choose, as on a song not translated yet, that's done at once.
   *  `back` puts the focus on the button again, after a choice or Esc. */
  translate(near?: Box, back?: () => void): void {
    const open = this.translateMenuOpen(), list = this.engine.trChoices();
    this.closeMenu();
    if (open || !list.length) return;
    if (list.length === 1) { this.engine.chooseTr(list[0].id); if (back) back(); return; }
    const from = this.translationInfo();
    this.menu.replaceChildren(...(from ? [el('div', 'lmenu-note', from.label)] : []), ...list.map((c) => this.menuEntry(c.label, () => { this.engine.chooseTr(c.id); if (back) back(); })));
    this.menu.classList.add('trmenu');
    this.menuBack = back || null;
    this.menu.hidden = false;
    this.placeMenu(near || this.trbtn.getBoundingClientRect());
    (this.menu.querySelector('button') as HTMLElement).focus({ preventScroll: true });
  }

  translateMenuOpen(): boolean { return !this.menu.hidden && this.menu.classList.contains('trmenu'); }

  latin(): void {
    this.engine.toggleLatin();
    if (this.onLatinChange) this.onLatinChange(this.engine.options.latinLetters);
  }

  genius(): void {
    const m = this.engine.media, c = candidates(m.title, m.artist)[0];
    if (this.onGenius) this.onGenius(c ? c.t : m.title, c ? c.a : m.artist);
  }

  /** Asks about reporting the lyrics, beside `near`: a box in this page's coordinates, which may lie outside it. */
  report(near?: Box): void { this.openReport(near); }

  private updateChrome() {
    const e = this.engine, m = e.model;
    const has = !!e.key;
    this.root.classList.toggle('idle', !has);
    const showLyrics = m.kind === 'synced' || m.kind === 'plain';
    this.root.classList.toggle('has-lyrics', showLyrics);
    const title = e.shownName(e.media.title), artist = e.shownName(e.media.artist);
    if (this.npTitle.textContent !== title) this.npTitle.textContent = title;
    if (this.npArtist.textContent !== artist) this.npArtist.textContent = artist;
    const st = has ? e.statusText() : 'Nothing playing';
    if (this.npStatus.textContent !== st) this.npStatus.textContent = st;
    this.stage.classList.toggle('on', showLyrics);
    const can = has && showLyrics && e.canTranslate();
    this.trbtn.classList.toggle('on', can);
    const showing = e.translationVisible();
    this.trbtn.classList.toggle('active', showing && !e.translating);
    this.trbtn.classList.toggle('busy', e.translating);
    const label = e.translating ? 'Translating…' : 'Translate';
    if (this.trbtn.textContent !== label) this.trbtn.textContent = label;
    this.rpbtn.classList.toggle('on', has && showLyrics && e.canReport());
    this.gnbtn.classList.toggle('on', has && !!this.onGenius);
    this.latbtn.classList.toggle('on', has && e.canLatinize());
    this.latbtn.classList.toggle('active', e.options.latinLetters);
    this.latbtn.setAttribute('aria-pressed', String(e.options.latinLetters));
    this.aiWriteBtn.classList.toggle('on', has && m.kind === 'none' && !!this.onAiWrite && !!e.aiWriteRequest());
    this.giveBtn.classList.toggle('on', has && m.kind === 'none' && e.canGiveWords());
    if (this.onButtons) this.onButtons();
  }

  /* ---------- lines ---------- */

  render(): void {
    const e = this.engine, m = e.model;
    this.geoKey++; // word positions are measured again (see fillGeo)
    // (Moving the whole timing draws the lyrics again at each press: its menu stays, to press again.)
    if (this.shifting && this.shifting.song === e.key && e.canShift()) this.shifting.draw(); else this.closeMenu();
    const marking = this.marking;
    if (marking) queueMicrotask(() => this.resumeMarking(marking));
    this.stopChoosing();
    this.stopFree();
    if (this.explSong !== e.key) this.closeExplanation();
    this.track.textContent = '';
    this.nodes = [];
    this.under = null;
    this.idx = -2;
    this.held = [];
    this.showBars(-1);
    this.track.classList.toggle('plain', m.kind === 'plain');
    this.showCredit();
    const trOn = e.trShown();
    if (m.kind === 'plain') {
      for (const it of m.plain) {
        const lat = e.latinLine(it.text);
        const n = el('div', 'line plain-line', (lat ? (lat.look === 'above' ? it.text : lat.latin) : e.shown(it.text)) || ' ');
        if (lat && lat.look !== 'only') n.appendChild(el('span', 'latline', lat.look === 'above' ? lat.latin : it.text));
        const trText = trOn ? e.trOf(it) : '';
        if (trText && it.text) n.appendChild(el('span', 'tr', e.shown(trText)));
        this.track.appendChild(n); this.nodes.push(n);
      }
      this.creditUnder();
      return;
    }
    if (m.kind !== 'synced') return;
    const bsides = e.bracketSides(m.items.map((_, k) => k));
    let ix = -1;
    for (const it of m.items) {
      ix++;
      // (Lyrics timed by line: their words at guessed times, unless they're to show a line at a time.)
      // (Long words the AI timed by syllable: in their pieces, only here. Chinese and the like always: a "word" there is a whole line.)
      it.show = it.gap ? null : it.words ? inSyllables(it.words, !e.options.syllables) : it.est && !e.options.lineByLine ? it.est : null;
      // In Latin letters: the line itself, with the original small under it when that's wanted, or the Latin
      // letters small under the original. Whichever is the line lights up; small Latin letters do too.
      const lat = it.gap ? null : e.latinLine(it.show ? it.show.map((w) => w.text).join('') : it.text, it.text);
      const asIs = lat?.look === 'above', say = (s: string) => (asIs ? s : e.shown(s));
      it.latin = null;
      if (lat && it.show) {
        const said = lat.pieces ? latinWords(it.show, lat.pieces) : asIs ? it.show.map((w) => ({ ...w, text: e.shown(w.text) })) : it.show;
        if (asIs) it.latin = said; else it.show = said;
      }
      const n = el('div');
      if (it.gap) {
        n.className = 'line gap';
        for (let i = 0; i < 3; i++) n.appendChild(el('span', 'dot'));
        for (let i = 0; i < GAP_BARS; i++) n.appendChild(el('span', 'gb'));
      } else if (it.show) {
        n.className = 'line words';
        let whole: HTMLElement | null = null;
        // Words in brackets (background vocals, a second voice) go on their own smaller row under the
        // line's other words, wherever they are in it: under the line as it is, or on the left or the right
        // as set for the line. (A line all in brackets stays as it is.)
        const inBr = (w: { bg?: boolean; bgTimed?: boolean }) => !!(w.bg || w.bgTimed);
        const under = it.show.some((w) => !inBr(w) && w.text.trim()) && it.show.some(inBr) ? el('span', 'bgline') : null;
        if (under && bsides[ix]) under.classList.add('bg-' + bsides[ix]);
        const shownText: string[] = [], groups: (HTMLElement | null)[] = [];
        for (const [j, w] of it.show.entries()) {
          w.letters = undefined; w.held = undefined;
          w.under = !!under && inBr(w);
          const host = w.under ? under! : n;
          if (whole && whole.parentNode !== host) whole = null;
          const mm = say(w.text).match(/^(\s*)(.*?)(\s*)$/s)!;
          if (mm[1]) { host.appendChild(document.createTextNode(' ')); whole = null; }
          // Syllables of one word stay together when the line wraps (not where nothing has spaces: the line would run off the edge).
          const next = it.show[j + 1];
          const loose = unspaced(w.text) || (!!next && unspaced(next.text));
          if (loose && whole && unspaced(w.text)) whole = null;
          if (!whole && !loose && !mm[3] && next && !/^\s/.test(next.text)) { whole = el('span', 'wg'); host.appendChild(whole); }
          // Background vocals (in parentheses) inside the line aren't highlighted: shown as they are, a little
          // quieter. On their own row under it they light up as they're sung, guessed times or not.
          if (mm[2]) {
            const plain = w.bg && !w.under;
            const s = el('span', plain ? 'bgv' : w.bg || w.bgTimed ? 'w bgs' : 'w', mm[2]);
            (whole || host).appendChild(s);
            if (!plain) w.el = s;
            shownText[j] = mm[2]; groups[j] = whole;
          }
          if (mm[3]) { host.appendChild(document.createTextNode(' ')); whole = null; }
          // A hyphen ends the group, so a long chain ("Ha-ha-ha-ha-…") can wrap after one instead of
          // running off the edge as one unbreakable word.
          else if (whole && /[-‐‑–]$/.test(mm[2])) whole = null;
        }
        if (under) n.appendChild(under);
        // Held words: their letters move on their own. One timed in syllables is taken apart as a whole.
        if (it.words) heldWords(it.show).forEach((h, j) => {
          if (!h || h.from !== j) return;
          const ws = it.show!.slice(h.from, h.to + 1), texts = ws.map((_, k) => shownText[h.from + k]);
          const box = ws.length > 1 ? groups[h.from] : ws[0].el;
          if (!box || ws.some((w, k) => !w.el || !texts[k] || groups[h.from + k] !== groups[h.from]) || !this.lettersApart(texts)) return;
          const held = { t: h.t, end: h.end, el: box, first: ws[0] };
          ws.forEach((w, k) => { w.letters = this.splitLetters(w.el!, texts[k]); w.held = held; });
          if (ws.length > 1) box.classList.add('held');
        });
        // A letter effect: every sung word taken apart into letters (not background vocals on their own row).
        const fx = e.options.letterEffect;
        if (fx !== 'off') {
          n.classList.add('fx-' + fx);
          it.show.forEach((w, j) => {
            if (w.letters || !w.el || w.under || w.bg || !shownText[j] || !this.lettersApart([shownText[j]])) return;
            w.letters = this.splitLetters(w.el, shownText[j]);
          });
        }
      } else {
        n.className = 'line';
        n.textContent = lat && !asIs ? lat.latin : say(it.text || '');
      }
      if (it.fill) n.classList.add('fill');
      if (it.side) n.classList.add('side-' + it.side);
      if (it.sc != null && it.sc >= 0 && !it.gap && e.options.speakerColours) {
        n.style.setProperty('--hi', SINGER_COLOURS[it.sc]);
        n.style.setProperty('--fill', SINGER_COLOURS[it.sc]);
        n.style.setProperty('--lo', SINGER_COLOURS[it.sc].replace('1)', '.34)'));
      }
      if (it.who && !it.gap) {
        const who = n.insertBefore(el('span', 'who', e.shown(it.who)), n.firstChild);
        if (it.who === 'Not timed on LRCLIB') who.dataset.tr = ''; // (the app's words, not a singer: translated)
      }
      if (lat && lat.look !== 'only') n.appendChild(this.latinRow(asIs ? it.latin || lat.latin : it.text || ''));
      const trText = trOn ? e.trOf(it) : '';
      if (trText && !it.gap) n.appendChild(el('span', 'tr', e.shown(trText)));
      if (!it.gap && (lat && !asIs ? lat.latin : say(it.text || '')).length > 46) n.classList.add('long');
      if (!it.gap) {
        n.classList.add('seekable');
        n.addEventListener('click', () => { this.stopFree(); if (this.onSeek) this.onSeek(it.t); });
      }
      this.track.appendChild(n);
      this.nodes.push(n);
    }
    this.creditUnder();
    this.markLonger();
  }

  // The small line under a line: the original's letters, or the Latin ones, word by word when they're timed.
  private latinRow(what: string | Word[]): HTMLElement {
    const row = el('span', 'latline', typeof what === 'string' ? what : '');
    row.setAttribute('data-notr', '');
    if (typeof what === 'string') return row;
    let whole: HTMLElement | null = null;
    what.forEach((w, i) => {
      const [, a, word, b] = w.text.match(/^(\s*)(.*?)(\s*)$/s)!, next = what[i + 1];
      w.letters = undefined; w.held = undefined; w.el = undefined;
      w.under = true; // (its own row: not part of the line's one sweep, see fillGeo)
      if (a) { row.append(' '); whole = null; }
      if (!whole && !b && next && !/^\s/.test(next.text)) row.append(whole = el('span', 'wg'));
      if (word) (whole || row).append(w.el = el('span', 'w', word));
      if (b) { row.append(' '); whole = null; }
      else if (whole && /[-‐‑–]$/.test(word)) whole = null;
    });
    return row;
  }

  // Can this word (its timed pieces) be taken apart into letters?
  private lettersApart(pieces: string[]): boolean {
    const nfc = pieces.join('').normalize('NFC'), most = pieces.length > 1 ? MOST_LETTERS_SPLIT : MOST_LETTERS;
    return Array.from(nfc).length <= most && /\p{L}/u.test(nfc) && !/\p{M}/u.test(nfc) && LETTERS_APART.test(nfc);
  }

  // Each letter its own element.
  private splitLetters(word: HTMLElement, text: string): HTMLElement[] {
    const letters = Array.from(text.normalize('NFC')).map((c) => el('span', 'l', c));
    word.textContent = '';
    word.classList.add('lettered');
    word.append(...letters);
    return letters;
  }

  // Where the lyrics shown come from, always in view in the corner, as the lyrics wallpaper has it: the
  // source's own icon and name. A click opens a small menu above it, written as the credit: "Lyrics from
  // Unison · submitted by …" (Unison asks for both; LRCLIB's uploads carry no name), the names as links,
  // then every source's lyrics for the song to choose from (once "Search again" has them), the lyrics'
  // page, and "Search again".
  private sourceInfo(): SourceInfo | null {
    const e = this.engine, m = e.model, c = m.credit, id = Number(m.trackId), mine = m.mine;
    const yours = e.yourWordsShown(), ais = e.aiWordsShown(), both = e.joinedShown();
    if (both && m.kind === 'synced') {
      // Both sources, each credited as it is alone, and when the second takes over.
      const [x, y] = both.joined!.parts.map((p) => this.creditOf(p.credit, Number(p.id)));
      return { name: joinedName(both), icon: '', page: null, pages: [x, y].map((p) => [p.name, ...p.page!]),
        text: [...x.text.slice(0, 2), ' up to ' + (lengthText(both.joined!.at) || '0:00'), ...x.text.slice(2), ' · then from ', ...y.text.slice(1), ...(e.ownPick ? [' · your pick'] : [])] };
    }
    if (!(m.kind === 'synced' || m.kind === 'plain') || (!c && !(id > 0) && !mine && !yours && !ais)) return null;
    const b = (t: string) => el('b', '', t);
    let out: SourceInfo;
    if (yours && yours.from) {
      // A copy of a source's lyrics: theirs, with where the words are from and who to credit for them, each linked as the
      // source asks; not as the source's own, as the timing isn't. (Who timed AMLL's isn't named: that timing isn't shown.)
      const from = yours.from.parts.map((p) => this.creditOf(p.credit, Number(p.id)));
      out = { name: 'Your lyrics', icon: '', page: from.length === 1 ? from[0].page : null,
        ...(from.length > 1 ? { pages: from.map((p): [string, string, () => void] => [p.name, ...p.page!]) } : {}),
        text: [b('Your lyrics'), ' · words from ', ...from.flatMap((p, i) => [...(i ? [' + '] : []), b(p.name)]), copyMade(yours),
          ...from.flatMap((p) => (p.name === 'Unison' ? p.text.slice(2) : []))].filter(Boolean) };
    } else if (yours) out = { name: 'Your lyrics', icon: '', text: [b('Your lyrics'), yours.timed ? ' · words timed by AI' : ' · kept on this PC'], page: null };
    else if (ais) out = { name: 'The AI’s words', icon: '', text: [b('Words written by AI'), ' · a test, may be wrong'], page: null };
    else if (mine) out = { name: 'LRCLIB', icon: SOURCE_ICONS.lrclib, page: ['Open on LRCLIB', () => { if (this.onLrclib) this.onLrclib(mine); }],
      text: [e.ownTimingMade(e.key) === 'ai' ? (e.handFixedLines() ? 'Timed by AI and you' : 'Timed by AI') : 'Timed by you', ' · words from ', b('LRCLIB')] };
    else out = this.creditOf(c, id);
    if (e.ownPick) out.text.push(' · your pick');
    return out;
  }
  // Unison's credit, under the last line (see unisonNamed). The corner and its menu have it too, for every source.
  private creditUnder() {
    const e = this.engine, m = e.model, both = m.kind === 'synced' ? e.joinedShown() : null;
    const yours = both ? null : e.yourWordsShown(); // (a copy of its words names it too)
    if (!both && (m.mine || (yours && !yours.from) || e.aiWordsShown())) return;
    const named = unisonNamed(both ? both.joined!.parts.map((p) => p.credit) : yours ? yours.from!.parts.map((p) => p.credit) : [m.credit]);
    if (!named.length) return;
    const link = (text: string, title: string, page: string) => {
      const x = this.button('sm-link', text, () => { if (this.onUnison) this.onUnison(page); });
      x.title = title;
      return x;
    };
    const box = el('div', 'lcredit');
    for (const c of named) {
      const row = el('div'), who = c.name && c.key ? link(c.name, 'Open this person’s page on Unison', unisonCurator(c)) : null;
      if (who) who.setAttribute('data-notr', '');
      row.append(link('Lyrics from Unison', 'Open on Unison', unisonPage(c)), ...(who ? [' · submitted by ', who] : []));
      box.append(row);
    }
    this.track.appendChild(box);
    this.under = box;
  }
  // A source's own credit (id: LRCLIB's upload, when it's not one of the others).
  private creditOf(c: UnisonCredit | undefined, id: number): SourceInfo {
    const b = (t: string) => el('b', '', t);
    const link = (text: string, title: string, open: () => void) => {
      const x = this.button('sm-link', text, () => { this.closeMenu(); open(); });
      x.title = title;
      return x;
    };
    const unison = (page: string) => () => { if (this.onUnison) this.onUnison(page); };
    const lrclib = (n: number) => () => { if (this.onLrclib) this.onLrclib(n); };
    let out: SourceInfo;
    if (c && c.amll != null) {
      // AMLL asks for a link to it, or the name of whoever timed the lyrics: both are here.
      const who = c.amll;
      out = { name: 'AMLL TTML DB', icon: SOURCE_ICONS.amll, page: ['Open AMLL TTML DB', () => { if (this.onAmll) this.onAmll(''); }],
        text: ['Lyrics from ', b('AMLL TTML DB'), ...(who ? [' · timed by ', link(who, 'Open their page on GitHub', () => { if (this.onAmll) this.onAmll(who); })] : [])] };
    } else if (c && c.lrcred) {
      const red = c.lrcred;
      out = { name: 'lrc.red', icon: SOURCE_ICONS.lrcred, page: ['Open on lrc.red', () => { if (this.onLrcRed) this.onLrcRed(red); }], text: ['Lyrics from ', b('lrc.red')] };
    } else if (c && c.api) out = { name: 'Better Lyrics', icon: SOURCE_ICONS.better, page: ['Open betterlyrics.org', () => { if (this.onBetterLyrics) this.onBetterLyrics(); }], text: ['Lyrics from ', b('Better Lyrics')] };
    else if (c) out = { name: 'Unison', icon: SOURCE_ICONS.unison, page: ['Open on Unison', unison(unisonPage(c))],
      text: ['Lyrics from ', b('Unison'), ...(c.name && c.key ? [' · submitted by ', link(c.name, 'Open this person’s page on Unison', unison(unisonCurator(c)))] : [])] };
    else out = { name: 'LRCLIB', icon: SOURCE_ICONS.lrclib, page: ['Open on LRCLIB', lrclib(id)], text: ['Lyrics from ', b('LRCLIB')] };
    return out;
  }

  // Whose translation is on screen: in words ("Translated by Gemini", "Translation from LRCLIB"), and each one's
  // part of it, as what's said before the name; null when none is.
  private translationInfo(): { label: string; by: [string, string][] } | null {
    const t = this.engine.translationFrom();
    if (!t) return null;
    if (!t.source) return { label: 'Translated by ' + t.ai, by: [['Translated by ', t.ai]] };
    return { label: 'Translation from ' + t.source + (t.ai ? ', the rest by ' + t.ai : ''),
      by: [['Translation from ', t.source], ...(t.ai ? [['The rest translated by ', t.ai] as [string, string]] : [])] };
  }

  /** The lyrics' source for the score card: its name, its icon ('' for none), the credit line as text,
   *  and its page (the link's words and what opens it), or null with no lyrics. */
  creditCard(): { name: string; icon: string; label: string; openLabel: string; open: (() => void) | null } | null {
    const i = this.sourceInfo();
    if (!i) return null;
    return { name: i.name, icon: i.icon, label: i.text.map((t) => (typeof t === 'string' ? t : t.textContent || '')).join(''),
      openLabel: i.page ? i.page[0] : '', open: i.page ? i.page[1] : null };
  }

  private showCredit() {
    const box = this.credit, info = this.sourceInfo();
    const open = !this.menu.hidden && this.menu.classList.contains('srcmenu');
    box.textContent = '';
    box.hidden = !info;
    if (!info) { if (open) this.closeMenu(); return; }
    const tr = this.translationInfo();
    const label = info.text.map((t) => (typeof t === 'string' ? t : t.textContent)).join('') + (tr ? ' · ' + tr.label : '');
    const btn = this.button('srclogo', '', () => this.toggleSourceMenu());
    btn.title = label + ' (other lyrics, search again)';
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-haspopup', 'true');
    btn.setAttribute('aria-expanded', String(open));
    btn.classList.toggle('open', open);
    btn.append(this.sourceIcon(info.name, info.icon, 'sl-icon'));
    btn.append(el('span', 'sl-name', this.engine.aiWordsShown() ? 'Written by AI, may be wrong' : info.name));
    if (tr) {
      // The Translate icon, then who it's from as the lyrics' source is shown (nobody more when all of it is from there).
      btn.insertAdjacentHTML('beforeend', TR_ICON);
      for (const [, name] of tr.by) if (name !== info.name || tr.by.length > 1) btn.append(this.sourceIcon(name, '', 'sl-icon'), el('span', 'sl-name sl-by', name));
    }
    btn.insertAdjacentHTML('beforeend', '<svg viewBox="0 -960 960 960" aria-hidden="true"><path d="M480-528 296-344l-56-56 240-240 240 240-56 56-184-184Z"/></svg>');
    box.append(btn);
  }

  // A source's icon (from its site), or a drawn one for the person's own and "Automatic".
  private sourceIcon(name: string, icon: string, cls: string): HTMLElement {
    const src = icon || ({ LRCLIB: SOURCE_ICONS.lrclib, Unison: SOURCE_ICONS.unison, 'Better Lyrics': SOURCE_ICONS.better, 'AMLL TTML DB': SOURCE_ICONS.amll, 'lrc.red': SOURCE_ICONS.lrcred } as Record<string, string>)[name];
    if (src) {
      const img = el('img', cls);
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => { if (cls === 'sl-icon') img.remove(); else img.style.visibility = 'hidden'; }); // (the menu's names stay in line)
      img.src = src;
      return img;
    }
    const drawn = el('span', cls + ' drawn');
    drawn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + (OWN_ICONS[AIS.includes(name) ? 'The AI’s words' : name] || (name.includes(' + ') ? JOINED_ICON : OWN_ICONS.Automatic)) + '</svg>';
    return drawn;
  }

  private toggleSourceMenu() {
    if (!this.menu.hidden && this.menu.classList.contains('srcmenu')) this.closeMenu();
    else this.openSourceMenu();
  }

  // Just above the icon and name, from the side of the window they're on (again when the window's size changes).
  private placeSourceMenu() {
    const r = this.credit.getBoundingClientRect(), left = r.left + r.width / 2 < innerWidth / 2;
    this.menu.style.top = 'auto';
    this.menu.style.left = left ? Math.max(8, r.left) + 'px' : 'auto';
    this.menu.style.right = left ? 'auto' : Math.max(8, innerWidth - r.right) + 'px';
    this.menu.style.bottom = Math.max(8, innerHeight - r.top + 8) + 'px';
    this.menu.style.maxHeight = Math.max(0, r.top - 16) + 'px'; // (its list scrolls sooner in a low window)
  }

  // (Opened by itself once "Search again" has every answer, and again after each pick.)
  private openChoices() { this.openSourceMenu(); }

  // Picking lyrics shows them at once and keeps the menu open, so they can be compared; the pick stays
  // for this song ("Automatic" goes back to the usual order).
  private openSourceMenu() {
    const e = this.engine, info = this.sourceInfo();
    if (!info) return;
    this.drawSourceMenu(e, info);
  }

  // The menu: where the lyrics come from; every lyrics found for the song (each source's, as it answers);
  // the person's own (their lyrics, the AI writing them, the word timing); the source's site, and searching again.
  private drawSourceMenu(e: LyricsEngine, info: NonNullable<ReturnType<LyricsView['sourceInfo']>>) {
    // Open again over a pick: it stays as it was, scrolled where it was, without its opening animation.
    const again = !this.menu.hidden && this.menu.classList.contains('srcmenu');
    const scrolled = again ? this.menu.querySelector('.sm-list')?.scrollTop ?? 0 : 0;
    this.closeMenu();
    const head = el('div', 'sm-head');
    head.append(this.sourceIcon(info.name, info.icon, 'sm-head-ic'));
    const text = el('div', 'sm-text');
    text.append(...info.text);
    text.title = info.text.map((t) => (typeof t === 'string' ? t : t.textContent)).join('');
    head.append(text);
    for (const [said, name] of this.translationInfo()?.by || []) {
      const by = el('div', 'sm-text', said);
      by.append(el('b', '', name));
      head.append(this.sourceIcon(name, '', 'sm-head-ic'), by);
    }
    const parts: HTMLElement[] = [head];
    // Every lyrics found: the one shown has a tick; a pick stays for this song.
    const list = e.choices;
    const listBox = el('div', 'sm-list');
    listBox.setAttribute('role', 'group');
    listBox.setAttribute('aria-label', 'Lyrics for this song');
    for (const ch of list || []) {
      const b = this.button('smItem' + (ch.doubt ? ' doubt' : ''), '', () => e.choose(ch.key));
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('aria-checked', String(ch.current));
      b.title = [ch.source, ch.detail, ch.length].filter(Boolean).join(' · ');
      const both = ch.source.includes(' + '); // (two names would take the others' room)
      b.append(this.sourceIcon(ch.source, '', 'sm-ic'), el('b', '', both ? 'Combined' : ch.source), el('i', '', both ? ch.source : ch.detail));
      if (ch.length) b.append(el('span', 'sm-len', ch.length));
      b.insertAdjacentHTML('beforeend', '<svg class="sm-tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>');
      listBox.append(b);
    }
    if (e.gathering) listBox.append(el('div', 'sm-wait', list ? 'Still asking the other sources…' : 'Asking every source…'));
    else if (!list) listBox.append(el('div', 'sm-wait', 'No other lyrics found for this song.'));
    parts.push(listBox);
    if (e.siteSilent()) parts.push(el('div', 'sm-wait sm-site', 'telnes.de isn’t answering right now, so word timing and checks from there can be missing. telnes asks again by itself.'));
    // The source's site; then two icons: the lyrics (what a song with none offers, and searching again),
    // and the word timing (as in a line's menu).
    const row = el('div', 'sm-row');
    // (Lyrics from two sources: each one's icon opens its page.)
    for (const [name, label, go] of info.pages || []) {
      const site = this.button('sm-icbtn', '', () => { this.closeMenu(); go(); });
      site.title = label;
      site.setAttribute('aria-label', label);
      site.append(this.sourceIcon(name, '', 'sm-ic'));
      row.append(site);
    }
    if (info.page) {
      const [label, go] = info.page;
      const site = this.button('sm-btn', '', () => { this.closeMenu(); go(); });
      site.title = label;
      site.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 010 18M12 3a14 14 0 000 18"/></svg>');
      site.append('Website');
      row.append(site);
    }
    if (e.canJoin()) {
      const both = this.button('sm-btn', '', () => this.openJoin());
      both.title = e.joinedKept() ? 'Change the combined lyrics…' : 'Combine two sources…';
      both.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 24 24" aria-hidden="true">' + JOINED_ICON + '</svg>');
      both.append('Combine');
      row.append(both);
    }
    row.append(el('span', 'sm-gap'));
    const icon = (label: string, title: string, svg: string, open: (near: DOMRect) => void) => {
      const b = this.button('sm-icbtn' + (e.gathering && label === 'Lyrics' ? ' busy' : ''), '', () => open(b.getBoundingClientRect()));
      b.title = title;
      b.setAttribute('aria-label', label);
      b.setAttribute('aria-haspopup', 'menu');
      b.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 24 24" aria-hidden="true">' + svg + '</svg>');
      return b;
    };
    if (this.lyricsEntries(() => new DOMRect()).length) row.append(icon('Lyrics', e.gathering ? 'Lyrics (asking every source…)' : 'Lyrics: add your own, have the AI write them, or search again',
      '<path d="M4 6h10M4 10h10M4 14h6"/><path d="M18 5v10.5"/><circle cx="16" cy="16" r="2.5"/>', (near) => this.openSmallMenu(this.lyricsEntries(() => near), near)));
    if (this.timingEntries(() => new DOMRect()).length) row.append(icon('Word timing', 'Word timing: time the words, save or upload the timing, or delete it',
      '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/>', (near) => this.openTimingMenu(near)));
    parts.push(row);
    this.menu.replaceChildren(...parts);
    this.menu.classList.add('srcmenu');
    this.menu.classList.toggle('again', again);
    this.placeSourceMenu();
    this.menu.hidden = false;
    const logo = this.credit.querySelector('.srclogo');
    if (logo) { logo.classList.add('open'); logo.setAttribute('aria-expanded', 'true'); }
    listBox.scrollTop = scrolled;
    const focus = (this.menu.querySelector('[aria-checked="true"]') || this.menu.querySelector('button:not(:disabled)')) as HTMLElement | null;
    if (focus) focus.focus({ preventScroll: true });
  }

  /* ---------- timing the words by hand ---------- */

  // Asks the AI to write the words down: with the hint given (null: the one it had before, if any).
  private aiWrite(hint: string | null, over = false) {
    const e = this.engine, req = e.aiWriteRequest(over);
    if (!req || !this.onAiWrite) return;
    if (over) e.writeOverShown();
    this.onAiWrite({ ...req, hint: hint == null ? req.hint : hint.trim() });
  }

  // Writing the words of a song that has lyrics: a box for words it might get wrong, if any.
  private openAiWrite(near: DOMRect) {
    const req = this.engine.aiWriteRequest(true);
    if (!req) return;
    this.textMenu(near, {
      note: 'The AI listens to the song as it plays, then writes its words down. Names or made-up words it might get wrong help it, if you like.',
      value: req.hint, rows: 3, max: 600, placeholder: 'Names, made-up words (optional)',
      label: 'Words for the AI to listen for', go: 'Write the words', onGo: (h) => this.aiWrite(h, true),
    });
  }

  // Writing the words again: a box for words the AI got wrong or missed, given to it as a hint.
  private openAiHint(near: DOMRect) {
    const req = this.engine.aiWriteRequest();
    if (!req) return;
    this.textMenu(near, {
      note: 'Words the AI got wrong or missed: it listens for them when it writes the song down again.',
      value: req.hint, rows: 4, max: 600, placeholder: 'Names, made-up words or whole lines it got wrong',
      label: 'Words for the AI to listen for', go: 'Write again', onGo: (h) => this.aiWrite(h),
    });
  }

  // Giving the song's lyrics: a box to paste them in (or change those given before).
  private openYourWords(near: DOMRect) {
    const e = this.engine;
    if (!e.canGiveWords()) return;
    const before = e.yourWordsText(), draft = e.yourWordsDraft();
    this.textMenu(near, {
      note: (draft && !before ? 'These are the lyrics shown: put right what’s wrong, or paste others. ' : 'Paste the song’s lyrics, a line of the song per line. ')
        + 'Lines that start with a time, like [01:23.45], show timed. Press Enter inside a line to split it: words already timed keep their times. They stay on this PC and show for this song from then on.',
      value: draft, rows: 12, max: 20000, wide: true, placeholder: 'The song’s lyrics',
      label: 'The song’s lyrics', go: before ? 'Save the lyrics' : 'Add the lyrics',
      onGo: (text) => {
        if (!text.trim()) { if (before) { e.deleteYourWords(); this.toast('Your lyrics for this song are deleted.', 4000); } return; }
        if (!e.saveYourWords(text)) { this.toast('Those lyrics couldn’t be kept: no lines in them.', 4000); return; }
        this.toast(this.onAiTime && e.aiCanTime() ? 'Lyrics saved on this PC. To time the words with AI, right-click a line and choose “Song timing”.' : 'Lyrics saved on this PC.', 5000);
      },
    });
  }

  // Uploading to LRCLIB: the names to check, what goes, and a last word before it's public.
  private openUpload(near: DOMRect) {
    const d = this.engine.uploadDraft();
    if (!d || !this.onUpload) return;
    if (this.uploading) { this.toast('An upload to LRCLIB is still on its way.', 3000); return; }
    this.closeMenu();
    const field = (label: string, value: string, max: number) => {
      const box = document.createElement('input');
      box.className = 'lmenu-field';
      box.value = value;
      box.maxLength = max;
      box.spellcheck = false;
      box.setAttribute('aria-label', label);
      const row = el('label', 'lmenu-row');
      row.append(el('span', 'lmenu-label', label), box);
      return { row, box };
    };
    const title = field('Title', d.trackName, 200), artist = field('Artist', d.artistName, 200), album = field('Album', d.albumName, 200);
    const n = d.plain.split('\n').filter((l) => l.trim()).length;
    const len = lengthText(d.duration) || 'unknown';
    // (Timed lyrics: the timing goes too unless it's turned off, the words then going alone.)
    const withTimes = document.createElement('input');
    withTimes.type = 'checkbox';
    withTimes.checked = d.timing !== 'none';
    const timesRow = el('label', 'lmenu-check');
    timesRow.append(withTimes, el('span', '', 'Upload the timing too'));
    const how = () => (!withTimes.checked ? 'not timed' : d.timing === 'word' ? 'every word timed' : 'timed by line');
    const summary = el('div', 'lmenu-note');
    const sum = () => { summary.textContent = n + ' lines, ' + how() + ', ' + len + ' long.'; };
    withTimes.addEventListener('change', sum);
    sum();
    const go = this.button('lmenu-item lmenu-go', 'Upload to LRCLIB', () => {
      const names = { trackName: title.box.value, artistName: artist.box.value, albumName: album.box.value };
      if (!names.trackName.trim() || !names.artistName.trim()) { this.toast('The title and the artist are needed.', 3000); return; }
      this.closeMenu();
      this.uploading = true;
      this.onUpload!(JSON.stringify(uploadBody(d, names, withTimes.checked)));
      this.toast('Uploading to LRCLIB. It first gives a small puzzle to solve, which can take a minute.', 6000);
    });
    const enter = (ev: KeyboardEvent) => { if (ev.key === 'Enter') { ev.preventDefault(); go.click(); } };
    [title, artist, album].forEach((f) => f.box.addEventListener('keydown', enter));
    this.menu.replaceChildren(
      el('div', 'lmenu-note', (d.update ? 'LRCLIB has lyrics for this song: these go in as a new version, and it keeps the ones before. ' : '')
        + 'Everyone who uses LRCLIB will see them, and an upload can’t be taken back. Check the names match the song as it was released.'),
      el('div', 'lmenu-note', 'The words belong to whoever wrote them. Uploading them is your own choice and your own responsibility.'),
      title.row, artist.row, album.row,
      ...(d.timing !== 'none' ? [timesRow] : []),
      summary,
      go, this.menuEntry('Cancel', () => {}),
    );
    this.menu.hidden = false;
    const r = this.menu.getBoundingClientRect();
    this.menu.style.left = Math.max(8, Math.min(near.left, innerWidth - r.width - 8)) + 'px';
    this.menu.style.top = Math.max(8, Math.min(near.bottom + 6, innerHeight - r.height - 8)) + 'px';
    title.box.focus({ preventScroll: true });
  }
  /** The app's answer about an upload. */
  uploaded(ok: boolean, wait: number) {
    this.uploading = false;
    this.toast(ok ? 'Uploaded to LRCLIB. Thanks! It’s listed in Settings, under Lyrics.' : wait > 0 ? 'LRCLIB is busy: try again in ' + Math.ceil(wait / 60) + ' min.' : 'The upload to LRCLIB didn’t go through. Nothing was published.', 5000);
  }

  // Moving every line of the lyrics shown at once, a tenth of a second a press, heard as it plays. Kept for
  // this song and these lyrics only (another source of the song keeps its own timing).
  private shifting: { song: string; draw: () => void; stop: () => void } | null = null; // (its menu is open)
  private openShift(near: DOMRect) {
    const e = this.engine;
    if (!e.canShift()) return;
    this.closeMenu();
    const say = (ms: number) => ms === 0 ? 'Not moved' : (Math.abs(ms) / 1000).toFixed(1).replace(/\.0$/, '') + ' s ' + (ms > 0 ? 'later' : 'earlier');
    const now = el('div', 'lshift-now');
    now.setAttribute('aria-live', 'polite');
    const from = el('div', 'lmenu-note lshift-from');
    const draw = () => {
      const h = e.handShift();
      now.textContent = say(h.ms);
      from.textContent = h.site ? 'As telnes.de has it for these lyrics.' : '';
      from.hidden = !h.site;
      reset.disabled = h.site || h.ms === 0;
    };
    const by = (d: number) => { e.setHandShift(e.handShift().ms + d); draw(); };
    // Held down, a button goes on by itself. (The click that ends a hold isn't one more step.)
    let timer: ReturnType<typeof setTimeout> | 0 = 0, held = false;
    const stop = () => { if (timer) clearTimeout(timer); timer = 0; };
    const step = (label: string, d: number) => {
      const b = this.button('lmenu-item lshift-btn', label, () => { if (held) held = false; else by(d); });
      const again = () => { held = true; by(d); timer = setTimeout(again, SHIFT_REPEAT_MS); };
      b.title = 'Hold to keep going';
      b.addEventListener('pointerdown', (ev) => { stop(); held = false; if (ev.button === 0) timer = setTimeout(again, SHIFT_HOLD_MS); });
      for (const end of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(end, stop);
      return b;
    };
    const earlier = step('Earlier', -100), later = step('Later', 100);
    const reset = this.button('lmenu-item', 'Reset', () => { e.setHandShift(null); draw(); });
    const done = this.button('lmenu-item lmenu-go', 'Done', () => this.closeMenu());
    const row = el('div', 'lshift-row');
    row.append(earlier, now, later);
    row.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') { ev.preventDefault(); ev.stopPropagation(); by(ev.key === 'ArrowLeft' ? -100 : 100); }
    });
    this.menu.replaceChildren(
      el('div', 'lmenu-note', 'Moves every line of these lyrics. Kept for this song and these lyrics only.'),
      row, from, reset, done,
    );
    draw();
    this.shifting = { song: e.key, draw, stop };
    this.menu.hidden = false;
    const r = this.menu.getBoundingClientRect();
    this.menu.style.left = Math.max(8, Math.min(near.left, innerWidth - r.width - 8)) + 'px';
    this.menu.style.top = Math.max(8, Math.min(near.bottom + 6, innerHeight - r.height - 8)) + 'px';
    later.focus({ preventScroll: true });
  }

  // A box to type in, in the small menu, with a button that takes what's in it.
  private textMenu(near: DOMRect, o: { note: string; value: string; rows: number; max: number; wide?: boolean; placeholder: string; label: string; go: string; onGo: (text: string) => void }) {
    const single = o.rows === 1;
    this.closeMenu();
    const box = document.createElement('textarea');
    box.className = 'lmenu-hint' + (o.wide ? ' wide' : '');
    box.rows = o.rows;
    box.maxLength = o.max;
    box.value = o.value;
    box.placeholder = o.placeholder;
    box.spellcheck = false;
    box.setAttribute('aria-label', o.label);
    const go = this.button('lmenu-item lmenu-go', o.go, () => { const t = box.value; this.closeMenu(); o.onGo(t); });
    box.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && (single || ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); go.click(); } });
    this.menu.replaceChildren(el('div', 'lmenu-note', o.note), box, go, this.menuEntry('Cancel', () => {}));
    this.menu.hidden = false;
    const r = this.menu.getBoundingClientRect();
    this.menu.style.left = Math.max(8, Math.min(near.left, innerWidth - r.width - 8)) + 'px';
    this.menu.style.top = Math.max(8, Math.min(near.bottom + 6, innerHeight - r.height - 8)) + 'px';
    box.focus({ preventScroll: true });
  }

  // What can be done with the timing of the lyrics shown (near: where a window that asks first opens).
  // In groups: the timing itself, keeping or sharing it, and deleting it. (item: the line right-clicked,
  // where timing by hand starts.)
  private timingEntries(near: () => DOMRect, item?: number): HTMLElement[][] {
    const e = this.engine, mine = !!e.model.mine, yours = e.yourWordsShown(), byAi = mine && e.ownTimingMade(e.key) === 'ai';
    const again = mine || !!(yours && yours.timed), local = e.localSync();
    return groupsOf([
      local && !local.checked ? this.menuEntry('The timing is right', () => { e.checkLocalSync(true); this.toast('Timing checked: telnes-sync', 2500); }) : null,
      this.onAiTime && e.aiCanTime() ? this.menuEntry(again ? 'Time the words with AI again' : 'Time the words with AI', () => this.aiTime()) : null,
      e.canTimeWords() ? this.menuEntry(mine ? 'Time the words again yourself' : 'Time the words yourself', () => this.startTiming(item)) : null,
      e.canShift() ? this.menuEntry('Shift the whole timing…', () => this.openShift(near())) : null,
      this.onReview && e.shownSource() ? this.menuEntry(e.review() ? 'Your check…' : 'Check these lyrics…', () => this.onReview!()) : null,
      // (Last, never where the keyboard starts: it takes back what the person said.)
      local && local.checked ? this.menuEntry('Mark the timing as not checked', () => e.checkLocalSync(false)) : null,
    ], [
      mine && this.onSaveTiming ? this.menuEntry('Save timing file…', () => this.exportTiming()) : null,
      this.onUpload && e.uploadDraft() ? this.menuEntry('Upload to LRCLIB…', () => this.openUpload(near())) : null,
      this.onTelnesDe && e.telnesDeDraft() ? this.menuEntry('Send to telnes.de', () => { const d = e.telnesDeDraft(); if (d && this.onTelnesDe) this.onTelnesDe(d); }) : null,
      this.onLinkLrclib && e.canLinkLrclib() ? this.menuEntry('Link to an LRCLIB entry…', () => this.onLinkLrclib!()) : null,
    ], [
      mine ? this.menuEntry(byAi ? 'Delete the AI’s timing' : 'Delete your timing', () => this.deleteTiming(byAi, () => e.deleteOwnTiming())) : null,
      yours && yours.timed ? this.menuEntry('Delete the AI’s timing', () => this.deleteTiming(true, () => e.deleteYourTiming())) : null,
    ]);
  }

  // Who sings these lines: a speaker the lyrics name (or set before), someone else, no one in particular
  // (the middle), or as the lyrics say. Kept for this song; the first speaker goes on the left, the others
  // on the right.
  private openSpeakerMenu(lines: number[], near: DOMRect) {
    const e = this.engine, its = lines.map((i) => e.model.items[i]).filter((it) => it && !it.gap && it.text);
    if (!its.length) return;
    this.closeMenu();
    // Where the lines go: left, right (more singers on the right, each a colour of their own), the middle.
    const had = e.placesSet(lines), all = (place: string) => had.every((p) => p === place);
    const rights = new Set(e.placesSet(e.model.items.map((_, k) => k)).filter((p): p is string => !!p && /^v[2-9]$/.test(p)));
    const more = [3, 4].filter((n) => rights.has('v' + n));
    const nextRight = [3, 4].find((n) => !rights.has('v' + n));
    const where = (p: string) => (p === 'v1' ? 'on the left' : p === 'v1000' ? 'in the middle' : p === 'v2' ? 'on the right' : 'on the right, as singer ' + p.slice(1));
    const set = (place: string | null) => {
      this.stopChoosing();
      if (!e.setSpeaker(lines, place)) return;
      const them = its.length === 1 ? 'That line' : 'Those lines';
      this.toast(place == null ? 'Where the lyrics put them.' : them + ' now show ' + where(place) + '.', 3000);
    };
    const pick = (label: string, on: boolean, run: () => void) => {
      const b = this.button('lmenu-item lmenu-choice', '', () => { this.closeMenu(); run(); });
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('aria-checked', String(on));
      b.append(el('span', 'lmenu-tick'), el('span', 'lmenu-src', label));
      return b;
    };
    // Words in brackets in them (with other words): under the line as it is, or on the left or the right.
    const brLines = lines.filter((i) => { const it = e.model.items[i], ws = it && (it.words || it.est); return !!ws && ws.some((w) => w.bg || w.bgTimed) && ws.some((w) => !w.bg && !w.bgTimed && w.text.trim()); });
    const bHad = e.bracketSides(brLines), bAll = (s: 'left' | 'right' | undefined) => bHad.every((x) => x === s);
    const setB = (side: 'left' | 'right' | null) => {
      this.stopChoosing();
      if (!e.setBracketSide(brLines, side)) return;
      this.toast(side == null ? 'Words in brackets show under the line.' : 'Words in brackets show under the line, on the ' + side + '.', 3000);
    };
    const brackets = brLines.length ? [
      this.sep(),
      el('div', 'lmenu-note', 'Words in brackets'),
      pick('Under the line', bAll(undefined), () => setB(null)),
      pick('Under, on the left', bAll('left'), () => setB('left')),
      pick('Under, on the right', bAll('right'), () => setB('right')),
    ] : [];
    // A music part put by hand: after this line, or (the last line) at the end of the song.
    const lastText = e.model.items.reduce((a, it, k) => (!it.gap && it.text ? k : a), -1);
    const musicAt: number | 'end' | null = lines.length !== 1 || !e.model.items[lines[0]] || e.model.items[lines[0]].gap ? null : lines[0] === lastText ? 'end' : lines[0];
    const music = musicAt == null ? [] : [
      this.sep(),
      (() => {
        const on = e.musicPartSet(musicAt);
        const b = this.button('lmenu-item lmenu-choice', '', () => {
          this.closeMenu();
          const gaps = () => e.model.items.filter((it) => it.gap).length, before = gaps();
          if (!e.setMusicPart(musicAt, !on)) return;
          if (on) this.toast('The music part is gone.', 2500);
          else if (gaps() > before) this.toast('A music part is added.', 2500);
          else this.toast('Kept for this song, but there isn’t room for a music part there (or one is already shown).', 4000);
        });
        b.setAttribute('role', 'menuitemcheckbox');
        b.setAttribute('aria-checked', String(on));
        b.append(el('span', 'lmenu-tick'), el('span', 'lmenu-src', musicAt === 'end' ? 'Music part at the end of the song' : 'Music part after this line'));
        return b;
      })(),
    ];
    this.menu.replaceChildren(
      el('div', 'lmenu-note', its.length === 1 ? 'Where does this line go?' : 'Where do these ' + its.length + ' lines go?'),
      pick('Left', all('v1'), () => set('v1')),
      pick('Right', all('v2'), () => set('v2')),
      ...more.map((n) => pick('Right, singer ' + n, all('v' + n), () => set('v' + n))),
      pick('Middle', all('v1000'), () => set('v1000')),
      this.sep(),
      ...(nextRight != null ? [this.menuEntry('Right, another singer', () => set('v' + nextRight))] : []),
      this.menuEntry('As the lyrics say', () => set(null)),
      ...brackets,
      ...music,
      this.sep(),
      this.menuEntry('Cancel', () => {}),
    );
    this.menu.hidden = false;
    const r = this.menu.getBoundingClientRect();
    this.menu.style.left = Math.max(8, Math.min(near.left, innerWidth - r.width - 8)) + 'px';
    this.menu.style.top = Math.max(8, Math.min(near.top - r.height - 6, innerHeight - r.height - 8)) + 'px';
    const focus = (this.menu.querySelector('[aria-checked="true"]') || this.menu.querySelector('button')) as HTMLElement;
    focus.focus({ preventScroll: true });
  }

  // What can be done with the song's lyrics: the person's own, two sources together, the AI writing them, and
  // asking every source again (forgetting what was saved: for lyrics added or fixed since). Deleting comes last.
  private lyricsEntries(near: () => DOMRect): HTMLElement[][] {
    const e = this.engine, yours = e.yourWordsText(), source = e.showsSourceLyrics();
    const written = !!(e.model.kind !== 'none' && e.aiWriteRequest() && !source);
    return groupsOf([
      e.canGiveWords() ? this.menuEntry(yours ? 'Change your lyrics…' : source ? 'Correct the lyrics…' : written ? 'Use your own lyrics instead…' : 'Add the lyrics yourself…', () => this.openYourWords(near())) : null,
      e.canJoin() ? this.menuEntry(e.joinedKept() ? 'Change the combined lyrics…' : 'Combine two sources…', () => this.openJoin()) : null,
      this.onAiWrite && e.aiWriteRequest(true) ? this.menuEntry(written ? 'Write the words again with AI…' : 'Write the words with AI…', () => (written ? this.openAiHint(near()) : this.openAiWrite(near()))) : null,
      e.canSearchAgain() ? this.menuEntry('Search again on every source', () => { e.searchAgain(); this.reopenFor = e.key; }) : null,
    ], [
      e.canGiveWords() && yours ? this.menuEntry('Delete your lyrics', () => e.deleteYourWords()) : null,
      e.joinedKept() ? this.menuEntry('Delete the combined lyrics', () => { e.deleteJoined(); this.toast('The combined lyrics are deleted.', 2500); }) : null,
      this.onAiWrite && written ? this.menuEntry('Delete the AI’s words', () => e.deleteAiWritten()) : null,
    ]);
  }

  // Combining two sources' lyrics (see joinmenu.ts), in the lyrics menu's place.
  private openJoin() {
    this.closeMenu();
    this.menu.classList.add('joinmenu');
    if (!drawJoinMenu({ engine: this.engine, menu: this.menu, icon: (name, cls) => this.sourceIcon(name, '', cls), close: () => this.closeMenu(), toast: (msg, ms) => this.toast(msg, ms) })) { this.closeMenu(); return; }
    this.placeSourceMenu();
  }

  /** The word timing menu, by a place on the page. */
  openTimingMenu(near: DOMRect) { this.openSmallMenu(this.timingEntries(() => near), near); }

  // A short menu just above a button (by its right edge), with Cancel.
  private openSmallMenu(groups: HTMLElement[][], near: DOMRect) {
    if (!groups.length) return;
    this.closeMenu();
    this.menu.replaceChildren(...this.apart([...groups, [this.menuEntry('Cancel', () => {})]]));
    this.menu.hidden = false;
    const r = this.menu.getBoundingClientRect();
    this.menu.style.left = Math.max(8, Math.min(near.right - r.width, innerWidth - r.width - 8)) + 'px';
    this.menu.style.top = Math.max(8, Math.min(near.top - r.height - 6, innerHeight - r.height - 8)) + 'px';
    (this.menu.firstElementChild as HTMLElement).focus({ preventScroll: true });
  }

  // Deletes the timing made here; the AI's: it stops timing the song if it still is (its answer would
  // bring the timing back), and doesn't time it again by itself.
  private deleteTiming(byAi: boolean, run: () => void) {
    const key = this.engine.key;
    run();
    if (byAi && this.onAiForget) this.onAiForget(key);
    this.toast(byAi ? 'The AI’s timing is deleted, with what it heard of the song. It won’t time this song again unless you ask it.' : 'Your timing is deleted.', byAi ? 6000 : 3000);
  }

  private aiTime() {
    const req = this.engine.aiRequest();
    if (!req || !this.onAiTime) return;
    this.onAiTime(req);
  }

  // Marking lines the AI timed wrong: a mode like choosing lines, with its own bar at the bottom. Click
  // lines to pick them, then say what's wrong with them; pick other lines for something else. Each line
  // keeps its own marks (shown above it) while the lyrics scroll and other things are clicked; then the AI
  // times the song again, the marked lines differently. A note goes with the lines picked (with none, the
  // whole song): Gemini reads the notes first, for what to time again and who sings which lines.
  private startMarking(lines: number[]) {
    const e = this.engine;
    if (!this.onAiTime || !e.canMarkWrong()) return;
    const of = e.aiLinesOfItems();
    this.closeMenu();
    this.stopChoosing();
    this.choosing = true;
    this.marking = { key: e.key, count: this.nodes.length, of, marks: new Map(), notes: new Map(), song: '', sel: new Set(), fresh: false };
    this.startFree(true);
    this.root.classList.add('choosing', 'marking');
    this.marker.hidden = false;
    const ok = lines.filter((i) => of[i] != null);
    if (lines.length && !ok.length) this.toast(CANT_MARK, 4000);
    ok.forEach((i) => this.marking!.sel.add(i));
    this.drawMarks();
  }

  // After the lyrics are drawn again (the same song, the same lines), marking goes on where it was.
  private resumeMarking(m: NonNullable<LyricsView['marking']>) {
    const e = this.engine;
    if (this.choosing || e.key !== m.key || this.nodes.length !== m.count || !this.onAiTime || !e.canMarkWrong()) return;
    this.choosing = true;
    this.marking = m;
    this.startFree(true);
    this.root.classList.add('choosing', 'marking');
    this.marker.hidden = false;
    this.drawMarks();
  }

  private toggleMarkLine(i: number) {
    const m = this.marking;
    if (!m || !this.lineText(i).trim()) return;
    if (m.of[i] == null) { this.toast(CANT_MARK, 3000); return; }
    // After saying what's wrong, the next line clicked starts a new pick (the marks stay).
    if (m.fresh && !m.sel.has(i)) { m.sel.clear(); m.fresh = false; }
    if (m.sel.has(i)) m.sel.delete(i); else m.sel.add(i);
    this.drawMarks();
  }

  private toggleMark(fix: string) {
    const m = this.marking;
    if (!m || !m.sel.size) return;
    const all = [...m.sel].every((i) => m.marks.get(i)?.has(fix));
    for (const i of m.sel) {
      const s = m.marks.get(i) || new Set<string>();
      if (all) s.delete(fix);
      else { s.add(fix); if (fix === 'early') s.delete('late'); if (fix === 'late') s.delete('early'); }
      if (s.size) m.marks.set(i, s); else m.marks.delete(i);
    }
    m.fresh = true;
    this.drawMarks();
  }

  // A note typed: it goes with the lines picked (and the next line clicked starts a new pick), or with
  // none picked, the whole song.
  private noteTyped() {
    const m = this.marking;
    if (!m) return;
    const v = this.markNote.value;
    if (m.sel.size) { for (const i of m.sel) { if (v.trim()) m.notes.set(i, v); else m.notes.delete(i); } m.fresh = true; }
    else m.song = v;
    this.drawMarks();
  }

  // The lines picked and marked, and the bar.
  private drawMarks() {
    const m = this.marking;
    if (!m) return;
    this.nodes.forEach((n, i) => {
      n.classList.toggle('chosen', m.sel.has(i));
      const s = m.marks.get(i), note = m.notes.has(i);
      n.classList.toggle('marked', !!s || note);
      if (s || note) n.dataset.marks = tr('Marked:') + ' ' + [...FIX_LABELS.filter(([id]) => s && s.has(id)).map(([, , short]) => short), ...(note ? ['note'] : [])].map(tr).join(', ');
      else delete n.dataset.marks;
    });
    const n = m.sel.size, marked = new Set([...m.marks.keys(), ...m.notes.keys()]).size;
    // The note box shows the note of the lines picked (one they share), or the whole song's.
    const notes = [...m.sel].map((i) => m.notes.get(i) || '');
    const shown = n ? (notes.every((x) => x === notes[0]) ? notes[0] : '') : m.song;
    if (this.markNote.value !== shown) this.markNote.value = shown;
    this.markNote.placeholder = n ? (n === 1 ? 'A note about this line' : 'A note about these lines') : 'A note about the whole song';
    this.markCount.textContent = n ? (n === 1 ? '1 line picked: what’s wrong with it?' : `${n} lines picked: what’s wrong with them?`)
      : marked ? (marked === 1 ? '1 line marked. Pick more, or time again.' : `${marked} lines marked. Pick more, or time again.`)
      : 'Click the lines that are timed wrong.';
    this.markChips.forEach((b) => {
      const fix = b.dataset.fix!;
      b.disabled = !n;
      b.setAttribute('aria-pressed', String(!!n && [...m.sel].every((i) => m.marks.get(i)?.has(fix))));
    });
    this.markGo.disabled = !marked && !m.song.trim();
  }

  private async timeMarked() {
    const m = this.marking, e = this.engine;
    if (!m || !this.onAiTime) return;
    const marks = [...m.marks].sort((a, b) => a[0] - b[0]).map(([item, s]) => ({ item, fix: [...s] }));
    // Lines with the same note go together.
    const byText = new Map<string, number[]>();
    for (const [i, t] of [...m.notes].sort((a, b) => a[0] - b[0])) { const k = t.trim(); if (k) byText.set(k, [...(byText.get(k) || []), i]); }
    const notes = [...byText].map(([text, items]) => ({ items, text }));
    if (m.song.trim()) notes.push({ items: [], text: m.song.trim() });
    if (!marks.length && !notes.length) return;
    const noteText = notes.map((x) => x.text).join(' | ').slice(0, 1000);
    this.stopChoosing();
    const time = (fixes: { item: number; fix: string[]; word?: number; start?: number }[]) => {
      const req = e.aiRequest(fixes);
      // (The marks go too: asked again elsewhere (a Spotify song moves to YouTube Music first), they're made again.)
      if (req && this.onAiTime) this.onAiTime({ ...req, fixes, ...(noteText ? { note: noteText } : {}) });
      // (Never nothing at all: say it couldn't be asked.)
      if (!req && fixes.length) this.toast('The AI couldn’t be asked to time these lines again. To fix them yourself, right-click a line and choose “Adjust the timing…”.', 8000);
      return !!req;
    };
    if (!notes.length) { time(marks); return; }
    if (!e.gemini.enabled) {
      if (marks.length) { time(marks); this.toast('Timing again with your marks. Your notes weren’t read: that needs an AI key (in Settings).', 6000); }
      else this.toast('Your notes need an AI key to be read (in Settings).', 5000);
      return;
    }
    const key = e.key;
    this.toast('Reading your notes…', 60000);
    const out = await e.readTimingNotes(marks, notes);
    if (e.key !== key) return;
    if ('problem' in out) {
      if (marks.length) { time(marks); this.toast(`Your notes couldn’t be read (${out.problem}). Timing again with your marks only.`, 6000); }
      else this.toast(`Your notes couldn’t be read: ${out.problem}.`, 5000);
      return;
    }
    // The request goes with the lines as they are now; then the speakers are set (which draws them again).
    const timed = out.fixes.length ? time(out.fixes) : false;
    if (out.speakers.length) {
      const named = [...new Set(out.speakers.map((s) => norm(s.name)).filter(Boolean))];
      e.setSpeakers(out.speakers.map((s) => ({ items: s.items, name: norm(s.name) ? 'v' + Math.min(4, named.indexOf(norm(s.name)) + 1) : 'v1000' })));
    }
    const said = out.summary ? 'Understood: ' + out.summary : 'Understood.';
    // (Notes about lines that no fix could follow: said, with where those lines are.)
    const at = out.unread.map((i) => e.model.items[i]).filter(Boolean).map((it) => Math.floor(it.t / 60) + ':' + String(Math.floor(it.t % 60)).padStart(2, '0'));
    const left = at.length ? ` Your notes on the line${at.length > 1 ? 's' : ''} at ${at.slice(0, 6).join(', ')}${at.length > 6 ? '…' : ''} asked for something the AI can’t do (it can only move lines or words, or slow them down): fix ${at.length > 1 ? 'those' : 'that'} with “Adjust the timing…”.` : '';
    this.toast(said + (timed ? ' Timing again…' : out.speakers.length ? '' : ' Nothing to change.') + left, left ? 12000 : 7000);
  }

  // The keys for fine-tuning are the two right of P, wherever they are: [ and ] on an English keyboard,
  // Ü and + on a German one (which has no keys of their own for brackets). Their names are shown as this
  // keyboard has them.
  private useLayoutLabels() {
    const show = (l: string, r: string) => {
      if (l === '[' && r === ']') return;
      const swap = (t: string) => t.replace('[', l).replace(']', r);
      this.timingKeys.querySelectorAll('kbd').forEach((k) => { if (/[[\]]/.test(k.textContent || '')) k.textContent = swap(k.textContent || ''); });
      this.timingNudges.forEach((b) => { b.title = swap(b.title); });
    };
    const kb = (navigator as unknown as { keyboard?: { getLayoutMap?: () => Promise<Map<string, string>> } }).keyboard;
    const guess = () => { if (/^de(-|$)/i.test(navigator.language || '')) show('Ü', '+'); };
    if (!kb || !kb.getLayoutMap) { guess(); return; }
    kb.getLayoutMap().then((map) => {
      const l = map.get('BracketLeft'), r = map.get('BracketRight');
      if (l && r) show(l.toUpperCase(), r.toUpperCase()); else guess();
    }).catch(guess);
  }

  /* ---------- adjusting a line's word timing by hand ---------- */

  private startAdjust(item: number) {
    const e = this.engine, lt = e.lineTiming(item);
    if (!lt) return;
    this.closeMenu();
    this.stopChoosing();
    const first = lt.t.findIndex((x) => x != null);
    this.adjusting = { key: e.key, item, sel: first, after: this.adjAfter.checked, t0: lt.t.slice(), end0: lt.end.slice() };
    this.adjuster.hidden = false;
    this.root.classList.add('adjusting');
    this.drawAdjust();
    (this.adjWords.querySelector('[aria-pressed="true"]') as HTMLElement | null)?.focus({ preventScroll: true });
  }

  private stopAdjust(said: boolean) {
    const a = this.adjusting;
    if (!a) return;
    this.adjusting = null;
    this.adjuster.hidden = true;
    this.root.classList.remove('adjusting');
    this.nodes.forEach((n) => n.classList.remove('adjusted'));
    const lt = this.engine.key === a.key ? this.engine.lineTiming(a.item) : null;
    if (said && lt && lt.t.some((t, j) => t !== a.t0[j] || lt.end[j] !== a.end0[j])) this.toast('The new timing is kept.', 2500);
  }

  // The words of the line, the one picked pressed, each with when it starts.
  private drawAdjust() {
    const a = this.adjusting, e = this.engine;
    const lt = a && e.key === a.key ? e.lineTiming(a.item) : null;
    if (!a || !lt) { this.stopAdjust(false); return; }
    this.nodes.forEach((n, i) => n.classList.toggle('adjusted', i === a.item));
    const btns = lt.words.map((w, j) => {
      const t = lt.t[j], on = j === a.sel || (a.after && a.sel >= 0 && j > a.sel && t != null);
      const b = this.button('lmark-chip ladj-word', '', () => { a.sel = j; this.drawAdjust(); });
      b.append(el('span', 'ladj-w', e.shown(w.trim())), el('span', 'ladj-t', t == null ? '–' : t.toFixed(2)));
      b.disabled = t == null;
      b.setAttribute('aria-pressed', String(j === a.sel));
      if (on && j !== a.sel) b.classList.add('ladj-with');
      return b;
    });
    const had = this.adjuster.contains(document.activeElement) && (document.activeElement as HTMLElement).classList.contains('ladj-word');
    this.adjWords.replaceChildren(...btns);
    if (had) (this.adjWords.querySelector('[aria-pressed="true"]') as HTMLElement | null)?.focus({ preventScroll: true });
    const w = a.sel >= 0 ? lt.words[a.sel].trim() : '';
    this.adjText.textContent = w ? '“' + e.shown(w) + '”' + (a.after ? ' and the words after it: ' : ': ') + 'move it earlier or later.' : 'Click a word, then move it earlier or later.';
    this.adjEarlier.disabled = this.adjLater.disabled = a.sel < 0;
    this.adjUndo.disabled = lt.t.every((t, j) => t === a.t0[j] && lt.end[j] === a.end0[j]);
  }

  // Moves the word picked (and the words after it, if so) by d seconds: never before the word before
  // it, and alone, never past the next one. The word before ends by then.
  private nudge(d: number) {
    const a = this.adjusting, e = this.engine;
    const lt = a && e.key === a.key ? e.lineTiming(a.item) : null;
    if (!a || !lt || a.sel < 0 || lt.t[a.sel] == null) return;
    const t = lt.t.slice(), end = lt.end.slice(), j = a.sel, n = t.length;
    let p = j - 1; while (p >= 0 && t[p] == null) p--;
    let q = j + 1; while (q < n && t[q] == null) q++;
    const to = a.after ? n - 1 : j;
    let by = d;
    if (p >= 0 && t[j]! + by < t[p]! + MIN_ADJUSTED) by = t[p]! + MIN_ADJUSTED - t[j]!;
    if (t[j]! + by < 0) by = -t[j]!;
    if (!a.after && q < n && t[j]! + by > t[q]! - MIN_ADJUSTED) by = t[q]! - MIN_ADJUSTED - t[j]!;
    by = Math.round(by * 100) / 100;
    if (Math.abs(by) < 0.01) { this.toast(d < 0 ? 'It can’t start before the word before it.' : 'It can’t start after the next word.', 2500); return; }
    for (let k = j; k <= to; k++) {
      if (t[k] != null) t[k] = Math.round((t[k]! + by) * 100) / 100;
      if (end[k] != null) end[k] = Math.round((end[k]! + by) * 100) / 100;
    }
    // (The word before goes out when this one starts; moved alone, this one by the next one's start.)
    if (p >= 0 && end[p] != null && end[p]! > t[j]!) end[p] = end[p]! - t[p]! > 0.05 && t[j]! > t[p]! ? t[j] : null;
    if (!a.after && q < n && end[j] != null && end[j]! > t[q]!) end[j] = t[q];
    if (!e.setLineTiming(a.item, t, end)) { this.toast('That timing couldn’t be kept.', 2500); return; }
    this.drawAdjust();
  }

  private undoAdjust() {
    const a = this.adjusting;
    if (!a || this.engine.key !== a.key) return;
    if (this.engine.setLineTiming(a.item, a.t0, a.end0)) { this.toast('The line is back as it was.', 2500); this.drawAdjust(); }
  }

  // Plays the line from a moment before it.
  private playAdjusted() {
    const a = this.adjusting, lt = a ? this.engine.lineTiming(a.item) : null;
    const first = lt ? lt.t.find((x) => x != null) : null;
    if (first == null) return;
    this.seekTo(Math.max(0, first - 1.5));
    if (this.onPlaying) this.onPlaying(true);
  }

  // "Timed wrong…" on lines chosen: they become the lines picked for marking.
  private markChosen() {
    this.startMarking([...this.chosen].sort((a, b) => a - b));
  }

  private async startTiming(item?: number) {
    await this.engine.fetchTimedUpload();
    if (!this.engine.startTiming()) { this.toast('LRCLIB\'s lyrics for this song couldn\'t be loaded, so they can\'t be timed now. Try again.', 5000); return; }
    // From a line's menu: that line is picked (and the song goes to it).
    const q = item != null ? this.engine.timingLineOf(item) : null;
    if (q != null) this.pickedLine(q);
    this.toast(q != null ? 'Click a word to mark where it starts and ends' : 'Pick a line, then click a word to mark where it starts and ends', 5000);
  }
  private seekTo(t: number) {
    const d = this.engine.media.duration;
    if (this.onSeek) this.onSeek(Math.max(0, d > 0 ? Math.min(t, d - 0.05) : t));
  }
  private pickedLine(i: number) {
    const to = this.engine.pickLine(i);
    if (to != null) this.seekTo(to);
  }
  private pickedWord(i: number, j: number) {
    const to = this.engine.pickWord(i, j);
    if (to != null) this.seekTo(to);
  }
  private markTiming(which: 'start' | 'end') {
    const p = which === 'start' ? this.engine.markStart() : this.engine.markEnd();
    const n = p ? '' : this.engine.takeTimingNote();
    if (p || n) this.toast(p || n, 7000);
  }
  // Moves the picked word's start or end by the step, then plays that bit: from the new start, or up to
  // the new end, so the change is heard at once.
  private nudgeTiming(which: 'start' | 'end', dir: -1 | 1) {
    const p = this.engine.nudgeWord(which, dir * this.timingStep);
    const n = p ? '' : this.engine.takeTimingNote();
    if (p || n) { this.toast(p || n, 7000); if (p) return; }
    const s = this.engine.timing;
    if (!s || s.word < 0) return;
    const st = s.starts[s.line][s.word], en = s.ends[s.line][s.word];
    if (which === 'start' && st != null) this.playBit(st, 0.8);
    else if (which === 'end' && en != null) this.playBit(Math.max(st ?? 0, en - 0.8), en - Math.max(st ?? 0, en - 0.8));
  }
  private playBit(from: number, seconds: number) {
    this.seekTo(from);
    this.previewUntil = from + seconds;
    this.previewLand = null;
    this.previewSeen = false;
    this.previewFrom = performance.now() + 300;
    if (this.onPlaying) this.onPlaying(true);
  }
  private saveTiming() {
    if (this.engine.saveTiming()) this.toast('Timing saved. It shows for this song from now on.');
  }
  // Close (or Esc): with marks not saved yet, a second press within a few seconds throws them away.
  private cancelTiming() {
    const s = this.engine.timing;
    if (s && s.changed && performance.now() - this.timingCloseAt > 3000) {
      this.timingCloseAt = performance.now();
      this.toast('Not saved yet. Press Close again to throw away what you marked.');
      return;
    }
    this.previewUntil = 0;
    this.engine.stopTiming();
  }
  private exportTiming() {
    const f = this.engine.ownTimingFile();
    if (f && this.onSaveTiming) this.onSaveTiming(f.name, f.text);
  }

  /** The keys while timing; the host passes them on too when its own window has the focus. True: used. */
  timingKey(ev: KeyboardEvent): boolean {
    if (!this.engine.timing || !this.menu.hidden || ev.ctrlKey || ev.metaKey || ev.altKey) return false;
    const pos = this.engine.position();
    if (ev.key === 'ArrowLeft') {
      this.previewUntil = 0;
      this.seekTo(pos - (ev.shiftKey ? 30 : 5));
      return true;
    }
    if (ev.key === 'ArrowRight') {
      // →: plays the next 5 s; Shift+→: just goes 5 s on, like ← goes back.
      if (ev.shiftKey) { this.previewUntil = 0; this.seekTo(pos + 5); }
      else if (!ev.repeat) this.playFor(5);
      return true;
    }
    if (ev.code === 'Comma' || ev.code === 'Period') {
      // Small steps to find the exact spot: back, paused there; or forward, playing the bit stepped over
      // and stopping exactly where it ends.
      const step = ev.shiftKey ? 0.1 : 0.5;
      if (ev.code === 'Period') { this.playFor(step, pos + step); return true; }
      this.previewUntil = 0;
      if (this.onPlaying) this.onPlaying(false); // (the host knows whether it's playing)
      this.seekTo(pos - step);
      return true;
    }
    if (ev.key === 'Escape') {
      if (!ev.repeat) this.cancelTiming();
      return true;
    }
    // [ ] (Ü + on a German keyboard: the same two keys): the picked word's start earlier or later by the
    // step; with Shift, its end.
    if (ev.code === 'BracketLeft' || ev.code === 'BracketRight') {
      this.nudgeTiming(ev.shiftKey ? 'end' : 'start', ev.code === 'BracketLeft' ? -1 : 1);
      return true;
    }
    if (ev.code === 'KeyS' && !ev.shiftKey) { if (!ev.repeat) this.markTiming('start'); return true; }
    if (ev.code === 'KeyE' && !ev.shiftKey) { if (!ev.repeat) this.markTiming('end'); return true; }
    if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
      if (this.engine.stepWord(ev.key === 'ArrowUp' ? -1 : 1)) {
        const s = this.engine.timing!, st = s.starts[s.line][s.word];
        if (st != null) this.seekTo(Math.max(0, st - 0.5));
      }
      return true;
    }
    return false;
  }
  // →: plays from here for a few seconds, then pauses (and with .: lands exactly where the step ends,
  // as the pause comes a moment late). Pausing (or moving) meanwhile ends that.
  private previewSeen = false;
  private previewLand: number | null = null;
  private playFor(seconds: number, landAt: number | null = null) {
    this.previewUntil = this.engine.position() + seconds;
    this.previewLand = landAt;
    this.previewSeen = false;
    if (this.onPlaying) this.onPlaying(true);
    this.tickTiming();
  }
  private tickTiming() {
    const pos = this.engine.position(), playing = this.engine.clock.playing;
    if (this.previewUntil) {
      if (playing) this.previewSeen = true;
      else if (this.previewSeen) this.previewUntil = 0;
      if (playing && pos >= this.previewUntil && performance.now() >= this.previewFrom) {
        this.previewUntil = 0;
        if (this.onPlaying) this.onPlaying(false);
        if (this.previewLand != null) this.seekTo(this.previewLand);
      }
    }
    this.timingPos.textContent = clockText(pos);
    this.timingPos.classList.toggle('playing', playing);
  }

  // The song's lines; the picked one stands out, with its picked word's Start and End under that word.
  private showTiming() {
    const s = this.engine.timing;
    this.root.classList.toggle('timing', !!s);
    this.timingBox.hidden = !s;
    if (!s) {
      this.timingFor = null;
      this.timingLines.textContent = '';
      this.timingCentered = -1;
      this.previewUntil = 0;
      if (this.timingTicker) { clearInterval(this.timingTicker); this.timingTicker = 0; }
      return;
    }
    this.closeMenu();
    if (!this.timingTicker) this.timingTicker = window.setInterval(() => this.tickTiming(), 20);
    if (this.timingFor !== s) {
      this.timingFor = s;
      this.timingRows = [];
      this.timingWords = [];
      this.timingLines.replaceChildren(...s.lines.map((_, i) => {
        const row = el('div', 'tl');
        row.addEventListener('click', () => this.pickedLine(i));
        const t = s.lineTimes[i];
        row.appendChild(el('span', 'tl-time', t != null ? clockText(t, false) : ''));
        const words = el('span', 'tl-words');
        this.timingWords.push(s.words[i].map((w, j) => {
          const b = el('button', 'tw', this.engine.shown(w).trim());
          b.type = 'button';
          b.addEventListener('click', (ev) => { ev.stopPropagation(); this.pickedWord(i, j); });
          words.appendChild(b);
          return b;
        }));
        row.appendChild(words);
        this.timingRows.push(row);
        return row;
      }));
      this.timingCentered = -1;
    }
    s.lines.forEach((_, i) => {
      this.timingRows[i].classList.toggle('cur', i === s.line);
      this.timingRows[i].classList.toggle('timed', s.starts[i].some((t) => t != null));
      this.timingWords[i].forEach((b, j) => {
        const picked = i === s.line && j === s.word;
        b.classList.toggle('set', s.starts[i][j] != null);
        b.classList.toggle('ended', s.ends[i][j] != null);
        b.classList.toggle('picked', picked);
        b.setAttribute('aria-pressed', String(picked));
      });
    });
    const { done, total } = this.engine.timingProgress();
    this.timingCount.textContent = `${done} of ${total} words timed`;
    this.timingSave.disabled = !this.engine.canSaveTiming();
    this.timingHint.textContent = s.line < 0 ? 'Pick a line to time'
      : s.word < 0 ? 'Click a word in it'
        : 'Find where the word starts and press Start, then where it ends and press End. − and + fine-tune them';
    this.placeTimingPop();
    this.tickTiming();
    // The picked line in the middle. Only this list scrolls: scrollIntoView would also scroll the app's window.
    if (s.line >= 0 && s.line !== this.timingCentered) {
      this.timingCentered = s.line;
      const box = this.timingLines, at = box.getBoundingClientRect(), row = this.timingRows[s.line].getBoundingClientRect();
      box.scrollTo({ top: box.scrollTop + row.top - at.top - (box.clientHeight - row.height) / 2, behavior: this.calm.matches ? 'auto' : 'smooth' });
    }
  }
  private placeTimingPop() {
    const s = this.engine.timing, pop = this.timingPop;
    const w = s && s.line >= 0 && s.word >= 0 ? this.timingWords[s.line][s.word] : null;
    if (!s || !w) { pop.remove(); return; }
    const st = s.starts[s.line][s.word], en = s.ends[s.line][s.word];
    this.timingStart.textContent = st != null ? 'Start ' + clockText(st) : 'Start';
    this.timingEnd.textContent = en != null ? 'End ' + clockText(en) : 'End';
    // (A start from before, the AI's say, is Start's to check first: End only once it's marked here.)
    const marked = s.marked[s.line][s.word];
    this.timingStart.classList.toggle('next', st == null || !marked);
    this.timingEnd.classList.toggle('next', st != null && marked && en == null);
    this.timingEnd.disabled = st == null;
    for (const b of this.timingNudges) b.disabled = st == null;
    for (const b of this.timingStepBtns) {
      const on = Number(b.dataset.step) === this.timingStep;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    if (pop.parentNode !== this.timingLines) this.timingLines.appendChild(pop);
    const box = this.timingLines.getBoundingClientRect(), r = w.getBoundingClientRect();
    const half = pop.offsetWidth / 2, x = r.left + r.width / 2 - box.left;
    pop.style.left = Math.max(half + 8, Math.min(box.width - half - 8, x)) + 'px';
    pop.style.top = r.bottom - box.top + this.timingLines.scrollTop + 8 + 'px';
  }

  // Lyrics timed for a longer version: their lines run past this song's end. The first line that
  // can't come any more gets a small "Lyrics from a longer version" label, and from there on the
  // lines are quieter, so the end of the song doesn't look like the lyrics broke off.
  private markLonger() {
    const e = this.engine, on = e.longerVersion(), D = e.media.duration;
    if (e.model.kind !== 'synced') return;
    let first = true;
    e.model.items.forEach((it, i) => {
      const n = this.nodes[i];
      if (!n) return;
      const beyond = on && !it.gap && it.t >= D - 0.5;
      n.classList.toggle('beyond', beyond);
      const old = n.querySelector(':scope > .endnote');
      if (beyond && first) {
        first = false;
        if (!old) n.insertBefore(el('span', 'who endnote', 'Lyrics from a longer version'), n.firstChild).dataset.tr = '';
      } else if (old) old.remove();
    });
  }

  private layoutTo(idx: number, staggered = false) {
    // (Lyrics without times have no line being sung: they scroll by themselves, see tick. Laid out around a line, all but
    // the first few were hidden for good, as soon as the song's length came after them, 2027-01-01.)
    if (this.engine.model.kind !== 'synced') return;
    this.idx = idx;
    const focus = Math.max(0, idx), light = document.documentElement.classList.contains('light');
    this.nodes.forEach((n, i) => {
      const d = i - focus, ad = Math.abs(d);
      const isActive = idx >= 0 && (d === 0 || this.held.includes(i));
      n.classList.toggle('active', isActive);
      n.classList.toggle('far', ad > 5);
      let op: number;
      if (isActive) op = 1;
      else if (idx < 0 && d === 0) op = 0.55;
      else op = Math.max(0, (d < 0 ? 0.42 : 0.52) - (ad - 1) * 0.08);
      if (!isActive && n.classList.contains('beyond') && !n.querySelector(':scope > .endnote')) op *= 0.55;
      n.style.opacity = String(op);
      // (Each blurred line costs a pass every frame: the faintest, hardly visible, aren't blurred.)
      n.style.filter = isActive || op < 0.12 ? 'none'
        : light ? (ad >= 3 ? `blur(${Math.min(2.5, (ad - 2) * 0.9)}px)` : 'none')
        : `blur(${Math.min(MOST_BLUR_EM, ad * BLUR_EM).toFixed(3)}em)`;
      if (!isActive) n.style.scale = '';
      if (!isActive && n.classList.contains('words')) {
        for (const s of Array.from(n.querySelectorAll('.w')) as (HTMLElement & { lwLift?: string })[]) { s.classList.remove('sung', 'glow'); s.style.transform = ''; s.lwLift = ''; }
        for (const s of Array.from(n.querySelectorAll('.wg.glow'))) s.classList.remove('glow');
        for (const s of Array.from(n.querySelectorAll('.l')) as (HTMLElement & { lwWave?: string })[]) { s.style.transform = ''; s.classList.remove('lg'); s.lwWave = ''; }
      }
    });
    if (this.under) this.under.classList.toggle('far', this.nodes.length - focus > 5); // (as a line there would be)
    const n = this.nodes[focus];
    if (!n) return;
    const y = this.stage.clientHeight * 0.47 - (n.offsetTop + n.offsetHeight / 2), shift = y - this.followY;
    this.followY = y;
    if (this.free) return;
    if (staggered && !this.calm.matches && Math.abs(shift) >= 1) this.scrollInTurn(focus, y, shift);
    else this.track.style.transform = `translateY(${y}px)`;
  }

  // The list as a whole goes to its new place at once, and each line in view starts from where it
  // was and follows, the lower ones a moment later. A line that comes quickly after the last one
  // adds to the movement still running ('add'), so nothing jumps.
  private scrollInTurn(focus: number, y: number, shift: number) {
    this.track.style.transition = 'none';
    this.track.style.transform = `translateY(${y}px)`;
    void this.track.offsetHeight; // apply the new position before turning the animation back on
    this.track.style.transition = '';
    const rows = this.under ? [...this.nodes, this.under] : this.nodes;
    for (let i = Math.max(0, focus - SCROLL_LINES); i <= Math.min(rows.length - 1, focus + SCROLL_LINES); i++) {
      const behind = Math.max(0, (shift < 0 ? i - focus : focus - i) + 1); // (going back a line, the upper ones follow)
      rows[i].animate([{ translate: `0 ${-shift}px` }, { translate: '0 0' }], {
        duration: SCROLL_MS, delay: behind * SCROLL_STAGGER_MS, easing: SCROLL_EASE, fill: 'backwards', composite: 'add',
      });
    }
  }

  /* ---------- scrolling through the lyrics ---------- */

  private startFree(browsing: boolean) {
    if (!this.free) { this.free = true; this.freeY = this.followY; }
    if (browsing) this.root.classList.add('browsing');
    if (this.returnTimer) clearTimeout(this.returnTimer);
    this.returnTimer = 0;
  }

  private stopFree() {
    if (this.returnTimer) clearTimeout(this.returnTimer);
    this.returnTimer = 0;
    if (!this.free) return;
    this.free = false;
    this.root.classList.remove('browsing');
    this.track.classList.remove('scrolling');
    this.track.style.transform = `translateY(${this.followY}px)`;
  }

  private armReturn() {
    if (this.returnTimer) clearTimeout(this.returnTimer);
    this.returnTimer = 0;
    if (this.choosing || !this.menu.hidden) return;
    this.returnTimer = setTimeout(() => this.stopFree(), RETURN_AFTER_MS);
  }

  private onWheel(ev: WheelEvent) {
    if (!this.nodes.length || this.expl.contains(ev.target as Node) || this.engine.timing) return; // (the timing list scrolls itself)
    if (!this.menu.hidden && this.menu.contains(ev.target as Node)) return; // (a long menu scrolls itself)
    ev.preventDefault();
    // (A menu being typed in stays open: the lyrics scroll behind it.)
    if (!this.menu.querySelector('textarea, input') && !this.menu.classList.contains('joinmenu')) this.closeMenu();
    this.startFree(true);
    this.track.classList.add('scrolling');
    const middle = this.stage.clientHeight * 0.47;
    const first = this.nodes[0], last = this.nodes[this.nodes.length - 1];
    const top = middle - (first.offsetTop + first.offsetHeight / 2), bottom = middle - (last.offsetTop + last.offsetHeight / 2);
    const moved = ev.deltaMode === 1 ? ev.deltaY * 40 : ev.deltaY;
    this.freeY = Math.min(top, Math.max(bottom, this.freeY - moved));
    this.track.style.transform = `translateY(${this.freeY}px)`;
    this.armReturn();
  }

  /* ---------- explaining lines ---------- */

  private lineAt(target: EventTarget | null): number {
    const n = (target as HTMLElement | null)?.closest?.('.line') as HTMLElement | null | undefined;
    if (!n || n.classList.contains('gap')) return -1;
    return this.nodes.indexOf(n);
  }

  // The words of a line as Gemini should read them: the original, never the Latin letters.
  private lineText(i: number): string {
    const m = this.engine.model;
    return String((m.kind === 'plain' ? m.plain[i]?.text : m.items[i]?.text) || '');
  }

  private onLineMenu(ev: MouseEvent) {
    ev.preventDefault();
    ev.stopPropagation();
    if (this.choosing) return;
    const i = this.lineAt(ev.target);
    if (i < 0 || !this.lineText(i).trim()) return;
    this.closeMenu();
    this.menuLine = i;
    this.startFree(false);
    this.nodes[i].classList.add('picked');
    const e = this.engine;
    // What's about this line, and the song's own entries on two pages. (Messages name "Adjust the timing…",
    // "Mark as timed wrong…", "Song lyrics" and "Song timing".)
    const near = () => this.nodes[i].getBoundingClientRect();
    this.openPages(groupsOf([
      this.menuEntry('Explain line', () => this.explainLines([i])), this.menuEntry('Choose more lines', () => this.startChoosing(i)),
      e.model.kind === 'synced' ? this.menuEntry('Speaker or music part…', () => this.openSpeakerMenu([i], near())) : null,
      e.lineTiming(i) ? this.menuEntry('Adjust the timing…', () => this.startAdjust(i)) : null,
      this.onAiTime && e.canMarkWrong() ? this.menuEntry('Mark as timed wrong…', () => this.startMarking([i])) : null,
    ]), this.songPages(near, i), { x: ev.clientX, y: ev.clientY });
  }

  // Right-click where there's no line: what the song itself offers, on the same two pages as a line's menu
  // (with only one of them, as on a song with no lyrics, its entries at once).
  private onSongMenu(ev: MouseEvent) {
    ev.preventDefault();
    if (this.choosing || !this.engine.key) return;
    const near = new DOMRect(ev.clientX, ev.clientY, 0, 0), pages = this.songPages(() => near), at = { x: ev.clientX, y: ev.clientY };
    if (!pages.length) return;
    this.closeMenu();
    if (pages.length === 1) this.openPages(pages[0].groups, [], at); else this.openPages([], pages, at);
  }

  private songPages(near: () => DOMRect, item?: number): MenuPage[] {
    return [{ label: 'Song lyrics', groups: this.lyricsEntries(near) }, { label: 'Song timing', groups: this.timingEntries(near, item) }].filter((p) => p.groups.length);
  }

  // A right-click's menu: its own entries, then the pages, each opening in the menu's place with the way back on
  // top. (Not beside it: the lyrics are often a narrow panel, with no room there.)
  private openPages(own: HTMLElement[][], pages: MenuPage[], at: { x: number; y: number }) {
    const turn = (rows: HTMLElement[], up: (() => void) | null, focus: HTMLElement) => {
      this.menuUp = up;
      this.menu.replaceChildren(...rows);
      this.menu.scrollTop = 0;
      this.placePages();
      focus.focus();
    };
    const doors = pages.map((p) => {
      const door = this.entry(p.label, () => {
        this.menuTurned = performance.now();
        this.menu.style.minWidth = this.menu.offsetWidth + 'px'; // (the same menu: it doesn't get narrower)
        const back = this.entry(p.label, home);
        back.classList.add('lmenu-back');
        back.title = 'Back';
        back.replaceChildren(chevron('M14.5 6l-6 6 6 6'), el('span', 'lmenu-text', p.label));
        turn([back, this.sep(), ...this.apart(p.groups)], home, p.groups[0][0]);
      });
      const home = () => { this.menuTurned = performance.now(); turn(first, null, door); };
      door.setAttribute('aria-haspopup', 'menu');
      door.append(chevron('M9.5 6l6 6-6 6'));
      return door;
    });
    const first = this.apart(groupsOf(...own, doors));
    this.menu.classList.add('lmenu-pages');
    this.menuAt = at;
    this.menu.hidden = false;
    turn(first, null, first[0]);
  }

  // By where it was clicked, all of it inside the window; once more when its words are in the app's language
  // (i18n.js changes them right after they're put in, before anything is drawn).
  private placePages() {
    const put = () => {
      if (!this.menuAt || this.menu.hidden) return;
      this.menu.style.left = '8px'; // (near the right edge it would be squeezed, and measured too narrow)
      const { offsetWidth: w, offsetHeight: h } = this.menu; // (its full size: it opens a little smaller, growing)
      this.menu.style.left = Math.max(8, Math.min(this.menuAt.x, innerWidth - w - 8)) + 'px';
      this.menu.style.top = Math.max(8, Math.min(this.menuAt.y, innerHeight - h - 8)) + 'px';
    };
    put();
    queueMicrotask(put);
  }

  // Asks first, in the same small menu, above the flag. A timing fitted here from another version
  // isn't LRCLIB's mistake, so that's offered without its timing instead of reported.
  private openReport(near?: Box) {
    const e = this.engine, m = e.model;
    this.closeMenu();
    const fitted = m.kind === 'synced' && m.fit, credit = m.credit;
    this.menu.replaceChildren(
      el('div', 'lmenu-note', credit
        ? 'These lyrics come from Unison. Wrong lines can be reported or fixed on their page there.'
        : fitted
        ? 'This timing was fitted here from another version of the song, so LRCLIB’s lyrics aren’t wrong.'
        : 'Report these lyrics as wrong to LRCLIB? They’re hidden for the rest of this play.'),
      credit ? this.menuEntry('Open on Unison', () => { if (this.onUnison) this.onUnison(unisonPage(credit)); })
        : fitted ? this.menuEntry('Show without timing', () => e.unsync()) : this.menuEntry('Report', () => void e.report()),
      this.menuEntry('Cancel', () => {}),
    );
    this.menu.hidden = false;
    this.placeMenu(near || this.rpbtn.getBoundingClientRect());
    (this.menu.querySelector('button') as HTMLElement).focus({ preventScroll: true });
  }

  // Beside a button: above it, or below it when there's no room above (a host's button over the lyrics).
  private placeMenu(b: Box) {
    const r = this.menu.getBoundingClientRect();
    this.menu.style.left = Math.max(8, Math.min(b.right - r.width, innerWidth - r.width - 8)) + 'px';
    const above = b.top - r.height - 8;
    this.menu.style.top = (above >= 8 ? above : Math.max(8, Math.min(b.bottom + 8, innerHeight - r.height - 8))) + 'px';
  }

  // An entry that closes the menu and does something.
  private menuEntry(label: string, run: () => void): HTMLButtonElement { return this.entry(label, () => { this.closeMenu(); run(); }); }
  private entry(label: string, run: () => void): HTMLButtonElement {
    const b = this.button('lmenu-item', '', run);
    b.setAttribute('role', 'menuitem');
    const icon = MENU_ICONS.find(([re]) => re.test(label));
    if (icon) {
      const ic = el('span', 'lmenu-ic');
      ic.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icon[1]}</svg>`; // (fixed shapes, below)
      b.append(ic);
    }
    b.append(el('span', 'lmenu-text', label));
    if (/^Delete\b/.test(label)) b.classList.add('lmenu-danger');
    return b;
  }
  private sep() { const s = el('div', 'lmenu-sep'); s.setAttribute('role', 'separator'); return s; }
  // The groups of a menu, a line between.
  private apart(groups: HTMLElement[][]): HTMLElement[] { return groups.flatMap((g, n) => (n ? [this.sep(), ...g] : g)); }

  private closeMenu() {
    // (The lyrics' choice is a panel in a fixed place; the other menus open where they're asked for.)
    this.menu.classList.remove('lmenu-panel', 'again', 'srcmenu', 'trmenu', 'joinmenu', 'lmenu-pages');
    this.menuBack = this.menuUp = this.menuAt = null;
    this.menuTurned = -Infinity;
    if (this.shifting) { this.shifting.stop(); this.shifting = null; }
    this.menu.style.right = this.menu.style.bottom = this.menu.style.maxHeight = this.menu.style.minWidth = '';
    const logo = this.credit.querySelector('.srclogo');
    if (logo) { logo.classList.remove('open'); logo.setAttribute('aria-expanded', 'false'); }
    if (this.menu.hidden) return;
    this.menu.hidden = true;
    if (this.nodes[this.menuLine]) this.nodes[this.menuLine].classList.remove('picked');
    this.menuLine = -1;
    if (!this.choosing) { if (this.root.classList.contains('browsing')) this.armReturn(); else this.stopFree(); }
  }

  private startChoosing(first: number) {
    this.choosing = true;
    this.chosen.clear();
    this.lastChosen = -1;
    this.startFree(true);
    this.root.classList.add('choosing');
    this.picker.hidden = false;
    this.pickerMark.hidden = !(this.onAiTime && this.engine.canMarkWrong());
    this.pickerSpeaker.hidden = this.engine.model.kind !== 'synced';
    this.toggleChosen(first);
  }

  private toggleChosen(i: number) {
    if (!this.lineText(i).trim()) return;
    if (this.chosen.has(i)) this.chosen.delete(i); else this.chosen.add(i);
    this.nodes[i].classList.toggle('chosen', this.chosen.has(i));
    this.lastChosen = i;
    this.chosenCount();
  }

  // Every line with words from a to b (either way round) chosen.
  private chooseRange(a: number, b: number) {
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) {
      if (!this.nodes[i] || !this.lineText(i).trim()) continue;
      this.chosen.add(i);
      this.nodes[i].classList.add('chosen');
    }
    this.lastChosen = b;
    this.chosenCount();
  }

  private chosenCount() {
    const n = this.chosen.size;
    this.pickerCount.textContent = n === 1 ? '1 line chosen. Shift+click another to choose the lines between' : `${n} lines chosen`;
    this.pickerGo.disabled = this.pickerMark.disabled = this.pickerSpeaker.disabled = !n;
  }

  private stopChoosing() {
    if (!this.choosing) return;
    this.choosing = false;
    this.chosen.forEach((i) => { if (this.nodes[i]) this.nodes[i].classList.remove('chosen'); });
    this.chosen.clear();
    if (this.marking) this.nodes.forEach((n) => { n.classList.remove('chosen', 'marked'); delete n.dataset.marks; });
    this.marking = null;
    this.marker.hidden = true;
    this.root.classList.remove('choosing', 'marking');
    this.picker.hidden = true;
    this.stopFree();
  }

  private explainChosen() {
    const order = [...this.chosen].sort((a, b) => a - b);
    this.stopChoosing();
    this.explainLines(order);
  }

  private explainLines(indexes: number[]) {
    const lines = indexes.map((i) => this.lineText(i)).filter((l) => l.trim());
    if (!lines.length) return;
    if (!this.engine.gemini.enabled) { this.toast('Add an AI key in Settings to explain lyrics.'); return; }
    const turn = ++this.explTurn, song = this.explSong = this.engine.key;
    this.explLines.replaceChildren(...lines.map((l) => el('div', '', this.engine.shown(l))));
    this.explText.textContent = 'Asking Gemini…';
    this.expl.classList.add('busy');
    this.expl.hidden = false;
    void this.engine.explain(lines).then((out) => {
      if (turn !== this.explTurn || song !== this.engine.key) return;
      this.expl.classList.remove('busy');
      this.explText.textContent = 'text' in out ? out.text : out.problem;
    });
  }

  private closeExplanation() {
    this.explTurn++;
    this.expl.hidden = true;
  }

  // A click that only closes something shouldn't also move the song to the line under it.
  private onAnyMouseDown(ev: MouseEvent) {
    this.swallowClick = false;
    const target = ev.target as Node;
    if (!this.menu.hidden && !this.menu.contains(target)) {
      this.closeMenu();
      this.swallowClick = ev.button === 0;
    } else if (!this.expl.hidden && !this.expl.contains(target) && !this.choosing) {
      this.closeExplanation();
      this.swallowClick = ev.button === 0;
    }
  }

  private onKey(ev: KeyboardEvent) {
    const stop = () => { ev.preventDefault(); ev.stopImmediatePropagation(); };
    if (this.timingKey(ev)) { stop(); return; }
    if (!this.menu.hidden) {
      // (Keys for the menu's own boxes reach them; it keeps them to itself.)
      if (!(ev.target instanceof Node && this.menu.contains(ev.target))) ev.stopImmediatePropagation();
      // (Enter held down on a right-click's menu: once, not also what has the keyboard on the page it opened.)
      if (ev.key === 'Enter' && ev.repeat && this.menu.classList.contains('lmenu-pages')) { stop(); return; }
      // (On a page of a right-click's menu, Esc and Left go back to its first page; Right opens a page.)
      if (this.menuUp && (ev.key === 'Escape' || ev.key === 'ArrowLeft')) { stop(); this.menuUp(); return; }
      if (ev.key === 'ArrowRight' && this.menu.classList.contains('lmenu-pages')) { stop(); const at = document.activeElement as HTMLElement | null; if (at && this.menu.contains(at) && at.getAttribute('aria-haspopup')) at.click(); return; }
      if (ev.key === 'Escape') { stop(); const back = this.menuBack; this.closeMenu(); if (back) back(); return; }
      if ((ev.key === 'ArrowDown' || ev.key === 'ArrowUp') && !(ev.target instanceof HTMLTextAreaElement) && !(ev.target instanceof HTMLInputElement)) {
        stop();
        const items = Array.from(this.menu.querySelectorAll('button'));
        const at = items.indexOf(document.activeElement as HTMLButtonElement);
        items[(at + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
      }
      return;
    }
    if (this.adjusting && ev.target instanceof Node && this.adjuster.contains(ev.target)) {
      if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') { stop(); this.nudge(ev.key === 'ArrowLeft' ? -ADJUST_STEP : ADJUST_STEP); return; }
      if (ev.key === ' ' || ev.key === 'Enter') { ev.stopImmediatePropagation(); return; } // (the button or box focused)
    }
    if (ev.key !== 'Escape') return;
    if (this.adjusting) { stop(); this.stopAdjust(true); }
    else if (this.choosing) { stop(); this.stopChoosing(); }
    else if (!this.expl.hidden) { stop(); this.closeExplanation(); }
  }

  // A big jump: fade the lyrics out, move without the scroll animation, fade back in.
  private jumpTo() {
    if (this.jumping) return;
    this.fadeNext = false;
    this.jumping = true;
    this.track.classList.add('fade');
    setTimeout(() => {
      this.jumping = false;
      const now = this.engine.model.kind === 'synced' ? this.engine.indexAt(this.engine.lyricTime() + LINE_LEAD) : this.idx;
      this.track.style.transition = 'none';
      this.layoutTo(now);
      void this.track.offsetHeight; // apply the new position before turning the animation back on
      this.track.style.transition = '';
      this.track.classList.remove('fade');
    }, 190);
  }

  // The fill's soft edge sweeps along the line as one, from word to word: each word filling on its
  // own, its edge entering it slowly and leaving it slowly, made the highlight seem to stop for a
  // moment between two words sung straight on. Where the singer does pause (a comma, a gap in real
  // word timing) the word is finished first and the next one starts fresh. Positions are measured
  // once per line, along the words as if they stood in one row.
  private fillGeo(cur: Item): Geo | null {
    const old = cur.geo as Geo | undefined;
    if (old && old.key === this.geoKey) return old.ok ? old : null;
    const ws = (cur.show || []).filter((w) => w.el && !w.under);
    let ok = ws.length > 0;
    for (let i = 1; i < ws.length && ok; i++) if (ws[i].t < ws[i - 1].t || ws[i].t < (ws[i - 1].end as number) - 0.08) ok = false; // overlapping (background) words
    const geo: Geo = { key: this.geoKey, ok };
    cur.geo = geo;
    if (!ok) return null;
    const fs = parseFloat(getComputedStyle(ws[0].el!).fontSize) || 40, h = 0.4 * fs; // h: half the soft edge
    const at = new Map<Word, { L: number; W: number; a: number; b: number; pad: number }>();
    let L = 0;
    ws.forEach((w, i) => {
      const pad = parseFloat(getComputedStyle(w.el!).paddingLeft) || 0; // (a word split into letters has none of its own)
      const W = Math.max(1, w.el!.offsetWidth), tw = Math.max(1, W - 2 * pad);
      const before = i > 0 && w.t - (ws[i - 1].end as number) <= 0.06, after = i < ws.length - 1 && ws[i + 1].t - (w.end as number) <= 0.06;
      at.set(w, { L, W, a: L - (before ? 0 : h), b: L + tw + (after ? 0 : h), pad });
      w.el!.style.setProperty('--h', (100 * h / W).toFixed(1) + '%');
      L += tw + (after ? 0 : 2 * h);
    });
    // Where the edge is at time t: inside the word being sung, or done with the last one in a pause.
    geo.edge = (t) => {
      let j = -1;
      for (let i = 0; i < ws.length; i++) if (ws[i].t <= t) j = i;
      if (j < 0) return -Infinity;
      const w = ws[j], g = at.get(w)!, d = (w.end as number) - w.t;
      return t >= (w.end as number) || d <= 0 ? g.b : g.a + (g.b - g.a) * (t - w.t) / d;
    };
    geo.x = (w, t) => {
      const g = at.get(w);
      if (!g) return -14;
      if (geo.t !== t) { geo.t = t; geo.e = geo.edge!(t); }
      const hp = 100 * h / g.W;
      return Math.max(-hp - 1, Math.min(100 + hp + 1, 100 * ((geo.e as number) - g.L + g.pad) / g.W));
    };
    geo.inWord = (w, t) => {
      const g = at.get(w);
      if (!g) return 0;
      if (geo.t !== t) { geo.t = t; geo.e = geo.edge!(t); }
      return (geo.e as number) - g.L;
    };
    return geo;
  }

  /** Draws the lyrics at lyric time t (seconds). */
  tick(t: number): void {
    const m = this.engine.model;
    if (m.kind === 'plain') {
      // Unsynced lyrics scroll slowly through the song.
      const dur = this.engine.media.duration || 0;
      const H = this.stage.clientHeight, h = this.track.scrollHeight;
      const p = dur > 0 ? Math.min(1, Math.max(0, (t - 8) / Math.max(1, dur - 20))) : 0;
      this.followY = H * 0.32 - p * Math.max(0, h - H * 0.36);
      if (!this.free) this.track.style.transform = `translateY(${this.followY}px)`;
      return;
    }
    if (m.kind !== 'synced' || !m.items.length) return;
    // Lines start moving into place slightly early so they're settled when singing starts;
    // the word-by-word fill below still uses the exact time.
    const idx = this.engine.indexAt(t + LINE_LEAD);
    const held: number[] = [];
    const circlesFall = (!!this.levels || this.barsOf === this.leavingGap) && !this.calm.matches;
    for (let i = idx - 1; i >= 0 && i >= idx - MOST_HELD; i--) {
      const until = this.staysOver(i) ? m.items[i + 2].t - LINE_LEAD
        : i === this.leavingGap && circlesFall ? m.items[i].end + BARS_AFTER_S + CIRCLES_GONE_S : m.items[i].until;
      if (until != null && t < until) held.push(i);
    }
    // (Only a break the song has just played through: going to the line after one starts no circles.)
    if (m.items[idx]?.gap) this.leavingGap = idx;
    else if (!held.includes(this.leavingGap)) this.leavingGap = -1;
    const heldChanged = held.join() !== this.held.join();
    this.held = held;
    if (idx !== this.idx) {
      if (this.fadeNext || (this.idx >= 0 && Math.abs(idx - this.idx) > 2)) this.jumpTo();
      else if (!this.jumping) this.layoutTo(idx, this.idx >= 0);
    } else if (heldChanged && !this.jumping) this.layoutTo(idx);
    let bars = -1; // the break whose bars show, if one does
    for (const i of held) {
      if (m.items[i].show) this.fillWords(m.items[i], t);
      else if (m.items[i].gap) bars = i;
    }
    const cur = m.items[idx];
    if (cur && cur.gap) {
      const p = (t - cur.t) / Math.max(0.1, cur.end - cur.t);
      const parts = this.nodes[idx].children as HTMLCollectionOf<HTMLElement>;
      // Bars once the music's levels are there. A pause leaves them resting, not changed back to dots.
      const asBars = !!this.levels || this.barsOf === idx;
      this.nodes[idx].classList.toggle('bars', asBars);
      if (asBars) bars = idx;
      else for (let i = 0; i < 3; i++) parts[i].style.opacity = (0.25 + 0.75 * Math.min(1, Math.max(0, p * 3 - i))).toFixed(3);
      const left = (cur.end - (t + LINE_LEAD)) / GAP_LEAVES_S;
      this.nodes[idx].style.scale = !asBars && left < 1 && !this.calm.matches ? Math.max(0.5, 0.5 + 0.5 * left).toFixed(3) : '';
    } else if (cur && cur.show) this.fillWords(cur, t);
    this.showBars(bars);
  }

  /* ---------- an instrumental break's bars ---------- */

  // A break followed by one short line and then another break, shown as bars: its bars stay where
  // they are over the line (no circles leaving) until the next break's bars take over.
  private staysOver(i: number): boolean {
    const m = this.engine.model;
    if (m.kind !== 'synced') return false;
    const a = m.items[i], line = m.items[i + 1], b = m.items[i + 2];
    return !!a && !!a.gap && !!line && !line.gap && !!b && !!b.gap && line.end - line.t <= SHORT_LINE_S
      && (!!this.levels || this.barsOf === i);
  }

  private showBars(i: number) {
    if (i < 0) {
      if (this.barsOf >= 0) { this.barsOf = -1; this.tellBars(false); }
      return;
    }
    if (i !== this.barsOf) {
      // (Straight from one break's bars to the next's, over a short line: they carry on where they were.)
      if (this.barsOf < 0) { this.barNear.fill(0); this.barShown.fill(0); }
      this.barsOf = i; this.barsDrawnAt = 0;
    }
    this.queueBars();
  }

  private queueBars() {
    if (this.barsQueued) return;
    this.barsQueued = true;
    requestAnimationFrame(this.barsFrame);
  }

  private tellBars(moving: boolean) {
    if (moving === this.barsTold) return;
    this.barsTold = moving;
    if (this.onBars) this.onBars(moving);
  }

  private readonly barsFrame = (now: number) => {
    this.barsQueued = false;
    if (this.resting) return; // (asked for again by tick, back in sight)
    const m = this.engine.model, i = this.barsOf, gap = i >= 0 && m.kind === 'synced' ? m.items[i] : null, node = this.nodes[i];
    if (!gap || !gap.gap || !node) { this.showBars(-1); return; }
    const playing = this.engine.clock.playing;
    const stays = this.staysOver(i);
    const circles = !stays && gap.end + BARS_AFTER_S - this.barsTime < BARS_LEAVE_S && !this.calm.matches;
    if (playing && !circles && this.barsDrawnAt && now - this.barsDrawnAt < 1000 / BARS_FPS - 3) { this.queueBars(); return; }
    const dt = this.barsDrawnAt ? Math.min(0.1, (now - this.barsDrawnAt) / 1000) : 0;
    this.barsDrawnAt = now;
    // The song's clock is put right now and then, in small jumps while nobody is singing. The bars'
    // own time runs evenly and only leans towards it, so a correction never shows as a jolt.
    const t = this.engine.lyricTime(), off = t - this.barsTime;
    if (!playing || !dt || Math.abs(off) > 0.3) this.barsTime = t;
    else this.barsTime += dt + Math.max(-0.35 * dt, Math.min(0.35 * dt, off * dt * 4));
    let moving = false;
    try { moving = this.drawGapBars(gap, node.children as HTMLCollectionOf<HTMLElement>, this.barsTime, dt, stays); } catch (err) { console.error(err); }
    this.tellBars(playing && !!this.levels);
    // Paused, they settle and then nothing runs: the lines' own loop asks again when something changes.
    if (playing || moving) this.queueBars();
  };

  // The break's bars follow the music, and near its end become circles that jump and fall one after
  // another. Says whether a bar is still on its way to its level.
  private drawGapBars(gap: Item, parts: HTMLCollectionOf<HTMLElement>, t: number, dt: number, stays = false): boolean {
    const left = gap.end + BARS_AFTER_S - t, done = (BARS_LEAVE_S - left) / BARS_LEAVE_S;
    const ending = !stays && left < BARS_LEAVE_S && !this.calm.matches;
    const part = (x: number) => Math.min(1, Math.max(0, x));
    const smooth = (x: number) => x * x * (3 - 2 * x);
    const round = smooth(part(done / BARS_ROUND_UNTIL));
    const own = 1 - BARS_ROUND_UNTIL - BARS_TURN;
    const top = 1 / (1 + Math.sqrt(1 + FALL_EM / JUMP_EM));
    let moving = false;
    for (let i = 0; i < GAP_BARS; i++) {
      const b = parts[3 + i], goal = this.levels ? this.levels[i] || 0 : 0;
      const k = dt ? 1 - Math.exp(-dt / (goal > this.barShown[i] ? BAR_UP_S : BAR_DOWN_S)) : 0;
      this.barNear[i] += (goal - this.barNear[i]) * k;
      this.barShown[i] += (this.barNear[i] - this.barShown[i]) * k;
      if (Math.abs(goal - this.barShown[i]) > 0.003) moving = true;
      const tall = BAR_LOW_EM + (1 - BAR_LOW_EM) * this.barShown[i];
      if (!ending) {
        b.style.height = tall.toFixed(3) + 'em'; // (a real height, not a squashed bar: its ends stay round)
        if (b.style.transform) { b.style.transform = ''; b.style.opacity = ''; }
        continue;
      }
      const c = part((done - BARS_ROUND_UNTIL - BARS_TURN * (GAP_BARS - 1 - i) / (GAP_BARS - 1)) / own); // the rightmost first
      const grown = smooth(part(c / CIRCLE_GROW_PART)), flown = part((c - CIRCLE_GROW_PART) / (1 - CIRCLE_GROW_PART));
      // (It leaves the ground gathering speed over a moment, so even the start of the jump has no jolt.)
      const p = (flown < JUMP_START ? flown * flown / (2 * JUMP_START) : flown - JUMP_START / 2) / (1 - JUMP_START / 2);
      // One thrown curve, up and then down, with the top of the jump at the part where it starts to shrink.
      const q = part((p - top) / (1 - top));
      const size = p > 0 ? CIRCLE_BIG + (CIRCLE_GONE - CIRCLE_BIG) * smooth(q) : 1 + (CIRCLE_BIG - 1) * grown;
      const y = JUMP_EM * ((p - top) * (p - top) / (top * top) - 1);
      b.style.height = (tall + (CIRCLE_EM - tall) * round).toFixed(3) + 'em';
      b.style.transform = 'translateY(' + (p > 0 ? y : 0).toFixed(3) + 'em) scale(' + size.toFixed(3) + ')'; // (a scale, so the others stay where they are)
      b.style.opacity = (1 - q * q * q).toFixed(2);
    }
    return moving;
  }

  private fillWords(item: Item, t: number) {
    const geo = this.fillGeo(item), over = item.until ?? item.end;
    for (const w of item.latin ? [...item.show!, ...item.latin] : item.show!) {
      const s = w.el as (HTMLElement & { lwLift?: string }) | undefined;
      if (!s) continue;
      const p = Math.min(1, Math.max(0, (t - w.t) / ((w.end as number) - w.t)));
      const sung = p > 0 && t < over + 0.2;
      if (w.letters) this.fillLetters(w, t, p, sung, t < over + 0.2, geo);
      else if (geo && !w.under) s.style.setProperty('--x', geo.x!(w, t).toFixed(1) + '%');
      else {
        // (The soft edge measured for the line no longer counts: the plain 14% one goes with this.)
        if (s.style.getPropertyValue('--h')) s.style.removeProperty('--h');
        s.style.setProperty('--x', (p * 128 - 14).toFixed(1) + '%');
      }
      s.classList.toggle('sung', sung);
      // The lift: 0.45 s, easing out (it eases back down by CSS once the line is done).
      const k = sung ? 1 - Math.pow(1 - Math.min(1, (t - w.t) / 0.45), 3) : 0;
      const lift = k > 0 ? `translateY(${(-0.035 * k).toFixed(4)}em)` : '';
      if (s.lwLift !== lift) { s.lwLift = lift; s.style.transform = lift; }
    }
  }

  private lettersOf(w: Word) {
    const old = w.letterGeo;
    if (old && old.key === this.geoKey) return old;
    const ls = w.letters!, cs = getComputedStyle(ls[0]), first = ls[0].offsetLeft;
    const pad = parseFloat(cs.paddingLeft) || 0, h = 0.4 * (parseFloat(cs.fontSize) || 40);
    const lefts = ls.map((l) => l.offsetLeft - first), widths = ls.map((l) => Math.max(1, l.offsetWidth));
    ls.forEach((l, i) => l.style.setProperty('--h', (100 * h / widths[i]).toFixed(1) + '%'));
    const last = ls.length - 1;
    return (w.letterGeo = { key: this.geoKey, pad, h, lefts, widths, total: lefts[last] + widths[last] - 2 * pad });
  }

  // A held word: the fill runs through its letters as it does through a word, a wave lifts each letter
  // as the fill reaches it, and the word glows while it's held. Timed in syllables, each syllable's
  // letters go at that syllable's time, and the wave and the glow are the whole word's.
  // With a letter effect on, every word's letters also go one by one: 'pop' (as Unison does, seen on its
  // page 2026-12-11: as it's sung each letter lifts 0.04 em over 0.3 s, then settles 0.015 em up and stays
  // there for the rest of the line; 0.75 s in all) or 'trail' (each letter glows as it's sung and fades,
  // so a soft trail follows the fill).
  private fillLetters(w: Word, t: number, p: number, sung: boolean, lineOn: boolean, geo: Geo | null) {
    const g = this.lettersOf(w), d = (w.end as number) - w.t, n = w.letters!.length;
    const held = w.held, whole = held ? held.end - held.t : 0, fx = this.engine.options.letterEffect;
    // (Without the line's own measure, the edge runs from just before the first letter to just past the
    // last: from 0 it lit the first letter before the word was sung, 2026-12-10, "Dreams pt. II".)
    const edge = geo && !w.under ? geo.inWord!(w, t) : -g.h + p * (g.total + 2 * g.h);
    const moving = sung && !this.calm.matches, reach = Math.max(0.16, Math.min(0.42, whole * 0.3));
    w.letters!.forEach((el2, i) => {
      const l = el2 as HTMLElement & { lwWave?: string };
      const hp = 100 * g.h / g.widths[i];
      const x = Math.max(-hp - 1, Math.min(100 + hp + 1, 100 * (edge - g.lefts[i] + g.pad) / g.widths[i]));
      l.style.setProperty('--x', x.toFixed(1) + '%');
      // (A letter's moment: when the fill's edge is halfway through it.)
      const since = t - (w.t + d * (i + 0.5) / n);
      const u = since / reach, b = held && moving ? Math.exp(-u * u) : 0;
      let y = b > 0.01 ? -0.06 * b : 0;
      if (fx === 'pop' && lineOn && since > 0 && !this.calm.matches) {
        const s = since / 0.75, up = 0.4;
        // (ease-in-out up to the top, then ease-out down to where it stays)
        if (s < up) { const a = s / up; y -= 0.04 * (a < 0.5 ? 2 * a * a : 1 - Math.pow(-2 * a + 2, 2) / 2); }
        else { const a = Math.min(1, (s - up) / (1 - up)); y -= 0.04 - 0.025 * (1 - Math.pow(1 - a, 3)); }
      }
      const wave = (y ? `translateY(${y.toFixed(4)}em)` : '') + (b > 0.01 ? ` scale(${(1 + 0.07 * b).toFixed(3)})` : '');
      const lg = fx === 'trail' && lineOn && since >= 0 ? Math.min(1, since / 0.06) * Math.exp(-since / 0.45) : 0;
      const key = wave + '|' + lg.toFixed(2);
      if (l.lwWave !== key) {
        l.lwWave = key;
        l.style.transform = wave;
        l.classList.toggle('lg', lg > 0.02);
        if (lg > 0.02) l.style.setProperty('--lg', lg.toFixed(2));
      }
    });
    if (!held || held.first !== w) return; // (the glow is set once for the word)
    const rise = Math.min(1, Math.max(0, (t - held.t) / 0.25)), fall = Math.min(1, Math.max(0, (held.end + 0.35 - t) / 0.6));
    const glow = lineOn && t > held.t && !this.calm.matches ? rise * fall * Math.min(1, (whole - 0.3) / 0.6) : 0;
    held.el.classList.toggle('glow', glow > 0.01);
    if (glow > 0.01) held.el.style.setProperty('--g', glow.toFixed(2));
  }

  /* ---------- frame loop ---------- */

  // 30 updates a second while music plays, 10 otherwise. In between the page sleeps.
  start(): void {
    const frame = (now: number) => {
      this.frameQueued = false;
      if (!this.inSight()) {
        // (The observer below wakes it at once; this look now and then is only for safety.)
        this.resting = true;
        this.frameQueued = true;
        this.restTimer = setTimeout(() => frame(performance.now()), 500);
        return;
      }
      if (this.resting) { this.resting = false; this.placeAnew(); }
      const playing = !!this.engine.key && this.engine.clock.playing;
      const step = 1000 / (playing ? 30 : 10);
      if (now - this.lastWork < step - 4) { this.queue(step - (now - this.lastWork) - 3, frame); return; }
      this.lastWork = now;
      this.queue(step - 9, frame); // queue the next frame first, so one error can never stop the updates
      try {
        if (this.engine.key) this.tick(this.engine.lyricTime());
      } catch (err) { console.error(err); }
    };
    this.queue(0, frame);
    const look = () => {
      if (!this.resting || !this.inSight()) return;
      clearTimeout(this.restTimer);
      frame(performance.now());
    };
    const seen = typeof MutationObserver === 'undefined' ? null : new MutationObserver(look);
    for (let e: Element | null = this.frameEl(); e && seen; e = e.parentElement) seen.observe(e, { attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
  }

  /* ---------- out of sight ---------- */

  // The app keeps the lyrics laid out behind its other screens (they measure their lines). Drawing them
  // there cost as much as in front, for as long as a song played, so nothing moves while they can't be
  // seen. Back in sight, they stand where the song is now before anything is painted.
  private resting = false;
  private restTimer: ReturnType<typeof setTimeout> | undefined;
  private frameEl(): Element | null { try { return window.frameElement; } catch { return null; } }
  private inSight(): boolean {
    const f = this.frameEl();
    return !f || !f.checkVisibility || f.checkVisibility({ visibilityProperty: true });
  }
  private placeAnew() {
    const m = this.engine.model;
    if (m.kind !== 'synced' || !m.items.length || !this.engine.key || this.jumping) return;
    const t = this.engine.lyricTime(), idx = this.engine.indexAt(t + LINE_LEAD);
    this.fadeNext = false;
    this.leavingGap = m.items[idx - 1]?.gap ? idx - 1 : -1;
    this.barsDrawnAt = 0;
    if (this.levels) for (let i = 0; i < GAP_BARS; i++) this.barNear[i] = this.barShown[i] = this.levels[i] || 0;
    this.root.classList.add('placing');
    this.layoutTo(idx);
    this.tick(t);
    void this.track.offsetHeight; // apply it before the transitions are back
    this.root.classList.remove('placing');
  }
  private queue(delay: number, frame: (now: number) => void) {
    if (this.frameQueued) return;
    this.frameQueued = true;
    if (delay > 2) setTimeout(() => requestAnimationFrame(frame), delay); else requestAnimationFrame(frame);
  }
}
