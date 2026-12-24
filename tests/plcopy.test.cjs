// Tests for copying long playlists quickly (ui/plcopy.js, and how ui/pllink.js uses it): songs added many at a time,
// songs known on both services, going on after a stop. Made-up songs and services (copy-page.cjs); nothing is reached.
// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { page } = require('./copy-page.cjs');
const ui = path.join(__dirname, '../src/YTMusicDesktop/ui');
const M = require(path.join(ui, 'plcopy.js')), PlSync = require(path.join(ui, 'plsync.js'));

// ---------- groups ----------
/** YouTube Music as it is: a group with a bad song is refused whole; a song sent twice is in twice. */
function service(bad = [], { answer = () => null, had = [] } = {}) {
  const list = had.slice(), sent = [], waits = [];
  return {
    list, sent, waits, wait: async (ms) => { waits.push(ms); }, read: async () => new Set(list),
    send: async (songs) => {
      const ids = songs.map((s) => s.id);
      sent.push(ids.length);
      const other = answer(ids, list, sent.length);
      if (other) return other;
      if (ids.some((id) => bad.includes(id))) return { state: 'refused' };
      list.push(...ids);
      return { state: 'done', in: ids };
    },
  };
}
const songs = (n) => Array.from({ length: n }, (x, i) => ({ id: 's' + i }));
const all = (n) => songs(n).map((s) => s.id);

test('groups: every song once, in order, in as few questions as there are groups', async () => {
  const s = service(), told = [];
  const out = await M.inGroups(songs(60), true, { ...s, settled: (went, n) => told.push([went.length, n]) });
  assert.deepEqual([s.list, s.sent, out.every((x) => x === '')], [all(60), [25, 25, 10], true]);
  assert.deepEqual(told, [[25, 25], [25, 50], [10, 60]]);
});

test('groups: one bad song in the middle doesn’t cost the others, and nothing gets in twice', async () => {
  const s = service(['s12', 's30']);
  const out = await M.inGroups(songs(60), true, s);
  assert.deepEqual(s.list, all(60).filter((id) => id !== 's12' && id !== 's30'));
  assert.deepEqual(out.map((x, i) => (x ? [i, x] : null)).filter(Boolean), [[12, 'failed'], [30, 'failed']]);
  assert.ok(s.sent.length < 25, 'questions: ' + s.sent.length);
});

test('groups: a song the answer leaves out counts as not in', async () => {
  const s = service([], { answer: (ids, list) => { const went = ids.filter((id) => id !== 's3'); list.push(...went); return { state: 'done', in: went }; } });
  const out = await M.inGroups(songs(5), true, s);
  assert.deepEqual(out, ['', '', '', 'failed', '']);
});

test('groups: when nothing is taken at all it stops soon, and no song is called a bad one', async () => {
  const s = service(all(200));
  const out = await M.inGroups(songs(200), true, s);
  assert.deepEqual([s.list, new Set(out).size, out[0]], [[], 1, 'busy']);
  assert.ok(s.sent.length < 30, 'questions: ' + s.sent.length);
});

test('groups: asked to slow down, it rests once, then leaves the rest for next time', async () => {
  const once = service([], { answer: (ids, list, n) => (n === 2 ? { state: 'busy' } : null) });
  assert.ok((await M.inGroups(songs(60), true, once)).every((x) => x === ''));
  assert.deepEqual([once.list, once.waits.filter((ms) => ms === 1000).length], [all(60), 15]);
  const on = service([], { answer: (ids, list, n) => (n > 1 ? { state: 'busy' } : null) });
  const out = await M.inGroups(songs(60), true, on);
  assert.deepEqual([on.list, on.sent.length, out.slice(24, 27)], [all(25), 3, ['', 'busy', 'busy']]);
});

test('groups: no answer. What the playlist holds counts; what isn’t seen is never sent again', async () => {
  // (The second group did get in, only its answer was lost; the third got lost before.)
  const s = service([], { answer: (ids, list, n) => { if (n === 2) { list.push(...ids); return { state: 'unknown' }; } return n === 3 ? { state: 'unknown' } : null; } });
  const out = await M.inGroups(songs(100), true, s);
  assert.deepEqual(s.list, [...all(50), ...all(100).slice(75)]);
  assert.deepEqual([out.slice(0, 50).every((x) => x === ''), new Set(out.slice(50, 75)), s.sent], [true, new Set(['slow']), [25, 25, 25, 25]]);
  const off = service([], { answer: () => ({ state: 'unknown' }) });
  const none = await M.inGroups(songs(100), true, { ...off, read: async () => null });
  assert.deepEqual([off.sent.length, new Set(none)], [2, new Set(['slow'])]);
});

test('groups: taking away works the same, and one that is gone already doesn’t stop the others', async () => {
  const list = all(30).filter((id) => id !== 's7');
  const out = await M.inGroups(songs(30), false, {
    wait: async () => {}, read: async () => new Set(list),
    send: async (g) => { if (!g.every((s) => list.includes(s.id))) return { state: 'refused' }; g.forEach((s) => list.splice(list.indexOf(s.id), 1)); return { state: 'done', in: null }; },
  });
  assert.deepEqual([list, out.filter(Boolean).length, out[7]], [[], 1, 'failed']);
});

