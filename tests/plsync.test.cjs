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

test('likeness: same title core, an artist in common, length within 3 s is sure; another length is unsure', () => {
  assert.equal(P.likeness(A, A2), 'sure');
  assert.equal(P.likeness(A, { ...A2, dur: 212 }), 'unsure');
  assert.equal(P.likeness(A, { ...A2, dur: 260 }), 'unsure'); // (a radio edit and the album's: offered with its length)
  assert.equal(P.likeness(A, { ...A2, dur: 660 }), null);
  assert.equal(P.likeness(A, { ...A2, artist: 'Someone Else' }), null); // (someone else's, however long it is)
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
  assert.deepEqual([done.steps, done.lonely], [[], []]);
  assert.deepEqual(done.okay.map((o) => [o.op, o.song.id, o.twinOf.id, o.about]), [['pair', 'vF', 'tF', 'guest']]); // (only asked whether they're the same)
  const now = { yt: [plain], sp: [feat] }, yes = P.remember(now, done, done.okay), no = P.remember(now, done, [], done.okay);
  assert.deepEqual(yes.pairs, [['vF', 'tF']]);
  assert.deepEqual([no.pairs, no.skipped], [[], { yt: ['vF'], sp: ['tF'] }]);
  for (const mem of [yes, no]) { const next = P.plan(now, mem); assert.deepEqual([next.needTwin, next.okay, next.steps], [[], [], []]); }
  assert.deepEqual(P.undoSteps(done.okay), []);
});

test('judge: the sure twin wins over an unsure one; the same album wins among sure ones', () => {
  const far = { ...A2, id: 'far', dur: 212 }, other = { ...A2, id: 'oth', album: 'Hits' }, same = { ...A2, id: 'same', album: 'Seven' };
  assert.equal(P.judge(A, [far, A2]).song.id, 'tA');
  assert.equal(P.judge({ ...A, album: 'Seven' }, [other, same]).song.id, 'same');
  assert.equal(P.judge(A, [far]).kind, 'unsure');
  assert.deepEqual(P.judge(A, []), { kind: 'none', song: null, why: '', others: [] });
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
  assert.equal(mem.rules, P.RULES);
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
  const mem = { pairs: [], last: { yt: ['vC'], sp: [] }, lonely: { yt: ['vC'], sp: [] }, rules: P.RULES };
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
  assert.equal(P.likeness(C, C2), null); // (a concert's recording isn't the song)
});

// ---------- songs that were missed or got the wrong twin in a real copy (2026-12-24) ----------
const why = (a, list) => { const j = P.judge(a, list); return [j.kind, j.song && j.song.id, j.why]; };

test('real cases: the same song under a slightly different name is sure', () => {
  const same = [
    [['Rasputin - Single Version', 'Boney M.', 265], ['Rasputin', 'Boney M.', 267]],
    [['Rock That Body', 'Black Eyed Peas', 268], ['Rock That Body', 'The Black Eyed Peas', 269]],
    [['Congratulations', 'pewdiepie, Roomie, Boyinaband', 248], ['Congratulations', 'Pewdiepie, Roomie Video Music, Boyinaband', 249]],
    [['10:35', 'Tiësto, Tate McRae', 172], ['10:35', 'Tiësto, Tate McRae', 173]],
    [['I Am From Bosnia - Take Me To America', 'Dubioza kolektiv', 118], ['I Am From Bosnia Take Me To America', 'Dubioza kolektiv', 119]],
    [['Friday (feat. Mufasa & Hypeman) - Dopamine Re-Edit', 'Riton, Nightcrawlers, Mufasa & Hypeman, Mufasa, Dopamine', 169], ['Friday (Dopamine Re-Edit) (feat. Mufasa  & Hypeman)', 'Riton, Nightcrawlers', 170]],
    [['Old Town Road (feat. Billy Ray Cyrus) - Remix', 'Lil Nas X, Billy Ray Cyrus', 157], ['Old Town Road (Remix) (feat. Billy Ray Cyrus)', 'Lil Nas X', 158]],
    [['More Than You Know', 'Axwell /\\ Ingrosso, Axwell, Sebastian Ingrosso', 203], ['More Than You Know', 'Axwell Λ Ingrosso, Sebastian Ingrosso', 203]],
    [['Enderman Rap', 'Dan Bull, Rockit Music', 198], ['Enderman Rap (feat. Dan Bull)', 'Rockit Music', 199]],
    [['Luda za tobom', 'Lepa Brena', 191], ['Луда за тобом', 'Lepa Brena', 192]],
    [['Slovenska', 'Đorđe Balašević', 291], ['Slovenska', 'Djordje Balasevic', 291]],
  ];
  for (const [a, b] of same) {
    const x = y('a', a[0], a[1], a[2]), z = y('b', b[0], b[1], b[2]);
    assert.equal(P.likeness(x, z), 'sure', a[0]);
    assert.equal(P.likeness(z, x), 'sure', a[0] + ' (the other way)');
  }
  // (One service leaves "Remix" out on the same album; anywhere else it's another recording.)
  const lit = y('a', 'Light It Up', 'Major Lazer, Nyla, Fuse ODG', 166, 'Peace Is The Mission : Extended');
  assert.equal(P.likeness(lit, y('b', 'Light It Up (feat. Nyla & Fuse ODG) [Remix]', 'Major Lazer', 167, 'Peace Is The Mission : Extended')), 'sure');
  assert.equal(P.likeness(lit, y('b', 'Light It Up (feat. Nyla & Fuse ODG) [Remix]', 'Major Lazer', 167, 'Remixes')), null);
});

