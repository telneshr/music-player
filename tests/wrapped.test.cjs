// Tests for "Encore", the year in music: the counting (ui/wrappedcount.js), the older days it reads from stats.js, and that
// every text on its pages has a Croatian one.   Run: node --test tests/wrapped.test.cjs   (made-up songs only)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ui = path.join(__dirname, '../src/YTMusicDesktop/ui');
const read = (f) => fs.readFileSync(path.join(ui, f), 'utf8');
const Count = require(path.join(ui, 'wrappedcount.js'));
const ArtistNames = require(path.join(ui, 'names.js'));
const fromApp = (name) => read('app.js').match(new RegExp(`^const ${name} = .*$`, 'm'))[0];

// The real stats.js, so songs are compared as everywhere else in telnes. `rows`: the older days' database.
function loadStats(data = { songs: {}, days: {} }, rows = new Map(), fails = false) {
  const element = () => ({ addEventListener() {}, classList: { toggle() {} }, dataset: {} });
  const context = vm.createContext({
    ArtistNames, console: { warn() {} }, Intl, navigator: {}, testCopy: false, current: '', window: { addEventListener() {} }, performance: { now: () => 0 },
    localStorage: { getItem: () => null, setItem() {} }, $: element, all: () => [], I18N: { lang: 'en' }, safeArt: (a) => a || '', store() {},
    stored: (key, fallback) => (key === 'stats' ? data : fallback),
    indexedDB: { open() {
      const request = { result: { createObjectStore() {}, transaction: () => ({ objectStore: () => ({ openCursor() {
        const r = {}, keys = [...rows.keys()].sort();
        const step = (i) => setImmediate(() => { r.result = i < keys.length ? { key: keys[i], value: rows.get(keys[i]), continue: () => step(i + 1) } : null; r.onsuccess(); });
        step(0);
        return r;
      } }) }) } };
      setImmediate(() => (fails ? (request.error = new Error('no'), request.onerror()) : request.onsuccess()));
      return request;
    } },
  });
  vm.runInContext(['foldName', 'artistsOf', 'isSpotifyId'].map(fromApp).join('\n'), context);
  vm.runInContext(read('stats.js'), context);
  return { Stats: vm.runInContext('Stats', context), fold: vm.runInContext('foldName', context), isSpotify: vm.runInContext('isSpotifyId', context) };
}
const app = loadStats();
const names = { nameOf: app.Stats.nameOf, same: app.Stats.sameAtHome, isSpotify: app.isSpotify, fold: app.fold, once: ArtistNames.once };

const COVER = 'https://lh3.googleusercontent.com/x', STILL = 'https://i.ytimg.com/vi/x/hqdefault.jpg', SPOTIFY = 'https://i.scdn.co/image/x';
const sp = (name, letter = 'a') => 'sp:' + letter.repeat(22) + ':' + name;
const song = (t, a, more = {}) => ({ t, a, art: COVER, ar: [], s: 99999, p: 999, ...more }); // (the totals are of all time: never used)
const look = (days, songs, year = 2026, today = '2026-12-24') => Count.year({ days, songs, year, today, names });
const { plus } = Count;

// Six songs on every day from `from`, `n` days long: 3 minutes and one play each.
function steady(from, n, songs = 6) {
  const list = Object.fromEntries(Array.from({ length: songs }, (_, i) => ['s' + i, song('Song ' + 'abcdefghijkl'[i], 'Band ' + i)]));
  const days = Object.fromEntries(Array.from({ length: n }, (_, i) => [plus(from, i), Object.fromEntries(Object.keys(list).map((id) => [id, [180, 1]]))]));
  return { songs: list, days };
}

test('nothing counted: no year, nothing to show, and nothing fails', () => {
  assert.deepEqual(Count.yearsOf({}), []);
  const y = look({}, {});
  assert.equal(y.ready, false);
  assert.deepEqual([y.secs, y.plays, y.songs, y.artists, y.finds, y.week, y.streak, y.split, y.surprise, y.biggest], [0, 0, [], [], null, null, null, null, null, null]);
  // Days without a song, and a song without its entry, are nothing too.
  assert.equal(look({ '2026-12-01': {} }, {}).ready, false);
  assert.equal(look({ '2026-12-01': { gone: [500, 3] } }, {}).secs, 0);
});

