// Tests for backup and restore (ui/backupmodel.js). Everything here is made up: songs, words, keys and storages.
// Run: node --test tests/backup.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ui = path.join(__dirname, '../src/YTMusicDesktop/ui');
const B = require(path.join(ui, 'backupmodel.js'));

const TODAY = Date.parse('2026-12-24T12:00:00');
const day = (ago) => new Date(TODAY - ago * 86400000).toLocaleDateString('sv');
const clone = (v) => JSON.parse(JSON.stringify(v));

// ---------- made-up things ----------
const rec = (text, more = {}) => ({ id: 1, trackName: 'Paper Boats', artistName: 'Demo Band', duration: 100, plainLyrics: text, ...more });
const timing = (at, { ai = false, hand = '', checked, words = 'la la' } = {}) => ({
  at, file: `telnes timing 2\nsong: Paper Boats\nartist: Demo Band\nlength: 100.00\ntext: lrclib 1\ncheck: 9f2c1a3b\n${ai ? 'made: ai\n' : ''}${hand ? `hand: ${hand}\n` : ''}L1 1.00-1.50 2.00-${at % 7}.50`,
  r: rec(words, { mine: true }), ...(checked == null ? {} : { checked }),
});
const own = (at, text, more = {}) => ({ at, text, timed: null, r: rec(text, { yourWords: true }), ...more });
const pick = (at, k = 'amll:1') => ({ at, r: rec('picked'), k });
const song = (t, s, p, more = {}) => ({ t, a: 'Demo Band', art: 'https://lh3.googleusercontent.com/' + t.replace(/ /g, ''), ar: [{ name: 'Demo Band', browseId: 'UC1' }], s, p, ...more });
const mix = (id, ...songs) => ({ id, name: 'Mix ' + id, at: 1, songs: songs.map((x) => (typeof x === 'string' ? { src: 'yt', id: x, title: x, artist: 'Demo Band', dur: 100, art: '' } : x)) });
const link = (yt, sp, mem = {}) => ({ yt: { id: yt, name: 'Y' }, sp: { id: sp, name: 'S' }, at: 1, synced: 5, undo: { steps: [{ op: 'remove' }], mem: {} }, mem: { pairs: [['a', 'b']], last: { yt: ['a'], sp: ['b'] }, lonely: { yt: ['c'], sp: [] }, skipped: { yt: [], sp: ['d'] }, rules: 2, ...mem } });

/** Storages: lyrics by key, things by name, plain texts, days in the database, the app's files. */
function here({ lyrics = {}, things = {}, plain = {}, days = {}, pc = {} } = {}) {
  const local = { ...plain };
  for (const [k, v] of Object.entries(lyrics)) local['yl1:' + k] = JSON.stringify(v);
  for (const [k, v] of Object.entries(things)) local['telnes.' + k] = JSON.stringify(v);
  return { local, days: clone(days), pc: Object.fromEntries(Object.entries(pc).map(([k, v]) => [k, JSON.stringify(v)])) };
}
const full = () => here({
  lyrics: {
    'mytiming:demo band|paper boats': timing(1000, { checked: true }), 'mytiming:demo band|robot': timing(1001, { ai: true }), 'yourwords:demo band|mine': own(1002, 'my words\nsecond'),
    'aiwords:demo band|heard': { at: 1003, r: rec('heard', { aiWritten: true }), hint: '', language: 'English' }, 'pick|demo band|chosen': pick(1004), 'aioff:demo band|off': { at: 1005 },
    'review:demo band|paper boats': { v: 2, source: 'Your timing', score: 9, notes: ['good “quotes” 🎵'], explicit: false, at: 1006 },
    'speakers:demo band|paper boats': { at: 1007, set: { 'la la': 'Ana' } }, 'music:demo band|paper boats': { at: 1008, set: { x: true } }, 'brackets:demo band|paper boats': { at: 1009, set: { y: 'left' } },
    'hshift:demo band|chosen': { at: 1010, entry: '55', ms: -300 }, 'joined:demo band|chosen': { at: 1013, r: rec('two sources', { joined: { at: 30, cut: 4, a: 'x:w', b: 'y:w', parts: [], more: {} } }), before: '55:l' }, 'tr:english:demo band|paper boats': { t: { 'la la': 'na na' }, v: 9, at: 1011 }, 'ex:english:demo band|paper boats:ab12': { text: 'It means la.', at: 1012 },
    // (found by looking it up: not in a backup)
    'demo band|paper boats': { hit: true, at: 5, r: rec('found') }, 'amll|abc': { at: 5, r: rec('found') }, 'ai:demo band|x': { list: [], at: 5 },
  },
  things: {
    theme: 'plum', offsetMs: 120, spotifyFirst: true, eq: { on: true, gains: [1, 2] }, mainList: { key: 'yt:PL1', name: 'Čaša' }, hiddenPlaylists: ['VL1'], pinnedLists: ['l:VL2', 'm:m1'],
    mixes: [mix('m1', 'v1', 'v2', { src: 'sp', album: 'al1', title: 'Boat', artist: 'Demo Band', dur: 90, art: '', yt: '' })], covers: { PL1: { style: 'Sun', seed: 4 } }, plLinks: [link('PL1', 'SP1')],
    listHeard: { 'l:VL2': 77 }, heardAt: 99, lastSong: { id: 'zzz' }, recentSearches: ['secret wish'], homeSpotify: { at: 1, lists: [] },
    stats: { songs: { v1: song('One', 130, 4), v2: song('Two', 40, 1) }, days: { [day(1)]: { v1: [30, 1] }, [day(3)]: { v1: [50, 1], v2: [40, 1] } } },
  },
  plain: { lang: 'hr', 'lyrics.timingStep': '0.05', artistPics: '{}' },
  days: { [day(200)]: { v1: [50, 2] } },
  pc: { discord: { Enabled: true, AppId: '123456789012345678', SkipSpotify: true, Show: 'artist', Button: true }, drawing: { Mode: 'auto', Games: [{ Name: 'Game', Title: 'Game', Ignore: true }] }, uploads: [{ Track: 'Paper Boats', Artist: 'Demo Band', Album: '', Duration: 100, At: '2026-01-01T00:00:00', Id: 7, Tries: 1 }] },
});

