'use strict';

const $ = (id) => document.getElementById(id);
const send = (cmd, value) => window.chrome.webview.postMessage({ cmd, value });

const fmt = (s) => {
  const t = Math.max(0, Math.floor(s || 0));
  return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
};

const safeArt = (url) => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /(^|\.)(googleusercontent\.com|ytimg\.com|ggpht\.com)$|^i\.scdn\.co$/.test(u.hostname) ? u.href : '';
  } catch { return ''; }
};

const state = { pos: 0, dur: 0, playing: false, at: 0, seeking: false, art: '' };
let words = [], offset = 0, names = null, still = false;

function applyState(s) {
  // (When the page read the position: under load the report can arrive a moment later.)
  const age = s.playing && s.at > 0 ? Math.max(0, Math.min(3, (Date.now() - s.at) / 1000)) : 0;
  state.pos = s.pos + age; state.dur = s.dur; state.playing = s.playing; state.at = performance.now();
  const shown = names && names.from === s.title ? names : s;
  $('title').toggleAttribute('data-tr', !shown.title); // (no song: the app's words, translated)
  $('title').textContent = ArtistNames.song(shown.title, shown.artist) || 'Nothing playing';
  $('artist').textContent = s.title ? ArtistNames.once(shown.artist) : '';
  const art = safeArt(s.art);
  if (art !== state.art) {
    state.art = art;
    $('art').hidden = !art;
    $('noart').hidden = !!art;
    if (art) {
      $('art').src = art;
      // (A Spotify cover is never dimmed.)
      if (!still && !document.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches && !/scdn\.co\//.test(art)) $('art').animate([{ opacity: .35 }, { opacity: 1 }], { duration: 320, easing: 'ease' });
    }
  }
  $('toggle').setAttribute('aria-label', s.playing ? 'Pause' : 'Play');
  $('toggle').classList.toggle('playing', s.playing);
  // These are drawings, which have no "hidden" setting of their own: only the attribute works.
  $('iplay').toggleAttribute('hidden', s.playing);
  $('ipause').toggleAttribute('hidden', !s.playing);
  $('seek').max = Math.max(1, Math.floor(s.dur));
  $('dur').textContent = fmt(s.dur);
  SeekBar.kick();
}

// One line at a time arrives from the main window, with its word timing when there is any.
function applyLine(m) {
  names = m.names || null;
  offset = m.offset || 0;
  words = [];
  const line = $('line'), was = line.textContent;
  line.className = 'miniline';
  if (m.status != null) {
    line.classList.add('plain');
    line.textContent = m.status;
  } else if (m.gap) {
    line.classList.add('plain');
    line.textContent = '· · ·';
  } else {
    const parts = m.words.map((w) => {
      const span = document.createElement('span');
      span.className = w.joined ? 'word joined' : 'word'; // (joined: the syllables of one word)
      span.textContent = w.text;
      words.push({ span, t: w.t, end: w.end });
      return span;
    });
    line.replaceChildren(...parts);
  }
  $('next').textContent = m.next || '';
  // The new line is there at once, as before, and only comes up softly. (Its words fill by the clock.)
  if (!still && !document.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches && line.textContent !== was) [line, $('next')].forEach((e) => e.animate([{ opacity: .3 }, { opacity: 1 }], { duration: 160, easing: 'ease' }));
}

// The words fill 30 times a second while it plays (as in the lyrics), and the time and the slider's
// value change only when the second does.
// In between the page sleeps, whatever the monitor's rate.
let tickShown = '';
function tick() {
  setTimeout(() => requestAnimationFrame(tick), state.playing ? 29 : 96);
  const pos = state.playing ? state.pos + (performance.now() - state.at) / 1000 : state.pos;
  const shown = state.dur ? Math.min(pos, state.dur) : pos;
  const key = [Math.floor(shown), state.dur, state.seeking].join('|');
  if (key !== tickShown) {
    tickShown = key;
    if (!state.seeking) $('seek').value = Math.floor(shown);
    $('pos').textContent = fmt(shown);
  }
  const t = pos + offset;
  for (const w of words) {
    const p = w.end > w.t ? (t - w.t) / (w.end - w.t) : (t >= w.t ? 1 : 0);
    const x = Math.max(-14, Math.min(114, p * 128 - 14)).toFixed(1) + '%';
    if (w.x !== x) { w.x = x; w.span.style.setProperty('--x', x); }
  }
}

window.chrome.webview.addEventListener('message', (e) => {
  const m = e.data;
  if (m.type === 'state') applyState(m);
  else if (m.type === 'line') applyLine(m);
  else if (m.type === 'theme') {
    const root = document.documentElement.style;
    ['bg', 'panel', 'raise', 'accent'].forEach((k) => root.setProperty('--' + k, m[k]));
    SeekBar.refresh();
    SeekBar.setStyle(m.bar);
    still = !!m.still; // (animations are off, or a game runs: motion.js in the main window)
    document.documentElement.classList.toggle('nomotion', still);
  }
});

$('toggle').addEventListener('click', () => send('toggle'));
$('prev').addEventListener('click', () => send('prev'));
$('next-track').addEventListener('click', () => send('next'));
$('expand').addEventListener('click', () => send('expand'));
$('close').addEventListener('click', () => send('close'));
// Anywhere that isn't a control moves the window.
window.addEventListener('mousedown', (e) => {
  if (e.button === 0 && !e.target.closest('button, input')) send('drag');
});
$('seek').addEventListener('input', () => { state.seeking = true; });
$('seek').addEventListener('change', () => {
  const value = Number($('seek').value);
  state.seeking = false; state.pos = value; state.at = performance.now();
  send('seek', value);
});
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLButtonElement) return;
  if (e.code === 'Space') { e.preventDefault(); send('toggle'); }
});

// The seek bar is drawn by seekbar.js, smoothly, 30 times a second at most (as the words fill).
SeekBar.init({ fps: 30, source: () => ({ pos: state.playing ? state.pos + (performance.now() - state.at) / 1000 : state.pos, dur: state.dur, playing: state.playing, seeking: state.seeking }) });
requestAnimationFrame(tick);
send('ready');