test('a very thin year: one evening is counted, but pages that would mean nothing stay away', () => {
  const songs = Object.fromEntries('abcde'.split('').map((id) => [id, song('Song ' + id, 'Band ' + id)]));
  const y = look({ '2026-12-20': { a: [200, 1], b: [200, 1], c: [100, 0] } }, songs);
  assert.equal(y.ready, false);
  assert.deepEqual([y.from, y.to, y.secs, y.plays, y.songCount], ['2026-12-20', '2026-12-24', 500, 2, 2]);
  const one = look({ '2026-12-20': Object.fromEntries('abcde'.split('').map((id) => [id, [800, 2]])) }, songs);
  assert.equal(one.ready, true); // over an hour and five songs
  assert.deepEqual([one.finds, one.week, one.streak, one.split, one.surprise], [null, null, null, null, null]);
  assert.equal(one.biggest.day, '2026-12-20');
});

test('an hour and five played songs are needed', () => {
  const songs = Object.fromEntries('abcdef'.split('').map((id) => [id, song('Song ' + id, 'Band')]));
  assert.equal(look({ '2026-12-20': { a: [1800, 5], b: [1800, 5], c: [1800, 5], d: [1800, 5] } }, songs).ready, false);
  assert.equal(look({ '2026-12-20': { a: [719, 1], b: [720, 1], c: [720, 1], d: [720, 1], e: [720, 1] } }, songs).ready, false);
  assert.equal(look({ '2026-12-20': { a: [720, 1], b: [720, 1], c: [720, 1], d: [720, 1], e: [720, 1] } }, songs).ready, true);
});

test('only the year asked for is summed up, from the day telnes began to count', () => {
  const songs = { a: song('One', 'Band'), b: song('Two', 'Band') };
  const days = { '2026-12-31': { a: [100, 1] }, '2027-01-01': { a: [200, 2], b: [50, 1] }, '2027-12-31': { b: [300, 1] }, '2028-01-01': { a: [900, 9] } };
  const y26 = look(days, songs, 2026, '2028-01-05'), y27 = look(days, songs, 2027, '2028-01-05');
  assert.deepEqual([y26.from, y26.to, y26.secs, y26.plays, y26.wholeYear, y26.soFar], ['2026-12-31', '2026-12-31', 100, 1, false, false]);
  assert.deepEqual([y27.from, y27.to, y27.secs, y27.plays, y27.wholeYear, y27.days.length], ['2027-01-01', '2027-12-31', 550, 4, true, 365]);
  assert.deepEqual(y27.songs.map((s) => [s.id, s.plays]), [['b', 2], ['a', 2]]); // (as many plays: the longer heard first)
  assert.deepEqual(Count.yearsOf(days), [2028, 2027, 2026]);
  assert.equal(look(days, songs, 2025, '2028-01-05').ready, false);
  assert.equal(look(days, songs, 2027, '2027-12-24').soFar, true);
});

test('in January the year that just ended is shown', () => {
  assert.deepEqual(['2026-12-01', '2027-01-01', '2027-01-31', '2027-02-01'].map(Count.yearFor), [2026, 2026, 2026, 2027]);
});

test('a leap year has 366 days, and a clock change none too many', () => {
  assert.equal(Count.span('2028-01-01', '2028-12-31').length, 366);
  assert.deepEqual(Count.span('2026-10-24', '2026-10-26'), ['2026-10-24', '2026-10-25', '2026-10-26']);
  assert.equal(Count.weekday('2026-12-24'), 3); // a Thursday
});