const save = async (now, more) => B.write(B.collect(now).data, { version: '1.3.0', now: TODAY, ...more });
/** A backup of `from` restored over `to`: what's there afterwards. */
async function restore(from, to, how = 'add') {
  const file = await B.read(await save(from));
  assert.equal(file.ok, true);
  const p = B.plan(to, file, how, TODAY), env = B.memory(to);
  assert.equal(p.fits, true);
  const done = await B.applyOrUndo(p, B.undoOf(p, to), env);
  assert.equal(done.ok, true);
  const after = await env.now({ ...to.pc, ...Object.fromEntries(Object.entries(p.pc).map(([k, v]) => [k, JSON.stringify(v)])) });
  return { p, after, get: (k) => (after.local['yl1:' + k] ? JSON.parse(after.local['yl1:' + k]) : undefined), thing: (k) => (after.local['telnes.' + k] ? JSON.parse(after.local['telnes.' + k]) : undefined) };
}
const S = 'demo band|paper boats';

// ---------- round trip ----------
test('a backup restored into an empty telnes brings everything back, except a link’s memory of its last sync', async () => {
  const from = full(), { after } = await restore(from, here());
  const a = B.collect(after).data, b = B.collect(from).data;
  const old = b.things.plLinks[0];
  assert.deepEqual(a.things.plLinks, [{ ...old, synced: 0, undo: null, mem: { ...old.mem, last: null } }]);
  a.things.plLinks = b.things.plLinks;
  assert.deepEqual(a, b);
  assert.deepEqual(after.days, from.days);
});
test('covers of Spotify playlists come back too, and one made here since stays', async () => {
  const sun = { style: 'Sun', seed: 1 }, rings = { style: 'Rings', seed: 2 };
  const from = here({ things: { covers: { 'sp:road': sun, 'sp:sleep': sun, PL1: sun } } });
  assert.deepEqual((await restore(from, here())).thing('covers'), { 'sp:road': sun, 'sp:sleep': sun, PL1: sun });
  assert.deepEqual((await restore(from, here({ things: { covers: { 'sp:road': rings } } }))).thing('covers'), { 'sp:road': rings, 'sp:sleep': sun, PL1: sun });
});
test('restoring what is here already changes nothing, both ways of restoring', async () => {
  for (const how of ['add', 'back']) assert.equal((await restore(full(), full(), how)).p.changes, 0, how);
});
test('when a song was last played on a day comes back with it, also over plays that don\'t know it', async () => {
  const stats = (v1) => ({ stats: { songs: { v1: song('One', 130, 4) }, days: { [day(1)]: { v1 } } } }), at = async (from, to, how) => (await restore(here({ things: stats(from) }), here({ things: to ? stats(to) : {} }), how)).thing('stats').days[day(1)].v1;
  assert.deepEqual(await at([30, 1, 4000], null, 'back'), [30, 1, 4000]);
  assert.deepEqual(await at([30, 1, 4000], [50, 1], 'add'), [50, 1, 4000]);
  assert.deepEqual(await at([30, 1], [20, 1, 7000], 'add'), [30, 1, 7000]);
  assert.deepEqual(await at([30, 1, 4000], [20, 1, 7000], 'add'), [30, 1, 7000]);
  assert.deepEqual(await at([30, 1], [50, 2], 'add'), [50, 2]);
});
test('restoring twice is the same as once', async () => {
  const to = here({ lyrics: { ['mytiming:' + S]: timing(5, { ai: true }) }, things: { mixes: [mix('m1', 'v9')], stats: { songs: { v1: song('One', 500, 9), v7: song('Seven', 10, 0) }, days: { [day(1)]: { v1: [20, 1] } } } } });
  const once = await restore(full(), to), twice = await restore(full(), once.after);
  assert.equal(twice.p.changes, 0);
});
test('caches, the last song and searches are not in the file', async () => {
  const text = JSON.stringify({ ...JSON.parse((await save(full())).split('\n')[1]), knows: 0 });
  for (const no of ['"found"', 'amll|', 'secret wish', 'lastSong":{', 'homeSpotify":{', 'zzz']) assert.ok(!text.includes(no), no);
});
test('the first line says what it holds', async () => {
  const h = B.readHead((await save(full(), { kind: 'auto' })).split('\n')[0]);
  assert.equal(h.kind, 'auto');
  assert.equal(h.app, '1.3.0');
  const { timings, checked, words, scores, mixes, links, covers, songs, days, since } = h.counts;
  assert.deepEqual({ timings, checked, words, scores, mixes, links, covers, songs, days, since }, { timings: 3, checked: 1, words: 1, scores: 1, mixes: 1, links: 1, covers: 1, songs: 2, days: 3, since: day(200) });
});

