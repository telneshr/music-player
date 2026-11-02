/* Smooth position handling: the host may report the position only every 20 s or more. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { PlaybackClock } from '../src/clock.ts';
import { LyricsEngine } from '../src/engine.ts';
import { MemoryStorage } from '../src/cache.ts';

const FRAME = 1000 / 30;

/** Runs the clock frame by frame from `from` to `to` (ms), returning [time, shown position] pairs. */
function frames(clock: PlaybackClock, from: number, to: number) {
  const out: [number, number][] = [];
  for (let t = from; t <= to; t += FRAME) out.push([t, clock.position(t)]);
  return out;
}
/** The largest step between two frames, as a speed (shown seconds per real second). */
function speeds(f: [number, number][]) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 1; i < f.length; i++) {
    const v = (f[i][1] - f[i - 1][1]) / ((f[i][0] - f[i - 1][0]) / 1000);
    lo = Math.min(lo, v); hi = Math.max(hi, v);
  }
  return { lo, hi };
}

test('between reports the clock runs on by itself, exactly at real time', () => {
  const c = new PlaybackClock();
  c.reset(0, 0);
  c.setPlaying(true, 0);
  c.observeAt(30.21, 0);
  const f = frames(c, 0, 25000); // 25 s with no report at all
  const { lo, hi } = speeds(f.slice(1));
  assert.ok(Math.abs(lo - 1) < 1e-6 && Math.abs(hi - 1) < 1e-6, `speed ${lo}..${hi}`);
  assert.ok(Math.abs(f[f.length - 1][1] - (30.21 + f[f.length - 1][0] / 1000)) < 0.03);
});

test('reports every 20 s with small errors: no jumps while a line is sung, never backwards', () => {
  const c = new PlaybackClock();
  c.snapOK = () => false; // a line is always being sung: corrections must glide
  c.reset(0, 0);
  c.setPlaying(true, 0);
  c.observeAt(0, 0);
  // The player's clock runs 0.4 % fast (or the reports are a bit off): each report says a little more.
  const truth = (ms: number) => ms / 1000 * 1.004;
  const all: [number, number][] = [];
  for (let k = 0; k < 9; k++) {
    const t0 = k * 20000;
    if (k) c.observeAt(truth(t0) + (k % 2 ? 0.3 : -0.2), t0); // a report every 20 s, off by up to 0.3 s
    all.push(...frames(c, t0 + (k ? FRAME : 0), t0 + 20000 - FRAME));
  }
  const { lo, hi } = speeds(all);
  assert.ok(lo >= 0.85 - 1e-6, `never slower than 85 % (was ${lo.toFixed(3)})`);
  assert.ok(hi <= 1.15 + 1e-6, `never faster than 115 % (was ${hi.toFixed(3)})`);
  assert.ok(lo > 0, 'never backwards');
  // And it stays close to the player.
  const end = all[all.length - 1];
  assert.ok(Math.abs(end[1] - truth(end[0])) < 0.5, `off by ${(end[1] - truth(end[0])).toFixed(2)} s`);
});

test('a correction glides at most 0.15 s per second, then the clock is on time', () => {
  const c = new PlaybackClock();
  c.snapOK = () => false;
  c.reset(0, 0); c.setPlaying(true, 0); c.observeAt(10.13, 0);
  c.position(20000);
  c.observeAt(30.93, 20000); // the player is 0.8 s further than the clock thought
  const f = frames(c, 20000, 32000);
  const { hi } = speeds(f.slice(1));
  assert.ok(hi <= 1.15 + 1e-6);
  const last = f[f.length - 1];
  assert.ok(Math.abs(last[1] - (30.93 + (last[0] - 20000) / 1000)) < 0.02, 'caught up');
});

test('a seek (or a jump of more than 1.2 s) is applied at once', () => {
  const c = new PlaybackClock();
  c.snapOK = () => false;
  c.reset(0, 0); c.setPlaying(true, 0); c.observeAt(10.4, 0);
  c.position(5000);
  c.observeAt(95.4, 5000);
  assert.ok(Math.abs(c.position(5000 + FRAME) - (95.4 + FRAME / 1000)) < 0.03);
  c.observeAt(40.4, 6000);
  assert.ok(Math.abs(c.position(6000) - 40.4) < 0.03, 'backwards seek too');
});

test('when no line is showing, small corrections snap', () => {
  const c = new PlaybackClock();
  c.snapOK = () => true;
  c.reset(0, 0); c.setPlaying(true, 0); c.observeAt(10.25, 0);
  c.position(1000);
  c.observeAt(11.75, 1000);
  assert.ok(Math.abs(c.position(1000 + FRAME) - (11.75 + FRAME / 1000)) < 0.03);
});

test('pause holds the position, play continues from it', () => {
  const c = new PlaybackClock();
  c.reset(0, 0); c.setPlaying(true, 0); c.observeAt(50.3, 0);
  c.setPlaying(false, 2000); c.observeAt(52.3, 2000);
  assert.ok(Math.abs(c.position(2000) - 52.3) < 0.05);
  assert.ok(Math.abs(c.position(60000) - 52.3) < 0.05, 'stays while paused');
  c.setPlaying(true, 60000); c.observeAt(52.3, 60000);
  assert.ok(Math.abs(c.position(61000) - 53.3) < 0.05);
});

test('a player that only reports whole seconds: the clock sits half a second above its reports', () => {
  const c = new PlaybackClock();
  c.reset(0, 0); c.setPlaying(true, 0);
  for (const s of [3, 4, 5]) c.observeAt(s, (s - 3) * 1000, 0.2); // whole seconds, each read 0.2 s before arriving
  const shown = c.position(2000);
  assert.ok(shown > 5.2 && shown < 6.2, `shown ${shown.toFixed(2)} lies within [5.2, 6.2)`);
});

test('setPlayback: a report taken a moment ago counts the time it spent on its way', () => {
  let wall = 1_700_000_000_000, perf = 5000;
  const e = new LyricsEngine({ storage: new MemoryStorage(), fetch: async () => { throw new Error('offline'); }, now: () => wall, perfNow: () => perf });
  e.setPlayback({ position: 42.25, playing: true, at: wall - 1500 }); // read 1.5 s ago
  assert.ok(Math.abs(e.position() - 43.75) < 0.06, `position ${e.position()}`);
  wall += 20000; perf += 20000;
  assert.ok(Math.abs(e.position() - 63.75) < 0.06);
  e.setPlayback({ position: 70.25, playing: false, at: wall });
  wall += 10000; perf += 10000;
  assert.ok(Math.abs(e.position() - 70.25) < 0.06, 'paused');
  e.setOptions({ offsetMs: 500 });
  assert.ok(Math.abs(e.lyricTime() - 70.75) < 0.06, 'offset moves the lyrics');
});
