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

// YouTube lists small covers, but the same address serves any size. Video stills can't be resized
// that way, so those ask for the larger still by the video's id, and keep the small one as a fallback.
function setCover(img, url, size, videoId) {
  const small = safeArt(url);
  if (!small) return;
  let big = small.replace(/=w\d+-h\d+/, `=w${size}-h${size}`).replace(/=s\d+/, `=s${size}`);
  if (videoId && /(^|\.)ytimg\.com$/.test(new URL(small).hostname)) big = `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/sddefault.jpg`;
  img.onerror = () => { img.onerror = null; img.src = small; };
  img.src = big;
}

// A cover made in the app wins over YouTube's. When it's removed, the original comes back.
const browseIdOf = (item) => (item.endpoint && item.endpoint.browseEndpoint && item.endpoint.browseEndpoint.browseId) || '';
// Home sometimes offers a playlist as "play this" instead of "open this", with the id elsewhere.
const coverIdOf = (item) => browseIdOf(item)
  || (item.play && item.play.watchPlaylistEndpoint && item.play.watchPlaylistEndpoint.playlistId)
  || (item.endpoint && item.endpoint.watchPlaylistEndpoint && item.endpoint.watchPlaylistEndpoint.playlistId) || '';
function setItemCover(img, item, size) {
  const id = coverIdOf(item);
  img.coverItem = item;
  if (id && Covers.apply(img, id, size)) return;
  setCover(img, item.art, size, item.id);
}
Covers.onChange((id) => {
  all('img[data-cover-id]').forEach((img) => {
    if (img.dataset.coverId === id && img.coverItem && !Covers.has(id)) setCover(img, img.coverItem.art, Number(img.dataset.coverSize), img.coverItem.id);
  });
});

const make = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

const state = { pos: 0, dur: 0, playing: false, at: 0, seeking: false, volumeHeld: false, art: '', id: '' };

