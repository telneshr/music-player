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
