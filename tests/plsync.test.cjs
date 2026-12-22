// Tests for ui/plsync.js, the plan for linking a YouTube Music playlist with a Spotify playlist.
// Run: node --test tests/   (made-up songs only; nothing reaches either service)
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/YTMusicDesktop/ui/plsync.js');

const y = (id, title, artist, dur, album = '') => ({ id, title, artist, dur, album });
const s = y;
const A = y('vA', 'Paper Boats', 'Demo Band', 200), A2 = s('tA', 'Paper Boats - Radio Edit', 'Demo Band, Other', 201);
const B = y('vB', 'Stone River', 'Demo Band', 180), B2 = s('tB', 'Stone River', 'Demo Band', 179);
const C = y('vC', 'Glass House (Live)', 'Other Act', 240), C2 = s('tC', 'Glass House', 'Other Act', 239);
const ids = (list) => list.map((x) => x.song.id).sort();

test('likeness: same title core, an artist in common, length within 3 s is sure; 3-20 s off is unsure', () => {
  assert.equal(P.likeness(A, A2), 'sure');
  assert.equal(P.likeness(A, { ...A2, dur: 212 }), 'unsure');
  assert.equal(P.likeness(A, { ...A2, dur: 260 }), null);
  assert.equal(P.likeness(A, { ...A2, artist: 'Someone Else' }), 'unsure'); // (same length, no artist in common)
  assert.equal(P.likeness(A, { ...A2, artist: 'Someone Else', dur: 230 }), null);
  assert.equal(P.likeness(A, { ...B2 }), null);
});

test('likeness: a guest on one side only is unsure, not sure; the version without it wins', () => {
  const from = 'From the series Arcane League of Legends';
  const solo = y('vE', `Enemy - ${from}`, 'Imagine Dragons, Arcane, League of Legends', 173);
  const jid = s('tJ', `Enemy (with JID) - ${from}`, 'Imagine Dragons, JID, Arcane, League of Legends', 173);
  assert.equal(P.likeness(solo, jid), 'unsure');
  assert.equal(P.likeness(jid, solo), 'unsure');
  assert.equal(P.likeness(jid, { ...jid, artist: 'Imagine Dragons & JID, Arcane & League of Legends' }), 'sure');
  assert.equal(P.likeness(y('v', 'Paper Boats', 'Demo Band', 200), s('t', 'Paper Boats', 'Demo Band, Other', 200)), 'sure'); // (one artist may be all that's said)
  assert.equal(P.judge(solo, [jid, s('far', solo.title, solo.artist, 185)]).song.id, 'far');
  assert.deepEqual(P.pairUp([solo], [jid]).pairs, []);
  assert.deepEqual(P.pairUp([solo], [jid], [['vE', 'tJ']]).pairs, [['vE', 'tJ']]); // (already linked stays linked)
});

test('a song already in the other playlist is not offered to be added again', () => {
  const plain = y('vF', 'Paper Boats', 'Demo Band', 200), feat = s('tF', 'Paper Boats (feat. Other)', 'Demo Band, Other', 200);
  const done = P.withTwins(P.plan({ yt: [plain], sp: [feat] }, { pairs: [], last: null }), new Map([['vF', [feat]], ['tF', [plain]]]));
  assert.deepEqual([done.steps, done.okay], [[], []]);
  assert.deepEqual(ids(done.lonely), ['tF', 'vF']);
});

test('judge: the sure twin wins over an unsure one; the same album wins among sure ones', () => {
  const far = { ...A2, id: 'far', dur: 212 }, other = { ...A2, id: 'oth', album: 'Live' }, same = { ...A2, id: 'same', album: 'Seven' };
  assert.equal(P.judge(A, [far, A2]).song.id, 'tA');
  assert.equal(P.judge({ ...A, album: 'Seven' }, [other, same]).song.id, 'same');
  assert.equal(P.judge(A, [far]).kind, 'unsure');
  assert.deepEqual(P.judge(A, []), { kind: 'none', song: null });
});

test('first sync: songs on both sides pair up; the rest are looked up; nothing is ever removed', () => {
  const p = P.plan({ yt: [A, B, C], sp: [B2] }, { pairs: [], last: null });
  assert.deepEqual(p.pairs, [['vB', 'tB']]);
  assert.equal(p.steps.length, 0);
  assert.deepEqual(p.needTwin.map((n) => [n.side, n.song.id]).sort(), [['sp', 'vA'], ['sp', 'vC']]);
  const done = P.withTwins(p, new Map([['vA', [A2]], ['vC', []]]));
  assert.deepEqual(done.steps.map((st) => [st.op, st.side, st.song.id]), [['add', 'sp', 'tA']]);
  assert.deepEqual(done.lonely.map((l) => [l.side, l.song.id]), [['yt', 'vC']]);
});