// ---------- known on both services ----------
const song = (id, title, artist, dur, album = '') => ({ id, title, artist, dur, album });
const finds = (asked, ...there) => { const k = M.known(PlSync); k.add(there); const x = k.find(asked); return x && x.id; };

test('known songs: the same recording under both services’ names', () => {
  assert.equal(finds(song('t', 'Numb', 'Linkin Park', 187), song('v', 'Numb', 'Linkin Park', 186)), 'v');
  assert.equal(finds(song('t', 'Titanium (feat. Sia)', 'David Guetta, Sia', 245), song('v', 'Titanium (feat. Sia)', 'David Guetta', 245)), 'v');
  assert.equal(finds(song('t', 'Viva La Vida - 2011 Remaster', 'Coldplay', 242), song('v', 'Viva La Vida', 'Coldplay', 241)), 'v');
});

test('known songs: another version, another length, or a length nobody knows is not a match', () => {
  const asked = song('t', 'Numb', 'Linkin Park', 187);
  for (const other of [song('v', 'Numb (Live)', 'Linkin Park', 187), song('v', 'Numb', 'Linkin Park', 187, 'Live in Texas'), song('v', 'Numb - Remix', 'Linkin Park', 186), song('v', 'Numb (Acoustic)', 'Linkin Park', 187),
    song('v', 'Numb', 'Linkin Park', 192), song('v', 'Numb', 'Linkin Park', 0), song('v', 'Numb', 'Somebody Else', 187), song('v', 'Numb (feat. JAY-Z)', 'Linkin Park, JAY-Z', 187)]) {
    assert.equal(finds(asked, other), null, other.title + ' ' + other.dur + ' ' + other.album);
  }
  assert.equal(finds(asked, song('far', 'Numb', 'Linkin Park', 190), song('near', 'Numb', 'Linkin Park', 187)), 'near');
});

test('what was found is kept: a sure one for long, the rest for a day', () => {
  const asked = song('t', 'Numb', 'Linkin Park', 187), sure = song('v', 'Numb', 'Linkin Park', 187), maybe = song('u', 'Numb', 'Linkin Park', 199), other = song('x', 'Faint', 'Linkin Park', 162);
  const kept = M.worthKeeping(asked, [other, maybe, sure], PlSync), day = 86400000;
  assert.deepEqual(kept.map((s) => s.id), ['v', 'u']);
  const good = (found, age) => M.stillGood(asked, { at: 0, rules: PlSync.RULES, found }, PlSync, age), older = (found) => M.stillGood(asked, { at: 0, found }, PlSync, 1);
  assert.deepEqual([good(kept, 100 * day), good(kept, 200 * day), good([maybe], day / 2), good([maybe], 2 * day), good([], day / 2), good([], 2 * day), M.stillGood(asked, undefined, PlSync, 0)], [true, false, true, false, true, false, false]);
  assert.deepEqual([older(kept), older([maybe]), older([])], [true, false, false]); // (kept by older rules: only a sure one is)
});

test('time left: said once three are done, in round words', () => {
  assert.equal(M.left([300, 300], 100), 0);
  assert.equal(M.left([300, 300, 300], 10, () => 1700), 20000);
  assert.equal(M.left([300, 300, 300], 10, () => 1700, [2, 3, 1]), 10000); // (each search dealt with two songs)
  assert.deepEqual([0, 5000, 20000, 61000, 440000].map(M.leftText), ['', '', 'About 20 seconds left', 'About a minute left', 'About 7 minutes left']);
});

// ---------- a whole copy ----------
const pad = (i) => String.fromCharCode(97 + Math.floor(i / 676) % 26, 97 + Math.floor(i / 26) % 26, 97 + i % 26);
function world(n) {
  const make = (id, more) => Array.from({ length: n }, (x, i) => ({ id: id(i), title: 'Song ' + pad(i), artist: 'Band ' + pad(i), dur: 180 + (i % 60), ...more(i) }));
  const sp = make((i) => 't' + String(i).padStart(21, '0'), (i) => ({ albumId: 'a' + String(i).padStart(21, '0') })), yt = make((i) => 'v' + String(i).padStart(10, '0'), () => ({}));
  return { yt: { songs: yt, playlists: {} }, sp: { songs: sp, playlists: { L: sp.map((s) => s.id) } } };
}
const FROM = { id: 'L', name: 'telnes link test' };
const ids = (list) => list.map((x) => x.id);
// (The first choice, copying with telnes, is made at once.)
async function start(p) { p.shown.choice = null; p.api.openFrom(FROM); await p.time.run(() => p.shown.choice); p.shown.choice.ours(); }
async function look(p) { await start(p); assert.ok(await p.time.run(() => p.foot(/^Make playlist/)), p.body()); }
async function make(p) { p.foot(/^Make playlist/).click(); assert.ok(await p.time.run(() => p.foot(/^Open playlist/)), p.body()); }

test('Spotify to YouTube Music: every song in, in order, in a few questions', async () => {
  const w = world(60), p = page({ world: w });
  await look(p);
  assert.equal(p.count('search'), 60);
  await make(p);
  assert.deepEqual(ids(w.yt.playlists.PLnew), ids(w.yt.songs));
  assert.deepEqual([p.count('addMany'), p.count('add')], [3, 0]);
  const [link] = JSON.parse(p.kept.plLinks);
  assert.deepEqual([link.mem.pairs.length, link.mem.last.yt.length, link.mem.last.sp.length], [60, 60, 60]);
});

