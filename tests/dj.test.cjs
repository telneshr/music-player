// Tests for Spotify's DJ as a row on Home (ui/app.js, bridge/spotify-bridge.js): its page is never opened
// unasked, as that starts the DJ. Run: node --test tests/   (no service is reached)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop', f), 'utf8');
const app = read('ui/app.js');
const between = (text, from, to) => { const a = text.indexOf(from), b = text.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return text.slice(a, b); };
const DJ = '37i9dQZF1EYkqdzj48dyYq';

function home() {
  const asked = [];
  const context = {
    asked, PlLink: { homeSongs: (id) => { asked.push(id); return Promise.resolve({ ok: false }); } },
    stored: (k, f) => f, store: () => {}, homeChoice: () => ({ spPlaylists: [] }), safeArt: (x) => x, setTimeout: () => 0,
    SP_HOME_V: 4, SP_ROWS_STALE: 1, SP_HOME_RETRY: 300000, HOME_ROW_ITEMS: 20,
    cachedRow: (key, sig, build) => build(), homeRow: (title, cards) => ({ title, cards }), skeletonRow: () => ({ remove() {}, replaceWith() {} }),
    spListEntry: (p) => 'card ' + p.name, spSongEntry: (x) => x, openSpotifyList: () => {},
  };
  return vm.runInNewContext(`${between(app, 'const lazyRows = new Map()', 'function chosenPlaylistRow')}${between(app, 'const isSpotifyDj', '// The artists most played')}; ({ spotifyListRow, asked })`, context);
}

test('the DJ on Home is one card, and its songs are never asked for', () => {
  const h = home();
  const row = h.spotifyListRow({ id: DJ, name: 'DJ', art: '' });
  assert.equal(row.title, 'DJ');
  assert.deepEqual([...row.cards], ['card DJ']);
  assert.equal(h.asked.length, 0);
});

test('another Spotify playlist is still read', () => {
  const h = home();
  h.spotifyListRow({ id: '3t3Mg06VIqMZ6pe2jKBhlM', name: 'Chill', art: '' });
  assert.equal(h.asked.length, 1);
});

test('Spotify’s page refuses to read the DJ, whoever asks', async () => {
  const posted = [], opened = [];
  const plRead = vm.runInNewContext(`let plTurn = 0; ${between(read('bridge/spotify-bridge.js'), 'const plRead = async', 'const plChange = async')}; plRead`,
    { post: (m) => posted.push(m), go: (p) => { opened.push(p); return Promise.resolve(false); }, document: { querySelectorAll: () => [] } });
  await plRead({ playlist: DJ, rid: '1' });
  assert.equal(opened.length, 0);
  assert.equal(posted[0].ok, false);
  await plRead({ playlist: '3t3Mg06VIqMZ6pe2jKBhlM', rid: '2' });
  assert.equal(opened.length, 1);
});