test('real cases: never someone else\'s, a karaoke, live, slowed or remixed one, whatever its length', () => {
  const gotye = y('g', 'Somebody That I Used To Know', 'Gotye, Kimbra', 244, 'Making Mirrors');
  const wrong = [
    y('1', 'Somebody That I Used to Know', 'Lofi Fruits Music, Chill Fruits Music', 242), y('2', 'Somebody That I Used to Know', 'Mac Glocky', 244, 'Fantasy Covers, Vol. 5'),
    y('3', 'Somebody That I Used To Know (ARTBAT x David Guetta Mix) (feat. Gotye & Kimbra)', 'ARTBAT, David Guetta', 244), y('4', 'Somebody That I Used To Know (Live)', 'Gotye', 244),
    y('5', 'Somebody That I Used To Know', 'Gotye', 244, 'Live at the Venue'), y('6', 'Somebody That I Used To Know - slowed + reverb', 'Gotye', 244),
    y('7', 'Somebody That I Used To Know (Karaoke Version)', 'Gotye', 244), y('8', 'Somebody That I Used To Know', 'Gotye Tribute Band', 244),
    y('9', 'Somebody That I Used To Know (Tiësto Remix)', 'Gotye, Tiësto', 244), y('10', 'Somebody That I Used To Know (Instrumental)', 'Gotye, Kimbra', 244),
  ];
  assert.deepEqual(why(gotye, wrong), ['none', null, '']);
  const own = y('own', 'Somebody That I Used to Know (feat. Kimbra)', 'Gotye', 245);
  assert.deepEqual(why(gotye, [...wrong, own]), ['sure', 'own', '']);
  // Two endings of one song are two recordings, on the same album and as long.
  const ending = (id, which) => y(id, `Minecraft Vs Lego (${which} Ending)`, 'The Stupendium, Dan Bull', 220, 'Minecraft Vs Lego');
  assert.deepEqual(why(ending('d', 'Destructive'), [ending('c', 'Creative')]), ['unsure', 'c', 'take']);
  assert.deepEqual(why(ending('d', 'Destructive'), [ending('c', 'Creative'), ending('e', 'Destructive')]), ['sure', 'e', '']);
  assert.equal(P.likeness(y('a', 'Fighter - Eurovision Version', 'TALI', 179), y('b', 'Fighter (Eurovision 2024 - Luxembourg / Karaoke)', 'TALI', 180)), null);
  // Two remixes of one song are two recordings.
  assert.equal(P.likeness(y('a', 'Faded - Tiësto Remix', 'Alan Walker', 200), y('b', 'Faded (Hardwell Remix)', 'Alan Walker', 200)), null);
  assert.equal(P.likeness(y('a', 'Night Song, (Pt. 1)', 'Demo Band', 200), y('b', 'Night Song, (Pt. 2)', 'Demo Band', 200)), null);
  assert.deepEqual(why(y('a', 'Attention', 'Charlie Puth', 208), [y('k', 'Attention (Karaoke Version)', 'JMKaraoke', 207), y('p', 'Attention', 'Charles Poot', 209), y('own', 'Attention', 'Charlie Puth', 212)]), ['unsure', 'own', 'length']);
});

