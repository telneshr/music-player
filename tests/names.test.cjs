const test = require('node:test');
const assert = require('node:assert');
const { once, song, album, line } = require('../src/YTMusicDesktop/ui/names.js');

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

test('an album named after its artist: the line says the name once (Rasputin on "Boney M.", 2026-12-31)', () => {
  assert.equal(line('Boney M. · Boney M.'), 'Boney M.');
  assert.equal(line('Boney M. · Boney M'), 'Boney M.');
  assert.equal(line('Metallica · Metallica'), 'Metallica');
  assert.equal(line('Song • Boney M. • Boney M. • 3:41'), 'Song • Boney M. • 3:41');
  assert.equal(line(once('Macklemore & Ryan Lewis, Macklemore, Ryan Lewis') + ' · Macklemore & Ryan Lewis'), 'Macklemore & Ryan Lewis');
  assert.equal(line('!!! · !!!'), '!!!');
});

test('every other line stays as it is', () => {
  for (const s of ['', 'Boney M.', 'Boney M. · Fantastic Boney M.', 'Metallica · Master of Puppets', 'Metallica · Metallica (Remastered 2021)', 'Queen · A Night at the Opera',
    'Clean Bandit, Zara Larsson · What Is Love?', 'Gorillaz, Del The Funky Homosapien · Gorillaz', '!!! · ???', 'Album · Boney M. · 1980', 'Paral·lel · Paral', ' · ', 'A ·  · B']) assert.equal(line(s), s);
  assert.equal(line(undefined), '');
});

// The line itself, as app.js draws it: its text, and what each name in it opens.
const app = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/YTMusicDesktop/ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
function drawn(text, item) {
  const from = app.indexOf('function fillLinked('), code = app.slice(from, app.indexOf('\n}\n', from) + 2);
  assert.ok(from > 0);
  const opened = [], el = { parts: [], replaceChildren(...p) { this.parts = p; }, prepend() {} };
  const c = require('node:vm').createContext({
    ArtistNames: { line }, linkItem: (l) => l, openArtist: (l) => opened.push('artist ' + l.browseId), openDetail: (l) => opened.push('album ' + l.browseId), explicitMark: () => null,
    make: (tag, cls, name) => ({ name, addEventListener(type, run) { this.click = () => run({ stopPropagation() {} }); } }),
  });
  require('node:vm').runInContext(code, c);
  c.fillLinked(el, text, item);
  el.parts.forEach((p) => p.click && p.click());
  return [el.parts.map((p) => p.name || p).join(''), ...opened];
}

test('drawn: the name once, and it opens the artist; another album keeps its place and its link', () => {
  const boney = { name: 'Boney M.', browseId: 'UC1' }, own = { name: 'Boney M.', browseId: 'MP1' };
  assert.deepEqual(drawn('Boney M. · Boney M.', { artists: [boney], album: own }), ['Boney M.', 'artist UC1']);
  assert.deepEqual(drawn('Boney M. • Boney M. • 3:41', { artists: [boney], album: own }), ['Boney M. · 3:41', 'artist UC1']);
  assert.deepEqual(drawn('Boney M. · Boney M.', { artists: [], album: own }), ['Boney M.']);
  assert.deepEqual(drawn('Boney M. · Boney M.', null), ['Boney M.']);
  assert.deepEqual(drawn('Metallica · Master of Puppets', { artists: [{ name: 'Metallica', browseId: 'UC2' }], album: { name: 'Master of Puppets', browseId: 'MP2' } }), ['Metallica · Master of Puppets', 'artist UC2', 'album MP2']);
  assert.deepEqual(drawn('Boney M.', { album: own }), ['Boney M.', 'album MP1']); // (a column of albums keeps them all)
});

test('the line of the song playing is drawn that way, and Home\'s names go through the same', () => {
  assert.match(app, /all\('\[data-artist\]'\)\.forEach\(\(e\) => fillLinked\(e, /);
  assert.match(app, /const artistName = \(text\) => latinName\(ArtistNames\.line\(ArtistNames\.once\(text\)\)\);/);
});
