/* A test of a cloud timing service against the AI on a few songs: ElevenLabs' forced alignment (the song's
   vocals and its words in, each word's start out).

   Only for runs whose vocals the app kept (ai/runs/<title>.vocals.wav, written only while "keep vocals.txt" is
   in the ai folder). Each song's vocals and words are sent to ElevenLabs, one song at a time; the word starts
   come back into <runs>/elevenlabs/<title>.starts.json (numbers only), and the song's .vocals.wav is deleted.
   Score them with: npm run ai-bench -- --starts <runs>/elevenlabs --songs

   The key is read from the ai folder's "elevenlabs key.txt" (put there by the person), never printed.
   Prints song titles and numbers only, never lyrics; the service's answer (it holds the words) isn't kept.
   Without --go it only lists the songs it would send.

   node tools/cloud-align.ts [--runs dir] [--go]
*/
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const arg = (name: string, d: string) => { const i = process.argv.indexOf(name); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const ai = path.join(local, 'YTMusicDesktop', 'ai');
const runs = arg('--runs', path.join(ai, 'runs'));
const outDir = path.join(runs, 'elevenlabs');
const go = process.argv.includes('--go');

const songs = fs.readdirSync(runs).filter((f) => f.endsWith('.vocals.wav')).map((f) => f.slice(0, -'.vocals.wav'.length))
  .filter((s) => fs.existsSync(path.join(runs, s + '.lines.json')));
if (!songs.length) { console.log('No kept vocals: play the songs (start to end, timed fresh) while "keep vocals.txt" is in the ai folder.'); process.exit(0); }
console.log(`${go ? 'Sending' : 'Would send'} ${songs.length} song(s) to ElevenLabs:`);
songs.forEach((s) => console.log('  ' + s));
if (!go) { console.log('(Nothing sent. Add --go to send them.)'); process.exit(0); }

const keyFile = path.join(ai, 'elevenlabs key.txt');
if (!fs.existsSync(keyFile)) { console.log(`No key: put the ElevenLabs API key in "${keyFile}".`); process.exit(1); }
const key = fs.readFileSync(keyFile, 'utf8').trim();
fs.mkdirSync(outDir, { recursive: true });

interface Span { text: string; start: number; end: number }
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

for (const song of songs) {
  const run = JSON.parse(fs.readFileSync(path.join(runs, song + '.lines.json'), 'utf8')) as { lines: { words: string[] }[] };
  // The words as the app has them (headings and marks already out), a line per line; where each word starts in it.
  let text = '';
  const at: number[][] = run.lines.map((l, k) => {
    if (k > 0 && text) text += '\n';
    return l.words.map((w, j) => { if (j > 0) text += ' '; const i = text.length; text += w; return i; });
  });
  const wordCount = at.reduce((n, l) => n + l.length, 0);
  if (!wordCount) { console.log(`skipped (no words): ${song}`); continue; }

  const form = new FormData();
  form.append('file', new Blob([fs.readFileSync(path.join(runs, song + '.vocals.wav'))], { type: 'audio/wav' }), 'vocals.wav');
  form.append('text', text);
  let res: Response | null = null;
  for (let tries = 0; tries < 3; tries++) {
    res = await fetch('https://api.elevenlabs.io/v1/forced-alignment', { method: 'POST', headers: { 'xi-api-key': key }, body: form });
    if (res.status !== 429 && res.status < 500) break;
    const after = Number(res.headers.get('retry-after')) || 10;
    await wait(after * 1000);
  }
  if (!res || !res.ok) {
    let why = '';
    try { const e = await res!.json() as { detail?: { status?: string; message?: string } | string }; why = typeof e.detail === 'string' ? e.detail : (e.detail?.status || ''); } catch { /* none */ }
    console.log(`failed (${res?.status}${why ? ', ' + why : ''}): ${song}`);
    continue;
  }
  const answer = await res.json() as { characters?: Span[]; words?: Span[] };
  // Matched by letters (ElevenLabs may split words at apostrophes or dashes, or count spaces as words): each of
  // the song's words starts where the service's word holding its first letter does.
  const letters = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const theirs: number[] = []; let them = '';
  for (const w of answer.words || []) { const l = letters(w.text); for (let c = 0; c < l.length; c++) theirs.push(w.start); them += l; }
  let ours = ''; const firstLetter: number[][] = run.lines.map((l) => l.words.map((w) => { const i = ours.length; ours += letters(w); return i; }));
  let starts: (number | null)[][] | null = null;
  if (them === ours) starts = firstLetter.map((l, k) => l.map((i, j) => (letters(run.lines[k].words[j]) ? theirs[i] : null)));
  else console.log(`(letters: theirs ${them.length}, ours ${ours.length}, the same up to ${[...ours].findIndex((c, i) => c !== them[i])}; words back ${(answer.words || []).length}, characters back ${(answer.characters || []).length}, sent ${text.length})`);
  if (!starts) { console.log(`skipped (its words didn't line up with the song's): ${song}`); continue; }
  fs.writeFileSync(path.join(outDir, song + '.starts.json'), JSON.stringify({ Starts: starts }));
  fs.rmSync(path.join(runs, song + '.vocals.wav'));
  console.log(`timed: ${song} (${wordCount} words)`);
  await wait(1000);
}
