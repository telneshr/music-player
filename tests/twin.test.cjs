// Tests for the twin matching in ui/app.js (twinKey, youTubeTwin): a Spotify song using what's saved for,
// or found on, YouTube Music. Run: node --test tests/   (no service is reached)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop/ui/app.js'), 'utf8');
// Only the matching code is run: from foldName to the end of youTubeTwin.
const code = app.slice(app.indexOf('const foldName'), app.indexOf("// Spotify's page got stuck"));

// A fresh page each time (both functions remember what they found).
function page({ saved = {}, found = [] } = {}) {
  const keys = Object.keys(saved), pending = new Map();
  const context = {
    pending, nextRequest: 1, setTimeout, clearTimeout,
    send: (type, n, text) => pending.get(JSON.parse(text).reqId).onAnswer({ ok: true, shelves: [{ items: found }] }),
    localStorage: { length: keys.length, key: (i) => keys[i], getItem: (k) => JSON.stringify(saved[k]) },
  };
  return vm.runInNewContext(`${code}; ({ twinKey, youTubeTwin })`, context);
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

test("a song's own saved timing is used, not a twin's", () => {
  const own = `${solo.artist}|${solo.title}`.toLowerCase(), other = `${jid.artist}|${jid.title}`.toLowerCase();
  const { twinKey } = page({ saved: { [`mytiming:${own}`]: {}, [`yourwords:${other}`]: {} } });
  assert.equal(twinKey(solo), null);
});
