// Tests for the twin matching in ui/app.js (twinKey, youTubeTwin): a Spotify song using what's saved for,
// or found on, YouTube Music. Run: node --test tests/   (no service is reached)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop/ui/app.js'), 'utf8');
// Only the matching code is run: from foldName to the end of youTubeTwin, and spotifyHits.
const between = (from, to) => app.slice(app.indexOf(from), app.indexOf(to));
const code = between('const foldName', "// Spotify's page got stuck") + between('const albumWords', 'function onSpotifyFound');
const PlSync = require('../src/YTMusicDesktop/ui/plsync.js');

// A fresh page each time (both functions remember what they found).
function page({ saved = {}, found = [], kept = {} } = {}) {
  const keys = Object.keys(saved), pending = new Map();
  const context = {
    pending, nextRequest: 1, setTimeout, clearTimeout, current: '',
    send: (type, n, text) => { page.asked = (page.asked || 0) + 1; pending.get(JSON.parse(text).reqId).onAnswer({ ok: true, shelves: [{ items: found }] }); },
    stored: (key, fallback) => (key in kept ? kept[key] : fallback), store: (key, value) => { kept[key] = value; },
    localStorage: { length: keys.length, key: (i) => keys[i], getItem: (k) => JSON.stringify(saved[k]) },
  };
  return vm.runInNewContext(`${code}; ({ twinKey, youTubeTwin, spotifyHits, hasOtherGuest })`, context);
}

const song = (artist, title, dur = 173) => ({ source: 'spotify', id: `sp:${artist}:${title}`, artist, title, dur });
const item = (id, artist, title, time = '2:53') => ({ id, title, time, artists: artist.split(', ').map((name) => ({ name })) });

const FROM = 'From the series Arcane League of Legends';
const solo = song('Imagine Dragons, Arcane, League of Legends', `Enemy - ${FROM}`);
const jid = song('Imagine Dragons, JID, Arcane, League of Legends', `Enemy (with JID) - ${FROM}`);

// What youTubeTwin picks and twinKey says, for a song and one other version of it.
async function match(playing, artist, title) {
  const key = `${artist}|${title}`.toLowerCase();
  const { twinKey } = page({ saved: { [`yourwords:${key}`]: { r: { duration: playing.dur } } } });
  const { youTubeTwin } = page({ found: [item('v1', artist, title)] });
  const saved = twinKey(playing), found = await youTubeTwin(playing);
  assert.ok(saved === null || saved === key);
  return [!!saved, !!found];
}
const BOTH = [true, true], NEITHER = [false, false];

test('a guest the song playing does not have: neither its saved timing nor its song is used', async () => {
  assert.deepEqual(await match(solo, jid.artist, jid.title), NEITHER);
  assert.deepEqual(await match(solo, jid.artist, `Enemy - ${FROM}`), NEITHER); // (only among the artists)
  assert.deepEqual(await match(solo, solo.artist, jid.title), NEITHER); // (only in the title)
  assert.deepEqual(await match(solo, solo.artist, `Enemy - ${FROM} (with JID)`), NEITHER); // (after the "From")
  assert.deepEqual(await match(song('Demo Band', 'Paper Boats'), 'Demo Band', 'Paper Boats (feat. Other)'), NEITHER);
});

test('the version without the guest is still found when the other one comes first', async () => {
  const { youTubeTwin } = page({ found: [item('with', jid.artist, jid.title), item('solo', solo.artist, solo.title)] });
  assert.equal((await youTubeTwin(solo)).id, 'solo');
});

