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

test('the whole queue is there to browse, but never more than eight records stand at once', () => {
  const ids = Array.from({ length: 30 }, (_, i) => 'q' + i), crate = stack({ song: song('q0'), queue: queue(ids, 0) });
  assert.equal(crate.back.length, 29);
  assert.equal(C.layout(4000, 460, crate.back, false).length, C.MOST);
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

test('under a playlist: how many songs, never whose it is', () => {
  // (YouTube Music's own line starts with the owner: "telnes" stood under every playlist of the channel telnes.)
  assert.equal(C.tileLine({ count: 135, said: 'telnes • 135 tracks' }), '135 songs');
  assert.equal(C.tileLine({ count: 1, said: 'telnes • 1 track' }), '1 song');
  assert.equal(C.tileLine({ count: 0, said: 'telnes • No tracks' }), 'No tracks');
  assert.equal(C.tileLine({ count: 0, said: 'telnes • 135 pjesama' }), '135 pjesama');
  assert.equal(C.tileLine({ count: 0, said: 'telnes' }), 'Playlist');
  assert.equal(C.tileLine({ count: 0, said: 'Auto playlist' }), 'Auto playlist');
  // Spotify's and mixed ones in the same words; Spotify doesn't always say how many.
  assert.equal(C.tileLine({ count: 48 }), '48 songs');
  assert.equal(C.tileLine({ count: 0 }), 'Playlist');
  assert.equal(C.tileLine({ count: 20, auto: true }), 'Updates by itself');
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

// ---------- browsing through the covers ----------
const SIZES = [[700, 280], [800, 280], [968, 278], [1136, 318], [1790, 460], [2400, 460]];
const near = (a, b, what) => assert.ok(Math.abs(a - b) < .01, `${what}: ${a} and ${b}`);

test('browsing: at rest they stand where they always did, also at the end', () => {
  for (const [width, f] of SIZES) {
    const t = C.track(width, f, 30), places = C.layout(width, f, Array(30).fill({}), false);
    assert.equal(t.count + t.most, 30);
    places.forEach((p, i) => { near(p.x, C.spot(t, i).x, 'x'); near(p.size, C.spot(t, i).size, 'size'); });
    // The last ones, drawn by themselves: no wider apart.
    C.layout(width, f, Array(30).fill({}).slice(t.most, t.most + t.count), false).forEach((p, i) => near(p.x, places[i].x, 'end'));
  }
});

test('browsing: as many as fit, or fewer, are all there is', () => {
  assert.equal(C.track(968, 278, 4).most, 0);
  assert.deepEqual([C.track(968, 278, 0).count, C.track(968, 278, 0).most], [0, 0]);
  assert.deepEqual([C.track(290, 280, 9).count, C.track(290, 280, 9).most], [0, 0]); // no room beside the front one
});

test('browsing: on the way nothing leaves the crate, and records come and go behind others', () => {
  for (const [width, f] of SIZES) {
    const t = C.track(width, f, 30), end = (k) => C.spot(t, k).x + f * C.spot(t, k).size;
    for (let k = -1.4; k < t.count + 1; k += .1) {
      const p = C.spot(t, k);
      assert.ok(p.x >= -.01 && end(k) <= width + .01, `${width}: ${k}`);
      assert.ok(end(k + 1) >= end(k) - .01 && C.spot(t, k + 1).size < p.size + .001);
      assert.ok(p.under >= 0 && p.under <= 1);
      assert.ok(k < 0 || p.x <= end(k - 1) + .01, 'no gap');
    }
    near(end(-1), f, 'wholly behind the front one');
    near(end(t.count), end(t.count - 1), 'wholly behind the last one');
  }
});

test('browsing: pulled past an end it gives way, a little', () => {
  assert.equal(C.stretch(3.4, 10), 3.4);
  assert.ok(C.stretch(-1, 10) < 0 && C.stretch(-50, 10) > -.5);
  assert.ok(C.stretch(11, 10) > 10 && C.stretch(90, 10) < 10.5);
  assert.ok(C.stretch(-2, 0) < C.stretch(-1, 0));
});

test('browsing: it gets where it is going, softly, without swinging past', () => {
  let pos = 0, speed = 0, steps = 0, fastest = 0;
  while ((pos !== 8 || speed) && steps < 400) {
    const was = pos;
    [pos, speed] = C.spring(pos, speed, 8, 1 / 60);
    assert.ok(pos >= was && pos <= 8);
    if (!steps) assert.ok(pos < .1, 'a soft start');
    fastest = Math.max(fastest, pos - was);
    steps++;
  }
  assert.ok(steps > 30 && steps < 100, `${steps} pictures`);
  assert.ok(fastest < .5);
});

test('browsing: the list changes, and what is in sight stays in sight', () => {
  const list = (ids) => ids.split('').map((id) => song(id));
  assert.equal(C.hold(list('abcdefgh'), 3, list('bcdefgh'), 4), 2); // the next song started
  assert.equal(C.hold(list('abcdefgh'), 3, list('abcdefghij'), 4), 3); // some were added
  assert.equal(C.hold(list('abcdefgh'), 3, list('abcefgh'), 4), 3); // the first in sight is gone: the one after it
  assert.equal(C.hold(list('abcdefgh'), 3, list('xyz'), 4), 0); // another list
  assert.equal(C.hold(list('abcdefgh'), 0, list('hgfedcba'), 4), 0); // at the start it stays the start
  assert.equal(C.hold(list('abcabcabc'), 6, list('bcabcabc'), 2), 5); // there more than once: the nearest
});

test('browsing: the words beside the song are about the first one in sight', () => {
  const ids = Array.from({ length: 30 }, (_, i) => 'q' + i), crate = stack({ song: song('q0'), queue: queue(ids, 0) });
  assert.deepEqual(C.beside(crate, 0), ['Next', 'Song q1']);
  assert.deepEqual(C.beside(crate, 11), ['In 12 songs', 'Song q12']);
  const picks = stack({ song: song('a'), picks: ids.map((id) => song(id)) });
  assert.deepEqual(C.beside(picks, 9), C.beside(picks, 0));
});

test('nothing playing: the rest of the list is there to browse as well', () => {
  assert.equal(stack({ picks: Array.from({ length: 40 }, (_, i) => song('p' + i)) }).back.length, 39);
});

// Home's covers are marked "pick" when nothing plays. The Playlists page's button had the same class, styled by
// itself: the row of covers shrank to that button's size. (2026-12-24)
test('no stylesheet styles the marks of the crate by themselves', () => {
  const fs = require('node:fs'), path = require('node:path');
  const ui = path.join(__dirname, '../src/YTMusicDesktop/ui');
  const marks = [...fs.readFileSync(path.join(ui, 'crate.js'), 'utf8').matchAll(/(?:box|cap|el)\.classList\.(?:toggle|add)\('([\w-]+)'/g)].map((m) => m[1]);
  assert.ok(marks.includes('pick') && marks.includes('playing'));
  for (const name of fs.readdirSync(ui).filter((n) => n.endsWith('.css'))) {
    const css = fs.readFileSync(path.join(ui, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const alone = [...css.matchAll(/([^{}]+)\{/g)].flatMap((m) => m[1].split(',')).map((s) => s.trim());
    for (const mark of marks) assert.ok(!alone.includes('.' + mark), `${name} styles .${mark} by itself`);
  }
});