test('songs in kept playlists or listened to aren’t searched for; another version of one is', async () => {
  const w = world(30), v = w.yt.songs;
  const live = { ...v[5], id: 'vlive000005', title: v[5].title + ' (Live)' }; // (all that's known of the sixth)
  const p = page({ world: w, lists: [[...v.slice(0, 5), live]], heard: Object.fromEntries(v.slice(6, 10).map((s) => [s.id, { t: s.title, a: s.artist, s: 60 }])) });
  await look(p);
  assert.deepEqual([p.count('search'), p.count('songs')], [21, 1]);
  assert.ok(p.log.some((x) => x[0] === 'search' && x[1].startsWith(v[5].title)));
  await make(p);
  assert.deepEqual(ids(w.yt.playlists.PLnew), ids(v));
});

test('a video listened to is not taken for the song', async () => {
  const w = world(1), clip = { ...w.yt.songs[0], id: 'vclip000000', video: true };
  w.yt.songs.push(clip);
  const p = page({ world: w, heard: { [clip.id]: { t: clip.title, a: clip.artist, s: 60 } } });
  await look(p);
  assert.equal(p.count('search'), 1);
});

test('stopped while looking: the next one goes on from there, after a restart too', async () => {
  const w = world(40), p = page({ world: w });
  await start(p);
  await p.time.run(() => p.count('search') === 25);
  p.foot(/^Stop/).click();
  assert.match(p.body(), /Stopped\. \d+ of 40 songs are looked up/);
  await p.time.run(() => false);
  assert.equal(p.count('search'), 25);
  const again = page({ world: w, kept: p.kept, disk: p.disk });
  await look(again);
  assert.equal(again.count('search'), 15);
});

test('telnes closed while adding: the next check adds the rest, and nothing twice', async () => {
  const w = world(80), p = page({ world: w });
  await look(p);
  p.foot(/^Make playlist/).click();
  await p.time.run(() => p.count('addMany') === 3); // (and telnes is gone)
  const had = w.yt.playlists.PLnew.length;
  assert.ok(had > 1 && had < 80, String(had));
  const again = page({ world: w, kept: p.kept, disk: p.disk });
  again.api.openFrom(FROM, true);
  await again.time.run(() => again.foot(/^Sync/));
  assert.equal(again.foot(/^Sync/).textContent, `Sync ${80 - had} changes`);
  assert.equal(again.count('search'), 0);
  again.foot(/^Sync/).click();
  await again.time.run(() => again.foot(/^Done/));
  assert.deepEqual(ids(w.yt.playlists.PLnew), ids(w.yt.songs));
  assert.equal(w.sp.playlists.L.length, 80);
});

test('a song YouTube Music doesn’t take: the rest goes in, and another one is looked for next time', async () => {
  const w = world(40);
  w.yt.songs[20].bad = true;
  const p = page({ world: w });
  await look(p);
  await make(p);
  assert.equal(w.yt.playlists.PLnew.length, 39);
  assert.match(p.body(), /1 change didn’t go through/);
  w.yt.songs.push({ ...w.yt.songs[20], id: 'vother00020', bad: false });
  const next = page({ world: w, kept: p.kept, disk: p.disk });
  next.api.openFrom(FROM, true);
  await next.time.run(() => next.foot(/^Sync/));
  assert.equal(next.foot(/^Sync/).textContent, 'Sync 1 change');
  next.foot(/^Sync/).click();
  await next.time.run(() => next.foot(/^Done/));
  assert.equal(w.yt.playlists.PLnew.at(-1).id, 'vother00020');
  assert.equal(w.sp.playlists.L.length, 40);
});

test('YouTube refuses searches: what is known goes on, the rest isn’t asked again', async () => {
  const w = world(50), p = page({ world: w, lists: [w.yt.songs.slice(30)], refuse: (q) => (q.kind === 'search' ? { ok: false, refused: true, shelves: [] } : null) });
  await look(p);
  assert.equal(p.count('search'), 1);
  assert.equal(p.foot(/^Make playlist/).textContent, 'Make playlist with 20 songs');
  assert.equal(p.shown.review.failed, 30);
});

test('searches keep their pace: 30 quick ones in half an hour, then slowly, whatever is opened again', async () => {
  const w = world(60), p = page({ world: w });
  await start(p);
  const from = p.time.now();
  await p.time.run(() => p.count('search') === 30);
  const quick = p.time.now() - from;
  p.foot(/^Stop/).click();
  await p.time.run(() => false);
  const back = p.time.now();
  await look(p);
  assert.ok(quick < 8000 + 18000, String(quick)); // (the Spotify playlist is read first: 8 s)
  assert.ok(p.time.now() - back > 28 * 1800, String(p.time.now() - back));
});

