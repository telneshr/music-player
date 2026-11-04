/* The lyrics engine: takes the host's song and playback reports, finds the lyrics, keeps the clock,
   and handles translations. It draws nothing itself (see view.ts), so it also runs in tests. */
import { Lrclib, type FetchLike } from './lrclib.ts';
import { Store, type KeyValueStorage } from './cache.ts';
import { Gemini, trFor } from './gemini.ts';
import { Finder, ALT_VERSION, cacheKeyOf, type CacheEntry } from './lookup.ts';
import { buildLyrics } from './lyrics.ts';
import { PlaybackClock } from './clock.ts';
import { VersionPicker } from './picker.ts';
import { hasSynced } from './record.ts';
import { hasOtherLetters, toLatin } from './latin.ts';
import { cleanText, lineLike, norm } from './text.ts';
import type { LyricsHost, LyricsOptions, PlaybackInfo, TrackInfo } from './host.ts';
import type { LyricsModel, Media } from './types.ts';

export const LINE_LEAD = 0.15; // lines move into place this much early; the word fill stays exact
// LRCLIB is run by volunteers and is sometimes slow or briefly down. When it can't be reached,
// the song shows "Waiting for LRCLIB…" and the lookup quietly tries again (10 s, 30 s, 1 min,
// then every 2 min) for as long as the song plays; the lyrics appear as soon as it answers.
const RETRY_AFTER = [10, 30, 60, 120];
const TR_VERSION = 2;

export type ChangeKind = 'lyrics' | 'status' | 'translation' | 'track';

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

export class LyricsEngine implements LyricsHost {
  readonly store: Store;
  readonly lrclib: Lrclib;
  readonly gemini: Gemini;
  readonly finder: Finder;
  readonly clock = new PlaybackClock();
  readonly picker: VersionPicker;
  readonly media: Media = { title: '', artist: '', album: '', duration: 0 };
  /** Song key ('' when nothing plays). */
  key = '';
  model: LyricsModel = emptyModel(null);
  options: Required<LyricsOptions> = { translateTo: 'English', showTranslations: true, offsetMs: 0, latinLetters: false };
  private tr = { key: '', on: null as boolean | null, busy: false };
  private trFill: unknown = null;
  private ctl: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | 0 = 0;
  private recheckKey = '';
  private asked: { title: string; artist: string } | null = null;
  private readonly now: () => number;
  private readonly perfNow: () => number;
  private readonly onChange: (what: ChangeKind) => void;
  private readonly onNotice: (msg: string) => void;
  private readonly debounceMs: number;