test('real cases: the artist\'s own one is offered when it differs, and says how', () => {
  const toca = y('t', 'Toca Toca - Radio Edit', 'Fly Project', 165);
  assert.deepEqual(why(toca, [y('x', 'Toca Toca', 'Robbe, Thomas Deil', 166), y('own', 'Toca Toca', 'Fly Project', 197)]), ['unsure', 'own', 'length']);
  const get = y('g', 'Get Out', 'Dagames', 243);
  assert.deepEqual(why(get, [y('c', 'Get Out (feat. Dagames)', 'Caleb Hyles', 242), y('own', 'Hello Neighbor Song (Get Out)', 'DAGames', 262)]), ['unsure', 'own', 'length']);
  assert.deepEqual(P.judge(get, [y('c', 'Get Out (feat. Dagames)', 'Caleb Hyles', 242), y('own', 'Hello Neighbor Song (Get Out)', 'DAGames', 262)]).others.map((o) => [o.id, o.why]), [['c', 'artist']]);
  // Its channel's video comes after any song version, and never by itself.
  const fallen = y('f', 'Fallen Kingdom', 'Captainsparklez, Tryhardninja', 250);
  const video = { ...y('v', 'CaptainSparklez - Fallen Kingdom (Official Music Video)', 'CaptainSparklez', 250), video: true };
  assert.deepEqual(why(fallen, [y('cover', 'Fallen Kingdom', 'CG5', 250), { ...video, id: 'copy', artist: 'Some Channel' }, video]), ['unsure', 'v', 'video']);
  assert.deepEqual(why(fallen, [video, y('song', 'Fallen Kingdom', 'CaptainSparklez', 251)]), ['sure', 'song', '']);
  assert.deepEqual(why(y('t', '10:35', 'Tiësto, Tate McRae', 172), [{ ...y('x', 'Tiësto - 10:35 (feat. Tate McRae) (Official Music Video)', 'Bad Bot Edd', 173), video: true }]), ['none', null, '']);
  assert.deepEqual(why(y('o', 'Obi', 'BakaPrase', 197), [{ ...y('v', 'BAKAPRASE - OBI (Official Music Video)', 'Baka Prase pesme', 198), video: true }]), ['unsure', 'v', 'video']);
  assert.deepEqual(why(y('l', 'Love Story', 'Taylor Swift', 235), [y('v', 'Love Story (Taylor’s Version)', 'Taylor Swift', 236)]), ['unsure', 'v', 'take']);
  assert.deepEqual(why(y('l', 'Небеса Европы', 'Alexander Rybak', 224), [y('v', 'Europe`s Skies', 'Alexander Rybak', 225), y('w', 'Kotik', 'Alexander Rybak', 218)]), ['unsure', 'v', 'name']);
});

test('what to look for: without "Radio Edit" and guests, then other names; a remix keeps its name', () => {
  assert.deepEqual(P.wordsFor(y('', 'Rasputin - Single Version', 'Boney M.', 1)).slice(0, 1), ['Rasputin Boney M.']);
  assert.deepEqual(P.wordsFor(y('', 'Havana (feat. Young Thug)', 'Camila Cabello, Young Thug', 1)), ['Havana Camila Cabello']);
  assert.deepEqual(P.wordsFor(y('', 'Hello Neighbor Song (Get Out)', 'DAGames', 1)).slice(0, 2), ['Hello Neighbor Song DAGames', 'Get Out DAGames']);
  assert.equal(P.wordsFor(y('', 'Old Town Road (feat. Billy Ray Cyrus) - Remix', 'Lil Nas X, Billy Ray Cyrus', 1))[0], 'Old Town Road - Remix Lil Nas X');
  assert.equal(P.wordsFor(y('', '10:35', 'Tiësto, Tate McRae', 1))[0], '10:35 Tiësto');
});

test('songs an older version found no twin for are looked for once more, then stay quiet; also when asked', () => {
  const ras = s('tR', 'Rasputin - Single Version', 'Boney M.', 265), tt = s('tT', '10:35', 'Tiësto, Tate McRae', 172), now = { yt: [B], sp: [B2, ras, tt] };
  const old = { pairs: [['vB', 'tB']], last: { yt: ['vB'], sp: ['tB', 'tR', 'tT'] }, lonely: { yt: [], sp: ['tR', 'tT'] } }; // (as 1.2 kept it)
  const p = P.plan(now, old);
  assert.deepEqual(p.needTwin.map((n) => [n.side, n.song.id]), [['yt', 'tR'], ['yt', 'tT']]);
  assert.equal(p.steps.length + p.okay.length, 0);
  const done = P.withTwins(p, new Map([['tR', [y('vR', 'Rasputin', 'Boney M.', 267)]], ['tT', [{ ...y('vT', '10:35', 'Tiësto', 180), video: true }]]]));
  assert.deepEqual(ids(done.steps), ['vR']);
  assert.deepEqual(done.okay.map((o) => [o.song.id, o.about]), [['vT', 'video']]);
  const mem = P.remember(now, done, done.steps, done.okay); // (the video wasn't wanted)
  assert.deepEqual([mem.lonely.sp, mem.skipped.sp], [[], ['tT']]);
  const next = { yt: [B, y('vR', 'Rasputin', 'Boney M.', 267)], sp: now.sp };
  assert.equal(P.plan(next, mem).needTwin.length, 0);
  assert.deepEqual(ids(P.plan(next, mem).lonely), ['tT']);
  assert.equal(P.plan(next, { ...mem, rules: 1 }).needTwin.length, 0); // (the person's own no outlives new rules)
  assert.deepEqual(P.plan(next, { ...mem, again: true }).needTwin.map((n) => n.song.id), ['tT']);
  // Found by hand: from then on they belong together, though no rule would say so.
  const byHand = { op: 'add', side: 'yt', song: y('vH', 'Something else', 'Nobody', 99), twinOf: tt };
  const later = P.remember(next, P.plan(next, mem), [byHand]);
  assert.deepEqual([later.lonely.sp, later.skipped.sp, later.pairs.some(([a, b]) => a === 'vH' && b === 'tT')], [[], [], true]);
});