const LINK = { yt: { id: 'PLa', name: FROM.name }, sp: FROM, mem: { pairs: [], last: null, lonely: { yt: [], sp: [] } } };
async function toSpotify(w, more = {}) {
  w.yt.playlists.PLa = w.yt.songs.map((s, i) => ({ id: s.id, set: 'x' + i }));
  w.sp.playlists.L = [];
  const p = page({ world: w, kept: { plLinks: JSON.stringify([LINK]) }, ...more });
  p.api.open({ id: 'PLa', title: FROM.name }, true);
  await p.time.run(() => p.foot(/^Sync/));
  p.foot(/^Sync/).click();
  await p.time.run(() => p.foot(/^Done/));
  return p;
}

test('YouTube Music to Spotify: one Spotify didn’t show is looked for in the playlist, and tried again when it isn’t there', async () => {
  const w = world(6), lost = w.sp.songs[2].id, quiet = w.sp.songs[4].id;
  const p = await toSpotify(w, { refuse: (q) => (q.op === 'change' && q.track === lost ? { ok: true, sure: false, lost: true } : q.op === 'change' && q.track === quiet ? { ok: true, sure: false } : null) });
  assert.deepEqual(w.sp.playlists.L, ids(w.sp.songs).filter((id) => id !== lost));
  assert.equal(p.count('sp read'), 2);
  const [link] = JSON.parse(p.kept.plLinks);
  const next = PlSync.plan({ yt: w.yt.songs, sp: w.sp.songs.filter((s) => s.id !== lost) }, link.mem);
  // (Nothing goes from YouTube Music for it.)
  assert.deepEqual([next.steps, next.okay, next.needTwin.map((n) => [n.side, n.song.id])], [[], [], [['sp', w.yt.songs[2].id]]]);
});

test('YouTube Music to Spotify: nothing is read again when Spotify showed them all', async () => {
  const p = await toSpotify(world(5));
  assert.equal(p.count('sp read'), 1);
});

test('one song is never added for two', () => {
  const v = song('v', 'Numb', 'Linkin Park', 187), a = song('ta', 'Numb', 'Linkin Park', 190), b = song('tb', 'Numb', 'Linkin Park', 187);
  const plan = PlSync.withTwins(PlSync.plan({ yt: [], sp: [a, b] }, { pairs: [], last: null }), new Map([['ta', [v]], ['tb', [v]]]));
  assert.deepEqual([plan.steps.map((s) => s.song.id), plan.okay.length, plan.lonely.length], [['v'], 0, 1]);
});

// ---------- the review and looking again ----------
const plain = (x) => JSON.parse(JSON.stringify(x)); // (what comes from the page is of another world: compared by what it holds)
const LISTS = (w, yt) => { w.yt.playlists.PLa = yt.map((s, i) => ({ id: s.id, set: 'x' + i })); };
const linked = (mem) => ({ plLinks: JSON.stringify([{ ...LINK, mem }]) });
async function check(p) { p.api.openFrom(FROM, true); await p.time.run(() => p.foot(/^(Sync|Save)/)); return p.shown.review; }

test('an older link: songs found nowhere then are looked for with today’s rules, once', async () => {
  const w = world(3), [a, b, c] = w.sp.songs;
  Object.assign(b, { title: 'Rasputin - Single Version', artist: 'Boney M.', dur: 265 });
  Object.assign(w.yt.songs[1], { title: 'Rasputin', artist: 'Boney M.', dur: 267 });
  Object.assign(c, { title: 'Fallen Kingdom', artist: 'Captainsparklez, Tryhardninja', dur: 250 });
  Object.assign(w.yt.songs[2], { title: 'Fallen Kingdom (Official Music Video)', artist: 'CaptainSparklez', dur: 251, video: true });
  LISTS(w, [w.yt.songs[0]]);
  const old = { pairs: [[w.yt.songs[0].id, a.id]], last: { yt: [w.yt.songs[0].id], sp: ids(w.sp.songs) }, lonely: { yt: [], sp: [b.id, c.id] } };
  const p = page({ world: w, kept: linked(old) }), { model } = await check(p);
  assert.deepEqual(plain(model.ready.map((x) => x.item.song.title)), ['Rasputin']);
  assert.deepEqual(plain(model.review.map((x) => [x.song.title, x.options[0].why, x.options[0].id])), [['Fallen Kingdom', 'video', w.yt.songs[2].id]]);
  model.review[0].no = true;
  p.foot(/^Sync/).click();
  await p.time.run(() => p.foot(/^Done/));
  assert.deepEqual(w.yt.playlists.PLa.map((x) => x.id), ids(w.yt.songs.slice(0, 2)));
  // The next check asks nothing about it any more; "Look again" does.
  const before = p.count('search'), next = await check(p);
  assert.deepEqual([p.count('search') - before, next.model.review.length, next.model.missing.length], [0, 0, 1]);
  next.again();
  await p.time.run(() => p.shown.review !== next);
  assert.deepEqual(plain(p.shown.review.model.review.map((x) => x.song.title)), ['Fallen Kingdom']);
  assert.ok(p.count('search') > before);
});

test('several songs of one artist: its song list is read once instead of searching for each', async () => {
  const w = world(12);
  for (const list of [w.sp.songs, w.yt.songs]) list.forEach((s, i) => { if (i < 8) s.artist = 'Band One'; });
  w.yt.artists = { 'Band One': 'UCone' };
  w.yt.songs.push({ ...w.yt.songs[3], id: 'vlive', title: w.yt.songs[3].title + ' (Live)' });
  const p = page({ world: w });
  await look(p);
  assert.deepEqual([p.count('search'), p.count('artist')], [5, 1]);
  await make(p);
  assert.deepEqual(ids(w.yt.playlists.PLnew), ids(w.sp.songs).map((x, i) => w.yt.songs[i].id));
});

