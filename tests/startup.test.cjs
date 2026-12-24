// The start, when the lyrics page is slow. Run: node --test tests/startup.test.cjs
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop/ui/app.js'), 'utf8');
const line = app.match(/^const lyricsApi = .*$/m)[0];
const apiOf = (contentWindow) => new Function('lyricsFrame', line + ' return lyricsApi();')({ contentWindow });

test('the lyrics page’s own <div id="lyrics"> is not taken for the lyrics view', () => {
  assert.equal(apiOf({ lyrics: { tagName: 'DIV', id: 'lyrics' } }), null);
  assert.equal(apiOf({}), null);
  assert.equal(apiOf(null), null);
});

test('the lyrics view is used once lyrics.js has run', () => {
  const api = { engine: {}, view: {} };
  assert.equal(apiOf({ lyrics: api }), api);
});

test('a cover missing: the mark fits what it is, and a plain square never counts as a picture', () => {
  const src = app.replace(/\r\n/g, '\n');
  const from = src.indexOf('const bareCovers = new Map();'), code = src.slice(from, src.indexOf('const setIcon', from));
  const run = new Function('document', 'NO_COVER', 'coverIdOf', 'isArtistItem', code + ' return { bareCover, isBare, bareMark };');
  const icon = { getAttribute: () => '0 0 24 24', innerHTML: '<path d="M0 0"/>' };
  const api = run({ getElementById: (id) => (id === 'i-playlists' || id === 'i-liked' ? icon : null) }, 'note', (i) => i.browse || '', (i) => /^UC/.test(i.browse || ''));
  assert.deepEqual([{ browse: 'VLLM' }, { browse: 'VLPL1' }, { browse: 'MPREb_1' }, { browse: 'UC1' }, { id: 'x' }].map(api.bareMark), ['liked', 'playlists', 'song', 'song', 'song']);
  const img = { onerror: () => {} };
  api.bareCover(img);
  assert.ok(decodeURIComponent(img.src).includes('<path d="M0 0"/>') && img.onerror === null);
  assert.ok(api.isBare(img));
  assert.ok(!api.isBare({ src: 'https://lh3.googleusercontent.com/a' }));
});