// ---------- settings kept on this PC (the Gemini key is kept encrypted by the app instead) ----------
const stored = (key, fallback) => {
  try { const v = localStorage.getItem('telnes.' + key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
};
const store = (key, value) => { try { localStorage.setItem('telnes.' + key, JSON.stringify(value)); } catch { /* not saved */ } };

const settings = { translateTo: stored('translateTo', 'English'), showTranslations: stored('showTranslations', true), offsetMs: stored('offsetMs', 0) };
let hiddenPlaylists = stored('hiddenPlaylists', []);
let geminiKey = '';

function applyLyricsOptions() {
  const api = lyricsApi();
  if (api) api.setOptions({ ...settings });
}

// ---------- the lyrics view, a page of its own inside the Lyrics tab ----------
const lyricsFrame = $('lyrics');
const lyricsApi = () => { try { return lyricsFrame.contentWindow.lyrics || null; } catch { return null; } };
let lyricsTrack = null;
let audioWanted = false;

lyricsFrame.addEventListener('load', () => {
  const doc = lyricsFrame.contentDocument, style = doc.documentElement.style;
  // Clicking a lyric line moves the keyboard into the lyrics, so the keys have to work there too.
  lyricsFrame.contentWindow.addEventListener('keydown', onKey);
  // See-through, so the colour behind the Playing screen shows through the lyrics too.
  style.setProperty('--bg', 'transparent');
  style.setProperty('--fill', '#ffd23f');
  style.setProperty('--font', 'Manrope, "Segoe UI", sans-serif');
  const fonts = doc.createElement('link');
  fonts.rel = 'stylesheet';
  fonts.href = '../fonts/manrope.css';
  doc.head.append(fonts);
  lyricsTrack = null;
  const api = lyricsApi();
  if (api) {
    api.setGeminiKey(geminiKey);
    applyLyricsOptions();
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

  if (s.id !== state.id) {
    state.id = s.id;
    all('.track').forEach((r) => r.classList.toggle('current', !!s.id && r.dataset.id === s.id));
  }
  state.repeat = s.repeat;
  const repeating = s.repeat === 'ONE' || s.repeat === 'ALL';
  all('[data-repeat]').forEach((b) => {
    b.classList.toggle('active', repeating);
    b.setAttribute('aria-pressed', String(repeating));
    b.setAttribute('aria-label', s.repeat === 'ONE' ? 'Repeat: this song' : s.repeat === 'ALL' ? 'Repeat: this queue' : 'Repeat: off');
  });
  all('[data-repeat-one]').forEach((e) => { e.hidden = s.repeat !== 'ONE'; });
  $('repeatFlag').hidden = s.repeat !== 'ONE';
  showQueueNote();

  // Real word-by-word timing is rare, so it gets the colours of LRCLIB's "Word Synced" label.
  const api = lyricsApi();
  const lyrics = api && api.engine.model;
  const wordSynced = !!(lyrics && lyrics.kind === 'synced' && lyrics.items.some((i) => i.words));
  $('wordFlag').hidden = !wordSynced;
  all('[data-art]').forEach((e) => e.classList.toggle('wordsync', wordSynced));

  // Audio levels are only read while the lyrics have several timings to choose between.
  const wantAudio = !!(api && api.engine.picker.wanted && s.playing);
  if (wantAudio !== audioWanted) {
    audioWanted = wantAudio;
    send('audio', wantAudio ? 1 : 0);
  }

  all('[data-title]').forEach((e) => { e.textContent = s.title || 'Nothing playing'; });
  all('[data-artist]').forEach((e) => { e.textContent = s.title ? [s.artist, s.album].filter(Boolean).join(' · ') : 'Pick a song to start'; });
  document.title = s.title ? s.title + ' · telnes' : 'telnes';
  $('heroLabel').textContent = s.playing ? 'Now playing' : s.title ? 'Pick up where you left off' : 'Nothing playing yet';

  const art = safeArt(s.art);
  if (art !== state.art) {
    state.art = art;
    all('[data-art]').forEach((e) => { e.hidden = !art; if (art) e.src = art; });
    all('[data-noart]').forEach((e) => { e.hidden = !!art; });
    refreshAmbient();
  }

  all('[data-toggle]').forEach((e) => e.setAttribute('aria-label', s.playing ? 'Pause' : 'Play'));
  all('[data-iplay]').forEach((e) => { e.hidden = s.playing; });
  all('[data-ipause]').forEach((e) => { e.hidden = !s.playing; });

  $('like').classList.toggle('liked', s.liked);
  $('like').setAttribute('aria-label', s.liked ? 'Remove like' : 'Like');

  all('[data-seek]').forEach((e) => { e.max = Math.max(1, Math.floor(s.dur)); });
  all('[data-dur]').forEach((e) => { e.textContent = fmt(s.dur); });
  if (!state.volumeHeld) all('[data-volume]').forEach((e) => { e.value = s.volume; fillSlider(e); });

  if (s.signedIn && !homeLoaded) { homeLoaded = true; loadHome(); }
}

// How far along a slider is, for the coloured part of its track.
function fillSlider(input) {
  const min = Number(input.min), max = Number(input.max);
  input.style.setProperty('--p', (max > min ? (Number(input.value) - min) / (max - min) * 100 : 0) + '%');
}

// The room behind the Playing and album screens takes its colour from the cover showing there.
function refreshAmbient() {
  const src = current === 'playing' ? state.art : current === 'detail' && !$('detailArt').hidden ? $('detailArt').src : '';
  const ambient = $('ambient');
  if (src && ambient.getAttribute('src') !== src) ambient.src = src;
  ambient.classList.toggle('on', !!src);
}

let shuffledUntil = 0;

// Sits beside the tabs, so it never moves the queue. A repeating song shows under the song instead.
function showQueueNote() {
  $('tabNote').textContent = performance.now() < shuffledUntil ? 'Queue shuffled'
    : state.repeat === 'ALL' ? 'Repeating queue' : '';
}

// Shuffle mixes the queue once rather than staying on, so it lights up briefly to confirm.
all('[data-shuffle]').forEach((b) => b.addEventListener('click', () => {
  shuffledUntil = performance.now() + 2500;
  all('[data-shuffle]').forEach((x) => x.classList.add('active'));
  showQueueNote();
  setTimeout(() => { all('[data-shuffle]').forEach((x) => x.classList.remove('active')); showQueueNote(); }, 2500);
}));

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
  all('[data-seek]').forEach((e) => { if (!state.seeking) e.value = Math.floor(shown); fillSlider(e); });
  all('[data-pos]').forEach((e) => { e.textContent = fmt(shown); });
  requestAnimationFrame(tick);
}

// ---------- screens ----------
let current = 'home', homeLoaded = false;

// Screens left behind, newest last, for Esc and the Back button. An album or playlist keeps its item to reopen it.
const MAX_VISITED = 30;
let visited = [], detailItem = null;

function rememberScreen() {
  visited.push({ view: current, item: current === 'detail' ? detailItem : null, scroll: $('view-' + current).scrollTop });
  if (visited.length > MAX_VISITED) visited.shift();
}

function showView(name) {
  if (name !== current) rememberScreen();
  switchView(name);
}

function goBack() {
  let last = visited.pop();
  // Forgetting a deleted playlist can leave the screen we're already on next in line.
  while (last && last.view === current && last.view !== 'detail') last = visited.pop();
  if (!last) return;
  // The detail screen still holds the last album or playlist, so only a different one is fetched again.
  if (last.view === 'detail' && last.item !== detailItem) { fillDetail(last.item, last.scroll); return; }
  switchView(last.view);
  $('view-' + last.view).scrollTop = last.scroll;
}

function switchView(name) {
  current = name;
  send('log', 0, 'view ' + name);
  all('.view').forEach((v) => v.classList.toggle('off', v.id !== 'view-' + name));
  all('.nav[data-view]').forEach((b) => b.classList.toggle('on', b.dataset.view === name));
  $('bar').hidden = name === 'playing';
  refreshAmbient();
  if (name === 'library' && !libraryLoaded) loadLibrary();
  if (name === 'settings') showHiddenStatus();
  if (name === 'search' && !$('searchBody').children.length) showSearchStart();
}

// ---------- music data ----------
let lastQuery = '';
let nextRequest = 1;
const pending = new Map();

function load(query, target, after, options = {}) {
  const reqId = nextRequest++;
  target.dataset.req = reqId;
  target.replaceChildren(make('p', 'note', 'Loading…'));
  pending.set(reqId, { target, after, options, path: query.kind === 'search' ? '/search' : '/browse' });
  send('fetch', 0, JSON.stringify({ ...query, reqId }));
}

function applyData(m) {
  const req = pending.get(m.reqId);
  if (!req) return;
  pending.delete(m.reqId);
  if (req.onMore) { req.onMore(m); return; }
  // Going back quickly can leave an older answer arriving after the screen moved on.
  if (req.target.dataset.req !== String(m.reqId)) return;
  if (!m.ok) { req.target.replaceChildren(make('p', 'note', 'Could not load this. Try again in a moment.')); return; }
  req.options.editable = !!m.editable;
  if (req.options.limit) {
    const items = m.shelves.flatMap((s) => s.items).slice(0, req.options.limit);
    m.shelves = items.length ? [{ title: '', items, more: '' }] : [];
  }
  if (!m.shelves.length) { req.target.replaceChildren(make('p', 'note', 'Nothing here.')); }
  else if (req.options.search) req.target.replaceChildren(renderSearch(m.shelves, req.path));
  else if (req.options.home) renderHome(m.shelves, req);
  else req.target.replaceChildren(...m.shelves.map((s) => renderShelf(s, req.options, req.path)));
  if (req.after) req.after(m.shelves, !!m.editable);
  if (req.options.scrollTo) req.target.closest('.view').scrollTop = req.options.scrollTo;
}

// Long lists arrive in batches: the next one is fetched as the end of the list comes into view.
function addLoadMore(list, token, path, addItems) {
  if (!token) return;
  const marker = make('p', 'note', 'Loading more…');
  list.after(marker);
  const observer = new IntersectionObserver((seen) => {
    if (!seen.some((e) => e.isIntersecting)) return;
    observer.disconnect();
    const reqId = nextRequest++;
    pending.set(reqId, {
      onMore: (m) => {
        marker.remove();
        if (!m.ok) { list.after(make('p', 'note', 'Could not load the rest of this list.')); return; }
        const items = m.shelves.flatMap((s) => s.items);
        addItems(items);
        addLoadMore(list, (m.shelves.find((s) => s.more) || {}).more, path, addItems);
      },
    });
    send('fetch', 0, JSON.stringify({ kind: 'more', token, path, reqId }));
  }, { rootMargin: '600px' });
  observer.observe(marker);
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
  setItemCover(img, item, 180);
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
  setItemCover(img, item, 480);
  const txt = make('span', 'txt');
  txt.append(make('span', 't1', item.title), make('span', 't2', item.subtitle || ''));
  b.append(img, txt);
  return b;
}

// One song in an album or playlist: number, cover, title, artist, album, length.
function trackRow(item, number, fallbackArt, options) {
  const row = make('button', 'track');
  row.type = 'button';
  row.dataset.id = item.id || '';
  if (item.id && item.id === state.id) row.classList.add('current');
  row.addEventListener('click', () => openItem(item));
  const img = make('img', 'thumb small');
  img.alt = '';
  img.loading = 'lazy';
  setCover(img, safeArt(item.art) || fallbackArt, 140);
  // YouTube runs these together: "Song • Artist • Album • 3:21 • 56M plays". Each gets its own column.
  const parts = (item.subtitle || '').split(/\s*[·•]\s*/).filter(Boolean);
  const take = (pattern) => { const i = parts.findIndex((p) => pattern.test(p)); return i < 0 ? '' : parts.splice(i, 1)[0]; };
  const length = item.time || take(/^\d+:\d\d(:\d\d)?$/);
  const plays = take(/\d.*\s*(plays?|views?)$/i);
  const type = /^(song|video|album|single|ep|artist|playlist)$/i.test(parts[0] || '') ? parts.shift() : '';
  const txt = make('span', 'txt');
  txt.append(make('span', 't1', item.title), make('span', 't2', [type, parts[0]].filter(Boolean).join(' · ')));
  if (number == null) row.classList.add('nonum');
  else row.append(make('span', 'num', String(number)));
  row.append(img, txt, make('span', 't2 album', parts.slice(1).join(' · ')));
  if (number == null) row.append(make('span', 't2 plays', plays));
  row.append(make('span', 't2 len', length));
  if (!item.id) return row;

  // The buttons sit beside the row rather than inside it, as a button can't hold other buttons.
  const wrap = make('div', 'trackwrap');
  const actions = make('div', 'rowacts');
  actions.append(rowAction('Add to playlist', ADD_ICON, () => openAddDialog(item.id, item.title)));
  if (options && options.editable && item.setVideoId) {
    actions.append(rowAction('Remove from this playlist', REMOVE_ICON, () => askConfirm({
      title: 'Remove this song?', text: `"${item.title}" will be removed from this playlist on your YouTube account.`, yes: 'Remove',
      run: () => act({ kind: 'remove', playlistId: options.playlistId, videoId: item.id, setVideoId: item.setVideoId }),
      done: () => wrap.remove(),
    })));
  }
  wrap.append(row, actions);
  return wrap;
}

const ADD_ICON = 'M4 6h12M4 12h12M4 18h7M18 14v7M14.5 17.5h7';
const REMOVE_ICON = 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3';

function rowAction(label, icon, onClick) {
  const b = make('button', 'ib');
  b.type = 'button';
  b.title = label;
  b.setAttribute('aria-label', label);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'ic'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', icon);
  svg.append(path);
  b.append(svg);
  b.addEventListener('click', onClick);
  return b;
}

// ---------- changes to your YouTube account ----------
let nextAct = 1;
const pendingActs = new Map();
function act(query) {
  return new Promise((resolve) => {
    const reqId = nextAct++;
    pendingActs.set(reqId, resolve);
    send('act', 0, JSON.stringify({ ...query, reqId }));
  });
}

function askConfirm({ title, text, yes, run, done }) {
  $('confirmHead').textContent = title;
  $('confirmText').textContent = text;
  $('confirmError').textContent = '';
  $('confirmYes').textContent = yes;
  $('confirmYes').disabled = false;
  $('confirmYes').onclick = async () => {
    $('confirmYes').disabled = true;
    const result = await run();
    if (result.ok) { $('confirmDialog').close(); done(); return; }
    $('confirmYes').disabled = false;
    $('confirmError').textContent = 'YouTube didn\'t accept this, so nothing changed. Try again in a moment.';
  };
  $('confirmDialog').showModal();
}

async function openAddDialog(videoId, title) {
  $('addSong').textContent = title || '';
  $('addStatus').textContent = '';
  $('addNewName').value = '';
  $('addList').replaceChildren(make('p', 'note', 'Loading your playlists…'));
  $('addNew').onsubmit = async (e) => {
    e.preventDefault();
    const name = $('addNewName').value.trim();
    if (!name) return;
    $('addStatus').textContent = 'Creating…';
    const result = await act({ kind: 'create', title: name, videoId });
    $('addStatus').textContent = result.ok ? `Created "${name}" with this song.` : 'YouTube didn\'t accept this, so nothing changed.';
    if (result.ok) { $('addNewName').value = ''; libraryLoaded = false; }
  };
  $('addDialog').showModal();
  const result = await act({ kind: 'options', videoId });
  if (!result.ok) { $('addList').replaceChildren(make('p', 'note', 'Could not load your playlists. Try again in a moment.')); return; }
  $('addList').replaceChildren(...result.playlists.map((p) => {
    const b = make('button', 'addrow');
    b.type = 'button';
    const added = make('span', 't2');
    b.append(make('span', 't1', p.title), added);
    const mark = () => { b.disabled = true; added.textContent = 'Added'; };
    if (p.has) mark();
    b.addEventListener('click', async () => {
      b.disabled = true;
      $('addStatus').textContent = 'Adding…';
      const r = await act({ kind: 'add', playlistId: p.id, videoId });
      if (r.ok) mark(); else b.disabled = false;
      $('addStatus').textContent = r.ok ? `Added to "${p.title}".` : 'YouTube didn\'t accept this, so nothing changed.';
    });
    return b;
  }));
  if (!result.playlists.length) $('addList').replaceChildren(make('p', 'note', 'No playlists yet. Create one below.'));
}

$('addClose').addEventListener('click', () => $('addDialog').close());
$('confirmNo').addEventListener('click', () => $('confirmDialog').close());
all('[data-add]').forEach((b) => b.addEventListener('click', () => {
  if (state.id) openAddDialog(state.id, document.querySelector('[data-title]').textContent);
}));

// Letters without accents, so "Ceca" finds "Čeča"; words of one letter don't count.
const plainWords = (s) => String(s).toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/\p{M}/gu, '')
  .split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);

// Songs come before videos, keeping YouTube's order otherwise.
const songsFirst = (items) => [...items.filter((i) => !i.isVideo), ...items.filter((i) => i.isVideo)];

// Search: the best match large on the left, everything else one under another beside it.
function renderSearch(shelves, path) {
  const items = songsFirst(shelves.flatMap((s) => s.items));
  const [top, ...rest] = items;
  const words = plainWords(lastQuery);
  const isRelated = (i) => {
    const text = plainWords(i.title + ' ' + (i.subtitle || ''));
    const hits = words.filter((w) => text.includes(w)).length;
    return hits >= Math.ceil(words.length / 2);
  };
  const layout = make('div', 'searchlay');

  const best = make('button', 'topresult');
  best.type = 'button';
  best.addEventListener('click', () => openItem(top));
  const img = make('img', 'topart');
  img.alt = '';
  setItemCover(img, top, 680);
  best.append(make('span', 'lab', 'Top result'), img, make('span', 'toptitle', top.title), make('span', 't2 wrap', top.subtitle || ''));

  // YouTube pads short result lists with loosely related songs: those go under their own heading.
  const list = make('div', 'tracks');
  const otherHead = make('h2', 'sec', 'Less related');
  const others = make('div', 'tracks');
  const addItems = (more) => songsFirst(more).forEach((i) => (isRelated(i) ? list : others).append(trackRow(i, null)));
  addItems(rest);
  otherHead.hidden = !others.children.length;
  const side = make('div', 'searchlist');
  side.append(list, otherHead, others);
  layout.append(best, side);
  new MutationObserver(() => { otherHead.hidden = !others.children.length; }).observe(others, { childList: true });
  addLoadMore(list, (shelves.find((s) => s.more) || {}).more, path, addItems);
  return layout;
}

function hideButton(item, wrap) {
  const b = make('button', 'hide', 'Hide');
  b.type = 'button';
  b.setAttribute('aria-label', 'Hide ' + item.title + ' from this library');
  b.addEventListener('click', () => {
    hiddenPlaylists = [...new Set([...hiddenPlaylists, item.endpoint.browseEndpoint.browseId])];
    store('hiddenPlaylists', hiddenPlaylists);
    wrap.remove();
    showHiddenNote();
  });
  return b;
}

const isHidden = (i) => hiddenPlaylists.includes(i.endpoint && i.endpoint.browseEndpoint && i.endpoint.browseEndpoint.browseId);

function libraryCard(item) {
  const wrap = make('div', 'cardwrap');
  wrap.append(card(item), hideButton(item, wrap));
  return wrap;
}

// Home: the first shelf's best eight beside the current song, everything else below.
let homeShelves = [];
function loadHome() { load({ kind: 'home' }, $('homeBody'), null, { home: true }); }

function renderHome(shelves, req) {
  homeShelves = shelves;
  const [first, ...others] = shelves;
  const items = songsFirst(first.items);
  const tiles = make('div', 'tilegrid');
  tiles.append(...items.slice(0, 9).map((i) => songRow(i, () => openItem(i))));
  $('homeTiles').replaceChildren(make('h2', 'sec', first.title || 'Listen again'), tiles);
  const rest = items.slice(9);
  const below = rest.length ? [{ title: 'More to play again', items: rest, more: first.more }, ...others] : others;
  req.target.replaceChildren(...below.map((s) => renderShelf(s, req.options, req.path)));
  if ($('searchBody').dataset.start) showSearchStart();
}

// Before searching: what you looked for last, and something to play right away.
const MAX_RECENT = 8;
function showSearchStart() {
  const body = $('searchBody');
  body.dataset.start = '1';
  const parts = [];
  const recent = stored('recentSearches', []);
  if (recent.length) {
    const chips = make('div', 'recent');
    chips.append(...recent.map((q) => {
      const b = make('button', 'chip', q);
      b.type = 'button';
      b.addEventListener('click', () => { $('q').value = q; runSearch(); });
      return b;
    }));
    parts.push(make('h2', 'sec', 'Recent searches'), chips);
  }
  if (homeShelves[0]) parts.push(renderShelf({ ...homeShelves[0], more: '' }, {}, '/browse'));
  body.replaceChildren(...parts);
}

// Songs of an album or playlist are one long list; other shelves of albums and playlists scroll
// sideways (or wrap into a grid in the library), and other songs fill the width.
function renderShelf(shelf, options, path) {
  const wrap = make('section', 'shelf');
  if (shelf.title && !options.tracks) wrap.append(make('h2', 'sec', shelf.title));
  const opens = shelf.items.filter((i) => i.endpoint && i.endpoint.browseEndpoint).length;
  let list, addItems;
  if (opens > shelf.items.length / 2) {
    // Only a couple to show? They get wide cards rather than leaving a gap beside them.
    const few = options.library && shelf.items.filter((i) => !isHidden(i)).length <= 2;
    list = make('div', options.library ? (few ? 'grid few' : 'grid') : 'cards');
    addItems = (items) => list.append(...(options.library ? items.filter((i) => !isHidden(i)).map(libraryCard) : items.map(card)));
  } else if (options.tracks) {
    list = make('div', 'tracks');
    let number = 0;
    // Lists can open with a "Shuffle all" row, which isn't a song: the Shuffle button covers that.
    addItems = (items) => list.append(...items.filter((i) => i.id || browseIdOf(i)).map((i) => trackRow(i, ++number, options.art, options)));
  } else {
    list = make('div', 'rows');
    addItems = (items) => list.append(...songsFirst(items).map((i) => songRow(i, () => openItem(i))));
  }
  addItems(shelf.items);
  wrap.append(list);
  addLoadMore(list, shelf.more, path, addItems);
  return wrap;
}

function openDetail(item) {
  rememberScreen();
  fillDetail(item);
}

function fillDetail(item, scrollTo = 0) {
  detailItem = item;
  const id = browseIdOf(item);
  $('detailArt').hidden = !safeArt(item.art) && !Covers.has(id);
  setItemCover($('detailArt'), item, 680);
  // Your own playlists have ids starting with VL; albums keep their real covers.
  $('detailCover').hidden = !id.startsWith('VL');
  $('detailCover').onclick = () => Covers.open(id, item.title);
  $('detailTitle').textContent = item.title;
  $('detailSub').textContent = item.subtitle || '';
  $('detailBtns').hidden = true;
  switchView('detail');
  $('view-detail').scrollTop = 0;
  const browseId = item.endpoint.browseEndpoint.browseId;
  const isPlaylist = browseId.startsWith('VL');
  const playlistKey = browseId.replace(/^VL/, '');
  $('detailDelete').hidden = true;
  load({ kind: 'browse', browseId, params: item.endpoint.browseEndpoint.params }, $('detailBody'), (shelves, editable) => {
    // Liked songs is a built-in list, so it can't be deleted.
    if (isPlaylist && playlistKey !== 'LM') {
      $('detailDelete').hidden = false;
      const deleteLabel = editable ? 'Delete playlist' : 'Remove from library';
      $('detailDelete').title = deleteLabel;
      $('detailDelete').setAttribute('aria-label', deleteLabel);
      $('detailDelete').onclick = () => askConfirm(editable ? {
        title: 'Delete this playlist?', text: `"${item.title}" will be permanently deleted from your YouTube account, on every device. This can't be undone.`, yes: 'Delete playlist',
        run: () => act({ kind: 'deletePlaylist', playlistId: playlistKey }), done: afterPlaylistGone,
      } : {
        title: 'Remove from your library?', text: `"${item.title}" belongs to someone else. It will leave your library on every device, and you can save it again later.`, yes: 'Remove',
        run: () => act({ kind: 'removeFromLibrary', playlistId: playlistKey }), done: afterPlaylistGone,
      });
    }
    const songs = shelves.flatMap((s) => s.items).filter((i) => !(i.endpoint && i.endpoint.browseEndpoint));
    const first = item.play ? item : songs[0];
    if (!first) return;
    $('detailBtns').hidden = false;
    $('detailPlay').onclick = () => playItem(first);
    const withList = songs.find((s) => s.playlistId);
    const playlistId = withList ? withList.playlistId : browseId.replace(/^VL/, '');
    // YouTube's own "shuffle this playlist" request.
    $('detailShuffle').onclick = () => send('play', 0, JSON.stringify({ watchPlaylistEndpoint: { playlistId, params: 'wAEB8gECKAE%3D' } }));
  }, { tracks: true, art: item.art, playlistId: playlistKey, scrollTo });
}

function afterPlaylistGone() {
  // Going back must not lead to the playlist that no longer exists.
  const goneId = browseIdOf(detailItem);
  visited = visited.filter((v) => !v.item || browseIdOf(v.item) !== goneId);
  detailItem = null;
  switchView('library');
  loadLibrary();
  loadHome();
}

let libraryLoaded = false;
function loadLibrary() {
  libraryLoaded = true;
  load({ kind: 'playlists' }, $('libPlaylists'), null, { library: true });
  // Sections only appear when they have something in them.
  load({ kind: 'albums' }, $('libAlbums'), (shelves) => { $('libAlbumsWrap').hidden = !shelves.length; }, { library: true });
  load({ kind: 'history' }, $('libHistory'), (shelves) => { $('libHistoryWrap').hidden = !shelves.length; }, { limit: 12 });
  load({ kind: 'liked' }, $('libLiked'), null, { tracks: true });
  showHiddenNote();
}

function showHiddenNote() {
  const n = hiddenPlaylists.length;
  $('libHidden').hidden = n === 0;
  $('libHidden').textContent = n === 1 ? '1 playlist hidden. Manage in Settings' : n + ' playlists hidden. Manage in Settings';
}
$('libHidden').addEventListener('click', () => showView('settings'));

// ---------- settings screen ----------
function showHiddenStatus() {
  const n = hiddenPlaylists.length;
  $('hiddenStatus').textContent = n === 0
    ? 'Hover over a playlist in your Library and press Hide to remove it from this app. Nothing is deleted from your YouTube account.'
    : n + (n === 1 ? ' playlist is' : ' playlists are') + ' hidden in this app. Nothing was deleted from your YouTube account.';
  $('showHidden').hidden = n === 0;
}

function showKeyStatus(message) {
  $('keyRemove').hidden = !geminiKey;
  $('geminiKey').placeholder = geminiKey ? 'Saved. Type a new key to replace it.' : 'Paste your Gemini API key';
  $('keyStatus').textContent = message || (geminiKey ? 'Key saved and encrypted on this PC.' : 'No key saved.');
}

$('keyForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const key = $('geminiKey').value.trim();
  if (!key) return;
  $('geminiKey').value = '';
  send('setKey', 0, key);
});
$('keyRemove').addEventListener('click', () => send('setKey', 0, ''));