test('one not looked at yet is asked about again next time, without a search', async () => {
  const w = world(2);
  w.yt.songs[1].dur += 40;
  LISTS(w, [w.yt.songs[0]]);
  const p = page({ world: w, kept: linked({ pairs: [], last: null, lonely: { yt: [], sp: [] } }) });
  assert.equal((await check(p)).model.review.length, 1);
  p.foot(/^Save/).click();
  await p.time.run(() => p.foot(/^Done/));
  const before = p.count('search');
  assert.equal((await check(p)).model.review.length, 1);
  assert.equal(p.count('search'), before);
});

test('a playlist made elsewhere: linking it finds the songs that belong together and copies nothing', async () => {
  const w = world(40);
  w.yt.songs[7].dur += 25; // (the other company took another version)
  LISTS(w, w.yt.songs);
  const p = page({ world: w, kept: linked({ pairs: [], last: null, lonely: { yt: [], sp: [] } }) }), { model } = await check(p);
  assert.deepEqual([model.both, model.ready.length, model.review.length, model.missing.length, p.count('search'), p.count('spFind')], [39, 0, 1, 0, 0, 0]);
  model.review[0].pick = model.review[0].options[0];
  p.foot(/^(Sync|Save)/).click();
  await p.time.run(() => p.foot(/^Done/));
  assert.equal(w.yt.playlists.PLa.length, 40);
  assert.equal(JSON.parse(p.kept.plLinks)[0].mem.pairs.length, 40);
});

test('a search by hand, and a song picked from it goes in', async () => {
  const w = world(2);
  Object.assign(w.sp.songs[1], { title: 'Song under another name' });
  const p = page({ world: w });
  await look(p);
  const { model, search } = p.shown.review;
  assert.equal(model.missing.length, 1);
  const got = search('yt', w.yt.songs[1].title);
  let songs = null; got.then((x) => { songs = x; });
  await p.time.run(() => songs);
  assert.deepEqual(plain(ids(songs)), [w.yt.songs[1].id]);
  model.missing[0].pick = songs[0];
  await make(p);
  assert.deepEqual(ids(w.yt.playlists.PLnew), ids(w.yt.songs));
  assert.deepEqual(JSON.parse(p.kept.plLinks)[0].mem.lonely.sp, []);
});

test('Tune My Music is offered first for a new copy, never for a linked playlist', async () => {
  const p = page({ world: world(3) });
  p.api.openFrom({ ...FROM, count: 489 });
  await p.time.run(() => p.shown.choice);
  assert.deepEqual([p.shown.choice.to, p.shown.choice.count, p.shown.choice.ms], ['yt', 489, 0]);
  p.shown.choice.theirs();
  assert.equal(p.shown.asked, 'yt');
  assert.equal(p.count('search') + p.count('sp read'), 0);
  const w = world(2); LISTS(w, w.yt.songs);
  const q = page({ world: w, kept: linked({ pairs: [], last: null, lonely: { yt: [], sp: [] } }) });
  await check(q);
  assert.equal(q.shown.choice, null);
});

test('how long: known songs cost nearly nothing, and a small list isn’t called long', () => {
  const min = (...a) => Math.round(M.howLong(...a) / 6000) / 10;
  assert.ok(min(470, 470) > 14 && min(470, 470) < 20, String(min(470, 470)));
  assert.ok(min(470, 60) < 3, String(min(470, 60)));
  assert.ok(min(20, 20) < 1);
  assert.ok(min(20, 20, 30) > min(20, 20)); // (many searches just before: they go slower)
  assert.equal(M.searches([...songs(40).map(() => 'a'), 'b', 'c', 'c'], (x) => x), 6 + 1 + 2);
});

test('hidden while looking and while adding: it goes on, says how far it is, and tells when it’s done', async () => {
  const w = world(60), p = page({ world: w }), seen = [];
  await start(p);
  await p.time.run(() => p.count('search') === 5);
  p.foot(/^Hide/).click();
  assert.equal(p.$('plLinkDialog').open, false);
  assert.match(p.shown.pill.what, /^Looking for/);
  await p.time.run(() => p.shown.review);
  assert.equal(p.shown.pill.what, 'The songs are ready to look at');
  assert.equal(p.toasts.length, 1);
  p.shown.open();
  assert.deepEqual([p.$('plLinkDialog').open, p.shown.pill], [true, null]);
  p.foot(/^Make playlist/).click();
  p.foot(/^Hide/).click();
  await p.time.run(() => { if (p.shown.pill && p.shown.pill.total) seen.push([p.shown.pill.done, p.shown.pill.ms]); return p.foot(/^Open playlist/); });
  assert.deepEqual([...new Set(seen.map((x) => x[0]))].filter((n) => n), [1, 26, 51]);
  assert.ok(seen[0][1] > 2000);
  assert.deepEqual([p.shown.pill.what, p.toasts.at(-1)], ['Playlist made on YouTube Music', 'Playlist made on YouTube Music']);
  assert.equal(w.yt.playlists.PLnew.length, 60);
});

