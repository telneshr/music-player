// Tests for ui/plreview.js: what the person chose in the review of a playlist link, as steps.
// Run: node --test tests/   (made-up songs only)
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/YTMusicDesktop/ui/plsync.js');
const R = require('../src/YTMusicDesktop/ui/plreview.js');

const song = (id, title, artist, dur, more = {}) => ({ id, title, artist, dur, album: '', ...more });
const sp = [song('t1', 'Paper Boats', 'Demo Band', 200), song('t2', 'Stone River', 'Demo Band', 180), song('t3', 'Nowhere', 'Quiet Act', 150), song('t4', 'Known One', 'Demo Band', 120)];
const v4 = song('v4', 'Known One', 'Demo Band', 121);
const model = () => {
  const p = P.plan({ yt: [v4], sp }, { pairs: [], last: null });
  const plan = P.withTwins(p, new Map([['t1', [song('v1', 'Paper Boats', 'Demo Band', 201)]],
    ['t2', [song('v2', 'Stone River', 'Demo Band', 230), song('v2b', 'Stone River', 'Demo Band', 181, { video: true })]], ['t3', []]]));
  return { plan, m: R.build(plan) };
};

test('review: ready, to look at and missing ones, and the count on top', () => {
  const { m } = model();
  assert.deepEqual([m.ready.length, m.review.length, m.missing.length, m.both], [1, 1, 1, 1]);
  assert.deepEqual(m.review[0].options.map((o) => [o.id, o.why]), [['v2b', 'video'], ['v2', 'length']]);
  assert.deepEqual(R.counts(m, 2), { ready: 1, total: 5, open: 1, missing: 1, both: 1, failed: 2 });
  assert.deepEqual(R.steps(m).chosen.map((s) => s.song.id), ['v1']); // (nothing unsure goes in by itself)
  assert.deepEqual(R.steps(m).declined, []); // (one not looked at is asked about next time)
});

test('review: a pick, a skip and one found by hand', () => {
  const { m, plan } = model(), [r] = m.review, [none] = m.missing;
  r.pick = r.options[1];
  none.pick = song('v9', 'Something else', 'Who', 99);
  const { chosen } = R.steps(m);
  assert.deepEqual(chosen.map((s) => [s.op, s.side, s.song.id, s.twinOf.id]), [['add', 'yt', 'v1', 't1'], ['add', 'yt', 'v2', 't2'], ['add', 'yt', 'v9', 't3']]);
  assert.equal(R.counts(m).ready, 3);
  assert.deepEqual([R.taken(m, r, 'v9'), R.taken(m, none, 'v1'), R.taken(m, r, 'v4'), R.taken(m, r, 'v2')], ['chosen', 'chosen', 'there', '']);
  const mem = P.remember({ yt: [v4], sp }, plan, chosen);
  assert.deepEqual([mem.lonely.sp, mem.skipped.sp, mem.pairs.length], [[], [], 4]);
  r.pick = null; r.no = true;
  assert.deepEqual(R.steps(m).declined.map((d) => d.twinOf.id), ['t2']);
  assert.deepEqual(P.remember({ yt: [v4], sp }, plan, R.steps(m).chosen, R.steps(m).declined).skipped.sp, ['t2']);
});

test('review: two that are in both playlists already are only linked, never added', () => {
  const yt = [song('a', 'Glass House', 'Other Act', 240)], there = [song('b', 'Glass House', 'Other Act', 290)];
  const plan = P.withTwins(P.plan({ yt, sp: there }, { pairs: [], last: null }), new Map()), m = R.build(plan);
  assert.deepEqual([m.review.length, m.missing.length], [1, 0]);
  m.review[0].pick = m.review[0].options[0];
  assert.deepEqual(R.steps(m).chosen.map((s) => [s.op, s.song.id, s.twinOf.id]), [['pair', 'a', 'b']]);
});