test('the same song written differently still matches', async () => {
  assert.deepEqual(await match(jid, 'Imagine Dragons & JID, Arcane & League of Legends', jid.title), BOTH);
  assert.deepEqual(await match(song('Imagine Dragons, JID', 'Enemy'), jid.artist, jid.title), BOTH); // (the "From" names are no guests)
  assert.deepEqual(await match(song('Demo Band, Other', 'Paper Boats'), 'Demo Band', 'Paper Boats (feat. Other)'), BOTH);
  assert.deepEqual(await match(song('Demo Band', 'Paper Boats (feat. Other)'), 'Demo Band, Other', 'Paper Boats'), BOTH);
  assert.deepEqual(await match(song('Demo Band, Other', 'Paper Boats'), 'Demo Band & Other', 'Paper Boats - feat. Other'), BOTH);
  assert.deepEqual(await match(song('Demo Band, Other', 'Paper Boats'), 'Demo Band', 'Paper Boats (feat. Other) - Radio Edit'), BOTH);
  assert.deepEqual(await match(song('Demo Band', 'Paper Boats - Radio Edit'), 'Demo Band', 'Paper Boats [Radio Edit]'), BOTH);
  assert.deepEqual(await match(song('Demo Band', 'Paper Boats'), 'Demo Band', 'Paper Boats (with lyrics)'), BOTH);
  assert.deepEqual(await match(song('Demo Band', 'Paper Boats'), 'Demo Band, Other', 'Paper Boats'), BOTH); // (one artist may be all that's said)
  for (const artists of ['Demo Band, Other und Third', 'Demo Band, Other i Third', 'Demo Band, Other / Third']) {
    assert.deepEqual(await match(song('Demo Band, Other, Third', 'Paper Boats'), artists, 'Paper Boats'), BOTH, artists);
  }
});

test('looking a YouTube Music song up on Spotify leaves out a version with a guest it lacks', () => {
  const { spotifyHits } = page();
  const hit = (track, x) => ({ track, title: x.title, artists: x.artist.split(', '), dur: x.dur, albumName: '' });
  const found = [hit('with', jid), hit('solo', solo)];
  const tracks = (x) => Array.from(spotifyHits(found, { title: x.title }, x.artist, x.dur), (h) => h.track);
  assert.deepEqual(tracks(solo), ['solo']);
  assert.deepEqual(tracks(jid), ['with', 'solo']);
});

test('a concert recording is not played for the studio song, whose guest only Spotify names', () => {
  const { spotifyHits } = page();
  const hit = (track, title, artists, dur, albumName) => ({ track, title, artists, dur, albumName });
  const live = hit('live', 'Paper Boats', ['Demo Band'], 219, 'Live at The Demo Room');
  const studio = hit('studio', 'Paper Boats (feat. Other)', ['Demo Band', 'Other'], 204, 'Demo Album');
  const single = hit('single', 'Paper Boats (feat. Other)', ['Demo Band', 'Other'], 204, 'Paper Boats (feat. Other)');
  const tracks = (found, title, dur = 0, artist = 'Demo Band', album = '') => Array.from(spotifyHits(found, { title, album: album ? { name: album } : null }, artist, dur), (h) => h.track);
  assert.deepEqual(tracks([studio, live, single], 'Paper Boats'), ['studio', 'single']);
  assert.deepEqual(tracks([live, studio], 'Paper Boats', 204), ['studio']);
  assert.deepEqual(tracks([live], 'Paper Boats'), []); // (then it plays from YouTube Music)
  // Two artists said, and only Spotify names the guest: the song, unless it's there without the guest too, or an artist is missing.
  const guest = hit('with', 'Paper Boats (feat. Other)', ['Demo Band', 'Third', 'Other'], 204, 'A'), without = hit('without', 'Paper Boats', ['Demo Band', 'Third'], 204, 'A');
  assert.deepEqual(tracks([guest], 'Paper Boats', 0, 'Demo Band, Third'), ['with']);
  assert.deepEqual(tracks([guest, without], 'Paper Boats', 0, 'Demo Band, Third'), ['without']);
  assert.deepEqual(tracks([guest], 'Paper Boats', 230, 'Demo Band, Third'), []); // (another length)
  assert.deepEqual(tracks([studio], 'Paper Boats', 0, 'Demo Band, Third'), []);
  assert.deepEqual(tracks([hit('row', 'Paper Boats', ['Demo Band', 'Third', 'Other'], 204, 'A')], 'Paper Boats', 0, 'Demo Band, Third'), []); // (no guest in the title: another song)
  // Clicked on Home, where no length is known, it played from YouTube Music (2026-12-26).
  const macklemore = hit('ray', "Can't Hold Us (feat. Ray Dalton)", ['Macklemore', 'Ryan Lewis', 'Macklemore & Ryan Lewis', 'Ray Dalton'], 258, 'The Heist');
  assert.deepEqual(tracks([macklemore], "Can't Hold Us", 0, 'Macklemore & Ryan Lewis'), ['ray']);
  assert.deepEqual(tracks([studio, live], 'Paper Boats (Live)'), ['live']); // (the live one asked for)
  assert.deepEqual(tracks([studio, live], 'Paper Boats', 0, 'Demo Band', 'Live at The Demo Room'), ['live']);
  for (const a of ['Live Your Life', 'Long Live', 'Alive', 'We Live Here']) assert.deepEqual(tracks([hit('x', 'Paper Boats', ['Demo Band'], 204, a)], 'Paper Boats'), ['x'], a);
});

