// Tests for how telnes moves (ui/motion.js, motion.css): the Animations switch, Windows' reduced motion, a game
// running and a hidden window each stop all of it, and what a movement leads to is there all the same.
// Run: node --test tests/motion.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ui = path.join(__dirname, '../src/YTMusicDesktop/ui');
const read = (f) => fs.readFileSync(path.join(ui, f), 'utf8').replace(/\r\n/g, '\n');
const MOVES = new Set(['opacity', 'translate', 'scale', 'rotate', 'transform', 'offset']);

// A page with just enough in it: elements in a column, 56 px each.
function page({ reduced = false, hidden = false } = {}) {
  const later = [], started = [], listeners = {}, media = { matches: reduced, addEventListener(_, f) { media.changed = f; } };
  const classes = () => { const set = new Set(); return { set, toggle: (c, v = !set.has(c)) => { if (v) set.add(c); else set.delete(c); }, add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c) }; };
  class El {
    constructor(name = '', art = '') { Object.assign(this, { name, src: art, currentSrc: art, style: {}, attrs: {}, classList: classes(), kids: [], hidden: false, complete: true, naturalWidth: 544, offsetWidth: 100, imgs: [] }); }
    animate(frames, options) { const a = { el: this, frames, options, cancel() { if (a.over) return; a.over = true; a.oncancel?.(); }, finish() { a.over = true; a.onfinish?.(); } }; started.push(a); return a; }
    // (Where it's drawn: half way through a movement that's running.)
    getBoundingClientRect() { const y = (this.parent && this.parent !== body ? this.parent.kids.indexOf(this) * 56 : 0) + started.filter((a) => a.el === this && !a.over && a.frames[0].translate).reduce((sum, a) => sum + parseFloat(a.frames[0].translate.split(' ')[1]) / 2, 0); return { x: 0, y, top: y, bottom: y + 56, width: 100, height: 56 }; }
    get isConnected() { return !!this.parent; }
    get parentElement() { return this.parent; }
    get children() { return this.kids; }
    append(...k) { k.forEach((e) => { e.remove(); e.parent = this; this.kids.push(e); }); }
    before(e) { e.remove(); e.parent = this.parent; this.parent.kids.splice(this.parent.kids.indexOf(this), 0, e); }
    after(e) { e.remove(); e.parent = this.parent; this.parent.kids.splice(this.parent.kids.indexOf(this) + 1, 0, e); }
    remove() { if (this.parent) { this.parent.kids.splice(this.parent.kids.indexOf(this), 1); this.parent = null; } }
    closest(s) { return s === '.view' ? this : s === '.rail' ? this.parent : null; }
    matches(s) { return s === 'img' ? this.name === 'img' : s === '.npart' ? this.name === 'main' : s === '.raillist' && this.name === 'list'; }
    getElementsByTagName() { return this.imgs; }
    checkVisibility() { return !this.off; }
    getAttribute(k) { return k === 'src' ? this.src : this.attrs[k]; }
    hasAttribute() { return false; }
    removeAttribute() {}
    cloneNode() { return new El('old', this.src); }
    querySelectorAll() { return []; }
    decode() { return Promise.resolve(); }
    get offsetTop() { return this.parent ? this.parent.kids.indexOf(this) * 56 : 0; }
    get offsetHeight() { return 56; }
    get offsetParent() { return body; }
    insertBefore(e, x) { if (x) x.before(e); else this.append(e); }
    setAttribute(k, v) { this.attrs[k] = v; }
    addEventListener(type, f) { this['on' + type] = f; }
    querySelector() { return this.imgs[0] || null; }
  }
  const root = new El('html'), body = new El('body'); Object.defineProperty(body, 'isConnected', { value: true });
  const document = {
    hidden, documentElement: root, body, addEventListener(type, f) { listeners[type] = f; },
    elementFromPoint: () => document.front, querySelector: () => document.lit, createElement: () => new El('made'), getAnimations: () => [], querySelectorAll: (s) => (s === '.ambientold' ? body.kids.filter((e) => e.classList.contains('ambientold')) : document.named || []),
  };
  const clock = { now: 1000 };
  const context = vm.createContext({ document, performance: { now: () => clock.now }, matchMedia: () => media, Image: El, setTimeout: (f) => { later.push(f); }, clearTimeout() {}, getComputedStyle: () => ({}), innerHeight: 700, CrateModel: { spotifyArt: (u) => /scdn\.co/.test(u) } });
  vm.runInContext(read('motion.js') + '\nthis.Motion = Motion;', context);
  return { Motion: context.Motion, El, clock, press(e) { listeners.click({ target: e }); }, started, later, root, body, document, media, hide(v) { document.hidden = v; listeners.visibilitychange(); } };
}
const column = (p, names) => { const list = new p.El('list'); list.append(...[...names].map((n) => { const e = new p.El(n); e.moveKey = n; return e; })); return list; };
const names = (list) => list.kids.map((k) => k.name).join('');
const YT = 'https://lh3.googleusercontent.com/a', YT2 = 'https://lh3.googleusercontent.com/b', SP = 'https://i.scdn.co/image/a';

