/* Combining two sources' lyrics: the join itself (join.ts), and what the engine keeps and shows of it.
   All songs, people and lines are made up. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { AMLL_DB } from '../src/amll.ts';
import { MemoryStorage } from '../src/cache.ts';
import { LyricsEngine } from '../src/engine.ts';
import { Joint, joinedName, joinedRecord, suggestJoin, type JoinSide } from '../src/join.ts';
import { buildLyrics, shownLines } from '../src/lyrics.ts';
import { parseTTML, toLyricsfile } from '../src/unison.ts';
import { fakeResponse } from '../demo/fake-lrclib.ts';
import { otherPlaceholderLines, placeholderLines, times } from './helpers.ts';
import type { FetchLike } from '../src/lrclib.ts';
import type { Line, LrcRecord } from '../src/types.ts';

const SONG = { title: 'Paper Boats', artist: 'Demo Band', duration: 200 };
type Row = [t: number, text: string, more?: Partial<Line>];
let id = 1;
const line = ([t, text, more]: Row): Line => ({ t, text, ...more });
/** A line with its words timed evenly over 3 s. */
const sung = (t: number, text: string, more?: Partial<Line>): Row => {
  const ws = text.split(' ');
  return [t, text, { end: t + 3, words: ws.map((w, i) => ({ text: i < ws.length - 1 ? w + ' ' : w, t: +(t + (3 * i) / ws.length).toFixed(3), end: +(t + (3 * (i + 1)) / ws.length).toFixed(3) })), ...more }];
};
function side(key: string, rows: Row[], o: Partial<JoinSide> & { rec?: Partial<LrcRecord> } = {}): JoinSide {
  const lines = rows.map(line), { rec, ...rest } = o;
  const r: LrcRecord = { id: id++, trackName: SONG.title, artistName: SONG.artist, duration: SONG.duration, syncedLyrics: null, plainLyrics: null, lyricsfile: toLyricsfile(lines), hasWordSync: lines.some((l) => !!l.words), ...rec };
  return { key, source: key, detail: '', r, lines, rank: 5, ...rest };
}
const T = placeholderLines(12), at = times(12, 10, 5);
const rows = (from = 0, to = 12, sh = 0, word = false): Row[] => T.slice(from, to).map((x, i) => (word ? sung(at[from + i] + sh, x) : [at[from + i] + sh, x]));
const texts = (ls: { text?: string; gap?: boolean }[]) => ls.filter((l) => !l.gap && l.text).map((l) => l.text);
const whole = (j: { a: Line[]; b: Line[] }) => texts([...j.a, ...j.b]);

/* ---------- where they meet ---------- */

test('one has the start, the other the rest: every line once, whichever line it switches at', () => {
  const a = side('A', rows(0, 8)), b = side('B', rows(3));
  const j = new Joint(a, b);
  for (let k = 0; k < 5; k++) {
    const o = j.at(k);
    assert.deepEqual(whole(o), T, 'switch at ' + k);
    assert.equal(o.cut, k);
    assert.deepEqual([o.shiftA, o.shiftB, o.fits], [0, 0, true]);
  }
  assert.equal(j.before(), 3);
  assert.deepEqual(new Joint(b, a).after().lines, 0);
  assert.equal(new Joint(a, b).after().lines, 4);
});

test('the same time apart all through: the one that ranks lower is moved', () => {
  const a = side('A', rows(0, 8, -2.4), { rank: 9 }), b = side('B', rows(3), { rank: 2 });
  const o = new Joint(a, b).at(0);
  assert.deepEqual([o.shiftA, o.shiftB, o.fits], [2.4, 0, true]);
  assert.deepEqual([...o.a, ...o.b].map((l) => +l.t.toFixed(2)), at);
  // The other way round, the second is moved.
  const p = new Joint({ ...a, rank: 1 }, b).at(0);
  assert.deepEqual([p.shiftA, p.shiftB], [0, -2.4]);
  assert.ok(Math.abs(p.at - (at[3] - 2.4)) < 0.011);
  // Moved by hand: those are right as they are.
  assert.deepEqual([new Joint({ ...a, moved: true }, b).at(0).shiftB], [-2.4]);
});

