// Tests for bridge/volume.js, the volume on a player page. Run: node --test tests/volume.test.cjs
// (made-up pages, no sound)
const test = require('node:test');
const assert = require('node:assert/strict');
const telnesVolume = require('../src/YTMusicDesktop/bridge/volume.js');

// A page: its own slider (`page`), which answers after `lag` ms, and the element's loudness (`gain`).
function make({ page = 31, lag = 0, settle = 2500, byHand } = {}) {
  const p = { t: 1000, page, gain: -1, set: [], moved: [], later: [] };
  p.v = telnesVolume({
    now: () => p.t, settle, byHand,
    setGain: (g) => { p.gain = g; },
    page: () => p.page,
    setPage: (v) => { p.set.push(v); if (lag) p.later.push([p.t + lag, v]); else p.page = v; },
    moved: (v) => p.moved.push(v),
  });
  p.run = (ms) => {
    for (const end = p.t + ms; p.t < end;) {
      p.t += 100;
      while (p.later.length && p.later[0][0] <= p.t) p.page = p.later.shift()[1];
      p.v.tick();
    }
  };
  return p;
}
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' is not ' + b);

test('until telnes says the volume, the page is left alone', () => {
  const p = make();
  p.run(5000);
  assert.equal(p.gain, -1);
  assert.deepEqual(p.set, []);
  assert.equal(p.v.level, null);
});

test('after a start the page takes telnes’ volume, not the other way round', () => {
  const p = make({ page: 3 });
  p.v.set(60);
  close(p.gain, 0.6);
  p.run(5000);
  assert.equal(p.page, 60);
  assert.deepEqual(p.moved, []);
});

test('a new song that brings the page’s own loudness gets telnes’ again', () => {
  const p = make();
  p.v.set(50);
  p.run(3000);
  p.gain = 1;
  p.run(100);
  close(p.gain, 0.5);
});

test('the same number is as loud on both pages', () => {
  const youtube = make({ page: 100, settle: 600, byHand: () => false }), spotify = make({ page: 31 });
  for (const p of [youtube, spotify]) { p.v.set(70); p.run(3000); }
  close(youtube.gain, spotify.gain);
});

test('moving the page’s slider moves telnes’ volume', () => {
  const p = make();
  p.v.set(50);
  p.run(3000);
  p.page = 80.4;
  p.run(100);
  assert.deepEqual(p.moved, [80]);
  close(p.gain, 0.8);
  p.run(3000);
  assert.deepEqual(p.moved, [80]);
  assert.equal(p.set.length, 1); // (only the 50 at the start)
});

test('a page that changes its number by itself is put back', () => {
  const p = make({ settle: 600, byHand: () => false });
  p.v.set(50);
  p.run(2000);
  p.page = 100;
  p.run(2000);
  assert.equal(p.page, 50);
  assert.deepEqual(p.moved, []);
});

test('dragging telnes’ slider: the page gets a few numbers and ends on the last', () => {
  const p = make({ lag: 1400 });
  for (let v = 1; v <= 40; v++) { p.v.set(v); p.t += 25; }
  close(p.gain, 0.4);
  assert.ok(p.set.length <= 5, p.set.length + ' pushes');
  p.run(6000);
  assert.equal(p.page, 40);
  assert.deepEqual(p.moved, []);
});

test('a page that does not take the number is not asked for ever', () => {
  const p = make();
  p.v.set(50);
  for (let i = 0; i < 600; i++) { p.run(100); p.page = 31; }
  assert.ok(p.set.length <= 6, p.set.length + ' pushes');
  assert.equal(p.v.level, 50);
});

test('Spotify on another device: its volume is neither read nor set, and telnes’ is set on coming back', () => {
  const p = make();
  p.v.set(50);
  p.run(3000);
  p.page = null;
  p.run(5000);
  p.page = 90; // (back here, still showing the phone's)
  p.run(3000);
  assert.deepEqual(p.moved, []);
  assert.equal(p.page, 50);
});

test('the sleep timer turns the sound down, never the number', () => {
  const p = make();
  p.v.set(50);
  p.run(3000);
  p.v.fade(0.5);
  p.run(500);
  close(p.gain, 0.25);
  assert.equal(p.v.level, 50);
  assert.equal(p.page, 50);
  p.v.fade(1);
  close(p.gain, 0.5);
});

test('levels for the visualizers are the same at any volume, and never endless', () => {
  const p = make();
  assert.equal(p.v.evenOut, 1);
  p.v.set(50);
  close(p.v.evenOut * p.gain, 0.5);
  p.v.set(0);
  assert.equal(p.v.evenOut, 1);
});

// ---------- the volume keys before the players have loaded (ui/app.js) ----------
test('the volume keys count from telnes’ own volume right at the start', () => {
  const src = (f) => require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/YTMusicDesktop', f), 'utf8').replace(/\r\n/g, '\n');
  const app = src('ui/app.js'), cut = (from, to) => { const a = app.indexOf(from), b = app.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return app.slice(a, b); };
  const sent = [], sliders = [{ value: 100 }], state = { volume: undefined };
  const c = { sent, state, all: () => sliders, fillSlider() {}, toast() {}, send: (cmd, v) => sent.push(v), document: { querySelector: () => null }, window: {}, big: {}, dialogOpen: () => false };
  const keys = cut('  if (ctrl && (e.key === \'ArrowUp\'', '  if (ctrl || e.altKey) return;'), mute = cut('  else if (key === \'m\'', '\n  }\n').replace('else if', 'if') + '\n  }';
  const t = require('node:vm').runInNewContext(`${cut('let volumeBeforeMute', '\nfunction setVolume')}\n${cut('function setVolume', '\n}')}\n}\nfunction press(k, ctrl) { const e = { key: k, preventDefault() {} }, key = k.toLowerCase(); ${keys}\n${mute} }\n({ press, know: typeof knowVolume === 'function' ? knowVolume : () => {} })`, c);
  t.press('ArrowUp', true); t.press('m', false);
  assert.deepEqual(sent, []); // (not known yet: not made nearly silent)
  t.know(60);
  assert.equal(sliders[0].value, 60);
  t.press('ArrowUp', true); t.press('m', false); t.press('m', false);
  assert.deepEqual(sent, [65, 0, 65]);
  assert.match(src('MainWindow.xaml.cs'), /case "ready":[\s\S]{0,1800}type = "volume", value = Volume/);
});