test('one song on both services is one song, and each service keeps its own time', () => {
  const songs = { t: song('Titanium', 'David Guetta', { ar: [{ name: 'David Guetta', browseId: 'UC1' }, { name: 'Sia', browseId: 'UC2' }] }), [sp('Titanium (feat. Sia)')]: song('Titanium (feat. Sia)', 'David Guetta, Sia', { art: SPOTIFY }),
    v: song('David Guetta - Titanium (Official Video)', 'David Guetta', { art: STILL }), o: song('Other', 'Sia') };
  const y = look({ '2026-12-01': { t: [100, 1], v: [400, 2] }, '2026-12-02': { [sp('Titanium (feat. Sia)')]: [300, 3], o: [200, 1] } }, songs);
  assert.equal(y.songCount, 2);
  assert.deepEqual([y.songs[0].title, y.songs[0].art, y.songs[0].plays, y.songs[0].secs], ['Titanium (feat. Sia)', SPOTIFY, 6, 800]); // never the video's still
  assert.deepEqual([y.split.yt.secs, y.split.sp.secs, y.split.yt.percent, y.split.sp.percent, y.split.both], [700, 300, 70, 30, 1]);
  assert.equal(y.split.yt.secs + y.split.sp.secs, y.secs);
  assert.equal(y.split.sp.first, '2026-12-02');
  assert.deepEqual(y.artists.map((a) => [a.name, a.secs, a.songs]), [['Sia', 1000, 2], ['David Guetta', 800, 1]]);
});

test('a live version stays a song of its own', () => {
  const y = look({ '2026-12-01': { a: [100, 1], b: [100, 1] } }, { a: song('Halo', 'Beyoncé'), b: song('Halo (Live)', 'Beyoncé') });
  assert.equal(y.songCount, 2);
});

test('the split needs both services, and a little is never nothing', () => {
  const songs = { a: song('A', 'X'), [sp('B')]: song('B', 'Y') };
  const split = (yt, s) => { const r = look({ '2026-12-01': { a: yt, [sp('B')]: s } }, songs).split; return r && [r.yt.percent, r.sp.percent]; };
  assert.equal(split([9000, 50], [100, 2]), null);
  assert.equal(split([9000, 50], [0, 0]), null);
  assert.deepEqual(split([99999, 50], [100, 3]), [99, 1]);
  assert.deepEqual(split([100, 3], [99999, 50]), [1, 99]);
});

test('artists: Spotify\'s "One, Two" are two, names with a comma or "&" of their own are one', () => {
  const songs = {
    a: song('A', 'x', { ar: [{ name: 'Dua Lipa', browseId: 'UCd' }] }), b: song('B', 'x', { ar: [{ name: 'Elton John' }] }),
    [sp('C')]: song('C', 'Dua Lipa, DaBaby'), [sp('D')]: song('D', 'Tyler, The Creator, Dua Lipa'), [sp('E')]: song('E', 'Macklemore & Ryan Lewis, Macklemore, Ryan Lewis'),
    f: song('F', 'Elton John & Dua Lipa'), g: song('G', 'Earth, Wind & Fire'),
  };
  const y = look({ '2026-12-01': Object.fromEntries(Object.keys(songs).map((id) => [id, [100, 1]])) }, songs);
  assert.deepEqual(y.artists.map((a) => [a.name, a.secs]), [['Dua Lipa', 400], ['Elton John', 200], ['DaBaby', 100], ['Earth, Wind & Fire', 100], ['Macklemore & Ryan Lewis', 100], ['Tyler, The Creator', 100]]);
  assert.equal(y.artists[0].browseId, 'UCd');
});

test('songs only begun add their time, but aren\'t among the songs', () => {
  const y = look({ '2026-12-01': { a: [100, 1], b: [20, 0] } }, { a: song('A', 'X'), b: song('B', 'Y') });
  assert.deepEqual([y.secs, y.songCount, y.artistCount], [120, 1, 1]);
});