test('a first line right at the start of the song isn\'t lost when it moves before it', () => {
  const a = side('A', [sung(0.1, 'velvet lantern on the stair'), ...rows(0, 8)], { rank: 9 }), b = side('B', rows(0, 12, -0.4), { rank: 2 });
  const o = new Joint(a, b).at(6);
  assert.equal(o.a[0].text, 'velvet lantern on the stair');
  assert.equal(o.a[0].t, 0);
  assert.ok(o.a[0].words!.every((w) => w.t >= 0 && w.end! >= w.t));
  assert.equal(o.a.length + o.b.length, 13);
});

test('a time apart that changes is judged near the switch, and none is made up', () => {
  // (The second is 1 s later in the first half, and 6 s later in the second one.)
  const b = side('B', T.map((x, i): Row => [at[i] + (i < 6 ? 1 : 6), x]), { rank: 9 }), a = side('A', rows());
  const early = new Joint(a, b).at(2), late = new Joint(a, b).at(10);
  assert.equal(early.fits, true);
  assert.equal(early.shiftB, -1);
  assert.equal(late.shiftB, -6);
  // Nothing in common: each keeps its own times, and it's said.
  const other = side('C', otherPlaceholderLines(12).map((x, i): Row => [at[i], x]));
  const none = new Joint(a, other).at(5);
  assert.deepEqual([none.fits, none.shiftA, none.shiftB], [false, 0, 0]);
  assert.deepEqual(whole(none), [...T.slice(0, 5), ...texts(other.lines).slice(5)]);
});

test('lines broken in other places: the switch goes where no word comes twice or is lost', () => {
  const words = Array.from({ length: 40 }, (_, i) => 'word' + String.fromCharCode(97 + (i % 26)) + (i > 25 ? 'x' : ''));
  const cut = (n: number, from = 0) => { const out: Row[] = []; for (let i = 0; i < words.length;) { const k = i ? n : from || n; out.push([10 + i, words.slice(i, i + k).join(' ')]); i += k; } return out; };
  const all = words.join(' ');
  for (const [p, q] of [[cut(4), cut(8)], [cut(8), cut(4)], [cut(5), cut(7)], [cut(8, 7), cut(8)], [cut(8), cut(8, 6)]]) {
    const j = new Joint(side('A', p), side('B', q));
    for (let k = 0; k <= q.length; k++) assert.equal(whole(j.at(k)).join(' '), all, `${p.length}/${q.length} lines, at ${k}`);
  }
});

test('a chorus that comes back is told apart by when it comes', () => {
  const chorus = ['silver harbor hums along', 'and the lantern waits for me'];
  const texts12 = [T[0], T[1], ...chorus, T[4], T[5], ...chorus, T[8], T[9], ...chorus];
  const all = texts12.map((x, i): Row => [at[i], x]);
  const j = new Joint(side('A', all.slice(0, 9)), side('B', all.slice(2)));
  for (let k = 0; k < 10; k++) assert.deepEqual(whole(j.at(k)), texts12, 'at ' + k);
});

test('a line clicked in the first source is where the second one starts', () => {
  const j = new Joint(side('A', rows(0, 9)), side('B', rows(3)));
  assert.equal(j.lineFor(5), 2);
  assert.equal(j.lineFor(1), 0); // (the second hasn't got it: its first line after that)
  assert.equal(j.at(j.lineFor(5)).b[0].text, T[5]);
  const o = j.at(2);
  assert.deepEqual(o.from, [0, 1, 2, 3, 4]);
});

/* ---------- what stays with its line ---------- */

