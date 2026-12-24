// The song waiting to continue after a restart, while YouTube Music's page holds another one: the heart, the menus and
// the mixed playlists are about the song shown (ui/app.js, ui/mixes.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (p) => fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop/ui', p), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), mixes = read('mixes.js');
const cut = (src, from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a + 1); assert.ok(a >= 0 && b > a, from); return src.slice(a, b); };
const ALBUM = 'a'.repeat(22), PARKED = { id: 'parked', title: 'Another one', artist: 'Somebody', source: undefined };
const YT = { id: 'v1', title: 'Hello', artist: 'Adele', dur: 200 }, SP = { id: `sp:${ALBUM}:Hello`, title: 'Hello', artist: 'Adele', dur: 200, source: 'spotify' };

function telnes(lastSong, { resuming = true, seen = PARKED } = {}) {
  const el = () => ({ replaceChildren() {}, append() {}, focus() {}, setAttribute() {}, classList: { toggle() {} }, style: {} });
  const c = {
    lastSong, resuming, lastStateSeen: seen, asked: [], savePop: null, savePopTurn: 0, spotifyTwin: { id: '' }, console,
    state: { id: resuming ? lastSong.id : seen.id, title: resuming ? lastSong.title : seen.title, artist: 'Adele', source: seen.source === 'spotify' ? 'spotify' : 'youtube', dur: 200 },
    $: () => Object.assign(el(), { checked: true }), document: { activeElement: null, querySelector: () => ({}) }, visibleHeart: () => null, placeSavePop() {}, innerHeight: 900,
    saveSection: () => ({ el: el(), loading() {}, note() {} }), loadMixSection() {}, spotifyForSong: () => c.asked.push('look on Spotify'),
    loadYtSection: (ctx, sec, song) => c.asked.push(['yt', song.videoId, song.own]), loadSpotifySection: (ctx, sec, ref) => c.asked.push(['sp', ref && { ...ref }]),
    youTubeTwin: async (s) => { c.asked.push(['twin of', s.title]); return null; }, artistOfItem: () => '', safeArt: (x) => x, queueNow: [],
  };
  const code = [cut(app, 'const isSpotifyId = ', '\n'), app.includes('const shownSong') ? cut(app, 'const shownSong = ', '\n') : '', cut(app, 'function currentItem()', '\n}') + '\n}',
    cut(app, 'function openSavePop(', '\n}') + '\n}', cut(mixes, '  function entryOfNow()', '\n  }') + '\n  }', 'const Mixes = { entryOfNow };', '({ openSavePop, entryOfNow, currentItem })'].join('\n');
  return Object.assign(vm.runInNewContext(code, vm.createContext(c)), { c });
}

test('a YouTube Music song waiting: its own playlists, and never the like of the song in the page', () => {
  const t = telnes(YT);
  t.openSavePop(null);
  assert.deepEqual(t.c.asked[0], ['yt', 'v1', false]);
  assert.equal(t.entryOfNow().id, 'v1');
});
test('a Spotify song waiting is looked for by its album there, and by its name on YouTube Music', () => {
  const t = telnes(SP);
  t.openSavePop(null);
  assert.deepEqual(t.c.asked, [['sp', { album: ALBUM, track: '', title: 'Hello' }], ['twin of', 'Hello']]);
  assert.deepEqual([t.entryOfNow().src, t.entryOfNow().album], ['sp', ALBUM]);
  assert.equal(t.currentItem().id, ''); // (never Spotify's id, for YouTube Music's playlists and downloads)
});
test('a song that plays is as it was', () => {
  const t = telnes(null, { resuming: false, seen: YT });
  t.openSavePop(null);
  assert.deepEqual(t.c.asked[0], ['yt', 'v1', true]);
  const s = telnes(null, { resuming: false, seen: SP });
  s.openSavePop(null);
  assert.deepEqual(s.c.asked[0], ['sp', null]);
});
