/* Playback clock (adapted from the wallpaper's).
   The host reports the song position now and then, perhaps only every 20 seconds or more. Between
   reports the clock runs on by itself. A report never makes the shown time jump while a line is
   being sung: the shown clock glides towards the reported one by running at most 15 % fast or
   slow. Only seeks (more than 1.2 s off), or moments when no line is showing, snap.
   Each report can carry the moment it was taken ("at"), so the time it spent on its way doesn't
   count as an error. Players that only report whole seconds are recognised: a report then says
   "at least this far, less than a second further". */

const MAX_LEAD = 0.5;   // never sit more than this above the lower bound
const MAX_SLEW = 0.15;  // max correction speed, seconds per second
const SNAP_ERR = 1.2;   // larger differences are treated as a seek and applied at once
const SEEK_JUMP = 2.5;  // a report this far from the clock is a seek
const DRIFT = 0.002;    // bounds loosen slowly in case the two clocks run at different speeds
const EXACT_SPAN = 0.05; // an exact report's uncertainty (s)
const WHOLE_SPAN = 1.08; // a whole-second report: the true position lies in [P, P + 1)

export class PlaybackClock {
  playing = false;
  private has = false;
  private intCount = 0;
  private quantized = false;
  private L = 0; private U = 0; private refT = 0; // lower / upper bound for the position at refT
  private reanchor = false; // after a pause: the next report starts fresh
  private contra = 0;       // reports in a row that contradict the lower bound (a small rewind)
  private c = 0; private cT = 0; // displayed clock
  /** When it returns true, the clock may jump straight to the estimate (nothing visible would jump). */
  snapOK: (c: number) => boolean = () => true;

  private elapsed(fromT: number, now: number) { return this.playing ? (now - fromT) / 1000 : 0; }
  private advance(now: number) {
    const el = this.elapsed(this.refT, now);
    if (el) { this.L += el * (1 - DRIFT); this.U += el * (1 + DRIFT); }
    this.refT = now;
  }
  private target(now: number): number {
    if (!this.has) return 0;
    const el = this.elapsed(this.refT, now);
    const L = this.L + el * (1 - DRIFT), U = this.U + el * (1 + DRIFT);
    return Math.max(0, L + Math.min(MAX_LEAD, Math.max(0, (U - L) / 2)));
  }

  /** A new song: start from its beginning (or the given position). */
  reset(position = 0, now: number) {
    this.has = false; this.intCount = 0; this.quantized = false; this.contra = 0; this.reanchor = false;
    this.observeAt(position, now);
    this.intCount = 0; // a reset value says nothing about how the player reports
    this.c = this.target(now); this.cT = now;
  }

  /** Playing / paused. */
  setPlaying(p: boolean, now: number) {
    if (p === this.playing) return;
    this.advance(now);   // freeze everything at the current moment before switching
    this.position(now);
    this.playing = p;
    this.cT = now;
    // While paused the player stops, and reports may run a moment behind: start fresh from the
    // first report after resuming.
    if (p) this.reanchor = true;
  }

  /** A position report P (seconds) as the player gave it, read `age` seconds before `now`. */
  observeAt(P: number, now: number, age = 0) {
    if (!Number.isFinite(P)) return;
    // (Whole seconds are recognised in the player's own value, before the age is added.)
    const isInt = Math.abs(P - Math.round(P)) < 1e-6;
    P = Math.max(0, P + (this.playing ? Math.max(0, age) : 0));
    this.intCount = isInt ? this.intCount + 1 : 0;
    if (!isInt) this.quantized = false;
    else if (this.intCount >= 3) this.quantized = true;
    this.advance(now);
    const ub = P + (this.quantized ? WHOLE_SPAN : EXACT_SPAN);
    const fresh = () => { this.L = P; this.U = ub; this.reanchor = false; this.contra = 0; };
    if (!this.has) { this.has = true; fresh(); return; }
    if (this.reanchor || Math.abs(P - this.L) > SEEK_JUMP || ub < this.L - 0.3) { fresh(); return; }
    // A report whose upper bound lies below our lower bound can't happen during normal playback;
    // twice in a row means the user rewound a little.
    if (ub < this.L + 0.02) { if (++this.contra >= 2) { fresh(); return; } }
    else this.contra = 0;
    if (P > this.L) this.L = P;
    if (ub < this.U) this.U = ub;
    if (this.U < this.L + 0.03) this.U = this.L + 0.03;
  }

  /** Song position in seconds, as shown: smooth while playing. */
  position(now: number): number {
    const target = this.target(now);
    if (!this.playing) { this.c = target; this.cT = now; return target; }
    const dt = Math.max(0, (now - this.cT) / 1000);
    this.cT = now;
    let c = this.c + dt;
    const err = target - c;
    if (Math.abs(err) > SNAP_ERR || (Math.abs(err) > 0.02 && this.snapOK(c))) c = target;
    else if (Math.abs(err) > 0.005) c += Math.max(-MAX_SLEW * dt, Math.min(MAX_SLEW * dt, err * 2.5 * dt));
    this.c = c;
    return c;
  }
}
