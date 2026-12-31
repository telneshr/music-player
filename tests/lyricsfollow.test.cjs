'use strict';
// "Back to current line" over the lyrics after scrolling away from the song (ui/lyricsfollow.js and .css).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const at = (f) => path.join(__dirname, '..', f);
const read = (f) => fs.readFileSync(at(f), 'utf8').replace(/\r\n/g, '\n');
const UI = 'src/YTMusicDesktop/ui/';
const code = read(UI + 'lyricsfollow.js'), css = read(UI + 'lyricsfollow.css');

function page({ noView = false } = {}) {
  const made = [], onPage = [], inHead = [], calls = [];
  const element = (tag) => {
    const on = {};
    const e = { tag, addEventListener: (type, fn) => { on[type] = fn; }, fire: (type, ev = {}) => on[type] && on[type](ev) };
    made.push(e);
    return e;
  };
  const doc = {
    createElement: element, head: { append: (e) => inHead.push(e) },
    querySelector: (s) => (s === '.lyrics-root > .stage' && !noView ? { after: (e) => onPage.push(e) } : null),
  };
  const api = { view: { stopFree() { assert.equal(this, api.view); calls.push('stopFree'); } } };
  vm.runInNewContext(code + '\nLyricsFollow', {}).setUp(doc, api);
  return { made, onPage, inHead, calls };
}

test('the button comes with its styles, never before them', () => {
  const p = page();
  assert.equal(p.inHead.length, 1);
  assert.equal(p.inHead[0].href, '../lyricsfollow.css');
  assert.equal(p.onPage.length, 0);
  p.inHead[0].fire('load');
  assert.deepEqual(p.onPage.map((e) => [e.tag, e.type, e.className]), [['button', 'button', 'lfollow']]);
});
test('a click goes back to the line at once, and leaves the keyboard where it was', () => {
  const p = page();
  p.inHead[0].fire('load');
  let kept = false;
  p.onPage[0].fire('mousedown', { preventDefault: () => { kept = true; } });
  assert.ok(kept);
  assert.deepEqual(p.calls, []);
  p.onPage[0].fire('click');
  assert.deepEqual(p.calls, ['stopFree']);
});
test('without the lyrics view there is nothing to do', () => {
  assert.equal(page({ noView: true }).made.length, 0);
});

test('it is hidden, and shown only for lyrics that follow the song and wait after a scroll', () => {
  const own = css.slice(css.indexOf('.lfollow {'), css.indexOf('}', css.indexOf('.lfollow {')));
  assert.match(own, /visibility: hidden/); // (out of the Tab order too)
  const shown = [...css.matchAll(/^(.*) \{\n  visibility: visible/gm)].map((m) => m[1]);
  assert.equal(shown.length, 1);
  assert.match(shown[0], /^\.lyrics-root\.has-lyrics\.browsing:not\(/);
  for (const not of ['.choosing', '.marking', '.adjusting', '.timing', '.track.plain', '.lmenu:not([hidden])', '.expl:not([hidden])']) assert.ok(shown[0].slice(shown[0].indexOf(':not(')).includes(not), not);
});
test('nothing slides with reduced motion', () => {
  const calm = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(calm, /\.lfollow \{ transform: translate\(-50%, 0\); transition: opacity [^;]*, visibility [^;]*; \}/);
});
// (The button leans on names inside the lyrics view: renamed there, it would do nothing, and nobody would be told.)
test('the lyrics view still has what the button needs', () => {
  const view = read('lyrics/src/view.ts'), built = read('lyrics/dist/lyrics.js');
  for (const [name, text] of [['view.ts', view], ['lyrics.js', built]]) {
    assert.match(text, /\n +(private )?stopFree\(\) \{[^]{0,300}?classList\.remove\(["']browsing["']\)/, name);
    for (const c of ['browsing', 'choosing', 'marking', 'adjusting', 'timing', 'has-lyrics', 'plain', 'lmenu', 'expl', 'stage']) assert.match(text, new RegExp(`["'][^"'\\n]*\\b${c}\\b[^"'\\n]*["']`), `${name}: ${c}`);
  }
});
test('it is loaded before app.js, which sets it up, and has its Croatian', () => {
  const html = read(UI + 'index.html');
  assert.ok(html.indexOf('src="lyricsfollow.js"') > 0 && html.indexOf('src="lyricsfollow.js"') < html.indexOf('src="app.js"'));
  assert.match(read(UI + 'app.js'), /LyricsFollow\.setUp\(doc, api\);/);
  const label = /<span>([^<]+)<\/span>/.exec(code)[1], w = {};
  vm.runInNewContext(read(UI + 'lang-hr-lyrics.js'), { window: w });
  assert.ok(w.TELNES_LANG.hr.exact[label], label);
});
