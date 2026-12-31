// Tests for how playlist covers are drawn, kept and edited (ui/coverdraw.js, covers.js, coverpics.js, covereditor.js).
// Run: node --test tests/covers.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { drawn, recipesOfBefore, hash, BEFORE, ui } = require('./cover-pen.cjs');
const read = (f) => fs.readFileSync(path.join(ui, f), 'utf8').replace(/\r\n/g, '\n');
const FILES = ['coverdraw.js', 'coverpics.js', 'covers.js'].map(read);
const before = require('./covers-before.json');

test('a cover saved before is drawn stroke by stroke as it was', async () => {
  const recipes = recipesOfBefore();
  const [small, large] = await Promise.all([120, 680].map((s) => drawn(FILES, recipes, s)));
  assert.equal(Object.keys(before).length, Object.keys(recipes).length);
  for (const k of Object.keys(recipes)) assert.deepEqual([hash(small[k]), hash(large[k])], before[k], k);
});

const { covers, rest } = require('./cover-page.cjs');
const BACKUP = require(path.join(ui, 'backupmodel.js')), Draw = require(path.join(ui, 'coverdraw.js'));
const OLD = { style: 'Rings', seed: 1, bg: '#121212', fg: '#ffd23f', txt: '#f4f4f5', text: 'Mine', font: 'Manrope', size: 70, pos: 'bottom', align: 'left', outline: false };
const saved = (all) => ({ 'telnes.covers': JSON.stringify(all) });

test('an old cover opened and saved again is the very same recipe', () => {
  const t = covers(saved({ PL1: OLD }));
  t.Covers.open('PL1', 'Another name');
  t.$('coverSave').click();
  assert.deepEqual(t.kept(), { PL1: OLD });
});
test('a recipe names only what differs, and no picture that isn’t used', () => {
  const d = Draw.tidy({ ...Draw.full(OLD), tilt: 5, pic: 'pold123456', zoom: 200, tone: 'grey' });
  assert.deepEqual(d, { ...OLD, tilt: 5 });
  assert.deepEqual(Draw.tidy({ ...Draw.full(OLD), fill: 'pic' }), OLD, 'a picture that was never chosen');
  assert.deepEqual(Draw.tidy({ ...Draw.full(OLD), fill: 'pic', pic: 'pold123456' }), { ...OLD, fill: 'pic', pic: 'pold123456' });
});
test('a recipe with next to nothing in it, or a shape and font of a later telnes, is still drawn', async () => {
  const recipes = { a: {}, b: { style: 'Later', font: 'Later', text: 'x' }, c: { style: 'Sun' }, d: { ...OLD, fill: 'pic', pic: 'pgone12345' } };
  const out = await drawn([FILES[0], 'const CoverPics = { load: async () => null, clean() {} };', FILES[2]], recipes, 120);
  for (const k of Object.keys(recipes)) assert.ok(out[k].some(([what]) => what === 'fillRect'), k);
});
test('every shape is drawn at any size, amount and turn, with finite numbers', async () => {
  const recipes = {};
  for (const style of Draw.STYLES) for (const [shapeSize, amount, turn, strength] of [[100, 100, 0, 100], [30, 20, 45, 100], [250, 250, 200, 40]]) recipes[[style, shapeSize].join(' ')] = { ...OLD, style, shapeSize, amount, turn, strength, line2: 'two', tilt: -9, spacing: 12, align: 'right', caps: true, fill: 'line', icon: '★' };
  const out = await drawn(FILES, recipes, 120);
  for (const [k, log] of Object.entries(out)) {
    assert.ok(log.length > 20, k);
    assert.ok(!/null|NaN/.test(JSON.stringify(log)), k + ' has a number that is none'); // (JSON writes NaN as null)
    assert.ok(log.length < 60000, k);
  }
  assert.equal(new Set(BEFORE.map((s) => Draw.STYLES.indexOf(s)).filter((i) => i >= 0)).size, BEFORE.length, 'no shape of before is gone');
});
test('what stands on the canvas for one cover doesn’t stay for the next', async () => {
  const wild = { ...OLD, spacing: 30, tilt: 20, fill: 'line', turn: 30, icon: '★' };
  const [log] = Object.values(await drawn(FILES, { a: wild }, 120));
  assert.equal(log.filter(([w]) => w === 'save').length, log.filter(([w]) => w === 'restore').length);
  const at = log.findIndex(([w]) => w === 'letterSpacing');
  assert.ok(at > 0 && log.slice(0, at).some(([w]) => w === 'save'));
});

