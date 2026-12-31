// "Recently played" on the Playlists page (ui/recentsongs.js). Run: node --test tests/recentsongs.test.cjs (made-up songs only)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const UI = path.join(__dirname, '../src/YTMusicDesktop/ui');
const read = (f) => fs.readFileSync(path.join(UI, f), 'utf8').replace(/\r\n/g, '\n');
const M = require(path.join(UI, 'recentsongs.js'));
const day = (name, ...titles) => ({ day: name, songs: titles.map((t) => ({ id: t, title: t, artist: 'Demo Band', at: null })) });
const words = (s) => s.toLowerCase().split(/\s+/).filter(Boolean);

test('days are called as people call them', () => {
  const says = (d, today = '2026-12-31') => M.heading(d, today, 'en-GB');
  assert.deepEqual(['2026-12-31', '2026-12-30', '2026-12-29', '2026-12-25'].map((d) => says(d)), ['Today', 'Yesterday', 'Tuesday', 'Friday']);
  assert.match(says('2026-12-24'), /^Thursday,? 24 December$/);
  assert.match(says('2026-12-14', '2027-01-20'), /^Monday,? 14 December 2026$/); // (another year is said)
  assert.equal(says('2026-10-25', '2026-10-26'), 'Yesterday'); // (the clocks went back that night)
  assert.equal(says('2026-03-28', '2026-03-29'), 'Yesterday');
  assert.match(M.heading('2026-12-29', '2026-12-31', 'hr-HR'), /^Utorak$/);
});

test('the time a song was played, or nothing when only the day is known', () => {
  assert.equal(M.clock(14 * 3600 + 5 * 60 + 59, 'en-GB'), '14:05');
  assert.equal(M.clock(0, 'en-GB'), '00:00');
  assert.equal(M.clock(null, 'en-GB'), '');
});

test('finding a song keeps the days that have it, by title or artist', () => {
  const days = [day('2026-12-31', 'Numb', 'Hello'), day('2026-12-30', 'Hello'), day('2026-12-29', 'Numb')];
  assert.deepEqual(M.matching(days, ['numb'], words).map((d) => [d.day, d.songs.length]), [['2026-12-31', 1], ['2026-12-29', 1]]);
  assert.equal(M.matching(days, ['demo', 'hel'], words).length, 2);
  assert.equal(M.matching(days, ['nothing'], words).length, 0);
  assert.equal(M.matching(days, [], words), days);
});

test('whole days are drawn, as many as it takes', () => {
  const days = [day('c', 'x', 'y'), day('b', 'x', 'y'), day('a', 'x')];
  assert.deepEqual([1, 2, 3, 4, 5, 100].map((n) => M.daysFor(days, n)), [1, 1, 2, 2, 3, 3]);
  assert.equal(M.daysFor([], 100), 0);
});

test('YouTube Music\'s own history keeps its order and its days', () => {
  const app = read('app.js'), a = app.indexOf('function renderShelf('), shelf = app.slice(a, app.indexOf('\n}', a));
  assert.match(shelf, /options\.history \? items : songsFirst\(items\)/);
  assert.doesNotMatch(app, /options\.limit/); // (it made one list of all days)
  assert.match(read('recentsongs.js'), /load\(\{ kind: 'history' \}, body, null, \{ history: true/);
});

test('the tab is drawn again when it\'s come back to, and when a song counts as played', () => {
  assert.match(read('playlists.js'), /if \(tab === 'history'\) loadHistory\(\);/);
  assert.match(read('app.js'), /const loadHistory = \(\) => RecentSongs\.show\(\);/);
  assert.match(read('stats.js'), /song\.p\+\+;\n\s*if \(typeof RecentSongs !== 'undefined'\) RecentSongs\.changed\(\);/);
  const page = read('index.html'), at = (f) => page.indexOf(`<script src="${f}">`);
  for (const f of ['spotifyrest.js', 'recentsongs.js']) assert.ok(at(f) > 0, f);
  assert.ok(at('spotifyrest.js') < at('mainlist.js') && at('app.js') < at('recentsongs.js'));
});

test('everything it says has its Croatian', () => {
  const w = {}; w.window = w;
  const c = vm.createContext({ window: w, document: { documentElement: {}, addEventListener() {} }, MutationObserver: class { observe() {} takeRecords() { return []; } } });
  fs.readdirSync(UI).filter((f) => /^lang-hr.*\.js$/.test(f)).forEach((f) => vm.runInContext(read(f), c));
  vm.runInContext(read('i18n.js'), c);
  const I18N = w.I18N || vm.runInContext('I18N', c);
  I18N.setLang('hr');
  const text = (s) => s.replace(/\\'/g, "'");
  const code = read('recentsongs.js'), said = [...code.matchAll(/(?:emptyState\(|'note', |label: |\[)'((?:[^'\\]|\\.)*)'(?:, '((?:[^'\\]|\\.)*)')?/g)].flatMap((m) => [m[1], m[2]]).filter((s) => s && /^[a-zA-Z]+ .|^Sign in$/.test(s)).map(text);
  assert.ok(said.length >= 10, String(said.length));
  said.push(require(path.join(UI, 'spotifyrest.js')).SAYS, 'Spotify isn\'t starting songs right now. Looking for this one on YouTube Music…',
    'Spotify is slow to start this song. Still trying…', 'Couldn\'t start it from its playlist. Trying the song by itself…',
    'Today', 'Yesterday', 'This week', 'Last week', 'December 2026', 'Played in telnes', 'YouTube Music history', 'What you played with your account, on any device');
  for (const s of said) assert.notEqual(I18N.tr(s), s, s);
  assert.equal(I18N.tr('Couldn\'t start it from Road trip. Trying the song by itself…'), 'Nije krenula s playliste Road trip. Pokušavam samo pjesmu…');
});
