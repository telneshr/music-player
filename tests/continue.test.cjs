// Tests for ui/continue.js: going on with the song after an update. Run: node --test tests/continue.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const { step } = require('../src/YTMusicDesktop/ui/continue.js');

const at = (more) => step({ waited: 5000, sincePress: 5000, presses: 0, playing: false, spotify: false, held: false, waiting: false, loaded: false, mix: false, ready: true, ...more });

test('a YouTube Music song: play is pressed once it is there', () => {
  assert.equal(at({}), 'wait');
  assert.equal(at({ waiting: true }), 'resume');
  assert.equal(at({ loaded: true }), 'toggle');
});

test('a Spotify song waits for its page, which still has the queue', () => {
  assert.equal(at({ spotify: true, waiting: true }), 'wait');
  assert.equal(at({ spotify: true, waiting: true, held: true }), 'resume');
  assert.equal(at({ spotify: true, waiting: true, waited: 26000 }), 'resume'); // (the page lost it: from its album)
});

test('a mixed playlist goes on once telnes can play', () => {
  assert.equal(at({ mix: true, ready: false }), 'wait');
  assert.equal(at({ mix: true }), 'mix');
  assert.equal(at({ mix: true, spotify: true }), 'wait');
  assert.equal(at({ mix: true, spotify: true, held: true }), 'mix');
});

test('it ends when something plays, is never pressed twice at once, and gives up', () => {
  assert.equal(at({ playing: true, waiting: true }), 'done');
  assert.equal(at({ waiting: true, presses: 1 }), 'wait');
  assert.equal(at({ waiting: true, presses: 1, sincePress: 9500 }), 'resume');
  assert.equal(at({ waiting: true, presses: 3, sincePress: 9500 }), 'stop');
  assert.equal(at({ waiting: true, waited: 61000 }), 'stop');
});