test('discoveries: nothing from the first two weeks, and nothing from an earlier year', () => {
  const { songs, days } = steady('2026-11-02', 40);
  assert.equal(look(days, songs).finds, null); // the same six songs all along
  ['n1', 'n2', 'n3', 'n4', 'n5', 'n6'].forEach((id, i) => { songs[id] = song('New ' + 'abcdef'[i], 'Newcomer ' + (i % 2)); days[plus('2026-11-16', i)][id] = [200, 1]; });
  days['2026-12-01'].n2 = [600, 3];
  days['2026-11-15'].early = [200, 1];
  songs.early = song('Just before', 'Band 1');
  const { finds } = look(days, songs);
  assert.deepEqual([finds.songs, finds.artists, finds.start, finds.warmUp], [6, 2, '2026-11-16', true]);
  assert.deepEqual([finds.list[0].title, finds.list[0].plays, finds.list[0].firstPlay], ['New b', 4, '2026-11-17']);
  assert.equal(finds.days.reduce((n, d) => n + d.count, 0), 6);
  // The year after: the songs known from this one aren't new, and there's no first fortnight to leave out.
  const next = { ...days, '2027-01-02': { s0: [200, 9], n1: [200, 9], ...Object.fromEntries('abcde'.split('').map((x, i) => ['z' + x, [200, 2 + i]])) } };
  'abcde'.split('').forEach((x) => { songs['z' + x] = song('Zed ' + x, 'Zed'); });
  const later = look(next, songs, 2027, '2027-12-24').finds;
  assert.deepEqual([later.songs, later.artists, later.start, later.warmUp], [5, 1, '2027-01-01', false]);
});

test('a song only begun before is found when it\'s first played', () => {
  const { songs, days } = steady('2026-11-02', 30);
  'abcde'.split('').forEach((x) => { songs['n' + x] = song('New ' + x, 'New'); days['2026-11-03']['n' + x] = [10, 0]; days['2026-11-25']['n' + x] = [200, 2]; });
  assert.equal(look(days, songs).finds.songs, 5);
});

test('the weekday goes by its average, without today, and needs two of each', () => {
  const { songs, days } = steady('2026-12-07', 13); // from a Monday
  assert.equal(look(days, songs, 2026, '2026-12-19').week, null);
  const more = steady('2026-12-07', 18); // to Thursday the 24th
  more.days['2026-12-12'].s0 = [4000, 20]; // a Saturday
  more.days['2026-12-24'].s0 = [90000, 400]; // today
  const { week } = look(more.days, more.songs);
  assert.deepEqual([week.best.weekday, week.best.days, week.best.average], [5, 2, 1080 + (4000 - 180) / 2]);
  assert.deepEqual(week.days.map((d) => d.days), [3, 3, 3, 2, 2, 2, 2]);
});

test('the streak: days in a row with a song played; a song only begun breaks it', () => {
  const { songs, days } = steady('2026-11-20', 30);
  days['2026-11-24'] = { s0: [20, 0] };
  const { streak } = look(days, songs);
  assert.deepEqual([streak.length, streak.from, streak.to, streak.musicDays, streak.of, streak.every], [25, '2026-11-25', '2026-12-19', 29, 35, false]);
  const all = steady('2026-12-01', 24);
  assert.equal(look(all.days, all.songs).streak.every, true);
  const two = steady('2026-12-01', 2);
  assert.equal(look(two.days, two.songs).streak, null);
});

test('a streak runs over the end of a month and doesn\'t come from the year before', () => {
  const { songs, days } = steady('2026-12-20', 40);
  assert.deepEqual([look(days, songs, 2026, '2027-01-28').streak.length, look(days, songs, 2027, '2027-01-28').streak.length], [12, 28]);
});

test('the biggest day and the time on a day with music', () => {
  const { songs, days } = steady('2026-12-01', 10);
  days['2026-12-05'].s0 = [3780, 9];
  const y = look(days, songs);
  assert.deepEqual([y.biggest.day, y.biggest.secs, y.musicDays, y.perMusicDay], ['2026-12-05', 4680, 10, 1440]);
});

test('the surprise: each kind says what happened', () => {
  const base = () => steady('2026-11-02', 50, 6);
  const many = base();
  many.days['2026-12-05'].s3 = [4000, 21];
  assert.deepEqual((({ kind, times, day, song: s }) => [kind, times, day, s.title])(look(many.days, many.songs).surprise), ['oneDay', 21, '2026-12-05', 'Song d']);

  const back = base();
  back.songs.b = song('Back Again', 'Band 9');
  back.days['2026-11-03'].b = [400, 2]; back.days['2026-12-20'].b = [400, 2];
  Object.values(back.days).forEach((d, i) => { ['s0', 's1', 's2', 's3', 's4', 's5'].forEach((id, k) => { if ((i + k) % 6) delete d[id]; }); });
  const s = look(back.days, back.songs).surprise;
  assert.deepEqual([s.kind, s.gap, s.left, s.back, s.song.title], ['cameBack', 46, '2026-11-03', '2026-12-20', 'Back Again']);

  const always = look(base().days, base().songs).surprise;
  assert.deepEqual([always.kind, always.count, always.lit.length], ['steady', 50, 50]);

  const once = { songs: {}, days: { '2026-12-01': {}, '2026-12-02': {} } };
  for (let i = 0; i < 40; i++) { once.songs['o' + i] = song('Once ' + String.fromCharCode(97 + i % 26) + (i > 25 ? 'x' : ''), 'Band ' + (i % 20)); once.days[i % 2 ? '2026-12-01' : '2026-12-02']['o' + i] = [200, i < 36 ? 1 : 2]; }
  assert.deepEqual((({ kind, count, of }) => [kind, count, of])(look(once.days, once.songs).surprise), ['once', 36, 40]);
});