// ---------- t-sync ----------
test('words the AI wrote and the person confirmed aren’t hidden by an unconfirmed timing or lyrics', async () => {
  const mine = { at: 5, r: rec('heard', { aiWritten: true }), checked: true };
  const r = await restore(here({ lyrics: { ['mytiming:' + S]: timing(99), ['yourwords:' + S]: own(99, 'x') } }), here({ lyrics: { ['aiwords:' + S]: mine } }));
  assert.deepEqual([r.get('aiwords:' + S), r.get('mytiming:' + S), r.get('yourwords:' + S)], [mine, undefined, undefined]);
  const both = await restore(here({ lyrics: { ['mytiming:' + S]: timing(99, { checked: true }) } }), here({ lyrics: { ['aiwords:' + S]: mine } }));
  assert.equal(both.get('mytiming:' + S).at, 99);
});
test('a t-sync song here is never overwritten by an unconfirmed timing, however new', async () => {
  const mine = timing(10, { checked: true });
  for (const how of ['add', 'back']) for (const theirs of [timing(99999), timing(99999, { ai: true }), timing(99999, { checked: false })]) {
    const r = await restore(here({ lyrics: { ['mytiming:' + S]: theirs } }), here({ lyrics: { ['mytiming:' + S]: mine } }), how);
    assert.deepEqual(r.get('mytiming:' + S), mine);
    assert.equal(r.p.said.guarded, 1);
  }
});
test('nor by an older confirmed one; a newer confirmed one does replace it', async () => {
  const mine = timing(10, { checked: true });
  for (const how of ['add', 'back']) {
    assert.deepEqual((await restore(here({ lyrics: { ['mytiming:' + S]: timing(9, { checked: true }) } }), here({ lyrics: { ['mytiming:' + S]: mine } }), how)).get('mytiming:' + S), mine);
    assert.equal((await restore(here({ lyrics: { ['mytiming:' + S]: timing(11, { checked: true }) } }), here({ lyrics: { ['mytiming:' + S]: mine } }), how)).get('mytiming:' + S).at, 11);
  }
});
test('nor hidden: a pick or lyrics from the backup, which would show instead, are not brought in', async () => {
  const mine = here({ lyrics: { ['mytiming:' + S]: timing(10, { checked: true }) } });
  for (const how of ['add', 'back']) {
    const r = await restore(here({ lyrics: { ['pick|' + S]: pick(999), ['yourwords:' + S]: own(999, 'other words'), ['aiwords:' + S]: { at: 999, r: rec('x') } } }), clone(mine), how);
    assert.equal(r.get('pick|' + S), undefined);
    assert.equal(r.get('yourwords:' + S), undefined);
    assert.equal(r.get('mytiming:' + S).checked, true);
  }
});
test('confirmed lyrics of the person’s own are kept the same way', async () => {
  const mine = own(10, 'words', { timed: [[{ t: 1, end: 2 }]], checked: true });
  for (const how of ['add', 'back']) assert.deepEqual((await restore(here({ lyrics: { ['yourwords:' + S]: own(999, 'others'), ['pick|' + S]: pick(5) } }), here({ lyrics: { ['yourwords:' + S]: mine } }), how)).get('yourwords:' + S), mine);
});
test('a confirmed timing in the backup wins over an unconfirmed one here, and shows', async () => {
  const r = await restore(here({ lyrics: { ['mytiming:' + S]: timing(10, { checked: true }) } }), here({ lyrics: { ['mytiming:' + S]: timing(999, { ai: true }), ['pick|' + S]: pick(1000) } }));
  assert.equal(r.get('mytiming:' + S).at, 10);
  assert.equal(r.get('pick|' + S), undefined);
  assert.equal(r.p.said.unpicked, 1, 'and that the lyrics chosen here give way is said before');
});
test('lyrics chosen here that stay are not said to give way', async () => {
  const r = await restore(here({ lyrics: { ['mytiming:' + S]: timing(10) } }), here({ lyrics: { ['pick|' + S]: pick(1000) } }));
  assert.equal(r.get('pick|' + S).at, 1000);
  assert.equal(r.p.said.unpicked, 0);
});
test('every pairing of a song here and in the backup: a t-sync here always stays, or gives way to a newer t-sync', async () => {
  const kinds = { 'mytiming:': [null, timing(50, { ai: true }), timing(50), timing(50, { checked: true }), timing(80, { checked: true })], 'yourwords:': [null, own(50, 'w'), own(60, 'w', { checked: true })], 'pick|': [null, pick(70)], 'aioff:': [null, { at: 65 }] };
  const all = [];
  for (const a of kinds['mytiming:']) for (const b of kinds['yourwords:']) for (const c of kinds['pick|']) for (const d of kinds['aioff:']) all.push(Object.fromEntries([['mytiming:' + S, a], ['yourwords:' + S, b], ['pick|' + S, c], ['aioff:' + S, d]].filter(([, v]) => v)));
  // What the lyrics view shows first (engine.ts): the pick, the person's lyrics, the timing.
  const shown = (l) => ['pick|', 'yourwords:', 'mytiming:'].find((k) => l[k + S]);
  let n = 0;
  for (const how of ['add', 'back']) for (const h of all) for (const t of all) {
    const now = here({ lyrics: h }), file = { data: { ...B.collect(here({ lyrics: t })).data, knows: { things: new Set(), lyrics: new Set(), pc: new Set() } } };
    const p = B.plan(now, file, how, TODAY), env = B.memory(now);
    await B.apply(p, env);
    const out = Object.fromEntries(Object.entries(env.all()).map(([k, v]) => [k.slice(4), JSON.parse(v)])), was = shown(h);
    for (const k of ['mytiming:', 'yourwords:']) {
      const e = h[k + S];
      if (!e || !e.checked) continue;
      const newest = Math.max(0, ...['mytiming:', 'yourwords:'].map((x) => (t[x + S] && t[x + S].checked ? t[x + S].at : 0)));
      if (newest >= e.at) continue;
      assert.deepEqual(out[k + S], e, JSON.stringify([how, Object.keys(h), Object.keys(t)]));
      if (was === k) assert.equal(shown(out), k, 'still what shows');
      n++;
    }
    if (how === 'add') for (const k of ['mytiming:', 'yourwords:']) if (h[k + S]) assert.ok(out[k + S], 'nothing here is lost');
  }
  assert.ok(n > 500);
});

