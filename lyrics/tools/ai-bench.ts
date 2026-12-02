/* How well the AI word timing does on this PC's own songs, to compare versions of it (or other models).

   The truth is the timing the person vouched for, as the app keeps it (its local storage, read only):
   - lines fixed by hand (timed by hand, or the AI's lines fixed with the hand timer / "Adjust the timing"),
   - every line of a song whose timing they said is right ("The timing is right", t-sync).
   The AI's runs kept on this PC (ai/runs: what it heard, no sound, and the lines it was asked) are placed
   again, fresh (marks dropped), by telnes.exe --ai-check, and each word's start is compared; and each word's
   end where the person gave one (where a word goes out: its own end, else the next word's start).

   Read with care: the truth mostly began as the AI's own timing (the person said it's right, or moved only
   some of its words), so this version of the AI scores near perfect on it by itself. What it shows:
   - "said right" stays near 100% unless a change makes things worse (a check against going backwards);
   - "by hand" is how far the AI still is from the person's fixes: the one honest measure of being wrong;
   - another model (its hearing kept as runs in another folder, --runs) is measured against what the person
     accepted, which leans a little toward this one's timing: compare within 0.3 s and 1 s, not to the
     hundredth.

   Prints numbers and song titles only, never lyrics.

   --starts dir scores another service's word starts instead (<title>.starts.json, as tools/cloud-align.ts
   writes them), --storage dir reads a copy of the app's storage (taken before songs were timed again).

   node tools/ai-bench.ts [--exe path\to\telnes.exe] [--runs dir] [--starts dir] [--storage dir] [--songs]
*/
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { parseTiming, type OwnTiming } from '../src/owntiming.ts';

const arg = (name: string, d: string) => { const i = process.argv.indexOf(name); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const exe = arg('--exe', path.join(local, 'Programs', 'telnes', 'telnes.exe'));
const runs = arg('--runs', path.join(local, 'YTMusicDesktop', 'ai', 'runs'));
const storage = arg('--storage', path.join(local, 'YTMusicDesktop', 'WebView2-ui', 'EBWebView', 'Default', 'Local Storage', 'leveldb'));
const startsDir = arg('--starts', '');
const perSong = process.argv.includes('--songs');

// ---------- the app's local storage (LevelDB tables, snappy blocks), read only ----------
function varint(b: Buffer, p: { i: number }) { let r = 0, s = 0, c; do { c = b[p.i++]; r += (c & 0x7f) * 2 ** s; s += 7; } while (c & 0x80); return r; }
function unsnappy(b: Buffer) {
  const p = { i: 0 }, out = Buffer.alloc(varint(b, p)); let o = 0;
  while (p.i < b.length) {
    const t = b[p.i++], kind = t & 3;
    if (kind === 0) {
      let len = t >> 2;
      if (len >= 60) { const k = len - 59; len = 0; for (let j = 0; j < k; j++) len |= b[p.i++] << (8 * j); }
      len += 1; b.copy(out, o, p.i, p.i + len); p.i += len; o += len; continue;
    }
    let len: number, off: number;
    if (kind === 1) { len = ((t >> 2) & 7) + 4; off = ((t >> 5) << 8) | b[p.i++]; }
    else if (kind === 2) { len = (t >> 2) + 1; off = b.readUInt16LE(p.i); p.i += 2; }
    else { len = (t >> 2) + 1; off = b.readUInt32LE(p.i); p.i += 4; }
    for (let j = 0; j < len; j++) { out[o] = out[o - off]; o++; }
  }
  return out;
}
const block = (f: Buffer, off: number, size: number) => (f[off + size] === 1 ? unsnappy(f.subarray(off, off + size)) : f.subarray(off, off + size));
function entries(b: Buffer) {
  const n = b.readUInt32LE(b.length - 4), end = b.length - 4 - 4 * n, out: [Buffer, Buffer][] = [], p = { i: 0 };
  let key = Buffer.alloc(0);
  while (p.i < end) {
    const shared = varint(b, p), non = varint(b, p), vlen = varint(b, p);
    key = Buffer.concat([key.subarray(0, shared), b.subarray(p.i, p.i + non)]); p.i += non;
    out.push([key, b.subarray(p.i, p.i + vlen)]); p.i += vlen;
  }
  return out;
}
const text = (b: Buffer) => (b[0] === 0 ? b.subarray(1).toString('utf16le') : b.subarray(1).toString('latin1'));
function readStorage(dir: string): Map<string, string> {
  const newest = new Map<string, { seq: bigint; v: Buffer | null; k: Buffer }>();
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.ldb'))) {
    const f = fs.readFileSync(path.join(dir, name)), foot = f.subarray(f.length - 48), p = { i: 0 };
    varint(foot, p); varint(foot, p); const io = varint(foot, p), is = varint(foot, p);
    for (const [, h] of entries(block(f, io, is))) {
      const q = { i: 0 }, bo = varint(h, q), bs = varint(h, q);
      for (const [ik, v] of entries(block(f, bo, bs))) {
        const k = ik.subarray(0, ik.length - 8), tag = ik.readBigUInt64LE(ik.length - 8), id = k.toString('latin1');
        const prev = newest.get(id);
        if (!prev || prev.seq < tag >> 8n) newest.set(id, { seq: tag >> 8n, v: (tag & 0xffn) === 1n ? v : null, k });
      }
    }
  }
  const out = new Map<string, string>();
  for (const { k, v } of newest.values()) {
    const at = k.indexOf(0);
    if (at >= 0 && v) out.set(text(k.subarray(at + 1)), text(v));
  }
  return out;
}