test('one playlist at a time: another one asked for shows the one going on', async () => {
  const w = world(30), p = page({ world: w });
  await start(p);
  await p.time.run(() => p.count('search') === 3);
  p.foot(/^Hide/).click();
  p.shown.choice = null;
  p.api.openFrom({ id: 'other', name: 'telnes link test 2' });
  assert.deepEqual([p.$('plLinkDialog').open, p.shown.choice, p.toasts.length], [true, null, 1]);
  assert.match(p.body(), /Looking for/);
});

test('stopped while adding: what is in stays, and going on adds the rest, once each', async () => {
  const w = world(80), p = page({ world: w });
  await look(p);
  p.foot(/^Make playlist/).click();
  await p.time.run(() => p.count('addMany') === 2);
  p.foot(/^Stop/).click();
  assert.match(p.body(), /^Stopping/);
  await p.time.run(() => p.foot(/^Go on/));
  assert.equal(w.yt.playlists.PLnew.length, 51); // (the group being sent went in)
  assert.match(p.body(), /has 51 of the 80 songs/);
  const [link] = JSON.parse(p.kept.plLinks);
  assert.deepEqual([link.mem.last.yt.length, link.mem.last.sp.length, link.mem.pairs.length], [51, 51, 51]);
  p.foot(/^Go on/).click();
  await p.time.run(() => p.foot(/^Sync/));
  assert.equal(p.foot(/^Sync/).textContent, 'Sync 29 changes');
  p.foot(/^Sync/).click();
  await p.time.run(() => p.foot(/^Done/));
  assert.deepEqual([ids(w.yt.playlists.PLnew), w.sp.playlists.L.length], [ids(w.yt.songs), 80]);
});

test('stopped, and YouTube still shows the playlist as it was: nothing looks taken away', async () => {
  const w = world(80), p = page({ world: w });
  await look(p);
  p.foot(/^Make playlist/).click();
  await p.time.run(() => p.count('addMany') === 2);
  p.foot(/^Stop/).click();
  await p.time.run(() => p.foot(/^Go on/));
  const old = w.yt.playlists.PLnew.slice(0, 26), until = p.time.now() + 9000;
  w.yt.stale = (now) => (now < until ? old : null);
  p.foot(/^Go on/).click();
  await p.time.run(() => p.foot(/^Sync/));
  assert.deepEqual([p.shown.review.model.remove.length, p.shown.review.model.many.length, p.foot(/^Sync/).textContent], [0, 0, 'Sync 29 changes']);
});

test('a playlist just made and stopped can be deleted, after asking', async () => {
  const w = world(80), p = page({ world: w });
  await look(p);
  p.foot(/^Make playlist/).click();
  await p.time.run(() => p.count('addMany') === 1);
  p.foot(/^Stop/).click();
  await p.time.run(() => p.foot(/^Go on/));
  p.foot(/^Delete this playlist/).click();
  assert.ok(w.yt.playlists.PLnew);
  assert.match(p.shown.confirm.text, /26 songs/);
  let gone = null;
  p.shown.confirm.run().then((r) => { gone = r; });
  await p.time.run(() => gone);
  p.shown.confirm.done();
  assert.deepEqual([gone.ok, w.yt.playlists.PLnew, JSON.parse(p.kept.plLinks), w.sp.playlists.L.length], [true, undefined, [], 80]);
});

test('YouTube Music to Spotify, stopped and then telnes closed: the next check adds the rest and takes nothing away', async () => {
  const w = world(20);
  w.yt.playlists.PLold = w.yt.songs.map((s, i) => ({ id: s.id, set: 'O' + i }));
  w.sp.playlists.L = [];
  const link = { yt: { id: 'PLold', name: 'telnes link test' }, sp: { id: 'L', name: 'telnes link test' }, mem: { pairs: [], last: null, lonely: { yt: [], sp: [] } }, at: 1, synced: 0 };
  const p = page({ world: w, kept: { plLinks: JSON.stringify([link]) } });
  p.api.openFrom(FROM, true);
  await p.time.run(() => p.foot(/^Sync/));
  p.foot(/^Sync/).click();
  await p.time.run(() => p.count('sp change') === 5);
  p.foot(/^Stop/).click();
  await p.time.run(() => p.foot(/^Go on/));
  assert.match(p.body(), /5 of 20 changes are done/);
  // (Going on, and telnes is gone in the middle of it.)
  p.foot(/^Go on/).click();
  await p.time.run(() => p.foot(/^Sync/));
  p.foot(/^Sync/).click();
  await p.time.run(() => p.count('sp change') === 9);
  const had = w.sp.playlists.L.length, again = page({ world: w, kept: p.kept, disk: p.disk });
  again.api.openFrom(FROM, true);
  await again.time.run(() => again.foot(/^Sync/));
  assert.equal(again.foot(/^Sync/).textContent, `Sync ${20 - had} changes`);
  assert.deepEqual([again.shown.review.model.remove.length, again.shown.review.model.many.length], [0, 0]);
  again.foot(/^Sync/).click();
  await again.time.run(() => again.foot(/^Done/));
  assert.deepEqual([[...w.sp.playlists.L].sort(), w.yt.playlists.PLold.length], [ids(w.sp.songs).sort(), 20]);
});