// ---------- merging ----------
test('timings by hand win over the AI’s; of two alike the newer; what the AI made and was deleted stays deleted', async () => {
  const one = async (h, t) => (await restore(here({ lyrics: { ['mytiming:' + S]: t } }), here({ lyrics: h }))).get('mytiming:' + S);
  assert.equal((await one({ ['mytiming:' + S]: timing(99, { ai: true }) }, timing(5))).at, 5);
  assert.equal((await one({ ['mytiming:' + S]: timing(5) }, timing(99, { ai: true }))).at, 5);
  assert.equal((await one({ ['mytiming:' + S]: timing(99, { ai: true }) }, timing(5, { ai: true, hand: '1' }))).at, 5);
  assert.equal((await one({ ['mytiming:' + S]: timing(5) }, timing(6))).at, 6);
  assert.equal(await one({ ['aioff:' + S]: { at: 50 } }, timing(20, { ai: true })), undefined);
  assert.equal((await one({ ['aioff:' + S]: { at: 50 } }, timing(20))).at, 20);
});
test('scores, singers and shifts: the newer; translations: added, never replaced by “needs none”', async () => {
  const r = await restore(
    here({ lyrics: { ['review:' + S]: { v: 2, source: 'x', score: 3, notes: [], explicit: null, at: 9 }, ['speakers:' + S]: { at: 20, set: { a: 'New' } }, ['tr:english:' + S]: { t: {}, same: true, at: 99 }, 'tr:german:x|y': { t: { a: 'b' }, at: 1 } } }),
    here({ lyrics: { ['review:' + S]: { v: 2, source: 'x', score: 8, notes: [], explicit: null, at: 10 }, ['speakers:' + S]: { at: 10, set: { a: 'Old' } }, ['tr:english:' + S]: { t: { a: 'c' }, at: 1 } } }));
  assert.equal(r.get('review:' + S).score, 8);
  assert.equal(r.get('speakers:' + S).set.a, 'New');
  assert.equal(r.get('tr:english:' + S).t.a, 'c');
  assert.equal(r.get('tr:german:x|y').t.a, 'b');
});
test('settings chosen here stay, the others come from the backup; "as it was" takes them all', async () => {
  const to = () => here({ things: { theme: 'forest', bigBoth: true, pinnedLists: ['l:VL9'] }, plain: { lang: 'en' } });
  const add = await restore(full(), to());
  assert.equal(add.thing('theme'), 'forest');
  assert.equal(add.thing('offsetMs'), 120);
  assert.deepEqual(add.thing('pinnedLists'), ['l:VL9', 'l:VL2', 'm:m1']);
  assert.equal(add.after.local.lang, 'en');
  const back = await restore(full(), to(), 'back');
  assert.equal(back.thing('theme'), 'plum');
  assert.equal(back.thing('bigBoth'), undefined);
  assert.deepEqual(back.thing('pinnedLists'), ['l:VL2', 'm:m1']);
  assert.equal(back.after.local.lang, 'en'); // (chosen on each PC)
});
test('mixed playlists: missing ones and missing songs are added, nothing is taken out', async () => {
  const r = await restore(full(), here({ things: { mixes: [mix('m2', 'z'), mix('m1', 'v2', 'mine')] } }));
  assert.deepEqual(r.thing('mixes').map((m) => [m.id, m.songs.map((s) => s.id || s.title)]), [['m2', ['z']], ['m1', ['v2', 'mine', 'v1', 'Boat']]]);
  assert.equal(r.p.said.mixSongs, 2);
});
test('a playlist link here stays; one from the backup never brings its old memory, so no sync can take songs away', async () => {
  const PlSync = require(path.join(ui, 'plsync.js')), mine = link('PL1', 'OTHER');
  assert.deepEqual((await restore(full(), here({ things: { plLinks: [mine] } }))).thing('plLinks'), [mine]);
  for (const how of ['add', 'back']) {
    const got = (await restore(full(), here(), how)).thing('plLinks')[0];
    assert.equal(got.undo, null);
    // The song was taken off YouTube Music and put on Spotify again since: with the old memory it would go there too.
    const now = { yt: [], sp: [{ id: 'b', title: 'Boat', artist: 'Demo Band', album: '', dur: 90 }] };
    const away = (mem) => { const p = PlSync.plan(now, mem); return [...p.steps, ...p.okay].filter((s) => s.op === 'remove').length; };
    assert.equal(away(link('PL1', 'SP1').mem), 1);
    assert.equal(away(got.mem), 0);
  }
});
test('stats are never counted twice, and plays from another PC are added', async () => {
  const from = here({ things: { stats: { songs: { v1: song('One', 80, 3), v2: song('Two', 10, 1) }, days: { [day(5)]: { v1: [30, 1], v2: [10, 1] } } } }, days: { [day(300)]: { v1: [40, 1] } } });
  const to = here({ things: { stats: { songs: { v1: song('One', 35, 1, { art: '', ar: [{ name: 'Demo Band' }] }) }, days: { [day(0)]: { v1: [25, 1] }, [day(5)]: { v1: [10, 0] } } } } });
  const r = await restore(from, to), st = r.thing('stats');
  assert.deepEqual(st.days[day(5)], { v1: [30, 1], v2: [10, 1] });
  assert.deepEqual(st.days[day(0)], { v1: [25, 1] });
  assert.deepEqual(r.after.days, { [day(300)]: { v1: [40, 1] } });
  // (Days: 25 + 30 + 40 = 95 s and 3 plays, and the backup counted 10 s and one play outside any day.)
  assert.deepEqual([st.songs.v1.s, st.songs.v1.p], [105, 4]);
  assert.equal(st.songs.v1.art, 'https://lh3.googleusercontent.com/One');
});
test('"as it was" lets go of what was added since, but not of t-sync songs', async () => {
  const to = full();
  to.local['yl1:mytiming:demo band|new'] = JSON.stringify(timing(5000));
  to.local['yl1:mytiming:demo band|newsync'] = JSON.stringify(timing(5000, { checked: true }));
  to.local['telnes.mixes'] = JSON.stringify([mix('m1', 'v1'), mix('later', 'q')]);
  const r = await restore(full(), to, 'back');
  assert.equal(r.get('mytiming:demo band|new'), undefined);
  assert.ok(r.get('mytiming:demo band|newsync'));
  assert.deepEqual(r.thing('mixes').map((m) => m.songs.length), [3]);
  assert.equal(r.p.said.gone, 2);
});
test('"as it was" with a file from an older telnes leaves alone what that telnes did not know', async () => {
  const text = await save(here({ things: { theme: 'plum' } })), [, body] = text.split('\n'), raw = JSON.parse(body);
  raw.knows.things = ['theme'];
  const file = await reseal(raw), p = B.plan(full(), await B.read(file), 'back', TODAY);
  assert.deepEqual(Object.keys(p.local).filter((k) => k.startsWith('telnes.')), []);
});

