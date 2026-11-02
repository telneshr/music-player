/* Demo page: the lyrics view driven by a simulated player, as the Windows app would drive it.
   LRCLIB is simulated too (made-up songs), unless the page is opened with ?live=1. */
import { createLyricsApp } from '../src/app.ts';
import { MemoryStorage } from '../src/cache.ts';
import { DEMO_SONGS, type DemoSong } from './songs.ts';
import { fakeFetch } from './fake-lrclib.ts';

const q = new URLSearchParams(location.search);
const live = q.get('live') === '1';
const $ = (id: string) => document.getElementById(id)!;

const records = DEMO_SONGS.flatMap((s) => s.records);
const app = createLyricsApp($('lyrics'), {
  // A fresh cache each time (the real view keeps its cache in local storage).
  storage: new MemoryStorage(),
  fetch: live ? undefined : fakeFetch(records, { delayMs: 120 }),
});
(window as unknown as { lyrics: unknown }).lyrics = app;
if (!live) app.setGeminiKey('demo-only-not-a-real-key'); // the pretend Gemini answers anything

/* ---------- simulated player ---------- */
const player = {
  song: null as (DemoSong | { title: string; artist: string; album: string; duration: number; note: string }) | null,
  base: 0, baseAt: 0, playing: false,
  position(now = performance.now()) {
    const p = this.base + (this.playing ? (now - this.baseAt) / 1000 : 0);
    return this.song && this.song.duration > 0 ? Math.min(p, this.song.duration) : p;
  },
  set(pos: number, playing: boolean) { this.base = Math.max(0, pos); this.baseAt = performance.now(); this.playing = playing; },
};
let lastSent = 0, sends = 0;
// Reports to the view: at every change, then only every `interval` seconds (as a host might).
function report() {
  const err = Number(($('err') as HTMLSelectElement).value) || 0;
  const pos = player.position() + (err ? (Math.random() * 2 - 1) * err : 0);
  app.setPlayback({ position: Math.max(0, pos), playing: player.playing, at: Date.now() });
  lastSent = performance.now(); sends++;
}
function interval() { return Number(($('interval') as HTMLSelectElement).value) * 1000; }

function play(song: typeof player.song, from = 0) {
  player.song = song;
  if (!song) { app.setTrack(null); return; }
  app.setTrack({ title: song.title, artist: song.artist, album: song.album, duration: song.duration });
  player.set(from, true);
  report();
  $('note').textContent = song.note;
}

const pick = $('song') as HTMLSelectElement;
for (const s of DEMO_SONGS) { const o = document.createElement('option'); o.value = s.id; o.textContent = `${s.title} — ${s.artist}`; pick.appendChild(o); }
pick.addEventListener('change', () => play(DEMO_SONGS.find((s) => s.id === pick.value) || null));
$('playpause').addEventListener('click', () => { player.set(player.position(), !player.playing); report(); });
$('back').addEventListener('click', () => { player.set(player.position() - 10, player.playing); report(); });
$('fwd').addEventListener('click', () => { player.set(player.position() + 10, player.playing); report(); });
$('restart').addEventListener('click', () => { player.set(0, true); report(); });

// The song loops; position reports go out every `interval`.
setInterval(() => {
  const s = player.song;
  if (s && player.playing && s.duration > 0 && player.position() >= s.duration - 0.05) { app.setTrack(null); play(s, 0); return; }
  if (s && player.playing && performance.now() - lastSent >= interval()) report();
}, 100);
// Readout: the player's real position next to what the view shows.
setInterval(() => {
  const real = player.position(), shown = app.engine.position();
  $('readout').textContent = `player ${real.toFixed(2)} s · view ${shown.toFixed(2)} s · off ${(shown - real >= 0 ? '+' : '') + (shown - real).toFixed(2)} s · reports sent ${sends} · next in ${Math.max(0, (interval() - (performance.now() - lastSent)) / 1000).toFixed(0)} s`;
  $('playpause').textContent = player.playing ? 'Pause' : 'Play';
}, 200);

if (live && q.get('title')) {
  play({ title: q.get('title') || '', artist: q.get('artist') || '', album: q.get('album') || '', duration: Number(q.get('duration')) || 0, note: 'Live LRCLIB lookup.' }, Number(q.get('t')) || 0);
} else {
  const first = DEMO_SONGS.find((s) => s.id === q.get('song')) || DEMO_SONGS[0];
  pick.value = first.id;
  play(first, Number(q.get('t')) || 0);
}
