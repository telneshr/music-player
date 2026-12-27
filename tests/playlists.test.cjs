// Tests for the Playlists page (ui/playlists.js): order, pins, filters, Spotify's group, and the left bar.
// Made-up playlists; no service is reached.   Run: node --test tests/*.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '../src/YTMusicDesktop');
const M = require(path.join(root, 'ui/playlists.js'));
const e = (key, more = {}) => ({ key, kind: { l: 'yt', m: 'mix', s: 'sp' }[key[0]], title: key, find: key.toLowerCase(), count: 0, ...more });
const keys = (list) => list.map((x) => x.key).join(' ');
const three = (g) => [keys(g.pinned), keys(g.rest), keys(g.spotify)];

test('lately played: what was counted first, then what was opened, then what the stats suggest, then as it came', () => {
  const list = [e('l:a'), e('l:b'), e('l:c'), e('m:d'), e('sp:e'), e('l:f')];
  const lately = (k) => ({ 'm:d': 4, 'l:c': 9 }[k] ?? Infinity);
  assert.equal(keys(M.order(list, { heard: { 'l:f': 100, 'sp:e': 200 }, opened: ['l:b'], lately })), 'sp:e l:f l:b m:d l:c l:a');
  assert.equal(keys(M.order(list)), keys(list));
});

test('by name (numbers as numbers, any case), and by how many songs', () => {
  const list = [e('l:1', { title: 'mix 10', count: 3 }), e('l:2', { title: 'Mix 9', count: 50 }), e('l:3', { title: 'Alba', count: 3 })];
  assert.equal(keys(M.order(list, { sort: 'name' })), 'l:3 l:2 l:1');
  assert.equal(keys(M.order(list, { sort: 'songs' })), 'l:2 l:1 l:3');
});

test('by songs, a Spotify playlist with no known number comes last, and is counted for the line that says so', () => {
  const list = [e('sp:x'), e('l:1', { count: 3 }), e('sp:y', { count: 40 }), e('sp:dj', { dj: true }), e('m:empty')];
  assert.equal(keys(M.order(list, { sort: 'songs' })), 'sp:y l:1 sp:x sp:dj m:empty');
  assert.equal(M.uncounted(list), 1);
  assert.match(M.uncountedSays(1), /one of these has, so it comes last/);
  assert.match(M.uncountedSays(4), /4 of these have, so they come last/);
});

