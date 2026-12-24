// Spotify's page comes in Windows' language, but its buttons are told apart by their English names: telnes asks for
// the page in English (SpotifyView.cs), and notes it when it comes in another language all the same.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (p) => fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop', p), 'utf8').replace(/\r\n/g, '\n');
const cs = read('SpotifyView.cs'), bridge = read('bridge/spotify-bridge.js');

test('the page is asked for in English every time before it is opened', () => {
  const opens = [...cs.matchAll(/\.Navigate\(SpotifyHome\)/g)];
  assert.ok(opens.length);
  for (const o of opens) assert.match(cs.slice(0, o.index).split('\n').slice(-2).join('\n'), /InEnglish\(/);
  const ask = cs.slice(cs.indexOf('static void InEnglish'));
  assert.ok(ask.indexOf('DeleteCookies("sp_locale"') >= 0 && ask.indexOf('DeleteCookies("sp_locale"') < ask.indexOf('CreateCookie("sp_locale", "en", ".spotify.com", "/")'));
});
test('a page in another language is noted once', () => {
  assert.match(bridge, /lang: document\.documentElement\.lang/);
  assert.match(cs, /spotifyLangNoted = true;\n\s+NoteProblem\("spotify's page is not in English: "/);
});