// Everything motion.js can be asked for. Gives what the page looks like at the end.
async function all(p) {
  const { Motion, El, body, document } = p, list = column(p, 'abcd');
  Motion.screen(new El()); Motion.fade(new El()); Motion.pop(new El()); Motion.turn(new El()); Motion.rise(new El());
  const seek = new El('seek'), canvas = new El('canvas'); seek.append(canvas); Motion.ripple(canvas, 40, 'red');
  document.named = [new El()]; Motion.song();
  Motion.reveal(Object.assign(new El(), { matches: () => true, firstElementChild: new El() }));
  Motion.list(() => list.children, () => list.kids[1].remove());
  const drag = Motion.drag(list.kids[2]); drag.over(-5); drag.done(() => list.children, true);
  const gone = Motion.leaving(new El('taken')); gone();
  const target = new El('target', YT); document.front = target;
  Motion.connect({ rect: { x: 9, y: 9, width: 9, height: 9 }, src: YT }, target);
  const cover = new El('cover', YT); document.front = cover;
  Motion.cover([cover], () => { cover.src = YT2; }, false);
  const room = new El('room', YT); room.classList.add('on'); room.asked = YT2; body.append(room);
  Motion.room(room, YT2);
  await new Promise((r) => setImmediate(r));
  return { list: names(list), cover: cover.src, room: room.src };
}
const END = { list: 'dac', cover: YT2, room: YT2 };

test('with animations on everything moves, only by place, size and see-through, and for a moment', async () => {
  const p = page();
  assert.deepEqual(await all(p), END);
  assert.ok(p.started.length >= 12, String(p.started.length));
  for (const a of p.started) {
    for (const k of a.frames.flatMap(Object.keys)) assert.ok(MOVES.has(k), k);
    assert.ok(a.options.duration + (a.options.delay || 0) <= 400, String(a.options.duration));
    assert.notEqual(a.options.iterations, Infinity);
    assert.ok(!['forwards', 'both'].includes(a.options.fill)); // (nothing stays held by a movement)
  }
  assert.equal(p.root.classList.contains('nomotion'), false);
  for (const a of p.started) if (!a.over) a.finish(); // (and what one that ends starts)
  assert.deepEqual(p.body.kids.map((k) => k.name), ['room']); // (no copy is left behind)
});

for (const [why, options, stop] of [
  ['the switch is off', {}, (p) => p.Motion.setOn(false)],
  ['Windows asks for less movement', { reduced: true }, () => {}],
  ['a game runs', {}, (p) => p.Motion.setLight(true)],
  ['telnes is hidden', { hidden: true }, () => {}],
]) {
  test('nothing moves while ' + why + ', and everything still gets where it goes', async () => {
    const p = page(options);
    stop(p);
    assert.equal(p.Motion.calm.matches, true);
    assert.deepEqual(await all(p), END);
    assert.equal(p.started.length, 0);
    assert.deepEqual(p.body.kids.map((k) => k.name), ['room']);
    assert.equal(p.root.classList.contains('nomotion'), !options.hidden); // (the style sheets' part)
  });
}

