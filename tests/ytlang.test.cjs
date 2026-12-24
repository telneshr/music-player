// YouTube Music's page asks in Windows' language, and telnes reads its answers in English (bridge/player-bridge.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const bridge = fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop/bridge/player-bridge.js'), 'utf8').replace(/\r\n/g, '\n');
const cut = (from, to) => { const a = bridge.indexOf(from), b = bridge.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return bridge.slice(a, b); };

test('what telnes asks YouTube Music for comes in English on a Croatian Windows', async () => {
  const cfg = { HL: 'hr' };
  // (As the page does it: a request says the language set at that moment.)
  const page = { networkManager: { fetch: async () => cfg.HL } };
  const wait = vm.runInNewContext(`${cut('  const waitForNetwork = ', '\n  };')}\n  };\nwaitForNetwork`, { $: () => page, window: { ytcfg: { set: (k, v) => { cfg[k] = v; } } }, setTimeout });
  assert.equal(await (await wait()).fetch('/browse', {}), 'en');
});
test('a page without that setting is asked all the same', async () => {
  const wait = vm.runInNewContext(`${cut('  const waitForNetwork = ', '\n  };')}\n  };\nwaitForNetwork`, { $: () => ({ networkManager: 1 }), window: {}, setTimeout });
  assert.equal(await wait(), 1);
});

// ---------- answers telnes can't read, and songs that can't be played any more (2026-12-24) ----------
const text = (t) => (t && t.runs ? t.runs.map((r) => r.text).join('') : (t && t.simpleText) || '');
const reader = (ask) => {
  const posts = [];
  const code = `${cut('  const safeEndpoint', '  // A song as a queue has it.')}\n${cut('  const fetchData = async', '  const cantReachYouTube')}\n${bridge.includes('  const findAll') ? cut('  const findAll', '  const hasKey') : ''}\n${cut('  const hasKey', '  // The top of an artist')}\n({ fetchData, toShelves })`;
  const c = { text, lastThumb: () => '', linksOf: () => ({ artists: [], album: null }), isExplicit: () => false, post: (m) => posts.push(m), requestFor: () => ['/x', {}], isSearch: () => true, askSignedOut: async () => ask, answeredSignedIn: () => false,
    waitForNetwork: async () => ({ fetch: async () => ask }), headerOf: () => null, listDownloadOf: () => '', suggestionsOf: () => [], cantReachYouTube: async () => false };
  return Object.assign(vm.runInNewContext(code, vm.createContext(c)), { posts });
};
const about = { messageRenderer: { button: { buttonRenderer: { text: { simpleText: 'About these results' } } } } }; // (in every search's answer)
const row = (id, more = {}) => ({ musicResponsiveListItemRenderer: { flexColumns: [{ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Song ' + id, navigationEndpoint: { watchEndpoint: { videoId: id } } }] } } }], ...more } });
const grey = (more) => { const r = row('x', more); delete r.musicResponsiveListItemRenderer.flexColumns[0].musicResponsiveListItemFlexColumnRenderer.text.runs[0].navigationEndpoint; return r; };

test('a search answer in a shape telnes doesn’t know isn’t called “no results”', async () => {
  const said = async (res) => { const r = reader(res); await r.fetchData({ kind: 'search', query: 'x' }); return [r.posts[0].ok, r.posts[0].shelves.length]; };
  assert.deepEqual(await said({ contents: { list: [about, { brandNewRowRenderer: { title: 'Hello' } }] } }), [false, 0]);
  assert.deepEqual(await said({}), [false, 0]);
  // (As YouTube Music says it, 2026-12-24.)
  assert.deepEqual(await said({ contents: { list: [about, { messageRenderer: { text: { runs: [{ text: 'No results for ' }, { text: 'qzx', bold: true }] } } }] } }), [true, 0]);
  assert.deepEqual(await said({ contents: { list: [about, row('v1')] } }), [true, 1]);
});

test('a greyed-out song of a playlist is told by its id, and gets no row', () => {
  const edit = { menu: { menuRenderer: { items: [{ menuServiceItemRenderer: { serviceEndpoint: { playlistEditEndpoint: { actions: [{ setVideoId: 'S2', removedVideoId: 'v2' }] } } } }] } } };
  const gone = (...rows) => { const [s] = reader({}).toShelves({ contents: [row('v1'), ...rows] }); return JSON.parse(JSON.stringify([s.items.length, s.gone || null])); };
  assert.deepEqual(gone(grey(edit)), [1, ['v2']]);
  assert.deepEqual(gone(grey({ playlistItemData: { playlistSetVideoId: 'S3', videoId: 'v3' } })), [1, ['v3']]);
  assert.deepEqual(gone(grey({ musicItemRendererDisplayPolicy: 'MUSIC_ITEM_RENDERER_DISPLAY_POLICY_GREY_OUT' })), [1, ['']]);
  assert.deepEqual(gone(grey({})), [1, null]);
  assert.deepEqual(gone(row('v4')), [2, null]);
});