test('the recording asked for is the one taken from Spotify, in whatever order it lists them', () => {
  const { spotifyHits } = page();
  const hit = (track, title, artists, dur) => ({ track, title, artists, dur, albumName: 'Album ' + track });
  const both = ['Demo Band', 'Other'], one = ['Demo Band'];
  const list = [hit('solo', 'Paper Boats', one, 242), hit('radio', '(All Those) Paper Boats - Radio Version', both, 243),
    hit('tv', 'Paper Boats (feat. Other) - TV Version', one, 239), hit('slow', '(All Those) Paper Boats - Slowed Down', both, 271),
    hit('edit', 'Paper Boats - Radio Edit', one, 254), hit('remix', 'Paper Boats - Remix', one, 250)];
  const orders = (l) => (l.length < 2 ? [l] : l.flatMap((x, i) => orders([...l.slice(0, i), ...l.slice(i + 1)]).map((r) => [x, ...r])));
  const first = (l, title, artist, dur = 0) => (spotifyHits(l, { title }, artist, dur)[0] || {}).track;
  for (const l of orders(list)) {
    assert.equal(first(l, '(All Those) Paper Boats [Radio Version]', 'Demo Band & Other'), 'radio');
    assert.equal(first(l, 'Paper Boats', 'Demo Band'), 'solo');
    assert.equal(first(l, 'Paper Boats (Radio Edit)', 'Demo Band'), 'edit');
    assert.equal(first(l, 'Paper Boats [Remix]', 'Demo Band'), 'remix');
  }
  // Without the right one there: none, and it plays from YouTube Music.
  assert.equal(first([list[0], list[4]], '(All Those) Paper Boats [Radio Version]', 'Demo Band & Other'), undefined);
  assert.equal(first([list[0]], 'Paper Boats (Acoustic)', 'Demo Band'), undefined);
  assert.equal(first([list[0]], 'Paper Boats (Live)', 'Demo Band'), undefined);
  assert.equal(first([list[0]], 'Paper Boats (Official Video)', 'Demo Band', 243), 'solo');
});

test('a radio edit isn\'t taken for the song itself because its single is called the same', () => {
  const { spotifyHits } = page();
  const hit = (track, title, albumName) => ({ track, title, artists: ['Demo Band'], dur: 200, albumName });
  const song = hit('song', 'Paper Boats', 'Best Of'), radio = hit('radio', 'Paper Boats (Radio Edit)', 'Paper Boats (Radio Edit)');
  const first = (l, title, album) => spotifyHits(l, { title, album: { name: album } }, 'Demo Band', 200)[0].track;
  for (const l of [[song, radio], [radio, song]]) {
    assert.equal(first(l, 'Paper Boats', 'Paper Boats'), 'song');
    assert.equal(first(l, 'Paper Boats (Radio Edit)', 'Paper Boats'), 'radio');
    assert.equal(first(l, 'Paper Boats [Radio Version]', 'Best Of'), 'radio');
  }
  assert.equal(first([radio], 'Paper Boats', 'Paper Boats'), 'radio'); // (all that's there, and as long: 2026-12-23)
  // (With two singers asked for, the one that has both, radio edit or not.)
  const both = { ...hit('both', 'Paper Boats - Radio Version', 'A'), artists: ['Demo Band', 'Other'], dur: 243 }, solo = { ...hit('solo', 'Paper Boats', 'B'), dur: 242 };
  const duet = (l, title) => spotifyHits(l, { title }, 'Demo Band & Other', 243)[0].track;
  for (const l of [[both, solo], [solo, both]]) assert.equal(duet(l, 'Paper Boats'), 'both');
  const whole = { ...both, track: 'whole', title: 'Paper Boats' }, edit = { ...solo, track: 'edit', title: 'Paper Boats (Radio Edit)' };
  for (const l of [[whole, edit], [edit, whole]]) assert.equal(duet(l, 'Paper Boats [Radio Version]'), 'whole');
  const own = hit('own', 'Paper Boats', 'Demo Album');
  assert.equal(first([song, own, radio], 'Paper Boats', 'Demo Album'), 'own');
});