// ---------- the truth ----------
type Lines = OwnTiming['lines'];
interface Truth { title: string; lines: Lines; trusted: Set<number>; hand: Set<number> }
const truths: Truth[] = [];
for (const [key, value] of readStorage(storage)) {
  const m = key.match(/(?:^|:)(mytiming|yourwords):/);
  if (!m) continue;
  let e: { file?: string; timed?: Lines | null; hand?: number[]; checked?: boolean; r?: { trackName?: string } };
  try { e = JSON.parse(value); } catch { continue; }
  let lines: Lines | null = null, title = '', hand: number[] = [], byHand = false;
  if (m[1] === 'mytiming' && typeof e.file === 'string') {
    const f = parseTiming(e.file);
    if (!f) continue;
    lines = f.lines; title = f.song; hand = f.hand || []; byHand = f.made !== 'ai';
  } else if (m[1] === 'yourwords' && e.timed) {
    lines = e.timed; title = e.r?.trackName || ''; hand = e.hand || [];
  }
  if (!lines || !title) continue;
  const all = lines.map((_, i) => i).filter((i) => lines![i]);
  const trusted = new Set(e.checked || byHand ? all : hand);
  if (trusted.size) truths.push({ title, lines, trusted, hand: new Set(byHand ? all : hand) });
}

