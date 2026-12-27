// Tests for what the Playlists page says about Spotify's playlists (ui/splists.js) and for making a Spotify playlist on YouTube
// Music (ui/pllink.js: openFrom). A made-up page stands in; no service is reached. Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ui = (f) => path.join(__dirname, '../src/YTMusicDesktop/ui', f);
const read = (f) => fs.readFileSync(ui(f), 'utf8');
const Model = require(ui('splists.js'));
const PlSync = require(ui('plsync.js')), Copy = require(ui('plcopy.js'));
// (Nothing known, nothing kept: plcopy.test.cjs has those.)
const PlCopy = { ...Copy, Found: { ready: null, get: () => null, keep() {}, refused() {}, isRefused: () => false }, seen: async () => ({ add() {}, find: () => null }), heard: async () => [], guess: async () => 60000 };
const PlReviewModel = require(ui('plreview.js'));
const DJ = '37i9dQZF1EYkqdzj48dyYq', LIST = { id: '3t3Mg06VIqMZ6pe2jKBhlM', name: 'telnes link test', art: '', count: 3 };

test('what the group shows: kept lists first, then why there are none', () => {
  const v = (x) => Model.view({ on: true, count: 0, read: false, offline: false, tries: 0, why: '', ...x });
  assert.equal(v({ on: false, count: 5 }), '');
  assert.equal(v({ count: 5, offline: true, tries: 9, why: 'signedOut' }), 'lists');
  assert.equal(v({}), 'loading');
  assert.equal(v({ tries: 2, why: 'notFound' }), 'loading');
  assert.equal(v({ tries: 3, why: 'notFound' }), 'failed');
  assert.equal(v({ tries: 3, why: 'signedOut' }), 'signedOut');
  assert.equal(v({ read: true }), 'empty');
  assert.equal(v({ offline: true }), 'offline');
});

// ---------- a small page: elements that hold what they are given ----------
function element(tag, cls = '', text = '') {
  const e = {
    tag, className: cls, own: text, kids: [], dataset: {}, attrs: {}, listeners: {}, hidden: false, disabled: false, open: false, checked: false, value: '',
    append(...k) { e.kids.push(...k); }, replaceChildren(...k) { e.own = ''; e.kids = k; },
    setAttribute(n, v) { e.attrs[n] = v; }, addEventListener(n, fn) { e.listeners[n] = fn; },
    click() { return e.listeners.click && e.listeners.click(); }, showModal() { e.open = true; }, close() { e.open = false; },
    classList: { toggle() {} }, querySelectorAll: () => [],
    get textContent() { return e.own + e.kids.map((k) => (k && k.textContent) || '').join(' '); }, set textContent(v) { e.kids = []; e.own = v; },
  };
  return e;
}
const every = (e, ok) => [e, ...e.kids.flatMap((k) => (k && k.kids ? every(k, () => true) : []))].filter(ok);

function page({ testCopy = false, name = LIST.name, create = { ok: true, playlistId: 'PLnew' }, addFails = [] } = {}) {
  const els = {}, asked = [], kept = {}, toasts = [], confirm = [];
  const $ = (id) => els[id] || (els[id] = element('div'));
  $('spotifyOn').checked = true;
  const songs = ['One', 'Two', 'Three'].map((t, i) => ({ id: 't' + i, title: t, artist: 'Demo Band', dur: 200 + i }));
  const context = {
    $, make: element, testCopy, console, setTimeout: (fn, ms) => (ms > 5000 ? 0 : setTimeout(fn, 0)), clearTimeout,
    stored: (k, f) => (k in kept ? JSON.parse(kept[k]) : f), store: (k, v) => { kept[k] = JSON.stringify(v); },
    browseIdOf: (i) => (/^vt/.test(i.id) ? '' : i.id), isSpotifyDj: (id) => id.startsWith('37i9dQZF1EYkqdzj'), lengthIn: Number, toast: (t) => toasts.push(t), askConfirm: (q) => confirm.push(q), Lists: { fetchWhole: async () => null, get: () => null, refresh() {} }, PlSync, PlCopy, PlReviewModel, performance,
    artistOfItem: (i) => i.artists.map((a) => a.name).join(', '), foldName: (s) => String(s).toLowerCase(), Covers: { pairedBy() {}, joined() {}, parted() {} }, SpPage: { songsOf: () => null, refresh() {} },
    // (The two ways to copy: telnes is taken at once.)
    railItems: [], MainList: { songsKept: async () => null }, PlReview: { pill() {}, choose: (b, o) => o.ours(), progress: (b, o) => b.replaceChildren(element('p', '', o.what)), show: (b) => b.replaceChildren(element('p', '', 'Review')) },
    libraryLoaded: true, loadRailLists: () => asked.push('rail'), loadLibrary: () => asked.push('library'), current: 'library', openDetail: (i) => asked.push(['open', i.endpoint.browseEndpoint.browseId]),
    send: (cmd, n, body) => {
      const q = body ? JSON.parse(body) : {};
      asked.push([cmd, q.op]);
      const answer = q.op === 'status' ? { ok: true, data: { clientId: true, signedIn: true } } : q.op === 'read' ? { ok: true, data: { songs, nameless: 0 } } : { ok: false, why: 'failed' };
      setTimeout(() => api.answer({ rid: q.rid, ...answer }), 0);
    },
    fetchData: async (q) => { const s = songs.find((x) => q.query.startsWith(x.title)); return { ok: true, shelves: [{ items: [{ id: 'v' + s.id, title: s.title, artists: [{ name: s.artist }], time: s.dur }] }] }; },
    act: async (q) => { asked.push(['act', q.kind, q.videoId || q.videoIds.join(), q.playlistId || q.title]); return q.kind === 'create' ? create : q.videoIds.some((id) => addFails.includes(id)) ? { ok: false, code: 400 } : { ok: true, added: q.videoIds.map((id) => ({ id, setVideoId: 'S' + id })) }; },
  };
  const api = vm.runInNewContext(`${read('pllink.js')}; PlLink`, context);
  const foot = (re) => every($('plLinkFoot'), (e) => e.tag === 'button' && re.test(e.textContent))[0];
  // (Looked at between every two steps: on a busy PC a wait of 2 ms missed what shows only for a moment.)
  const until = async (ok) => { for (const end = Date.now() + 8000; !ok() && Date.now() < end;) await new Promise((r) => setImmediate(r)); assert.ok(ok(), $('plLinkBody').textContent); };
  return { api, $, asked, kept, confirm, foot, until, acts: () => asked.filter((a) => a[0] === 'act'), body: () => $('plLinkBody').textContent, from: { ...LIST, name } };
}

