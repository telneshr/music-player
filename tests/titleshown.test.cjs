// "title unseen" in ui-problems.txt: only for a title that should show (ui/app.js, checkTitleShown).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop/ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const from = app.indexOf('function checkTitleShown(text) {'), code = app.slice(from, app.indexOf('\n}\n', from) + 2);

function page() {
  const notes = [], cap = new Set(['cratecap', 'loading']);
  let now = 5000;
  // The title in Home's caption, unseen: closest() answers for the caption's classes, as the page would.
  const title = {
    isConnected: true, id: '', classList: ['herotitle'], parentElement: null, textContent: 'Numb', childNodes: [1], attributes: [],
    style: { cssText: '', setProperty() {} }, getAttribute: () => null, removeAttribute() {}, getAnimations: () => [], checkVisibility: () => false,
    getBoundingClientRect: () => ({ x: 0, y: 0, width: 100, height: 28 }),
    closest: (list) => list.split(',').some((s) => { const c = s.trim().split('.').map((x) => x.trim()).filter(Boolean); return s.trim()[0] === '.' && c.every((x) => cap.has(x)); }) || null,
  };
  const c = vm.createContext({
    performance: { now: () => now }, all: () => [title], state: { source: 'youtube', id: 'n' }, current: 'home', lightDrawing: false, document: { body: null, getAnimations: () => [] },
    getComputedStyle: () => ({ display: 'block', visibility: 'hidden', opacity: '1', color: '', fontFamily: '', fontWeight: '' }), titleRules: () => 'none',
    send: (cmd, n, text) => notes.push(text),
  });
  vm.runInContext(`var titleCheckAt = 0, titleNoted = new Set();\n${code}`, c);
  return { notes, cap, check: () => { now += 2000; c.checkTitleShown('Numb'); } };
}

test('hidden on purpose while Home loads or is empty: no line; still hidden after that: one', () => {
  const p = page();
  p.check();
  p.cap.delete('loading'); p.cap.add('bare');
  p.check();
  assert.deepEqual(p.notes, []);
  p.cap.delete('bare');
  p.check(); p.check();
  assert.equal(p.notes.length, 1);
  assert.match(p.notes[0], /^title unseen /);
});

test('the full-screen bar, away while the mouse rests: no line; unseen with the bar there: one', () => {
  const p = page();
  p.cap.clear();
  for (const c of ['biglyrics', 'bigidle', 'bigbar']) p.cap.add(c);
  p.check();
  assert.deepEqual(p.notes, []);
  p.cap.delete('bigidle');
  p.check();
  assert.equal(p.notes.length, 1);
});