// ---------- the file: damaged, foreign, newer, later versions ----------
async function reseal(raw, head = {}) {
  const body = JSON.stringify(raw), bytes = Buffer.from(body);
  return JSON.stringify({ telnes: 'backup', format: 1, made: '2026-12-24T00:00:00.000Z', app: '9', kind: 'hand', counts: {}, length: bytes.length, sha256: require('node:crypto').createHash('sha256').update(bytes).digest('hex'), ...head }) + '\n' + body + '\n';
}
test('a file cut short anywhere, or changed, is refused', async () => {
  const text = await save(full());
  for (let i = 0; i < 60; i++) {
    const at = Math.floor((text.length - 2) * i / 60), r = await B.read(text.slice(0, at));
    assert.equal(r.ok, false);
    assert.ok(['damaged', 'foreign'].includes(r.why));
    if (at > 30) assert.equal(r.why, 'damaged');
  }
  const body = text.indexOf('\n') + 200;
  assert.equal((await B.read(text.slice(0, body) + (text[body] === 'x' ? 'y' : 'x') + text.slice(body + 1))).why, 'damaged');
  assert.equal((await B.read(text + 'more')).why, 'damaged');
});
test('foreign files are refused', async () => {
  for (const t of ['', '\n', 'hello', '{}', '[]', 'null', '{"telnes":"theme"}\n{}', '\u0000\u0001', '<html>', '{"local":{}}', '[1,2]\n[3]']) assert.equal((await B.read(t)).why, 'foreign', t);
});
test('a file from a newer telnes is refused as such, even when the rest looks odd', async () => {
  assert.equal((await B.read(await reseal({}, { format: 2 }))).why, 'newer');
  assert.equal((await B.read('{"telnes":"backup","format":7}\nwhatever')).why, 'newer');
});
test('a right-looking file with wrong things inside: they are left out and counted, the rest is read', async () => {
  const text = await reseal({
    things: { theme: 'plum', offsetMs: 'fast', bigBoth: 'yes', mixes: 'none', eq: [1], made_later: { a: 1 }, lastSong: { id: 'x' }, covers: { a: { style: 'Sun' } } },
    lyrics: { 'mytiming:a|b': 5, 'mytiming:c|d': timing(5), 'later:c|d': { at: 1 }, 'amll|x': { at: 1 } },
    days: { yesterday: { a: [1, 1] }, '2026-01-01': { a: ['1', 1] }, '2026-01-02': { a: [1, 1] } }, plain: { lang: 'xx', other: 'z' }, pc: { discord: 'on', secrets: 'x' }, future: {},
  });
  const r = await B.read(text);
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r.data.things).sort(), ['covers', 'theme']);
  assert.deepEqual(Object.keys(r.data.lyrics), ['mytiming:c|d']);
  assert.deepEqual(Object.keys(r.data.days), ['2026-01-02']);
  assert.deepEqual([r.data.plain, r.data.pc], [{}, {}]);
  assert.equal(r.skipped, 15);
  B.plan(full(), r, 'add', TODAY); B.plan(full(), r, 'back', TODAY);
});
test('names that would reach into JavaScript itself do nothing', async () => {
  const body = '{"things":{"__proto__":{"x":1},"covers":{"__proto__":{"bad":1},"ok":{}},"stats":{"songs":{"__proto__":{"t":"x","s":1,"p":1}},"days":{}}},"lyrics":{},"days":{},"plain":{},"pc":{}}';
  const r = await B.read(await reseal(JSON.parse(body)));
  const p = B.plan(here(), r, 'add', TODAY);
  assert.equal({}.x, undefined);
  assert.equal({}.bad, undefined);
  assert.deepEqual(Object.keys(p.local), ['telnes.covers']);
});
test('a byte order mark or Windows line end at the end does no harm', async () => {
  const text = await save(full());
  assert.equal((await B.read('\uFEFF' + text)).ok, true);
  assert.equal((await B.read(text.slice(0, -1) + '\r\n')).ok, true);
  assert.equal((await B.read(text.slice(0, -1))).ok, true);
});

