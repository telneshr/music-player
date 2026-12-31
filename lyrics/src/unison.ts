/* Unison (unison.betterlyrics.org): a public database of community-synced lyrics, keyed on the
   YouTube video. Every song is looked up here as well as on LRCLIB, and LYRICS_PRIORITY decides
   which of the two is shown. Unison asks that an app showing its lyrics credits it and the person
   who submitted them, both linked (see the view's credit line). Only the video's id, or the song's
   name, artist and length, are sent. */
import { candidates, extraGuest, scoreResult } from './match.ts';
import { parseLRC, parseLyricsfile } from './parse.ts';
import { hasAny, hasSynced, hasWordTiming } from './record.ts';
import { overruns } from './timing.ts';
import { cleanText, norm, variantOf } from './text.ts';
import { isEastern, readingKey } from './readings.ts';
import type { FetchLike } from './lrclib.ts';
import type { Store } from './cache.ts';
import type { Line, LrcRecord, Media, SentReading, UnisonCredit, Word } from './types.ts';

export const UNISON_API = 'https://unison.betterlyrics.org';
const RECHECK_MS = 60 * 60 * 1000; // a saved copy is compared with Unison's at most once an hour
const TIMEOUT_MS = 6000;
// Pieces of words (no space before the next piece) from this share on, the timing is by syllable.
const SYLLABLE_SHARE = 0.1;

/* ---------- reading the answers ---------- */

function seconds(s: string | undefined): number | null {
  const t = (s || '').trim();
  if (!t) return null;
  const unit = t.match(/^(\d+(?:\.\d+)?)(ms|s|m|h)$/);
  if (unit) return Number(unit[1]) * { ms: 0.001, s: 1, m: 60, h: 3600 }[unit[2] as 'ms' | 's' | 'm' | 'h'];
  const parts = t.split(':').map(Number);
  return parts.length <= 3 && parts.every(Number.isFinite) ? parts.reduce((a, x) => a * 60 + x, 0) : null;
}
const attr = (tag: string, name: string) => tag.match(new RegExp('\\s' + name + '=(?:"([^"]*)"|\'([^\']*)\')'))?.slice(1).find((x) => x != null);
const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) => s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (m, d, h, n) => {
  if (d || h) { const c = parseInt(d || h, d ? 10 : 16); return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : ''; }
  return ENTITY[n.toLowerCase()] ?? m;
});

// (The name before the colon differs from file to file: itunes:key, lrc:key.)
const lineKeyOf = (tag: string) => tag.match(/\s[\w-]+:key=["']([^"']+)["']/)?.[1];

interface OpenSpan { t: number | null; end: number | null; bg: boolean; skip: boolean; roleBg: boolean; opened: boolean }

/** TTML as Unison serves it: a <p> per line, a timed <span> per word or syllable, background vocals
    in a span of their own. Read as plain text: it's anyone's upload, and only its text is kept. */