test('undo and redo: one press for each change, and a slider being moved counts as one', () => {
  const t = covers(saved({ PL1: OLD }));
  t.Covers.open('PL1');
  assert.deepEqual([t.$('coverUndo').disabled, t.$('coverRedo').disabled], [true, true]);
  for (const v of [80, 90, 100]) t.field('size').set(v);
  t.field('caps').set(true);
  t.$('coverUndo').click();
  assert.deepEqual([t.field('caps').checked, t.field('size').value], [false, '100']);
  t.$('coverUndo').click();
  assert.equal(t.field('size').value, '70');
  assert.equal(t.$('coverUndo').disabled, true);
  t.dialog.fire('keydown', { ctrlKey: true, key: 'y' });
  assert.equal(t.field('size').value, '100');
  t.dialog.fire('keydown', { ctrlKey: true, key: 'z' });
  t.field('tilt').set(4);
  assert.equal(t.$('coverRedo').disabled, true, 'a new change ends what could be done again');
  t.$('coverSave').click();
  assert.deepEqual(t.kept().PL1, { ...OLD, tilt: 4 });
});
test('a look and Surprise me keep the words, the icon and the picture', () => {
  const t = covers(), own = { ...Draw.full(OLD), text: 'Mine', line2: 'songs', icon: '★', iconSize: 44, iconX: 10 };
  for (const [name, look] of t.Editor.LOOKS) {
    const d = t.Editor.withLook(own, look);
    assert.deepEqual([d.text, d.line2, d.icon, d.iconSize, d.iconX], ['Mine', 'songs', '★', 44, 10], name);
    assert.deepEqual([d.style, d.bg, d.txt], [look.style, look.bg, look.txt], name);
    assert.ok(Object.keys(look).every((k) => k in Draw.DEFAULTS) && Draw.STYLES.includes(look.style), name);
    const p = t.Editor.withLook({ ...own, fill: 'pic', pic: 'pmine12345', zoom: 180, style: 'Plain' }, look);
    assert.deepEqual([p.fill, p.pic, p.zoom, p.style, p.txt], ['pic', 'pmine12345', 180, 'Plain', look.txt], name);
  }
  for (let i = 0; i < 200; i++) {
    const d = t.Editor.surprise({ ...own, fill: i % 2 ? 'pic' : 'flat', pic: i % 2 ? 'pmine12345' : '' });
    assert.deepEqual([d.text, d.line2, d.icon, d.pic], ['Mine', 'songs', '★', i % 2 ? 'pmine12345' : '']);
    assert.ok(Draw.STYLES.includes(d.style) && Draw.FONTS.some(([f]) => f === d.font) && /^#[0-9a-f]{6}$/.test(d.bg));
    assert.deepEqual(Object.keys(d).filter((k) => !(k in Draw.DEFAULTS)), []);
  }
});
test('another playlist’s cover gives its look, with its picture, but not its words', () => {
  const theirs = { ...OLD, text: 'Theirs', bg: '#5b1e3a', fill: 'pic', pic: 'ptheirs1234', line2: 'x' }, t = covers(saved({ PL1: OLD, PL2: theirs, PL3: { ...theirs } }));
  t.pics.there.set('ptheirs1234', 1);
  t.Covers.open('PL1');
  const picks = t.$('coverOthers').children;
  assert.equal(picks.length, 1, 'the same cover twice is one look, and the cover itself isn’t offered');
  picks[0].click();
  t.$('coverSave').click();
  const { line2, ...look } = theirs;
  assert.deepEqual(t.kept().PL1, { ...look, text: 'Mine' });
  t.Covers.forget('PL2'); t.Covers.forget('PL3');
  assert.ok(t.pics.there.has('ptheirs1234'), 'one cover still names it');
  t.Covers.remove('PL1');
  assert.equal(t.pics.there.size, 0);
});

const choose = async (t, file = {}) => { t.$('coverPicFile').files = [file]; t.$('coverPicFile').fire('change'); await rest(); };
test('an own picture: on the disk before the cover that names it, and gone with the cover', async () => {
  const t = covers(), img = t.img();
  t.Covers.open('PL1', 'Road');
  await choose(t);
  t.$('coverSave').click();
  assert.deepEqual(t.kept(), {}, 'nothing is saved before the picture is');
  await rest();
  const d = t.kept().PL1;
  assert.deepEqual([d.fill, d.style, d.dim, t.pics.there.has(d.pic), t.dialog.open], ['pic', 'Plain', 20, true, false]);
  assert.equal(JSON.stringify(t.saved).includes('base64'), false, 'never in localStorage');
  t.Covers.apply(img, 'VLPL1', 120);
  await rest();
  assert.match(img.src, /^data:image/);
  // Another picture instead: the first one goes.
  t.Covers.open('PL1', 'Road');
  t.pics.fresh.clear();
  await choose(t);
  t.$('coverSave').click();
  await rest();
  assert.notEqual(t.kept().PL1.pic, d.pic);
  assert.deepEqual([...t.pics.there.keys()], [t.kept().PL1.pic]);
  // The playlist is deleted.
  t.Covers.forget('VLPL1');
  assert.deepEqual([t.kept(), t.pics.there.size], [{}, 0]);
});
test('a picture that can’t be read or kept changes nothing, and telnes says so', async () => {
  const t = covers(saved({ PL1: OLD }));
  t.Covers.open('PL1');
  await choose(t, { bad: true });
  assert.match(t.$('coverPicNote').textContent, /can’t be read/);
  await choose(t);
  assert.equal(t.$('coverPicNote').textContent, '');
  t.pics.fails = true;
  t.$('coverSave').click();
  await rest();
  assert.deepEqual([t.kept().PL1, t.dialog.open, t.toasts.length, t.$('coverSave').disabled], [OLD, true, 1, false]);
  t.pics.fails = false; t.full.set = 10;
  t.$('coverSave').click();
  await rest();
  assert.deepEqual([t.kept().PL1, t.dialog.open, t.toasts.length], [OLD, true, 2]);
  assert.deepEqual({ ...t.Covers.designOf('PL1') }, OLD, 'and it shows as it was');
});
test('both halves of a linked playlist name one picture: it stays while either does', async () => {
  const t = covers();
  let linked = true;
  t.Covers.pairedBy((id) => (!linked ? '' : id === 'PL1' ? 'sp:X' : id === 'sp:X' ? 'PL1' : ''));
  t.Covers.open('PL1', 'Road');
  await choose(t);
  t.$('coverSave').click();
  await rest();
  assert.equal(t.kept()['sp:X'].pic, t.kept().PL1.pic);
  linked = false;
  t.Covers.parted('PL1', 'sp:X');
  t.Covers.forget('PL1');
  assert.equal(t.pics.there.size, 1);
  t.Covers.remove('sp:X');
  assert.equal(t.pics.there.size, 0);
});
test('when what’s saved can’t be read, no picture is deleted', () => {
  const t = covers({ 'telnes.covers': '{"PL1":' });
  assert.equal(t.Covers.picturesUsed(), null);
});
test('a deleted playlist takes its cover along, the YouTube Music half of a linked one after the link', () => {
  const gone = read('app.js').split('function afterPlaylistGone()')[1].split('\n}')[0];
  assert.ok(gone.indexOf('PlLink.forget(') < gone.indexOf('Covers.forget(goneId)') && gone.includes('Covers.forget(goneId)'));
  assert.match(read('pllink.js'), /done: \(\) => \{ forget\(l\.yt\.id\); Covers\.forget\(l\.yt\.id\);/);
});

test('covers of the songs: each once, only as many as there are, and never Spotify’s own unless allowed', async () => {
  const songs = [...'abcdea'].map((x) => ({ src: 'yt', id: x, art: 'https://yt/' + x })).concat({ src: 'sp', art: 'https://i.scdn.co/1' });
  const t = covers({}, { Mixes: { shown: () => [{ id: 'one', name: 'Mix', songs }] } });
  t.Covers.open('m:one', 'Mix');
  const chips = t.$('coverSongPics').children;
  assert.deepEqual(chips.map((c) => [c.textContent, c.hidden]), [['1', false], ['4', false], ['9', true], ['16', true]]);
  chips[1].click();
  await rest();
  assert.deepEqual(Array.from([...t.pics.fresh.values()][0]), [...'abcde'].map((x) => 'https://yt/' + x));
  t.dialog.close();
  t.Covers.open('PL9', 'Nothing known');
  assert.equal(t.$('coverSongsBox').hidden, true);
});

test('dragging: the text goes where it’s put, the picture on the Background tab', async () => {
  const t = covers(saved({ PL1: { ...OLD, pos: 'middle', align: 'center' } })), p = t.$('coverPreview');
  t.Covers.open('PL1');
  await rest();
  const drag = (from, to) => { p.fire('pointerdown', { clientX: from[0], clientY: from[1] }); p.fire('pointermove', { clientX: to[0], clientY: to[1], timeStamp: 2 }); p.fire('pointerup'); };
  drag([5, 5], [100, 100]);
  assert.equal(t.$('coverUndo').disabled, true, 'nothing there to move');
  drag([170, 170], [170, 71]);
  assert.deepEqual([t.field('pos').value, t.field('x').value, Math.round(t.field('y').value)], ['free', '50', 21]);
  await choose(t);
  await rest();
  drag([170, 170], [204, 170]);
  assert.equal(Math.round(t.field('picX').value), 40, 'twice as wide as high: moved by a tenth of the cover, it’s a tenth further left');
  assert.equal(t.field('x').value, '50');
  t.button('Text').click();
  drag([170, 75], [170, 170]);
  assert.equal(t.field('y').value, '50', 'near the middle it holds on');
});
test('tabs and choices go with the arrow keys, and only one of each group is in the Tab order', () => {
  const t = covers();
  t.Covers.open('PL1', 'Road');
  const tabs = t.dialog.querySelectorAll('[data-covtab]'), panels = t.dialog.querySelectorAll('[data-covpanel]');
  const shown = () => panels.filter((p) => !p.hidden).map((p) => p.dataset.covpanel).join();
  assert.equal(shown(), 'looks');
  tabs[0].fire('keydown', { key: 'ArrowRight' });
  assert.equal(shown(), 'background');
  tabs[1].fire('keydown', { key: 'End' });
  assert.equal(shown(), 'icon');
  assert.deepEqual(tabs.map((b) => [b.attrs['aria-selected'], b.tabIndex]).at(-1), ['true', 0]);
  for (const group of [tabs, t.$('coverStyles').children, t.$('coverIcons').children, ...t.dialog.querySelectorAll('[data-pick]').map((h) => h.querySelectorAll('button'))]) assert.equal(group.filter((b) => b.tabIndex === 0).length, 1);
  // Every field, choice and colour in the page is a part of the recipe.
  for (const what of ['cover', 'pick', 'colour']) for (const el of t.dialog.querySelectorAll(`[data-${what}]`)) assert.ok(el.dataset[what] in Draw.DEFAULTS, el.dataset[what]);
  for (const el of t.dialog.querySelectorAll('[data-when]')) assert.ok(el.dataset.when.split(':')[0] in Draw.DEFAULTS, el.dataset.when);
});
test('an emoji typed in is one whole sign, however it’s put together', () => {
  const { Editor } = covers();
  assert.deepEqual(['👨‍👩‍👧 abc', ' ❤️', '', 'ab'].map(Editor.firstSign), ['👨‍👩‍👧', '❤️', '', 'a']);
  assert.deepEqual(['♥', '❤️', '🔥', '★'].map(Draw.isEmoji), [false, true, true, false]);
});

test('everything the editor says has its Croatian', () => {
  const w = {}; w.window = w;
  const vm = require('node:vm');
  vm.runInNewContext(fs.readdirSync(ui).filter((f) => /^lang-hr.*\.js$/.test(f)).map(read).join('\n'), { window: w });
  const { exact, patterns } = w.TELNES_LANG.hr, t = covers();
  t.Covers.open('m:one', 'Road');
  const said = new Set(), skip = new Set(t.$('coverFont').children);
  for (const el of t.dialog.inside) {
    if (skip.has(el) || !el.tagName || 'notr' in el.dataset) continue;
    for (const a of [el.title, el.attrs['aria-label']]) if (a) said.add(a);
    if (el.textContent.trim() && !el.children.some((c) => c.tagName)) said.add(el.textContent.trim());
    el.children.filter((c) => !c.tagName).forEach((c) => said.add(c.textContent));
  }
  for (const m of read('covereditor.js').matchAll(/(?:note\(|toast\(|, |\? )'([A-Z][^'\n]* [^'\n]*[.…?])'/g)) said.add(m[1]);
  assert.ok(said.size > 90, String(said.size));
  const missing = [...said].filter((s) => !/^\d+$/.test(s) && !exact[s] && !patterns.some(([re]) => re.test(s)));
  assert.deepEqual(missing, []);
  for (const s of ['Reading the picture…', 'The picture couldn’t be saved. The disk may be full.', 'Cover without text']) assert.ok(exact[s] && (said.has(s) || read('covereditor.js').includes(s)), s);
});

// ---------- backup ----------
const PIC = 'data:image/webp;base64,' + 'AIza' + 'Ab3x9ZkQ'.repeat(40) + '==', WITH = { ...OLD, fill: 'pic', pic: 'pmine12345' };
const now = (covers, pictures = {}) => ({ local: { 'telnes.covers': JSON.stringify(covers) }, days: {}, pictures, pc: {} });
async function restored(from, to, how) {
  const text = await BACKUP.write(BACKUP.collect(from).data), file = await BACKUP.read(text);
  assert.equal(file.ok, true);
  const p = BACKUP.plan(to, file, how), env = BACKUP.memory(to), undo = BACKUP.undoOf(p, to);
  assert.equal((await BACKUP.applyOrUndo(p, undo, env)).ok, true);
  const after = await env.now();
  await BACKUP.apply(JSON.parse(JSON.stringify(undo)), env);
  return { p, file, text, covers: JSON.parse(after.local['telnes.covers']), pictures: after.pictures, undone: await env.now() };
}
test('a backup has the covers’ pictures, letter for letter, and only those a cover names', async () => {
  for (const how of ['add', 'back']) {
    const r = await restored(now({ PL1: WITH, PL2: OLD }, { pmine12345: PIC, pother12345: PIC }), now({}), how);
    assert.deepEqual([r.covers, r.pictures, r.file.skipped, r.p.said.covers], [{ PL1: WITH, PL2: OLD }, { pmine12345: PIC }, 0, 2], how);
    assert.deepEqual(r.undone, now({}), how + ' undone');
  }
});
test('restoring adds no picture for a cover that stays, and brings one back that was lost', async () => {
  const theirs = now({ PL1: WITH }, { pmine12345: PIC });
  const stays = await restored(theirs, now({ PL1: OLD }), 'add');
  assert.deepEqual([stays.covers.PL1, stays.pictures, stays.p.changes], [OLD, {}, 0]);
  const lost = await restored(theirs, now({ PL1: WITH }), 'add');
  assert.deepEqual([lost.pictures, lost.p.changes, lost.p.said.covers], [{ pmine12345: PIC }, 1, 1]);
});
test('only a picture gets in as one, and a backup from before there were any still works', async () => {
  for (const bad of ['data:text/html;base64,AAAA', 'data:image/svg+xml;base64,AAAA', 'data:image/webp;base64,AA"AA', 'https://x/y.webp', 5, 'data:image/webp;base64,' + 'A'.repeat(5e6)]) {
    const { data, skipped } = BACKUP.collect(now({ PL1: WITH }, { pmine12345: bad }));
    assert.deepEqual([data.pictures, skipped], [{}, 1], String(bad).slice(0, 40));
  }
  const old = now({ PL1: OLD }); delete old.pictures;
  const { data } = BACKUP.collect(old); delete data.pictures;
  const file = await BACKUP.read(await BACKUP.write(data)), p = BACKUP.plan(now({}), file, 'back');
  assert.deepEqual([file.skipped, p.pictures, Object.keys(p.local)], [0, {}, ['telnes.covers']]);
  assert.match(read('restore.js'), /pictures: undo\.pictures \|\| \{\}/, 'a restore cut off is undone with its pictures');
});

test('the small pictures of the looks wait for their letters, so none stays in a plain font', async () => {
  const waiting = [], t = covers();
  t.context.document.fonts.load = (font) => new Promise((done) => waiting.push(() => done([font])));
  t.Covers.open('PL1', 'Road');
  await rest();
  waiting.splice(0).forEach((go) => go()); // (the large one's)
  await rest();
  const small = t.$('coverLooks').querySelectorAll('canvas');
  assert.equal(small.length, t.Editor.LOOKS.length);
  assert.ok(waiting.length >= small.length, 'every look asks for its own letters');
  assert.ok(small.every((c) => !c.log.length), 'and isn’t drawn before they are there');
  waiting.splice(0).forEach((go) => go());
  await rest();
  assert.ok(small.every((c) => c.log.length));
});

test('opened again before the last closing was told: the new cover can still be changed', () => {
  const t = covers();
  t.Covers.open('PL1', 'Road');
  t.dialog.fire('close'); // (the browser says it a moment later, when it's open again)
  t.field('text').set('Trip');
  t.$('coverSave').click();
  assert.equal(t.kept().PL1.text, 'Trip');
});
