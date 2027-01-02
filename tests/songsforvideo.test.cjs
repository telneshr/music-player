// The "Songs" button beside the title (ui/app.js): for a music video, not for a song of an album YouTube Music plays as its video.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop/ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const line = (start) => { const at = app.indexOf(start); assert.ok(at >= 0, start); return app.slice(at, app.indexOf('\n', at)); };

const STILL = 'https://i.ytimg.com/vi/abc/hq720.jpg', COVER = 'https://lh3.googleusercontent.com/cover=w140-h140';
function hidden(s, album = []) {
  const button = { hidden: null };
  const c = vm.createContext({ URL, s, all: () => [button], safeArt: (x) => x || '', albumCoverOfVideo: new Map(album) });
  vm.runInContext([line('const isVideoStill ='), line('  const isVideo = !!s.art'), line("  all('[data-songsfor]')")].join('\n'), c);
  return button.hidden;
}

test('a music video has it, a song doesn\'t, nor does one from Spotify or with no title', () => {
  assert.equal(hidden({ id: 'v', title: 'Paper Boats', art: STILL }), false);
  assert.equal(hidden({ id: 'v', title: 'Paper Boats', art: COVER }), true);
  assert.equal(hidden({ id: 'v', title: 'Paper Boats', art: STILL, source: 'spotify' }), true);
  assert.equal(hidden({ id: 'v', title: '', art: STILL }), true);
});

test('a song of an album that YouTube Music plays as its video has none; another video still does', () => {
  assert.equal(hidden({ id: 'v', title: 'Paper Boats', art: STILL }, [['v', COVER]]), true);
  assert.equal(hidden({ id: 'w', title: 'Paper Boats', art: STILL }, [['v', COVER]]), false);
});