export function parseTTML(src: string, lineOnly = false): Line[] {
  const at = src.search(/<body[\s>]/i);
  const out: Line[] = [];
  // Singers the file says aren't a person (a group, or "other"), whatever their number: in the middle,
  // as v1000.
  const notPerson = new Set<string>();
  for (const tag of src.slice(0, Math.max(0, at)).match(/<ttm:agent\b[^>]*>/gi) || []) {
    const id = attr(tag, 'xml:id'), type = (attr(tag, 'type') || '').toLowerCase();
    if (id && (type === 'group' || type === 'other')) notPerson.add(id);
  }
  let line: { t: number; end: number | null; agent?: string; key?: string; pieces: { t: number | null; end: number | null; text: string }[] } | null = null;
  let open: OpenSpan[] = [];
  let spaceNext = false, bgOpen = false;
  const re = /<(\/?)([\w:.-]+)((?:"[^"]*"|'[^']*'|[^'">])*?)(\/?)>|([^<]+)/g;
  re.lastIndex = Math.max(0, at);
  for (let m: RegExpExecArray | null; (m = re.exec(src));) {
    if (m[5] != null) {
      if (!line) continue;
      const top = open[open.length - 1];
      if (top && top.skip) continue;
      const text = decode(m[5]).replace(/\s+/g, ' ');
      const last = line.pieces[line.pieces.length - 1];
      if (!text.trim()) { if (last && !/\s$/.test(last.text)) last.text += ' '; continue; }
      if (spaceNext && last && !/\s$/.test(last.text)) last.text += ' ';
      spaceNext = false;
      const inBg = !!top && top.bg;
      line.pieces.push({ t: top ? top.t : null, end: top ? top.end : null, text: inBg && bgOpen && !text.startsWith('(') ? '(' + text : text });
      if (inBg && bgOpen) { for (const s of open) if (s.roleBg) s.opened = !text.startsWith('('); bgOpen = false; }
      continue;
    }
    const closing = m[1] === '/', name = m[2].toLowerCase(), selfClosed = m[4] === '/';
    if (name === 'p') {
      if (!closing) {
        const t = seconds(attr(m[0], 'begin'));
        const said = attr(m[0], 'ttm:agent');
        const agent = said && notPerson.has(said) && Number(said.slice(1)) < 1000 ? 'v1000' : said;
        const key = lineKeyOf(m[0]);
        line = t == null ? null : { t, end: seconds(attr(m[0], 'end')), pieces: [], ...(key ? { key } : {}), ...(agent && /^v\d{1,4}$/.test(agent) ? { agent } : {}) };
        open = []; spaceNext = false; bgOpen = false;
        if (selfClosed) line = null;
      } else if (line) {
        const text = cleanText(line.pieces.map((p) => p.text).join(''));
        const timed = line.pieces.filter((p) => p.t != null);
        // One span holding the whole line is line timing, whatever the file calls it.
        const words = !lineOnly && timed.length && !(line.pieces.length === 1 && /\s/.test(line.pieces[0].text.trim()))
          ? line.pieces.map((p): Word => ({ t: p.t as number, end: p.end, text: p.text })) : null;
        if (text) out.push({ t: line.t, end: line.end, text, words, ...(line.agent ? { agent: line.agent } : {}), ...(line.key ? { key: line.key } : {}) });
        line = null;
      }
      continue;
    }
    if (name !== 'span' || !line) continue;
    if (closing) {
      const s = open.pop();
      if (s && s.roleBg) {
        if (s.opened) { const last = line.pieces[line.pieces.length - 1]; if (last) last.text = last.text.replace(/(\s*)$/, ')$1'); }
        spaceNext = true; bgOpen = false;
      }
      continue;
    }
    if (selfClosed) continue;
    const parent = open[open.length - 1];
    const role = attr(m[0], 'ttm:role') || '';
    const roleBg = role === 'x-bg';
    const span: OpenSpan = {
      t: seconds(attr(m[0], 'begin')) ?? (parent ? parent.t : null),
      end: seconds(attr(m[0], 'end')) ?? (parent ? parent.end : null),
      bg: roleBg || !!(parent && parent.bg),
      skip: !!(parent && parent.skip) || (!!role && !roleBg), // translations and romanisations
      roleBg, opened: false,
    };
    if (roleBg && !span.skip) { spaceNext = true; bgOpen = true; }
    open.push(span);
  }
  return out.sort((a, b) => a.t - b.t);
}

/** The translations a TTML file has in its head, by language, then by line (norm of its text); null for none.
    lines: the file's own, as parseTTML reads them. */
