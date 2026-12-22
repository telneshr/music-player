const test = require('node:test');
const assert = require('node:assert');
const { once } = require('../src/YTMusicDesktop/ui/names.js');

test('a duo and each of the two again: named once', () => {
  assert.equal(once('Macklemore & Ryan Lewis, Macklemore, Ryan Lewis'), 'Macklemore & Ryan Lewis');
  assert.equal(once('Macklemore, Ryan Lewis, Macklemore & Ryan Lewis, Wanz'), 'Macklemore & Ryan Lewis, Wanz');
  assert.equal(once('Demo, demo, Other'), 'Demo, Other');
});

test('names that only look alike stay', () => {
  for (const s of ['', 'Solo', 'Tyler, The Creator', 'Simon & Garfunkel', 'A & B, A', 'Earth, Wind & Fire', 'Macklemore, Ryan Lewis', 'Crosby, Stills, Nash & Young']) assert.equal(once(s), s);
});