$('trLang').value = settings.translateTo;
$('showTr').checked = settings.showTranslations;
$('offset').value = settings.offsetMs;
$('trLang').addEventListener('change', () => {
  settings.translateTo = $('trLang').value.trim() || 'English';
  $('trLang').value = settings.translateTo;
  store('translateTo', settings.translateTo);
  applyLyricsOptions();
});
$('showTr').addEventListener('change', () => {
  settings.showTranslations = $('showTr').checked;
  store('showTranslations', settings.showTranslations);
  applyLyricsOptions();
});
$('offset').addEventListener('change', () => {
  settings.offsetMs = Number($('offset').value) || 0;
  store('offsetMs', settings.offsetMs);
  applyLyricsOptions();
});
$('startup').addEventListener('change', () => send('setStartup', $('startup').checked ? 1 : 0));
const saveDiscord = () => send('setDiscord', 0, JSON.stringify({ enabled: $('discordOn').checked, appId: $('discordId').value.trim() }));
$('discordOn').addEventListener('change', saveDiscord);
$('discordForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const id = $('discordId').value.trim();
  if (id && !/^\d{15,25}$/.test(id)) { $('discordStatus').textContent = 'An application ID is a long number, like 1234567890123456789.'; return; }
  $('discordId').blur();
  saveDiscord();
});
$('discordPortal').addEventListener('click', () => send('openDiscordPortal'));
$('showHidden').addEventListener('click', () => {
  hiddenPlaylists = [];
  store('hiddenPlaylists', hiddenPlaylists);
  showHiddenStatus();
  if (libraryLoaded) loadLibrary();
});

