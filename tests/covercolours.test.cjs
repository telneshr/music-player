// Tests for the colours taken from a cover (ui/themes.js) and the choice about Spotify's covers (ui/crate.js).
// Run: node --test tests/*.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ui = path.join(__dirname, '../src/YTMusicDesktop/ui');
const src = fs.readFileSync(path.join(ui, 'themes.js'), 'utf8').replace(/\r\n/g, '\n');
const from = src.indexOf('  function coverTone('), to = src.indexOf('\n  }\n', from) + 5;
const coverTone = new Function(src.slice(from, to) + '; return coverTone;')();
const cover = (...parts) => parts.flatMap(([n, r, g, b]) => Array.from({ length: n }, () => [r, g, b, 255]).flat());
const read = (hsl) => hsl.match(/hsl\((\d+) (\d+)% (\d+)%\)/).slice(1).map(Number);

test('a dark, dull cover with a little blue stays dull', () => {
  const [, sat] = read(coverTone(cover([95, 40, 38, 36], [5, 60, 110, 200])));
  assert.ok(sat < 20, 'saturation ' + sat);
});

test('a blue cover gives a blue, a grey, black or white one a grey', () => {
  const [hue, sat] = read(coverTone(cover([80, 20, 70, 200], [20, 240, 240, 240])));
  assert.ok(hue > 200 && hue < 240 && sat > 40);
  for (const g of [0, 128, 255]) assert.deepEqual(read(coverTone(cover([10, g, g, g]))), [0, 0, 22]);
});

const take = (name) => { const a = src.indexOf('  function ' + name + '('), b = src.indexOf('\n  }\n', a) + 5; return new Function(src.slice(a, b) + '; return ' + name + ';')(); };
const coverCells = take('coverCells'), wordsFrom = take('wordsFrom');

test('a red on a white cover stays red behind the screen; a grey cover stays grey', () => {
  const size = 50, px = (at) => Array.from({ length: size * size }, (_, i) => at(i % size, Math.floor(i / size))).flatMap((c) => [...c, 255]);
  // Every tenth column is red, the rest white.
  const red = coverCells(px((x) => (x % 10 === 0 ? [210, 20, 30] : [245, 245, 245])), size, 5);
  assert.equal(red.length, 25);
  for (const [r, g, b] of red) assert.ok(r - g > 80 && r - b > 80, [r, g, b].join());
  for (const [r, g, b] of coverCells(px(() => [90, 90, 90]), size, 5)) assert.ok(r === 90 && g === 90 && b === 90);
  // Each colour stays on its side.
  const halves = coverCells(px((x) => (x < 25 ? [200, 30, 30] : [30, 30, 200])), size, 5);
  assert.ok(halves[0][0] > halves[0][2] && halves[4][2] > halves[4][0]);
});

test('the words being sung take another colour of the cover, or a light tint of its only one', () => {
  const hue = (s) => Number(s.match(/hsl\((\d+)/)[1]), light = (s) => Number(s.match(/(\d+)%\)/)[1]);
  const two = wordsFrom([{ hue: 217, sat: 80, weight: 100 }, { hue: 202, sat: 80, weight: 60 }, { hue: 7, sat: 80, weight: 20 }]);
  assert.equal(hue(two), 7);
  const one = wordsFrom([{ hue: 217, sat: 80, weight: 100 }, { hue: 7, sat: 80, weight: 3 }]);
  assert.equal(hue(one), 217);
  assert.ok(light(one) >= 80);
  assert.equal(wordsFrom([]), '');
});

test('Spotify covers have their own rules until the person lets them go', () => {
  const C = require(path.join(ui, 'crate.js')), url = 'https://i.scdn.co/image/abc';
  assert.equal(C.spotifyArt(url), true);
  global.SpotifyCovers = { free: true };
  assert.equal(C.spotifyArt(url), false);
  global.SpotifyCovers.free = false;
  assert.equal(C.spotifyArt(url), true);
  delete global.SpotifyCovers;
});