const TTML = '<tt xmlns:ttm="m"><head><metadata><ttm:agent xml:id="v1"/><ttm:agent xml:id="v2"/></metadata></head><body><div>'
  + '<p begin="0:10.0" end="0:13.0" ttm:agent="v1"><span begin="0:10.0" end="0:10.6">har</span><span begin="0:10.6" end="0:11.2">bor</span> <span begin="0:11.2" end="0:12.0">lights</span>'
  + '<span ttm:role="x-bg"><span begin="0:12.0" end="0:13.0">(low)</span></span></p>'
  + '<p begin="0:15.0" end="0:18.0" ttm:agent="v2"><span begin="0:15.0" end="0:16.0">slow</span> <span begin="0:16.0" end="0:18.0">tides</span></p></div></body></tt>';

test('syllables, words in brackets and the singers\' sides come along, and the times read back the same', () => {
  const lines = parseTTML(TTML), a: JoinSide = { ...side('A', []), lines, r: { id: 'x', lyricsfile: toLyricsfile(lines), hasWordSync: true } };
  const b = side('B', [[20, T[2], { agent: 'v1' }], [25, T[3], { agent: 'v2' }]]);
  const r = joinedRecord(a, b, new Joint(a, b).at(0), SONG)!;
  const media = { ...SONG, album: '' }, was = buildLyrics(a.r, media), now = buildLyrics(r, media);
  const plain = (m: typeof was, n: number) => m.items.filter((i) => !i.gap).slice(0, n).map((i) => ({ t: i.t, text: i.text, side: i.side, words: i.words!.map((w) => [w.text, w.t, w.syl, w.bg, w.bgTimed]) }));
  assert.deepEqual(plain(now, 2), plain(was, 2));
  assert.deepEqual(now.items.filter((i) => !i.gap).map((i) => i.side), ['left', 'right', 'left', 'right']);
  assert.deepEqual(r.joined!.parts.map((p) => p.timing), ['word', 'line']);
  assert.equal(now.items.filter((i) => !i.gap)[3].words ?? null, null, 'the second source\'s lines aren\'t timed by word');
});

test('the last line before the switch ends where the next one starts', () => {
  const a = side('A', [sung(10, T[0]), [15, T[1], { end: 40 }]]), b = side('B', [[10, T[0]], [15, T[1]], [20, T[2]]]);
  const o = new Joint(a, b).at(2);
  assert.equal(o.a[1].end, 20);
  assert.equal(o.a[0].end, 13);
});

test('singers named v1 and v2 the other way round get one side each', () => {
  const duet = (flip: boolean) => T.slice(0, 8).map((x, i): Row => [at[i], x, { agent: (i % 2 === 1) !== flip ? 'v2' : 'v1' }]);
  const o = new Joint(side('A', duet(true)), side('B', duet(false))).at(4);
  assert.deepEqual([...o.a, ...o.b].map((l) => l.agent), ['v1', 'v2', 'v1', 'v2', 'v1', 'v2', 'v1', 'v2']);
});

test('a translation stays under its line, also when only one source has any', () => {
  const a = side('A', rows(0, 6).map(([t, x], i): Row => [t, x, { tr: 'tr ' + i }])), b = side('B', rows());
  const r = joinedRecord(a, b, new Joint(a, b).at(4), SONG)!;
  const m = buildLyrics(r, { ...SONG, album: '' }).items.filter((i) => !i.gap);
  assert.deepEqual(m.slice(0, 6).map((i) => i.tr || ''), ['tr 0', 'tr 1', 'tr 2', 'tr 3', '', '']);
  assert.deepEqual(r.joined!.parts.map((p) => !!p.tr), [true, false]);
});