// ---------- secrets ----------
// (Made up, in the shapes real ones have.)
const SECRETS = {
  gemini: 'AIza' + 'Ab3-_x9Z'.repeat(5).slice(0, 35), gemini2: 'AQ.' + 'Ab8RN6x'.repeat(6), openai: 'sk-' + 'a1B2c3D4'.repeat(5), deepseek: 'sk-' + '0123456789abcdef'.repeat(2), google: 'ya29.' + 'a0Af_x'.repeat(8),
  github: 'ghp_' + 'a1B2c3D4e5'.repeat(4), jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N', bearer: 'Bearer ' + 'abcDEF123456'.repeat(3), cookie: 'SAPISID=' + 'abcDEF123456/xyz', spotify: 'sp_dc=' + 'AQBx12345678', pem: '-----BEGIN PRIVATE KEY-----',
};
test('no key, token or cookie gets into a backup, wherever it was', async () => {
  for (const [name, secret] of Object.entries(SECRETS)) {
    const now = full();
    // Under names of its own…
    for (const k of ['telnes.geminiKey', 'telnes.mistralKey', 'telnes.telnesDeKey', 'geminiKey', 'yl1:key:x', 'SAPISID', 'telnes.token', 'token']) now.local[k] = JSON.stringify(secret);
    // …and inside everything that is in a backup: as a text, as a name, and deep down.
    for (const k of Object.keys(now.local)) {
      const v = (() => { try { return JSON.parse(now.local[k]); } catch { return null; } })();
      if (!v || typeof v !== 'object') continue;
      if (Array.isArray(v)) v.push(secret, { deep: [secret], src: 'yt', id: 'q' }); else { v.extra = secret; v[secret] = 1; v.deep = { list: ['a', { b: `x ${secret} y` }] }; }
      now.local[k] = JSON.stringify(v);
    }
    for (const k of B.PC ? ['theme', 'translateTo'] : []) now.local['telnes.' + k] = JSON.stringify(secret);
    now.pc.discord = JSON.stringify({ Enabled: true, AppId: secret });
    now.days[day(201)] = { [secret]: [1, 1] };
    const text = await save(now);
    assert.ok(!text.includes(secret), name);
    assert.ok(!text.includes(JSON.stringify(secret).slice(1, -1)), name);
    assert.ok(text.includes('la la'), 'the rest is there');
    assert.ok(B.collect(now).data.things.stats.songs.v1, 'and only what held it is gone');
  }
});
test('fields named like a secret are left out whatever they hold', async () => {
  const now = full();
  for (const f of ['apiKey', 'api_key', 'accessToken', 'refresh_token', 'token', 'cookie', 'password', 'writeKey', 'Authorization', 'clientSecret']) {
    now.local['telnes.eq'] = JSON.stringify({ on: true, gains: [], [f]: '0123456789abcdef' });
    assert.ok(!(await save(now)).includes('0123456789abcdef'), f);
  }
  assert.ok((await save(now)).includes('yt:PL1'), 'the main playlist’s "key" is a playlist, not a key');
});
test('a restore takes no secret from a file either', async () => {
  const r = await B.read(await reseal({ things: { theme: SECRETS.openai, geminiKey: SECRETS.gemini }, lyrics: {}, days: {}, plain: {}, pc: {} }));
  assert.deepEqual(r.data.things, {});
});
test('lines of lyrics are no secrets, whatever they say', async () => {
  const lyrics = { ['tr:english:' + S]: { t: { 'Can you keep a secret': 'na na na na', 'My password': 'la la la la la' }, v: 9, at: 1 }, ['yourwords:' + S]: own(2, 'Sk-sk-sk-sk-sk-sk-sk-sk-sk-sk', { checked: true }) };
  const r = await restore(here({ lyrics }), here());
  for (const k of Object.keys(lyrics)) assert.deepEqual(r.get(k), lyrics[k]);
});
test('something here that looks like a key is left out of the file, but isn’t missing here', async () => {
  const mine = own(9, 'la ' + SECRETS.openai, { checked: true });
  const to = here({ lyrics: { ['yourwords:' + S]: mine }, things: { mixes: [{ ...mix('m1', 'v1'), name: SECRETS.github }] } });
  assert.ok(!(await save(to)).includes(SECRETS.openai));
  const r = await restore(here({ lyrics: { ['yourwords:' + S]: own(99, 'other') }, things: { mixes: [mix('m1', 'v2')] } }), to);
  assert.deepEqual(r.get('yourwords:' + S), mine);
  assert.equal(r.thing('mixes')[0].name, SECRETS.github);
});
test('something here in a shape this telnes doesn’t know is left alone, not taken for missing', async () => {
  const to = here({ things: { theme: { from: 'a newer telnes' }, mixes: { v: 2 }, stats: { v: 2 } }, lyrics: { ['mytiming:' + S]: { v: 3 } } });
  const r = await restore(full(), to);
  for (const k of Object.keys(to.local)) assert.equal(r.after.local[k], to.local[k], k);
  // (Text that can't be read by anyone is.)
  const broken = here(); broken.local['telnes.mixes'] = '[{"id":'; broken.local['telnes.theme'] = 'null';
  const b = await restore(full(), broken);
  assert.equal(b.thing('mixes')[0].id, 'm1');
  assert.equal(b.thing('theme'), 'plum');
});
test('a cover’s address is no secret, whatever letters it has', () => {
  assert.equal(B.looksSecret('https://lh3.googleusercontent.com/abc-sk_' + 'a1B2c3D4'.repeat(6) + '=w60-h60'), false);
  assert.equal(B.looksSecret('https://example.com/x?access_token=abcdef0123456789'), true);
});

