// A made-up canvas for the tests of playlist covers: it writes down everything drawn on it, in order, so two ways
// of drawing can be compared stroke by stroke. Used by covers.test.cjs.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const ui = path.join(__dirname, '../src/YTMusicDesktop/ui');

/** A pen that writes to `log`. The width of a text goes by its letters and the font's size. */
function pen(log) {
  const had = {};
  const gradient = () => { const g = { stops: [] }; g.addColorStop = (at, c) => { g.stops.push([at, c]); }; return g; };
  return new Proxy(had, {
    get: (_, k) => {
      if (k in had) return had[k];
      if (k === 'measureText') return (t) => ({ width: [...String(t)].length * 0.55 * Number((/ (\d+(?:\.\d+)?)px/.exec(had.font || '') || [0, 10])[1]) });
      if (String(k).startsWith('create')) return (...a) => { log.push([k, ...a]); return gradient(); };
      return (...a) => { log.push([k, ...a.map((x) => (x && typeof x === 'object' && x.log ? { canvas: x.width, log: x.log } : x))]); };
    },
    set: (_, k, v) => { had[k] = v; log.push([k, v && v.stops ? { stops: v.stops } : v]); return true; },
  });
}
const canvas = () => { const log = [], p = pen(log); return { width: 0, height: 0, log, getContext: () => p, toDataURL: () => 'data:image/png,made' }; };

/** What the cover code in `files` draws for these recipes, saved as covers are: { name: [what was drawn] }. */
async function drawn(files, recipes, size) {
  const made = [];
  const nothing = { dataset: {}, listeners: {}, style: {}, append() {}, replaceChildren() {}, setAttribute() {}, addEventListener() {}, classList: { toggle() {} }, querySelectorAll: () => [], querySelector: () => null };
  const saved = { 'telnes.covers': JSON.stringify(recipes) };
  const context = vm.createContext({
    console, localStorage: { getItem: (k) => saved[k] ?? null, setItem: (k, v) => { saved[k] = v; } },
    document: {
      getElementById: () => ({ ...nothing }), fonts: { load: async () => [] }, querySelectorAll: () => [], querySelector: () => null, addEventListener() {},
      createElement: (tag) => { if (tag !== 'canvas') return { ...nothing }; const c = canvas(); made.push(c); return { ...nothing, ...c, set width(v) { c.width = v; }, get width() { return c.width; } }; },
    },
  });
  for (const code of files) vm.runInContext(code, context);
  vm.runInContext('globalThis.Covers = Covers', context);
  const out = {};
  for (const id of Object.keys(recipes)) {
    made.length = 0;
    context.Covers.apply({ dataset: {} }, id, size);
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    const at = made.find((c) => c.log.length);
    out[id] = at ? at.log : [];
  }
  return out;
}

const BEFORE = ['Plain', 'Circles', 'Stripes', 'Blocks', 'Sun', 'Waves', 'Rings', 'Split'];
/** Covers as telnes 1.4.0 saved them: every shape, place, side and outline. */
function recipesOfBefore() {
  const out = {}, base = { bg: '#121212', fg: '#ffd23f', font: 'Manrope', size: 70, text: 'Songs for the long road home' };
  BEFORE.forEach((style, i) => {
    for (const pos of ['top', 'middle', 'bottom']) for (const align of ['left', 'center']) for (const outline of [false, true]) {
      out[[style, pos, align, outline].join(' ')] = { style, seed: 1000 + i * 77, ...base, txt: outline ? '#121212' : '#f4f4f5', pos, align, outline };
    }
    out[style + ' without text'] = { style, seed: 5, ...base, txt: '#121212', text: ' ', pos: 'bottom', align: 'left', outline: false };
  });
  for (const font of ['Unbounded', 'Playfair Display', 'Oswald', 'Caveat', 'telnes Script', 'Gone']) for (const size of [25, 130]) {
    out[font + ' ' + size] = { style: 'Rings', seed: 2 ** 31 - 9, ...base, bg: '#5b1e3a', fg: '#5cc8ff', txt: '#1e3a5f', font, size, pos: 'top', align: 'left', outline: false };
  }
  out['before outlines'] = { style: 'Rings', seed: 1, ...base, txt: '#f4f4f5', text: 'Mine', pos: 'bottom', align: 'left' };
  out['a very long word'] = { style: 'Sun', seed: 3, ...base, txt: '#f4f4f5', text: 'A' + 'b'.repeat(79), pos: 'middle', align: 'center', outline: false };
  return out;
}
const hash = (log) => crypto.createHash('sha256').update(JSON.stringify(log)).digest('hex').slice(0, 20);

module.exports = { pen, canvas, drawn, recipesOfBefore, hash, BEFORE, ui };

// Made once, with covers.js as it was in telnes 1.4.0 (commit c6a3e1c). Never made anew to get a test to pass:
//   git show c6a3e1c:src/YTMusicDesktop/ui/covers.js > old.js; node tests/cover-pen.cjs old.js > tests/covers-before.json
if (require.main === module) {
  const recipes = recipesOfBefore();
  Promise.all([120, 680].map((s) => drawn([fs.readFileSync(process.argv[2], 'utf8')], recipes, s))).then(([small, large]) => {
    console.log(JSON.stringify(Object.fromEntries(Object.keys(recipes).map((k) => [k, [hash(small[k]), hash(large[k])]])), null, 1));
  });
}