test('a Spotify playlist on YouTube Music: the songs are shown first, and nothing is made before the button', async () => {
  const p = page();
  p.api.openFrom(p.from);
  await p.until(() => p.foot(/^Make playlist/));
  assert.equal(p.foot(/^Make playlist/).textContent, 'Make playlist with 3 songs');
  assert.equal(p.foot(/Unlink/), undefined);
  assert.deepEqual([p.acts(), p.kept.plLinks], [[], undefined]);
  p.foot(/^Make playlist/).click();
  await p.until(() => p.foot(/^Open playlist/));
  assert.deepEqual(p.acts(), [['act', 'create', 'vt0', LIST.name], ['act', 'addMany', 'vt1,vt2', 'PLnew']]);
  assert.match(p.body(), /with 3 songs/);
  const [link] = JSON.parse(p.kept.plLinks);
  assert.deepEqual([link.yt.id, link.sp.id, link.mem.pairs.length, link.undo], ['PLnew', LIST.id, 3, null]);
  assert.ok(p.api.linkedFrom(LIST.id));
  p.api.forget('PLnew');
  assert.equal(p.api.linkedFrom(LIST.id), null);
});

test('a song that didn’t go in is tried again at the next check', async () => {
  const p = page({ addFails: ['vt2'] });
  p.api.openFrom(p.from);
  await p.until(() => p.foot(/^Make playlist/));
  p.foot(/^Make playlist/).click();
  await p.until(() => p.foot(/^Open playlist/));
  const [link] = JSON.parse(p.kept.plLinks);
  const next = PlSync.plan({ yt: [0, 1].map((i) => ({ id: 'vt' + i, title: 'x' + i })), sp: [0, 1, 2].map((i) => ({ id: 't' + i, title: 'y' + i })) }, link.mem);
  assert.deepEqual(next.needTwin.map((n) => [n.side, n.song.id]), [['yt', 't2']]);
  assert.deepEqual(next.steps, []);
});

test('nothing is kept when YouTube Music refuses, or doesn’t say where the new playlist is', async () => {
  for (const [create, says] of [[{ ok: false }, /nothing was made/], [{ ok: true }, /didn’t say where it is/]]) {
    const p = page({ create });
    p.api.openFrom(p.from);
    await p.until(() => p.foot(/^Make playlist/));
    p.foot(/^Make playlist/).click();
    await p.until(() => says.test(p.body()));
    assert.equal(p.acts().length, 1);
    assert.equal(p.kept.plLinks, undefined);
  }
});

test('a test copy makes only the test playlist', async () => {
  const p = page({ testCopy: true, name: 'Somebody’s real one' });
  p.api.openFrom(p.from);
  await p.until(() => p.foot(/^Make playlist/));
  p.foot(/^Make playlist/).click();
  assert.match(p.body(), /This test copy only/);
  assert.deepEqual(p.acts(), []);
});

test('the DJ is never read: no window, no question', () => {
  const p = page();
  p.api.openFrom({ id: DJ, name: 'DJ' });
  assert.deepEqual([p.asked, p.$('plLinkDialog').open], [[], false]);
});

test('"Check for changes" goes straight to looking; unlinking asks first and touches no playlist', async () => {
  const p = page();
  p.api.openFrom(p.from);
  await p.until(() => p.foot(/^Make playlist/));
  p.foot(/^Make playlist/).click();
  await p.until(() => p.foot(/^Open playlist/));
  const before = p.acts().length;
  p.api.openFrom(p.from);
  await p.until(() => p.foot(/^Stop keeping/));
  p.api.openFrom(p.from, true);
  await p.until(() => /Reading both playlists/.test(p.body()));
  p.api.askUnlink(p.api.linkFor('PLnew')); // (not while it's being read)
  assert.deepEqual([p.confirm.length, p.$('plLinkDialog').open], [0, true]);
  await p.until(() => !/Reading both playlists/.test(p.body()));
  p.api.renamed('PLnew', 'telnes link test 2');
  assert.equal(p.api.linkFor('PLnew').yt.name, 'telnes link test 2');
  p.api.askUnlink(p.api.linkFor('PLnew'));
  assert.ok(p.api.linkFor('PLnew'));
  p.confirm[0].done();
  assert.equal(p.api.linkFor('PLnew'), null);
  assert.equal(p.acts().length, before);
});
