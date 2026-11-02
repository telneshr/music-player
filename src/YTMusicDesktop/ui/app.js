'use strict';

const $ = (id) => document.getElementById(id);
const send = (cmd, value, id) => window.chrome.webview.postMessage({ cmd, value, id });

const fmt = (s) => {
  const t = Math.max(0, Math.floor(s || 0));
  return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
};

// YouTube's images only; the page's security policy enforces the same list.
const safeArt = (url) => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /(^|\.)(googleusercontent\.com|ytimg\.com|ggpht\.com)$/.test(u.hostname) ? u.href : '';
  } catch { return ''; }
};

const state = { pos: 0, dur: 0, playing: false, at: 0, seeking: false, volumeHeld: false, art: '' };

// ---------- the lyrics view, a page of its own inside the Lyrics tab ----------
const lyricsFrame = $('lyrics');
const lyricsApi = () => { try { return lyricsFrame.contentWindow.lyrics || null; } catch { return null; } };
let lyricsTrack = null;

lyricsFrame.addEventListener('load', () => {
  const style = lyricsFrame.contentDocument.documentElement.style;
  style.setProperty('--bg', '#121212');
  style.setProperty('--hi', '#ffd23f');
  lyricsTrack = null;
  const api = lyricsApi();
  if (api) {
    api.view.onSeek = (seconds) => {
      state.pos = seconds; state.at = performance.now();
      api.setPlayback({ position: seconds, playing: state.playing, at: Date.now() });
      send('seek', seconds);
    };
  }
});

function feedLyrics(s) {
  const api = lyricsApi();
  if (!api) return;
  // The length decides between uploads, so a length that arrives late counts as a change.
  const key = s.title ? JSON.stringify([s.title, s.artist, Math.round(s.dur)]) : '';
  if (key !== lyricsTrack) {
    lyricsTrack = key;
    api.setTrack(s.title ? { title: s.title, artist: s.artist, album: s.album, duration: s.dur } : null);
  }
  if (s.title) api.setPlayback({ position: s.pos, playing: s.playing, at: Date.now() });
}

// For the test log: whether lyrics were found and the status line, never the lyrics themselves.
setInterval(() => {
  const doc = lyricsFrame.contentDocument;
  const root = doc && doc.querySelector('.lyrics-root');
  if (!root) { send('log', 0, 'lyrics view not loaded'); return; }
  const status = doc.querySelector('.np-status');
  send('log', 0, 'lyrics found=' + root.classList.contains('has-lyrics') + ' status=' + (status ? status.textContent : ''));
}, 5000);

function applyState(s) {
  state.pos = s.pos; state.dur = s.dur; state.playing = s.playing; state.at = performance.now();
  feedLyrics(s);

  $('title').textContent = s.title || 'Nothing playing';
  $('artist').textContent = s.title ? [s.artist, s.album].filter(Boolean).join(' · ') : 'Choose something with Browse';
  document.title = s.title ? s.title + ' · telnes' : 'telnes';

  const art = safeArt(s.art);
  if (art !== state.art) {
    state.art = art;
    $('art').hidden = !art;
    $('noart').hidden = !!art;
    if (art) $('art').src = art;
  }

  $('toggle').setAttribute('aria-label', s.playing ? 'Pause' : 'Play');
  $('iplay').hidden = s.playing;
  $('ipause').hidden = !s.playing;

  $('like').classList.toggle('liked', s.liked);
  $('like').setAttribute('aria-label', s.liked ? 'Remove like' : 'Like');

  $('seek').max = Math.max(1, Math.floor(s.dur));
  $('dur').textContent = fmt(s.dur);
  if (!state.volumeHeld) $('volume').value = s.volume;
}

function applyQueue(items) {
  const rows = items.map((t) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = t.selected ? 'row current' : 'row';
    row.addEventListener('click', () => send('jump', t.index, t.id));

    const img = document.createElement('img');
    img.className = 'thumb';
    img.alt = '';
    img.loading = 'lazy';
    const art = safeArt(t.art);
    if (art) img.src = art;

    const txt = document.createElement('span');
    txt.className = 'txt';
    const title = document.createElement('span');
    title.className = 't1';
    title.textContent = t.title;
    const artist = document.createElement('span');
    artist.className = 't2';
    artist.textContent = t.artist;
    txt.append(title, artist);

    const time = document.createElement('span');
    time.className = 't2';
    time.textContent = t.time;

    row.append(img, txt, time);
    return row;
  });
  $('queue').replaceChildren(...rows);
  const current = $('queue').querySelector('.current');
  if (current) current.scrollIntoView({ block: 'nearest' });
}

// Position reports can arrive slowly while hidden, so the display keeps counting between them.
function tick() {
  const pos = state.playing ? state.pos + (performance.now() - state.at) / 1000 : state.pos;
  const shown = state.dur ? Math.min(pos, state.dur) : pos;
  if (!state.seeking) $('seek').value = Math.floor(shown);
  $('pos').textContent = fmt(state.seeking ? Number($('seek').value) : shown);
  requestAnimationFrame(tick);
}

window.chrome.webview.addEventListener('message', (e) => {
  const m = e.data;
  if (m.type === 'state') applyState(m);
  else if (m.type === 'queue') applyQueue(m.items);
});

$('toggle').addEventListener('click', () => send('toggle'));
$('next').addEventListener('click', () => send('next'));
$('prev').addEventListener('click', () => send('prev'));
$('like').addEventListener('click', () => send('like'));
$('browse').addEventListener('click', () => send('showPage'));

$('seek').addEventListener('input', () => { state.seeking = true; });
$('seek').addEventListener('change', () => {
  const value = Number($('seek').value);
  state.seeking = false; state.pos = value; state.at = performance.now();
  send('seek', value);
});

$('volume').addEventListener('input', () => {
  state.volumeHeld = true;
  send('volume', Number($('volume').value));
});
$('volume').addEventListener('change', () => { state.volumeHeld = false; });

const showTab = (lyrics) => {
  $('queue').classList.toggle('off', lyrics);
  $('lyrics').classList.toggle('off', !lyrics);
  $('tabq').classList.toggle('on', !lyrics);
  $('tabl').classList.toggle('on', lyrics);
};
$('tabq').addEventListener('click', () => showTab(false));
$('tabl').addEventListener('click', () => showTab(true));

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLButtonElement) return;
  if (e.code === 'Space') { e.preventDefault(); send('toggle'); }
});

requestAnimationFrame(tick);
send('ready');