test('how many songs a Spotify playlist has is remembered from a full reading, and kept until another number comes', () => {
  const src = fs.readFileSync(path.join(root, 'ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
  const code = src.slice(src.indexOf('const hadCount ='), src.indexOf('function refreshHomeSpotify()'));
  const saved = [], homeSpotify = { lists: [{ id: 'a', count: 0 }, { id: 'b', count: 7 }] };
  let drawn = 0;
  const { hadCount, noteSpotifyCounts } = new Function('homeSpotify', 'store', 'Playlists', code + ' return { hadCount, noteSpotifyCounts };')(homeSpotify, (k) => saved.push(k), { render: () => drawn++ });
  noteSpotifyCounts(new Map([['a', 0], ['z', 9], ['b', 7]]));
  assert.deepEqual([hadCount('a'), hadCount('b'), hadCount('z'), drawn, saved.length], [0, 7, 0, 0, 0]);
  noteSpotifyCounts(new Map([['a', 12], ['b', 5]]), true); // (kept from an older reading: only where nothing is known)
  assert.deepEqual([hadCount('a'), hadCount('b'), drawn, saved.length], [12, 7, 1, 1]);
  noteSpotifyCounts(new Map([['b', 8]]));
  assert.equal(hadCount('b'), 8);
});

test('back from a playlist nothing has moved; a new one goes first', () => {
  const list = [e('l:a'), e('l:b'), e('l:new')];
  assert.equal(keys(M.order(list, { heard: { 'l:b': 5 }, was: ['l:a', 'l:gone', 'l:b'] })), 'l:new l:a l:b');
});

test('a song shared with another playlist doesn’t count as playing it', () => {
  const recent = new Map([['x', 0], ['a', 3], ['b', 5], ['c', 8]]);
  assert.equal(M.lately(['a', 'b', 'c', 'q'], recent), 8);
  assert.equal(M.lately(['x', 'q', 'r', 's'], recent), Infinity);
  assert.equal(M.lately(['x'], recent), 0);
  assert.equal(M.lately([], recent), Infinity);
});

test('pins in their own order; Spotify’s playlists apart unless the person let them mix', () => {
  const list = [e('l:a'), e('sp:s'), e('m:m'), e('l:b'), e('sp:t')], pins = ['l:b', 'sp:t', 'l:a', 'l:away'];
  assert.deepEqual(three(M.groups(list, { pins })), ['l:b l:a', 'm:m', 'sp:t sp:s']);
  assert.deepEqual(three(M.groups(list, { pins, free: true })), ['l:b sp:t l:a', 'sp:s m:m', '']);
  assert.deepEqual(three(M.groups(list, { pins, chip: 'sp' })), ['sp:t', 'sp:s', '']);
});

test('linked playlists show once, except among Spotify’s own or when the other half is gone', () => {
  const pair = [e('l:a', { twin: 'sp:s' }), e('sp:s', { twin: 'l:a' })];
  assert.deepEqual(three(M.groups(pair)), ['', 'l:a', '']);
  assert.deepEqual(three(M.groups(pair, { pins: ['sp:s'] })), ['l:a', '', '']);
  assert.deepEqual(three(M.groups(pair, { chip: 'sp' })), ['', 'sp:s', '']);
  assert.deepEqual(three(M.groups(pair.slice(1))), ['', '', 'sp:s']);
});

test('the filters, and finding by words', () => {
  const list = [e('l:road trip', { downloaded: true }), e('l:sleep'), e('m:road mix')];
  assert.equal(keys(M.groups(list, { chip: 'mixed' }).rest), 'm:road mix');
  assert.equal(keys(M.groups(list, { chip: 'downloaded' }).rest), 'l:road trip');
  assert.equal(keys(M.groups(list, { words: ['road'] }).rest), 'l:road trip m:road mix');
  assert.equal(keys(M.groups(list, { chip: 'yt', words: ['road', 'mix'] }).rest), '');
});

test('when it was played, and how long it is', () => {
  const now = new Date(2026, 11, 23, 9).getTime(), at = (m, d, h = 12, y = 2026) => new Date(y, m, d, h).getTime();
  assert.equal(M.when(at(11, 23, 1), now), 'today');
  assert.equal(M.when(at(11, 22, 23), now), 'yesterday');
  assert.equal(M.when(at(11, 18), now), '5 days ago');
  assert.equal(M.when(at(10, 2), now, 'en-US'), 'on Nov 2');
  assert.equal(M.when(at(10, 2, 12, 2025), now, 'en-US'), 'on Nov 2, 2025');
  assert.equal(M.length(45 * 60), '45 minutes');
  assert.equal(M.length(3600), '1 hour');
  assert.equal(M.length(4 * 3600 + 60), '4 hours 1 minute');
  assert.equal(M.length(24.2 * 3600), '24 hours');
});

// ---------- the page itself, on elements that hold what they are given ----------
const DJ = 'dj';
function element(tag = '', cls = '', text = '') {
  const x = {
    tag, className: cls, own: text ?? '', children: [], dataset: {}, listeners: {}, style: {}, hidden: false, checked: true, value: '',
    append(...k) { x.children.push(...k); }, prepend(...k) { x.children.unshift(...k); }, replaceChildren(...k) { x.own = ''; x.children = k; },
    setAttribute() {}, addEventListener(n, f) { x.listeners[n] = f; }, click() { x.listeners.click({ target: x }); },
    classList: { list: new Set(String(cls).split(' ')), add(...c) { c.forEach((k) => this.list.add(k)); }, toggle(c, on) { if (on) this.list.add(c); else this.list.delete(c); }, contains(c) { return this.list.has(c); } },
    querySelector: () => element(), cloneNode: () => element(), getBoundingClientRect: () => ({ left: 0, bottom: 0 }),
    get textContent() { return x.own + x.children.map((k) => (typeof k === 'string' ? k : k.textContent)).join(' '); }, set textContent(v) { x.children = []; x.own = v; },
  };
  return x;
}
function page({ kept = {}, items = ['VLa', 'VLb'], sp = [], mixes = [], free = false, covers = new Set(), links = [] } = {}) {
  const els = {}, saved = { ...kept }, opened = [], menus = [], asked = [], onCover = [];
  const yt = (id) => ({ title: id, subtitle: 'me • 12 tracks', art: 'https://yt/' + id, endpoint: { browseEndpoint: { browseId: id } } });
  const window = {}, idOf = (i) => (i.endpoint ? i.endpoint.browseEndpoint.browseId : '');
  const context = vm.createContext({ Welcome: { question: () => null, signIn() {}, missing: () => '' },
    window, console, document: { querySelector: () => element() }, $: (id) => (els[id] = els[id] || element()), all: () => [], make: element, svgIcon: () => element('svg'),
    stored: (k, f) => (k in saved ? saved[k] : f), store: (k, v) => { saved[k] = JSON.parse(JSON.stringify(v)); },
    itemKey: (i) => (!i ? '' : i.sp ? 'sp:' + i.sp : i.mix ? 'm:' + i.mix : 'l:' + idOf(i)), browseIdOf: idOf, plainWords: (t) => String(t).toLowerCase().split(/\s+/).filter(Boolean), safeArt: (a) => a,
    railItems: items.map(yt), hiddenPlaylists: [], homeRecent: [], lastStateSeen: { signedIn: true }, current: 'library', detailItem: null, visited: [], offline: false, libraryLoaded: true, NO_COVER: '',
    songsText: (n) => n + ' songs', songsOfShelves: (s) => s.flatMap((x) => x.items), isSpotifyDj: (id) => id === DJ, spotifyHomeLists: () => sp, openSpotifyList: (id) => asked.push('there ' + id),
    rowAction: (label, icon, run) => { const b = element('button'); b.addEventListener('click', run); return b; }, MORE_ICON: '', emptyState: (t) => element('empty', '', t), listEntries: () => [{ label: 'Open' }],
    setItemCover() {}, setCover() {}, bareCover() {}, openItem: (i) => opened.push(idOf(i)), renderHomeLocal() {}, showHiddenStatus() {}, loadAlbums() {}, loadHistory() {}, loadLibrary() {}, loadRailLists() {}, showView() {}, toast() {}, goBack() {}, lengthIn: () => 0, testCopy: false, act: async (q) => { asked.push(q); return { ok: true }; },
    SongMenu: { open: (x, y, list) => menus.push(list) }, Covers: { has: (id) => covers.has(id), onChange: (f) => onCover.push(f), open: (id, name) => asked.push(['cover', id, name]) }, spListItem: (p) => ({ sp: p.id, art: p.art }), Downloads: { songsIn: () => 12, listState: () => null }, SpotifyCovers: { free }, CrateModel: { spotifyArt: (u) => !free && /spotify/.test(u) },
    Mixes: { shown: () => mixes, coverOf: () => null, open: (m) => opened.push(m.id), running: null, askName: (t, now, done) => done('Fresh') }, OnRepeat: { missing: () => 'not yet' }, Lists: { get: () => null, version: 0 }, Stats: { on: true, recent: () => [] },
    PlLink: { linkFor: (id) => links.find((l) => l.yt.id === id) || null, linkedFrom: (id) => links.find((l) => l.sp.id === id) || null, openFrom: (p) => asked.push('make ' + p.id) }, SpLists: { why: () => null }, SpPage: { open: (p) => opened.push(p.id) }, I18N: { lang: 'en', tr: (x) => x }, Motion: {}, Search: {},
  });
  context.isHidden = (i) => context.hiddenPlaylists.includes(idOf(i));
  vm.runInContext(fs.readFileSync(path.join(root, 'ui/playlists.js'), 'utf8'), context);
  const cardsIn = (id) => context.$(id).children.map((w) => (w.children[0] || w).dataset.key || w.dataset.key).filter(Boolean);
  const cover = (id, on) => { if (on) covers.add(id); else covers.delete(id); onCover.forEach((f) => f(id)); };
  return { cover, P: window.Playlists, context, saved, opened, menus, asked, $: context.$, cardsIn, card: (id, key) => context.$(id).children.find((w) => w.children[0].dataset.key === key) };
}

test('the playlists on the bar today become the pins once YouTube Music has answered, and only once', () => {
  const p = page({ mixes: [{ id: 'mine', name: 'Mine', songs: [{ src: 'yt', id: 'x' }] }] });
  p.P.drawBar();
  assert.deepEqual(p.cardsIn('railLists'), ['l:VLa', 'l:VLb']);
  assert.equal(p.saved.pinnedLists, undefined);
  p.P.fresh([]);
  assert.equal(p.saved.pinnedLists, undefined);
  p.P.fresh(p.context.railItems);
  assert.deepEqual(p.saved.pinnedLists, ['l:VLa', 'l:VLb']);
  p.context.railItems = [...p.context.railItems, { title: 'new', endpoint: { browseEndpoint: { browseId: 'VLnew' } } }];
  p.P.fresh(p.context.railItems);
  assert.deepEqual(p.saved.pinnedLists, ['l:VLa', 'l:VLb']);
  p.P.render();
  assert.deepEqual(p.cardsIn('libPinned'), ['l:VLa', 'l:VLb']);
  assert.ok(p.cardsIn('libAll').includes('l:VLnew') && p.cardsIn('libAll').includes('m:mine'));
});

test('something pinned before YouTube Music has answered the first time: its playlists still come to the bar', () => {
  const p = page({ items: [], mixes: [{ id: 'mine', name: 'Mine', songs: [{ src: 'yt', id: 'x' }] }] });
  p.context.offline = true; // (started without internet)
  p.P.render();
  p.card('libAll', 'm:mine').children[1].click();
  p.menus[0].find((x) => x.label === 'Pin to the left bar').run();
  assert.deepEqual(p.saved.pinnedLists, ['m:mine']);
  p.context.railItems = ['VLa', 'VLb'].map((id) => ({ title: id, endpoint: { browseEndpoint: { browseId: id } } }));
  p.P.fresh(p.context.railItems);
  assert.deepEqual(p.saved.pinnedLists, ['l:VLa', 'l:VLb', 'm:mine']);
  // Only that once: one unpinned stays away.
  p.P.forget('l:VLa');
  p.P.fresh(p.context.railItems);
  assert.deepEqual(p.saved.pinnedLists, ['l:VLb', 'm:mine']);
});

test('no playlists at all: placeholders until YouTube Music has answered, then Liked songs; signed out says so', () => {
  const p = page({ items: [] });
  p.P.render();
  assert.deepEqual([p.$('libAllWrap').hidden, p.$('libWhy').children.length], [false, 0]);
  p.P.fresh([]);
  assert.deepEqual(p.cardsIn('libAll'), ['l:VLLM']);
  p.context.lastStateSeen = { signedIn: false };
  p.P.render();
  assert.deepEqual([p.$('libAllWrap').hidden, p.$('libWhy').textContent], [true, 'No playlists yet']);
});

test('Liked songs has a place even when YouTube Music leaves it out; a pin that can’t show now is kept', () => {
  const p = page({ kept: { pinnedLists: ['sp:off', 'l:VLb'] } });
  p.P.drawBar(); p.P.render();
  assert.deepEqual(p.cardsIn('railLists'), ['l:VLb']);
  assert.deepEqual(p.cardsIn('libAll'), ['l:VLLM', 'l:VLa']);
  p.P.forget('l:VLb');
  assert.deepEqual(p.saved.pinnedLists, ['sp:off']);
});

test('the DJ: shown, never started or read by itself, and its menu offers no copy', () => {
  const p = page({ sp: [{ id: DJ, name: 'DJ', art: 'https://spotify/dj' }, { id: 'road', name: 'Road', art: 'https://spotify/r', count: 3 }] });
  p.P.drawBar(); p.P.render();
  assert.deepEqual([p.cardsIn('libSpotify'), p.opened, p.asked], [['sp:dj', 'sp:road'], [], []]);
  p.card('libSpotify', 'sp:dj').children[1].click();
  assert.deepEqual([...p.menus[0].map((x) => x.label || x)], ['Start Spotify’s DJ', 'Open on Spotify', '-', 'Pin to the left bar']);
  assert.deepEqual([p.opened, p.asked], [[], []]);
  p.card('libSpotify', 'sp:dj').children[0].click();
  assert.deepEqual(p.opened, [DJ]);
});

test('a Spotify playlist with a cover made in telnes: no longer shown as Spotify\'s picture, until it is taken away', () => {
  const p = page({ sp: [{ id: 'road', name: 'Road', art: 'https://spotify/r', count: 3 }, { id: 'bare', name: 'Bare', art: '', count: 1 }], kept: { pinnedLists: ['sp:road'] } });
  const picture = (box) => { const w = p.card(box, 'sp:road'); return [w.classList.contains('plain'), w.children[0].children[0].classList.contains('sp')]; };
  const bar = () => p.$('railLists').children.find((b) => b.dataset.key === 'sp:road').classList.contains('plain');
  p.P.drawBar(); p.P.render();
  assert.deepEqual([...picture('libSpotify'), bar()], [true, true, true]);
  p.card('libSpotify', 'sp:road').children[1].click();
  p.menus[0].find((x) => x.label === 'Edit cover').run();
  assert.deepEqual(p.asked, [['cover', 'sp:road', 'Road']]);
  const before = p.card('libSpotify', 'sp:road');
  p.cover('sp:road', true);
  assert.deepEqual([...picture('libSpotify'), bar()], [false, false, false]);
  assert.deepEqual(p.cardsIn('libSpotify'), ['sp:road', 'sp:bare'], 'it stays among Spotify\'s');
  const made = p.card('libSpotify', 'sp:road');
  assert.notEqual(made, before);
  p.cover('sp:road', true); // (changed: a card not in sight now isn't kept with the old one)
  assert.notEqual(p.card('libSpotify', 'sp:road'), made);
  p.cover('sp:road', false);
  assert.deepEqual([...picture('libSpotify'), bar()], [true, true, true]);
});

test('the page of a Spotify playlist shows a made cover as its own, not as Spotify\'s', () => {
  const p = page();
  p.context.current = 'detail';
  p.context.detailItem = { sp: 'road', title: 'Road', art: 'https://spotify/r' };
  const art = () => p.$('detailArt').classList.contains('sp');
  p.P.markPage();
  assert.equal(art(), true);
  p.cover('sp:road', true);
  assert.equal(art(), false);
  p.cover('sp:road', false);
  assert.equal(art(), true);
});

test('which playlist is playing is noted, once in a while: not a radio, not under a mixed one or a Spotify song', () => {
  const p = page(), on = (s) => p.P.onState({ playing: true, playlistId: '', ...s });
  on({ playlistId: 'RDAMVMx' }); on({ playlistId: 'PLz', playing: false }); on({ playlistId: 'PLz', source: 'spotify' });
  assert.equal(p.saved.listHeard, undefined);
  on({ playlistId: 'PLz' });
  const first = p.saved.listHeard['l:VLPLz'];
  assert.ok(first > 0);
  on({ playlistId: 'PLz' });
  assert.equal(p.saved.listHeard['l:VLPLz'], first);
  p.context.Mixes.running = { id: 'mine' };
  on({ playlistId: 'PLq' });
  assert.deepEqual(Object.keys(p.saved.listHeard), ['l:VLPLz', 'm:mine']);
});

// ---------- a playlist on both services ----------
// Like the person's own: a playlist without a link, another of the same name linked with Spotify's, and Spotify's.
const twins = (more = {}) => page({
  items: ['VLold', 'VLnew'], sp: [{ id: 'spo', name: 'All', art: 'https://spotify/a', count: 489 }, { id: 'chill', name: 'Chill', art: 'https://spotify/c', count: 31 }],
  links: [{ yt: { id: 'new', name: 'All' }, sp: { id: 'spo', name: 'All' } }], ...more,
});
const barOf = (p, key) => p.$('railLists').children.find((b) => b.dataset.key === key);

test('the bar takes Spotify’s playlists, and shows a linked pair once, whichever of the two was pinned', () => {
  const both = [e('l:a', { twin: 'sp:s' }), e('sp:s', { twin: 'l:a' }), e('sp:t'), e('l:b')];
  assert.equal(keys(M.bar(both, ['sp:s', 'l:b', 'l:a', 'sp:t', 'l:gone'])), 'l:a l:b sp:t');
  assert.equal(keys(M.bar(both.slice(1), ['sp:s'])), 'sp:s'); // (the other one is hidden or gone)
  const p = twins({ kept: { pinnedLists: ['l:VLold', 'sp:spo', 'sp:chill'] } });
  p.P.drawBar();
  assert.deepEqual(p.cardsIn('railLists'), ['l:VLold', 'l:VLnew', 'sp:chill']);
  assert.deepEqual(['l:VLold', 'l:VLnew', 'sp:chill'].map((k) => barOf(p, k).title), ['VLold, on YouTube Music', 'VLnew, on YouTube Music and Spotify', 'Chill, on Spotify']);
  // Only the linked one has Spotify's mark, and nothing is ever drawn over a cover of Spotify's.
  assert.deepEqual(['l:VLold', 'l:VLnew', 'sp:chill'].map((k) => barOf(p, k).children.some((c) => c.className === 'railtoo')), [false, true, false]);
});

test('a linked pair is pinned and unpinned as one', () => {
  const p = twins({ kept: { pinnedLists: ['l:VLold', 'l:VLnew'] } });
  barOf((p.P.drawBar(), p), 'l:VLnew').listeners.contextmenu({ preventDefault() {}, stopPropagation() {} });
  assert.ok(p.menus[0].some((x) => x.label === 'Open the Spotify one'));
  p.menus[0].find((x) => x.label === 'Unpin from the left bar').run();
  assert.deepEqual(p.saved.pinnedLists, ['l:VLold']);
});

test('the bar opens the half that songs play from, and the other one is in the menu', () => {
  const p = twins({ kept: { pinnedLists: ['l:VLnew', 'l:VLold'], spotifyFirst: true } });
  p.P.drawBar();
  barOf(p, 'l:VLnew').click(); barOf(p, 'l:VLold').click();
  assert.deepEqual(p.opened, ['spo', 'VLold']);
  p.saved.spotifyFirst = false;
  barOf(p, 'l:VLnew').click();
  assert.equal(p.opened.at(-1), 'VLnew');
  // Without internet: YouTube Music's, whose downloaded songs play.
  p.saved.spotifyFirst = p.context.offline = true;
  barOf(p, 'l:VLnew').click();
  assert.equal(p.opened.at(-1), 'VLnew');
  p.context.offline = false;
  barOf(p, 'l:VLnew').click();
  assert.equal(p.opened.at(-1), 'spo');
  // Spotify switched off: YouTube Music's, and not a word about the other.
  p.saved.spotifyFirst = true;
  p.context.$('spotifyOn').checked = false;
  p.context.spotifyHomeLists = () => [];
  p.P.drawBar();
  barOf(p, 'l:VLnew').click();
  assert.deepEqual([p.opened.at(-1), barOf(p, 'l:VLnew').title], ['VLnew', 'VLnew, on YouTube Music']);
});

test('the window behind the bar’s last button: every playlist once, and a click puts it on the bar or takes it off', () => {
  const p = twins({ kept: { pinnedLists: ['l:VLold'] } });
  p.$('barDialog').showModal = () => { p.shown = true; };
  p.P.drawBar();
  p.$('railLists').children.at(-1).click();
  const rows = p.$('barList').children.filter((r) => r.dataset.key), row = (k) => rows.find((r) => r.dataset.key === k);
  assert.equal(p.shown, true);
  assert.deepEqual(rows.map((r) => [r.dataset.key, r.classList.contains('on')]), [['l:VLnew', false], ['l:VLLM', false], ['l:VLold', true], ['sp:chill', false]]);
  row('sp:chill').click(); row('l:VLnew').click(); row('l:VLold').click();
  assert.deepEqual(p.saved.pinnedLists, ['sp:chill', 'l:VLnew']);
  assert.deepEqual(p.cardsIn('railLists'), ['l:VLnew', 'sp:chill']);
  assert.equal(row('l:VLold').classList.contains('on'), false);
});

test('last played counts for both halves of a linked playlist, not for another one of the same name', () => {
  assert.equal(M.lastOf({ 'l:a': 5, 'sp:s': 9 }, 'l:a', 'sp:s'), 9);
  assert.equal(M.lastOf({ 'l:a': 5 }, 'l:a', ''), 5);
  assert.equal(M.lastOf({}, 'l:a', 'sp:s'), 0);
  const now = Date.now(), p = twins({ kept: { pinnedLists: ['l:VLold'], listHeard: { 'l:VLnew': now - 3 * 86400000, 'l:VLold': now - 3 * 86400000, 'sp:spo': now } } });
  p.context.current = 'detail';
  const says = (id) => { p.context.detailItem = p.context.railItems.find((i) => i.title === id); p.P.markPage(); return p.$('detailLast').textContent; };
  assert.equal(says('VLnew'), 'Last played today.');
  assert.equal(p.$('detailSides').hidden, false);
  assert.equal(says('VLold'), 'Last played 3 days ago.');
  assert.equal(p.$('detailSides').hidden, true);
  // A song picked in a playlist that plays from Spotify counts as the playlist played; a radio or an album doesn't.
  p.P.onFromSpotify('old'); p.P.onFromSpotify('RDx'); p.P.onFromSpotify('OLAKx'); p.P.onFromSpotify(undefined);
  assert.equal(says('VLold'), 'Last played today.');
  assert.deepEqual(Object.keys(p.saved.listHeard).sort(), ['l:VLnew', 'l:VLold', 'sp:spo']);
  assert.match(fs.readFileSync(path.join(root, 'ui/app.js'), 'utf8'), /if \(m\.ok\) \{ clearTimeout\(a\.timer\); spotifyAsk = null; Playlists\.onFromSpotify\(/);
});

test('from one half of a linked playlist to the other, in place', () => {
  const p = twins(), went = [];
  Object.assign(p.context, { current: 'detail', fillDetail: (i) => { went.push(i.sp || i.title); p.context.detailItem = i; } });
  p.context.detailItem = p.context.railItems[1];
  p.$('detailSideYt').click(); p.$('detailSideSp').click(); p.$('detailSideSp').click(); p.$('detailSideYt').click();
  assert.deepEqual(went, ['spo', 'VLnew']);
  assert.equal(p.context.visited.length, 0);
});

test('Home shows a linked pair once too, with both marks, and a click opens the half that songs play from', () => {
  const crate = fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop/ui/crate.js'), 'utf8').replace(/\r\n/g, '\n');
  const code = crate.slice(crate.indexOf('  function playlistEntries() {'), crate.indexOf('  function isPlayingFrom(e) {'));
  const home = (twin) => {
    const opened = [], list = vm.runInNewContext(`${code}; playlistEntries()`, {
      CrateModel: { order: (l) => l }, isPlayingFrom: null, homeRecent: [], browseIdOf: (i) => i.id, isHidden: () => false, railItems: [{ id: 'VLold' }, { id: 'VLnew' }],
      listEntry: (i) => ({ key: 'l:' + i.id, open: () => opened.push('l:' + i.id) }), spotifySongLists: () => [{ id: 'spo' }, { id: 'chill' }], spListEntry: (x) => ({ key: 'sp:' + x.id, spotify: true }),
      Playlists: { twinOf: (k) => twin[k] || '', openPairOf: (k) => opened.push('pair ' + k) },
    });
    list.filter((x) => x.open).forEach((x) => x.open());
    return [[...list].map((x) => x.key + (x.pair ? ' both' : '')), opened];
  };
  assert.deepEqual(home({ 'l:VLnew': 'sp:spo', 'sp:spo': 'l:VLnew' }), [['l:VLold', 'l:VLnew both', 'sp:chill'], ['l:VLold', 'pair l:VLnew']]);
  assert.deepEqual(home({})[0], ['l:VLold', 'l:VLnew', 'sp:spo', 'sp:chill']);
});
test('the line under a playlist on both services is short enough to be read whole: its marks say the rest', () => {
  const p = twins();
  p.P.render();
  assert.match(p.card('libPinned', 'l:VLnew').textContent, /12 songs/);
  assert.doesNotMatch(p.card('libPinned', 'l:VLnew').textContent, /both services/);
});

// ---------- what is asked of YouTube Music ----------
test('making an empty playlist and renaming one: only well-formed ids and names go out', () => {
  const bridge = fs.readFileSync(path.join(root, 'bridge/player-bridge.js'), 'utf8').replace(/\r\n/g, '\n');
  const from = bridge.indexOf('  const ACTIONS = {'), end = bridge.indexOf('\n  };', from) + 5;
  const A = JSON.parse; // (plain copies, as the code runs in a room of its own)
  const { make } = vm.runInNewContext(`const isId = (s) => typeof s === 'string' && /^[\\w-]+$/.test(s), isSetId = isId;\n${bridge.slice(from, end)}\n;({ make: (k, q) => JSON.stringify(ACTIONS[k](q)) })`);
  assert.deepEqual(A(make('create', { title: ' Road ' })), ['/playlist/create', { title: 'Road', privacyStatus: 'PRIVATE' }]);
  assert.deepEqual(A(make('create', { title: 'Road', videoId: 'v1' }))[1].videoIds, ['v1']);
  assert.equal(A(make('create', { title: 'Road', videoId: 'a b' })), false);
  assert.deepEqual(A(make('rename', { playlistId: 'PL1', title: 'New ' })), ['/browse/edit_playlist', { playlistId: 'PL1', actions: [{ action: 'ACTION_SET_PLAYLIST_NAME', playlistName: 'New' }] }]);
  assert.equal(!A(make('rename', { playlistId: 'PL 1', title: 'New' })) && !A(make('rename', { playlistId: 'PL1', title: ' ' }) || '""'), true);
});
