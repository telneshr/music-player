const test = require('node:test');
const assert = require('node:assert');
const { choose, again, further } = require('../src/YTMusicDesktop/ui/ownpicks.js');
const NewSongs = require('../src/YTMusicDesktop/ui/newsongs.js');

const song = (id, artist, more = {}) => ({ id, title: 'T' + id, artist, plays: 4, late: 0, skips: 0, last: 10, ...more });
const many = Array.from({ length: 20 }, (_, i) => song('s' + i, 'Artist ' + i));
const ids = (l) => l.map((x) => x.id);

test('the same all day, another list the next day', () => {
  assert.deepEqual(ids(choose(many, '2026-12-23', 8)), ids(choose([...many].reverse(), '2026-12-23', 8)));
  assert.notDeepEqual(ids(choose(many, '2026-12-23', 8)), ids(choose(many, '2026-12-24', 8)));
});

test('at most two songs by one artist', () => {
  const list = choose([...many.slice(0, 6), ...Array.from({ length: 10 }, (_, i) => song('f' + i, 'Favourite', { plays: 50 }))], 'd', 8);
  assert.equal(list.filter((x) => x.artist === 'Favourite').length, 2);
});

test('songs skipped more than played stay out, on every day', () => {
  for (let d = 0; d < 30; d++) assert.ok(!ids(choose([...many, song('bad', 'Artist 1', { plays: 1, skips: 2 })], 'd' + d, 20)).includes('bad'));
});

test('one heard today waits behind the same song after a rest', () => {
  for (let d = 0; d < 30; d++) {
    const list = ids(choose([...many.slice(0, 6), song('today', 'A', { last: 0 }), song('rested', 'B', { last: 40 })], 'd' + d, 20));
    assert.ok(list.indexOf('rested') < list.indexOf('today'));
  }
});

test('says why, and only what is true today', () => {
  const list = choose([...Array.from({ length: 30 }, (_, i) => song('m' + i, 'Artist ' + i, { plays: 6, late: 3, last: 5 })),
    song('a', 'A', { last: 40, plays: 30 }), song('b', 'B', { plays: 9, late: 9, last: 3 }), song('c', 'C', { plays: 35, late: 1, last: 13 }),
    song('d', 'D', { plays: 12, late: 9, last: 0, played: 12 }), song('e', 'E', { plays: 4, late: 2, last: 0, played: 1 }), song('f', 'F', { late: 1, last: 0, played: 0 }),
    song('g', 'G', { last: 5, played: 999 })], 'd', 60);
  const why = (id) => list.find((x) => x.id === id).why;
  assert.equal(why('a'), 'Not played for 5 weeks');
  assert.equal(why('b'), 'You play this a lot');
  assert.equal(why('c'), 'You used to play this a lot');
  assert.equal(why('d'), 'Last played 12 days ago'); // (often this month, but not this week; only begun today)
  assert.equal(why('e'), 'Played yesterday');
  assert.equal(why('f'), 'Played today');
  assert.equal(why('g'), 'You played this before');
  assert.equal(why('m1'), 'Last played 5 days ago');
});

test('a song listened to never says it is there because of its artist, and says how long ago it was played', () => {
  // As they were in the stats: played four times, by artists played more; "Because you play Pitbull" stood on them.
  const heard = [song('fire', 'Pitbull, John Ryan', { title: 'Fireball (feat. John Ryan)', late: 4, last: 10, played: 11, secs: 700 }),
    song('ti', 'David Guetta', { title: 'Titanium (feat. Sia)', late: 4, last: 6, played: 6, secs: 800 })];
  const said = (more) => choose([...many, ...heard.map((x) => ({ ...x, ...more }))], 'd', 40).filter((x) => ['fire', 'ti'].includes(x.id)).map((x) => x.why).sort();
  assert.deepEqual(said({}), ['Last played 11 days ago', 'Last played 6 days ago']);
  assert.deepEqual(said({ late: 0, last: 24, played: 41 }), ['Not played for 5 weeks', 'Not played for 5 weeks']);
  assert.deepEqual(said({ late: 0, last: 5, played: 41 }), ['Not played for 5 weeks', 'Not played for 5 weeks']); // (begun since, not played)
  assert.deepEqual(said({ late: 0, last: 95, played: 95 }), ['Not played for 3 months', 'Not played for 3 months']);
  // Played before the days the stats still have: when isn't known, but it was listened to. Twice is enough then.
  assert.deepEqual(said({ late: 0, last: 999, played: 999, plays: 2, secs: 400 }), ['Not played for a while', 'Not played for a while']);
});

