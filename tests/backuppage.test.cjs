// Tests for the page that writes a restore (ui/restore.js), with a made-up app and made-up storages, and for the
// words of Settings › Backup (ui/backup.js). Run: node --test tests/backuppage.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ui = path.join(__dirname, '../src/YTMusicDesktop/ui');
const read = (f) => fs.readFileSync(path.join(ui, f), 'utf8');
const B = require(path.join(ui, 'backupmodel.js'));
const clone = (v) => JSON.parse(JSON.stringify(v));
const until = async (is) => { for (let i = 0; i < 2000; i++) { if (is()) return; await new Promise((r) => setTimeout(r, 1)); } throw new Error('nothing came'); };

// ---------- a made-up browser: localStorage and the databases, on plain objects ----------
function storages(local, days, pictures) {
  const left = { sets: Infinity }; // changes still taken before the storage is full
  const ls = {
    get length() { return Object.keys(local).length; }, key: (i) => Object.keys(local)[i] ?? null, getItem: (k) => (Object.hasOwn(local, k) ? local[k] : null),
    setItem(k, v) { if (left.sets-- <= 0) { left.sets = Infinity; throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); } local[k] = String(v); }, removeItem(k) { delete local[k]; },
  };
  const soon = (r, result) => { queueMicrotask(() => { r.result = result; if (r.onsuccess) r.onsuccess(); }); return r; };
  const boxes = { 'telnes-stats': days, 'telnes-coverpictures': pictures };
  const idb = { open: (name) => soon({}, { close() {}, transaction() {
    const box = boxes[name], tx = { objectStore: () => ({ getAllKeys: () => soon({}, Object.keys(box)), getAll: () => soon({}, Object.values(clone(box))), put(v, k) { box[k] = clone(v); }, delete(k) { delete box[k]; } }) };
    setTimeout(() => tx.oncomplete && tx.oncomplete(), 0);
    return tx;
  } }) };
  return { ls, idb, left };
}

/** restore.html opened by a made-up app. */
function page(local, days = {}, pictures = {}) {
  const { ls, idb, left } = storages(local, days, pictures), sent = [];
  let hear;
  const what = { textContent: '' };
  const g = { localStorage: ls, indexedDB: idb, crypto: globalThis.crypto, TextEncoder, console, setTimeout, queueMicrotask, document: { documentElement: {}, getElementById: () => what } };
  g.window = { chrome: { webview: { postMessage: (m) => sent.push(clone(m)), addEventListener: (_, f) => { hear = f; } } } };
  g.globalThis = g;
  vm.createContext(g);
  vm.runInContext(read('backupmodel.js') + '\n' + read('restore.js'), g);
  const tell = (m) => hear({ data: m });
  const text = (cmd) => { const at = sent.findIndex((m) => m.cmd === cmd); return sent.slice(0, at).filter((m) => m.cmd === 'restorePart').slice(-sent[at].value).map((m) => m.id).join(''); };
  const came = (cmd) => until(() => sent.some((m) => m.cmd === cmd));
  const give = (s) => { for (let n = 0; n * 1000 < s.length; n++) tell({ type: 'restoreText', n, text: s.slice(n * 1000, (n + 1) * 1000) }); };
  const answer = async () => { await came('restoreDone'); return JSON.parse(sent.find((m) => m.cmd === 'restoreDone').id); };
  return { sent, tell, text, came, give, answer, left, what };
}

const rec = (words) => ({ plainLyrics: words, trackName: 'Boat', artistName: 'Demo Band' });
const timing = (at, more = {}) => ({ at, file: 'telnes timing 2\nL1 1.00-2.00', r: rec('la'), ...more });
const old = () => ({ lang: 'hr', 'telnes.theme': '"ember"', 'yl1:mytiming:a|sure': JSON.stringify(timing(5, { checked: true })), 'telnes.lastSong': '{"id":"x"}' });
const oldDays = () => ({ '2025-01-01': { v1: [3, 1] } });
const theirs = () => ({ local: {
  'telnes.theme': '"plum"', 'telnes.offsetMs': '120', 'yl1:mytiming:a|sure': JSON.stringify(timing(9)), 'yl1:mytiming:a|new': JSON.stringify(timing(9)),
  'telnes.stats': JSON.stringify({ songs: { v1: { t: 'Boat', a: 'Demo Band', s: 40, p: 2 } }, days: {} }),
}, days: { '2025-01-02': { v1: [40, 2] } }, pc: { drawing: '{"Mode":"auto"}' } });
const file = () => B.write(B.collect(theirs()).data, { version: '1.3.0' });
const GO = { type: 'restoreGo', how: 'add', test: false, pc: {}, version: '1.3.0' };