test('turned off in the middle: what moves stops at its end, and copies go away', async () => {
  for (const stop of [(p) => p.Motion.setOn(false), (p) => p.Motion.setLight(true), (p) => p.hide(true), (p) => { p.media.matches = true; p.media.changed(); }]) {
    const p = page();
    assert.deepEqual(await all(p), END);
    stop(p);
    assert.ok(p.started.every((a) => a.over));
    assert.deepEqual(p.body.kids.map((k) => k.name), ['room']);
  }
});
test('a song dragged through Up next: the others make room, only by how they are drawn, and letting go puts it there', () => {
  const p = page(), list = column(p, 'abcdef'), rows = [...list.kids], seen = () => rows.map((r) => parseFloat((r.style.translate || '0 0').split(' ')[1]) / 56);
  const drag = p.Motion.drag(rows[2], 1);
  drag.over(2 * 56 + 27); assert.deepEqual(seen(), [0, 0, 0, 0, 0, 0]); // (not half way over the next one yet)
  drag.over(4 * 56); assert.deepEqual(seen(), [0, 0, 2, -1, -1, 0]);
  drag.over(1 * 56); assert.deepEqual(seen(), [0, 1, -1, 0, 0, 0]);
  drag.over(-300); assert.deepEqual(seen(), [0, 1, -1, 0, 0, 0]); // (the song playing stays on top)
  assert.equal(names(list), 'abcdef');
  drag.home(); assert.deepEqual(seen(), [0, 0, 0, 0, 0, 0]);
  drag.over(900); assert.equal(drag.to, 5);
  drag.done(() => list.children, true);
  assert.equal(names(list), 'abdefc');
  assert.deepEqual(seen(), [0, 0, 0, 0, 0, 0]);
  const other = p.Motion.drag(list.kids[1], 1); other.over(3 * 56); other.done(() => list.children, false);
  assert.equal(names(list), 'abdefc'); // (Esc)
});
test('a row taken out leaves to the side as a picture that nothing can press, and is gone after', () => {
  const p = page(), list = column(p, 'abc'), row = list.kids[1], gone = p.Motion.leaving(row);
  p.Motion.list(() => list.children, () => row.remove());
  gone();
  assert.equal(names(list), 'ac');
  const [copy] = p.body.kids, slide = p.started.at(-1);
  assert.equal(copy.inert, true);
  assert.match(slide.frames.at(-1).translate, /^-/);
  slide.finish();
  assert.equal(p.body.kids.length, 0);
});
test('the cover on what was pressed, wherever it is, and only while that press is answered', () => {
  const p = page(), tile = new p.El('tile'), img = new p.El('img', YT), inner = new p.El('words');
  tile.imgs = [img]; tile.append(inner); p.document.front = img;
  assert.equal(p.Motion.pressedCover(), undefined);
  p.press(inner);
  assert.equal(p.Motion.pressedCover().src, YT);
  p.document.front = tile; assert.equal(p.Motion.pressedCover(), undefined); // (something lies over it)
  p.document.front = img; p.later.forEach((f) => f());
  assert.equal(p.Motion.pressedCover(), undefined);
});
test("a cover that lands before the page's own picture is there stands in for it, but not for ever", () => {
  for (const how of ['loads', 'never']) {
    const p = page(), target = Object.assign(new p.El('target', YT), { complete: false }); p.document.front = target;
    p.Motion.connect({ rect: { x: 9, y: 9, width: 9, height: 9 }, src: YT }, target);
    [...p.started].forEach((a) => { if (!a.over) a.finish(); });
    assert.equal(p.body.kids.length, 1);
    if (how === 'loads') target.onload(); else p.later.forEach((f) => f());
    p.started.at(-1).finish();
    assert.equal(p.body.kids.length, 0);
  }
  // (Another screen meanwhile: gone at once.)
  const p = page(), target = Object.assign(new p.El('target', YT), { complete: false }); p.document.front = target;
  p.Motion.connect({ rect: { x: 9, y: 9, width: 9, height: 9 }, src: YT }, target);
  p.Motion.screen(new p.El('view'));
  assert.equal(p.body.kids.length, 0);
});
test("the next song's cover goes from its card into the main place; skipping quickly only fades, and nothing lines up", () => {
  const p = page(), main = new p.El('main', YT), from = { rect: { x: 5, y: 300, width: 44, height: 44 }, src: YT2 }; p.document.front = main;
  p.Motion.cover([main], () => { main.src = YT2; }, false, from);
  assert.equal(main.src, YT2);
  const flight = p.started.find((a) => a.frames[0].transform);
  assert.ok(flight.options.duration <= 400);
  assert.equal(p.body.kids.length, 2); // (the old one stays under it till it's there)
  p.clock.now += 100;
  p.Motion.cover([main], () => { main.src = YT; }, false, { ...from, src: YT });
  assert.equal(p.started.filter((a) => a.frames[0].transform && !a.over).length, 0);
  assert.equal(p.body.kids.length, 1);
  p.later.forEach((f) => f());
  for (const a of p.started) if (!a.over) a.finish();
  assert.equal(p.body.kids.length, 0);
  p.clock.now += 1000;
  p.Motion.cover([main], () => { main.src = YT2; }, false, from);
  for (const a of p.started) if (!a.over) a.finish();
  assert.equal(p.body.kids.length, 0);
});
test("one of Spotify's comes from its card itself: nothing lies over a cover, and nothing fades", () => {
  for (const [was, next, plain] of [[SP, SP + 'b', true], [YT, SP, true], [SP, YT, false]]) {
    const p = page(), main = new p.El('main', was); p.document.front = main;
    p.Motion.cover([main], () => { main.src = next; }, plain, { rect: { x: 5, y: 300, width: 44, height: 44 }, src: next });
    assert.equal(p.body.kids.length, 0);
    assert.equal(p.started.length, 1);
    assert.equal(p.started[0].el, main);
    assert.ok(p.started.every((a) => a.frames.every((f) => !('opacity' in f))));
  }
});
test("the left bar's mark glides from page to page, one at a time, and is not left behind", () => {
  const p = page(), bar = new p.El('bar'), [a, b, c] = ['nav', 'nav', 'list'].map((n) => new p.El(n)); bar.append(a, b, c);
  Object.assign(bar, { getBoundingClientRect: () => ({ x: 0, y: 0, top: 0, bottom: 700, width: 88, height: 700 }) });
  const go = (to) => { const lit = p.Motion.lit(); p.document.lit = to; p.Motion.glide(lit); };
  const marks = () => bar.kids.filter((k) => k.className?.startsWith('navmark'));
  go(a); assert.equal(marks().length, 0); // (nowhere to come from)
  go(b); assert.equal(marks().length, 1);
  go(c); assert.equal(marks().length, 1); // (on from where it is)
  assert.equal(marks()[0].className, 'navmark ring');
  go(null); assert.equal(marks().length, 0);
  go(a); go(b);
  for (const x of p.started) if (!x.over) x.finish();
  assert.equal(marks().length, 0);
  p.Motion.setOn(false); const n = p.started.length; go(a); go(b);
  assert.equal(p.started.length, n);
});
test('the ring where a seek bar was let go is gone after a moment', () => {
  const p = page(), seek = new p.El('seek'), canvas = new p.El('canvas'); seek.append(canvas);
  p.Motion.ripple(canvas, 40, 'red');
  assert.equal(seek.kids.length, 2);
  p.started.at(-1).finish();
  assert.equal(seek.kids.length, 1);
});
test("the speaker's waves are apart in the drawing, and follow every volume slider", () => {
  const page = read('index.html'), app = read('app.js');
  assert.match(page, /<symbol id="i-volume"[^>]*><path class="volfar"[^>]*\/><path class="volnear"/);
  const fill = app.match(/function fillSlider\(input\) \{[\s\S]*?\n\}/)[0], levels = [];
  const vol = { dataset: {} }, input = { min: '0', max: '100', style: { setProperty() {} }, closest: () => vol };
  const fillSlider = vm.runInNewContext('(' + fill + ')');
  for (const value of ['0', '1', '49', '50', '100']) { fillSlider({ ...input, value }); levels.push(vol.dataset.level); }
  assert.deepEqual(levels, [0, 1, 1, 2, 2]);
});
test('another page of the same kind while a cover is on its way there: one flight at a time, and none stays behind', () => {
  const p = page(), target = new p.El('target', YT), from = { rect: { x: 9, y: 9, width: 9, height: 9 }, src: YT }; p.document.front = target;
  p.Motion.connect(from, target); p.Motion.connect(from, target);
  assert.equal(p.body.kids.length, 1);
  p.document.front = null; p.Motion.connect(from, target); // (and one that can't fly)
  assert.equal(p.body.kids.length, 0);
  p.document.front = target; p.Motion.connect(from, target); p.Motion.settle();
  assert.equal(p.body.kids.length, 0);
});
test("the same picture is known in any size, Spotify's too", () => {
  const app = read('app.js'), lines = app.match(/const sizeless = [\s\S]*?\nconst samePicture = .*\n/)[0];
  const same = vm.runInNewContext(lines + ';samePicture', { SavedCovers: { sameCover: (a, b) => !!a && a === b } });
  const sp = (size, id = 'a') => 'https://i.scdn.co/image/ab67616d0000' + size + id.repeat(24);
  assert.ok(same(sp('b273'), sp('1e02')));
  assert.ok(!same(sp('b273'), sp('1e02', 'b')));
  assert.ok(same('https://mosaic.scdn.co/60/abc', 'https://mosaic.scdn.co/300/abc'));
});
test('on again, what came in long ago does not come in once more', () => {
  const p = page(), ended = [];
  const running = (name, iterations) => ({ animationName: name, finish: () => ended.push(name), effect: { getComputedTiming: () => ({ iterations }) } });
  p.document.getAnimations = () => [running('appin', 1), running('spin', Infinity), running(undefined, 1)];
  p.Motion.setLight(true); p.Motion.setLight(false);
  assert.deepEqual(ended, ['appin']);
});
test('back on, it moves again', () => {
  const p = page();
  p.Motion.setOn(false); p.Motion.setOn(true); p.Motion.setLight(true); p.Motion.setLight(false); p.hide(true); p.hide(false);
  assert.equal(p.Motion.calm.matches, false);
  p.Motion.fade(new p.El());
  assert.equal(p.started.length, 1);
});