test('empty lines (instrumental breaks) don\'t move what belongs to the lines after them', () => {
  const rows3 = (name: string, from: number): Row[] => [[at[from], T[from], { tr: name + from, who: name + from }], [at[from] + 3, ''], [at[from + 1], T[from + 1], { tr: name + (from + 1), who: name + (from + 1) }],
    [at[from + 1] + 3, ''], [at[from + 2], T[from + 2], { tr: name + (from + 2), who: name + (from + 2) }]];
  // Singers' names stand in the lyrics as they're read; here they come with the lines, as a source shows them.
  const a = side('A', [[1, ''], ...rows3('a', 0)]), b = side('B', [[at[2] + 3, ''], ...rows3('b', 3), [at[5] + 4, ''], [at[8], T[8], { tr: 'b8', who: 'b8', speaker: 'Ana', sc: 0 }]]);
  const j = new Joint(a, b).at(1), r = joinedRecord(a, b, j, SONG)!;
  assert.ok([...j.a, ...j.b].some((l) => !l.text));
  const shown = buildLyrics(r, { ...SONG, album: '' }).items.filter((i) => !i.gap);
  assert.deepEqual(shown.map((i) => [i.text, i.tr, i.who]), ['a0', 'a1', 'a2', 'b3', 'b4', 'b5', 'b8'].map((x) => [T[+x.slice(1)], x, x]));
  assert.equal(shown[6].speaker, 'Ana');
});

test('nothing is made when one of the two has no line in it', () => {
  const a = side('A', rows()), b = side('B', rows()), j = new Joint(a, b);
  assert.equal(joinedRecord(a, b, j.at(0), SONG), null);
  assert.equal(joinedRecord(a, b, j.at(12), SONG), null);
  assert.equal(joinedName(joinedRecord(a, b, j.at(3), SONG)!), 'A + B');
});

/* ---------- the suggestion ---------- */

test('it suggests the source with the start the shown one lacks, then one with the end, then where the song is', () => {
  const full = side('Full', rows()), noStart = side('NoStart', rows(3)), noEnd = side('NoEnd', rows(0, 9));
  assert.deepEqual(suggestJoin([noStart, full], 'NoStart', 0), { a: 'Full', b: 'NoStart', cut: 0, why: 'start', lines: 3 });
  assert.deepEqual(suggestJoin([noEnd, full], 'NoEnd', 0), { a: 'NoEnd', b: 'Full', cut: 9, why: 'end', lines: 3 });
  assert.deepEqual(suggestJoin([full, side('Same', rows())], 'Full', 31), { a: 'Full', b: 'Same', cut: 5, why: null, lines: 0 });
  assert.equal(suggestJoin([full], 'Full', 0), null);
});

/* ---------- in the engine ---------- */