test('one with that name is there: it can be used, or the copy gets another name', async () => {
  const w = world(10), mine = [{ id: 'PLhad', name: 'Telnes link test' }, { id: 'PLx', name: 'telnes link test (Spotify)' }];
  w.yt.playlists.PLhad = w.yt.songs.slice(0, 7).map((s, i) => ({ id: s.id, set: 'O' + i }));
  const p = page({ world: w, mine });
  p.api.openFrom(FROM);
  await p.time.run(() => p.shown.same);
  assert.deepEqual([p.shown.same.lists.map((l) => [l.id, l.count]).join(), p.shown.same.name, p.shown.same.taken('TELNES link test')], ['PLhad,7', 'telnes link test (Spotify 2)', true]);
  assert.equal(p.shown.choice, null);
  p.shown.same.use(p.shown.same.lists[0]);
  await p.time.run(() => p.foot(/^Sync/));
  p.foot(/^Sync/).click();
  await p.time.run(() => p.foot(/^Done/));
  assert.deepEqual([ids(w.yt.playlists.PLhad), p.count('create')], [ids(w.yt.songs), 0]);

  const w2 = world(10), q = page({ world: w2, mine: [mine[0]], kept: { plLinks: JSON.stringify([{ yt: { id: 'PLhad', name: 'x' }, sp: { id: 'Z', name: 'z' }, mem: { pairs: [] } }]) } });
  q.api.openFrom(FROM);
  await q.time.run(() => q.shown.same);
  assert.equal(q.shown.same.lists.length, 0); // (it goes with another one already)
  q.shown.same.make('telnes link test two');
  await q.time.run(() => q.shown.choice);
  q.shown.choice.ours();
  await q.time.run(() => q.foot(/^Make playlist/));
  await make(q);
  assert.match(q.body(), /telnes link test two/);
});

test('stopped, and YouTube shows the old list for minutes: nothing is planned from it, on Spotify nothing is taken away', async () => {
  const w = world(80), p = page({ world: w });
  await look(p);
  p.foot(/^Make playlist/).click();
  await p.time.run(() => p.count('addMany') === 2);
  p.foot(/^Stop/).click();
  await p.time.run(() => p.foot(/^Go on/));
  const old = w.yt.playlists.PLnew.slice(0, 48); // (three of the songs just added aren't shown)
  w.yt.stale = () => old;
  p.shown.review = null;
  p.foot(/^Go on/).click();
  await p.time.run(() => p.foot(/^Check again/));
  assert.match(p.body(), /doesn’t show all of the songs/);
  assert.deepEqual([p.shown.review, w.sp.playlists.L.length], [null, 80]);
  w.yt.stale = null;
  p.foot(/^Check again/).click();
  await p.time.run(() => p.foot(/^Sync/));
  assert.deepEqual([p.shown.review.model.remove.length, p.foot(/^Sync/).textContent], [0, 'Sync 29 changes']);
});

test('telnes closed while adding, opened at once, and YouTube shows the old list: nothing is added twice', async () => {
  const w = world(80), p = page({ world: w });
  await look(p);
  p.foot(/^Make playlist/).click();
  await p.time.run(() => p.count('addMany') === 3);
  const old = w.yt.playlists.PLnew.slice(0, 1), again = page({ world: w, kept: p.kept, disk: p.disk }), until = again.time.now() + 15000;
  w.yt.stale = (now) => (now < until ? old : null);
  again.api.openFrom(FROM, true);
  await again.time.run(() => again.foot(/^Sync/));
  assert.deepEqual([again.shown.review.model.remove.length, again.shown.review.model.many.length], [0, 0]);
  again.foot(/^Sync/).click();
  await again.time.run(() => again.foot(/^Done/));
  assert.deepEqual([[...ids(w.yt.playlists.PLnew)].sort(), w.sp.playlists.L.length], [[...ids(w.yt.songs)].sort(), 80]);
});

test('how long it says before the start is what it takes: found before costs no search, and nothing is said when the songs aren’t known', async () => {
  const w = world(120), first = page({ world: w, listHere: w.sp.songs });
  first.api.openFrom({ ...FROM, count: 120 });
  await first.time.run(() => first.shown.choice);
  const said = first.shown.choice.ms, from = first.time.now();
  first.shown.choice.ours();
  await first.time.run(() => first.foot(/^Make playlist/));
  first.foot(/^Make playlist/).click();
  await first.time.run(() => first.foot(/^Open playlist/));
  const took = first.time.now() - from;
  assert.ok(said > took / 2 && said < took * 2, `${said} said, ${took} taken`);

  const again = page({ world: world(120), disk: first.disk, listHere: w.sp.songs });
  again.api.openFrom({ ...FROM, count: 120 });
  await again.time.run(() => again.shown.choice);
  assert.ok(again.shown.choice.ms < 20000, String(again.shown.choice.ms));

  const dark = page({ world: world(120) });
  dark.api.openFrom({ ...FROM, count: 120 });
  await dark.time.run(() => dark.shown.choice);
  assert.equal(dark.shown.choice.ms, 0);
});