test('every total adds up, on a long made-up year', () => {
  const songs = {}, days = {};
  for (let i = 0; i < 300; i++) songs[i % 3 ? 'y' + i : sp('Tune ' + i)] = song('Tune ' + i, 'Band ' + (i % 40) + (i % 7 ? '' : ', Guest'));
  const ids = Object.keys(songs);
  Count.span('2026-01-01', '2026-12-31').forEach((d, i) => { days[d] = Object.fromEntries(Array.from({ length: i % 9 }, (_, k) => [ids[(i * 7 + k * 13) % 300], [100 + k, 1]])); });
  const y = look(days, songs, 2026, '2027-01-02');
  const secs = Object.values(days).flatMap((d) => Object.values(d)).reduce((s, [t]) => s + t, 0);
  assert.equal(y.secs, secs);
  assert.equal(y.songs.reduce((s, x) => s + x.secs, 0), secs);
  assert.equal(y.days.reduce((s, x) => s + x.secs, 0), secs);
  assert.equal(y.split.yt.secs + y.split.sp.secs, secs);
  assert.equal(y.week.days.reduce((s, x) => s + x.secs, 0), secs);
  assert.deepEqual([y.from, y.soFar, y.streak.length], ['2026-01-02', false, 8]); // (nothing was heard on the 1st)
});

test('the older days come from the database, today\'s copy of a day wins, and without the database the rest still shows', async () => {
  const rows = new Map([['2026-11-02', { a: [10, 1] }], ['2026-11-03', { a: [20, 1] }]]);
  const data = { songs: {}, days: { '2026-11-03': { a: [30, 2] }, '2026-12-01': { a: [40, 1] } } };
  assert.deepEqual(JSON.parse(JSON.stringify(await loadStats(data, rows).Stats.everyDay())), { '2026-11-02': { a: [10, 1] }, ...data.days });
  assert.deepEqual(JSON.parse(JSON.stringify(await loadStats(data, rows, true).Stats.everyDay())), data.days);
});

