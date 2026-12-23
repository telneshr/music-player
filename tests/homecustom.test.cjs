// Tests for "Customize Home" (ui/homecustom.js): the order of the rows and what counts as the defaults.
// Run: node --test tests/*.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/YTMusicDesktop/ui/homecustom.js');

const BUILTIN = ['myLists', 'forgotten', 'listenAgain', 'recent', 'topSongs'];
const usual = { myLists: true, forgotten: true, listenAgain: true, recent: true, topSongs: false, topAll: false, playlists: [], spPlaylists: [], shelves: [], order: [] };

test('a row moves to its new place, and not past either end', () => {
  assert.deepEqual(M.move(['a', 'b', 'c'], 'a', 1), ['b', 'a', 'c']);
  assert.deepEqual(M.move(['a', 'b', 'c'], 'c', 0), ['c', 'a', 'b']);
  assert.deepEqual(M.move(['a', 'b', 'c'], 'c', 9), ['a', 'b', 'c']);
  assert.deepEqual(M.move(['a', 'b', 'c'], 'a', -1), ['a', 'b', 'c']);
});

test('rows not in the list keep their place after the row they followed', () => {
  assert.deepEqual(M.mergeOrder(['a', 'sp:1', 'b', 'c'], ['c', 'a', 'b']), ['c', 'a', 'sp:1', 'b']);
  assert.deepEqual(M.mergeOrder(['sp:1', 'a', 'b'], ['b', 'a']), ['sp:1', 'b', 'a']);
  assert.deepEqual(M.mergeOrder(['a', 'pl:1', 'pl:2', 'b'], ['b', 'a']), ['b', 'a', 'pl:1', 'pl:2']);
});

test('no row is lost or doubled, whatever the order', () => {
  const all = ['a', 'x', 'b', 'y', 'z', 'c'];
  for (const shown of [['a', 'b', 'c'], ['c', 'b', 'a'], ['b'], [], ['c', 'a', 'b', 'new']]) {
    const order = M.mergeOrder(all, shown);
    assert.deepEqual([...order].sort(), [...new Set([...all, ...shown])].sort());
    assert.deepEqual(order.filter((k) => shown.includes(k)), shown);
  }
});

test('the defaults: also when a saved order says the same, or only moves rows that are off', () => {
  const is = (o) => M.asItComes({ ...usual, ...o }, usual, BUILTIN);
  assert.equal(is({}), true);
  assert.equal(is({ order: [...BUILTIN] }), true);
  assert.equal(is({ order: ['topSongs', 'myLists', 'forgotten', 'listenAgain', 'recent'] }), true);
  assert.equal(is({ order: ['forgotten', 'myLists', 'listenAgain', 'recent'] }), false);
  assert.equal(is({ recent: false }), false);
  assert.equal(is({ topAll: true }), false);
  assert.equal(is({ shelves: ['Covers and remixes'] }), false);
});

test('the small Home is as wide as the real one, until that would be too small to make out', () => {
  assert.deepEqual(M.fit(500, 1000), { width: 1000, scale: .5 });
  const wide = M.fit(840, 3400);
  assert.equal(wide.width, 2000);
  assert.ok(Math.abs(wide.scale - .42) < .001);
  assert.equal(M.fit(900, 760).scale, 1);
  assert.equal(M.fit(660, 760, 130).scale, .42); // (a low window)
  assert.equal(M.fit(400, 800, 400).scale, .5);
});

// Every choice there is, with everything that changes what's true about it.
const each = (o) => Object.entries(o).reduce((all, [k, values]) => all.flatMap((x) => values.map((v) => ({ ...x, [k]: v }))), [{}]);
const yes = [true, false];
const EVERY = each({ covers: ['next', 'picks', 'own'], any: yes, again: yes, mix: ['now', 'mix', 'old'], newSongs: yes, stats: yes, topAll: yes, spotify: yes });

test('what stands under each part says what is chosen', () => {
  for (const o of EVERY) {
    const n = M.notes(o), all = JSON.stringify(o);
    assert.equal(/YouTube Music/.test(n.covers), o.covers === 'picks' || (o.covers === 'own' && o.any && o.stats && o.newSongs), all);
    assert.equal(/stays on this PC/.test(n.covers), o.covers === 'own' && o.any && o.stats && !o.newSongs, all);
    assert.equal(/play next/.test(n.covers), o.covers === 'next' || !o.any || (o.covers === 'own' && !o.stats), all);
    const telnes = o.covers === 'own' && o.stats && o.again;
    assert.match(n.rows.listenAgain, telnes ? /^Chosen by telnes/ : /chosen by YouTube Music/i, all);
    assert.equal(/stats are off/.test(n.rows.listenAgain), o.covers === 'own' && !o.stats, all);
    assert.match(n.newSongs, o.newSongs ? /^Once a day/ : /^Off/, all);
    assert.match(n.topAll, o.topAll ? /^On/ : /^Off/, all);
    for (const k of ['topSongs', 'topArtists']) assert.match(n.rows[k], !o.stats ? /stats are off/ : o.topAll ? /most of all/ : /last 30 days/, all);
    assert.equal(/Spotify/.test(n.rows.myLists), o.spotify, all);
  }
  const mixes = ['now', 'mix', 'old'].map((mix) => M.notes({ ...EVERY[0], mix }).mix);
  assert.equal(new Set(mixes).size, 3);
});

test('each of those lines has its Croatian one', () => {
  global.window = {};
  for (const f of ['app', 'more', 'lyrics', 'common', 'home']) require(`../src/YTMusicDesktop/ui/lang-hr-${f}.js`);
  const { exact } = global.window.TELNES_LANG.hr;
  delete global.window;
  const lines = new Set(EVERY.flatMap((o) => { const { rows, ...rest } = M.notes(o); return [...Object.values(rows), ...Object.values(rest)]; }));
  for (const line of lines) assert.ok(exact[line], 'no Croatian for: ' + line);
});