// ---------- what looks taken away but isn't (2026-12-24) ----------
const both = (n) => { const w = world(n); w.yt.playlists.PLa = w.yt.songs.map((s, i) => ({ id: s.id, set: 'x' + i })); return w; };
const synced = (w) => ({ plLinks: JSON.stringify([{ ...LINK, mem: { pairs: w.yt.songs.map((s, i) => [s.id, w.sp.songs[i].id]), last: { yt: ids(w.yt.songs), sp: ids(w.sp.songs) }, lonely: { yt: [], sp: [] }, rules: PlSync.RULES } }]) });
async function again(p, foot = /^(Sync|Save)/) { p.api.open({ id: 'PLa', title: FROM.name }, true); await p.time.run(() => p.foot(foot) || /couldn|too long|wrong/.test(p.body())); }

test('Spotify’s search page not answering isn’t “not there”: the song is looked for again next time', async () => {
  const w = world(3), all = w.sp.songs;
  w.sp.songs = all.slice(0, 2);
  const p = await toSpotify(w);
  const [link] = JSON.parse(p.kept.plLinks);
  assert.deepEqual([w.sp.playlists.L.length, link.mem.lonely.yt], [2, []]);
  w.sp.songs = all;
  const next = page({ world: w, kept: p.kept, disk: p.disk });
  await again(next);
  assert.equal(next.foot(/^Sync/).textContent, 'Sync 1 change');
});

test('a linked playlist read as empty: looked at again, and nothing is taken away unless it is ticked', async () => {
  let w = both(3), n = 0;
  w.yt.stale = () => (n++ ? null : []);
  let p = page({ world: w, kept: synced(w) });
  await again(p);
  assert.deepEqual([p.count('ytRead'), p.foot(/^Sync/), /same songs/.test(p.body())], [2, undefined, true]);
  w = both(3); w.yt.stale = () => [];
  p = page({ world: w, kept: synced(w) });
  await again(p);
  assert.ok(p.foot(/^Save without changes/));
  assert.equal(p.shown.review.model.many.length, 3);
});

test('a greyed-out song on YouTube Music isn’t taken away from Spotify', async () => {
  const w = both(3);
  w.yt.gone = [w.yt.playlists.PLa.pop().id];
  const p = page({ world: w, kept: synced(w) });
  await again(p);
  assert.match(p.body(), /same songs/);
});

test('a playlist too long to be read whole is said to be, and nothing is planned from a part of it', async () => {
  const w = both(3);
  w.yt.more = true;
  const p = page({ world: w, kept: synced(w) });
  await again(p);
  assert.match(p.body(), /too long/);
  assert.equal(p.foot(/^(Sync|Save)/), undefined);
});

// Through the person's own Spotify app, which adds a hundred songs in one question.
async function byApp(n, answer) {
  const w = world(n), api = (q) => (q.op === 'read' ? { ok: true, data: { songs: w.sp.playlists.L.map((id) => w.sp.songs.find((s) => s.id === id)), nameless: 0 } } : q.op === 'search' ? { ok: true, data: w.sp.songs.filter((s) => q.q.startsWith(s.title)) } : answer(q, w));
  const p = await toSpotify(w, { api });
  return { w, p, link: JSON.parse(p.kept.plLinks)[0], adds: p.log.filter((x) => x[0] === 'api add').map((x) => x[1]) };
}
const put = (q, w) => { w.sp.playlists.L.push(...q.tracks); return { ok: true, data: {} }; };
test('a long list through the Spotify app goes a hundred at a time, and says how far it is', async () => {
  const { w, p, adds } = await byApp(250, put);
  assert.deepEqual([adds, w.sp.playlists.L.length], [[100, 100, 50], 250]);
  assert.match(p.body(), /250 added/);
});
test('the Spotify app failing halfway: what went in counts, the rest is tried again', async () => {
  let n = 0;
  const { w, link, adds } = await byApp(250, (q, w) => (++n === 2 ? { ok: false, why: 'busy' } : put(q, w)));
  assert.deepEqual([adds, w.sp.playlists.L.length, link.mem.last.sp.length, link.mem.last.yt.length], [[100, 100], 100, 100, 100]);
});
test('no answer from the Spotify app: the playlist says what went in', async () => {
  let n = 0;
  const { w, link } = await byApp(150, (q, w) => { put(q, w); return ++n === 1 ? null : { ok: true, data: {} }; });
  assert.deepEqual([w.sp.playlists.L.length, link.mem.last.sp.length], [100, 100]);
});

test('Spotify playlists they only follow show on Home and the Playlists page, but aren’t offered for keeping the same', async () => {
  const lists = [{ id: 'M', name: 'Mine', mine: true }, { id: 'F', name: 'Followed', mine: false }];
  const p = page({ world: world(1), api: () => ({ ok: true, data: lists }) });
  let got = null;
  p.api.homeLists().then((r) => { got = r; });
  await p.time.run(() => got);
  assert.deepEqual(plain(got.lists.map((l) => l.id)), ['M', 'F']);
  p.api.open({ id: 'PLz', title: 'Another' });
  await p.time.run(() => p.shown.choice);
  p.shown.choice.ours();
  await p.time.run(() => p.foot(/^Use this/));
  assert.match(p.body(), /Mine/); assert.doesNotMatch(p.body(), /Followed/);
});
