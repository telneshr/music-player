// Tests for covers made in telnes for Spotify playlists (ui/covers.js, with setItemCover and spListEntry in ui/app.js).
// The real editor on made-up elements; nothing reaches Spotify.   Run: node --test tests/*.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ui = path.join(__dirname, '../src/YTMusicDesktop/ui');
const read = (f) => fs.readFileSync(path.join(ui, f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), html = read('index.html');
const cut = (from, to) => { const a = app.indexOf(from), b = app.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return app.slice(a, b); };
const ROAD = 'VL' + 'r'.repeat(20), ART = 'https://i.scdn.co/image/road'; // (an id that begins like YouTube's page ids)
const rest = () => new Promise((r) => setImmediate(r));

function telnes(saved = {}) {
  const els = {}, imgs = [], opened = [];
  const pen = new Proxy({}, { get: (_, k) => (k === 'measureText' ? () => ({ width: 10 }) : () => ({ addColorStop() {} })), set: () => true });
  const element = (tag) => {
    const x = {
      tag, dataset: {}, style: {}, listeners: {}, hidden: false, open: false, width: 0, height: 0,
      append() {}, replaceChildren() {}, setAttribute() {}, classList: { toggle() {} }, addEventListener(n, f) { x.listeners[n] = f; }, click() { return x.listeners.click(); },
      showModal() { x.open = true; }, close() { x.open = false; }, getContext: () => pen, toDataURL: () => 'data:image/png,made' + (++drawn),
    };
    return x;
  };
  let drawn = 0;
  const $ = (id) => (els[id] = els[id] || element());
  const context = vm.createContext({
    $, console, SpPage: { open: (p) => opened.push(p.id) }, songsText: (n) => n + ' songs', safeArt: (a) => a || '', isSpotifyDj: () => false, isArtistItem: () => false, NO_COVER: 'none',
    setCover: (img, url) => { img.src = url; }, bareCover: (img, mark) => { img.src = 'bare ' + mark; }, SpotifyCovers: { free: false },
    all: () => imgs.filter((i) => i.dataset.coverId), localStorage: { getItem: (k) => saved[k] ?? null, setItem: (k, v) => { saved[k] = v; } },
    document: { getElementById: $, createElement: element, fonts: { load: async () => [] }, querySelectorAll: () => imgs.filter((i) => i.dataset.coverId) },
  });
  vm.runInContext(read('covers.js') + ';globalThis.Covers = Covers;', context);
  vm.runInContext(cut('const browseIdOf =', '// One of Google\'s Material') + cut('const bareMark =', '// What an icon-only') + cut('const spListItem =', 'const spSongEntry')
    + ';Object.assign(globalThis, { setItemCover, spListEntry, spListItem, coverIdOf, bareMark });', context);
  const img = () => { const i = { dataset: {}, src: '' }; imgs.push(i); return i; };
  return { ...context, $, saved, opened, img };
}

test('a Spotify playlist gets a cover made here, and Spotify\'s own back', async () => {
  const t = telnes(), p = { id: ROAD, name: 'Road', art: ART, count: 3 }, e = t.spListEntry(p), img = t.img();
  e.cover(img, 480);
  assert.deepEqual([img.src, e.art, e.drawn], [ART, ART, false]);

  t.Covers.open('sp:' + ROAD, 'Road');
  assert.deepEqual([t.$('coverEditor').open, t.$('coverRemove').hidden, t.$('coverText').value], [true, true, 'Road']);
  t.$('coverSave').click();
  await rest(); await rest();
  assert.match(img.src, /^data:image/, 'where it already shows, it changes at once');
  assert.deepEqual([e.art, e.drawn], ['', true], 'and it no longer counts as Spotify\'s picture');
  assert.deepEqual(Object.keys(JSON.parse(t.saved['telnes.covers'])), ['sp:' + ROAD]);

  const again = telnes(t.saved), later = again.img(); // (telnes started again, with the list read anew)
  again.spListEntry({ ...p, art: ART + '2' }).cover(later, 480);
  await rest(); await rest();
  assert.match(later.src, /^data:image/);
  again.Covers.open('sp:' + ROAD, 'Road');
  assert.equal(again.$('coverRemove').hidden, false);
  again.$('coverRemove').click();
  assert.equal(later.src, ART + '2');
  assert.equal(again.saved['telnes.covers'], '{}');
});

test('one Spotify has no picture for can have a cover too, and is bare without it', async () => {
  const t = telnes(), e = t.spListEntry({ id: ROAD, name: 'Road', art: '' });
  assert.equal(e.cover, null);
  t.Covers.open('sp:' + ROAD, 'Road');
  t.$('coverSave').click();
  const img = t.img();
  e.cover(img, 120);
  await rest(); await rest();
  assert.match(img.src, /^data:image/);
  t.Covers.open('sp:' + ROAD, 'Road');
  t.$('coverRemove').click();
  assert.equal(img.src, 'bare playlists');
});

test('its entry offers nothing that is YouTube\'s: no item, so no YouTube menu', () => {
  const t = telnes(), e = t.spListEntry({ id: ROAD, name: 'Road', art: ART });
  assert.equal('item' in e, false);
  e.open();
  assert.deepEqual(t.opened, [ROAD]);
});

test('a YouTube playlist\'s cover is kept as before, apart from a Spotify one with the same id', () => {
  const t = telnes();
  t.Covers.open('VLPL1', 'Mine');
  t.$('coverSave').click();
  assert.deepEqual([t.Covers.has('PL1'), t.Covers.has('VLPL1'), t.Covers.has('sp:PL1')], [true, true, false]);
});

test('the editor names the service the playlist is on, in Croatian too', () => {
  const t = telnes(), w = {}; w.window = w;
  vm.runInNewContext(fs.readdirSync(ui).filter((f) => /^lang-hr.*\.js$/.test(f)).map(read).join('\n'), { window: w });
  const words = () => [t.$('coverNote').textContent, t.$('coverRemove').textContent];
  t.Covers.open('sp:' + ROAD, 'Road');
  const spotify = words();
  t.Covers.open('VLPL1', 'Mine');
  const youtube = words();
  assert.ok(spotify.every((x) => /Spotify/.test(x) && !/YouTube/.test(x)), String(spotify));
  assert.ok(youtube.every((x) => /YouTube/.test(x) && !/Spotify/.test(x)), String(youtube));
  for (const x of [...spotify, ...youtube]) assert.ok(w.TELNES_LANG.hr.exact[x], x);
  assert.ok(html.includes('id="coverNote"') && html.includes(youtube[0]));
});

test('a page never keeps the cover id of the one before it', () => {
  const fill = cut('function fillDetail(', 'if (item.mix)');
  assert.match(fill, /\$\('detailArt'\)\.dataset\.coverId = ''/);
});