test('"a lot" goes by how much the person listens', () => {
  const heavy = Array.from({ length: 40 }, (_, i) => song('h' + i, 'Heavy ' + i, { plays: 40 - i, late: 40 - i, last: 1 }));
  const lots = (songs) => choose(songs, 'd', 60).filter((x) => x.why === 'You play this a lot').map((x) => x.late);
  assert.equal(Math.min(...lots(heavy)), 15);
  assert.equal(Math.min(...lots(heavy.map((x) => ({ ...x, late: Math.ceil(x.late / 8), plays: 5 })))), 5);
  // The same song says the same as a cover, further along and in "Listen again".
  const covers = choose(heavy, 'd', 10), row = again(heavy, 'd', 'mix', covers);
  [...row, ...further(heavy, 'd', 'mix', covers, row, 40)].forEach((x) => assert.equal(x.why === 'You play this a lot', x.late >= 15, x.id));
});

test('"a lot" is on many days, not many times on a few of them', () => {
  const heavy = Array.from({ length: 40 }, (_, i) => song('h' + i, 'Heavy ' + i, { plays: 40, late: 20, on: 3 + i % 8, last: 1 }));
  const list = choose(heavy, 'd', 60);
  assert.equal(list.length, 40);
  list.forEach((x) => assert.equal(x.why, x.on >= 7 ? 'You play this a lot' : 'Played yesterday'));
});

test('songs hardly played, only begun or left early each time stay out; a shorter row is fine', () => {
  const weak = [song('never', 'Artist 1', { plays: 0 }), song('once', 'Artist 1', { plays: 1, late: 1 }), song('twice', 'Artist 2', { plays: 2, late: 2 }), song('left', 'Artist 3', { plays: 5, late: 5, secs: 160 })];
  const list = choose([...many, ...weak], 'd', 40);
  assert.deepEqual(ids(list).sort(), ids(many).sort());
  assert.ok(ids(choose([...many, song('heard', 'X', { plays: 5, secs: 700 })], 'd', 40)).includes('heard'));
  assert.ok(ids(choose([...many, song('through', 'Y', { plays: 2, secs: 480 })], 'd', 40)).includes('through')); // (twice, to the end)
  assert.ok(!ids(choose([...many, song('through', 'Y', { plays: 1, secs: 480 })], 'd', 40)).includes('through'));
  assert.deepEqual(choose(many.slice(0, 4), 'd', 8), []);
  assert.deepEqual(choose([], 'd', 8), []);
});

// ---------- how many are played now, and how many weren't for a while ----------
const isAway = (x) => /^Not played for /.test(x.why);
const now = Array.from({ length: 40 }, (_, i) => song('n' + i, 'Now ' + i, { plays: 60 - i, late: 20, last: 1 + i % 9 }));
const gone = Array.from({ length: 40 }, (_, i) => song('o' + i, 'Gone ' + i, { plays: 3 + i % 6, last: 21 + i * 3 }));
const days = Array.from({ length: 30 }, (_, i) => 'day ' + i);
const olds = (list, n) => list.slice(0, n).filter(isAway).length;
const whole = (list, n) => {
  assert.equal(list.length, n);
  assert.equal(new Set(ids(list)).size, n, 'no song twice');
};