test('a restore: the backup of now, then the undo, and only then a change', async () => {
  const local = old(), days = oldDays(), p = page(local, days);
  assert.equal(p.sent[0].cmd, 'restoreReady');
  p.give(await file());
  p.tell(GO);
  await p.came('restoreKeep');
  const before = await B.read(p.text('restoreKeep'));
  assert.equal(before.ok, true);
  assert.equal(before.head.kind, 'before');
  assert.equal(before.data.things.theme, 'ember');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([local, days], [old(), oldDays()], 'nothing changes before the app says so');
  assert.ok(!p.sent.some((m) => m.cmd === 'restoreUndo'));
  p.tell({ type: 'restoreOn', ok: true });
  await p.came('restoreUndo');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([local, days], [old(), oldDays()], 'nor before the undo is on the disk');
  const undo = JSON.parse(p.text('restoreUndo'));
  assert.equal(undo.local['telnes.offsetMs'], null);
  assert.deepEqual(undo.pc, { drawing: null });
  // (The app writes its own files from these: texts.)
  assert.equal(JSON.parse(JSON.parse(p.sent.find((m) => m.cmd === 'restoreUndo').id).drawing).Mode, 'auto');
  p.tell({ type: 'restoreOn', ok: true });
  const done = await p.answer();
  assert.equal(done.ok, true);
  assert.equal(done.said.guarded, 1);
  assert.equal(local['telnes.theme'], '"ember"');
  assert.equal(local['telnes.offsetMs'], '120');
  assert.equal(JSON.parse(local['yl1:mytiming:a|sure']).at, 5);
  assert.equal(JSON.parse(local['yl1:mytiming:a|new']).at, 9);
  assert.deepEqual(days, { ...oldDays(), '2025-01-02': { v1: [40, 2] } });

  // Cut off right after: the next start undoes it with what's on the disk.
  const next = page(local, days);
  next.give(JSON.stringify(undo));
  next.tell({ type: 'restoreBack', test: false });
  assert.deepEqual(await next.answer(), { ok: true });
  assert.ok(next.sent.at(-1).id.includes('"ok":true')); // (how Backup.cs reads it)
  assert.deepEqual([local, days], [old(), oldDays()]);
});
test('nothing changes when the copy or the undo can’t be written', async () => {
  for (const refuse of ['restoreKeep', 'restoreUndo']) {
    const local = old(), days = oldDays(), p = page(local, days);
    p.give(await file());
    p.tell(GO);
    await p.came('restoreKeep');
    if (refuse === 'restoreUndo') { p.tell({ type: 'restoreOn', ok: true }); await p.came('restoreUndo'); }
    p.tell({ type: 'restoreOn', ok: false });
    const done = await p.answer();
    assert.deepEqual([done.ok, done.undone, done.why], [false, true, '']);
    assert.deepEqual([local, days], [old(), oldDays()], refuse);
  }
});
test('a file that isn’t right changes nothing', async () => {
  const good = await file();
  for (const [text, why] of [[good.slice(0, -20), 'damaged'], ['hello', 'foreign'], [good.replace('"format":1', '"format":99'), 'newer'], ['', 'foreign']]) {
    const local = old(), p = page(local);
    p.give(text);
    p.tell(GO);
    assert.equal((await p.answer()).why, why);
    assert.deepEqual(local, old());
    assert.ok(!p.sent.some((m) => m.cmd === 'restoreKeep'));
  }
});
test('a storage that’s full half way: everything is put back, and it says so', async () => {
  for (const sets of [0, 1, 2]) {
    const local = old(), days = oldDays(), p = page(local, days);
    p.left.sets = sets;
    p.give(await file());
    p.tell(GO);
    await p.came('restoreKeep'); p.tell({ type: 'restoreOn', ok: true });
    await p.came('restoreUndo'); p.tell({ type: 'restoreOn', ok: true });
    const done = await p.answer();
    assert.deepEqual([done.ok, done.undone, done.why], [false, true, 'full']);
    assert.deepEqual([local, days], [old(), oldDays()]);
  }
});
test('a test copy of telnes writes nothing real, neither restoring nor undoing', async () => {
  const local = old(), days = oldDays(), p = page(local, days);
  p.left.sets = 0;
  p.give(await file());
  p.tell({ ...GO, test: true, how: 'back' });
  await p.came('restoreKeep'); p.tell({ type: 'restoreOn', ok: true });
  await p.came('restoreUndo'); p.tell({ type: 'restoreOn', ok: true });
  assert.equal((await p.answer()).ok, true);
  assert.deepEqual([local, days], [old(), oldDays()]);
  const next = page(local, days);
  next.give(JSON.stringify({ local: { 'telnes.theme': null }, days: { '2025-01-01': null }, pc: {} }));
  next.tell({ type: 'restoreBack', test: true });
  assert.equal((await next.answer()).ok, true);
  assert.deepEqual([local, days], [old(), oldDays()]);
});
test('the page speaks the language chosen', async () => {
  const p = page(old());
  p.give('x'); p.tell(GO);
  assert.match(p.what.textContent, /^Vraćam/);
});