// ---------- everything stored is named ----------
test('everything the interface stores is named in backupmodel.js: in the backup, or left out with a reason', () => {
  const files = fs.readdirSync(ui).filter((f) => f.endsWith('.js') && !/^(?:backup|restore|lang-hr|move)/.test(f)).map((f) => [f, fs.readFileSync(path.join(ui, f), 'utf8')]);
  const known = (box, k) => { const v = Object.hasOwn(box, k) ? box[k] : undefined; return typeof v === 'string' || v instanceof RegExp || !!(v && typeof v.out === 'string' && v.out); };
  let n = 0;
  const say = (f, k, box) => { n++; assert.ok(known(box, k), `${f} stores "${k}": name it in THINGS (or PLAIN) in ui/backupmodel.js, as part of the backup or as { out: 'why not' }`); };
  for (const [f, code] of files) {
    for (const m of code.matchAll(/\bstored?\(\s*'([^']+)'/g)) say(f, m[1], B.THINGS);
    // (A name kept in a constant: `const KEY = 'mixes'` and then store(KEY, …).)
    for (const m of code.matchAll(/\bstored?\(\s*([A-Z_]+)\b/g)) {
      const named = new RegExp(`\\b${m[1]} = '([^']+)'`).exec(code);
      assert.ok(named, `${f}: what is ${m[1]}?`);
      say(f, named[1], B.THINGS);
    }
    for (const m of code.matchAll(/\bstored?\(\s*([^'A-Z\s)][^,)]*)/g)) assert.ok(/^key\b/.test(m[1]) && f === 'app.js', `${f}: store(${m[1]}): the test can't tell its name`);
    for (const m of code.matchAll(/localStorage\.(?:get|set)Item\(\s*('([^']+)'|[A-Za-z_]+)/g)) {
      const name = m[2] || (new RegExp(`\\b${m[1]} = '([^']+)'`).exec(code) || [])[1] || m[1];
      if (name === 'telnes.' || name === 'localStorage' || /yl1/.test(name)) continue; // (app.js's own store and stored; reading the lyrics store)
      if (name.startsWith('telnes.')) say(f, name.slice(7), B.THINGS); else say(f, name, B.PLAIN);
    }
    // Databases: named in the map at the top of backupmodel.js.
    const map = fs.readFileSync(path.join(ui, 'backupmodel.js'), 'utf8').split('const BackupModel')[0];
    for (const m of code.matchAll(/'(telnes-[a-z]+)'/g)) if (/indexedDB/.test(code)) assert.ok(map.includes(m[1]), `${f}: the database ${m[1]} is not in the map`);
  }
  assert.ok(n > 100, 'it did look');
});
test('every kind of entry in the lyrics store is named too', () => {
  // (Ids of lyrics found, not names they're stored under.)
  const IDS = new Set(['raw:', 'mine:', 'amll:', 'betterlyrics:', 'lrcred:', 'unison:']);
  const dir = path.join(__dirname, '../lyrics/src'), seen = new Set();
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.ts'))) {
    const code = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of code.matchAll(/'([a-z0-9]+[:|])' \+/g)) { if (IDS.has(m[1])) continue; seen.add(m[1]); assert.ok(Object.hasOwn(B.LYRICS, m[1]), `lyrics/src/${f} stores "${m[1]}…": name it in LYRICS in ui/backupmodel.js`); }
    for (const m of code.matchAll(/localStorage\.setItem\('([^']+)'/g)) assert.ok(Object.hasOwn(B.PLAIN, m[1]), m[1]);
  }
  for (const k of ['mytiming:', 'yourwords:', 'pick|', 'tr:', 'review:', 'hshift:', 'joined:', 'amll|']) assert.ok(seen.has(k), k);
});
test('every file the app keeps is in the map', () => {
  const dir = path.join(__dirname, '../src/YTMusicDesktop'), map = fs.readFileSync(path.join(ui, 'backupmodel.js'), 'utf8').split('const BackupModel')[0];
  const loose = { 'elevenlabs.key': 'deleted at the start' };
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.cs'))) {
    for (const m of fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/Path\.Combine\((?:dataDir|DataDir\(\)), "([\w. -]+)"\)/g)) {
      const name = m[1];
      if (loose[name]) continue;
      assert.ok(map.includes(name) || (/-off$/.test(name) && map.includes('*-off')), `${f}: ${name} is not in the map in ui/backupmodel.js`);
    }
  }
});

// ---------- a crash half way ----------
/** Storages that stop taking anything at the nth change, for good or once (a full disk, a crash). */
function breaking(now, at, { heals = true } = {}) {
  const real = B.memory(now);
  let n = 0, broken = false;
  const step = () => { if (broken && heals) return; if (++n === at || (broken && !heals)) { broken = true; throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); } };
  return { env: { ...real, set: (k, v) => { step(); real.set(k, v); }, remove: (k) => { step(); real.remove(k); }, writeDays: async (d) => { step(); await real.writeDays(d); } }, real, get steps() { return n; } };
}
const other = () => here({
  lyrics: { ['mytiming:' + S]: timing(3, { ai: true }), ['pick|' + S]: pick(4), ['review:demo band|z']: { v: 2, source: 'x', score: 1, notes: [], explicit: null, at: 1 }, 'demo band|q': { at: 1, hit: true, r: rec('cached') } },
  things: { theme: 'ember', mixes: [mix('m7', 'k')], stats: { songs: { v9: song('Nine', 20, 1) }, days: { [day(2)]: { v9: [20, 1] } } } }, days: { [day(150)]: { v9: [3, 0] } }, plain: { lang: 'en' },
});
test('a restore that fails at any step leaves exactly the old state', async () => {
  const file = await B.read(await save(full()));
  for (const how of ['add', 'back']) {
    const p = B.plan(other(), file, how, TODAY), undo = B.undoOf(p, other());
    const total = breaking(other(), -1); await B.apply(p, total.env);
    assert.ok(total.steps > 20);
    for (let at = 1; at <= total.steps; at++) {
      const b = breaking(other(), at), done = await B.applyOrUndo(p, undo, b.env), after = await b.real.now();
      assert.deepEqual([done.ok, done.undone], [false, true]);
      assert.deepEqual([after.local, after.days], [other().local, other().days], `${how}, step ${at}`);
    }
  }
});
test('telnes stopped at any step: the undo kept beside it brings the old state back at the next start', async () => {
  const file = await B.read(await save(full()));
  const p = B.plan(other(), file, 'back', TODAY), kept = JSON.parse(JSON.stringify(B.undoOf(p, other())));
  const total = breaking(other(), -1); await B.apply(p, total.env);
  for (let at = 1; at <= total.steps + 1; at++) {
    const b = breaking(other(), at, { heals: false });
    await B.apply(p, b.env).catch(() => {}); // (the program is gone here: nothing else runs)
    await B.apply(kept, b.real); // (the next start)
    await B.apply(kept, b.real); // (and even if that start was cut short after it)
    const after = await b.real.now();
    assert.deepEqual([after.local, after.days], [other().local, other().days], `step ${at}`);
  }
});
test('a value that did not stick is noticed', async () => {
  const file = await B.read(await save(full())), p = B.plan(here(), file, 'add', TODAY), env = B.memory(here()), set = env.set;
  env.set = (k, v) => { if (!k.includes('theme')) set(k, v); };
  assert.equal((await B.applyOrUndo(p, B.undoOf(p, here()), env)).ok, false);
  assert.deepEqual(env.all(), {});
});