export function translationsInTTML(src: string, lines: Line[]): Record<string, Record<string, string>> | null {
  const at = src.search(/<body[\s>]/i), head = src.slice(0, Math.max(0, at));
  const textOf = new Map(lines.filter((l) => l.key).map((l) => [l.key as string, norm(l.text)]));
  const all: Record<string, Record<string, string>> = {};
  for (const [, tag, inner] of head.matchAll(/<translation(\s[^>]*[^>/])>([\s\S]*?)<\/translation>/gi)) {
    const lang = attr(tag, 'xml:lang');
    if (!lang) continue;
    const t: Record<string, string> = {};
    for (const [, key, text] of inner.matchAll(/<text\s[^>]*?for=["']([^"']+)["'][^>]*>([\s\S]*?)<\/text>/gi)) {
      const line = textOf.get(key), tr = cleanText(decode(text.replace(/<[^>]*>/g, ' ')));
      if (line && tr && !t[line]) t[line] = tr;
    }
    if (Object.keys(t).length) all[lang] = { ...t, ...all[lang] };
  }
  return Object.keys(all).length ? all : null;
}

/** The readings in Latin letters (pinyin, romaji) a TTML file has for its Chinese, Japanese and Korean lines: beside
    the line itself (AMLL's x-roman), or in the file's head, there also in the line's own timed pieces. By line
    (see readingKey); null for none. lines: the file's own, as parseTTML reads them. */
