// Tests for bridge/sleeper.js, the sleep timer on a player page. Run: node --test tests/sleep.test.cjs
// (a made-up player and clock; nothing plays)
const test = require('node:test');
const assert = require('node:assert/strict');
const sleeper = require('../src/YTMusicDesktop/bridge/sleeper.js');

// A player that moves on by itself, ticked every 100 ms as on the page.
function player(more = {}) {
  const p = { t: 1000000, id: 'one', pos: 30, dur: 200, on: true, vol: 80, pauses: 0, kept: null, loudest: null, ...more };
  p.s = sleeper({
    now: () => p.t, playing: () => p.on, key: () => p.id, pos: () => p.pos, dur: () => p.dur,
    volume: () => p.vol, setVolume: (v) => { p.vol = v; },
    pause: () => { p.pauses++; if (!p.deaf) p.on = false; },
    remember: (v) => { p.kept = v; }, remembered: () => p.kept,
  });
  p.run = (seconds, each) => {
    for (let i = 0; i < Math.round(seconds * 10); i++) {
      p.t += 100;
      if (p.on) p.pos = Math.round((p.pos + 0.1) * 10) / 10;
      if (each) each();
      p.s.tick();
    }
  };
  return p;
}
const timed = (p, seconds) => p.s.set('time', p.t + seconds * 1000);

test('the time runs out: the volume goes down gently, it pauses, and the volume goes back', () => {
  const p = player();
  timed(p, 60);
  p.run(49);
  assert.equal(p.vol, 80);
  p.run(6);
  assert.ok(p.vol > 0 && p.vol < 60, 'fading: ' + p.vol);
  assert.equal(p.s.volume, 80); // (what's shown)
  assert.equal(p.kept, 80);
  p.run(6);
  assert.equal(p.on, false);
  assert.equal(p.pauses, 1);
  assert.equal(p.vol, 80);
  assert.equal(p.kept, null);
  assert.ok(p.s.slept);
});

test('the volume waits for the page to be quiet, and a page that did not pause is asked again', () => {
  const p = player({ deaf: true });
  timed(p, 3);
  p.run(5);
  assert.equal(p.on, true);
  assert.equal(p.vol, 0);
  assert.ok(p.pauses >= 2);
  p.deaf = false;
  p.run(3);
  assert.equal(p.on, false);
  assert.equal(p.vol, 80);
});

test('turning it off or adding time during the fade puts the volume back', () => {
  for (const change of [(p) => p.s.set('off', 0), (p) => timed(p, 600)]) {
    const p = player();
    timed(p, 12);
    p.run(8);
    assert.ok(p.vol < 80);
    change(p);
    p.run(1);
    assert.equal(p.vol, 80);
    assert.equal(p.on, true);
  }
});

test('the volume changed during the fade is the one to go back to', () => {
  const p = player();
  timed(p, 12);
  p.run(6);
  p.s.userVolume(50);
  p.run(10);
  assert.equal(p.vol, 50);
});

test('paused by hand during the fade: the volume is back at once, and nothing is paused later', () => {
  const p = player();
  timed(p, 12);
  p.run(8);
  p.s.asked();
  p.on = false;
  p.run(1);
  assert.equal(p.vol, 80);
  p.run(30);
  assert.equal(p.pauses, 0);
});

test('time up between two songs: what starts by itself is paused, what you start is not', () => {
  const p = player({ on: false });
  timed(p, 3);
  p.run(5);
  assert.ok(p.s.slept, 'so a mixed playlist does not go on');
  p.on = true; // (a song that was still loading)
  p.run(1);
  assert.equal(p.on, false);
  p.s.asked();
  p.on = true;
  p.run(5);
  assert.equal(p.on, true);
  assert.equal(p.s.slept, '');
});

test('end of this song: pauses just before the end, fading, and the next one is not heard', () => {
  const p = player({ pos: 190 });
  p.s.set('song', 1);
  let paused = null;
  p.run(12, () => { if (!p.on && paused == null) paused = p.pos; });
  assert.ok(paused >= 199.5 && paused < 200, 'paused at ' + paused);
  assert.equal(p.vol, 80);
  assert.equal(p.s.slept, 'song:1');
  assert.equal(p.s.armed, 'off');
  p.s.asked(); // play again: the song finishes and the next one plays
  p.on = true;
  p.run(2);
  assert.equal(p.on, true);
});

test('end of this song: a listed length longer than the song still stops at the next one', () => {
  const p = player({ pos: 100 });
  p.s.set('song', 1);
  p.run(5);
  p.id = 'two'; // (ran out 95 s before the listed length, nobody asked)
  p.pos = 0;
  p.run(1);
  assert.equal(p.on, false);
});

test('end of this song: a song you pick yourself becomes the one', () => {
  const p = player({ pos: 197 });
  p.s.set('song', 1);
  p.run(0.5);
  p.s.asked();
  Object.assign(p, { id: 'two', pos: 0, dur: 100 });
  p.run(20);
  assert.equal(p.on, true);
  p.run(85);
  assert.equal(p.on, false);
  assert.equal(p.id, 'two');
});

test('end of this song: a change of version as a song starts is not an end', () => {
  const p = player({ pos: 6 });
  p.s.set('song', 1);
  p.run(1);
  Object.assign(p, { id: 'one-song-version', pos: 7 });
  p.run(3);
  assert.equal(p.on, true);
});

test('end of this song: "repeat this song" does not start it again', () => {
  const p = player({ pos: 195 });
  p.s.set('song', 1);
  p.run(1);
  p.pos = 0; // (jumped back to the start before the pause could)
  p.run(1);
  assert.equal(p.on, false);
});

test('end of this song: the last song in the queue stops by itself, and that counts', () => {
  const p = player({ pos: 195 });
  p.s.set('song', 1);
  p.run(1);
  p.pos = 199.6;
  p.on = false;
  p.run(1);
  assert.equal(p.s.slept, 'song:1');
  assert.equal(p.vol, 80);
});

test('a fade cut short by the app closing is put right on the next start', () => {
  const p = player({ vol: 12, kept: 80 });
  // (The page is new: it finds what was kept.)
  p.s.tick();
  assert.equal(p.vol, 80);
  assert.equal(p.kept, null);
});

test('the PC slept through the end of the timer: the music that goes on as it wakes is paused', () => {
  const p = player();
  timed(p, 600);
  p.run(5);
  p.t += 3600 * 1000; // (asleep: nothing runs)
  p.run(3);
  assert.deepEqual([p.on, p.pauses, p.vol], [false, 1, 80]);
  // Played again, it stays on.
  p.on = true; p.s.asked(); p.run(60);
  assert.deepEqual([p.on, p.pauses], [true, 1]);
});
