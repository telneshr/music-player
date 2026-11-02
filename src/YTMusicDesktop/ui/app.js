'use strict';

const $ = (id) => document.getElementById(id);
const all = (sel) => Array.from(document.querySelectorAll(sel));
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

const make = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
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

// ---------- what is playing ----------
function applyState(s) {
  state.pos = s.pos; state.dur = s.dur; state.playing = s.playing; state.at = performance.now();
  feedLyrics(s);

  all('[data-title]').forEach((e) => { e.textContent = s.title || 'Nothing playing'; });
  all('[data-artist]').forEach((e) => { e.textContent = s.title ? [s.artist, s.album].filter(Boolean).join(' · ') : 'Choose something on Home'; });
  document.title = s.title ? s.title + ' · telnes' : 'telnes';

  const art = safeArt(s.art);
  if (art !== state.art) {
    state.art = art;
    all('[data-art]').forEach((e) => { e.hidden = !art; if (art) e.src = art; });
    all('[data-noart]').forEach((e) => { e.hidden = !!art; });
  }

  all('[data-toggle]').forEach((e) => e.setAttribute('aria-label', s.playing ? 'Pause' : 'Play'));
  all('[data-iplay]').forEach((e) => { e.hidden = s.playing; });
  all('[data-ipause]').forEach((e) => { e.hidden = !s.playing; });

  $('like').classList.toggle('liked', s.liked);
  $('like').setAttribute('aria-label', s.liked ? 'Remove like' : 'Like');

  all('[data-seek]').forEach((e) => { e.max = Math.max(1, Math.floor(s.dur)); });
  all('[data-dur]').forEach((e) => { e.textContent = fmt(s.dur); });
  if (!state.volumeHeld) all('[data-volume]').forEach((e) => { e.value = s.volume; });

  if (s.signedIn && !homeLoaded) { homeLoaded = true; load({ kind: 'home' }, $('homeBody')); }
}

function applyQueue(items) {
  // Up next starts at the current song: what already played is left out.
  const at = Math.max(0, items.findIndex((t) => t.selected));
  const rows = items.slice(at).map((t) => {
    const row = songRow({ title: t.title, subtitle: t.artist, time: t.time, art: t.art }, () => send('jump', t.index, t.id));
    if (t.selected) row.classList.add('current');
    return row;
  });
  $('queue').replaceChildren(...rows);
  $('queue').scrollTop = 0;
}

// Position reports can arrive slowly while hidden, so the display keeps counting between them.
function tick() {
  const pos = state.playing ? state.pos + (performance.now() - state.at) / 1000 : state.pos;
  const shown = state.dur ? Math.min(pos, state.dur) : pos;
  if (!state.seeking) all('[data-seek]').forEach((e) => { e.value = Math.floor(shown); });
  all('[data-pos]').forEach((e) => { e.textContent = fmt(shown); });
  requestAnimationFrame(tick);
}

// ---------- screens ----------
let current = 'home', previous = 'home', homeLoaded = false;

function showView(name) {
  if (name !== 'detail') previous = name === current ? previous : current;
  current = name;
  all('.view').forEach((v) => v.classList.toggle('off', v.id !== 'view-' + name));
  all('.nav[data-view]').forEach((b) => b.classList.toggle('on', b.dataset.view === name));
  $('bar').hidden = name === 'playing';
  if (name === 'library' && !libraryLoaded) showLibrary('playlists');
}

// ---------- music data ----------
let nextRequest = 1;
const pending = new Map();

function load(query, target, after) {
  const reqId = nextRequest++;
  target.replaceChildren(make('p', 'note', 'Loading…'));
  pending.set(reqId, { target, after });
  send('fetch', 0, JSON.stringify({ ...query, reqId }));
}

function applyData(m) {
  const req = pending.get(m.reqId);
  if (!req) return;
  pending.delete(m.reqId);
  if (!m.ok) { req.target.replaceChildren(make('p', 'note', 'Could not load this. Try again in a moment.')); return; }
  if (!m.shelves.length) { req.target.replaceChildren(make('p', 'note', 'Nothing here.')); }
  else req.target.replaceChildren(...m.shelves.map(renderShelf));
  if (req.after) req.after(m.shelves);
}

function openItem(item) {
  const e = item.endpoint;
  if (e && e.browseEndpoint) openDetail(item);
  else playItem(item);
}

function playItem(item) {
  const e = item.play || item.endpoint;
  if (e && !e.browseEndpoint) send('play', 0, JSON.stringify(e));
}

