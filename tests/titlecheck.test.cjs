// The watch over the song's name on screen (checkTitleShown in app.js): a name nobody can see is noted once and put
// back; one that only waits for its page to fade in, as in a window that starts minimized, is left alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop/ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const start = app.indexOf("let titleCheckAt = 0"), code = app.slice(start, app.indexOf('\n}\n', app.indexOf('function checkTitleShown')) + 3);

function page({ seen, pageAnims = [] }) {
  const body = {}, sent = [];
  let clock = 5000;
  const frame = { id: '', classList: ['app'], parentElement: body, style: { cssText: '' }, getAttribute: () => null, getBoundingClientRect: () => ({ width: 1200, height: 800 }) };
  const names = ['bar', 'home'].map((id) => {
    const e = {
      id, classList: [], parentElement: frame, isConnected: true, textContent: 'A Song', childNodes: [1], attributes: [], put: 0,
      style: { cssText: '', setProperty() { e.put++; } }, closest: () => null, getAnimations: () => [], getAttribute: () => null, removeAttribute() {},
      getBoundingClientRect: () => ({ x: 0, y: 0, width: 100, height: 20 }), checkVisibility: () => seen,
    };
    return e;
  });
  const document = { body, styleSheets: [], getAnimations: () => pageAnims.map((a) => ({ ...a, effect: { target: { contains: (e) => names.includes(e) } } })) };
  const check = new Function('document', 'performance', 'all', 'getComputedStyle', 'send', 'state', 'current', 'lightDrawing', code + '\nreturn checkTitleShown;')(
    document, { now: () => clock }, () => names, () => ({ display: 'block', visibility: 'visible', opacity: '1', color: '', fontFamily: '', fontWeight: '' }),
    (...a) => sent.push(a), { id: 'abc', source: 'youtube' }, 'home', false);
  return { sent, names, rounds(n) { for (let i = 0; i < n; i++) { clock += 1001; check('A Song'); } } };
}

test('a name in a page that waits for its fade-in (a minimized window) is left alone', () => {
  const p = page({ seen: false, pageAnims: [{ playState: 'running', currentTime: 0 }] });
  p.rounds(20);
  assert.equal(p.sent.length, 0);
  assert.equal(p.names[0].put, 0);
});

test('two names nobody can see are noted once each, however long it lasts, and put back every time', () => {
  const p = page({ seen: false });
  p.rounds(20);
  assert.equal(p.sent.length, 2);
  assert.equal(p.names[0].put, 40);
});

test('a movement that has long begun is no excuse, and a name that shows is fine', () => {
  const stuck = page({ seen: false, pageAnims: [{ playState: 'running', currentTime: 4000 }] });
  stuck.rounds(3);
  assert.equal(stuck.sent.length, 2);
  const fine = page({ seen: true });
  fine.rounds(3);
  assert.equal(fine.sent.length, 0);
});
