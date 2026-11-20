/* Which timed words are held long enough for the letter wave and the glow. */
import type { Word } from './types.ts';
import { syllables } from './estimate.ts';

// A word held this long gets the letter wave and the glow.
export const LONG_WORD_S = 1;
// A shorter one does too when it's held for its size: this long, with this much for every syllable
// ("me" drawn out over half a second is held; "beautiful" sung in most of a second isn't).
const HELD_SHORT_S = 0.55, HELD_SYLLABLE_S = 0.45;
// Syllables further apart than this aren't one held word: the singer stopped in between.
const SYLLABLE_GAP_S = 0.35;

/** A held word: when it starts and ends, and which timed pieces (from..to) it's made of. */
export interface Held { t: number; end: number; from: number; to: number }

const isHeld = (d: number, syl: number) => d >= LONG_WORD_S || (d >= HELD_SHORT_S && d / Math.max(1, syl) >= HELD_SYLLABLE_S);

/** For every timed piece of a line, the held word it's part of (or undefined).
    Timing can come in syllables: pieces with no space between them are one word. Such a word is
    judged as a whole, so one drawn out over several syllables counts, and when it's held all of it
    is, never one syllable alone. Background vocals aren't held words. */
export function heldWords(ws: Word[]): (Held | undefined)[] {
  const out: (Held | undefined)[] = ws.map(() => undefined);
  const ok = (w: Word) => !w.bg && !w.bgTimed && w.end != null && w.end > w.t && w.text.trim() !== '';
  const own = (i: number) => { const w = ws[i]; return ok(w) && isHeld((w.end as number) - w.t, syllables(w.text)); };
  for (let i = 0; i < ws.length;) {
    let j = i;
    while (j + 1 < ws.length && !/\s$/.test(ws[j].text) && !/^\s/.test(ws[j + 1].text)) j++;
    let whole = j > i;
    for (let k = i; k <= j && whole; k++) {
      if (!ok(ws[k]) || (k > i && (ws[k].t < ws[k - 1].t || ws[k].t - (ws[k - 1].end as number) > SYLLABLE_GAP_S))) whole = false;
    }
    if (whole) {
      const t = ws[i].t, end = ws[j].end as number;
      let any = isHeld(end - t, Math.max(j - i + 1, syllables(ws.slice(i, j + 1).map((w) => w.text).join(''))));
      for (let k = i; k <= j && !any; k++) any = own(k);
      if (any) { const h = { t, end, from: i, to: j }; for (let k = i; k <= j; k++) out[k] = h; }
    } else {
      for (let k = i; k <= j; k++) if (own(k)) out[k] = { t: ws[k].t, end: ws[k].end as number, from: k, to: k };
    }
    i = j + 1;
  }
  return out;
}