const AWAY = { pairs: [['vA', 'tA'], ['vB', 'tB']], last: { yt: ['vA', 'vB'], sp: ['tA', 'tB'] }, lonely: { yt: [], sp: [] }, rules: P.RULES };
const away = (list) => list.filter((x) => x.op === 'remove').map((x) => x.song.id);

test('a playlist that shows no songs at all: nothing is taken away on the other side unless it is ticked', () => {
  for (const [now, ids] of [[{ yt: [], sp: [A2, B2] }, ['tA', 'tB']], [{ yt: [A, B], sp: [] }, ['vA', 'vB']]]) {
    const p = P.plan(now, AWAY);
    assert.deepEqual([away(p.steps), away(p.okay)], [[], ids]);
  }
  assert.deepEqual(away(P.plan({ yt: [A], sp: [A2, B2] }, AWAY).steps), ['tB']); // (one song gone is still one song gone)
});

test('a song YouTube Music greyed out is still in the playlist: it stays on Spotify, now and at the checks after', () => {
  const now = { yt: [A], sp: [A2, B2], gone: ['vB'] }, p = P.plan(now, AWAY);
  assert.deepEqual([p.steps, p.okay, p.needTwin], [[], [], []]);
  const mem = P.remember(now, p, []);
  assert.deepEqual([P.plan(now, mem).steps, P.plan(now, mem).needTwin], [[], []]);
  assert.deepEqual(P.plan({ yt: [A, B], sp: [A2, B2] }, mem).steps, []); // (it can be played again)
  assert.deepEqual(away(P.plan({ yt: [A], sp: [A2, B2] }, mem).steps), ['tB']); // (and taken out by the person)
});

test('a greyed-out song whose id isn’t known may be the one that looks taken away: asked about', () => {
  const p = P.plan({ yt: [A], sp: [A2, B2], gone: [''] }, AWAY);
  assert.deepEqual([away(p.steps), away(p.okay)], [[], ['tB']]);
});

test('another version of a song in its place, or a new id from YouTube Music: the twin isn’t taken away', () => {
  const link = { pairs: [[A.id, A2.id], [B.id, B2.id]], last: { yt: [A.id, B.id], sp: [A2.id, B2.id] }, lonely: { yt: [], sp: [] }, rules: P.RULES };
  for (const now of [{ yt: [{ ...A, id: 'vNew' }, B], sp: [A2, B2] }, { yt: [A, B], sp: [{ ...A2, id: 'tNew' }, B2] }]) {
    const p = P.withTwins(P.plan(now, link), new Map());
    assert.deepEqual([p.steps, p.okay], [[], []]);
    // …and once it's really gone, its twin goes.
    const later = { ...link, ...P.remember(now, p, []) }, gone = { yt: now.yt.filter((x) => x.id !== 'vNew'), sp: now.sp.filter((x) => x.id !== 'tNew') };
    assert.deepEqual(P.plan(gone, later).steps.map((x) => [x.op, x.song.id]), [['remove', now.yt[0].id === 'vNew' ? A2.id : A.id]]);
  }
});

test('Spotify has more entries without a name than last time: what looks taken away there waits, unticked', () => {
  const link = { pairs: [[A.id, A2.id], [B.id, B2.id]], last: { yt: [A.id, B.id], sp: [A2.id, B2.id] }, lonely: { yt: [], sp: [] }, rules: P.RULES };
  const p = P.plan({ yt: [A, B], sp: [B2], nameless: 1 }, link);
  assert.deepEqual([p.steps, p.okay.map((x) => [x.op, x.side, x.song.id, x.why])], [[], [['remove', 'yt', A.id, 'manyRemoved']]]);
  // (Files of the person's own were there last time too: they say nothing.)
  const mem = P.remember({ yt: [A, B], sp: [A2, B2], nameless: 3 }, P.plan({ yt: [A, B], sp: [A2, B2], nameless: 3 }, link), []);
  assert.deepEqual(P.plan({ yt: [A, B], sp: [B2], nameless: 3 }, mem).steps.map((x) => [x.op, x.side, x.song.id]), [['remove', 'yt', A.id]]);
});
