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

test('updated from 1.2.0: the volume YouTube Music\'s page kept is told once; a new PC has none', () => {
  const kept = (data) => JSON.stringify({ data: JSON.stringify(data), expiration: 1, creation: 1 });
  assert.equal(telnesVolume.before(kept({ volume: 20, muted: false })), 20);
  for (const none of [null, '', 'x', '{}', kept({ volume: 0, muted: true }), kept({}), kept({ volume: 400 })]) assert.equal(telnesVolume.before(none), null);
  const read = (f) => require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/YTMusicDesktop', f), 'utf8');
  const bridge = read('bridge/player-bridge.js');
  // Read before telnes' own volume is put on the page, and told only until then.
  assert.ok(bridge.indexOf("telnesVolume.before(localStorage.getItem('yt-player-volume'))") > 0 && bridge.indexOf('const volumeBefore = ') < bridge.indexOf('const volume = telnesVolume('));
  assert.match(bridge, /volumeBefore: volume\.level == null \? volumeBefore : null/);
  assert.match(read('MainWindow.xaml.cs'), /if \(volumeNew && page == "youtube" && root\.TryGetProperty\("volumeBefore"/);
});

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