// ---------- messages from the app ----------
window.chrome.webview.addEventListener('message', (e) => {
  const m = e.data;
  if (m.type === 'state') applyState(m);
  else if (m.type === 'queue') applyQueue(m.items);
  else if (m.type === 'data') applyData(m);
  else if (m.type === 'startup') $('startup').checked = m.on;
  else if (m.type === 'discord') {
    $('discordOn').checked = m.enabled;
    if (document.activeElement !== $('discordId')) $('discordId').value = m.appId;
    $('discordStatus').textContent = m.status;
  }
  else if (m.type === 'actResult') {
    const done = pendingActs.get(m.reqId);
    pendingActs.delete(m.reqId);
    if (done) done(m);
  }
  else if (m.type === 'audio') {
    const api = lyricsApi();
    if (api) api.engine.pushAudio(m.t, m.e);
  }
  else if (m.type === 'geminiKey') {
    geminiKey = m.key || '';
    const api = lyricsApi();
    if (api) api.setGeminiKey(geminiKey);
    showKeyStatus();
  }
});

// ---------- controls ----------
all('[data-toggle]').forEach((b) => b.addEventListener('click', () => send('toggle')));
all('[data-cmd]').forEach((b) => b.addEventListener('click', () => send(b.dataset.cmd)));
$('like').addEventListener('click', () => send('like'));
all('[data-mini]').forEach((b) => b.addEventListener('click', () => send('openMini')));