test('it is called Encore, in every language, and by no other name', () => {
  assert.equal(Count.Say.name(2026), 'Encore 2026');
  // What a person reads: every sentence, the Croatian, Settings, and the texts in the page and the picture. (File, class and function names may stay.)
  const said = [...Object.values(Count.Say).map(String), ...['wrapped.js', 'wrappedposter.js', 'lang-hr-wrapped.js'].flatMap((f) => read(f).match(/'(?:[^'\\\n]|\\.)*'|`[^`]*`/g) || []).filter((t) => / /.test(t) && !/\bwr[a-z]/.test(t)), read('index.html').match(/<label class="setrow">(?:(?!<\/label>)[\s\S])*id="wrappedOnHome"/)[0].replace(/<[^>]*>|id="\w+"/g, '')];
  assert.ok(said.length > 100);
  assert.deepEqual(said.filter((t) => /\b(wrapped|recap|replay|rewind)\b/i.test(t)), []);
});

test('every text on the pages has a Croatian one', () => {
  global.window = global;
  global.document = { documentElement: {} };
  global.NodeFilter = {};
  require(path.join(ui, 'i18n.js'));
  for (const f of ['app', 'more', 'link', 'lyrics', 'common', 'home', 'wrapped']) require(path.join(ui, `lang-hr-${f}.js`));
  global.I18N.setLang('hr');
  const { Say } = Count, tr = global.I18N.tr, missing = [];
  const check = (en) => { if (en && (tr(en) === en || /\$\d|undefined|\.\.|\b(?:the|you|of|songs?|plays?|days?)\b/i.test(tr(en).replace(/YouTube Music/g, '')))) missing.push(`${en} → ${tr(en)}`); return tr(en); };
  const day = '5. prosinca', long = 'subota, 5. prosinca';
  for (const n of [1, 2, 5, 11, 21, 32, 1204]) {
    const s = n.toLocaleString('hr-HR');
    [Say.hours(n, s), Say.playsOfSongs(n, s, n, s), Say.plays(n, s), Say.playsAndTime(n, s, '2 h 5 min'), Say.daysOfSong(n, s), Say.artistsOf(s), Say.finds(n, s), Say.findsArtists(n, s), Say.since(day, n, s), Say.streak(s), Say.musicDays(s, s),
      Say.both(n, s), Say.oneDay(s), Say.cameBack(s), Say.steady(s), Say.steadyText(s), Say.once(s), Say.onceText(s), Say.oneArtist(s), Say.nSongs(n, s), Say.nArtists(n, s), `${day}: ${Say.plays(n, s)}`, `${day}: ${Say.newSongs(n, s)}`].forEach(check);
  }
  [Say.firstOn('Spotify', day), Say.firstOn('YouTube Music', day), Say.summary(2026), Say.range(day, day), Say.range(day, '31. prosinca'), Say.services(true), Say.perDay('1 h 5 min'), Say.perDay('under a minute'), Say.biggest(long, '5 h 0 min'), Say.weekday('Subota'), Say.weekdayText('3 h 2 min', 'Utorak', 'under a minute'),
    Say.streakText(day, day), Say.oneDayText(long), Say.cameBackText(day, day), Say.both(0, '0'), Say.findsArtists(0, '0'), `${long}: under a minute`, ...Object.values(Say).filter((x) => typeof x === 'string')].forEach(check);
  // And the words written in the page itself.
  const page = read('wrapped.js') + read('wrappedposter.js');
  for (const [, , words] of page.matchAll(/(?:text\('\w+', '[^']*', |make\('\w+', '[^']*', |tr\(|toast\(|: |, )(')((?:[^'\\]|\\.)*[a-z]{2,} (?:[^'\\]|\\.)*|Show me)'/g)) if (/^[A-Z]/.test(words) && !/Segoe|Manrope|^YouTube Music$/.test(words)) check(words.replace(/\\'/g, "'"));
  assert.deepEqual(missing, []);
  assert.equal(tr(Say.plays(21, '21')), '21 slušanje');
  assert.equal(tr(Say.hours(312, '312')), '312 sati');
  assert.equal(tr(Say.playsOfSongs(1204, '1.204', 312, '312')), '1.204 slušanja, 312 različitih pjesama.');
  global.I18N.setLang('en');
});

test('the pages only take a class from the rest of telnes on purpose', () => {
  // (".back" of the shared style sheet once made every page 44 px high when going back.)
  const shared = new Set(['btn', 'primary', 'chip', 'ib', 'round']);
  const own = new Set((read('wrapped.css').match(/\.[a-z][\w-]*/g) || []).map((c) => c.slice(1)).filter((c) => c.startsWith('wr')));
  const js = read('wrapped.js'), used = new Set();
  for (const m of js.matchAll(/(?:box|make|text|name|button)\((?:'[a-z0-9]+', )?'([a-z][\w -]*)'/g)) m[1].split(' ').forEach((c) => used.add(c));
  for (const m of js.matchAll(/classList\.(?:add|toggle)\('([\w-]+)'/g)) used.add(m[1]);
  const elsewhere = new Set((read('styles.css').match(/(?:^|,)\s*\.[a-z][\w-]*(?=\s*[,{])/gm) || []).map((c) => c.replace(/^[,\s.]+/, '')));
  assert.ok(own.size > 40 && used.size > 40 && elsewhere.has('back'), 'the classes were found');
  assert.deepEqual([...used].filter((c) => !shared.has(c) && !own.has(c) && elsewhere.has(c)), []);
});
