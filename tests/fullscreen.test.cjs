'use strict';
// Going full screen (goFullScreen in ui/app.js): nothing of the page is seen until the window and the page have their new size.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const code = fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop/ui/app.js'), 'utf8');
const from = code.indexOf('let fullTurn = 0'), part = code.slice(from, code.indexOf('\n}', from) + 2);

function page({ hidden = false } = {}) {
  const frames = [], timers = [], sent = [], classes = new Set(), w = { size: 1000, woken: 0, measured: 0 };
  const root = { classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) } };
  const it = new Function('document', 'send', 'Motion', 'lyricsFrame', 'Event', 'requestAnimationFrame', 'setTimeout', 'w',
    `with (w) { ${part}; return { go: goFullScreen, told: (on) => { if (fullSettled) fullSettled(on); } }; }`)(
    { hidden, documentElement: root, body: {} }, (cmd, value) => sent.push([cmd, value]), { wake: () => w.woken++ },
    { contentWindow: { dispatchEvent: () => w.measured++ } }, class {}, (f) => frames.push(f), (f, ms) => timers.push([f, ms]),
    Object.defineProperties(w, { innerWidth: { get: () => w.size }, innerHeight: { value: 800 }, devicePixelRatio: { value: 1 } }));
  const frame = (n = 1) => { while (n--) frames.splice(0).forEach((f) => f()); };
  const time = () => { while (timers.length) timers.shift()[0](); };
  return { ...it, w, sent, frame, time, covered: () => classes.has('fullswap') };
}

test('the window changes once the empty page has been drawn', () => {
  const p = page();
  p.go(true);
  assert.ok(p.covered());
  p.frame();
  assert.deepStrictEqual(p.sent, []);
  p.frame();
  assert.deepStrictEqual(p.sent, [['fullscreen', 1]]);
});

test('the page is seen again when its size has settled, not before', () => {
  const p = page();
  p.go(true); p.frame(2); p.told(true);
  p.frame(2); p.w.size = 1936; p.frame(2); p.w.size = 1920; p.frame(2);
  assert.ok(p.covered());
  p.frame(4);
  assert.ok(!p.covered());
  assert.deepStrictEqual([p.w.woken, p.w.measured], [1, 1]);
});

test('out again at once: only the last wish counts', () => {
  const p = page();
  p.go(true); p.go(false); p.frame(2);
  assert.deepStrictEqual(p.sent, [['fullscreen', 0]]);
  p.told(true); p.frame(9);
  assert.ok(p.covered());
  p.told(false); p.frame(9);
  assert.ok(!p.covered());
});

test('without an answer the page comes back by itself', () => {
  const p = page();
  p.go(true); p.time();
  assert.deepStrictEqual(p.sent, [['fullscreen', 1]]);
  assert.ok(!p.covered());
  assert.strictEqual(p.w.woken, 1);
});

test('a page nobody sees never waits to be drawn', () => {
  const p = page({ hidden: true });
  p.go(true);
  assert.deepStrictEqual(p.sent, [['fullscreen', 1]]);
});