const clock = (t: number) => `0:${t.toFixed(3)}`.replace(/^0:(\d+\.\d+)$/, (_, s) => `${Math.floor(+s / 60)}:${(+s % 60).toFixed(3).padStart(6, '0')}`);
const ttml = (rs: Row[], sent = '') => `<tt><head><metadata>${sent}</metadata></head><body><div>` + rs.map(([t, text], n) => {
  const ws = text.split(' ');
  return `<p begin="${clock(t)}" end="${clock(t + 3)}" itunes:key="L${n + 1}">` + ws.map((w, i) => `<span begin="${clock(t + (3 * i) / ws.length)}" end="${clock(t + (3 * (i + 1)) / ws.length)}">${w}</span>`).join(' ') + '</p>';
}).join('') + '</div></body></tt>';
const sentOf = (n: number) => '<iTunesMetadata><translations><translation type="subtitle" xml:lang="en-US">' + Array.from({ length: n }, (_, i) => `<text for="L${i + 1}">meaning of ${i + 1}</text>`).join('') + '</translation></translations></iTunesMetadata>';
const INDEX = JSON.stringify({ metadata: [['musicName', ['Paper Boats']], ['artists', ['Demo Band']], ['ncmMusicId', ['111']], ['ttmlAuthorGithubLogin', ['lyric-maker']]], rawLyricFile: '1700000000000-1-aaaaaaaa.ttml' });
const LRC = T.map((x, i) => `[${String(Math.floor(at[i] / 60)).padStart(2, '0')}:${(at[i] % 60).toFixed(2).padStart(5, '0')}]${x}`).join('\n');
// AMLL has the first eight lines, Better Lyrics all but the first three, LRCLIB (by line) all.
function start(o: { storage?: MemoryStorage; sent?: boolean; seed?: (s: LyricsEngine) => void } = {}) {
  const lrclib = { id: 77, trackName: SONG.title, artistName: SONG.artist, albumName: '', duration: 70, instrumental: false, plainLyrics: T.join('\n'), syncedLyrics: LRC };
  const fetch = (async (url: string) => {
    if (url.startsWith(AMLL_DB)) return fakeResponse(url.includes('index') ? { status: 200, body: INDEX } : { status: 200, body: ttml(rows(0, 8)) });
    if (url.startsWith('https://api.betterlyrics')) return fakeResponse({ status: 200, body: { ttml: ttml(rows(3), o.sent ? sentOf(9) : '') } });
    if (url.includes('lrclib')) return fakeResponse({ status: 200, body: url.includes('/search') ? [lrclib] : lrclib });
    return fakeResponse({ status: 404, body: {} });
  }) as unknown as FetchLike;
  const storage = o.storage || new MemoryStorage();
  const e = new LyricsEngine({ fetch, storage, debounceMs: 0, durationWaitMs: 0 });
  o.seed?.(e);
  e.setTrack({ title: SONG.title, artist: SONG.artist, album: '', duration: 70, videoId: 'abcdefghijk' });
  return { e, storage };
}
const until = async (cond: () => boolean) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > 4000) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 5)); } };
const ready = async (o: Parameters<typeof start>[0] = {}) => { const s = start(o); await until(() => s.e.model.kind === 'synced' && !s.e.gathering && !!s.e.choices); return s; };
const KEY = 'demo band|paper boats';
const combine = (e: LyricsEngine) => {
  const sides = e.joinSides(), s = suggestJoin(sides, e.shownKey(), 0)!, a = sides.find((x) => x.key === s.a)!, b = sides.find((x) => x.key === s.b)!;
  assert.equal(e.keepJoined(joinedRecord(a, b, new Joint(a, b).at(s.cut), SONG)!), true);
  return s;
};
const dump = (s: MemoryStorage) => Object.fromEntries(Array.from({ length: s.length }, (_, i) => [s.key(i)!, s.getItem(s.key(i)!)!]));

test('AMLL\'s start and Better Lyrics\' rest, shown, offered, and still there the next time', async () => {
  const { e, storage } = await ready();
  assert.deepEqual(texts(e.model.items), T.slice(3), 'Better Lyrics alone has no start');
  assert.equal(e.canJoin(), true);
  const s = combine(e);
  assert.deepEqual([s.why, s.lines], ['start', 3]);
  assert.deepEqual(texts(e.model.items), T);
  assert.equal(e.shownSource(), 'AMLL TTML DB + Better Lyrics');
  assert.deepEqual(e.choices!.filter((c) => c.current).map((c) => [c.source, c.detail]), [['AMLL TTML DB + Better Lyrics', 'timed by word']]);
  assert.deepEqual(e.choices!.map((c) => c.source).slice(0, 3), ['Automatic', 'AMLL TTML DB + Better Lyrics', 'Better Lyrics']);
  assert.equal(e.canReport(), false);
  assert.equal(e.aiCanTime() && e.aiWanted(), false, 'the AI never times over them by itself');
  // Another start of the app: at once, and never thrown out with old lookups.
  const again = start({ storage });
  await until(() => again.e.model.kind === 'synced');
  assert.deepEqual(texts(again.e.model.items), T);
  again.e.store.prune(0);
  await until(() => !again.e.gathering && !!again.e.choices);
  // Another source to compare, then back.
  again.e.choose(again.e.choices!.find((c) => c.source === 'LRCLIB')!.key);
  assert.equal(again.e.joinedShown(), null);
  again.e.choose(again.e.choices!.find((c) => c.source.includes(' + '))!.key);
  assert.deepEqual(texts(again.e.model.items), T);
});

