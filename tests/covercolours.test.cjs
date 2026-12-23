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

test('Spotify covers have their own rules until the person lets them go', () => {
  const C = require(path.join(ui, 'crate.js')), url = 'https://i.scdn.co/image/abc';
  assert.equal(C.spotifyArt(url), true);
  global.SpotifyCovers = { free: true };
  assert.equal(C.spotifyArt(url), false);
  global.SpotifyCovers.free = false;
  assert.equal(C.spotifyArt(url), true);
  delete global.SpotifyCovers;
});
