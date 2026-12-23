const test = require('node:test');
const assert = require('node:assert');
const { once, song, album } = require('../src/YTMusicDesktop/ui/names.js');

test('a duo and each of the two again: named once', () => {
  assert.equal(once('Macklemore & Ryan Lewis, Macklemore, Ryan Lewis'), 'Macklemore & Ryan Lewis');
  assert.equal(once('Macklemore, Ryan Lewis, Macklemore & Ryan Lewis, Wanz'), 'Macklemore & Ryan Lewis, Wanz');
  assert.equal(once('Demo, demo, Other'), 'Demo, Other');
});

test('names that only look alike stay', () => {
  for (const s of ['', 'Solo', 'Tyler, The Creator', 'Simon & Garfunkel', 'A & B, A', 'Earth, Wind & Fire', 'Macklemore, Ryan Lewis', 'Crosby, Stills, Nash & Young']) assert.equal(once(s), s);
});

test('a guest among the artists is left out of the song name', () => {
  const by = 'Clean Bandit, Zara Larsson';
  for (const t of ['Symphony (feat. Zara Larsson)', 'Symphony [ft. Zara Larsson]', 'Symphony feat. Zara Larsson', 'Symphony (with Zara Larsson)', 'Symphony (Feat Zara Larsson)']) assert.equal(song(t, by), 'Symphony');
  assert.equal(song('Symphony (feat. Zara Larsson) [MK Remix]', by), 'Symphony [MK Remix]');
  assert.equal(song('Symphony feat. Zara Larsson - Acoustic Version', by), 'Symphony - Acoustic Version');
  assert.equal(song('Déjà Vu (feat. JAY-Z)', 'Beyoncé, Jay-Z'), 'Déjà Vu');
  assert.equal(song('Crazy in Love (feat. Beyonce & JAY-Z)', 'Beyoncé & JAY-Z'), 'Crazy in Love');
});

test('a guest named nowhere else stays, and so does everything that is no guest', () => {
  assert.equal(song('Got 2 Luv U (feat. Alexis Jordan)', 'Sean Paul'), 'Got 2 Luv U (feat. Alexis Jordan)');
  assert.equal(song('Thrift Shop (feat. Wanz & Somebody)', 'Macklemore, Wanz'), 'Thrift Shop (feat. Wanz & Somebody)');
  for (const t of ['', 'Enemy', 'Dancing with a Stranger', 'Stay With Me', 'Ft. Worth Blues', 'feat. Zara Larsson', 'Symphony (feat. Zara Larsson Remix)', 'Song (with lyrics)']) assert.equal(song(t, 'Zara Larsson'), t);
  assert.equal(song(undefined, undefined), '');
});

test('an album name goes without its guests', () => {
  assert.equal(album('Symphony (feat. Zara Larsson)', 'Clean Bandit, Zara Larsson'), 'Symphony');
  assert.equal(album('Symphony (feat. Zara Larsson)', 'Clean Bandit'), 'Symphony');
  assert.equal(album('Symphony (feat. Zara Larsson) [Remixes]', 'Clean Bandit'), 'Symphony [Remixes]');
  for (const n of ['Dancing With The Devil', 'Live (with The Orchestra)', 'What Is Love?', '']) assert.equal(album(n, 'Clean Bandit'), n);
});
