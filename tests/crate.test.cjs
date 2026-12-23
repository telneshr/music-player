// Tests for Home's crate (ui/crate.js): what goes in it and where. Run: node --test tests/*.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/YTMusicDesktop/ui/crate.js');

const song = (id, title = 'Song ' + id) => ({ id, title, artist: 'Nobody', art: '' });
const queue = (ids, selected) => ids.map((id, index) => ({ ...song(id), index, selected: index === selected }));
const titles = (crate) => crate.back.map((x) => x.title);
const base = { ready: true, song: null, resuming: false, queue: [], auto: [], mix: null, kept: null, recent: [], listen: [], lists: [], before: null };
const stack = (o) => C.stack({ ...base, ...o });

test('before the first word from the player, it is loading', () => {
  assert.equal(stack({ ready: false }).mode, 'loading');
});

test('day one: nothing played, no lists, nothing playing is an empty crate', () => {
  assert.equal(stack({}).mode, 'empty');
});

test('nothing playing: a song played lately, else Listen again, else a playlist, stands in front', () => {
  assert.equal(stack({ recent: [song('a')], listen: [song('b')] }).next, 'recent');
  assert.equal(stack({ listen: [song('b')], lists: [song('c')] }).front.title, 'Song b');
  const lists = stack({ lists: [song('c'), song('d')] });
  assert.equal(lists.next, 'lists');
  assert.deepEqual(titles(lists), ['Song d']);
});

test('playing: the queue after the song, then what Autoplay has', () => {
  const crate = stack({ song: song('b'), queue: queue(['a', 'b', 'c'], 1), auto: [song('z')] });
  assert.deepEqual([crate.mode, crate.next, titles(crate)], ['song', 'queue', ['Song c', 'Song z']]);
  assert.deepEqual(crate.back.map((x) => x.from), ['queue', 'auto']);
});

test('the row marked as playing counts by its title too (a song and its video have different ids)', () => {
  const crate = stack({ song: song('video', 'Song b'), queue: queue(['a', 'b', 'c'], 1) });
  assert.deepEqual(titles(crate), ['Song c']);
});

test('nothing yet while YouTube is still asked is loading, not empty', () => {
  assert.equal(stack({ waiting: true }).mode, 'loading');
  assert.equal(stack({ waiting: true, recent: [song('a')] }).mode, 'pick');
});

test('a song twice in the queue: the one marked as playing counts', () => {
  const crate = stack({ song: song('a'), queue: queue(['a', 'b', 'a', 'c'], 2) });
  assert.deepEqual(titles(crate), ['Song c']);
});

test('never more than eight records behind', () => {
  const ids = Array.from({ length: 30 }, (_, i) => 'q' + i);
  assert.equal(stack({ song: song('q0'), queue: queue(ids, 0) }).back.length, C.MOST);
});

test('a Spotify queue is matched by the title, as its ids are only places', () => {
  const rows = ['One', 'Two', 'Three'].map((title, i) => ({ id: String(i), title, artist: 'x', spotify: true, selected: i === 1 }));
  const crate = stack({ song: { id: 'sp:abc:Two', title: 'Two', spotify: true }, queue: rows });
  assert.deepEqual(titles(crate), ['Three']);
});

test('a mixed playlist says what is next, not the queue', () => {
  const crate = stack({ song: song('a'), queue: queue(['a', 'radio'], 0), mix: [song('m2'), song('m3')] });
  assert.deepEqual([crate.next, titles(crate)], ['mix', ['Song m2', 'Song m3']]);
});

test('the last song in the queue: the songs played lately stand there, not called next', () => {
  const crate = stack({ song: song('b'), queue: queue(['a', 'b'], 1), recent: [song('b'), song('old')] });
  assert.deepEqual([crate.next, titles(crate)], ['last', ['Song old']]);
  assert.equal(C.after(crate, 0)[0], 'Last song in the queue');
});

test('the queue still the old one after the song changed: the records stay, from the new song on', () => {
  const before = stack({ song: song('a'), queue: queue(['a', 'b', 'c'], 0) });
  const crate = stack({ song: song('new'), queue: queue(['a', 'b', 'c'], 0), before });
  assert.deepEqual(titles(crate), ['Song b', 'Song c']);
});

test('waiting to carry on: the playlist it came from, when the queue is something else', () => {
  const crate = stack({ song: song('b'), resuming: true, queue: queue(['x', 'y'], 0), kept: [song('a'), song('b'), song('c')] });
  assert.deepEqual([crate.next, titles(crate)], ['kept', ['Song c']]);
  const none = stack({ song: song('b'), resuming: true, recent: [song('r')], mix: [song('m')] });
  assert.equal(none.next, 'recent');
});

test('the words beside the song', () => {
  const crate = stack({ song: song('a'), queue: queue(['a', 'b', 'c'], 0) });
  assert.deepEqual(C.after(crate, 0), ['Next', 'Song b']);
  assert.deepEqual(C.after(crate, 2), ['In 2 songs', 'Song c']);
  const pick = stack({ recent: [song('a'), song('b')] });
  assert.deepEqual(C.after(pick, 0), ['', '']);
  assert.deepEqual(C.after(pick, 1), ['Played lately', 'Song b']);
});