test('every start of the row has its share, on every day, for each choice', () => {
  // How many of the first 4, 5 and 8 weren't played for a while.
  const share = { now: [1, 1, 1], mix: [2, 2, 3], old: [3, 3, 5] };
  for (const [mix, want] of Object.entries(share)) {
    for (const d of days) {
      const list = choose([...now, ...gone], d, 10, mix);
      whole(list, 10);
      assert.deepEqual([4, 5, 8].map((n) => olds(list, n)), want, `${mix}, ${d}`);
      list.forEach((x) => assert.equal(isAway(x), x.id[0] === 'o'));
    }
  }
});

test('the usual mix: chosen when nothing is, a song played now first, never two old ones together', () => {
  for (const d of days) {
    const list = choose([...now, ...gone], d, 10);
    assert.deepEqual(ids(list), ids(choose([...now, ...gone], d, 10, 'mix')));
    assert.deepEqual(ids(list), ids(choose([...now, ...gone], d, 10, 'something else')));
    assert.ok(!isAway(list[0]));
    list.forEach((x, i) => assert.ok(!i || !isAway(x) || !isAway(list[i - 1])));
  }
});

test('with new songs between them, the first eight still have old ones', () => {
  const fresh = ['w', 'x', 'y', 'z'].map((id) => ({ id, why: 'Similar to Demo' }));
  const want = { now: 1, mix: 2, old: 3 };
  for (const mix of Object.keys(want)) for (const d of days) assert.equal(olds(NewSongs.mix(choose([...now, ...gone], d, 10, mix), fresh), 8), want[mix]);
});

test('too few of one kind: the other fills in, with no holes and no song twice', () => {
  for (const mix of ['now', 'mix', 'old']) {
    for (const d of days) {
      whole(choose(now, d, 10, mix), 10);
      whole(choose(gone, d, 10, mix), 10);
      const one = choose([...now, gone[0]], d, 10, mix);
      whole(one, 10);
      assert.equal(olds(one, 10), 1);
      whole(choose([now[0], ...gone], d, 10, mix), 10);
      whole(choose([...now.slice(0, 3), ...gone.slice(0, 3)], d, 10, mix), 6); // (all there is)
    }
  }
  assert.deepEqual(choose([...now.slice(0, 2), ...gone.slice(0, 2)], 'd', 10, 'mix'), []);
});

test('at most two songs by one artist, counted over both kinds', () => {
  const both = Array.from({ length: 6 }, (_, i) => song('f' + i, 'Favourite', { plays: 90, last: i % 2 ? 2 : 50 }));
  for (const mix of ['now', 'mix', 'old']) for (const d of days) assert.ok(choose([...now, ...gone, ...both], d, 10, mix).filter((x) => x.artist === 'Favourite').length <= 2);
});

test('the old ones change from day to day; those played only twice come in when there are few others', () => {
  const seen = new Set(days.flatMap((d) => ids(choose([...now, ...gone], d, 10).filter(isAway))));
  assert.ok(seen.size >= 15, `${seen.size} different ones in 30 days`);
  const twice = Array.from({ length: 5 }, (_, i) => song('t' + i, 'Twice ' + i, { plays: 2, last: 60 }));
  for (const d of days) {
    assert.ok(!ids(choose([...now, ...gone, ...twice], d, 10)).some((id) => id[0] === 't'));
    const thin = choose([...now, gone[0], ...twice], d, 10).filter(isAway);
    assert.equal(thin.length, 4); // (places 2, 4, 7 and 10)
    assert.equal(thin[0].id, 'o0');
  }
  // Heard three weeks ago today counts; a day less doesn't.
  const why = (last) => choose([...now.slice(0, 5), song('edge', 'Edge', { last })], 'd', 10).find((x) => x.id === 'edge').why;
  assert.equal(why(21), 'Not played for 3 weeks');
  assert.equal(why(20), 'Last played 20 days ago');
});

