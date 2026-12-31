/* "Combine two sources…": the panel to pick two sources of a song's lyrics and the line where the second one
   takes over (see join.ts). It opens with a suggestion filled in, or with how the lyrics were combined before,
   and lists the lines as they'd show: a click on one makes the second source start there. Nothing is kept
   until "Combine". The view gives it its menu's element, and takes it away again (see view.ts). */
import { lengthText, type LyricsEngine } from './engine.ts';
import { Joint, joinedRecord, suggestJoin, type Joined, type JoinSide } from './join.ts';
import type { Line } from './types.ts';

export interface JoinHost {
  engine: LyricsEngine;
  menu: HTMLElement;
  /** A source's icon, as the lyrics menu shows it. */
  icon: (source: string, cls: string) => HTMLElement;
  close: () => void;
  toast: (msg: string, ms?: number) => void;
}

const el = (tag: string, cls: string, text?: string) => {
  const e = document.createElement(tag);
  e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const button = (cls: string, text: string, run: () => void) => {
  const b = el('button', cls, text) as HTMLButtonElement;
  b.type = 'button';
  b.addEventListener('click', (ev) => { ev.stopPropagation(); run(); });
  return b;
};
const TICK = '<svg class="lj-tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const DOWN = '<svg class="lj-down" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5"/></svg>';

/** Draws the panel into the menu. False: there aren't two sources to combine. */
export function drawJoinMenu(h: JoinHost): boolean {
  const e = h.engine, sides = e.joinSides(), side = (key: string) => sides.find((s) => s.key === key);
  const kept = e.joinedKept()?.joined, again = !!(kept && side(kept.a) && side(kept.b));
  const hint = again ? { a: kept!.a, b: kept!.b, cut: kept!.cut, why: null, lines: 0 } : suggestJoin(sides, e.shownKey(), e.lyricTime());
  if (!hint) return false;
  let a = side(hint.a)!, b = side(hint.b)!, joint = new Joint(a, b), now: Joined = joint.at(hint.cut), picked = again;
  let why = hint.why ? { side: hint.why, lines: hint.lines } : null; // (the suggestion, until something is changed)
  let open: 'a' | 'b' | null = null; // (whose list of sources is open)

  const head = el('div', 'lj-head'), title = el('div', 'lmenu-title', 'Combine two sources');
  head.append(title, el('div', 'lj-note', 'The song starts with one source’s lyrics and goes on with the other’s. Click the line where the second one should start.'));
  const picks = el('div', 'lj-picks'), said = el('div', 'lj-said'), list = el('div', 'lj-list'), foot = el('div', 'lj-foot');
  said.setAttribute('role', 'status');
  list.setAttribute('role', 'group');
  list.setAttribute('aria-label', 'The combined lyrics');
  const go = button('lj-go', 'Combine', () => {
    const r = joinedRecord(a, b, now, { title: e.media.title, artist: e.media.artist, duration: e.media.duration });
    h.close();
    if (r && e.keepJoined(r)) h.toast('Combined. This song keeps these lyrics.', 3500);
    else h.toast('These two couldn’t be combined. Try again.', 4000);
  });
  foot.append(go, button('lj-cancel', 'Cancel', h.close));

  // Another source: a line picked before stays where the second one starts; else these two have their own suggestion.
  const empty = () => !now.a.some((l) => l.text) || !now.b.some((l) => l.text);
  const use = (x: JoinSide, y: JoinSide) => {
    const next = Math.max(-1, ...now.from) + 1; // (the first source's first line left out)
    const next2 = x === b && y === a ? next : y === b ? now.cut : -1, wasA = a;
    a = x; b = y;
    joint = new Joint(a, b);
    if (picked) { now = joint.at(next2 >= 0 ? next2 : next < wasA.lines.length ? joint.lineFor(next) : b.lines.length); why = null; }
    if (picked && !empty()) return;
    const s = suggestJoin([a, b], a.key, now.at), fits = !!s && s.a === a.key && s.b === b.key;
    why = fits && s!.why ? { side: s!.why, lines: s!.lines } : null;
    now = joint.at(fits ? s!.cut : Math.max(0, b.lines.findIndex((l) => l.text && l.t >= now.at)));
  };
  const pick = (which: 'a' | 'b', label: string) => {
    const s = which === 'a' ? a : b, box = el('div', 'lj-pick');
    const btn = button('lj-src', '', () => { open = open === which ? null : which; drawPicks(); (picks.querySelector(open ? '.lj-opt[aria-checked="true"]' : `[data-pick="${which}"]`) as HTMLElement | null)?.focus({ preventScroll: true }); });
    btn.dataset.pick = which;
    btn.setAttribute('aria-expanded', String(open === which));
    btn.append(h.icon(s.source, 'lj-ic'), el('b', '', s.source), el('i', '', s.detail));
    btn.insertAdjacentHTML('beforeend', DOWN);
    box.append(el('span', 'lj-label', label), btn);
    if (open !== which) return [box];
    const opts = el('div', 'lj-opts');
    opts.setAttribute('role', 'group');
    opts.setAttribute('aria-label', label);
    for (const o of sides) {
      const x = button('lj-opt', '', () => {
        open = null;
        const other = which === 'a' ? b : a;
        // (The one the other part has: the two change places.)
        if (o !== s) { if (which === 'a') use(o, o === other ? s : other); else use(o === other ? s : other, o); draw(true); } else drawPicks();
        (picks.querySelector(`[data-pick="${which}"]`) as HTMLElement).focus({ preventScroll: true });
      });
      x.setAttribute('role', 'menuitemradio');
      x.setAttribute('aria-checked', String(o === s));
      x.append(h.icon(o.source, 'lj-ic'), el('b', '', o.source), el('i', '', o.detail));
      x.insertAdjacentHTML('beforeend', TICK);
      opts.append(x);
    }
    return [box, opts];
  };
  const drawPicks = () => picks.replaceChildren(...pick('a', 'Start with'), ...pick('b', 'Then use'));

  const row = (l: Line, second: boolean, first: boolean, run: () => void) => {
    const x = button('lj-line' + (second ? ' second' : ''), '', run);
    const text = el('span', 'lj-text', e.shown(l.text));
    text.setAttribute('data-notr', '');
    x.append(el('span', 'lj-time', lengthText(l.t) || '0:00'), text);
    if (first) x.setAttribute('aria-current', 'true');
    return x;
  };
  // The lines as they'd show. (A line picked stays where it was on the screen.)
  const drawList = (middle: boolean, from: HTMLElement | null) => {
    const was = from && list.contains(from) ? from.offsetTop - list.scrollTop : null;
    const set = (k: number) => (ev: HTMLElement) => { picked = true; why = null; now = joint.at(k); draw(false, ev); };
    const line = (l: Line, second: boolean, first: boolean, k: () => number): HTMLButtonElement => { const x: HTMLButtonElement = row(l, second, first, () => set(k())(x)); return x; };
    const startsAt = el('div', 'lj-switch', 'From here');
    startsAt.append(h.icon(b.source, 'lj-ic'), el('b', '', b.source));
    const firsts = now.a.flatMap((l, i) => (l.text ? [line(l, false, false, () => joint.lineFor(now.from[i]))] : []));
    // (Instrumental breaks aren't listed.)
    const off = b.lines.length - now.b.length, seconds = now.b.flatMap((l, k) => (l.text ? [{ l, k: off + k }] : []));
    list.replaceChildren(...firsts, startsAt, ...seconds.map((x, n) => line(x.l, true, !n, () => x.k)));
    const top = (startsAt.nextElementSibling || startsAt) as HTMLElement;
    list.scrollTop = was != null ? top.offsetTop - was : middle ? startsAt.offsetTop - list.clientHeight * 0.4 : list.scrollTop;
    if (was != null) top.focus({ preventScroll: true });
  };
  const drawSaid = () => {
    const parts: string[] = [], moved = now.shiftA ? { s: a, by: now.shiftA } : { s: b, by: now.shiftB };
    if (why) parts.push(why.side === 'start' ? `${a.source} has ${why.lines} ${why.lines === 1 ? 'line' : 'lines'} at the start that ${b.source} doesn’t have.`
      : `${b.source} has ${why.lines} ${why.lines === 1 ? 'line' : 'lines'} at the end that ${a.source} doesn’t have.`);
    if (!now.fits) parts.push('Their times couldn’t be compared, so listen to whether the change fits.');
    else if (Math.abs(moved.by) >= 0.5) parts.push(`${moved.s.source} is moved ${Math.abs(moved.by).toFixed(1)} s ${moved.by > 0 ? 'later' : 'earlier'} to fit the other.`);
    const none = !now.a.some((l) => l.text) ? b : !now.b.some((l) => l.text) ? a : null;
    if (none) parts.push(`Every line is from ${none.source} now. Pick another line.`);
    go.disabled = !!none;
    said.replaceChildren(...parts.map((p) => el('div', '', p)));
    said.hidden = !parts.length;
  };
  const draw = (middle: boolean, from: HTMLElement | null = null) => { drawPicks(); drawSaid(); drawList(middle, from); };

  h.menu.replaceChildren(head, picks, said, list, foot);
  h.menu.hidden = false;
  draw(true);
  (list.querySelector('[aria-current]') as HTMLElement | null || go).focus({ preventScroll: true });
  return true;
}
