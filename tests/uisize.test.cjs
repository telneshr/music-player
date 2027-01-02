// Tests for the size telnes is drawn at, the page's part (ui/size.js). The app's part, how large for which window, is
// tests/uisize (dotnet run).   Run: node --test tests/uisize.test.cjs
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const ui = path.join(__dirname, '../src/YTMusicDesktop/ui'), app = path.join(__dirname, '../src/YTMusicDesktop');
const Size = require(path.join(ui, 'size.js'));
const read = (f) => fs.readFileSync(f, 'utf8');

const ordinary = { smaller: .85, normal: 1, auto: 1, larger: 1.2, largest: 1.5 }, large = { smaller: .85, normal: 1, auto: 1.75, larger: 2.1, largest: 2.625 };
const small = { smaller: .85, normal: 1, auto: 1, larger: 1.2, largest: 1.2 }; // (a window with no room for more)
const walk = (sizes, from, by) => { const seen = []; for (let c = from; c; c = Size.beside({ now: sizes[c], sizes }, by)) seen.push(c); return seen; };

test('Ctrl + and Ctrl - go to the next size that looks different', () => {
  assert.deepEqual(walk(ordinary, 'smaller', 1), ['smaller', 'auto', 'larger', 'largest']);
  assert.deepEqual(walk(ordinary, 'largest', -1), ['largest', 'larger', 'auto', 'smaller']);
  assert.deepEqual(walk(ordinary, 'normal', 1), ['normal', 'larger', 'largest']);
  assert.deepEqual(walk(large, 'smaller', 1), ['smaller', 'normal', 'auto', 'larger', 'largest']);
  assert.deepEqual(walk(large, 'largest', -1), ['largest', 'larger', 'auto', 'normal', 'smaller']);
  assert.deepEqual(walk(small, 'auto', 1), ['auto', 'larger']);
});

test('the keys, also those of the number block and of keyboards where + needs Shift', () => {
  assert.deepEqual(['+', '=', '-', '0', 'k', 'ArrowUp', '1'].map(Size.wayOf), [1, 1, -1, 0, null, null, null]);
});