function songRow(item, onClick) {
  const row = make('button', 'row');
  row.type = 'button';
  row.addEventListener('click', onClick);
  const img = make('img', 'thumb');
  img.alt = '';
  img.loading = 'lazy';
  const art = safeArt(item.art);
  if (art) img.src = art;
  const txt = make('span', 'txt');
  txt.append(make('span', 't1', item.title), make('span', 't2', item.subtitle || ''));
  row.append(img, txt);
  if (item.time) row.append(make('span', 't2', item.time));
  return row;
}

function card(item) {
  const b = make('button', 'card');
  b.type = 'button';
  b.addEventListener('click', () => openItem(item));
  const img = make('img', 'cardart');
  img.alt = '';
  img.loading = 'lazy';
  const art = safeArt(item.art);
  if (art) img.src = art;
  const txt = make('span', 'txt');
  txt.append(make('span', 't1', item.title), make('span', 't2', item.subtitle || ''));
  b.append(img, txt);
  return b;
}

// A shelf of albums and playlists scrolls sideways; a shelf of songs is a list.
function renderShelf(shelf) {
  const wrap = make('section', 'shelf');
  if (shelf.title) wrap.append(make('h2', 'sec', shelf.title));
  const opens = shelf.items.filter((i) => i.endpoint && i.endpoint.browseEndpoint).length;
  if (opens > shelf.items.length / 2) {
    const list = make('div', 'cards');
    list.append(...shelf.items.map(card));
    wrap.append(list);
  } else {
    const list = make('div', 'rows');
    list.append(...shelf.items.map((i) => songRow(i, () => openItem(i))));
    wrap.append(list);
  }
  return wrap;
}

function openDetail(item) {
  const art = safeArt(item.art);
  $('detailArt').hidden = !art;
  if (art) $('detailArt').src = art;
  $('detailTitle').textContent = item.title;
  $('detailSub').textContent = item.subtitle || '';
  $('detailPlay').hidden = true;
  showView('detail');
  $('view-detail').scrollTop = 0;
  load({ kind: 'browse', browseId: item.endpoint.browseEndpoint.browseId, params: item.endpoint.browseEndpoint.params }, $('detailBody'), (shelves) => {
    const first = item.play ? item : shelves.flatMap((s) => s.items).find((i) => !(i.endpoint && i.endpoint.browseEndpoint));
    if (!first) return;
    $('detailPlay').hidden = false;
    $('detailPlay').onclick = () => playItem(first);
  });
}

let libraryLoaded = false;
function showLibrary(section) {
  libraryLoaded = true;
  all('.chip').forEach((c) => c.classList.toggle('on', c.dataset.lib === section));
  load({ kind: section }, $('libraryBody'));
}

// ---------- messages from the app ----------
window.chrome.webview.addEventListener('message', (e) => {
  const m = e.data;
  if (m.type === 'state') applyState(m);
  else if (m.type === 'queue') applyQueue(m.items);
  else if (m.type === 'data') applyData(m);
});

// ---------- controls ----------
all('[data-toggle]').forEach((b) => b.addEventListener('click', () => send('toggle')));
all('[data-cmd]').forEach((b) => b.addEventListener('click', () => send(b.dataset.cmd)));
$('like').addEventListener('click', () => send('like'));
$('openPage').addEventListener('click', () => send('showPage'));
$('barNow').addEventListener('click', () => showView('playing'));
$('back').addEventListener('click', () => showView(previous));
all('.nav[data-view]').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));
all('.chip').forEach((c) => c.addEventListener('click', () => showLibrary(c.dataset.lib)));

// Only on Enter: each search goes to YouTube and may appear in the account's search history.
$('searchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const query = $('q').value.trim();
  if (query) load({ kind: 'search', query }, $('searchBody'));
});

all('[data-seek]').forEach((input) => {
  input.addEventListener('input', () => { state.seeking = true; });
  input.addEventListener('change', () => {
    const value = Number(input.value);
    state.seeking = false; state.pos = value; state.at = performance.now();
    send('seek', value);
  });
});

all('[data-volume]').forEach((input) => {
  input.addEventListener('input', () => {
    state.volumeHeld = true;
    send('volume', Number(input.value));
  });
  input.addEventListener('change', () => { state.volumeHeld = false; });
});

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

// For the test log: whether lyrics were found and the status line, never the lyrics themselves.
setInterval(() => {
  const doc = lyricsFrame.contentDocument;
  const root = doc && doc.querySelector('.lyrics-root');
  if (!root) { send('log', 0, 'lyrics view not loaded'); return; }
  const status = doc.querySelector('.np-status');
  send('log', 0, 'lyrics found=' + root.classList.contains('has-lyrics') + ' status=' + (status ? status.textContent : ''));
}, 5000);

showView('home');
requestAnimationFrame(tick);
send('ready');
