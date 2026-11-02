/* The lyrics view: scrolling lines, and the word fill with its soft edge (ported from the wallpaper). */
import { LINE_LEAD, type LyricsEngine } from './engine.ts';
import type { Item, Word } from './types.ts';

// Duets: soft tints so it's clear who sings (warm gold, sky blue, mint, pink).
const SINGER_COLOURS = ['hsla(40, 95%, 80%, 1)', 'hsla(200, 95%, 80%, 1)', 'hsla(155, 70%, 78%, 1)', 'hsla(325, 85%, 84%, 1)'];

interface Geo {
  key: number;
  ok: boolean;
  t?: number;
  e?: number;
  edge?: (t: number) => number;
  x?: (w: Word, t: number) => number;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

export class LyricsView {
  readonly root: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly track: HTMLElement;
  private readonly np: HTMLElement;
  private readonly npTitle: HTMLElement;
  private readonly npArtist: HTMLElement;
  private readonly npStatus: HTMLElement;
  private readonly trbtn: HTMLButtonElement;
  private readonly latbtn: HTMLButtonElement;
  private readonly toastEl: HTMLElement;
  private nodes: HTMLElement[] = [];
  private idx = -2;
  private geoKey = 0;
  private jumping = false;
  private fadeNext = false;
  private toastTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private frameQueued = false;
  private lastWork = 0;
  private lastKind: string | null = null;

  /** Set by the host: called with a line's start time (seconds) when the line is clicked. */
  onSeek: ((seconds: number) => void) | null = null;
  /** Set by the host: called when the Latin letters button is pressed, so the choice can be remembered. */
  onLatinChange: ((on: boolean) => void) | null = null;
  // Five levels from 0 to 1 while the host has live ones: instrumental breaks then show bars, not dots.
  private levels: number[] | null = null;
  setLevels(levels: number[] | null): void { this.levels = levels; }

  private readonly engine: LyricsEngine;

