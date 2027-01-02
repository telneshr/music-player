/* The menus of a right-click in the lyrics: a short first page about the line, and the song's own entries on two
   pages in the same menu. The real view's methods, on a page small enough to write here. All lines are made up. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage } from '../src/cache.ts';
import { LyricsEngine } from '../src/engine.ts';
import { LyricsView } from '../src/view.ts';
import { fakeResponse } from '../demo/fake-lrclib.ts';
import type { FetchLike } from '../src/lrclib.ts';
import type { LrcRecord } from '../src/types.ts';

/* ---------- a page with only what the menus use ---------- */
const ROW = 40, WIDTH = 240, room = { w: 642, h: 580 };
let focused: Fake | null = null;
class Fake {
  tag: string; kids: (Fake | string)[] = []; attrs: Record<string, string> = {}; style: Record<string, string> = {}; dataset = {};
  hidden = false; disabled = false; className = ''; title = ''; type = ''; scrollTop = 0;
  private on: [string, (ev: unknown) => void, boolean][] = [];
  constructor(tag = 'div') { this.tag = tag; }
  classList = {
    has: () => new Set(this.className.split(' ').filter(Boolean)),
    contains: (c: string) => this.classList.has().has(c),
    add: (...cs: string[]) => { this.className = [...new Set([...this.classList.has(), ...cs])].join(' '); },
    remove: (...cs: string[]) => { this.className = [...this.classList.has()].filter((c) => !cs.includes(c)).join(' '); },
  };
  set innerHTML(_: string) { /* (the icons) */ }
  get textContent(): string { return this.kids.map((k) => (typeof k === 'string' ? k : k.textContent)).join(''); }
  set textContent(s: string) { this.kids = [s]; }
  append(...k: (Fake | string)[]) { this.kids.push(...k); }
  replaceChildren(...k: (Fake | string)[]) { this.kids = k; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  addEventListener(type: string, fn: (ev: unknown) => void, first = false) { this.on.push([type, fn, first]); }
  get all(): Fake[] { return this.kids.flatMap((k) => (typeof k === 'string' ? [] : [k, ...k.all])); }
  contains(x: Fake) { return x === this || this.all.includes(x); }
  querySelectorAll(s: string) { return s === 'button' ? this.all.filter((x) => x.tag === 'button') : []; }
  querySelector() { return null; }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  focus() { focused = this; }
  click() { for (const [t, fn] of this.on) if (t === 'click') fn({ stopPropagation() {}, detail: 1 }); }
  get offsetWidth() { return WIDTH; }
  // (A row of 40 a button, 13 a line between them, 14 around them all; the style sheet keeps it 16 under the window.)
  get offsetHeight() { return Math.min(14 + this.kids.reduce((a, k) => a + (typeof k !== 'string' && k.tag === 'button' ? ROW : 13), 0), room.h - 16); }
}
class Rect { x: number; y: number; constructor(x = 0, y = 0) { this.x = x; this.y = y; } }
Object.assign(globalThis, {
  document: { createElement: (t: string) => new Fake(t), get activeElement() { return focused; } }, DOMRect: Rect, Node: Fake,
  HTMLTextAreaElement: class {}, HTMLInputElement: class {},
});
Object.defineProperties(globalThis, { innerWidth: { get: () => room.w, configurable: true }, innerHeight: { get: () => room.h, configurable: true } });

/* ---------- songs ---------- */
const LINES = ['Paper boats on the river', 'Drifting slowly past the pier', 'Every light a little louder', 'Let the evening carry on'];
const starts = LINES.map((l, i) => l.split(' ').map((_, k) => 2 + i * 5 + k * 0.5));
const upload = (o: Partial<LrcRecord> = {}): LrcRecord => ({
  id: 123456, trackName: 'Paper Boats', artistName: 'Demo Band', duration: 30,
  syncedLyrics: LINES.map((l, i) => `[00:${String(2 + i * 5).padStart(2, '0')}.00]${l}`).join('\n') + '\n[00:28.00]', plainLyrics: LINES.join('\n'), ...o,
});
const TTML = '<tt><body><div>' + LINES.map((l, i) => `<p begin="${2 + i * 5}s" end="${6 + i * 5}s">${l}</p>`).join('') + '</div></body></tt>';
const until = async (cond: () => boolean) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > 4000) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 5)); } };