test('app.js and plsync.js decide the same about guests', () => {
  const { hasOtherGuest } = page();
  const songs = [solo, jid, song('Demo Band', 'Paper Boats'), song('Demo Band', 'Paper Boats (feat. Other)'),
    song('Demo Band, Other', 'Paper Boats - with Third'), song('Demo Band, Other und Third', 'Paper Boats (with lyrics)'),
    song('Demo Band, The Other', `Enemy - ${FROM} (with JID)`)];
  for (const a of songs) {
    for (const b of songs) assert.equal(PlSync.hasOtherGuest(a, b.artist, b.title), hasOtherGuest(a, b.artist, b.title), `${a.id} / ${b.id}`);
  }
});

test("a song's own saved timing is used, not a twin's", () => {
  const own = `${solo.artist}|${solo.title}`.toLowerCase(), other = `${jid.artist}|${jid.title}`.toLowerCase();
  const { twinKey } = page({ saved: { [`mytiming:${own}`]: {}, [`yourwords:${other}`]: {} } });
  assert.equal(twinKey(solo), null);
});

test('a twin found is kept, so the song is searched for once', async () => {
  const kept = {}, playing = song('Queen', 'Bohemian Rhapsody'), found = [item('v1', 'Queen', 'Bohemian Rhapsody')];
  page.asked = 0;
  assert.equal((await page({ found, kept }).youTubeTwin(playing)).id, 'v1');
  assert.equal((await page({ found, kept }).youTubeTwin(playing)).id, 'v1'); // (telnes opened again)
  assert.equal(page.asked, 1);
});

test('"no twin" is asked again after a day', async () => {
  const kept = {}, playing = song('Queen', 'Bohemian Rhapsody');
  page.asked = 0;
  assert.equal(await page({ kept }).youTubeTwin(playing), null);
  assert.equal(await page({ kept }).youTubeTwin(playing), null);
  assert.equal(page.asked, 1);
  kept.ytTwins.songs[playing.id].at -= 25 * 3600000;
  await page({ kept }).youTubeTwin(playing);
  assert.equal(page.asked, 2);
});

test('a song Spotify has under the name in brackets (Hello Neighbor Song (Get Out), 2026-12-23)', () => {
  const { spotifyHits } = page();
  const hit = (found, title, artist, dur) => (spotifyHits(found, { title }, artist, dur)[0] || {}).track;
  const row = (track, title, artists, dur) => ({ track, title, artists, dur, album: 'a' + track, albumName: title });
  const found = [row('other', 'Get Out', ['Caleb Hyles'], 241), row('right', 'Get Out', ['Dagames'], 243), row('else', 'Meet Thy Maker', ['Dagames'], 263)];
  assert.equal(hit(found, 'Hello Neighbor Song (Get Out)', 'DAGames', 262), 'right');
  // The first name still wins, and a length too far off is another recording.
  assert.equal(hit([...found, row('own', 'Hello Neighbor Song', ['Dagames'], 262)], 'Hello Neighbor Song (Get Out)', 'DAGames', 262), 'own');
  assert.equal(hit(found, 'Hello Neighbor Song (Get Out)', 'DAGames', 330), undefined);
  assert.equal(hit(found, 'Hello Neighbor Song (Get Out)', 'DAGames', 200), undefined);
  // What's in brackets is mostly no name at all.
  for (const [title, name] of [['Paper Boats (Live)', 'Live'], ['Paper Boats (Radio Edit)', 'Radio Edit'], ['Paper Boats (feat. Ana)', 'Ana'], ['Paper Boats [Official Video]', 'Official Video'], ['Paper Boats (Remix)', 'Remix']]) {
    assert.equal(hit([row('no', name, ['Demo Band'], 200)], title, 'Demo Band', 200), undefined, title);
  }
});