// ---------- the words ----------
const W = require(path.join(ui, 'backup.js'));
const some = (names) => Object.fromEntries(names.map((k) => [k, 2]));
test('what a backup holds and changes: only what there is', () => {
  assert.deepEqual(W.holds({ timings: 3, mixes: 0, since: '' }, String), [['Songs with lyrics timing', 3]]);
  assert.deepEqual(W.changes({ mixes: 1, gone: 0 }), [['Mixed playlists added', 1]]);
  // Every count the model makes has its line (one that's new there would go unsaid here).
  const file = { data: B.collect({ local: {} }).data, head: {} }, said = B.plan({ local: {}, days: {} }, file).said;
  const { guarded, unpicked, ...lines } = said; // (these two have a sentence of their own under the lines)
  for (const k of ['guarded', 'unpicked']) assert.match(read('backup.js'), new RegExp(`p\\.said\\.${k}\\) said\\.append\\(make\\('p', 'bknote'`), k);
  assert.equal(W.changes(some(Object.keys(lines))).length, Object.keys(lines).length);
  const { days, picks, ...counts } = B.count(file.data);
  assert.equal(W.holds(some(Object.keys(counts)), String).length, Object.keys(counts).length);
});
test('every reason has its words, and an unknown one some too', () => {
  for (const w of ['foreign', 'big', 'newer', 'damaged', 'open', 'what']) assert.ok(W.notOpened(w).length > 20);
  for (const w of ['full', 'write', 'inuse', 'secret', 'cut', 'stuck', 'storage', 'page', 'toString']) assert.ok(W.notRestored(w).length > 20);
  for (const w of ['write', 'secret', undefined]) assert.ok(W.notSaved(w).length > 20);
});
test('every text of Settings › Backup has its Croatian one', () => {
  global.window = {};
  for (const f of ['app', 'more', 'lyrics', 'backup', 'common']) require(path.join(ui, `lang-hr-${f}.js`));
  const { exact, patterns } = global.window.TELNES_LANG.hr;
  delete global.window;
  const code = read('backup.js'), html = read('index.html').replace(/\r\n/g, '\n');
  const section = /<section class="setsec" id="set-backup"[\s\S]*?<\/section>/.exec(html)[0];
  const texts = [...section.replace(/<svg[\s\S]*?<\/svg>/g, '').matchAll(/>([^<>]+)</g)].map((m) => m[1].trim()).filter(Boolean);
  assert.ok(texts.length >= 10);
  // (In the code: every text of more than one word, or with a capital, that isn't a name of something else.)
  const inCode = [...code.replace(/^\s*\/\/.*$/gm, '').matchAll(/'((?:[^'\\\n]|\\.)*)'/g)].map((m) => m[1]).filter((s) => /^[A-Zt][\p{L}’]*(?: |$|…)/u.test(s) && !/^(?:tabindex|toString|true|toast|telnes)$/.test(s) && !/^t[a-z]*$/.test(s) && !/^Arrow/.test(s));
  assert.ok(inCode.length > 50, String(inCode.length));
  for (const t of new Set([...texts, ...inCode])) assert.ok(Object.hasOwn(exact, t) || patterns.some(([re]) => re.test(t + 'x') || re.test(t)), 'no Croatian for: ' + t);
});
test('the restore window closed while the backup is read stays closed', async () => {
  for (const closes of [true, false]) {
    const sent = [], made = new Map();
    const el = () => ({ dataset: {}, classList: { toggle() {} }, open: false, hidden: true, tabIndex: 0, setAttribute() {}, append() {}, replaceChildren() {}, addEventListener() {}, querySelector: () => null, contains: () => true, focus() {}, showModal() { this.open = true; this.shown = (this.shown || 0) + 1; } });
    const $ = (id) => made.get(id) || made.set(id, el()).get(id);
    const dialog = $('backupDialog');
    const plan = { said: {}, fits: true, changes: 1 };
    let read = false;
    const g = {
      $, console, make: el, send: (cmd) => sent.push(cmd), setTimeout() {}, setInterval() {}, I18N: { lang: 'en' },
      document: { documentElement: {}, activeElement: null },
      BackupModel: {
        read: async () => { read = true; return { ok: true, data: {}, head: { made: '2026-12-01T10:00:00Z' } }; },
        stores: () => ({ now: async () => { if (closes) dialog.open = false; return {}; } }),
        plan: () => plan, count: () => ({}),
      },
    };
    vm.createContext(g);
    const backup = vm.runInContext(fs.readFileSync(path.join(ui, 'backup.js'), 'utf8') + '\nBackup', g);
    dialog.open = true;
    backup.answer({ type: 'backupOpened', ok: true, pc: {} });
    await until(() => read);
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(dialog.open, !closes);
    assert.equal(sent.includes('backupClose'), closes);
  }
});