export function readingsInTTML(src: string, lines: Line[]): Record<string, SentReading> | null {
  if (!lines.some((l) => isEastern(l.text))) return null;
  const at = Math.max(0, src.search(/<body[\s>]/i)), head = src.slice(0, at);
  const out: Record<string, SentReading> = {};
  const size = (s: string) => s.replace(/\s+/g, '').length;
  const plain = (s: string) => cleanText(decode(s.replace(/<[^>]*>/g, '')));
  const keep = (text: string, sent: SentReading) => {
    const all = sent.map(([, latin]) => latin).join(''), k = readingKey(text);
    if (k && !out[k] && isEastern(text) && /\p{Script=Latin}/u.test(all) && !isEastern(all)) out[k] = sent;
  };
  const byKey = new Map(lines.filter((l) => l.key).map((l) => [l.key as string, l]));
  for (const [, tag, inner] of head.matchAll(/<transliteration(\s[^>]*)?>([\s\S]*?)<\/transliteration>/gi)) {
    if (!/-Latn/i.test(attr(tag || '', 'xml:lang') || '-Latn')) continue;
    for (const [, key, text] of inner.matchAll(/<text\s[^>]*?for=["']([^"']+)["'][^>]*>([\s\S]*?)<\/text>/gi)) {
      const line = byKey.get(key);
      if (!line) continue;
      // Timed as the line is, piece for piece: each goes with its own characters.
      const timed = [...text.matchAll(/<span\s[^>]*?begin=[^>]*>([^<]*)<\/span>(\s*)/gi)].map((m) => decode(m[1] + (m[2] ? ' ' : '')).replace(/\s+/g, ' '));
      const words = line.words || [];
      if (timed.length > 1 && timed.length === words.length) {
        let to = 0;
        keep(line.text, timed.map((latin, i) => [to += size(words[i].text), latin]));
      } else keep(line.text, [[size(line.text), plain(text.replace(/<\/span>\s+/gi, '</span> '))]]);
    }
  }
  for (const [p] of src.slice(at).matchAll(/<p[\s>][\s\S]*?<\/p>/gi)) {
    // (Its background vocals' own reading is inside their span: put after the line's, in brackets as they're shown.)
    const said = [...p.matchAll(/<span\s[^>]*?ttm:role=["']x-(roman|bg)["'][^>]*>/gi)];
    if (!said.some((m) => m[1].toLowerCase() === 'roman')) continue;
    const line = parseTTML('<body>' + p + '</body>')[0];
    if (!line) continue;
    const bg = said.find((m) => m[1].toLowerCase() === 'bg')?.index ?? Infinity, main: string[] = [], back: string[] = [];
    for (const m of said) if (m[1].toLowerCase() === 'roman') (m.index > bg && /<span\b/i.test(p.slice(bg + 1, m.index)) && depthAt(p, bg, m.index) > 0 ? back : main).push(plain(p.slice(m.index).match(/^<span[^>]*>([\s\S]*?)<\/span>/i)?.[1] || ''));
    const latin = [main[0], back[0] && '(' + back[0].replace(/^\(|\)$/g, '') + ')'].filter(Boolean).join(' ');
    if (main[0] || bg === Infinity) keep(line.text, [[size(line.text), latin]]);
  }
  return Object.keys(out).length ? out : null;
}
// How many spans deep a place is inside the one that opens at `from`.
const depthAt = (s: string, from: number, to: number) => (s.slice(from, to).match(/<span\b[^>]*[^/]>/gi) || []).length - (s.slice(from, to).match(/<\/span>/gi) || []).length;

const ms = (s: number | null | undefined) => (s == null ? undefined : Math.round(s * 1000));
// The lines in the shape the rest of the lookup already reads (JSON is a Lyricsfile too).
export function toLyricsfile(lines: Line[]): string {
  return JSON.stringify({
    version: '1.0', metadata: {},
    lines: lines.map((l) => ({
      text: l.text, start_ms: ms(l.t), end_ms: ms(l.end), ...(l.agent ? { agent: l.agent } : {}),
      ...(l.words ? { words: l.words.map((w) => ({ text: w.text, start_ms: ms(w.t), end_ms: ms(w.end), ...(w.syl ? { syl: w.syl.map(([at, t]) => [at, ms(t)]) } : {}) })) } : {}),
    })),
  });
}

export function timingOf(lines: Line[]): 'syllable' | 'word' | 'line' {
  let pieces = 0, joined = 0;
  for (const l of lines) (l.words || []).forEach((w, i, a) => { pieces++; if (i < a.length - 1 && !/\s$/.test(w.text) && !/^\s/.test(a[i + 1].text)) joined++; });
  return !pieces ? 'line' : joined / pieces >= SYLLABLE_SHARE ? 'syllable' : 'word';
}

/** A Unison answer as a lyrics record, or null when it has nothing to show. */
export function recordOf(d: any): LrcRecord | null {
  if (!d || d.hidden || typeof d.lyrics !== 'string' || !d.lyrics.trim() || Number(d.score) < 0) return null;
  const lineOnly = d.syncType === 'linesync';
  const credit: UnisonCredit = {
    id: Number(d.id) || 0, video: String(d.videoId || ''), name: String((d.submitter && d.submitter.displayName) || '').slice(0, 60),
    key: String((d.submitter && d.submitter.keyId) || ''), confidence: String(d.confidence || 'low'), timing: 'plain',
  };
  const base: LrcRecord = {
    id: 'unison:' + credit.id, trackName: String(d.song || ''), artistName: String(d.artist || ''), albumName: d.album ? String(d.album) : undefined,
    duration: Number(d.duration) > 0 ? Number(d.duration) : undefined, instrumental: false, syncedLyrics: null, plainLyrics: null, lyricsfile: null, unison: credit,
  };
  if (d.format === 'plain') return { ...base, plainLyrics: d.lyrics };
  const lines = d.format === 'ttml' ? parseTTML(d.lyrics, lineOnly) : parseLRC(d.lyrics).map((l) => (lineOnly ? { ...l, words: null } : l));
  if (!lines.some((l) => l.text)) return null;
  credit.timing = timingOf(lines);
  const singers = new Set(lines.map((l) => l.agent).filter((a) => a && Number(a.slice(1)) < 1000));
  credit.detailed = credit.timing === 'syllable' || singers.size > 1 || /ttm:role=["']x-bg/.test(d.lyrics);
  const sentReads = d.format === 'ttml' ? readingsInTTML(d.lyrics, lines) : null;
  return { ...base, lyricsfile: toLyricsfile(lines), hasWordSync: credit.timing !== 'line', ...(sentReads ? { sentReads } : {}) };
}

/* ---------- which lyrics are shown ---------- */

const uni = (r: LrcRecord) => !!r.unison && !r.unison.api;
const api = (r: LrcRecord) => !!r.unison && !!r.unison.api && !r.unison.lrcred && r.unison.amll == null;
const red = (r: LrcRecord) => !!r.unison && !!r.unison.lrcred;
const amll = (r: LrcRecord) => !!r.unison && r.unison.amll != null;
const vetted = (r: LrcRecord) => r.unison!.confidence !== 'low'; // 'low': too few people have voted on it yet

/** The order of preference, best first: the finer the timing the better; between sources at the
    same level, Unison's entries are tied to this very video, unless hardly anyone has checked them
    and they have nothing more to offer. */
export const LYRICS_PRIORITY: readonly [string, (r: LrcRecord) => boolean][] = [
  ['Unison: timed by word or syllable', (r) => uni(r) && hasWordTiming(r) && vetted(r)],
  ['Unison: few votes so far, but timed by syllable, or marking the singers or background vocals', (r) => uni(r) && hasWordTiming(r) && !!r.unison!.detailed],
  ['Better Lyrics: timed by word or syllable', (r) => api(r) && hasWordTiming(r)],
  ['lrc.red: timed by word or syllable', (r) => red(r) && hasWordTiming(r)],
  // (Checked against NetEase's recording, not this video's, so below the sources that look for this one.)
  ['AMLL TTML DB: timed by word or syllable', (r) => amll(r) && hasWordTiming(r)],
  ['LRCLIB: timed by word', (r) => !r.unison && hasWordTiming(r) && !r.fit],
  ['Unison: timed by word or syllable, few votes so far', (r) => uni(r) && hasWordTiming(r)],
  ['Unison: timed by line', (r) => uni(r) && hasSynced(r) && vetted(r)],
  ['Better Lyrics: timed by line', (r) => api(r) && hasSynced(r)],
  ['lrc.red: timed by line', (r) => red(r) && hasSynced(r)],
  ['AMLL TTML DB: timed by line', (r) => amll(r) && hasSynced(r)],
  ['LRCLIB: timed by line', (r) => !r.unison && hasSynced(r) && !r.fit],
  ['Unison: timed by line, few votes so far', (r) => uni(r) && hasSynced(r)],
  ['LRCLIB: another version’s timing, fitted to this one', (r) => !r.unison && hasSynced(r)],
  ['LRCLIB: not timed, or instrumental', (r) => !r.unison && hasAny(r)],
  ['Unison: not timed', (r) => uni(r) && hasAny(r)],
];
/** The best each source can be: an answer ranked above a source's best needn't wait to hear from it. */
export const FIRST_API = LYRICS_PRIORITY.findIndex(([name]) => name.startsWith('Better Lyrics'));
export const FIRST_LRCRED = LYRICS_PRIORITY.findIndex(([name]) => name.startsWith('lrc.red'));
export const FIRST_AMLL = LYRICS_PRIORITY.findIndex(([name]) => name.startsWith('AMLL'));
export const FIRST_LRCLIB = LYRICS_PRIORITY.findIndex(([name]) => name.startsWith('LRCLIB'));
const placeOf = (r: LrcRecord | null | undefined) => (r ? LYRICS_PRIORITY.findIndex(([, fits]) => fits(r)) : -1);
export function rankOf(r: LrcRecord | null | undefined): number {
  const i = placeOf(r);
  // (Another version, with a guest: after every answer that isn't one.)
  return i < 0 ? Infinity : r!.unison?.guest ? i + LYRICS_PRIORITY.length : i;
}
/** An answer marked when it has a guest the song playing doesn't. */
export function markGuest(r: LrcRecord | null, m: Pick<Media, 'title' | 'artist'>): LrcRecord | null {
  return r && r.unison && extraGuest(m.title, m.artist, r.trackName, r.artistName) ? { ...r, unison: { ...r.unison, guest: true } } : r;
}
// Are two answers' words mostly the same?
function sameText(a: LrcRecord, b: LrcRecord): boolean {
  const words = (r: LrcRecord) => {
    let text = String(r.syncedLyrics || r.plainLyrics || '').replace(/\[[^\]]*\]/g, ' ');
    if (!text && r.lyricsfile) try { text = (parseLyricsfile(r.lyricsfile)?.lines || []).map((l) => l.text).join(' '); } catch { /* (not readable: no words) */ }
    return new Set(norm(text).split(' ').filter(Boolean));
  };
  const A = words(a), B = words(b);
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n > 0 && n / (A.size + B.size - n) >= 0.75;
}
/** The one to show of two answers for a song of this length. */
export function chooseLyrics(u: LrcRecord | null | undefined, l: LrcRecord | null | undefined, duration: number): LrcRecord | null {
  const usable = (r: LrcRecord | null | undefined) => (r && !(r.unison && overruns(r, duration)) ? r : null); // (not timed for a longer version than this one)
  const a = usable(u), b = usable(l);
  // (An extra name credited, a composer say, on the same words isn't another version.)
  if (a && b && !a.unison?.guest !== !b.unison?.guest && sameText(a, b)) return placeOf(a) < placeOf(b) ? a : b;
  return rankOf(a) < rankOf(b) ? a : b;
}

/** The page on Unison of the lyrics shown (where they can also be voted on, reported or fixed). */
export const unisonPage = (c: UnisonCredit) => 'song/' + encodeURIComponent(c.video) + (c.id ? '?variantId=' + c.id : '');
/** The Unison entries among these credits (the lyrics', or each source's of combined ones), to name under the last
    line. Unison asks for it from 7 February 2027: "Lyrics from Unison · submitted by …", both parts linked, at the
    end of the lyrics or always in sight, not only in a menu (docs.betterlyrics.org/unison, read 2027-01-01). */
export const unisonNamed = (credits: (UnisonCredit | undefined)[]): UnisonCredit[] =>
  credits.filter((c): c is UnisonCredit => !!c && !c.api && !!c.video);
export const unisonCurator = (c: UnisonCredit) => 'curator/' + encodeURIComponent(c.key);

/* ---------- asking ---------- */

export interface UnisonOptions {
  fetch?: FetchLike;
  now?: () => number;
  base?: string;
  /** How long to wait for the song's length before looking it up by name (ms). */
  durationWaitMs?: number;
}
interface Saved { at: number; etag: string; by: 'video' | 'name'; r: LrcRecord }
type Answer = { same: true } | { data: any; etag: string } | null;

// One credited artist is enough to ask by, so "A, B & C" is asked as "A".
export function nameToAsk(m: Media) {
  const lead = cleanText(m.artist).replace(/\s*-\s*topic$/i, '').replace(/vevo$/i, '').trim().split(/\s*(?:,|&|\bfeat\.?|\bft\.?|\bfeaturing\b)\s*/i)[0];
  const all = candidates(m.title, m.artist).filter((c) => c.a);
  // (No name the lead artist alone: the last with the artists as given, its title cleaned the most.)
  const given = norm(cleanText(m.artist).replace(/\s*-\s*topic$/i, '').replace(/vevo$/i, '').trim());
  return all.filter((c) => norm(c.a) === norm(lead)).pop() || all.filter((c) => norm(c.a) === given).pop() || all[0] || null;
}

/** Done when the song's length is known, or after waitMs. */
export function lengthKnown(media: Media, signal: AbortSignal, waitMs: number, now: () => number): Promise<void> {
  return new Promise((resolve) => {
    const t0 = now();
    const tick = () => {
      if (signal.aborted || media.duration > 0 || now() - t0 >= waitMs) { resolve(); return; }
      (setTimeout(tick, 50) as { unref?: () => void }).unref?.();
    };
    tick();
  });
}

export class Unison {
  private readonly store: Store;
  private readonly fetchFn: FetchLike;
  private readonly now: () => number;
  private readonly base: string;
  private readonly durationWaitMs: number;
  private pauseUntil = 0;

  private keyOf(m: Media) { return 'unison3|' + (m.videoId || norm(m.artist) + '|' + norm(m.title)); }
  /** Forgets what was saved for this song, so it's asked anew (the "Search again" button). */
  forget(m: Media): void { this.store.remove(this.keyOf(m)); }

  constructor(store: Store, o: UnisonOptions = {}) {
    this.store = store;
    this.fetchFn = o.fetch || ((url, init) => globalThis.fetch(url, init as RequestInit) as any);
    this.now = o.now || (() => Date.now());
    this.base = o.base || UNISON_API;
    this.durationWaitMs = o.durationWaitMs ?? 2500;
  }

  /** Unison's lyrics for this song, or null. Never fails: without Unison, LRCLIB's answer stands. */
  async find(media: Media, signal: AbortSignal): Promise<LrcRecord | null> {
    if (!media.title) return null;
    const m = { ...media }, key = this.keyOf(m);
    const saved = this.store.get<Saved>(key);
    if (saved && saved.r) {
      // Shown from here at once; a change on Unison is picked up for the next play.
      if (this.now() - saved.at > RECHECK_MS) void this.look(m, media, key, saved, new AbortController().signal).catch(() => null);
      return saved.r;
    }
    return this.look(m, media, key, null, signal).catch(() => null);
  }

  private async look(m: Media, live: Media, key: string, saved: Saved | null, signal: AbortSignal): Promise<LrcRecord | null> {
    if (m.videoId) {
      const a = await this.get({ v: m.videoId }, saved && saved.by === 'video' ? saved.etag : '', signal);
      const r = this.keep(a, 'video', key, saved, null);
      if (r) return r;
    }
    if (!(live.duration > 0)) await lengthKnown(live, signal, this.durationWaitMs, this.now);
    const duration = live.duration > 0 ? Math.round(live.duration) : 0;
    const c = duration ? nameToAsk(m) : null; // (without the length it could be another version)
    if (!c) return saved ? saved.r : null;
    const a = await this.get({ song: c.t, artist: c.a, duration }, saved && saved.by === 'name' ? saved.etag : '', signal);
    const r = this.keep(a, 'name', key, saved, (x) => scoreResult(x, c, 0) >= 60 && variantOf(x.trackName) === variantOf(c.t));
    if (!r && saved) this.store.remove(key); // no longer there
    return r;
  }

  private keep(a: Answer, by: Saved['by'], key: string, saved: Saved | null, ok: ((r: LrcRecord) => boolean) | null): LrcRecord | null {
    if (!a) return null;
    if ('same' in a) { if (!saved) return null; this.store.set(key, { ...saved, at: this.now() }); return saved.r; }
    const r = recordOf(a.data);
    if (!r || (ok && !ok(r))) return null;
    this.store.set(key, { at: this.now(), etag: a.etag, by, r } satisfies Saved);
    return r;
  }

  private async get(params: Record<string, string | number>, etag: string, signal: AbortSignal): Promise<Answer> {
    if (this.now() < this.pauseUntil) throw new Error('Unison: waiting');
    const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
    const ctl = new AbortController(), stop = () => ctl.abort();
    signal.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, TIMEOUT_MS);
    try {
      const res = await this.fetchFn(`${this.base}/lyrics?${qs}`, { headers: etag ? { 'If-None-Match': etag } : {}, signal: ctl.signal });
      if (res.status === 304) return { same: true };
      if (res.status === 404) return null;
      if (res.status === 429) {
        const wait = Number(res.headers.get('Retry-After'));
        this.pauseUntil = this.now() + (wait > 0 ? wait : 60) * 1000;
      }
      if (!res.ok) throw new Error('Unison HTTP ' + res.status);
      const body = await res.json();
      return body && body.success && body.data ? { data: body.data, etag: res.headers.get('ETag') || '' } : null;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
    }
  }
}
