// Messages and counts that stood in English on a Croatian PC, or said the wrong thing (ui/lang-hr-*.js, i18n.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const UI = path.join(__dirname, '../src/YTMusicDesktop/ui');
const read = (f) => fs.readFileSync(path.join(UI, f), 'utf8').replace(/\r\n/g, '\n');

const w = {}; w.window = w;
const c = vm.createContext({ window: w, document: { documentElement: {}, addEventListener() {} }, MutationObserver: class { observe() {} takeRecords() { return []; } } });
fs.readdirSync(UI).filter((f) => /^lang-hr.*\.js$/.test(f)).forEach((f) => vm.runInContext(read(f), c));
vm.runInContext(read('i18n.js'), c);
const I18N = w.I18N || vm.runInContext('typeof I18N === "undefined" ? null : I18N', c);
I18N.setLang('hr');
const tr = I18N.tr;

test('every message about a song that can\'t start has its Croatian', () => {
  const app = read('app.js'), mixes = read('mixes.js');
  const said = [...(app + mixes).matchAll(/'((?:Spotify couldn\\'t start|You\\'re offline, so|YouTube Music didn\\'t answer the search)(?:[^'\\]|\\.)*)'/g)].map((m) => m[1].replace(/\\'/g, "'"));
  assert.ok(said.length >= 5, String(said.length));
  for (const why of ['You\'re offline', 'Spotify isn\'t on']) for (const what of ['this song can\'t play', 'this playlist can\'t open', 'Hello can\'t continue']) said.push(`${why}, so ${what}.`);
  for (const s of said) assert.notEqual(tr(s), s, s);
});
test('what telnes says when telnes.de doesn\'t answer has its Croatian', () => {
  const view = fs.readFileSync(path.join(__dirname, '../lyrics/src/view.ts'), 'utf8');
  const said = [...(read('app.js') + view).matchAll(/'(telnes\.de isn’t answering[^']*)'/g)].map((m) => m[1]);
  assert.equal(said.length, 3);
  for (const s of said) assert.notEqual(tr(s), s, s);
});
test('without internet it isn\'t Spotify that "isn\'t on"', () => {
  const app = read('app.js'), a = app.indexOf('const noSpotify = '), line = app.slice(a, app.indexOf('\n', a));
  const say = (offline) => vm.runInNewContext(`${line}\nnoSpotify('this song can\\'t play')`, { offline });
  assert.equal(say(true), 'You\'re offline, so this song can\'t play.');
  assert.equal(say(false), 'Spotify isn\'t on, so this song can\'t play.');
  for (const f of ['app.js', 'sppage.js']) assert.doesNotMatch(read(f), /offline\) \{ toast\('Spotify isn/);
});
test('what the left bar says has its Croatian', () => {
  assert.equal(tr('Road, 2, on Spotify'), 'Road, 2, na Spotifyju');
  assert.equal(tr('Road, on YouTube Music'), 'Road, na YouTube Musicu');
  assert.equal(tr('Road, on YouTube Music and Spotify'), 'Road, na YouTube Musicu i Spotifyju');
  const said = read('playlists.js') + read('index.html');
  for (const s of ['Open the Spotify one', 'Open the YouTube Music one', 'Choose the playlists shown here', 'Playlists on the left bar', 'Show this playlist on', 'Tick the ones you want there, from YouTube Music and from Spotify.']) {
    assert.ok(said.includes(s), s);
    assert.notEqual(tr(s), s, s);
  }
  assert.notEqual(tr('On YouTube Music and Spotify'), 'On YouTube Music and Spotify');
});
test('the line about the other half of a linked playlist has its Croatian', () => {
  assert.equal(tr('Linked with Spotify'), 'Povezano sa Spotifyjem');
  assert.equal(tr('Linked with YouTube Music'), 'Povezano s YouTube Musicom');
  assert.equal(tr('Linked with “Road, 2” on Spotify'), 'Povezano s „Road, 2” na Spotifyju');
  assert.equal(tr('checked today'), 'provjereno danas');
  assert.equal(tr('not checked yet'), 'još nije provjereno');
});
test('counts of plays are whole in Croatian', () => {
  assert.equal(tr('· 5 plays · 12 min'), '· 5 slušanja · 12 min'); // (after the artist's name, a link of its own)
  assert.equal(tr('Artist · 1 play · under a minute').includes('play'), false);
  for (const day of ['4. pro 2026', 'Dec 4, 2026']) {
    const s = tr(`Your own plays, counted by telnes since ${day}. Playing follows the order shown.`);
    assert.ok(s.includes('od ' + day + '.') && !s.includes('Playing'), s);
  }
  assert.equal(tr('Your own plays, counted by telnes since 4. pro 2026').includes('od 4. pro 2026'), true);
});
test('"Nothing playing" is marked as telnes\' own words from the start', () => {
  assert.equal(read('index.html').split('data-title>Nothing playing').length - 1, 0);
});