async function song(rec: LrcRecord | null, better = false) {
  const fetch = (async (url: string) => {
    if (url.includes('api.betterlyrics')) return better ? fakeResponse({ status: 200, body: { ttml: TTML } }) : fakeResponse({ status: 404, body: {} });
    if (!url.includes('lrclib') || !rec) return fakeResponse({ status: 404, body: {} });
    return fakeResponse({ status: 200, body: url.includes('/search') ? [rec] : rec });
  }) as unknown as FetchLike;
  const e = new LyricsEngine({ fetch, storage: new MemoryStorage(), debounceMs: 0, durationWaitMs: 0 });
  e.setTrack({ title: 'Paper Boats', artist: 'Demo Band', album: '', duration: 30, videoId: 'abcdefghijk' });
  await until(() => !!e.key && ['synced', 'plain', 'none'].includes(String(e.model.kind)) && (e.model.kind !== 'none' || !(rec || better)));
  return e;
}
const byAi = (e: LyricsEngine) => assert.equal(e.saveAiTiming(e.aiRequest()!.key, starts), true);

const CASES: Record<string, () => Promise<LyricsEngine>> = {
  'a source': () => song(null, true),
  'LRCLIB': () => song(upload()),
  'LRCLIB, timed by the AI': async () => { const e = await song(upload()); byAi(e); return e; },
  'LRCLIB, timed by the AI and checked': async () => { const e = await CASES['LRCLIB, timed by the AI'](); e.checkLocalSync(true); return e; },
  'your own': async () => { const e = await song(upload()); assert.ok(e.saveYourWords(LINES.join('\n'))); return e; },
  'your own, timed by the AI': async () => { const e = await CASES['your own'](); byAi(e); return e; },
  'without times': () => song(upload({ syncedLyrics: null })),
  'words written by the AI': async () => {
    const e = await song(null);
    assert.ok(e.saveAiWritten(e.aiWriteRequest()!.key, LINES.map((text, i) => ({ t: 2 + i * 5, end: 6 + i * 5, text, starts: starts[i] })), '', 'English'));
    return e;
  },
  'none': () => song(null),
};

/* ---------- the view, with everything the app can connect ---------- */
const HOST = ['onAiTime', 'onAiWrite', 'onSaveTiming', 'onUpload', 'onReview', 'onLinkLrclib', 'onTelnesDe'];
function viewOf(e: LyricsEngine, host = HOST) {
  const v = Object.create(LyricsView.prototype);
  const called: string[] = [];
  const line = new Fake(), m = e.model, all = m.kind === 'plain' ? m.plain : m.items;
  Object.assign(v, { engine: e, menu: new Fake(), root: new Fake(), credit: new Fake(), nodes: all.map(() => new Fake()), menuLine: -1, choosing: false, shifting: null, menuUp: null, menuBack: null, menuAt: null });
  v.menu.hidden = true;
  for (const h of HOST) v[h] = host.includes(h) ? () => called.push(h) : null;
  for (const f of ['startFree', 'stopFree', 'armReturn', 'toast']) v[f] = () => {};
  v.lineAt = () => all.findIndex((x: { text?: string; gap?: boolean }) => !x.gap && x.text === LINES[1]);
  const ev = (x: number, y: number) => ({ target: line, clientX: x, clientY: y, preventDefault() {}, stopPropagation() {} });
  const rows = (): string[] => v.menu.kids.map((k: Fake) => (k.tag === 'button' ? k.textContent : '-'));
  const press = (label: string) => { const b = v.menu.querySelectorAll('button').find((x: Fake) => x.textContent === label); assert.ok(b, 'no ' + label + ' in ' + rows().join(', ')); b.click(); };
  return {
    v, called, rows, press,
    line: (x = 100, y = 100) => v.onLineMenu(ev(x, y)),
    song: (x = 100, y = 100) => v.onSongMenu(ev(x, y)),
    // (Says whether the key was kept from doing what a button does with it.)
    key: (key: string, repeat = false) => { let kept = false; v.onKey({ key, repeat, target: focused, preventDefault() { kept = true; }, stopImmediatePropagation() {} }); return kept; },
    // Every page: the first, and each one opened from it.
    pages: () => {
      const out: Record<string, string[]> = { first: rows() };
      for (const name of v.menu.querySelectorAll('button').filter((b: Fake) => b.attrs['aria-haspopup']).map((b: Fake) => b.textContent)) {
        press(name); out[name] = rows(); press(name); // (its name on top goes back)
        assert.deepEqual(rows(), out.first);
      }
      return out;
    },
  };
}
const SYNCED = ['Explain line', 'Choose more lines', 'Speaker or music part…'];
const DOORS = ['-', 'Song lyrics', 'Song timing'];