test("a cover's picture comes back with it, in its own database, and leaves again when the restore was cut off", async () => {
  const pic = 'data:image/webp;base64,' + 'Ab3x9ZkQ'.repeat(300), covers = JSON.stringify({ PL1: { style: 'Plain', seed: 1, bg: '#121212', fg: '#ffd23f', txt: '#f4f4f5', text: 'Road', font: 'Manrope', size: 70, pos: 'bottom', align: 'left', outline: false, fill: 'pic', pic: 'pmine12345' } });
  const local = old(), days = oldDays(), pictures = {}, p = page(local, days, pictures), t = theirs();
  p.give(await B.write(B.collect({ ...t, local: { ...t.local, 'telnes.covers': covers }, pictures: { pmine12345: pic } }).data, { version: '1.4.0' }));
  p.tell(GO);
  await p.came('restoreKeep');
  p.tell({ type: 'restoreOn', ok: true });
  await p.came('restoreUndo');
  const undo = p.text('restoreUndo');
  assert.deepEqual(pictures, {}, 'nothing changes before the undo is on the disk');
  p.tell({ type: 'restoreOn', ok: true });
  assert.equal((await p.answer()).ok, true);
  assert.deepEqual([local['telnes.covers'], pictures], [covers, { pmine12345: pic }]);
  assert.deepEqual(days, { ...oldDays(), '2025-01-02': { v1: [40, 2] } });
  const next = page(local, days, pictures);
  next.give(undo);
  next.tell({ type: 'restoreBack', test: false });
  assert.equal((await next.answer()).ok, true);
  assert.deepEqual([local, days, pictures], [old(), oldDays(), {}]);
});
