// Tests for the main playlist (ui/mainlist.js): where a clicked song is looked for, what counts as the same song, and
// what happens when it can't start there. Everything the page has is a stand-in: nothing is played or asked for.
// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ui = path.join(__dirname, '../src/YTMusicDesktop/ui');
const read = (f) => fs.readFileSync(path.join(ui, f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), stats = read('stats.js'), code = read('mainlist.js');
const cut = (s, from, to) => { const a = s.indexOf(from), b = s.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return s.slice(a, b); };
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
// (The pieces of app.js and stats.js the matching uses, as they have them.)
const HELPERS = [line('foldName'), line('coreTitle'), line('artistsOf'), cut(app, 'const lengthIn', 'const ytTwins'), cut(app, 'const isLiveOne', '// What a title says beside'),
  cut(app, 'const KINDS', 'function spotifyFirst'), cut(stats, '  const SAME_RECORDING', "  // Spotify's entries are added")].join('\n');
const names = vm.runInNewContext(`${HELPERS}; ({ nameOf, sameSong, isLive: isLiveOne })`);
const M = require(path.join(ui, 'mainlist.js'));

const yt = (id, artist, title, dur = 0, more = {}) => ({ ids: [M.ytId(id)], title, artist, dur, ...more });
const sp = (album, track, artist, title, dur = 0) => ({ ids: [M.spTrack(track), M.spPlace(album, title)], title, artist, dur, track });
const list = (key, ...songs) => M.ready({ key, name: key, songs }, names);
const found = (song, main, ...others) => { const r = M.find(song, M.order({ main, yt: others, mix: [], sp: [] }, false), names); return r && `${r.list.key} ${r.at}`; };
const other = yt('x', 'Queen', 'Bohemian Rhapsody', 354);

test('the main playlist first, then the others in order, and nothing when it is nowhere', () => {
  const song = yt('n1', 'Linkin Park', 'Numb', 187);
  const main = list('main', other, song), a = list('a', song), b = list('b', other, song);
  assert.equal(found(song, main, a, b), 'main 1');
  assert.equal(found(song, list('main', other), a, b), 'a 0');
  assert.equal(found(song, null, b, a), 'b 1');
  assert.equal(found(song, list('main', other), list('a', other)), null);
  assert.equal(found(song, null), null);
});

test('the version clicked wins, but the main playlist wins over it', () => {
  const clicked = yt('v2', 'Linkin Park', 'Numb', 187), upload = yt('v1', 'Linkin Park', 'Numb', 187);
  assert.equal(found(clicked, list('main', upload, clicked)), 'main 1');
  assert.equal(found(clicked, list('main', upload), list('a', clicked)), 'main 0');
  assert.equal(found(clicked, null, list('a', upload), list('b', clicked)), 'b 0');
});

test('another upload, the album version instead of the video, a remaster', () => {
  const video = yt('v', 'Linkin Park', 'Numb (Official Music Video) [4K UPGRADE]', 187, { video: true });
  assert.equal(found(yt('v', 'Linkin Park', 'Linkin Park - Numb (Official HD Video)', 225, { video: true }), list('main', other, yt('s', 'Linkin Park', 'Numb', 187))), 'main 1');
  assert.equal(found(yt('v', 'Queen', 'Bohemian Rhapsody (Official Video)', 360, { video: true }), list('main', yt('s', 'Queen', 'Bohemian Rhapsody - Remastered 2011', 354))), 'main 0');
  assert.equal(found(yt('s', 'Linkin Park', 'Numb'), list('main', yt('v', 'Linkin Park', 'Numb (Album Version)', 187))), 'main 0');
  assert.equal(found(video, list('main', yt('v2', 'JAY-Z & Linkin Park', 'Numb / Encore', 205))), null);
});

test('a live, remixed, sped up or acoustic one is another song, with or without a length', () => {
  for (const dur of [0, 187]) {
    for (const title of ['Numb (Live)', 'Numb - Live at Milton Keynes', 'Numb (Remix)', 'Numb (Sped Up)', 'Numb - Slowed + Reverb', 'Numb (Acoustic)', 'Numb (Karaoke Version)']) {
      assert.equal(found(yt('n', 'Linkin Park', 'Numb', dur), list('main', yt('m', 'Linkin Park', title, dur))), null, title);
      assert.equal(found(yt('m', 'Linkin Park', title, dur), list('main', yt('n', 'Linkin Park', 'Numb', dur))), null, title);
    }
  }
  assert.equal(found(yt('n', 'Linkin Park', 'Numb'), list('main', yt('m', 'Linkin Park', 'Numb', 200, { album: 'Live in Texas' }))), null);
  assert.equal(found(yt('n', 'Linkin Park', 'Numb (Live)'), list('main', yt('m', 'Linkin Park', 'Numb (Live)'))), 'main 0');
  assert.equal(found(yt('n', 'Linkin Park', 'Numb', 187), list('main', yt('m', 'Linkin Park', 'Numb', 260))), null); // (much longer)
});

test('the same name by somebody else, or with another guest', () => {
  assert.equal(found(yt('a', 'Adele', 'Hello', 295), list('main', yt('b', 'Lionel Richie', 'Hello', 250))), null);
  const jid = yt('b', 'Imagine Dragons', 'Enemy (with JID)', 173), solo = yt('c', 'Imagine Dragons', 'Enemy', 173);
  assert.equal(found(yt('a', 'Imagine Dragons, JID', 'Enemy (with JID)', 173), list('main', solo)), null);
  assert.equal(found(yt('a', 'Imagine Dragons', 'Enemy', 173), list('main', jid, solo)), 'main 1');
  assert.equal(found(yt('a', 'Imagine Dragons', 'Enemy', 173), null, list('a', jid), list('b', solo)), 'b 0');
  assert.equal(found(yt('a', 'Imagine Dragons', 'Enemy', 173), list('main', jid), list('b', yt('a', 'Imagine Dragons', 'Enemy', 173))), 'b 0');
  // (One artist is all that's said of it: the version with the guest, when there's no other.)
  assert.equal(found(yt('a', 'Flo Rida', 'Right Round', 205), list('main', yt('b', 'Flo Rida', 'Right Round (feat. Kesha)', 205))), 'main 0');
  // (Two artists said of it, and a guest only in the playlist's: the same, and never the other way round.)
  const heist = yt('b', 'Macklemore, Ryan Lewis, Macklemore & Ryan Lewis, Ray Dalton', "Can't Hold Us (feat. Ray Dalton)", 258), bare = yt('a', 'Macklemore & Ryan Lewis', "Can't Hold Us", 258);
  assert.equal(found(bare, list('main', heist)), 'main 0');
  assert.equal(found(heist, list('main', bare)), null);
  assert.equal(found(yt('a', 'Clean Bandit, Sean Paul', 'Rockabye (feat. Sean Paul)', 251), list('main', yt('b', 'Clean Bandit', 'Rockabye (Official Video)', 255, { video: true }))), 'main 0');
  assert.equal(found(yt('a', 'Black Eyed Peas', 'Pump It', 213), list('main', yt('b', 'The Black Eyed Peas', 'Pump It', 213))), 'main 0');
  assert.equal(found(yt('a', 'Imagine Dragons & JID', 'Enemy', 173), list('main', yt('b', 'Imagine Dragons, JID', 'Enemy (with JID)', 173))), 'main 0');
});

test('the nearest in length when several fit', () => {
  const l = list('main', yt('a', 'Eagles', 'Hotel California', 380), yt('b', 'Eagles', 'Hotel California', 391));
  assert.equal(found(yt('c', 'Eagles', 'Hotel California', 391), l), 'main 1');
});

test('a song of the other service', () => {
  const s = sp('A'.repeat(22), 'T'.repeat(22), 'Linkin Park', 'Numb', 185);
  assert.equal(found(yt('n', 'Linkin Park', 'Numb', 187), list('main', s)), 'main 0');
  assert.equal(found({ ids: [M.spPlace('A'.repeat(22), 'Numb')], title: 'Numb', artist: 'Linkin Park' }, list('a', yt('n', 'Linkin Park', 'Numb', 187)), list('b', s)), 'a 0');
  // (Known as each other's twin, though their names are written differently.)
  assert.equal(found({ ids: [M.spPlace('B'.repeat(22), 'Đurđevdan')], twins: [M.ytId('d')], title: 'Đurđevdan', artist: 'Bijelo Dugme' }, list('main', yt('d', 'Bijelo dugme', 'Ђурђевдан', 230))), 'main 0');
});

test('which service goes first among the others', () => {
  const all = { main: 'main', partner: 'same', yt: ['y'], mix: ['m'], sp: ['s'] };
  assert.deepEqual(M.order(all, false), [['main'], ['y', 'm', 's']]);
  assert.deepEqual(M.order(all, true), [['same'], ['main'], ['s'], ['y', 'm']]);
  assert.deepEqual(M.order({ yt: [], mix: [], sp: [], main: null, partner: null }, true), []);
});

test('a linked playlist plays from its twin on Spotify', () => {
  const link = { sp: { id: 'L' }, mem: { pairs: [['v1', 't1'], ['v2', 't2']], last: { sp: ['t0', 't2'] } } };
  assert.deepEqual(M.onSpotify(link, 'v2', null), { playlist: 'L', track: 't2', at: 1 });
  assert.deepEqual(M.onSpotify(link, 'v2', [{ id: 't2' }]), { playlist: 'L', track: 't2', at: 0 });
  assert.equal(M.onSpotify(link, 'v2', [{ id: 't1' }]), null); // (taken out of it since)
  assert.equal(M.onSpotify(link, 'v9', null), null);
  assert.equal(M.onSpotify(null, 'v2', null), null);
});

// ---------- the clicks: the whole script, with a made-up page around it ----------
const LIST = 'S'.repeat(22), DJ = '37i9dQZF1EYkqdzj' + 'x'.repeat(6);
const listItem = (id, title) => ({ title, endpoint: { browseEndpoint: { browseId: 'VL' + id } } });
const row = (id, title, artist, time, playlistId, more = {}) => ({ id, title, time, artists: [{ name: artist }], endpoint: { watchEndpoint: { videoId: id, ...(playlistId ? { playlistId, playlistSetVideoId: 'set' + id } : {}) } }, ...more });
const loose = (id, title, artist, time = '') => row(id, title, artist, time);
const kept = (...items) => ({ at: Date.now(), shelves: [{ title: '', items }] });

async function page({ choice = { key: 'yt:PLmain', name: 'Main' }, saved = {}, lists = {}, hidden = [], mixes = [], spotifyOn = true, songs = null, screen = 'home' } = {}) {
  const sent = [], toasts = [], timers = [], asked = [], elements = {};
  const element = () => ({ checked: false, value: '', textContent: '', children: [], handlers: {}, append(...c) { this.children.push(...c); }, replaceChildren(...c) { this.children = c; }, addEventListener(t, fn) { this.handlers[t] = fn; } });
  const data = { mainList: choice, ...saved };
  const context = vm.createContext({
    Downloads: { songsIn: (s) => parseInt((/(\d+) (?:tracks|songs)/.exec(s || '') || [])[1] || '0', 10) }, I18N: { tr: (s) => s }, songsText: (n) => `${n} songs`,
    console, Date, module: undefined, document: { hidden: false },
    $: (id) => (elements[id] = elements[id] || element()), make: element, setText: (e, t) => { e.textContent = t; },
    stored: (k, d) => (k in data ? data[k] : d), store: (k, v) => { data[k] = v; }, testCopy: false,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout: (n) => { if (timers[n - 1]) timers[n - 1].fn = null; },
    setInterval: (fn) => { context.tick = fn; return 0; }, requestIdleCallback: () => 0,
    indexedDB: { open() { const r = {}; setImmediate(() => r.onerror()); return r; } },
    railItems: [listItem('PLmain', 'Main'), listItem('PLgym', 'Gym'), listItem('PLold', 'Old')], isHidden: (i) => hidden.includes(i.title),
    browseIdOf: (i) => (i.endpoint && i.endpoint.browseEndpoint && i.endpoint.browseEndpoint.browseId) || '',
    Lists: { get: (k) => lists[k.replace('browse:VL', '')] || null, refresh: (key) => { asked.push(key); } },
    Mixes: { list: () => mixes, onPlayAsked() {}, play: (id, at) => sent.push(['mix', id, at]) },
    PlLink: { homeSongs: async (id) => { asked.push('sp:' + id); return { ok: false }; } },
    SpPageModel: require(path.join(ui, 'sppage.js')),
    spotifyHomeLists: () => (spotifyOn ? [{ id: DJ, name: 'DJ' }, { id: LIST, name: 'Road trip' }] : []), isSpotifyDj: (id) => id.startsWith('37i9dQZF1EYkqdzj'),
    SpotifyRest: vm.runInNewContext(read('spotifyrest.js') + ';SpotifyRest', { performance: { now: () => context.clock } }), clock: 1000,
    noteSpotifyCounts() {}, keptTwin: () => null, dropSpotifyAsk() { sent.push(['drop']); }, spotifyAsk: null,
    current: screen, offline: false, state: {}, lastStateSeen: { signedIn: true }, toast: (t) => toasts.push(t),
  });
  context.window = context;
  const notes = [];
  context.send = (cmd, value, id) => { if (cmd === 'uiProblem') { notes.push(id); return; } context.MainList.onSend(cmd); sent.push([cmd, JSON.parse(id || 'null')]); };
  context.$('spotifyOn').checked = spotifyOn;
  vm.runInContext(`${HELPERS}; var Stats = { nameOf, sameSong };\n${code}`, context);
  const L = context.MainList;
  if (songs) L.keep(LIST, songs);
  await new Promise((r) => setImmediate(r));
  const before = (item) => () => sent.push(['before', item.id || item.title]);
  return {
    L, context, sent, notes, tick: () => context.tick(), toasts, timers, asked, data,
    click: (item) => L.takesItem(item, before(item)),
    clickSp: (x) => L.takesSpotify(x, before(x)),
    plays: () => JSON.parse(JSON.stringify(sent.filter(([c]) => c !== 'drop'))),
  };
}
const NUMB = { PLmain: kept(row('q', 'Bohemian Rhapsody', 'Queen', '5:54', 'PLmain'), row('n', 'Numb', 'Linkin Park', '3:07', 'PLmain')), PLgym: kept(row('e', 'In the End', 'Linkin Park', '3:36', 'PLgym')) };
const ROAD = [{ id: 'T'.repeat(22), title: 'Believer', artist: 'Imagine Dragons', albumId: 'A'.repeat(22), dur: 204 }];

test('off, nothing is taken', async () => {
  const p = await page({ choice: null, lists: NUMB, songs: ROAD });
  assert.equal(p.click(loose('n', 'Numb', 'Linkin Park')), false);
  assert.deepEqual(p.plays(), []);
});

test('a song in the main playlist starts at its place there, one in another starts there', async () => {
  const p = await page({ lists: NUMB });
  assert.equal(p.click(loose('n9', 'Numb (Official Music Video)', 'Linkin Park', '3:08')), true);
  assert.equal(p.click(loose('e', 'In the End', 'Linkin Park')), true);
  assert.equal(p.click(loose('z', 'Shape of You', 'Ed Sheeran')), false);
  assert.deepEqual(p.plays(), [
    ['play', { watchEndpoint: { videoId: 'n', playlistId: 'PLmain', playlistSetVideoId: 'setn' } }],
    ['play', { watchEndpoint: { videoId: 'e', playlistId: 'PLgym', playlistSetVideoId: 'sete' } }],
  ]);
  assert.deepEqual(p.toasts, ['Playing from Main', 'Playing from Gym']);
});

test('hidden playlists are left out, unless one is the main playlist', async () => {
  const other1 = await page({ lists: NUMB, hidden: ['Gym'] });
  assert.equal(other1.click(loose('e', 'In the End', 'Linkin Park')), false);
  const main = await page({ lists: NUMB, hidden: ['Main'] });
  assert.equal(main.click(loose('n', 'Numb', 'Linkin Park')), true);
});

test('what already has its own list is left alone', async () => {
  const numb = loose('n', 'Numb', 'Linkin Park');
  for (const screen of ['detail', 'artist', 'downloads', 'playing']) assert.equal((await page({ lists: NUMB, screen })).click(numb), false, screen);
  const p = await page({ lists: NUMB });
  assert.equal(p.click(row('n', 'Numb', 'Linkin Park', '3:07', 'PLold')), false); // (a row on Home with a playlist's songs)
  assert.equal(p.click(row('n', 'Numb', 'Linkin Park', '3:07', 'LM')), false);
  assert.equal(p.click({ title: 'Meteora', endpoint: { browseEndpoint: { browseId: 'MPREb_x' } }, play: { watchPlaylistEndpoint: { playlistId: 'OLAK' } } }), false);
  p.L.asIs(() => assert.equal(p.click(numb), false)); // (an album played by its first song)
  assert.equal(p.click(row('n', 'Numb', 'Linkin Park', '3:07', 'RDAMVMn')), true); // (a radio isn't a playlist of theirs)
});

test('a row on Home with a playlist\'s songs keeps its playlist when songs play from Spotify first', async () => {
  const numb = row('n', 'Numb', 'Linkin Park', '3:07', 'PLold'), saved = { spotifyFirst: true };
  const p = await page({ lists: NUMB, saved });
  assert.equal(p.click(numb), true);
  assert.equal(p.plays()[0][1].watchEndpoint.playlistId, 'PLold');
  assert.deepEqual(p.toasts, ['Playing from Old']);
  assert.equal((await page({ lists: NUMB, saved, screen: 'library' })).click(numb), false);
  assert.equal((await page({ lists: NUMB, saved, choice: null })).click(numb), false);
});

test('reading the main playlist on Spotify, cut short by a song looked for there, goes on soon', async () => {
  const main = { key: 'sp:' + LIST, name: 'Road trip' }, reads = async (why) => {
    const p = await page({ choice: main });
    p.context.PlLink.homeSongs = async () => { p.asked.push('read'); return { ok: false, why }; };
    for (let i = 0; i < 2; i++) { p.tick(); await new Promise((r) => setImmediate(r)); }
    p.context.current = 'settings';
    p.L.showSetting();
    return [p.asked.length, p.context.$('mainListSays').textContent];
  };
  assert.deepEqual(await reads('moved'), [2, 'Reading its songs…']);
  assert.deepEqual(await reads('notFound'), [1, 'Its songs couldn\'t be read. telnes tries again later.']);
});

test('a main playlist renamed since it was picked is called by its new name', async () => {
  const p = await page({ choice: { key: 'yt:PLgym', name: 'Old gym name' }, lists: NUMB });
  p.tick();
  p.click(loose('e', 'In the End', 'Linkin Park'));
  assert.deepEqual(p.toasts, ['Playing from Gym']);
  assert.equal(p.data.mainList.name, 'Gym');
  const gone = await page({ choice: { key: 'yt:PLgone', name: 'Gone' } }); // (not in the list, or the list isn't here yet)
  gone.tick();
  assert.equal(gone.data.mainList.name, 'Gone');
});

test('a main playlist YouTube Music can\'t read isn\'t "being read" for ever', async () => {
  const p = await page({ choice: { key: 'yt:PLgone', name: 'Gone' } });
  let answer = null;
  p.context.Lists.refresh = (key, query, o) => { if (key.endsWith('PLgone')) answer = o; };
  p.context.current = 'settings';
  p.L.showSetting();
  assert.equal(p.context.$('mainListSays').textContent, 'Reading its songs…');
  p.tick();
  answer.failed();
  assert.equal(p.context.$('mainListSays').textContent, 'Its songs couldn\'t be read. telnes tries again later.');
});

test('the list under the search box counts as Search, on any screen', async () => {
  const p = await page({ lists: NUMB, screen: 'detail' });
  p.L.fromSearch(() => assert.equal(p.click(row('n', 'Numb', 'Linkin Park', '3:07', 'LM')), true));
  assert.equal(p.click(loose('n', 'Numb', 'Linkin Park')), false);
});

test('from a Spotify playlist: said once it plays', async () => {
  const p = await page({ lists: NUMB, songs: ROAD });
  assert.equal(p.click(loose('b', 'Believer', 'Imagine Dragons', '3:24')), true);
  assert.deepEqual(p.plays(), [['spotifyPlayList', { playlist: LIST, track: 'T'.repeat(22), at: 0, quick: true }]]);
  assert.deepEqual(p.toasts, []);
  assert.equal(p.L.onPlayed({ list: 'other', ok: true }), false);
  assert.equal(p.L.onPlayed({ list: LIST, ok: true, why: '' }), true);
  assert.deepEqual(p.toasts, ['Playing from Road trip']);
  assert.equal(p.L.onPlayed({ list: LIST, ok: true, why: '' }), false); // (its own page asked for this one)
});

test('when Spotify can\'t start it there, or doesn\'t answer, the song plays as before', async () => {
  const p = await page({ songs: ROAD }), believer = loose('b', 'Believer', 'Imagine Dragons');
  p.click(believer);
  assert.equal(p.L.onPlayed({ list: LIST, ok: false, why: 'elsewhere' }), true);
  assert.deepEqual(p.plays().slice(1), [['before', 'b']]);
  p.click(believer);
  p.timers.filter((t) => t.fn && t.ms === 25000).forEach((t) => t.fn());
  assert.deepEqual(p.plays().slice(3), [['before', 'b']]);
  assert.match(p.toasts.at(-1), /^Spotify isn't starting songs right now/);
  assert.deepEqual(p.notes, ['spotify did not start a song from its playlist: elsewhere', 'spotify did not start a song from its playlist: noAnswer']);
  // (Left alone for a few minutes then: the next click plays at once, without a try there.)
  assert.equal(p.click(believer), false);
  assert.equal(p.clickSp({ id: 'Y'.repeat(22), title: 'Yellow', artist: 'Coldplay', list: LIST, listName: 'Road trip', at: 4 }), false);
  p.context.clock += 4 * 60000;
  // (It plays already, only the answer was late.)
  p.click(believer);
  p.context.state = { source: 'spotify', playing: true, title: 'Believer' };
  p.timers.filter((t) => t.fn && t.ms === 25000).forEach((t) => t.fn());
  assert.equal(p.plays().length, 5);
});

test('a song whose row isn\'t in the Spotify playlist: its own place there is handed on, only for that try', async () => {
  const p = await page({ songs: ROAD }), seen = [];
  const again = () => { seen.push(p.L.there && { ...p.L.there }); p.context.spotifyAsk = { playing: true }; };
  p.L.takesItem(loose('b', 'Believer', 'Imagine Dragons'), again);
  p.L.onPlayed({ list: LIST, ok: false, why: 'notFound' });
  assert.deepEqual(seen, [{ album: 'A'.repeat(22), track: 'T'.repeat(22), title: 'Believer', dur: 204 }]);
  assert.equal(p.L.there, null);
  assert.equal(p.toasts.at(-1), 'Couldn\'t start it from Road trip. Trying the song by itself…');
  assert.equal(p.context.SpotifyRest.on, false);
  p.context.spotifyAsk = null;
  p.L.takesItem(loose('b', 'Believer', 'Imagine Dragons'), () => seen.push(p.L.there));
  p.L.onPlayed({ list: LIST, ok: false, why: 'unavailable' }); // (greyed out there: another release is looked for)
  assert.equal(seen[1], null);
});

test('while Spotify doesn\'t start songs, a main playlist on YouTube Music still plays', async () => {
  const p = await page({ lists: NUMB, songs: ROAD });
  p.context.SpotifyRest.failed('notStarted');
  assert.equal(p.click(loose('n', 'Numb', 'Linkin Park')), true);
  assert.equal(p.plays()[0][1].watchEndpoint.playlistId, 'PLmain');
  assert.equal(p.click(loose('b', 'Believer', 'Imagine Dragons')), false); // (only in the one on Spotify)
});

test('something else played meanwhile: the first one isn\'t started after all', async () => {
  const p = await page({ lists: NUMB, songs: ROAD });
  p.click(loose('b', 'Believer', 'Imagine Dragons'));
  p.click(loose('n', 'Numb', 'Linkin Park'));
  assert.equal(p.timers.some((t) => t.fn && t.ms === 25000), false);
  assert.equal(p.L.onPlayed({ list: LIST, ok: false, why: 'notFound' }), false);
  assert.equal(p.plays().some(([c]) => c === 'before'), false);
});

test('Spotify songs: found on either service, and a row of a Spotify playlist plays from it', async () => {
  const p = await page({ lists: NUMB });
  assert.equal(p.clickSp({ albumId: 'B'.repeat(22), title: 'Numb', artist: 'Linkin Park' }), true);
  assert.equal(p.plays()[0][1].watchEndpoint.playlistId, 'PLmain');
  assert.equal(p.clickSp({ albumId: 'B'.repeat(22), title: 'Yellow', artist: 'Coldplay' }), false);
  assert.equal(p.clickSp({ id: 'Y'.repeat(22), title: 'Yellow', artist: 'Coldplay', list: LIST, listName: 'Road trip', at: 4 }), true);
  assert.deepEqual(p.plays()[1], ['spotifyPlayList', { playlist: LIST, track: 'Y'.repeat(22), at: 4, quick: true }]);
});

test('with Spotify off its playlists aren\'t used', async () => {
  const p = await page({ songs: ROAD, spotifyOn: false, choice: { key: 'sp:' + LIST, name: 'Road trip' } });
  assert.equal(p.click(loose('b', 'Believer', 'Imagine Dragons')), false);
});

test('songs from Spotify first: a linked main playlist plays from its twin there', async () => {
  const link = { yt: { id: 'PLmain', name: 'Main' }, sp: { id: LIST, name: 'Main' }, mem: { pairs: [['n', 'N'.repeat(22)]], last: { sp: ['N'.repeat(22)] } } };
  const first = await page({ lists: NUMB, saved: { spotifyFirst: true, plLinks: [link] } });
  first.click(loose('n', 'Numb', 'Linkin Park'));
  first.click(loose('q', 'Bohemian Rhapsody', 'Queen')); // (not on Spotify: from YouTube Music)
  assert.deepEqual(first.plays().map(([c]) => c), ['spotifyPlayList', 'play']);
  const not = await page({ lists: NUMB, saved: { plLinks: [link] } });
  not.click(loose('n', 'Numb', 'Linkin Park'));
  assert.deepEqual(not.plays().map(([c]) => c), ['play']);
});

test('songs from Spotify first: the same playlist there goes before the main one, linked or not', async () => {
  const songs = [['Believer', 'Imagine Dragons'], ['Numb', 'Linkin Park'], ['Yellow', 'Coldplay'], ['Hello', 'Adele']];
  const there = (some) => some.map(([title, artist], i) => ({ id: String(i).repeat(22), title, artist, albumId: 'A'.repeat(22), dur: 200 }));
  const here = { PLmain: kept(...songs.map(([title, artist], i) => row('v' + i, title, artist, '3:20', 'PLmain'))), PLgym: kept(row('g', 'In the End', 'Linkin Park', '3:36', 'PLgym')) };
  const first = { spotifyFirst: true }, numb = loose('v1', 'Numb', 'Linkin Park', '3:20');
  const p = await page({ lists: here, saved: first, songs: there(songs) });
  p.click(numb); // (the very version clicked is on YouTube Music, but Spotify is where songs play)
  assert.deepEqual(p.plays(), [['spotifyPlayList', { playlist: LIST, track: '1'.repeat(22), at: 1, quick: true }]]);
  p.context.current = 'settings';
  p.L.showSetting();
  assert.equal(p.context.$('mainListSays').textContent, '4 songs ready on YouTube Music, 4 on Spotify');
  // One with only a few of the same songs isn't the same playlist: the main one goes first...
  const few = await page({ lists: here, saved: first, songs: there(songs.slice(1, 2)) });
  few.click(numb);
  assert.equal(few.plays()[0][0], 'play');
  // ...but any on Spotify goes before the others on YouTube Music.
  const gym = await page({ lists: here, saved: first, songs: there([['In the End', 'Linkin Park']]) });
  gym.click(loose('g', 'In the End', 'Linkin Park'));
  assert.equal(gym.plays()[0][0], 'spotifyPlayList');
  // Without "Play songs from Spotify when it has them", YouTube Music's.
  const off = await page({ lists: here, songs: there(songs) });
  off.click(numb);
  assert.equal(off.plays()[0][0], 'play');
});

test('songs from Spotify first: the playlist of the same name there is read first', async () => {
  const p = await page({ choice: { key: 'yt:PLroad', name: 'Road Trip' }, saved: { spotifyFirst: true } });
  p.tick();
  assert.ok(p.asked.includes('sp:' + LIST));
});

test('a mixed playlist plays from the song\'s place', async () => {
  const mix = { id: 'm1', name: 'Both', songs: [{ src: 'sp', album: 'A'.repeat(22), title: 'Believer', artist: 'Imagine Dragons' }, { src: 'yt', id: 'n', title: 'Numb', artist: 'Linkin Park' }] };
  const p = await page({ mixes: [mix], choice: { key: 'mix:m1', name: 'Both' } });
  assert.equal(p.click(loose('n', 'Numb', 'Linkin Park')), true);
  assert.deepEqual(p.plays(), [['mix', 'm1', 1]]);
});

test('a click asks for the main playlist again at most, and picking one is kept with its own name', async () => {
  const p = await page({ lists: NUMB });
  p.click(loose('n', 'Numb', 'Linkin Park'));
  assert.deepEqual(p.asked, ['browse:VLPLmain']);
  const box = p.context.$('mainList');
  p.L.showSetting();
  box.value = 'sp:' + LIST;
  box.handlers.change();
  assert.equal(p.data.mainList.name, 'Road trip');
  box.value = '';
  box.handlers.change();
  assert.equal(p.data.mainList, null);
});

test('two playlists of one name are told apart by how many songs they have', async () => {
  const mix = (id, name, n) => ({ id, name, songs: Array.from({ length: n }, () => ({})) }), p = await page({ mixes: [mix('a', 'All', 466), mix('b', 'All', 480), mix('c', 'Chill', 32)] });
  p.context.make = (tag, cls, text) => ({ text, children: [], append(...c) { this.children.push(...c); } });
  p.L.showSetting();
  assert.deepEqual(p.context.$('mainList').children.at(-1).children.map((o) => o.text), ['All (466 songs)', 'All (480 songs)', 'Chill']);
});