  constructor(o: EngineOptions = {}) {
    this.now = o.now || (() => Date.now());
    this.perfNow = o.perfNow || (() => performance.now());
    this.onChange = o.onChange || (() => {});
    this.onNotice = o.onNotice || (() => {});
    this.debounceMs = o.debounceMs ?? 150;
    this.store = new Store(o.storage);
    this.lrclib = new Lrclib({ fetch: o.fetch, now: this.now, base: o.lrclibBase });
    this.gemini = new Gemini(this.store, { fetch: o.fetch, now: this.now });
    this.finder = new Finder({ lrclib: this.lrclib, store: this.store, gemini: this.gemini, media: this.media, now: this.now, durationWaitMs: o.durationWaitMs });
    this.picker = new VersionPicker({
      store: this.store, media: this.media, perfNow: this.perfNow, now: this.now,
      apply: (r) => { this.model = buildLyrics(r, this.media); this.applyCachedTr(); this.onChange('lyrics'); },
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
    if (!title) { this.endTrack(); return; }
    const key = (artist + '|' + title).toLowerCase();
    if (key === this.key) {
      // The same song: perhaps its album or length arrived.
      if (album) this.media.album = album;
      if (duration > 0 && Math.abs(duration - this.media.duration) > 0.5) {
        const had = this.media.duration > 0;
        this.media.duration = duration;
        if (!had) this.durationKnown();
        this.onChange('track');
      }
      return;
    }
    this.key = key;
    this.picker.stop();
    Object.assign(this.media, { title, artist, album, duration });
    this.clock.reset(0, this.perfNow());
    this.tr = { key: '', on: null, busy: false };
    this.asked = { title, artist };
    this.recheckKey = '';
    this.model = emptyModel('loading');
    this.onChange('track');
    this.onChange('lyrics');
    this.abort();
    const ctl = this.ctl = new AbortController();
    // Songs looked up before load straight away; new ones after a moment, so a quick skip doesn't
    // start a lookup. The song's length is waited for inside the lookup, while the first searches run.
    const known = this.store.get<CacheEntry>(cacheKeyOf(artist, title));
    const instant = !!(known && known.hit && known.r && known.r.altv === ALT_VERSION);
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

  setOptions(o: LyricsOptions): void {
    if (!o) return;
    if (typeof o.translateTo === 'string' && o.translateTo.trim()) this.options.translateTo = o.translateTo.trim();
    if (typeof o.showTranslations === 'boolean') this.options.showTranslations = o.showTranslations;
    if (typeof o.offsetMs === 'number' && Number.isFinite(o.offsetMs)) this.options.offsetMs = o.offsetMs;
    if (typeof o.latinLetters === 'boolean') this.options.latinLetters = o.latinLetters;
    this.onChange('translation');
  }

  /** Text as it's shown: in Latin letters when that's turned on. Only ever for showing, never for looking up lyrics. */
  shown(text: string | null | undefined): string {
    return this.options.latinLetters ? toLatin(text) : String(text || '');
  }

  /** Would the Latin letters button change anything for this song? */
  canLatinize(): boolean {
    return hasOtherLetters(this.media.title) || hasOtherLetters(this.media.artist)
      || this.textItems().some((it) => hasOtherLetters(it.text) || hasOtherLetters(it.tr) || hasOtherLetters(it.aiTr));
  }

  toggleLatin(): void {
    this.options.latinLetters = !this.options.latinLetters;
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
      case 'none': return 'No lyrics on LRCLIB' + (this.gemini.problem ? ' · ' + this.gemini.problem : '');
      case 'instrumental': return 'Instrumental';
      case 'plain': return 'Unsynced lyrics';
      case 'error': return 'Waiting for LRCLIB…';
      case 'synced': return m.fit ? 'Timing fitted from another version'
        : this.longerVersion() ? 'Lyrics from a longer version'
        : this.media.duration > 0 && m.matchDuration > 0 && Math.abs(this.media.duration - m.matchDuration) > 3
        ? (m.shift ? 'Lyrics from another version · moved to fit' : 'Lyrics from another version · timing may differ') : '';
      default: return '';
    }
  }

  /* ---------- lookup ---------- */

  private abort() {
    if (this.ctl) this.ctl.abort();
    if (this.timer) clearTimeout(this.timer);
    this.timer = 0;
  }

  private endTrack() {
    this.abort();
    this.picker.stop();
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
    if (!this.key || !this.asked || m.kind !== 'synced' || this.recheckKey === this.key) return;
    if (!(this.media.duration > 0) || (!this.finder.lengthOff(m.matchDuration) && !(m.timingEnd > this.media.duration + 2))) return;
    const c = this.store.get<CacheEntry>(cacheKeyOf(this.asked.artist, this.asked.title));
    if (c && c.durFor && Math.abs(c.durFor - this.media.duration) <= 2) return; // already looked with this length
    this.recheckKey = this.key;
    this.abort();
    const ctl = this.ctl = new AbortController();
    void this.runLookup({ ...this.asked, key: this.key, ctl, attempt: 0, recheck: true });
  }

  private async runLookup(job: { title: string; artist: string; key: string; ctl: AbortController; attempt: number; recheck?: boolean }): Promise<void> {
    const { title, artist, key, ctl } = job;
    let failed = false;
    try {
      const r = await this.finder.lookup({ title, artist, album: this.media.album }, ctl.signal);
      if (ctl.signal.aborted || this.key !== key) return;
      // Looked again with the song's length known: only switch if that found a different upload.
      if (job.recheck && (!r || !hasSynced(r) || (r.id === this.model.trackId && (r.shift || 0) === (this.model.shift || 0)))) return;
      this.model = buildLyrics(r, this.media);
      if (this.model.kind === 'synced') this.picker.start(r, cacheKeyOf(artist, title));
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
    if (!job.recheck && this.model.kind === 'synced') this.durationKnown(); // the length may have arrived meanwhile
  }

  /* ---------- translations ---------- */

  private textItems(): { text?: string; tr?: string; aiTr?: string }[] {
    const m = this.model;
    return m.kind === 'plain' ? m.plain : m.items.filter((it) => !it.gap);
  }
  hasBuiltinTr(): boolean { return this.textItems().some((it) => it.tr); }
  hasAiTr(): boolean { return this.textItems().some((it) => it.aiTr); }
  /** Are translations shown (when there are any)? */
  trShown(): boolean {
    if (this.tr.key === this.key && this.tr.on !== null) return this.tr.on;
    return this.options.showTranslations;
  }
  get translating(): boolean { return this.tr.busy; }
  /** Is there something to translate with (a translation in the lyrics, or a Gemini key)? */
  canTranslate(): boolean {
    const k = this.model.kind;
    return (k === 'synced' || k === 'plain') && (this.hasBuiltinTr() || this.gemini.enabled);
  }
  /** Is a translation on screen now? */
  translationVisible(): boolean { return this.trShown() && (this.hasBuiltinTr() || this.hasAiTr()); }

  private trCacheKey() { return 'tr:' + norm(this.options.translateTo || 'English') + ':' + this.key; }
  // Translations saved before lines were numbered can sit on the wrong lines, so they're asked for again.
  private savedTr() {
    const map = this.store.get<{ t: Record<string, string>; v?: number }>(this.trCacheKey());
    return map && map.v === TR_VERSION && map.t ? map : null;
  }

  // Translations fetched earlier for this song come back without asking Gemini again.
  private applyCachedTr() {
    if (!this.key || this.hasAiTr() || !this.trShown()) return;
    const map = this.savedTr();
    if (!map) return;
    let missing = 0;
    for (const it of this.textItems()) {
      if (!it.text || it.tr) continue;
      const x = trFor(it.text, map, lineLike);
      if (x) it.aiTr = x; else missing++;
    }
    // The lyrics changed to another upload with different lines while translations are on:
    // translate the new lines too (once), instead of quietly dropping the translation.
    if (this.tr.key === this.key && this.tr.on && missing > 0 && this.trFill !== this.model) {
      this.trFill = this.model;
      const song = this.key;
      void this.aiTranslate(true).then((ok) => { if (ok && this.key === song) this.onChange('translation'); }, () => {});
    }
  }

  private async aiTranslate(quiet: boolean): Promise<boolean> {
    const lang = this.options.translateTo || 'English';
    const song = this.key, ck = this.trCacheKey();
    const saved = this.savedTr();
    const all = [...new Set(this.textItems().filter((it) => it.text && !it.tr).map((it) => it.text as string))];
    const lines = saved ? all.filter((l) => !trFor(l, saved, lineLike)) : all;
    if (!all.length) return false;
    let map: { t: Record<string, string> } | null = saved && Object.keys(saved.t).length ? saved : null;
    if (lines.length) { // lines without a translation yet: ask for just those
      const out = await this.gemini.translate(lines, lang, this.media, all);
      if ('problem' in out) { this.onNotice(out.problem); return false; }
      // Even a single line in another language is translated (the rest stays as it is).
      if (!Object.keys(out.t).length) {
        const same = norm(out.language).split(' ').includes(norm(lang).split(' ')[0]);
        if (!quiet) this.onNotice(same ? `Already in ${lang}` : `Gemini couldn’t translate this ${out.language ? out.language + ' ' : ''}song`);
        return false;
      }
      const merged = { t: { ...(saved ? saved.t : {}), ...out.t }, at: this.now(), language: out.language, v: TR_VERSION };
      this.store.set(ck, merged); // only real translations are kept (never the key)
      map = merged;
    }
    if (!map || this.key !== song) return false;
    let n = 0;
    for (const it of this.textItems()) { if (!it.text) continue; const x = trFor(it.text, map, lineLike); if (x) { it.aiTr = x; n++; } }
    return n > 0;
  }

  /** The Translate button: show the translation (asking Gemini when the lyrics include none), or hide it. */
  async toggleTranslation(): Promise<void> {
    if (this.tr.busy || !this.key) return;
    const song = this.key;
    const showing = this.translationVisible();
    this.tr.key = song;
    if (showing) { this.tr.on = false; this.onChange('translation'); return; }
    if (!this.hasBuiltinTr() && !this.hasAiTr()) {
      if (!this.gemini.enabled) return;
      this.tr.busy = true; this.onChange('status');
      let ok = false;
      try { ok = await this.aiTranslate(false); } catch (e) { console.warn('Translation failed', e); }
      this.tr.busy = false;
      if (this.key !== song || !ok) { this.onChange('status'); return; }
    }
    this.tr.on = true;
    this.onChange('translation');
  }
}