test('a list: rows go from where they were to where they belong, new ones fade in, the rest stays still', () => {
  const p = page(), list = column(p, 'abcd');
  p.Motion.list(() => list.children, () => list.kids[0].remove());
  assert.deepEqual(p.started.map((a) => [a.el.name, a.frames[0].translate]), [['b', '0 56px'], ['c', '0 56px'], ['d', '0 56px']]);
  p.started.length = 0;
  const again = 'bcde'.split('').map((n) => Object.assign(new p.El(n), { moveKey: n })); // (drawn again: known by their keys)
  p.Motion.list(() => list.children, () => { [...list.kids].forEach((k) => k.remove()); list.append(...again); });
  assert.deepEqual(p.started.map((a) => [a.el.name, a.frames[0].opacity]), [['e', 0]]);
});
test('a list changed again in the middle of a movement: a row goes on from where it is seen', () => {
  const p = page(), list = column(p, 'abcd'), d = list.kids[3];
  p.Motion.list(() => list.children, () => list.kids[0].remove()); // d: from 168 to 112, seen at 140
  p.Motion.list(() => list.children, () => list.kids[0].remove()); // on to 56
  const of = p.started.filter((a) => a.el === d);
  assert.deepEqual(of.map((a) => a.frames[0].translate), ['0 56px', '0 84px']);
  assert.deepEqual(of.map((a) => !!a.over), [true, false]); // (never two at once)
});
test('a list: a row that comes from far away fades in, and only rows in sight are moved', () => {
  const p = page(), list = column(p, Array.from({ length: 500 }, (_, i) => 'r' + i));
  p.Motion.list(() => list.children, () => list.append(list.kids[0]));
  assert.ok(p.started.length <= 18, String(p.started.length));
  p.started.length = 0;
  p.Motion.list(() => list.children, () => list.kids[0].before(list.kids[9]));
  const first = p.started.find((a) => a.el === list.kids[0]);
  assert.deepEqual(Object.keys(first.frames[0]), ['opacity']);
});
test('a list on a screen that isn\'t showing only changes', () => {
  const p = page(), list = column(p, 'abc');
  list.kids[0].off = true;
  p.Motion.list(() => list.children, () => list.kids[2].remove());
  assert.equal(names(list), 'ab');
  assert.equal(p.started.length, 0);
});