// ---------- the row "Listen again" ----------

test('"Listen again": a whole row, none of it standing as covers, in the mix chosen', () => {
  const olds8 = { now: 1, mix: 3, old: 5 };
  for (const mix of ['now', 'mix', 'old']) {
    for (const d of days) {
      const covers = choose([...now, ...gone], d, 10, mix), row = again([...now, ...gone], d, mix, covers);
      whole(row, 20);
      assert.ok(!row.some((x) => ids(covers).includes(x.id)));
      assert.equal(olds(row, 8), olds8[mix]);
      assert.deepEqual(ids(row), ids(again([...gone, ...now], d, mix, covers)), 'the same all day');
    }
  }
});

test('"Listen again": songs by one artist stand apart', () => {
  const loved = ['Favourite', 'Second'].flatMap((a) => Array.from({ length: 3 }, (_, i) => song(a + i, a, { plays: 60 - i * 25, late: 5, last: 5 })));
  for (const mix of ['now', 'mix', 'old']) {
    for (const d of days) {
      const row = again([...now, ...gone, ...loved], d, mix, []);
      for (const a of ['Favourite', 'Second']) {
        const at = row.map((x, i) => (x.artist === a ? i : -1)).filter((i) => i >= 0);
        at.slice(1).forEach((x, i) => assert.ok(x - at[i] > 4, `${mix} ${d} ${a}: ${at}`));
      }
    }
  }
});

test('"Listen again": songs from Spotify and YouTube Music alike', () => {
  const both = now.map((x, i) => (i % 2 ? { ...x, id: 'sp:' + x.id } : x));
  const kinds = again(both, 'd', 'mix', []).map((x) => x.id.startsWith('sp:'));
  assert.ok(kinds.includes(true) && kinds.includes(false));
});

test('"Listen again": too little for a whole row gives nothing, never a short one', () => {
  for (let n = 0; n <= 40; n++) {
    const songs = now.slice(0, n), covers = choose(songs, 'd', 10, 'mix'), row = again(songs, 'd', 'mix', covers);
    assert.ok(!row.length || row.length >= 12, `${n} songs gave ${row.length}`);
    assert.equal(row.length > 0, n >= 22, `${n} songs`);
  }
  // Many songs by few artists: not a row of one artist.
  assert.deepEqual(again(Array.from({ length: 60 }, (_, i) => song('f' + i, 'One of ' + i % 3)), 'd', 'mix', []), []);
});

test('"Listen again": nothing that was only begun or is mostly skipped', () => {
  const odd = [song('begun', 'Now 1', { plays: 0 }), song('skipped', 'Now 2', { plays: 2, skips: 5 })];
  for (const d of days) assert.ok(!again([...now.slice(0, 14), ...odd], d, 'mix', []).some((x) => ['begun', 'skipped'].includes(x.id)));
});

// ---------- the covers further along ----------

test('further along: the covers in sight first, then others, the row\'s last, none twice', () => {
  for (const mix of ['now', 'mix', 'old']) {
    for (const d of days) {
      const songs = [...now, ...gone], covers = choose(songs, d, 10, mix), row = again(songs, d, mix, covers);
      const list = further(songs, d, mix, covers, row, 40);
      whole(list, 40);
      assert.deepEqual(ids(list.slice(0, 10)), ids(covers));
      assert.ok(!list.slice(0, 40 - row.length).some((x) => ids(row).includes(x.id)));
      assert.deepEqual(ids(list), ids(further([...gone, ...now], d, mix, covers, row, 40)), 'the same all day');
    }
  }
});

test('further along: with few songs it just ends', () => {
  const covers = choose(many.slice(0, 8), 'd', 10);
  assert.deepEqual(ids(further(many.slice(0, 8), 'd', 'mix', covers, [], 40)), ids(covers));
  assert.deepEqual(further(many.slice(0, 3), 'd', 'mix', [], [], 40), []);
});