// ---------- placing again, and comparing ----------
const runName = (title: string) => { let s = [...title].filter((c) => !'<>:"/\\|?*'.includes(c) && c >= ' ').join('').trim(); if (s.length > 80) s = s.slice(0, 80).trim(); return s; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-bench-'));
interface Score { words: number; errs: number[]; lines: number; linesOff: number }
const blank = (): Score => ({ words: 0, errs: [], lines: 0, linesOff: 0 });
const total = { hand: blank(), checked: blank() }, ends = { hand: blank(), checked: blank() };
const rows: string[] = [];
let songs = 0, missing = 0;
for (const t of truths) {
  const base = path.join(runs, runName(t.title));
  if (!fs.existsSync(base + '.voice.bin') || !fs.existsSync(base + '.lines.json')) { missing++; continue; }
  const run = JSON.parse(fs.readFileSync(base + '.lines.json', 'utf8'));
  // (Fresh: what was marked wrong, and where the timing shown had each line, left out.)
  run.lines = run.lines.map((l: Record<string, unknown>) => ({ t: l.t ?? null, words: l.words, ...(l.stop != null ? { stop: l.stop } : {}) }));
  if (run.lines.length !== t.lines.length) { missing++; continue; }
  let out: { Starts?: ((number | null)[] | null)[]; Ends?: ((number | null)[] | null)[] };
  if (startsDir) {
    const f = path.join(startsDir, runName(t.title) + '.starts.json');
    if (!fs.existsSync(f)) { missing++; continue; }
    out = JSON.parse(fs.readFileSync(f, 'utf8'));
  } else {
    const inFile = path.join(tmp, 'lines.json'), outFile = path.join(tmp, 'out.json');
    fs.writeFileSync(inFile, JSON.stringify(run));
    try { execFileSync(exe, ['--ai-check', base + '.voice.bin', inFile, outFile], { stdio: 'ignore' }); } catch { /* (its answer says) */ }
    out = JSON.parse(fs.readFileSync(outFile, 'utf8'));
  }
  if (!out.Starts) { missing++; continue; }
  songs++;
  const song = { hand: blank(), checked: blank() };
  for (const k of t.trusted) {
    const truth = t.lines[k], ai: (number | null)[] | null = out.Starts[k];
    if (!truth || !ai || ai.length !== truth.length) continue;
    const s = t.hand.has(k) ? song.hand : song.checked;
    s.lines++;
    const first = truth.findIndex((w) => w.t != null);
    if (first >= 0 && (ai[first] == null || Math.abs(ai[first]! - truth[first].t!) > 1)) s.linesOff++;
    truth.forEach((w, j) => { if (w.t != null && ai[j] != null) { s.words++; s.errs.push(Math.abs(ai[j]! - w.t)); } });
    // Ends: the AI's end, else its next word's start, else the next line's.
    const aiEnds = out.Ends?.[k];
    if (!aiEnds) continue;
    let nextLine: number | null = null;
    for (let x = k + 1; x < out.Starts.length && nextLine == null; x++) nextLine = (out.Starts[x] || []).find((t) => t != null) ?? null;
    const es = t.hand.has(k) ? ends.hand : ends.checked;
    truth.forEach((w, j) => {
      if (w.end == null || ai[j] == null) return;
      const goes = aiEnds[j] ?? ai.slice(j + 1).find((t) => t != null) ?? nextLine;
      if (goes != null) { es.words++; es.errs.push(Math.abs(goes - w.end)); }
    });
  }
  for (const g of ['hand', 'checked'] as const) {
    total[g].words += song[g].words; total[g].errs.push(...song[g].errs); total[g].lines += song[g].lines; total[g].linesOff += song[g].linesOff;
  }
  if (perSong) rows.push(`${line(song.hand, '')} | ${line(song.checked, '')} | ${t.title}`);
}
fs.rmSync(tmp, { recursive: true, force: true });

function line(s: Score, label: string) {
  if (!s.words) return (label + ' ').padEnd(label ? 10 : 0) + '        -                                   ';
  const e = [...s.errs].sort((a, b) => a - b), med = e[e.length >> 1], mean = e.reduce((a, b) => a + b, 0) / e.length;
  const within = (x: number) => Math.round((100 * e.filter((d) => d <= x).length) / e.length);
  return `${label ? label.padEnd(10) : ''}${String(s.words).padStart(5)} words, median ${med.toFixed(2)} s, mean ${mean.toFixed(2)} s, ${String(within(0.3)).padStart(3)}% ≤0.3 s, ${String(within(1)).padStart(3)}% ≤1 s, lines off >1 s ${s.linesOff}/${s.lines}`;
}
console.log(startsDir ? `starts from: ${startsDir}` : `telnes: ${exe}`);
console.log(`songs: ${songs} placed again (${missing} with a vouched timing but no run kept here)`);
if (perSong) { console.log('per song: lines fixed by hand | lines of songs said right'); rows.forEach((r) => console.log(r)); }
console.log(line(total.hand, 'by hand'));
console.log(line(total.checked, 'said right'));
console.log('word ends, where the person gave one:');
console.log(line(ends.hand, 'by hand'));
console.log(line(ends.checked, 'said right'));
