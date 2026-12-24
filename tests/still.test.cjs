// Tests for bridge/still.js, endless animations on a player page out of sight. Run: node --test tests/still.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const telnesStill = require('../src/YTMusicDesktop/bridge/still.js');

function page() {
  const timeline = {}, list = [];
  let started;
  const anim = (more = {}) => {
    const { iterations = Infinity, ...rest } = more;
    const a = { animationName: 'spin', playState: 'running', timeline, effect: { getTiming: () => ({ iterations }) }, pause() { this.playState = 'paused'; }, play() { this.playState = 'running'; }, ...rest };
    list.push(a);
    return a;
  };
  const doc = { timeline, getAnimations: () => [...list], addEventListener: (_, f) => { started = f; } };
  return { doc, anim, start: (a) => started({ target: { getAnimations: () => [a] } }) };
}

test('nothing is touched until the app says the page is out of sight', () => {
  const p = page(), a = p.anim();
  telnesStill(p.doc);
  p.start(a);
  assert.equal(a.playState, 'running');
});

test('endless ones stand still out of sight, also those that start there, and go on when shown', () => {
  const p = page(), a = p.anim(), still = telnesStill(p.doc);
  still.shown(false);
  assert.equal(a.playState, 'paused');
  const b = p.anim();
  p.start(b);
  assert.equal(b.playState, 'paused');
  still.shown(true);
  assert.deepEqual([a.playState, b.playState], ['running', 'running']);
  const c = p.anim();
  p.start(c);
  assert.equal(c.playState, 'running');
});

test('animations that end, transitions, scroll-driven ones and ones the page itself paused stay as they are', () => {
  const p = page(), ends = p.anim({ iterations: 1 }), moves = p.anim({ animationName: undefined }), scrolls = p.anim({ timeline: {} }), own = p.anim({ playState: 'paused' });
  const still = telnesStill(p.doc);
  still.shown(false);
  assert.deepEqual([ends, moves, scrolls].map((a) => a.playState), ['running', 'running', 'running']);
  still.shown(true);
  assert.equal(own.playState, 'paused');
});

test('a page that replaces the clock and getAnimations with its own changes nothing', () => {
  const p = page(), a = p.anim(), still = telnesStill(p.doc);
  p.doc.timeline = {};
  p.doc.getAnimations = () => [];
  still.shown(false);
  assert.equal(a.playState, 'paused');
  still.shown(true);
  assert.equal(a.playState, 'running');
});