  constructor(root: HTMLElement, engine: LyricsEngine) {
    this.root = root;
    this.engine = engine;
    root.classList.add('lyrics-root');
    this.np = el('div', 'np');
    this.npTitle = el('div', 'np-title');
    this.npArtist = el('div', 'np-artist');
    this.npStatus = el('div', 'np-status');
    this.np.append(this.npTitle, this.npArtist, this.npStatus);
    this.stage = el('div', 'stage');
    this.track = el('div', 'track');
    this.stage.appendChild(this.track);
    this.trbtn = el('button', 'trbtn', 'Translate');
    this.trbtn.type = 'button';
    this.trbtn.addEventListener('click', (ev) => { ev.stopPropagation(); void engine.toggleTranslation(); });
    this.latbtn = el('button', 'trbtn', 'Latin letters');
    this.latbtn.type = 'button';
    this.latbtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      engine.toggleLatin();
      if (this.onLatinChange) this.onLatinChange(engine.options.latinLetters);
    });
    const buttons = el('div', 'lbtns');
    buttons.append(this.latbtn, this.trbtn);
    this.toastEl = el('div', 'toast');
    root.append(this.stage, this.np, buttons, this.toastEl);
    window.addEventListener('resize', () => { this.geoKey++; if (engine.model.kind === 'synced') this.layoutTo(this.idx); });
    if (document.fonts && document.fonts.ready) void document.fonts.ready.then(() => { this.geoKey++; }); // word widths change with the font
  }

  /** Something in the engine changed. */
  update(what: string): void {
    if (what === 'lyrics' || what === 'translation') {
      // Another upload or timing for the same song: fade over instead of a visible jump.
      if (what === 'lyrics' && this.lastKind === 'synced' && this.engine.model.kind === 'synced') this.fadeNext = true;
      this.lastKind = this.engine.model.kind;
      this.render();
    }
    if (what === 'track') { this.markLonger(); if (this.nodes.length && !this.jumping) this.layoutTo(this.idx); }
    this.updateChrome();
  }

  toast(msg: string, ms = 2600): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('on');
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toastEl.classList.remove('on'), ms);
  }

  private updateChrome() {
    const e = this.engine, m = e.model;
    const has = !!e.key;
    this.root.classList.toggle('idle', !has);
    const showLyrics = m.kind === 'synced' || m.kind === 'plain';
    this.root.classList.toggle('has-lyrics', showLyrics);
    const title = e.shown(e.media.title), artist = e.shown(e.media.artist);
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
    const label = e.translating ? 'Translating…' : showing ? 'Original' : 'Translate';
    if (this.trbtn.textContent !== label) this.trbtn.textContent = label;
    this.latbtn.classList.toggle('on', has && e.canLatinize());
    this.latbtn.classList.toggle('active', e.options.latinLetters);
    this.latbtn.setAttribute('aria-pressed', String(e.options.latinLetters));
  }

  /* ---------- lines ---------- */

  render(): void {
    const e = this.engine, m = e.model;
    this.geoKey++; // word positions are measured again (see fillGeo)
    this.track.textContent = '';
    this.nodes = [];
    this.idx = -2;
    this.track.classList.toggle('plain', m.kind === 'plain');
    const trOn = e.trShown();
    if (m.kind === 'plain') {
      for (const it of m.plain) {
        const n = el('div', 'line plain-line', e.shown(it.text) || ' ');
        const trText = trOn ? (it.tr || it.aiTr || '') : '';
        if (trText && it.text) n.appendChild(el('span', 'tr', e.shown(trText)));
        this.track.appendChild(n); this.nodes.push(n);
      }
      return;
    }
    if (m.kind !== 'synced') return;
    for (const it of m.items) {
      it.show = it.gap ? null : it.words ? it.words : it.est ? it.est : null;
      const n = el('div');
      if (it.gap) {
        n.className = 'line gap';
        for (let i = 0; i < 3; i++) n.appendChild(el('span', 'dot'));
        for (let i = 0; i < 5; i++) n.appendChild(el('span', 'gb'));
      } else if (it.show) {
        n.className = 'line words';
        for (const w of it.show) {
          const mm = e.shown(w.text).match(/^(\s*)(.*?)(\s*)$/s)!;
          if (mm[1]) n.appendChild(document.createTextNode(' '));
          // Background vocals (in parentheses) aren't highlighted: shown as they are, a little quieter.
          if (mm[2]) { const s = el('span', w.bg ? 'bgv' : w.bgTimed ? 'w bgs' : 'w', mm[2]); n.appendChild(s); if (!w.bg) w.el = s; }
          if (mm[3]) n.appendChild(document.createTextNode(' '));
        }
      } else {
        n.className = 'line';
        n.textContent = e.shown(it.text);
      }
      if (it.fill) n.classList.add('fill');
      if (it.sc != null && it.sc >= 0 && !it.gap) {
        n.style.setProperty('--hi', SINGER_COLOURS[it.sc]);
        n.style.setProperty('--fill', SINGER_COLOURS[it.sc]);
        n.style.setProperty('--lo', SINGER_COLOURS[it.sc].replace('1)', '.34)'));
      }
      if (it.who && !it.gap) n.insertBefore(el('span', 'who', e.shown(it.who)), n.firstChild);
      const trText = trOn ? (it.tr || it.aiTr || '') : '';
      if (trText && !it.gap) n.appendChild(el('span', 'tr', e.shown(trText)));
      if (!it.gap && e.shown(it.text).length > 46) n.classList.add('long');
      if (!it.gap) {
        n.classList.add('seekable');
        n.addEventListener('click', () => { if (this.onSeek) this.onSeek(it.t); });
      }
      this.track.appendChild(n);
      this.nodes.push(n);
    }
    this.markLonger();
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
        if (!old) n.insertBefore(el('span', 'who endnote', 'Lyrics from a longer version'), n.firstChild);
      } else if (old) old.remove();
    });
  }

  private layoutTo(idx: number) {
    this.idx = idx;
    const focus = Math.max(0, idx);
    this.nodes.forEach((n, i) => {
      const d = i - focus, ad = Math.abs(d);
      const isActive = idx >= 0 && d === 0;
      n.classList.toggle('active', isActive);
      n.classList.toggle('far', ad > 5);
      let op: number;
      if (isActive) op = 1;
      else if (idx < 0 && d === 0) op = 0.55;
      else op = Math.max(0, (d < 0 ? 0.42 : 0.52) - (ad - 1) * 0.08);
      if (!isActive && n.classList.contains('beyond') && !n.querySelector(':scope > .endnote')) op *= 0.55;
      n.style.opacity = String(op);
      // (Each blurred line costs the GPU a pass every frame: the faintest, hardly visible, aren't blurred.)
      n.style.filter = ad >= 3 && op >= 0.12 ? `blur(${Math.min(2.5, (ad - 2) * 0.9)}px)` : 'none';
      if (!isActive && n.classList.contains('words')) {
        for (const s of Array.from(n.children) as (HTMLElement & { lwLift?: string })[]) { s.classList.remove('sung'); s.style.transform = ''; s.lwLift = ''; }
      }
    });
    const n = this.nodes[focus];
    if (!n) return;
    const y = this.stage.clientHeight * 0.47 - (n.offsetTop + n.offsetHeight / 2);
    this.track.style.transform = `translateY(${y}px)`;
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
    const ws = (cur.show || []).filter((w) => w.el);
    let ok = ws.length > 0;
    for (let i = 1; i < ws.length && ok; i++) if (ws[i].t < ws[i - 1].t || ws[i].t < (ws[i - 1].end as number) - 0.08) ok = false; // overlapping (background) words
    const geo: Geo = { key: this.geoKey, ok };
    cur.geo = geo;
    if (!ok) return null;
    const cs = getComputedStyle(ws[0].el!), fs = parseFloat(cs.fontSize) || 40;
    const pad = parseFloat(cs.paddingLeft) || 0, h = 0.4 * fs; // h: half the soft edge
    const at = new Map<Word, { L: number; W: number; a: number; b: number }>();
    let L = 0;
    ws.forEach((w, i) => {
      const W = Math.max(1, w.el!.offsetWidth), tw = Math.max(1, W - 2 * pad);
      const before = i > 0 && w.t - (ws[i - 1].end as number) <= 0.06, after = i < ws.length - 1 && ws[i + 1].t - (w.end as number) <= 0.06;
      at.set(w, { L, W, a: L - (before ? 0 : h), b: L + tw + (after ? 0 : h) });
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
      return Math.max(-hp - 1, Math.min(100 + hp + 1, 100 * ((geo.e as number) - g.L + pad) / g.W));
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
      const y = H * 0.32 - p * Math.max(0, h - H * 0.36);
      this.track.style.transform = `translateY(${y}px)`;
      return;
    }
    if (m.kind !== 'synced' || !m.items.length) return;
    // Lines start moving into place slightly early so they're settled when singing starts;
    // the word-by-word fill below still uses the exact time.
    const idx = this.engine.indexAt(t + LINE_LEAD);
    if (idx !== this.idx) {
      if (this.fadeNext || (this.idx >= 0 && Math.abs(idx - this.idx) > 2)) this.jumpTo();
      else if (!this.jumping) this.layoutTo(idx);
    }
    const cur = m.items[idx];
    if (!cur) return;
    if (cur.gap) {
      const p = (t - cur.t) / Math.max(0.1, cur.end - cur.t);
      const parts = this.nodes[idx].children as HTMLCollectionOf<HTMLElement>;
      this.nodes[idx].classList.toggle('bars', !!this.levels);
      if (this.levels) for (let i = 0; i < 5; i++) parts[3 + i].style.transform = `scaleY(${(0.22 + 0.78 * this.levels[i]).toFixed(3)})`;
      else for (let i = 0; i < 3; i++) parts[i].style.opacity = (0.25 + 0.75 * Math.min(1, Math.max(0, p * 3 - i))).toFixed(3);
    } else if (cur.show) {
      const geo = this.fillGeo(cur);
      for (const w of cur.show) {
        const s = w.el as (HTMLElement & { lwLift?: string }) | undefined;
        if (!s) continue;
        const p = Math.min(1, Math.max(0, (t - w.t) / ((w.end as number) - w.t)));
        const sung = p > 0 && t < cur.end + 0.2;
        s.style.setProperty('--x', (geo ? geo.x!(w, t) : p * 128 - 14).toFixed(1) + '%');
        s.classList.toggle('sung', sung);
        // The lift: 0.45 s, easing out (it eases back down by CSS once the line is done).
        const k = sung ? 1 - Math.pow(1 - Math.min(1, (t - w.t) / 0.45), 3) : 0;
        const lift = k > 0 ? `translateY(${(-0.035 * k).toFixed(4)}em)` : '';
        if (s.lwLift !== lift) { s.lwLift = lift; s.style.transform = lift; }
      }
    }
  }

  /* ---------- frame loop ---------- */

  // 30 updates a second while music plays, 10 otherwise. In between the page sleeps.
  start(): void {
    const frame = (now: number) => {
      this.frameQueued = false;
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
  }
  private queue(delay: number, frame: (now: number) => void) {
    if (this.frameQueued) return;
    this.frameQueued = true;
    if (delay > 2) setTimeout(() => requestAnimationFrame(frame), delay); else requestAnimationFrame(frame);
  }
}