/* What a right-click on a line had before the pages, from telnes at 2754dcc (Cancel and the music part aside, see below). */
const BEFORE: Record<string, string[]> = {
  'a source': ['Explain line', 'Choose more lines', 'Shift the whole timing…', 'Check these lyrics…', 'Correct the lyrics…'],
  'LRCLIB': ['Explain line', 'Choose more lines', 'Time the words with AI', 'Time the words yourself', 'Shift the whole timing…', 'Check these lyrics…', 'Correct the lyrics…'],
  'LRCLIB, timed by the AI': ['Explain line', 'Choose more lines', 'Mark as timed wrong…', 'Adjust the timing…', 'The timing is right', 'Time the words with AI again', 'Time the words again yourself', 'Save timing file…', 'Upload to LRCLIB…', 'Delete the AI’s timing', 'Check these lyrics…', 'Correct the lyrics…'],
  'LRCLIB, timed by the AI and checked': ['Explain line', 'Choose more lines', 'Mark as timed wrong…', 'Adjust the timing…', 'Time the words with AI again', 'Time the words again yourself', 'Save timing file…', 'Upload to LRCLIB…', 'Send to telnes.de', 'Delete the AI’s timing', 'Mark the timing as not checked', 'Check these lyrics…', 'Correct the lyrics…'],
  'your own': ['Explain line', 'Choose more lines', 'Time the words with AI', 'Time the words yourself', 'Upload to LRCLIB…', 'Check these lyrics…', 'Change your lyrics…', 'Delete your lyrics'],
  'your own, timed by the AI': ['Explain line', 'Choose more lines', 'Mark as timed wrong…', 'Adjust the timing…', 'The timing is right', 'Time the words with AI again', 'Time the words yourself', 'Upload to LRCLIB…', 'Link to an LRCLIB entry…', 'Delete the AI’s timing', 'Check these lyrics…', 'Change your lyrics…', 'Delete your lyrics'],
  'without times': ['Explain line', 'Choose more lines', 'Time the words with AI', 'Time the words yourself', 'Check these lyrics…', 'Correct the lyrics…'],
  'words written by the AI': ['Explain line', 'Choose more lines', 'The timing is right', 'Check these lyrics…', 'Write the words again with AI…', 'Delete the AI’s words', 'Use your own lyrics instead…'],
};
for (const [name, had] of Object.entries(BEFORE)) {
  test(`${name}: the first page is short, and nothing the long menu had is gone`, async () => {
    const m = viewOf(await CASES[name]());
    m.line();
    const p = m.pages(), now = Object.values(p).flat();
    const timed = name !== 'your own' && name !== 'without times';
    const fixable = name.includes('timed by the AI');
    assert.deepEqual(p.first, [...(timed ? SYNCED : SYNCED.slice(0, 2)), ...(fixable ? ['Adjust the timing…', 'Mark as timed wrong…'] : []), ...DOORS]);
    for (const label of had) assert.ok(now.includes(label), label);
    // The same pages where there's no line.
    m.song();
    const s = m.pages();
    assert.deepEqual(s.first, DOORS.slice(1));
    assert.deepEqual([s['Song lyrics'], s['Song timing']], [p['Song lyrics'], p['Song timing']]);
    assert.ok(s['Song lyrics'].includes('Search again on every source'));
  });
}
test('no lyrics: what the song offers at once, with nothing to open first', async () => {
  const m = viewOf(await CASES.none());
  m.song();
  assert.deepEqual(m.pages(), { first: ['Add the lyrics yourself…', 'Write the words with AI…', 'Search again on every source'] });
});
test('deleting stands last on its page, apart from the rest, and never on the first page', async () => {
  await Promise.all(Object.keys(CASES).map(async (name) => {
    const m = viewOf(await CASES[name]());
    m.song();
    for (const [page, rows] of Object.entries(m.pages())) {
      const at = rows.findIndex((r) => r.startsWith('Delete'));
      if (at < 0) continue;
      assert.notEqual(page, 'first');
      assert.equal(rows[at - 1], '-', name);
      assert.ok(rows.slice(at).every((r) => r.startsWith('Delete')), name);
    }
  }));
});
test('without developer mode there is nothing to send or upload', async () => {
  const m = viewOf(await CASES['LRCLIB, timed by the AI'](), ['onAiTime', 'onAiWrite', 'onSaveTiming']);
  m.line();
  assert.deepEqual(m.pages()['Song timing'], ['Song timing', '-', 'The timing is right', 'Time the words with AI again', 'Time the words again yourself', '-', 'Save timing file…', '-', 'Delete the AI’s timing']);
});
test('an entry on a page closes the menu and does its work', async () => {
  const e = await CASES['LRCLIB, timed by the AI'](), m = viewOf(e);
  m.line(); m.press('Song timing'); m.press('The timing is right');
  assert.equal(m.v.menu.hidden, true);
  assert.deepEqual(e.localSync(), { checked: true });
  m.line(); m.press('Song timing'); m.press('Time the words with AI again');
  assert.deepEqual(m.called, ['onAiTime']);
});
test('a timing said to be right isn\'t taken back by a key too many', async () => {
  const m = viewOf(await CASES['LRCLIB, timed by the AI and checked']());
  m.line(); m.key('ArrowUp'); m.key('ArrowRight');
  assert.equal(focused!.textContent, 'Time the words with AI again');
  assert.equal(m.rows().indexOf('Mark the timing as not checked'), m.rows().indexOf('Check these lyrics…') + 1); // (the last of its group)
  assert.equal(m.key('Enter', true), true); // (held down since the first page)
  assert.equal(m.key('Enter'), false);
});
test('the line stays marked while a page is open, and no longer once the menu is closed', async () => {
  const m = viewOf(await CASES.LRCLIB()), marked = () => m.v.nodes.filter((n: Fake) => n.classList.contains('picked')).length;
  m.line(); m.press('Song lyrics');
  assert.equal(marked(), 1);
  m.v.closeMenu();
  assert.equal(marked(), 0);
});
test('by keyboard: Right or Enter opens a page, Left or Esc goes back to where it was, Esc closes', async () => {
  const m = viewOf(await CASES.LRCLIB()), on = () => focused!.textContent;
  m.line();
  assert.equal(on(), 'Explain line');
  m.key('ArrowRight'); // (nothing to open there)
  assert.equal(m.rows()[0], 'Explain line');
  m.key('ArrowUp');
  assert.equal(on(), 'Song timing'); // (round the end; lines between are skipped)
  m.key('ArrowRight');
  assert.deepEqual([m.rows()[0], on()], ['Song timing', 'Time the words with AI']);
  m.key('ArrowUp');
  assert.equal(on(), 'Song timing'); // (the way back)
  m.key('ArrowLeft');
  assert.deepEqual([m.rows()[0], on()], ['Explain line', 'Song timing']);
  m.key('ArrowUp'); focused!.click(); // (Enter on a button is a click)
  assert.equal(m.rows()[0], 'Song lyrics');
  m.key('Escape');
  assert.deepEqual([m.v.menu.hidden, m.rows()[0], on()], [false, 'Explain line', 'Song lyrics']);
  m.key('ArrowLeft'); // (already the first page)
  assert.equal(m.v.menu.hidden, false);
  m.key('Escape');
  assert.equal(m.v.menu.hidden, true);
});
test('every page stays inside the window, however small, and wherever the click was', async () => {
  const e = await CASES['LRCLIB, timed by the AI and checked']();
  for (const [w, h] of [[642, 580], [300, 260]]) for (const [x, y] of [[0, 0], [w - 1, h - 1], [w / 2, h - 30]]) {
    Object.assign(room, { w, h });
    const m = viewOf(e), inside = async (what: string) => {
      await Promise.resolve();
      const r = { width: WIDTH, height: m.v.menu.offsetHeight }, left = parseFloat(m.v.menu.style.left), top = parseFloat(m.v.menu.style.top);
      assert.ok(left >= 8 && top >= 8 && left + r.width <= w - 8 && top + r.height <= h - 8, `${what} at ${x},${y} in ${w}x${h}: ${left},${top}`);
    };
    m.line(x, y); await inside('first');
    m.press('Song timing'); await inside('timing');
    m.key('Escape'); await inside('first again');
  }
  Object.assign(room, { w: 642, h: 580 });
});