test('remember, then a later sync: added on Spotify → added on YouTube Music; lonely songs stay quiet', () => {
  let p = P.withTwins(P.plan({ yt: [A, B, C], sp: [B2] }, { pairs: [], last: null }), new Map([['vA', [A2]], ['vC', []]]));
  let mem = P.remember({ yt: [A, B, C], sp: [B2] }, p, p.steps);
  assert.deepEqual(mem.last.sp.sort(), ['tA', 'tB']);
  assert.deepEqual(mem.lonely, { yt: ['vC'], sp: [] });
  const D2 = s('tD', 'New Song', 'Demo Band', 150), D = y('vD', 'New Song', 'Demo Band', 151);
  p = P.plan({ yt: [A, B, C], sp: [A2, B2, D2] }, mem);
  assert.equal(p.steps.length, 0);
  assert.deepEqual(p.needTwin.map((n) => [n.side, n.song.id]), [['yt', 'tD']]);
  assert.deepEqual(ids(p.lonely), ['vC']); // (not looked up again)
  p = P.withTwins(p, new Map([['tD', [D]]]));
  assert.deepEqual(p.steps.map((st) => [st.op, st.side, st.song.id, st.twinOf.id]), [['add', 'yt', 'vD', 'tD']]);
  mem = P.remember({ yt: [A, B, C], sp: [A2, B2, D2] }, p, p.steps);
  assert.ok(mem.pairs.some(([a, b]) => a === 'vD' && b === 'tD'));
});

test('removed on one side since the last sync → removed on the other, and not added back', () => {
  const mem = { pairs: [['vA', 'tA'], ['vB', 'tB']], last: { yt: ['vA', 'vB'], sp: ['tA', 'tB'] }, lonely: { yt: [], sp: [] } };
  const p = P.plan({ yt: [B], sp: [A2, B2] }, mem); // (Paper Boats taken off YouTube Music)
  assert.deepEqual(p.steps.map((st) => [st.op, st.side, st.song.id]), [['remove', 'sp', 'tA']]);
  assert.equal(p.needTwin.length, 0);
  const p2 = P.plan({ yt: [A, B], sp: [B2] }, mem); // (taken off Spotify)
  assert.deepEqual(p2.steps.map((st) => [st.op, st.side, st.song.id]), [['remove', 'yt', 'vA']]);
});

test('5 or more removed on one side wait for an okay; fewer go ahead', () => {
  const songs = [1, 2, 3, 4, 5].map((n) => [y('v' + n, 'Song ' + n, 'Band', 100 + n * 10), s('t' + n, 'Song ' + n, 'Band', 100 + n * 10)]);
  const mem = { pairs: songs.map(([a, b]) => [a.id, b.id]), last: { yt: songs.map(([a]) => a.id), sp: songs.map(([, b]) => b.id) } };
  const p = P.plan({ yt: [], sp: songs.map(([, b]) => b) }, mem);
  assert.equal(p.steps.length, 0);
  assert.equal(p.okay.length, 5);
  assert.ok(p.okay.every((o) => o.why === 'manyRemoved' && o.op === 'remove' && o.side === 'sp'));
  const ok = P.plan({ yt: [], sp: songs.map(([, b]) => b) }, { ...mem, okayed: { remove: true } });
  assert.equal(ok.steps.length, 5);
  const four = P.plan({ yt: [songs[0][0]], sp: songs.map(([, b]) => b) }, mem);
  assert.equal(four.steps.length, 4);
  assert.equal(P.DELETE_GUARD, 5);
});

test('an unsure twin waits for an okay instead of being added', () => {
  const p = P.withTwins(P.plan({ yt: [A], sp: [] }, { pairs: [], last: null }), new Map([['vA', [{ ...A2, dur: 214 }]]]));
  assert.equal(p.steps.length, 0);
  assert.deepEqual(p.okay.map((o) => [o.op, o.side, o.song.id, o.why]), [['add', 'sp', 'tA', 'unsure']]);
});

test('songs on one side only are never removed for being lonely', () => {
  const mem = { pairs: [], last: { yt: ['vC'], sp: [] }, lonely: { yt: ['vC'], sp: [] } };
  const p = P.plan({ yt: [C], sp: [] }, mem);
  assert.equal(p.steps.length + p.okay.length + p.needTwin.length, 0);
  assert.deepEqual(ids(p.lonely), ['vC']);
});

test('undo reverses the steps done, last first', () => {
  const done = [{ op: 'add', side: 'sp', song: A2 }, { op: 'remove', side: 'yt', song: B }];
  assert.deepEqual(P.undoSteps(done).map((st) => [st.op, st.side, st.song.id]), [['add', 'yt', 'vB'], ['remove', 'sp', 'tA']]);
});

test('names: brackets and " - " tails are ignored; artists split on feat, &, x, commas', () => {
  assert.equal(P.coreTitle('Glass House (Live) - 2020 Remaster'), P.coreTitle('glass house'));
  assert.deepEqual(P.artistsOf('A feat. B & C x D, E'), ['a', 'b', 'c', 'd', 'e']);
  assert.equal(P.likeness(C, C2), 'sure');
});