test('records stand on one floor, inside the crate, each further right than the one in front', () => {
  for (const [width, f] of [[700, 280], [968, 278], [1790, 460], [2400, 460]]) {
    const places = C.layout(width, f, Array.from({ length: 8 }, () => ({})), false);
    assert.ok(places.length >= 3, `${width}: ${places.length}`);
    let right = f;
    for (const p of places) {
      const w = f * p.size;
      assert.ok(Math.abs(p.y + w - f) < .001);
      assert.ok(p.x + w > right && p.x + w <= width + .5, `${width}: ${p.x + w}`);
      assert.ok(p.x > 0 && p.x < right, 'no gap between records');
      right = p.x + w;
    }
  }
});

test('one or two records do not stretch across a wide window', () => {
  const [first] = C.layout(1790, 460, [{}], false);
  assert.ok(first.x + 460 * first.size - 460 <= 460 * .45 + .001);
});

test('nothing comes forward over a Spotify cover', () => {
  const places = C.layout(968, 278, [{ spotify: true }, {}, {}], false);
  assert.equal(places[0].raise, true);
  assert.equal(places[1].raise, false);
  assert.equal(C.layout(968, 278, [{}], true)[0].raise, false);
});

test('which covers are Spotify\'s', () => {
  for (const url of ['https://i.scdn.co/image/ab', 'https://mosaic.scdn.co/300/ab', 'https://image-cdn-ak.spotifycdn.com/image/ab']) assert.equal(C.spotifyArt(url), true, url);
  for (const url of ['https://lh3.googleusercontent.com/x', 'https://i.ytimg.com/vi/a/hq.jpg', '', 'https://evil.example/i.scdn.co/']) assert.equal(C.spotifyArt(url), false, url);
});

test('the front sleeve follows the height, within limits', () => {
  assert.equal(C.frontSize(968, 572), 280);
  assert.equal(C.frontSize(968, 300), 248);
  assert.equal(C.frontSize(1790, 1200), 460);
  assert.equal(C.frontSize(500, 900), 280);
});

test('tiles: the one playing first, then those opened lately', () => {
  const entries = ['a', 'b', 'c', 'd'].map((key) => ({ key }));
  assert.deepEqual(C.order(entries, (e) => e.key === 'c', ['d']).map((e) => e.key), ['c', 'd', 'a', 'b']);
});

test('a record pointed at slides out whole, and the others stay in sight', () => {
  for (const [width, f] of [[1136, 318], [968, 278], [1790, 460], [800, 280]]) {
    const places = C.layout(width, f, Array.from({ length: 8 }, () => ({})), false);
    const right = (p) => p.x + f * p.size;
    places.forEach((p, i) => {
      const s = C.slide(places, i, f, width);
      assert.ok(s, `${width}: ${i}`);
      const edge = i ? right(s[i - 1]) : f;
      assert.ok(s[i].x >= edge - .01, 'nothing in front covers it');
      assert.ok(right(s[s.length - 1]) <= width + .01, 'nothing leaves the crate');
      s.forEach((q, k) => { if (k !== i) assert.ok(right(q) - (k ? right(s[k - 1]) : f) >= 20, `${width}: ${k} still shows with ${i} out`); });
      // Still under the pointer, wherever on its strip that was.
      assert.ok(s[i].x <= (i ? right(places[i - 1]) : f) + .01 && right(s[i]) >= right(p) - .01);
    });
  }
  assert.equal(C.slide(C.layout(500, 278, [{}, {}], false), 0, 278, 500), null);
});

test('the song at the front does not stand behind itself under the other service\'s name for it', () => {
  const front = { id: 'sp:x', title: '(All Those) Paper Boats - Radio Version', artist: 'Demo Band, Other', spotify: true };
  const list = [{ id: 'a', title: '(All Those) Paper Boats [Radio Version]', artist: 'Demo Band & Other' }, { id: 'b', title: 'Paper Boats', artist: 'Demo Band' },
    { id: 'c', title: 'Paper Boats (feat. Other)', artist: 'Demo Band' }, { id: 'd', title: 'Paper Boats', artist: 'Somebody Else' }, { id: 'e', title: 'Paper Boats (Remix)', artist: 'Demo Band' }];
  const ids = (r) => r.back.map((x) => x.id);
  assert.deepEqual(ids(stack({ song: front, picks: list })), ['b', 'd', 'e']);
  assert.deepEqual(ids(stack({ song: front, recent: list })), ['b', 'd', 'e']);
  const pick = stack({ song: null, picks: list });
  assert.deepEqual([pick.front.id, ...ids(pick)], ['a', 'b', 'd', 'e']);
});

test('recommendations, when chosen, stand there instead of what comes next', () => {
  const song = { id: 'a', title: 'A' }, queue = [{ id: 'a', title: 'A', selected: true }, { id: 'b', title: 'B' }];
  const r = stack({ song, queue, picks: [{ id: 'a', title: 'A' }, { id: 'x', title: 'X' }, { id: 'y', title: 'Y' }] });
  assert.deepEqual(r.back.map((x) => [x.title, x.from]), [['X', 'picks'], ['Y', 'picks']]);
  assert.deepEqual(C.after(r, 2), ['Recommended', 'Y']);
  assert.equal(stack({ song, queue, picks: [] }).next, 'queue'); // none known: what comes next
  assert.equal(stack({ song: null, picks: [{ id: 'x', title: 'X' }], recent: [{ id: 'r', title: 'R' }] }).front.title, 'X');
});