test('the old cover waits for the new picture, but not for ever, and leaves with the screen', () => {
  const setUp = () => { const p = page(), img = new p.El('cover', YT); p.document.front = img; img.decode = () => new Promise(() => {}); p.Motion.cover([img], () => { img.src = YT2; }, false); return p; };
  const p = setUp();
  assert.equal(p.started.length, 0);
  assert.equal(p.body.kids.length, 1);
  p.later.forEach((f) => f());
  assert.equal(p.started.length, 1);
  p.started[0].finish();
  assert.equal(p.body.kids.length, 0);
  const q = setUp();
  q.Motion.screen(new q.El());
  assert.equal(q.body.kids.length, 0);
  q.later.forEach((f) => f());
  assert.equal(q.started.length, 1); // (the screen's own)
});
test('a Spotify cover is never faded, dimmed or covered', () => {
  const p = page(), img = new p.El('cover', YT);
  p.document.front = img;
  p.Motion.cover([img], () => { img.src = SP; }, true); // from YouTube Music's to Spotify's
  p.Motion.cover([img], () => { img.src = YT2; }, false); // and back
  assert.equal(img.src, YT2);
  assert.equal(p.started.length, 0);
});

test('what holds a Spotify cover moves without fading, but for whole screens', () => {
  const p = page(), { Motion, El } = p, holding = (n) => Object.assign(new El(n), { imgs: [{ src: SP }] });
  Motion.fade(holding('group')); Motion.refresh(holding('group')); // (nothing but fading: nothing at all)
  assert.equal(p.started.length, 0);
  Motion.rise(holding('bar'));
  assert.deepEqual(p.started.map((a) => [...a.frames].flatMap(Object.keys).join()), ['translate,translate']);
  p.started.length = 0;
  const list = column(p, 'ab'); // a new row with a Spotify cover is there at once
  Motion.list(() => list.children, () => list.append(holding('c')));
  assert.equal(p.started.length, 0);
  Motion.fade(Object.assign(new El(), { imgs: [{ src: YT }] }));
  Motion.screen(holding('screen'));
  assert.deepEqual(p.started.map((a) => 'opacity' in a.frames[0]), [true, true]);
});
test('a sorted playlist only shows its songs moving when another order is picked', () => {
  const sort = read('playsort.js'), mixes = read('mixes.js');
  assert.match(sort, /if \(picked\) Motion\.list\(/);
  assert.equal(sort.split('apply(true)').length - 1, 1);
  assert.match(sort.slice(sort.indexOf('function choose('), sort.indexOf('const buttonOf')), /apply\(true\)/);
  assert.match(mixes, /fill\(detailItem, [^\n]+\n\s+PlaySort\.order\(detailItem\.mix\)/);
});
test('Settings has the switch, on at first, with its words in Croatian; the styles stop with it', () => {
  const app = read('app.js'), page = read('index.html'), css = read('motion.css'), hr = read('lang-hr-app.js');
  assert.match(page, /id="animations" type="checkbox"/);
  assert.match(app, /animations: stored\('animations', true\)/);
  assert.match(app, /Motion\.setOn\(settings\.animations\)/);
  assert.match(app, /Motion\.setLight\(lightDrawing\)/);
  assert.match(css, /\.nomotion \*[^}]*animation: none !important; transition: none !important/);
  assert.ok(page.indexOf('motion.css') > page.indexOf('styles.css') && page.lastIndexOf('rel="stylesheet"') < page.indexOf('motion.css')); // (it has the last word)
  const said = /<span class="setname">Animations<\/span><span class="setdesc">([^<]+)</.exec(page)[1];
  assert.ok(hr.includes(`"${said}"`) && hr.includes("'Animations':"));
});
test('a window that fades away keeps the layout it has while open', () => {
  const kept = read('motion.css'), found = [];
  for (const f of fs.readdirSync(ui).filter((x) => x.endsWith('.css') && x !== 'motion.css')) {
    for (const [, name, inside] of read(f).matchAll(/^\s*([.#][\w-]+)(?:\[open\]|:popover-open) \{([^}]*)\}/gm)) {
      const layout = inside.split(';').map((x) => x.trim()).filter((x) => x && !/^(display|animation)/.test(x));
      const own = kept.split('\n').find((l) => l.startsWith(name + ' {')) || '';
      for (const x of layout) { found.push(name); assert.ok(own.includes(x + ';'), `${f}: "${name}" needs "${x}" in motion.css too`); }
    }
  }
  assert.ok(found.length >= 4, found.join());
});
test('the durations are the same in the script and in the style sheet', () => {
  const js = read('motion.js'), css = read('motion.css');
  for (const name of ['QUICK', 'SOFT', 'PAGE']) assert.equal(new RegExp(name + ' = (\\d+)').exec(js)[1], new RegExp('--' + name.toLowerCase() + ': (\\d+)ms').exec(css)[1], name);
});