test('deleted, the song is as it was: Automatic, or what was picked before', async () => {
  const { e, storage } = await ready(), was = dump(storage), shown = JSON.stringify(e.model.items);
  combine(e);
  e.deleteJoined();
  assert.equal(JSON.stringify(e.model.items), shown);
  assert.equal(e.ownPick, false);
  assert.deepEqual(dump(storage), was);
  e.choose(e.choices!.find((c) => c.source === 'LRCLIB')!.key);
  combine(e);
  combine(e); // (changed once more: what was picked before them is still LRCLIB)
  e.deleteJoined();
  assert.equal(e.shownSource(), 'LRCLIB');
  assert.equal(e.ownPick, true);
  assert.equal(e.joinedKept(), null);
});

test('a timing the person confirmed stays, word for word, and shows again', async () => {
  const { e, storage } = await ready();
  const base = (e as unknown as { offered: { recs: Map<string, LrcRecord> } }).offered.recs.get('77:l')!;
  const file = 'x', kept = JSON.stringify({ at: 5, file, r: { ...base, id: 'mine:77', mine: 77 }, checked: true });
  const name = Object.keys(dump(storage)).find((k) => k.endsWith(KEY))!.slice(0, -KEY.length) + 'mytiming:' + KEY;
  storage.setItem(name, kept);
  const next = await ready({ storage });
  assert.equal(next.e.shownSource(), 'Your timing');
  assert.equal(next.e.joinSides().some((s) => s.source === 'Your timing'), false);
  combine(next.e);
  assert.equal(next.e.shownSource(), 'AMLL TTML DB + Better Lyrics');
  assert.equal(storage.getItem(name), kept);
  next.e.choose('auto');
  assert.equal(next.e.shownSource(), 'Your timing');
  next.e.deleteJoined();
  assert.equal(storage.getItem(name), kept);
  assert.equal(next.e.shownSource(), 'Your timing');
});

test('nothing about combined lyrics goes to telnes.de, also when they were checked', async () => {
  const { e } = await ready();
  e.setReview({ score: 8, notes: [], explicit: null });
  assert.ok(e.telnesDeDraft(), 'one source\'s lyrics do go');
  combine(e);
  assert.equal(e.telnesDeDraft(), null);
  assert.equal(e.siteFacts(), null);
  e.setReview({ score: 9, notes: ['good now'], explicit: null });
  assert.equal(e.telnesDeDraft(), null);
  assert.equal(e.review()!.current, true);
});

test('a source moved by hand is joined as moved, and its own move stays', async () => {
  const { e } = await ready();
  e.setHandShift(-500);
  combine(e);
  const ts = e.model.items.filter((i) => !i.gap).map((i) => +i.t.toFixed(2));
  assert.deepEqual(ts, at.map((t) => +(t - 0.5).toFixed(2)));
  assert.equal(e.handShift().ms, 0, 'the combined lyrics themselves aren\'t moved');
  // Moved as a whole, and changed after that: the source's own move is left alone.
  const parts = JSON.stringify(e.joinSides().map((s) => s.lines));
  e.setHandShift(200);
  assert.equal(e.handShift().ms, 200);
  assert.deepEqual(e.model.items.filter((i) => !i.gap).map((i) => +i.t.toFixed(2)), at.map((t) => +(t - 0.3).toFixed(2)));
  assert.equal(JSON.stringify(e.joinSides().map((s) => s.lines)), parts);
  combine(e);
  assert.equal(e.handShift().ms, 200);
  e.setHandShift(null);
  assert.equal(e.handShift().ms, 0);
  e.setHandShift(200);
  e.deleteJoined();
  assert.equal(e.handShift().ms, -500);
});

test('the translation a source sends shows under its lines, in the language asked for', async () => {
  const { e } = await ready({ sent: true });
  combine(e);
  const trs = () => e.model.items.filter((i) => !i.gap).map((i) => i.tr || '');
  assert.deepEqual(trs(), ['', '', '', ...Array.from({ length: 9 }, (_, i) => 'meaning of ' + (i + 1))]);
  assert.deepEqual(e.translationFrom(), { source: 'Better Lyrics', ai: '' });
  e.setOptions({ translateTo: 'Croatian' });
  assert.deepEqual(trs().filter(Boolean), []);
  e.setOptions({ translateTo: 'English' });
  assert.equal(trs().filter(Boolean).length, 9);
});