// The mini player shows the current line, using the lyrics already found here. Sent when the line
// changes; the mini player runs the word fill itself.
let miniKey = '';
setInterval(() => {
  const api = lyricsApi();
  if (!api) return;
  const e = api.engine, m = e.model;
  const offset = settings.offsetMs / 1000;
  let key, message;
  if (m.kind === 'synced' && m.items.length) {
    const i = e.indexAt(e.lyricTime() + 0.15);
    key = [e.key, m.trackId, m.shift, i].join('|');
    if (key === miniKey) return;
    const it = m.items[i], next = m.items.slice(i + 1).find((x) => !x.gap && x.text);
    const end = it ? it.end : 0;
    const shown = it && (it.show || it.words || it.est);
    const words = !it || it.gap ? [] : shown && shown.length
      ? shown.filter((w) => w.text.trim()).map((w) => ({ text: w.text.trim(), t: w.t, end: w.end }))
      : [{ text: it.text || '', t: it.t, end }];
    message = { type: 'line', offset, gap: !it || !!it.gap, words, next: next ? next.text : '' };
  } else {
    const text = !e.key ? '' : m.kind === 'plain' ? 'Unsynced lyrics' : e.statusText();
    key = [e.key, m.kind, text].join('|');
    if (key === miniKey) return;
    message = { type: 'line', offset, status: text, next: '' };
  }
  miniKey = key;
  send('miniLine', 0, JSON.stringify(message));
}, 150);
$('openPage').addEventListener('click', () => send('showPage'));
$('barNow').addEventListener('click', () => showView('playing'));
$('heroOpen').addEventListener('click', () => showView('playing'));
$('detailArt').addEventListener('load', refreshAmbient);
$('back').addEventListener('click', goBack);
all('.nav[data-view]').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));
// Only on Enter: each search goes to YouTube and may appear in the account's search history.
let searchFilter = 'songs';
const runSearch = () => {
  const query = $('q').value.trim();
  lastQuery = query;
  if (!query) { showSearchStart(); return; }
  delete $('searchBody').dataset.start;
  store('recentSearches', [query, ...stored('recentSearches', []).filter((q) => q !== query)].slice(0, MAX_RECENT));
  if (query) load({ kind: 'search', query, filter: searchFilter }, $('searchBody'), null, { search: true });
};
$('searchForm').addEventListener('submit', (e) => { e.preventDefault(); runSearch(); });
all('.chip[data-filter]').forEach((c) => c.addEventListener('click', () => {
  searchFilter = c.dataset.filter;
  all('.chip[data-filter]').forEach((x) => x.classList.toggle('on', x === c));
  runSearch();
}));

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
    fillSlider(input);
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

function onKey(e) {
  if (e.key === 'Escape') {
    // An open dialog closes by itself; holding the key shouldn't run through every screen.
    if (e.repeat || document.querySelector('dialog[open]')) return;
    // Text not searched yet is cleared first, by the search box itself.
    if (e.target === $('q') && $('q').value.trim() && $('q').value.trim() !== lastQuery) return;
    e.preventDefault();
    goBack();
    return;
  }
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLButtonElement) return;
  if (e.code === 'Space') { e.preventDefault(); send('toggle'); }
}
window.addEventListener('keydown', onKey);

// For the test log: whether lyrics were found and the status line, never the lyrics themselves.
setInterval(() => {
  const doc = lyricsFrame.contentDocument;
  const root = doc && doc.querySelector('.lyrics-root');
  if (!root) { send('log', 0, 'lyrics view not loaded'); return; }
  const status = doc.querySelector('.np-status');
  const api = lyricsApi();
  send('log', 0, 'lyrics found=' + root.classList.contains('has-lyrics') + ' status=' + (status ? status.textContent : '')
    + ' picker=' + (api ? api.engine.picker.note : ''));
}, 5000);

showView('home');
requestAnimationFrame(tick);
send('ready');