// ---------- huge ----------
const big = (n, size = 1500) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`mytiming:demo band|song ${i}`, timing(i + 1, { words: ('word' + i + ' ').repeat(size / 8) })]));
test('a large backup is quick to write, read and plan', async () => {
  const now = here({ lyrics: big(2000) }), t0 = Date.now();
  now.days = Object.fromEntries(Array.from({ length: 1500 }, (_, i) => [day(100 + i), Object.fromEntries(Array.from({ length: 60 }, (_, k) => ['video' + k, [100.5, 1]]))]));
  const text = await save(now), file = await B.read(text), p = B.plan(here(), file, 'add', TODAY);
  assert.ok(text.length > 4e6);
  assert.equal(Object.keys(p.days).length, 1500);
  assert.ok(Date.now() - t0 < 15000, `${Date.now() - t0} ms`);
});
test('when it doesn’t fit, looked-up lyrics make room, longest not played first; work never does', () => {
  const all = { 'yl1:a|old': JSON.stringify({ at: 1, x: 'x'.repeat(400) }), 'yl1:a|new': JSON.stringify({ at: 9, x: 'x'.repeat(400) }), 'yl1:mytiming:a|b': JSON.stringify({ at: 0, x: 'x'.repeat(400) }) };
  const changes = { 'telnes.mixes': 'y'.repeat(300) };
  assert.equal(B.makeRoom(all, changes, 1400), true);
  assert.deepEqual(Object.keys(changes), ['telnes.mixes', 'yl1:a|old']);
  assert.equal(B.makeRoom(all, { 'telnes.mixes': 'y'.repeat(3000) }, 1400), false);
});
test('a backup too big for the storage is said so by the plan', async () => {
  const file = await B.read(await save(here({ lyrics: big(3600) })));
  assert.equal(B.plan(here(), file, 'add', TODAY).fits, false);
});

// ---------- the copies telnes makes itself ----------
const copyOf = (name, ago, kind = 'auto', timings = 100) => ({ name, head: { telnes: 'backup', format: 1, kind, made: new Date(TODAY - ago * 86400000).toISOString(), counts: { timings } } });
test('one copy a week', () => {
  assert.equal(B.due([], TODAY), true);
  assert.equal(B.due([copyOf('a', 6)], TODAY), false);
  assert.equal(B.due([copyOf('a', 7), copyOf('b', 0, 'before')], TODAY), true);
  assert.equal(B.due([copyOf('a', -400)], TODAY), true, 'made with the clock set wrong');
  assert.equal(B.due([copyOf('a', -400), copyOf('b', 0)], TODAY), false, 'and not again every few hours after that');
  assert.equal(B.due([copyOf('a', -400), copyOf('b', 7)], TODAY), true);
});
test('the last five stay and the oldest goes; copies from before a restore are counted apart', () => {
  const list = [0, 7, 14, 21, 28, 35, 42].map((d) => copyOf('a' + d, d, 'auto', 100 - d));
  assert.deepEqual(B.toDrop(list), ['a35', 'a42']);
  assert.deepEqual(B.toDrop([...list.slice(0, 5), ...[1, 2, 3, 4].map((d) => copyOf('b' + d, d, 'before', 1))]), ['b4']);
  assert.deepEqual(B.toDrop([...list.slice(0, 5), { name: 'broken', head: null }, copyOf('h', 900, 'hand')]), []);
});
test('copies of an emptied telnes never push out the fullest one', () => {
  assert.deepEqual(B.toDrop([...[0, 7, 14, 21, 28, 35].map((d) => copyOf('empty' + d, d, 'auto', 0)), copyOf('good', 42, 'auto', 300)]), ['empty35']);
});
test('songs removed from Home are in the backup: both ways of restoring bring them, none of them twice', async () => {
  const s = (id) => ({ id, title: id, artist: 'Demo Band', art: '' }), from = here({ things: { homeRemoved: [s('a'), s('b')] } }), to = () => here({ things: { homeRemoved: [s('c'), s('a')] } });
  assert.deepEqual((await restore(from, here())).thing('homeRemoved'), [s('a'), s('b')]);
  assert.deepEqual((await restore(from, to())).thing('homeRemoved'), [s('c'), s('a'), s('b')]);
  assert.deepEqual((await restore(from, to(), 'back')).thing('homeRemoved'), [s('a'), s('b')]);
});