test('the choices are the same in Settings, in the page and in the app', () => {
  const inPage = [...read(path.join(ui, 'index.html')).match(/<select id="uiSize"[\s\S]*?<\/select>/)[0].matchAll(/value="(\w+)">(\w+)</g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(Object.fromEntries(inPage), Size.NAMES);
  assert.equal(inPage[0][0], 'auto');
  const inApp = read(path.join(app, 'UiSize.cs')).match(/Choices = \[(.*?)\]/)[1].replace('Auto', '"auto"').match(/\w+/g);
  assert.deepEqual(inApp, Size.ORDER);
});

test('the app draws it, gives a new view the same size, and keeps the browser from changing it', () => {
  const light = read(path.join(app, 'LightDrawing.cs')), bar = read(path.join(app, 'TopBar.cs'));
  assert.match(light, /IsZoomControlEnabled = false/);
  assert.match(light, /Ui = fresh;\s+ApplySize\(\);/);
  assert.match(read(path.join(app, 'MainWindow.xaml.cs')), /case "ready":[\s\S]{0,900}SendSize\(always: true\)/); // (or Settings says 100 % after every start)
  assert.match(bar, /DpiScaleX \* uiSize/); // (the maximize button's invisible twin)
  // (Only the interface and the mini player: the players' pages are read as they are laid out.)
  assert.deepEqual([...new Set(fs.readdirSync(app).filter((f) => f.endsWith('.cs')).flatMap((f) => [...read(path.join(app, f)).matchAll(/(\w+)\.ZoomFactor = /g)].map((m) => m[1])))].sort(), ['Ui', 'web']);
});

// ---------- covers ----------
const APP = read(path.join(ui, 'app.js')).replace(/\r\n/g, '\n');
const from = (name, end) => APP.slice(APP.indexOf(name), APP.indexOf(end, APP.indexOf(name)));
const covers = (about) => require('node:vm').runInNewContext(from('const safeArt', '// YouTube lists small') + 'const NO_COVER = "none";' + from('function setCover', '// The same picture') + from('const NOW_COVER_SIZE', 'const nowCovers')
  + from('const isVideoStill', 'function fetchNowCover') + '; ({ setCover, nowCoverUrl })', { URL, ...about });
const YT = 'https://lh3.googleusercontent.com/abc=w60-h60-l90-rj', SP = (k) => 'https://i.scdn.co/image/ab67616d0000' + k + 'c'.repeat(24);
const asked = (c, url, size) => { const img = {}; c.setCover(img, url, size); return img.src; };

test('on an ordinary screen the same pictures are asked for as ever', () => {
  const c = covers({ devicePixelRatio: 1, innerHeight: 1032 });
  assert.equal(asked(c, YT, 480), 'https://lh3.googleusercontent.com/abc=w480-h480-l90-rj');
  assert.equal(asked(c, SP('4851'), 680), SP('1e02'));
  assert.equal(c.nowCoverUrl(YT), 'https://lh3.googleusercontent.com/abc=w544-h544-l90-rj');
  assert.equal(c.nowCoverUrl(SP('1e02')), SP('1e02'));
});
test('drawn larger, larger ones, to a limit', () => {
  const c = covers({ devicePixelRatio: 1.75, innerHeight: 1207 });
  assert.equal(asked(c, YT, 480), 'https://lh3.googleusercontent.com/abc=w840-h840-l90-rj');
  assert.equal(asked(c, YT, 1000), 'https://lh3.googleusercontent.com/abc=w1200-h1200-l90-rj');
  assert.equal(asked(c, SP('4851'), 480), SP('b273'));
  assert.equal(asked(c, SP('4851'), 140), SP('1e02'));
  assert.equal(asked(c, 'https://mosaic.scdn.co/60/abc', 480), 'https://mosaic.scdn.co/640/abc');
  assert.equal(c.nowCoverUrl(YT), 'https://lh3.googleusercontent.com/abc=w1400-h1400-l90-rj');
  assert.equal(c.nowCoverUrl(YT, 180), 'https://lh3.googleusercontent.com/abc=w180-h180-l90-rj');
  assert.equal(c.nowCoverUrl(SP('1e02')), SP('b273'));
});

test('a video\'s picture is the same one on Home and while it plays, and the one that came where there is none', async () => {
  const c = covers({ devicePixelRatio: 1, innerHeight: 1032 }), img = {};
  const cut = 'https://i.ytimg.com/vi/AbCdEfGhIj0/hq720.jpg?sqp=-oay&rs=AMz', whole = 'https://i.ytimg.com/vi/AbCdEfGhIj0/sddefault.jpg';
  c.setCover(img, cut, 480, 'AbCdEfGhIj0');
  assert.equal(img.src, whole);
  assert.equal(c.nowCoverUrl(cut), whole);
  assert.equal(c.nowCoverUrl('https://i.ytimg.com/an/other.jpg'), 'https://i.ytimg.com/an/other.jpg');
  const shown = async (loaded, naturalWidth) => {
    const painted = [];
    await require('node:vm').runInNewContext(from('const NOW_COVER_SIZE', 'const nowCovers') + from('const isVideoStill', 'function fetchNowCover') + from('async function showNowCover', '// (The window became much larger')
      + '; showNowCover(art)', { URL, art: cut, innerHeight: 1032, nowCoverTurn: 0, coverMoved: '', all: () => [{ set src(x) { painted.push(x); } }], safeArt: (x) => x, queueNow: [], largestOfSpotify: (x) => x,
      prepareNextCover() {}, CrateModel: { spotifyArt: () => false }, Motion: { cover: (imgs, set) => set() }, SavedCovers: { find: async () => '', sameCover: () => false }, fetchNowCover: () => ({ ready: false, img: { naturalWidth }, loaded: Promise.resolve(loaded) }) });
    return painted;
  };
  assert.deepEqual(await shown(true, 640), [whole]);
  assert.deepEqual(await shown(true, 120), [cut]); // (YouTube's small gray one)
  assert.deepEqual(await shown(false, 0), [cut]);
});

test('the rules for large windows are only for those, and movement still comes last', () => {
  const css = read(path.join(ui, 'big.css')).replace(/\/\*[\s\S]*?\*\//g, ''), page = read(path.join(ui, 'index.html'));
  const outside = css.replace(/@media \(min-width: 2000px\)[^{]*\{(?:[^{}]|\{[^{}]*\})*\}/g, '').trim();
  assert.equal(outside, '');
  const sheets = [...page.matchAll(/rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(sheets.slice(-2), ['big.css', 'motion.css']);
});
