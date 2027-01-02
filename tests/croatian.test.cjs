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
test('combining two sources\' lyrics has its Croatian, in the panel, the menus and the credit', () => {
  const src = (f) => fs.readFileSync(path.join(__dirname, '../lyrics/src', f), 'utf8');
  // Everything the panel says as it stands (its messages with names in them are below).
  const panel = [...src('joinmenu.ts').matchAll(/(?:el\('div', '[^']*', |pick\('[ab]', |button\('[^']*', |toast\(|push\(|'aria-label', )'([A-Z][^']+)'/g)].map((m) => m[1]);
  assert.ok(panel.length >= 9, String(panel.length));
  const view = src('view.ts');
  for (const s of ['Combine two sources…', 'Change the combined lyrics…', 'Delete the combined lyrics', 'The combined lyrics are deleted.', 'Combined']) { assert.ok(view.includes("'" + s + "'"), s); panel.push(s); }
  for (const s of [...panel, 'From here', '· then from', 'up to 0:34', 'partly timed by word']) assert.notEqual(tr(s), s, s);
  assert.equal(tr('AMLL TTML DB has 1 line at the start that Better Lyrics doesn’t have.'), 'AMLL TTML DB ima 1 redak na početku, a Better Lyrics ga nema.');
  assert.equal(tr('Better Lyrics has 5 lines at the end that lrc.red doesn’t have.'), 'Better Lyrics ima 5 redaka na kraju, a lrc.red ih nema.');
  assert.equal(tr('LRCLIB is moved 1.2 s later to fit the other.'), 'LRCLIB je pomaknut 1,2 s kasnije da odgovara drugom.');
  assert.equal(tr('Every line is from Unison now. Pick another line.'), 'Sada su svi retci iz izvora Unison. Odaberi drugi redak.');
  assert.equal(tr('AMLL TTML DB + Better Lyrics · partly timed by word · 3:20'), 'AMLL TTML DB + Better Lyrics · djelomično sinkronizirano po riječima · 3:20');
  assert.equal(tr('Lyrics from AMLL TTML DB up to 0:34 · timed by lyric-maker · then from Unison · submitted by Ana · your pick (other lyrics, search again)'),
    'Tekst iz AMLL TTML DB do 0:34 · sinkronizirao korisnik lyric-maker · zatim iz Unison · dodao korisnik Ana · tvoj odabir (drugi tekstovi, ponovno traženje)');
});
test('every entry of the menus on the lyrics has its Croatian, and messages name them as the menus do', () => {
  const view = fs.readFileSync(path.join(__dirname, '../lyrics/src/view.ts'), 'utf8');
  const said = new Set([...view.matchAll(/(?:menuEntry\(|\{ label: )([^\n]*?), (?:\(\) =>|groups:)/g)].flatMap((m) => [...m[1].matchAll(/'([A-Z][^']+)'/g)].map((x) => x[1])));
  for (const s of ['Explain line', 'Song lyrics', 'Song timing', 'Speaker or music part…', 'Use your own lyrics instead…', 'Delete the AI’s timing']) assert.ok(said.has(s), s);
  assert.ok(said.size >= 30, String(said.size));
  for (const s of [...said, 'Back']) assert.notEqual(tr(s), s, s);
  const names = (s, ...entries) => { assert.ok((read('app.js') + view).includes(s.slice(-40)), s); assert.notEqual(tr(s), s, s); for (const x of entries) assert.ok(tr(s).includes(tr(x)), tr(s)); };
  names('Lyrics saved on this PC. To time the words with AI, right-click a line and choose “Song timing”.', 'Song timing');
  names('The AI wrote down the words of Road. They show now. They may be wrong: to write them again with a hint, right-click a line and choose “Song lyrics”.', 'Song lyrics');
  names('Words timed by AI for Road. They show now. The line you marked stayed: the AI heard it where it was. To move words yourself, right-click a line and choose “Adjust the timing…”.', 'Adjust the timing…');
});
test('a copy of a source\'s lyrics, timed by the AI, has its Croatian: the credit, whole and in pieces, the list and what is said', () => {
  assert.equal(tr('Your lyrics · words from Better Lyrics, timed by AI'), 'Tvoj tekst · riječi s Better Lyrics, sinkronizacija: AI');
  assert.equal(tr('Your lyrics · words from Unison, changed by you, timed by AI and you · submitted by someone'), 'Tvoj tekst · riječi s Unison, s tvojim izmjenama, sinkronizacija: AI i ti · dodao korisnik someone');
  for (const s of [', timed by AI', ', timed by AI and you', ', changed by you', ', changed by you, timed by AI', ', changed by you, timed by AI and you']) assert.notEqual(tr(s), s, s);
  assert.equal(tr('timed by word · from AMLL TTML DB + Better Lyrics'), 'sinkronizirano po riječima · iz AMLL TTML DB + Better Lyrics');
  assert.equal(tr('Your lyrics · timed by word · from lrc.red · 3:20'), 'Tvoj tekst · sinkronizirano po riječima · iz lrc.red · 3:20');
  for (const s of ['Only part of the song was heard, so its lyrics stay as they were. Ask again and let it play from start to end.',
    'Words timed by AI for “Song”. You picked other lyrics meanwhile, so those stay: yours are among the lyrics to choose from.']) assert.doesNotMatch(tr(s), /song|lyrics/, s);
});
