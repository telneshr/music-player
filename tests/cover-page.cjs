// The cover editor's own part of index.html as made-up elements, and the editor running on them: enough of a page to
// press its buttons, move its sliders and read what it says. Used by covers.test.cjs and spcovers.test.cjs.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { canvas, ui } = require('./cover-pen.cjs');
const read = (f) => fs.readFileSync(path.join(ui, f), 'utf8').replace(/\r\n/g, '\n');
const rest = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

function element(tag) {
  const pen = tag === 'canvas' ? canvas() : null, classes = new Set(), listeners = {};
  let text = '', value = '';
  const x = {
    tagName: tag.toUpperCase(), dataset: {}, style: { setProperty() {} }, attrs: {}, children: [], hidden: false, open: false, disabled: false, checked: false, type: '', id: '', title: '', listeners, scrollTop: 0, tabIndex: 0,
    classList: { toggle(c, on = !classes.has(c)) { if (on) classes.add(c); else classes.delete(c); }, contains: (c) => classes.has(c), add: (c) => classes.add(c) },
    get className() { return [...classes].join(' '); }, set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
    get textContent() { return text + x.children.map((c) => c.textContent).join(''); }, set textContent(v) { text = String(v); x.children = []; },
    get value() { return value; }, set value(v) { value = String(v); },
    append(...c) { x.children.push(...c); }, replaceChildren(...c) { text = ''; x.children = c; },
    setAttribute(k, v) { x.attrs[k] = String(v); if (k.startsWith('data-')) x.dataset[k.slice(5)] = String(v); if (['id', 'type', 'title', 'min', 'max', 'value'].includes(k)) x[k] = String(v); if (k === 'class') x.className = v; if (k === 'hidden') x.hidden = true; },
    getAttribute: (k) => x.attrs[k] ?? null,
    addEventListener(n, f) { (listeners[n] = listeners[n] || []).push(f); },
    fire(n, e = {}) { (listeners[n] || []).forEach((f) => f({ preventDefault() {}, button: 0, timeStamp: 1, target: x, ...e })); },
    click() { if (!x.disabled) x.fire('click'); }, focus() {}, setPointerCapture() {},
    showModal() { x.open = true; }, close() { if (x.open) { x.open = false; x.fire('close'); } },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 340, height: 340 }),
    get inside() { return x.children.flatMap((c) => [c, ...(c.inside || [])]); },
    querySelectorAll(what) {
      const one = (sel) => { const d = /^\[data-([a-z0-9]+)\]$/.exec(sel); return d ? (c) => d[1] in c.dataset : sel[0] === '.' ? (c) => c.classList.contains(sel.slice(1)) : (c) => c.tagName === sel.toUpperCase(); };
      return x.inside.filter(one(what));
    },
    set(v) { if (x.type === 'checkbox') x.checked = v; else x.value = v; x.fire(x.tagName === 'SELECT' || x.type === 'checkbox' ? 'change' : 'input'); },
  };
  if (pen) {
    Object.assign(x, { log: pen.log, getContext: pen.getContext, toDataURL: () => 'data:image/png,made' + (++element.drawn) });
    let w = 0; Object.defineProperty(x, 'width', { get: () => w, set: (v) => { w = v; } });
  }
  return x;
}
element.drawn = 0;

/** #coverEditor from index.html. */
function dialogFrom(html) {
  const a = html.indexOf('<dialog id="coverEditor"'), stack = [element('body')];
  for (const m of html.slice(a, html.indexOf('</dialog>', a) + 9).matchAll(/<(\/?)([a-z0-9]+)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*>|([^<]+)/g)) {
    const top = stack.at(-1);
    if (m[4]) { if (m[4].trim()) { const t = { textContent: m[4].trim(), dataset: {}, classList: { contains: () => false } }; top.children.push(t); } continue; }
    if (m[1]) { stack.pop(); continue; }
    const el = element(m[2]);
    for (const [, k, v] of m[3].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) el.setAttribute(k, v ?? '');
    if (m[2] === 'canvas') el.width = Number(el.attrs.width);
    top.children.push(el);
    if (m[2] !== 'input') stack.push(el);
  }
  return stack[0].children[0];
}

/** The covers and their editor, running. saved: localStorage; more: what else of telnes is there. */
function covers(saved = {}, more = {}) {
  const dialog = dialogFrom(read('index.html')), els = Object.fromEntries([dialog, ...dialog.inside].filter((x) => x.id).map((x) => [x.id, x])), imgs = [], toasts = [];
  const $ = (id) => (els[id] = els[id] || element('div'));
  const full = { set: Infinity };
  const pics = { there: new Map(), fails: false, fresh: new Map(), cleaned: [] };
  const context = vm.createContext({
    $, console, Date, Intl, offline: false, toast: (t) => toasts.push(t), safeArt: (a) => a || '', CrateModel: { spotifyArt: (u) => /scdn/.test(u) }, SavedCovers: { keyOf: (u) => u },
    Lists: { get: () => null, keyOf: (q) => 'browse:' + q.browseId, refresh() {} }, Mixes: { shown: () => [] }, SpPage: { songsOf: () => null },
    localStorage: { getItem: (k) => saved[k] ?? null, setItem: (k, v) => { if (v.length > full.set) throw new Error('full'); saved[k] = v; } },
    document: { getElementById: $, createElement: element, fonts: { load: async () => [] }, querySelectorAll: () => imgs.filter((i) => i.dataset.coverId) },
    ...more,
  });
  vm.runInContext(read('coverdraw.js') + ';globalThis.CoverDraw = CoverDraw;', context);
  // (The real one needs a browser's database and pictures: tried in a test copy of telnes.)
  context.CoverPics = {
    now: (id) => (pics.there.has(id) || pics.fresh.has(id) ? { naturalWidth: 1200, naturalHeight: 600 } : null), load: async (id) => context.CoverPics.now(id),
    fromFile: async (f) => { if (f.bad) return ''; const id = 'pfile' + (pics.fresh.size + pics.there.size + 1000); pics.fresh.set(id, f); return id; }, fromCovers: async (urls, n) => { const id = 'psongs' + (1000 + n); pics.fresh.set(id, urls); return id; },
    isFresh: (id) => pics.fresh.has(id), keep: async (id) => { if (pics.fails) return false; pics.there.set(id, 1); return true; }, dropFresh: () => pics.fresh.clear(),
    clean: (used) => { pics.cleaned.push([...used]); for (const id of [...pics.there.keys()]) if (!used.has(id)) pics.there.delete(id); },
  };
  vm.runInContext(read('covers.js') + ';globalThis.Covers = Covers;' + read('covereditor.js') + ';globalThis.CoverEditor = CoverEditor;', context);
  const img = () => { const i = { dataset: {}, src: '' }; imgs.push(i); return i; };
  const field = (key) => dialog.querySelectorAll('[data-cover]').find((x) => x.dataset.cover === key);
  const button = (text) => { const b = dialog.querySelectorAll('button').find((x) => x.textContent === text); if (!b) throw new Error('no button ' + text); return b; };
  const kept = () => JSON.parse(saved['telnes.covers'] || '{}');
  return { context, $, dialog, saved, img, imgs, field, button, kept, toasts, pics, full, Covers: context.Covers, Editor: context.CoverEditor, Draw: context.CoverDraw };
}

module.exports = { covers, element, read, rest };
