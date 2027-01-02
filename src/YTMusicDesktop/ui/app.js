'use strict';

const $ = (id) => document.getElementById(id);
const all = (sel) => Array.from(document.querySelectorAll(sel));
const send = (cmd, value, id) => {
  // (A song asked for that a mixed playlist didn't ask for ends the mix.)
  if (cmd === 'play' && typeof Mixes !== 'undefined') Mixes.onPlayAsked();
  if (typeof MainList !== 'undefined') MainList.onSend(cmd);
  onNewerChoice(cmd);
  window.chrome.webview.postMessage({ cmd, value, id });
};

const fmt = (s) => {
  const t = Math.max(0, Math.floor(s || 0));
  return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
};

// YouTube's images and Spotify's covers only; the page's security policy enforces the same list.
const safeArt = (url) => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /(^|\.)(googleusercontent\.com|ytimg\.com|ggpht\.com)$|^(i|mosaic)\.scdn\.co$|\.spotifycdn\.com$/.test(u.hostname) ? u.href : '';
  } catch { return ''; }
};

// YouTube lists small covers, but the same address serves any size. Video stills can't be resized
// that way, so those ask for the larger still by the video's id, and keep the small one as a fallback.
// Spotify's small covers name their size too (64 px, and 60 px for four covers in one): 300 px ones are asked for.
// When neither arrives, a quiet square with a note shows instead of the browser's broken-picture mark.
const NO_COVER = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="-720 -1680 2400 2400"><path fill="#222226" d="M-720-1680h2400v2400H-720z"/><path fill="#b4b4ba" opacity=".55" d="M287-167q-47-47-47-113t47-113q47-47 113-47 23 0 42.5 5.5T480-418v-382q0-17 11.5-28.5T520-840h160q17 0 28.5 11.5T720-800v80q0 17-11.5 28.5T680-680H560v400q0 66-47 113t-113 47q-66 0-113-47Z"/></svg>');
// (While "Customize Home" draws its small Home, `setCover.gate` shows covers from what's already here instead: homecustom.js.)
// `size` is what looks sharp on an ordinary screen; where telnes is drawn larger (size.js), or the screen has finer
// points, a picture with as many more is asked for. (Spotify has 640 px above its 300.)
function setCover(img, url, size, videoId) {
  const small = safeArt(url), finer = Math.max(1, globalThis.devicePixelRatio || 1);
  if (!small) return;
  if (finer > 1) size = Math.min(1200, Math.ceil(size * finer / 20) * 20);
  let big = small.replace(/=w\d+-h\d+/, `=w${size}-h${size}`).replace(/=s\d+/, `=s${size}`);
  if (videoId && /(^|\.)ytimg\.com$/.test(new URL(small).hostname)) big = `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/sddefault.jpg`;
  if (size > 100) big = big.replace(/^(https:\/\/i\.scdn\.co\/image\/ab67616d0000)(?:4851|11eb)(?=[0-9a-f]{24}$)/, (_, a) => a + '1e02').replace(/^(https:\/\/mosaic\.scdn\.co\/)60(?=\/)/, (_, a) => a + '300');
  if (size > 680 || (finer > 1 && size > 400)) big = largestOfSpotify(big);
  if (setCover.gate) { setCover.gate(img, big, small); return; }
  img.onerror = () => { img.onerror = () => { img.onerror = null; img.src = NO_COVER; }; img.src = small; };
  img.src = big;
}

const largestOfSpotify = (url) => url.replace(/^(https:\/\/i\.scdn\.co\/image\/ab67616d0000)(?:4851|11eb|1e02)(?=[0-9a-f]{24}$)/, (_, a) => a + 'b273').replace(/^(https:\/\/mosaic\.scdn\.co\/)(?:60|300)(?=\/)/, (_, a) => a + '640');

// The same picture, in whatever size each address asks for it. (Spotify's name theirs in the middle, and the song
// playing comes in another size than the ones in lists.)
const sizeless = (url) => String(url || '').replace(/^(https:\/\/i\.scdn\.co\/image\/[0-9a-f]{12})[0-9a-f]{4}(?=[0-9a-f]{24}$)/, '$1').replace(/^(https:\/\/mosaic\.scdn\.co\/)\d+(?=\/)/, '$1');
const samePicture = (a, b) => SavedCovers.sameCover(sizeless(a), sizeless(b));

// The playing song's cover. A picture only replaces the one before it once it has fully arrived, which
// on a slow line leaves the last song's cover up for seconds. So the next song's is fetched ahead of
// time, and one that isn't here yet shows its saved copy or the queue row's small one in the meantime.
const NOW_COVER_SIZE = 544, QUEUE_ROW_SIZE = 180, NOW_COVERS_KEPT = 6;
const nowCovers = new Map();
let nowCoverTurn = 0, coverMoved = '', nowMotionKey = '';

const isVideoStill = (url) => /(^|\.)ytimg\.com$/.test(new URL(url).hostname);
// A video's still as Home shows it (setCover, above): the whole height with a strip over and under it. The one that comes
// with the song playing is cut to the picture itself, so its cover zoomed in on a click (Jurim, 2027-01-02).
const videoOfStill = (url) => (isVideoStill(url) && (new URL(url).pathname.match(/^\/vi(?:_webp)?\/([\w-]{11})\//) || [])[1]) || '';
const wholeStill = (url) => { const id = videoOfStill(url); return id ? `https://i.ytimg.com/vi/${id}/sddefault.jpg` : url; };
// (The Playing screen draws it at a little over half the window's height: 544 px do up to about 1200 px of window, and a
// taller one gets a larger picture. In steps, so a window pulled larger doesn't fetch one each time.)
const nowCoverSize = () => {
  const drawn = .58 * (globalThis.innerHeight || 0) * (globalThis.devicePixelRatio || 1);
  return drawn > 700 ? Math.min(1400, Math.ceil(drawn / 200) * 200) : NOW_COVER_SIZE;
};
const nowCoverUrl = (url, size = nowCoverSize()) => (isVideoStill(url) ? wholeStill(url) : (size > NOW_COVER_SIZE ? largestOfSpotify(url) : url).replace(/=w\d+-h\d+/, `=w${size}-h${size}`).replace(/=s\d+/, `=s${size}`));

function fetchNowCover(url) {
  const known = nowCovers.get(url);
  if (known) return known;
  const img = new Image();
  img.src = url;
  const cover = { img, ready: false };
  cover.loaded = img.decode().then(() => { cover.ready = true; return true; }, () => { nowCovers.delete(url); return false; });
  nowCovers.set(url, cover);
  if (nowCovers.size > NOW_COVERS_KEPT) nowCovers.delete(nowCovers.keys().next().value);
  return cover;
}

// (`from`: where it stood on the Playing screen until now, as the next song's: playing.js.)
async function showNowCover(art, from) {
  const turn = ++nowCoverTurn;
  all('[data-art]').forEach((e) => { e.hidden = !art; });
  all('[data-noart]').forEach((e) => { e.hidden = !!art; });
  if (!art) return;
  const paint = (src) => {
    const imgs = all('[data-art]'), set = () => imgs.forEach((e) => { e.src = src; });
    if (art === coverMoved) { set(); return; } // (not again when the big picture replaces the small one)
    coverMoved = art;
    Motion.cover(imgs, set, CrateModel.spotifyArt(art), from);
  };
  const big = nowCoverUrl(art), cover = fetchNowCover(big);
  cover.loaded.then(prepareNextCover);
  if (!cover.ready) {
    const saved = await SavedCovers.find(art);
    if (turn !== nowCoverTurn) return;
    const listed = queueNow.find((t) => SavedCovers.sameCover(t.art, art));
    const quick = saved || (listed && safeArt(listed.art) && nowCoverUrl(safeArt(listed.art), QUEUE_ROW_SIZE));
    if (quick && quick !== big && !cover.ready) {
      paint(quick);
      // If the big one can't be had, what's showing stays.
      if (!await cover.loaded || turn !== nowCoverTurn) return;
    }
  }
  // (A few old videos have no such still: YouTube answers with a small gray one, 120 px wide. Theirs is the one that came.)
  if (big !== art && isVideoStill(art)) {
    const there = await cover.loaded && cover.img.naturalWidth > 120;
    if (turn !== nowCoverTurn) return;
    if (!there) { paint(art); return; }
  }
  paint(big);
}

// (The window became much larger: the song playing gets the larger picture now, not with the next song.)
let coverGrew = 0;
window.addEventListener('resize', () => {
  clearTimeout(coverGrew);
  coverGrew = setTimeout(() => { const art = safeArt(state.art); if (art && coverMoved === art && !nowCovers.has(nowCoverUrl(art)) && nowCoverSize() > NOW_COVER_SIZE) showNowCover(art); }, 400);
});

// One picture, and only once the current song's has arrived, so it never competes with it. A song
// with a saved copy shows that instantly anyway, and video stills' big addresses can't be worked out.
async function prepareNextCover() {
  const now = state.art && nowCovers.get(nowCoverUrl(state.art));
  if (!now || !now.ready || offline) return;
  const mix = mixPlaying(), next = mix ? mix.songs[mix.at + 1] : queueNow[queueNow.findIndex((t) => t.selected) + 1];
  const art = next && safeArt(next.art);
  if (!art || isVideoStill(art) || nowCovers.has(nowCoverUrl(art)) || await SavedCovers.find(art)) return;
  fetchNowCover(nowCoverUrl(art));
}

// A cover made in the app wins over YouTube's. When it's removed, the original comes back.
const browseIdOf = (item) => (item.endpoint && item.endpoint.browseEndpoint && item.endpoint.browseEndpoint.browseId) || '';
// Home sometimes offers a playlist as "play this" instead of "open this", with the id elsewhere.
// (A Spotify playlist's is kept under "sp:" and its id, one of telnes' own under "m:".)
const coverIdOf = (item) => (item.mix ? 'm:' + item.mix : '') || (item.sp ? 'sp:' + item.sp : '') || browseIdOf(item)
  || (item.play && item.play.watchPlaylistEndpoint && item.play.watchPlaylistEndpoint.playlistId)
  || (item.endpoint && item.endpoint.watchPlaylistEndpoint && item.endpoint.watchPlaylistEndpoint.playlistId) || '';
function setItemCover(img, item, size) {
  const id = coverIdOf(item);
  img.coverItem = item;
  if (id && Covers.apply(img, id, size)) return;
  if (safeArt(item.art)) setCover(img, item.art, size, item.id); else bareCover(img, bareMark(item));
}
Covers.onChange((id) => {
  all('img[data-cover-id]').forEach((img) => {
    if (img.dataset.coverId !== id || !img.coverItem || Covers.has(id)) return;
    if (safeArt(img.coverItem.art)) setCover(img, img.coverItem.art, Number(img.dataset.coverSize), img.coverItem.id); else bareCover(img, bareMark(img.coverItem));
  });
});

// One of Google's Material Symbols from the set at the top of index.html, by its name there (i-…).
const svgIcon = (name, cls = 'ic') => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
};

// Something with no cover of its own (a new playlist, one Spotify draws no picture for): telnes' own quiet one, a mark
// over a few halftone dots. The same everywhere, from a row's small square to the head of its page.
const bareCovers = new Map();
function bareUrl(mark) {
  if (mark === 'song') return NO_COVER;
  if (bareCovers.has(mark)) return bareCovers.get(mark);
  let dots = '';
  if (mark) for (let y = 0; y < 5; y++) for (let x = 0; x < 11; x++) dots += `<circle cx="${10 + x * 10}" cy="${74 + y * 10}" r="${(0.5 + y * 0.72).toFixed(2)}"/>`;
  const drawn = mark && document.getElementById('i-' + mark);
  const url = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="480" height="480"><path fill="#222226" d="M0 0h120v120H0z"/>'
    + `<g fill="#fff" opacity=".05">${dots}</g>` + (drawn ? `<svg x="36" y="36" width="48" height="48" viewBox="${drawn.getAttribute('viewBox')}" fill="#a0a0a8">${drawn.innerHTML}</svg>` : '') + '</svg>');
  bareCovers.set(mark, url);
  return url;
}
// `mark`: the icon's name, 'song' for the square with a note, or '' for a plain square while it isn't known yet.
function bareCover(img, mark = 'playlists') {
  img.onerror = null;
  img.src = bareUrl(mark);
}
const isBare = (img) => img.src === NO_COVER || [...bareCovers.values()].includes(img.src);
const bareMark = (item) => {
  const id = coverIdOf(item).replace(/^VL/, '');
  return id === 'LM' ? 'liked' : item.sp && isSpotifyDj(item.sp) ? 'dj' : item.id || isArtistItem(item) || id.startsWith('MPRE') ? 'song' : 'playlists';
};
// What an icon-only button does, for the tooltip and for a screen reader. (One that's dimmed says why instead, and
// gets its own words back later: controls.js.)
const nameButton = (b, text) => {
  if (b.named === text) return;
  b.named = text;
  b.setAttribute('aria-label', text);
  if (b.hasAttribute('aria-disabled')) b.dataset.was = text; else b.title = text;
};
const setIcon = (svg, name) => { const use = svg && svg.querySelector('use'); if (use) use.setAttribute('href', '#i-' + name); };
const make = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
// An empty screen: a row of halftone dots, what this place is for, and at most one thing to do.
const emptyState = (title, text, action) => {
  const box = make('div', 'empty');
  box.append(make('span', 'emptydots'), make('p', 'emptytitle', title));
  if (text) box.append(make('p', 'emptytext', text));
  if (action) {
    const b = make('button', 'btn', action.label);
    b.type = 'button';
    b.addEventListener('click', action.run);
    box.append(b);
  }
  return box;
};

const state = { pos: 0, dur: 0, playing: false, at: 0, seeking: false, volumeHeld: false, art: '', id: '' };

// ---------- settings kept on this PC (the Gemini key is kept encrypted by the app instead) ----------
const stored = (key, fallback) => {
  try { const v = localStorage.getItem('telnes.' + key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
};
let testCopy = false; // (set by a test copy, which shares the real data folder)
const store = (key, value) => { if (testCopy) return; try { localStorage.setItem('telnes.' + key, JSON.stringify(value)); } catch { /* not saved */ } };

// Whether Spotify may be treated like any other: its covers blurred, cropped and covered, and its playlists
// standing among the others (playlists.js). Off unless the person turned it on in Settings, past its warning.
const SpotifyCovers = {
  free: stored('spotifyCovers', false) === true,
  set(on) {
    this.free = on;
    store('spotifyCovers', on);
    $('ambient').asked = null;
    refreshAmbient();
    PlayingScreen.recolour();
    if (homeRequest) renderHome(homeShelves, homeRequest);
    Playlists.drawBar();
    Playlists.render();
    Playlists.markPage();
  },
};

// (aiFirst: 1.2.0 kept only whether Mistral goes first.)
const settings = { translateTo: stored('translateTo', 'English'), showTranslations: stored('showTranslations', true), offsetMs: stored('offsetMs', 0), room: stored('room', 'media'), homeCovers: stored('homeCovers', 'next'), latinLetters: stored('latinLetters', false), latinLook: stored('latinLook', 'auto'), latinOff: stored('latinOff', []), lineByLine: stored('lineByLine', false), speakerColours: stored('speakerColours', true), letterEffect: stored('letterEffect', 'off'), animatedCovers: stored('animatedCovers', true), animations: stored('animations', true), aiAuto: stored('aiAuto', false), aiDev: false, aiModel: stored('aiModel', 'mms'), syllables: stored('syllables', true), aiFirst: stored('aiFirst', stored('mistralFirst', false) === true ? 'mistral' : 'gemini'), checkStyle: stored('checkStyle', 'tile'), devMode: false };
let telnesDeKeySet = false; // (whether telnes.de's write key is saved: it stays with the app too)
let hiddenPlaylists = stored('hiddenPlaylists', []);
let geminiKey = '';
const chatKeys = { mistral: '', deepseek: '' };

function applyLyricsOptions() {
  const api = lyricsApi();
  if (api) api.setOptions({ ...settings });
}

// ---------- the lyrics view, a page of its own inside the Lyrics tab ----------
const lyricsFrame = $('lyrics');
// (Until lyrics.js has run, `lyrics` in that page is its <div id="lyrics">: a browser gives an element with
// an id as a window property. Taken for the view, it broke the whole start, so only the real one counts.)
const lyricsApi = () => { try { const api = lyricsFrame.contentWindow.lyrics; return api && api.engine && api.view ? api : null; } catch { return null; } };
let lyricsTrack = null;
let audioWanted = false;
const setText = (e, text) => { if (e.textContent !== text) e.textContent = text; };
// The song's name has gone unseen under the cover three times (Rhinestone Eyes, then two Balkan songs on
// Spotify, 2026-12-12), with its place kept and the text there: nothing found in the code hides it. Once
// a second, the name on screen is checked; if it can't be seen it's noted (how it looked, never the name)
// and put back: its movements stopped, its own style cleared, the text written anew.
let titleCheckAt = 0, titleNoted = new Set();
// Which style rules that match the name set how it shows (selectors only), to find what hides it.
function titleRules(e) {
  const out = [];
  const walk = (rules) => {
    for (const r of rules || []) {
      if (r.cssRules && !r.selectorText) { walk(r.cssRules); continue; }
      if (!r.selectorText || !/visibility|opacity|content-visibility|display/.test(r.style ? r.style.cssText : '')) continue;
      try { if (e.matches(r.selectorText)) out.push(r.selectorText.slice(0, 60)); } catch { /* (a selector this page can't test) */ }
    }
  };
  for (const s of [...document.styleSheets, ...(document.adoptedStyleSheets || [])]) {
    try { walk(s.cssRules); } catch { out.push('(unreadable sheet)'); }
  }
  return out.slice(0, 8).join('|') || 'none';
}
function checkTitleShown(text) {
  const now = performance.now();
  if (now - titleCheckAt < 1000) return;
  titleCheckAt = now;
  for (const e of all('[data-title]')) {
    // (Home's caption is kept out of sight while Home loads, or has nothing in front: crate.css. The full-screen bar
    // goes away while the mouse rests: about half of all the notes were only that, 2026-12-28.)
    if (e.closest('.view.off, .pane.off, [hidden], .cratecap.loading, .cratecap.bare, .biglyrics.bigidle .bigbar') || !e.isConnected) continue;
    // (a place switched off on purpose, like the full-screen bar when it isn't showing)
    let off = false;
    for (let p = e.parentElement; p && !off; p = p.parentElement) off = getComputedStyle(p).display === 'none';
    if (off) continue;
    const anims = e.getAnimations({ subtree: true });
    // (a song change fades it in for a third of a second: only what is still going on after that counts)
    if (anims.some((a) => a.playState === 'running' && (Number(a.currentTime) || 0) < 1000)) continue;
    // (So does what stands around it, and in a minimized window that waits at its first, see-through moment until the
    // window is opened: it was noted every second, which pushed real problems out of the notes. 2026-12-24)
    if (document.getAnimations().some((a) => a.playState === 'running' && (Number(a.currentTime) || 0) < 1000 && a.effect && a.effect.target && a.effect.target !== e && a.effect.target.contains(e))) continue;
    const cs = getComputedStyle(e), r = e.getBoundingClientRect();
    const seen = typeof e.checkVisibility === 'function' ? e.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }) : true;
    const bad = !seen || r.width < 2 || r.height < 2 || e.textContent !== text || Number(cs.opacity) < 0.5;
    if (!bad) continue;
    const up = [];
    for (let p = e; p && p !== document.body && up.length < 6; p = p.parentElement) {
      const ps = getComputedStyle(p);
      up.push((p.id ? '#' + p.id : '') + '.' + [...p.classList].join('.') + '{' + [ps.display, ps.visibility, ps.opacity, ps.contentVisibility || '', Math.round(p.getBoundingClientRect().width) + 'x' + Math.round(p.getBoundingClientRect().height)].join(',') + (p.style.cssText ? ';style=' + p.style.cssText.slice(0, 80) : '') + (p.getAttribute('aria-hidden') ? ';aria-hidden' : '') + '}');
    }
    const note = [
      'title unseen', 'src=' + state.source, 'view=' + current, 'light=' + lightDrawing, 'seen=' + seen,
      'rect=' + Math.round(r.x) + ',' + Math.round(r.y) + ',' + Math.round(r.width) + 'x' + Math.round(r.height),
      'len=' + e.textContent.length + '/' + text.length, 'nodes=' + e.childNodes.length, 'color=' + cs.color, 'font=' + cs.fontFamily.slice(0, 40) + '/' + cs.fontWeight,
      'anims=' + anims.map((a) => a.playState + '@' + Math.round(Number(a.currentTime) || 0)).join('|'), 'up=' + up.join(' < '),
      'attrs=' + [...e.attributes].map((a) => a.name).join(','), 'rules=' + titleRules(e),
    ].join(' ');
    const key = String(state.id) + ':' + up[0];
    if (!titleNoted.has(key)) { if (titleNoted.size > 200) titleNoted.clear(); titleNoted.add(key); send('uiProblem', 0, note); }
    anims.forEach((a) => a.cancel());
    e.removeAttribute('style');
    e.textContent = '';
    e.textContent = text;
    // Clearing its style and text wasn't enough: from 2026-12-17 the name itself read visibility:hidden
    // with no rule of telnes' own saying so, and stayed hidden on every song. So it's made seen outright.
    e.style.setProperty('visibility', 'visible', 'important');
    e.style.setProperty('opacity', '1', 'important');
  }
}

// A place the lyrics come from that refuses or doesn't answer looks the same as one that hasn't got the song. So each
// is noted once per start, by its name and what it said: never the song, nor the rest of the address. (2026-12-24)
const sourcesNoted = new Set(), NO_ANSWER_MS = 5000; // (each source is given 6 seconds or more)
const noteSource = (ask, name) => async (url, init) => {
  const from = name || (() => { try { return new URL(String(url), location.href).host; } catch { return ''; } })();
  const asked = Date.now(), online = () => !offline && navigator.onLine !== false;
  const note = (what) => { if (from && !sourcesNoted.has(from)) { sourcesNoted.add(from); send('uiProblem', 0, `lyrics source ${from}: ${what}`); } };
  try {
    const res = await ask(url, init);
    // (404: it hasn't got the song. Better Lyrics says 401 for one it hasn't got ready.)
    // (0: the app asked, and got no answer: MainWindow.xaml.cs, AskBetterLyrics and AskLrcRed.)
    if (res && res.status === 0 && online()) note('no answer');
    if (res && res.status >= 400 && res.status !== 404 && !(name === 'betterlyrics' && res.status === 401)) note('HTTP ' + res.status);
    return res;
  } catch (err) {
    // (Stopped early because another song came, or no internet at all: nothing to do with the source. Stopped after
    // seconds of waiting, it didn't answer.)
    const early = init && init.signal && init.signal.aborted && Date.now() - asked < NO_ANSWER_MS;
    if (!early && online()) note(`no answer, ${(err && err.name) || 'error'}`);
    throw err;
  }
};

// Sets up the lyrics view once per page it loads. The view can finish loading before this script
// runs (it loads quickly once cached), so start.js calls this too, and not only the load event:
// missed, the view stayed opaque with its own buttons, over the tabs' icons.
let lyricsSetUpFor = null;
let lightDrawing = false; // the interface is drawing lighter (a game is running)
lyricsFrame.addEventListener('load', setUpLyricsView);
function setUpLyricsView() {
  const doc = lyricsFrame.contentDocument;
  if (!doc || doc === lyricsSetUpFor || !doc.documentElement || !lyricsApi()) return;
  lyricsSetUpFor = doc;
  I18N.watch(doc); // (the lyrics view's menus and messages in the language chosen too)
  const style = doc.documentElement.style;
  // Clicking a lyric line moves the keyboard into the lyrics, so the keys have to work there too.
  lyricsFrame.contentWindow.addEventListener('keydown', onKey);
  lyricsFrame.contentWindow.addEventListener('mouseup', onMouseButton);
  lyricsFrame.contentWindow.addEventListener('mousemove', wakeBigBar);
  // See-through, so the colour behind the Playing screen shows through the lyrics too.
  style.setProperty('--bg', 'transparent');
  style.setProperty('--fill', getComputedStyle(document.documentElement).getPropertyValue('--accent'));
  style.setProperty('--raise', getComputedStyle(document.documentElement).getPropertyValue('--raise'));
  if (bigLyrics) style.setProperty('--scale', BIG_SCALE);
  doc.documentElement.classList.toggle('light', lightDrawing);
  showVisCorner();
  style.setProperty('--font', 'Manrope, "Segoe UI", sans-serif');
  const fonts = doc.createElement('link');
  fonts.rel = 'stylesheet';
  fonts.href = '../fonts/manrope.css';
  doc.head.append(fonts);
  lyricsTrack = null;
  const api = lyricsApi();
  if (api) {
    giveKeys(api);
    applyLyricsOptions();
    api.view.onSeek = (seconds) => {
      state.pos = seconds; state.at = performance.now();
      seekHold = { to: seconds, at: performance.now(), playing: state.playing };
      // (Spotify takes about half a second to get there: the lyrics wait on the line until it has.)
      api.setPlayback({ position: seconds, playing: state.playing && state.source !== 'spotify', at: Date.now() });
      seekTo(seconds);
    };
    api.engine.reporter = reportToLrclib;
    const asks = lyricsFrame.contentWindow.fetch;
    lyricsFrame.contentWindow.fetch = noteSource((url, init) => asks.call(lyricsFrame.contentWindow, url, init));
    api.engine.betterApi.useFetch(noteSource(askBetterLyrics, 'betterlyrics'));
    api.engine.lrcRed.useFetch(noteSource(askLrcRed, 'lrc.red'));
    api.view.onLatinChange = (on) => {
      settings.latinLetters = on;
      store('latinLetters', on);
      applyQueue(queueNow);
    };
    api.view.onLatinNames = () => { if (settings.latinLetters) applyQueue(queueNow); };
    // Only the song's name goes to Genius, and only when the button is pressed.
    api.view.onGenius = (title, artist) => send('openGenius', 0, [artist, title].filter(Boolean).join(' '));
    // Unison's own pages, and only when one of its links is pressed.
    api.view.onUnison = openUnisonPage;
    api.view.onLrclib = (id) => send('openLrclib', 0, String(id));
    api.view.onBetterLyrics = () => send('openBetterLyrics', 0, '');
    api.view.onLrcRed = (isrc) => send('openLrcRed', 0, String(isrc));
    api.view.onAmll = (login) => send('openAmll', 0, String(login || ''));
    api.view.onSaveTiming = (name, text) => send('saveTiming', 0, JSON.stringify({ name, text }));
    LyricsFollow.setUp(doc, api);
    wireDev(api);
    wireAi(api);
    wireLatin(api);
    // Timing words by hand plays a few seconds at a time, and pauses to step through them. The player only
    // toggles, and says what it's doing a moment later: what was asked last counts until then.
    let askedPlaying = false, askedAt = -Infinity;
    api.view.onPlaying = (playing) => {
      const now = performance.now();
      const current = now - askedAt < 800 ? askedPlaying : !!state.playing;
      if (current === playing) return;
      askedPlaying = playing; askedAt = now;
      togglePlay();
    };
    api.view.onButtons = () => { showLyricTools(); lyricsOrVis(); };
    api.view.onBars = (moving) => Vis.lyricBars(moving);
    if (api.view.useOwnButtons) api.view.useOwnButtons(true);
    api.view.update('buttons');
    if (settings.latinLetters) applyQueue(queueNow);
    tellUpcomingSong();
  }
}

// Developer mode (the app keeps it, see MainWindow.DevMode): scoring lyrics, linking and uploading to LRCLIB,
// and sending to telnes.de. Without it, the lyrics menus have none of these, and the t✓ card shows
// telnes.de's score instead, read-only.
function wireDev(api) {
  const dev = settings.devMode;
  // The lyrics menu's "Score these lyrics…": the score card, over the gold label when it shows.
  api.view.onReview = dev ? () => openSyncPop($('tsyncFlag').hidden ? null : $('tsyncFlag')) : null;
  api.view.onLinkLrclib = dev ? openLinkDialog : null;
  // (Only after the person checked the names and pressed "Upload to LRCLIB" in the lyrics.)
  api.view.onUpload = dev ? (body) => send('lrclibPublish', 0, body) : null;
  // (Only with the site's write key saved: the app holds it and sends.)
  api.view.onTelnesDe = dev && telnesDeKeySet ? (body) => withSiteFacts(body).then((b) => send('telnesDeSend', 0, b)) : null;
  startTelnesDeFill();
  if (api.view.update) api.view.update('buttons');
}

// The AI word timing is still in development: its menus and buttons only show with it turned on in
// Settings (the app keeps that). Timing the words on this PC: the app listens to the song as it plays,
// then times them. A song no source has lyrics for: the AI writes its words down (a test), with words
// to listen for. Timings it made before stay shown either way.
// (aiHears: the characters Omnilingual hears beside Latin letters, as the app says. MMS hears none.)
let aiHears = '';
function wireAiHears(api) { if (api && api.engine.setAiHears) api.engine.setAiHears(settings.aiModel === 'omni' ? aiHears : ''); }
// What the Latin letters need from the app: simplified forms of Chinese characters, and the offline dictionary for
// Japanese, once it's downloaded in Settings. (Its answers come back by number.)
let latinPairs = '', jaDict = { state: 'none', part: 0, size: 0, why: null }, jaAsked = 0, latinWiredTo = null, pairsWired = '', jaWired = false;
const jaWaiting = new Map();
const readJapanese = (lines) => new Promise((done) => {
  const ask = ++jaAsked;
  jaWaiting.set(ask, done);
  setTimeout(() => { if (jaWaiting.delete(ask)) done(null); }, 20000);
  send('jaRead', 0, JSON.stringify({ ask, lines }));
});
function wireLatin(api) {
  if (!api || !api.engine.useJapaneseDictionary) return;
  // (Only what changed: each redraws the lyrics, and the dictionary's download says how far it is many times.)
  if (api !== latinWiredTo) { latinWiredTo = api; pairsWired = ''; jaWired = false; }
  if (latinPairs !== pairsWired) { pairsWired = latinPairs; api.engine.setSimplified(latinPairs); }
  const have = jaDict.state === 'have';
  if (have !== jaWired) { jaWired = have; api.engine.useJapaneseDictionary(have ? readJapanese : null); }
}
const JA_DICT_SAYS = {
  net: 'The download didn’t finish. Check your internet connection, then try again.',
  odd: 'The file wasn’t the one telnes expects, so it was deleted and nothing was installed. Try again later.',
  disk: 'It couldn’t be saved. Check that this PC has room for it, then try again.',
  damaged: 'The dictionary’s files were damaged, so it was removed. Download it again.',
  kept: 'Windows wouldn’t let telnes delete it. Try again in a moment.',
};
function showJaDict() {
  const { state: now, part, size, why } = jaDict;
  $('jaDictDesc').textContent = now === 'getting' ? `Downloading… ${part} %`
    : JA_DICT_SAYS[why] || (now === 'have' ? 'Downloaded. Kanji are read in Latin letters without internet too.'
      : `Optional. Reads kanji in Latin letters without internet or an AI key. With a key, the AI goes first: it knows the songs, but gets sent the lyrics (see AI). A download of ${Math.round(size / 1e6)} MB.`);
  $('jaDictBtn').textContent = now === 'getting' ? 'Cancel' : now === 'have' ? 'Remove' : 'Download';
  $('jaDictBtn').disabled = false;
}
$('jaDictBtn').addEventListener('click', () => send(jaDict.state === 'none' ? 'jaDictGet' : 'jaDictRemove'));
function wireAi(api) {
  const on = settings.aiDev;
  wireAiHears(api);
  api.view.onAiTime = on ? (req) => askAi(req, false) : null;
  // (Its timing deleted: a run still going for the song stops, what the AI heard of it goes (so asked
  // again, it listens again), and the automatic timing leaves it.)
  api.view.onAiForget = (key) => { aiAskedFor.add(key); if (aiJobs.has(key)) send('aiStop', 0, key); if (state.id) send('aiForget', 0, state.id); };
  api.view.onAiWrite = on ? (req) => { if (!aiHearsIt(true)) return; if (state.id) aiJob(req.key, 'write'); if (state.id) send('aiWrite', 0, JSON.stringify({ video: state.id, key: req.key, length: req.length, hint: req.hint, known: req.known || '', title: state.title || '' })); } : null;
  if (api.view.aiChanged) api.view.aiChanged();
}

function openUnisonPage(page) { send('openUnison', 0, page); }

// ---------- timing the words by AI (the app's AiTiming) ----------
// Only the song's video and LRCLIB's lines (with their times, split into words) go to the app; it listens
// to the song as it plays and answers with when each word starts. Asked by the lyrics' menu, or, with
// the setting on, for each song with LRCLIB's lyrics (once per song while the app runs). For a song with
// no lyrics, the app can write the words down too (a test, only when asked): the hint is the person's.
const aiAskedFor = new Set();
const aiCopies = new Set(); // (songs whose lyrics the AI times as the person's own copy: another source's, not LRCLIB's)
const aiTitles = new Map(); // (the song each answer is for: it may come while the next one plays)
const aiJobs = new Map(); // song → { kind: 'time' | 'write', state: what the app said it does (null: not yet) }
function aiJob(key, kind) { aiTitles.set(key, state.title || ''); aiJobs.delete(key); aiJobs.set(key, { kind, state: null }); }
// What the app says the AI does for a song: listening or working keeps the sign; anything else ends it.
function aiJobState(key, st) {
  const j = aiJobs.get(key);
  if (st === 'listening' || st === 'listeningWhole' || st === 'listeningLines' || st === 'working') {
    aiJobs.delete(key);
    aiJobs.set(key, { kind: j ? j.kind : 'time', state: st });
  } else aiJobs.delete(key);
  showAiChip();
}
function aiHearsIt(say) {
  // A Spotify song waiting to continue after a restart: shown, but YouTube Music's page reports, so it looked
  // like a YouTube Music song and the AI was sent Spotify's id, which it can't play (2026-12-11: nothing happened).
  if (resuming && lastSong && lastSong.source === 'spotify') {
    if (say) toast('Press play first: the song continues from Spotify, then the AI can listen to it.');
    return false;
  }
  if (state.source !== 'spotify') return true;
  if (say) toast('The AI times songs played from YouTube Music. Play this one there, and its timing shows here too.');
  return false;
}
// "Time with AI" while Spotify plays: the AI listens to YouTube Music's page, so the song moves there (its
// YouTube Music twin, from the same moment) and the timing starts once it plays there.
const AI_SWITCH_MS = 25000;
let aiSwitch = null; // { video, pos, seeked, until, fixes, note, from }
// (Each step says what happened: 2026-12-11, it did nothing visible and nobody could tell where it stopped.)
async function aiOnYouTube(req) {
  const s = lastStateSeen;
  toast('Looking for this song on YouTube Music, so the AI can listen to it…', true);
  const twin = await youTubeTwin(s);
  if (!twin || !twin.endpoint || !twin.endpoint.watchEndpoint) {
    toast(twinSearchFailed ? 'YouTube Music didn\'t answer the search. Try again in a moment.' : 'This song wasn\'t found on YouTube Music, so the AI can\'t listen to it.');
    return;
  }
  if (state.id !== s.id) { toast('Another song started meanwhile, so the AI didn\'t start.'); return; }
  // (The lines marked and the note go with it: asked again there, they're marked again. Without them only
  // the whole song was asked for, heard again from the start: 2026-12-04, a word marked held too long.)
  // (Lyrics with no line times: the AI needs the whole song, so it plays from its start.)
  // (A copy of a source's lyrics: all of the song is needed too. What was asked for here goes with it: on YouTube
  // Music another source's lyrics can show. Its timing is kept for the song as it's called here.)
  const copy = req && req.copy ? req : null;
  const whole = !!(req && req.lines && !(req.fixes && req.fixes.length) && (copy || req.lines.every((l) => l.t == null)));
  aiSwitch = { video: twin.id, pos: whole ? 0 : Math.max(0, Number(s.pos) || 0), whole, seeked: false, until: Date.now() + AI_SWITCH_MS,
    fixes: req && req.fixes && req.fixes.length ? req.fixes : null, note: (req && req.note) || '', from: s.title || '', copy };
  // (The person's own lyrics, or a timing made here, stay the song's there: they're what the AI is to time.)
  const api = lyricsApi(), key = api && api.engine.key;
  if (copy) aiKeys.set(twin.id, copy.key); else if (key && keptHere(key)) aiKeys.set(twin.id, key); else aiKeys.delete(twin.id);
  toast('Playing this from YouTube Music, so the AI can listen to it.');
  send('play', 0, JSON.stringify({ watchEndpoint: twin.endpoint.watchEndpoint }));
}
// Called with each state: once the twin plays, back to the same moment, then the timing is asked for
// (when its lyrics are there).
function aiSwitchCheck(s) {
  const w = aiSwitch;
  if (!w) return;
  if (Date.now() > w.until) {
    aiSwitch = null;
    toast(!w.seeked ? 'YouTube Music didn\'t start the song, so the AI couldn\'t listen. Try again.'
      : 'The lyrics weren\'t ready on YouTube Music in time, so the AI didn\'t start. Try again.');
    return;
  }
  if (s.source === 'spotify' || s.id !== w.video || !s.playing) return;
  if (!w.seeked) { w.seeked = true; if (w.pos > 3) send('seek', w.pos); else if (w.whole && Number(s.pos) > 1) send('seek', 0); return; }
  const api = lyricsApi();
  // (Another source's lyrics shown here, when LRCLIB's were asked for: waited for, never copied unasked.)
  if (!w.copy && api && api.engine.aiCopies && api.engine.aiCopies()) return;
  const made = w.copy ? { ...w.copy, length: Number(s.dur) || w.copy.length } : api && api.engine.aiRequest(w.fixes);
  if (!made) return;
  const req = { ...made, ...(w.fixes ? { fixes: w.fixes } : {}), ...(w.note ? { note: w.note } : {}) };
  aiSwitch = null;
  aiBack = { key: req.key, video: w.video, from: w.from, pos: w.pos, dur: 0, ended: false };
  askAi(req, false);
}
// Once the AI has heard what it needs, the song goes back to Spotify: at the same moment while the
// YouTube Music twin still plays, or to Spotify's next song when the twin played to its end. Not when
// another song was picked meanwhile, Spotify was played again, or the timing was stopped.
let aiBack = null; // { key, video, from, pos, dur, ended }
function aiBackFollow(s) {
  const b = aiBack;
  if (!b || s.source === 'spotify') { if (b && s.source === 'spotify' && s.playing) aiBack = null; return; }
  if (s.id === b.video) { b.pos = Number(s.pos) || 0; b.dur = Number(s.dur) || b.dur; b.ended = s.playerState === 0; return; }
  if (!s.id) return;
  // Another song: the twin's end (the page went on by itself) or one picked.
  if (!b.ended && b.dur > 0 && b.pos >= b.dur - 4) { b.ended = true; b.video = ''; return; }
  if (!b.ended) aiBack = null;
}
function aiBackDone(key, st) {
  const b = aiBack;
  if (!b || b.key !== key || /^listening/.test(st)) return; // ('working': all heard, the rest is on this PC)
  aiBack = null;
  if (st === 'stopped' || state.source === 'spotify' || !$('spotifyOn').checked) return;
  // (Heard to its last seconds: Spotify goes on with its next song, not with the end of this one.)
  if (state.id === b.video && b.dur > 0 && b.pos >= b.dur - 4) b.ended = true;
  const here = !b.ended && state.id === b.video;
  if (!here && !b.ended) return;
  send('spotifyBack', 0, JSON.stringify({ title: b.from, at: here ? Math.max(0, Number(lastStateSeen && lastStateSeen.pos) || b.pos) : -1 }));
  toast(here ? 'The AI heard what it needed, so the song goes on from Spotify.' : 'The AI heard the song, so Spotify plays on.');
}
function askAi(req, auto) {
  if (!auto && state.source === 'spotify') { aiOnYouTube(req); return; }
  if (!state.id) { if (!auto) toast('Play the song first, so the AI can listen to it.'); return; }
  if (!aiHearsIt(!auto)) return;
  aiAskedFor.add(req.key);
  aiJob(req.key, 'time');
  if (req.copy) aiCopies.add(req.key); else aiCopies.delete(req.key);
  send('aiTime', auto ? 1 : 0, JSON.stringify({ video: state.id, key: req.key, length: req.length, text: req.text || '', lines: req.lines, title: state.title || '', ...(req.note ? { note: req.note } : {}), model: settings.aiModel }));
  // (A copy is made only of the whole song, so it plays from its start. Without line times the app does that.)
  if (req.copy && req.lines.some((l) => l.t != null) && Number(lastStateSeen && lastStateSeen.pos) > 2) send('seek', 0);
}
function aiAutoCheck() {
  if (aiSwitch) return; // (a song asked for on Spotify is on its way here: what was asked for it comes first)
  const api = lyricsApi();
  if (!settings.aiDev || !settings.aiAuto || !api || !api.engine.key || aiAskedFor.has(api.engine.key) || !api.engine.aiWanted()) return;
  const req = api.engine.aiRequest();
  if (req) askAi(req, true);
}
setInterval(aiAutoCheck, 4000);
const AI_SAYS = {
  listening: 'Listening to the song: its words are timed once it has played through.',
  listeningWhole: 'Listening to the song: play it from start to end, and its words follow once it ends.',
  listeningLines: 'Listening again to just the lines you marked: the song moves to them. Their words follow once they’ve played.',
  working: 'The AI is on it, with what it heard of the song before: its words follow in a moment.',
  partly: 'Only part of the song was heard. Its words are timed there, and the rest next time it plays.',
  partlyWhole: 'Not all of the song was heard. Play it from its start to its end, and ask again.',
  noWords: 'The AI heard no words in this song.',
  missing: 'The AI word timing needs its files, which aren’t on this PC yet.',
  silent: 'Nothing was heard (the sound is off), so the words weren’t timed.',
  failed: 'The words couldn’t be timed this time.',
  stopped: 'Stopped. The AI won’t time this song unless you ask it again.',
};
const AI_COPY_PARTLY = 'Only part of the song was heard, so its lyrics stay as they were. Ask again and let it play from start to end.';
// "“Title”" when the song is known, else "the song".
function aiSong(key) { const t = aiTitles.get(key); return t ? '“' + t + '”' : 'the song'; }
function onAiMessage(m) {
  const api = lyricsApi();
  const now = !!api && api.engine.key === m.key;
  // (Asked again meanwhile for another source's words: this answer is for the ones before, and the new one is on its way.)
  if (m.type === 'aiTimed' && api && api.engine.aiOutdated && api.engine.aiOutdated(m.key, m.text)) return;
  aiJobState(m.key, m.type === 'aiStatus' ? m.state : 'done');
  aiBackDone(m.key, m.type === 'aiStatus' ? m.state : 'done');
  if (m.type === 'aiTimed') {
    const kept = api && api.engine.saveAiTiming(m.key, m.starts, m.ends, m.letters, { text: m.text || '', partly: !!m.partly });
    // (A Spotify song may have a twin now, see twinKey: the song on is looked at again at its next report,
    // so it shows the timing the AI just made on its twin. Smack That, 2026-12-11: it kept its own lyrics.)
    if (kept) { twins.clear(); lyricsTrack = null; }
    // (Never nothing at all when asked: an answer that couldn't be kept is said.)
    if (!kept && !m.auto && api && m.partly && aiCopies.has(m.key)) { api.view.toast(AI_COPY_PARTLY, 7000); return; }
    if (!kept && !m.auto && api) { api.view.toast('The AI timed ' + aiSong(m.key) + ' again, but its timing couldn’t be kept: the lyrics shown for it changed meanwhile. Try again with the song on.', 8000); return; }
    const same = kept && api.engine.aiSameAsBefore ? api.engine.aiSameAsBefore(m.key) : false;
    if (kept && !m.auto) {
      const song = aiSong(m.key), aside = !!api.engine.aiKeptAside && api.engine.aiKeptAside(m.key);
      const when = aside ? 'You picked other lyrics meanwhile, so those stay: yours are among the lyrics to choose from.' : now ? 'They show now.' : 'They show the next time it plays.';
      // (Asked again with lines marked as timed wrong: how many of them changed.)
      const mr = api.engine.markResult ? api.engine.markResult(m.key) : null;
      const marks = !mr ? '' : mr.changed === mr.marked ? (mr.marked === 1 ? ' The line you marked is timed differently.' : ' All ' + mr.marked + ' lines you marked are timed differently.')
        : mr.changed ? ' ' + mr.changed + ' of the ' + mr.marked + ' lines you marked are timed differently; the AI heard the rest where they were.'
        : (mr.marked === 1 ? ' The line you marked stayed: the AI heard it where it was.' : ' The lines you marked stayed: the AI heard them where they were.')
          + ' To move words yourself, right-click a line and choose “Adjust the timing…”.';
      // (Asked again with nothing marked: it hears the song as it did, so nothing changes.)
      if (same && !mr && !m.partly) { api.view.toast('The AI timed ' + song + ' again and heard it the same way, so nothing changed. To have lines timed differently, right-click them and choose “Mark as timed wrong…”.', 9000); return; }
      api.view.toast((m.partly ? 'Part of ' + song + ' was heard and timed by AI. ' + when + ' The rest is timed the next time it plays through.'
        : 'Words timed by AI for ' + song + '. ' + when) + marks, mr ? 9000 : 6000);
    }
    return;
  }
  if (m.type === 'aiWritten') {
    const kept = api && Array.isArray(m.lines) && api.engine.saveAiWritten(m.key, m.lines, m.hint || '', m.language || '');
    if (kept) api.view.toast('The AI wrote down the words of ' + aiSong(m.key) + '. ' + (now ? 'They show now. ' : 'They show the next time it plays. ')
      + 'They may be wrong: to write them again with a hint, right-click a line and choose “Song lyrics”.', 7000);
    return;
  }
  // (The automatic timing works quietly, but says when it can't work at all.)
  if (api && AI_SAYS[m.state] && (!m.auto || m.state === 'missing')) api.view.toast(m.state === 'partly' && aiCopies.has(m.key) ? AI_COPY_PARTLY : AI_SAYS[m.state], 4000);
}

// The Better Lyrics API answers apps, not this page, so the app asks it and hands back the answer.
const BETTER_ANSWER_MS = 8000;
const pendingBetter = new Map();
let nextBetter = 1;
function askBetterLyrics(url) {
  return new Promise((resolve, reject) => {
    const reqId = 'b' + nextBetter++;
    const timer = setTimeout(() => { pendingBetter.delete(reqId); reject(new Error('no answer')); }, BETTER_ANSWER_MS);
    pendingBetter.set(reqId, (m) => {
      clearTimeout(timer);
      resolve({
        status: m.status, ok: m.status >= 200 && m.status < 300,
        headers: { get: (name) => (name === 'Retry-After' ? m.retryAfter : null) },
        json: async () => JSON.parse(m.body), text: async () => m.body,
      });
    });
    send('betterLyrics', 0, reqId + '?' + url.slice(url.indexOf('?') + 1));
  });
}

// lrc.red asks apps to say who they are, so the app asks it, naming itself, and hands back the
// answer. Only the path goes (a search, or one song's lyrics file); the app checks it.
const LRC_RED = 'https://lrc.red/';
function askLrcRed(url) {
  return new Promise((resolve, reject) => {
    if (!url.startsWith(LRC_RED)) { reject(new Error('not lrc.red')); return; }
    const reqId = 'r' + nextBetter++;
    const timer = setTimeout(() => { pendingBetter.delete(reqId); reject(new Error('no answer')); }, BETTER_ANSWER_MS);
    pendingBetter.set(reqId, (m) => {
      clearTimeout(timer);
      resolve({
        status: m.status, ok: m.status >= 200 && m.status < 300,
        headers: { get: (name) => (name === 'Retry-After' ? m.retryAfter : null) },
        json: async () => JSON.parse(m.body), text: async () => m.body,
      });
    });
    send('lrcRed', 0, reqId + '|' + url.slice(LRC_RED.length));
  });
}

// Wrong lyrics are reported by the app itself, as LRCLIB doesn't take reports from web pages. Only
// ever from the lyrics' Report button, after the person confirmed.
const REPORT_ANSWER_MS = 90000;
const pendingReports = new Map();
let nextReport = 1;
function reportToLrclib(trackId) {
  return new Promise((resolve) => {
    const reqId = 'r' + nextReport++;
    const timer = setTimeout(() => { pendingReports.delete(reqId); resolve(false); }, REPORT_ANSWER_MS);
    pendingReports.set(reqId, (ok) => { clearTimeout(timer); resolve(ok); });
    send('lrclibFlag', Number(trackId), reqId);
  });
}

// The song after this one, so its lyrics can be ready when it starts. A song on repeat has none.
function tellUpcomingSong() {
  const api = lyricsApi();
  if (!api) return;
  const mix = mixPlaying();
  if (mix) {
    if (coreTitle(mix.songs[mix.at].title) !== coreTitle(state.title || '')) return;
    const x = mix.songs[mix.at + 1];
    api.engine.setUpcoming(x ? { title: x.title, artist: x.artist, album: '', duration: x.dur || 0, ...(x.src === 'yt' ? { videoId: x.id } : {}) } : null);
    return;
  }
  const at = queueNow.findIndex((t) => t.selected);
  // At a song change the queue and the player can disagree for a moment, and "the song after this
  // one" would be a song too far. This waits until they agree (feedLyrics asks again).
  if (at >= 0 && queueNow[at].title !== state.title) return;
  const next = at >= 0 && state.repeat !== 'ONE' ? queueNow[at + 1] : null;
  const clock = next && String(next.time || '').match(/^(?:(\d+):)?(\d+):(\d\d)$/);
  api.engine.setUpcoming(next ? {
    title: next.title, artist: next.artist, album: next.album ? next.album.name : '',
    duration: clock ? (Number(clock[1] || 0) * 60 + Number(clock[2])) * 60 + Number(clock[3]) : 0,
    ...(next.spotify ? {} : { videoId: next.id }),
  } : null);
}

// The song that's playing can be shown in Latin letters. Only what's shown changes: lyrics are
// looked up, and Windows and Discord are told, with the original names.
function latinName(text) {
  const api = lyricsApi();
  return api ? api.engine.shownName(text) : String(text || '');
}
const artistName = (text) => latinName(ArtistNames.line(ArtistNames.once(text))); // (each artist named once: names.js)
const songName = (title, artist) => latinName(ArtistNames.song(title, artist)); // (without "feat." for someone in the line of artists)
const latinLinks = (links) => ({
  artists: (links.artists || []).map((a) => ({ ...a, name: latinName(a.name) })),
  album: links.album ? { ...links.album, name: latinName(links.album.name) } : null,
});

// A song from Spotify keeps the lyrics and timing made for it on YouTube Music, where its names are often
// written a little differently: "feat." in the title or among the artists, "- Radio Edit" or "[Radio Edit]".
// Same title (without what's in brackets or after " - "), an artist in common and, when known, about the
// same length. Only the names the lyrics are kept under are read, never the lyrics. Not a version with a guest the
// song playing doesn't have (hasOtherGuest): the same name and length, other words.
const foldName = (s) => String(s).normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const coreTitle = (t) => foldName(String(t).replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/\s+-\s+.*$/, ''));
const artistsOf = (a) => String(a).split(/\s*(?:,|&|\+|\bx\b|\bfeat\.?|\bft\.?|\bwith\b|\band\b)\s*/i).map(foldName).filter(Boolean);
// Does a found song have a guest the one playing doesn't ("Enemy" with JID, for "Enemy - From the series
// Arcane League of Legends")? A guest is named in its title ("feat.", "with") or, when the song playing names
// more than one artist, is one more among its artists: a single artist may be all that's said of a song.
// Compared word by word, as names are joined in many ways ("und", "i", "/"): a word found anywhere in the
// playing song's artists or title is known, as are those in the found title's own
// "From ..." words. "(with lyrics)" names nobody.
const TITLE_GUEST = /[([]\s*(?:feat\.?|ft\.?|featuring|with)\s+([^)\]]+)|[\s-](?:feat\.|ft\.|featuring)\s+([^()[\]|]+)|\s-\s+with\s+([^()[\]|]+)/gi;
const FROM_WORDS = /(?:\s[-–—]\s+|[([]\s*)from\s+[^()[\]]*/i;
const JOINING = /^(?:and|und|et|the|feat|ft|featuring|with|topic|music)$/;
function hasOtherGuest(s, artist, title) {
  const known = foldName(s.artist + ' ' + s.title), from = foldName((FROM_WORDS.exec(title) || [''])[0]);
  const guests = [...String(title).matchAll(TITLE_GUEST)].map((m) => (m[1] || m[2] || m[3]).split(/\s+-\s+/)[0])
    .filter((g) => !/\b(?:lyrics?|subtitles?|video|audio|translation|prevod(?:om)?|tekst(?:om)?)\b/i.test(g));
  if (artistsOf(s.artist).length > 1) guests.push(String(artist));
  return guests.join(' ').normalize('NFC').split(/[^\p{L}\p{N}]+/u).map(foldName)
    .some((w) => w.length > 1 && !JOINING.test(w) && !known.includes(w) && !from.includes(w));
}
// A twin found is remembered; "none" only for a few seconds, as one can come at any time: the AI times a
// Spotify song on its YouTube Music twin, under the twin's names (remembered as none from before, the
// timing didn't show though the toast said it did: Mešaj mala, 2026-12-04).
const twins = new Map(); // ask → { key, at }
const TWIN_NONE_MS = 5000;
// The other way too: lyrics given while Spotify played show when the song plays from YouTube Music, which may
// name its artists differently (In corpore sano, 2026-12-13: "Time with AI" moves the song there, and it
// showed and timed LRCLIB's lyrics instead of the person's). Not when something was kept for the song under
// YouTube Music's own names, nor for another version of it.
const VERSIONS = /\b(?:instrumental|karaoke|live|u[zž]ivo|remix|sped|slowed|nightcore|acoustic|akusti\p{L}*|cover|demo)\b/giu;
const versionOf = (t) => [...new Set((String(t).toLowerCase().match(VERSIONS) || []))].sort().join(' ');
// (The YouTube Music twin the AI listens to, and the song it's asked for: that one's lyrics, whatever is kept.)
const aiKeys = new Map(); // video → song
const keptHere = (song) => Object.keys(localStorage).some((k) => ['yourwords:', 'mytiming:', 'pick|'].some((kind) => k === kind + song || k.endsWith(':' + kind + song)));
function twinKey(s) {
  const spotify = s.source === 'spotify';
  if (!spotify && aiKeys.has(s.id)) return aiKeys.get(s.id);
  const own = (s.artist + '|' + s.title).toLowerCase(), ask = (spotify ? '' : 'yt|') + own + '|' + Math.round(s.dur || 0);
  const had = twins.get(ask);
  if (had && (had.key || Date.now() - had.at < TWIN_NONE_MS)) return had.key;
  const core = coreTitle(s.title), mine = artistsOf(s.artist);
  let best = null, bestOff = Infinity;
  for (let i = 0; i < localStorage.length; i++) {
    const other = spotify ? null : /(?:^|:)(?:review:|aiwords:|hshift:|pick\|)(.*)$/.exec(localStorage.key(i) || '');
    if (other && other[1] === own) { best = null; break; } // (checked, chosen or moved there: it stays so)
    const m = /(?:^|:)(yourwords|mytiming):(.*)$/.exec(localStorage.key(i) || '');
    if (!m) continue;
    const song = m[2];
    if (song === own) { best = null; break; } // (it has its own)
    const at = song.indexOf('|');
    if (at < 0 || coreTitle(song.slice(at + 1)) !== core || !artistsOf(song.slice(0, at)).some((a) => mine.includes(a))) continue;
    if (hasOtherGuest(s, song.slice(0, at), song.slice(at + 1))) continue;
    if (!spotify && versionOf(song.slice(at + 1)) !== versionOf(s.title)) continue;
    let length = 0;
    try { const e = JSON.parse(localStorage.getItem(localStorage.key(i))); length = Number((e && e.r && e.r.duration) || 0); } catch { /* (kept some other way) */ }
    const off = length && s.dur ? Math.abs(length - s.dur) : 1.5;
    if (off > 3 || off >= bestOff) continue;
    best = song; bestOff = off;
  }
  twins.set(ask, { key: best, at: Date.now() });
  return best;
}

// A Spotify song's twin on YouTube Music: the same song found by searching there (the same title without
// brackets, an artist in common, the length within 3 s), so it can be added to your YouTube Music playlists
// and downloaded. One search per song; only names and lengths are compared.
function fetchData(query, limitMs = 20000) {
  return new Promise((resolve) => {
    const reqId = nextRequest++;
    const timer = setTimeout(() => { pending.delete(reqId); resolve({ ok: false }); }, limitMs);
    pending.set(reqId, { onAnswer: (m) => { clearTimeout(timer); resolve(m); } });
    send('fetch', 0, JSON.stringify({ ...query, reqId }));
  });
}
// (A song found by a search has its length in the line under its name: "Artist • Album • 4:12".)
const lengthIn = (text) => {
  const m = String(text || '').match(/(?:^|[\s•·])(?:(\d+):)?(\d{1,2}):(\d\d)(?=$|[\s•·])/);
  return m ? (Number(m[1] || 0) * 60 + Number(m[2])) * 60 + Number(m[3]) : 0;
};
const ytTwins = new Map();
// Twins found stay on this PC, so a song is searched for once, not once every time telnes opens; "none"
// for a day, as one can come at any time. (A new number forgets them: when the matching below changes.)
const TWINS_KEPT = 500, TWINS_VERSION = 1, NO_TWIN_MS = 24 * 3600000;
function keptTwin(id) {
  const kept = stored('ytTwins', null), had = kept && kept.v === TWINS_VERSION && kept.songs && kept.songs[id];
  return had && (had.item || Date.now() - had.at < NO_TWIN_MS) ? had : null;
}
function keepTwin(id, item) {
  const kept = stored('ytTwins', null), songs = (kept && kept.v === TWINS_VERSION && kept.songs) || {};
  songs[id] = { at: Date.now(), item: item && { id: item.id, title: item.title, subtitle: item.subtitle, art: item.art, time: item.time || '', artists: item.artists || [], album: item.album || null, endpoint: item.endpoint, play: item.play || null, explicit: !!item.explicit } };
  store('ytTwins', { v: TWINS_VERSION, songs: Object.fromEntries(Object.entries(songs).sort((a, b) => b[1].at - a[1].at).slice(0, TWINS_KEPT)) });
}
// (Set when YouTube Music's page didn't answer the last search, so not found isn't said wrongly.)
let twinSearchFailed = false;
function youTubeTwin(s) {
  if (!s || s.source !== 'spotify' || !s.id || !s.title) return Promise.resolve(null);
  twinSearchFailed = false; // (about this song: one before it may have failed)
  if (!ytTwins.has(s.id)) ytTwins.set(s.id, (async () => {
    const kept = keptTwin(s.id);
    if (kept) return kept.item;
    const core = coreTitle(s.title), mine = artistsOf(s.artist);
    const m = await fetchData({ kind: 'search', query: `${s.title} ${String(s.artist).split(',')[0]}`, filter: 'songs' });
    twinSearchFailed = !m.ok;
    if (!m.ok) { ytTwins.delete(s.id); return null; } // (looked for again next time)
    let best = null, bestOff = Infinity;
    for (const it of m.shelves.flatMap((sh) => sh.items)) {
      if (!it.id || it.isVideo || coreTitle(it.title) !== core) continue;
      const names = (it.artists || []).length ? it.artists.map((a) => a.name).join(', ') : String(it.subtitle).split(/\s*[•·]\s*/)[0];
      if (!artistsOf(names).some((a) => mine.includes(a)) || hasOtherGuest(s, names, it.title)) continue;
      const length = lengthIn(it.time) || lengthIn(it.subtitle);
      const off = length && s.dur ? Math.abs(length - s.dur) : 1.5;
      if (off > 3 || off >= bestOff) continue;
      best = it; bestOff = off;
    }
    // (Without the song's length the match is less sure, so it's used once and not kept.)
    if (s.dur) keepTwin(s.id, best); else ytTwins.delete(s.id);
    return best;
  })());
  return ytTwins.get(s.id);
}
// Spotify's page got stuck on a song (it says it plays, no sound comes, the time stays at 0:00; Sofia by
// Alvaro Soler, 2026-12-16): the same song plays from YouTube Music instead.
function onSpotifyStuck(m) {
  // (Told by its own answer already, and on its way from YouTube Music.)
  if (spotifyDirect) dropSpotifyDirect();
  return playTwinInstead(m);
}
// `off`: Spotify is switched off in telnes, or not signed in: it wasn't asked at all. `none`: it rests (spotifyrest.js), so
// it wasn't asked either; what to do when YouTube Music doesn't have the song.
async function playTwinInstead(m, off = false, none = null) {
  const turn = ++twinTurn, itPlays = () => state.source === 'spotify' && state.playing && coreTitle(state.title || '') === coreTitle(m.title || ''), had = itPlays();
  toast(off ? 'Spotify isn\'t on. Looking for this song on YouTube Music…' : none ? 'Spotify isn\'t starting songs right now. Looking for this one on YouTube Music…' : 'Spotify couldn\'t start this song. Looking for it on YouTube Music…', true);
  const twin = await youTubeTwin({ ...m, source: 'spotify', id: m.id || 'stuck:' + m.title });
  if (turn !== twinTurn) return; // (something else was picked meanwhile)
  // (Spotify began it after all while it was looked for: not a second time.)
  if (!off && !had && itPlays()) { $('toast').classList.remove('on'); return; }
  if (off && twin && twin.endpoint && twin.endpoint.watchEndpoint) { toast('Spotify isn\'t on, so this song plays from YouTube Music.'); send('play', 0, JSON.stringify({ watchEndpoint: { ...twin.endpoint.watchEndpoint, ...(m.from ? { startTimeSeconds: m.from } : {}) } })); return; }
  if (off) { toast(twinSearchFailed ? 'Spotify isn\'t on, and YouTube Music didn\'t answer the search. Try playing it again.' : 'Spotify isn\'t on, and this song wasn\'t found on YouTube Music.'); return; }
  if (none && !(twin && twin.endpoint && twin.endpoint.watchEndpoint)) { none(); return; }
  if (!twin || !twin.endpoint || !twin.endpoint.watchEndpoint) {
    toast(twinSearchFailed ? 'Spotify couldn\'t start this song, and YouTube Music didn\'t answer the search. Try playing it again.'
      : 'Spotify couldn\'t start this song, and it wasn\'t found on YouTube Music. Try playing it again.');
    return;
  }
  toast(none ? SpotifyRest.SAYS : 'Spotify couldn\'t start this song, so it plays from YouTube Music.');
  send('play', 0, JSON.stringify({ watchEndpoint: twin.endpoint.watchEndpoint }));
}
// (Without internet "Spotify isn't on" sent people to a setting that was on.)
const noSpotify = (what) => (offline ? `You're offline, so ${what}.` : `Spotify isn't on, so ${what}.`);
// A song of Spotify's picked by itself (Home, the stats, Search, the one waiting to continue): when Spotify can't
// start it, or never answers, the same song plays from YouTube Music. Nothing at all happened before (2026-12-24).
let spotifyDirect = null, askingSpotify = false, twinTurn = 0;
// `ask`: what Spotify's page is asked. `song`: { id, title, artist, dur }, to look for it on YouTube Music.
function startOnSpotify(ask, song) {
  dropSpotifyAsk();
  dropSpotifyDirect();
  // (Only Spotify has it: then it's asked all the same.)
  if (SpotifyRest.on) { playTwinInstead(song, false, () => { SpotifyRest.end(); startOnSpotify(ask, song); }); return; }
  // (As long as Spotify's page takes at most, with the song's radio and without: onSpotifyFound.)
  spotifyDirect = { song, timer: setTimeout(() => spotifyDirectFailed('noAnswer'), /"radio":true/.test(ask) ? 50000 : 25000) };
  askSpotify('spotifyPlay', ask);
}
function askSpotify(cmd, ask) { askingSpotify = true; try { send(cmd, 0, ask); } finally { askingSpotify = false; } }
function dropSpotifyDirect() {
  if (spotifyDirect) clearTimeout(spotifyDirect.timer);
  spotifyDirect = null;
}
function spotifyDirectFailed(why) {
  const { song } = spotifyDirect;
  dropSpotifyDirect();
  const heard = state.source === 'spotify' && state.playing && coreTitle(state.title || '') === coreTitle(song.title);
  send('uiProblem', 0, `spotify did not start a song picked by itself: ${why} playsAfterAll=${heard}`);
  if (heard) return;
  SpotifyRest.failed(why);
  playTwinInstead(song, why === 'off');
}
// A Spotify song on Home or in the stats while Spotify is switched off: the same song plays from YouTube Music. (Before, the
// click only said that it can't play. 2026-12-24)
function playWithoutSpotify(song) {
  if (offline) { toast(noSpotify('this song can\'t play')); return; }
  dropSpotifyAsk();
  dropSpotifyDirect();
  if (typeof Mixes !== 'undefined') Mixes.onPlayAsked();
  playTwinInstead(song, true);
}
// Spotify's answer: true when it was about a song started here.
function onSpotifyDirectPlayed(m) {
  if (!spotifyDirect || m.list) return false;
  if (m.ok) dropSpotifyDirect(); else spotifyDirectFailed(m.why || 'no');
  return true;
}
// Something else is played: a song still being looked for or started on Spotify doesn't come after all, over the
// one picked after it (2026-12-24).
const NEW_CHOICE = ['play', 'spotifyPlay', 'spotifyPlayList', 'spotifyDj', 'jump', 'jumpAuto', 'next', 'prev'];
function onNewerChoice(cmd) {
  // (A song started on Spotify counts too: the DJ asked for before it doesn't come over it.)
  if (NEW_CHOICE.includes(cmd) && typeof SpotifyDj !== 'undefined') SpotifyDj.drop();
  if (!askingSpotify && NEW_CHOICE.includes(cmd)) dropStarting();
  if (cmd === 'spotifyPlay' || cmd === 'spotifyPlayList') SpotifyRest.asked();
}
// (Paused by the person too, from anywhere, or Spotify switched off: nothing starts by itself seconds later.)
function dropStarting() {
  twinTurn++;
  SpotifyRest.answered();
  dropSpotifyAsk();
  dropSpotifyDirect();
  if (typeof SpotifyDj !== 'undefined') SpotifyDj.drop();
}

// The twin of the Spotify song playing, once found (item: null while looking, or when there is none).
let spotifyTwin = { id: '', item: null, looking: false };
function lookForTwin(s) {
  if (s.source !== 'spotify' || !s.id || !s.dur || spotifyTwin.id === s.id) return;
  spotifyTwin = { id: s.id, item: null, looking: true };
  youTubeTwin(s).then((item) => {
    if (spotifyTwin.id !== s.id) return;
    spotifyTwin = { id: s.id, item, looking: false };
    artistLineKey = ''; // (its names now open YouTube Music's pages)
    Downloads.refreshCurrent();
  });
}
// What to say when the Spotify song playing has no twin to add or download.
const noTwinText = () => (spotifyTwin.id === state.id && spotifyTwin.looking
  ? 'Still looking for this song on YouTube Music. Try again in a moment.'
  : 'This song wasn\'t found on YouTube Music, so it can\'t be added to your playlists or downloaded there.');

function feedLyrics(s) {
  const api = lyricsApi();
  if (!api) return;
  // The length decides between uploads, so a length that arrives late counts as a change.
  const key = s.title ? JSON.stringify([s.title, s.artist, Math.round(s.dur), s.source]) : '';
  if (key !== lyricsTrack) {
    lyricsTrack = key;
    seekHold = null;
    clearTimeout(fillTimingTimer);
    if (s.title) fillTimingTimer = setTimeout(fillTimingTypeNow, 20000);
    const twin = s.title ? twinKey(s) : null;
    api.setTrack(s.title ? { title: s.title, artist: s.artist, album: s.album, duration: s.dur, ...(s.source === 'spotify' ? {} : { videoId: s.id }), ...(twin ? { key: twin } : {}) } : null);
    tellUpcomingSong();
  }
  if (s.title && !staleAfterSeek(s)) api.setPlayback({ position: s.pos, playing: s.playing, at: Date.now() });
}

// Just after a lyric line is clicked (or the lyrics are moved by the keys), Spotify takes a moment to
// get there and meanwhile reports where it was: the lyrics jumped back and forth (2026-12-10). For up
// to 3 s a report far from where it was asked to go is left out; the first one there ends the wait.
let seekHold = null, fillTimingTimer = 0;
function staleAfterSeek(s) {
  const h = seekHold;
  if (!h) return false;
  const gone = (performance.now() - h.at) / 1000;
  if (gone > 3) { seekHold = null; return false; }
  const expected = h.to + (h.playing ? gone : 0);
  if (Math.abs(s.pos - expected) <= 1.5) { seekHold = null; return false; }
  return true;
}

// ---------- picking up where you left off ----------
// Nothing is playing when the app opens, so the last song waits, ready to continue when you press play.
// When the music stopped (a switch in Settings, off unless turned on; for falling asleep to it): the last
// moment a song was heard playing, kept every 5 s while one plays, so it's right to within seconds.
let stopTimeOn = stored('stopTimeOn', false);
let lastSong = stored('lastSong', null), resuming = false, resumeStarted = false, resumeTo = null, lastSongSaved = 0;
// YouTube often reloads the last queue itself when the page opens, but from the start of the song.
// The song then waits at its saved place, and goes there once it starts: seeking earlier would start it.
let parkedAt = null, parkChecked = false;

function checkParked(s) {
  if (parkChecked) return;
  parkChecked = true;
  const fresh = !s.playing && s.pos < 3 && (s.playerState === -1 || s.playerState === 5);
  if (fresh && lastSong && lastSong.id === s.id && lastSong.pos > 3 && lastSong.pos < (s.dur || lastSong.dur) - 5) parkedAt = lastSong.pos;
}

function resumeState(s) {
  return { ...s, id: lastSong.id, title: lastSong.title, artist: lastSong.artist, album: lastSong.album, art: lastSong.art, pos: lastSong.pos, dur: lastSong.dur, playing: false, liked: false };
}

function announceResume(s) {
  send('setResume', 0, JSON.stringify({ ...resumeState(s), type: 'state' }));
}

// After a restart Spotify's page holds the song last heard there, paused, with its queue: while that song
// waits, Up next is Spotify's queue, and play continues it there instead of starting it again from its album
// (which lost the queue, 2026-12-11).
let spotifyLoaded = '', spotifyWaitsSent = false;
const spotifyHolds = () => resuming && !!lastSong && lastSong.source === 'spotify' && !!spotifyLoaded && spotifyLoaded === lastSong.id;
function checkSpotifyWaits() {
  const on = spotifyHolds();
  if (on === spotifyWaitsSent) return;
  spotifyWaitsSent = on;
  send('spotifyWaits', on ? 1 : 0);
}

function noteRealSong(s) {
  if (resuming) { resuming = false; resumeStarted = false; send('setResume', 0, ''); checkSpotifyWaits(); }
  // YouTube doesn't always honour a start time, so the position is checked once the song is there.
  if (resumeTo) {
    // (Spotify still shows the song before for a moment while it moves to the one asked for.)
    if (s.id !== resumeTo.id) { if (s.playing || s.source !== 'spotify') resumeTo = null; }
    else if (s.dur > 0 && s.playing) {
      if (Math.abs(s.pos - resumeTo.pos) > 3) send('seek', resumeTo.pos);
      resumeTo = null;
    }
  }
  checkParked(s);
  if (parkedAt != null) {
    if (s.id !== lastSong.id) parkedAt = null;
    else if (s.playing) { send('seek', parkedAt); parkedAt = null; }
    else return;
  }
  // A song YouTube has only loaded hasn't been listened to, so it doesn't replace the saved one.
  if (!s.id || (!s.playing && (s.playerState === -1 || s.playerState === 5))) return;
  const now = performance.now(), same = lastSong && s.id === lastSong.id;
  if (same && (s.playing ? now - lastSongSaved < 5000 : Math.abs(s.pos - lastSong.pos) < 1)) return;
  lastSongSaved = now;
  if (s.playing && stopTimeOn) store('heardAt', Date.now());
  const links = queueNow.find((t) => t.selected && t.id === s.id) || {};
  // (A song from Spotify too: telnes kept only YouTube Music's, so after a restart an older song from there
  // waited instead of the one last heard, 2026-12-10.)
  lastSong = {
    id: s.id, title: s.title, artist: s.artist, album: s.album, art: s.art, pos: s.pos, dur: s.dur, playlistId: s.playlistId || '',
    ...(s.source === 'spotify' ? { source: 'spotify' } : {}),
    artists: links.artists || [], albumLink: links.album || null,
  };
  store('lastSong', lastSong);
}

function resumeNow() {
  if (!lastSong || resumeStarted) return;
  resumeStarted = true;
  // If YouTube doesn't answer, pressing play again tries again.
  setTimeout(() => { resumeStarted = false; }, 8000);
  const pos = lastSong.dur && lastSong.pos > lastSong.dur - 5 ? 0 : Math.floor(lastSong.pos);
  resumeTo = pos > 3 ? { id: lastSong.id, pos } : null;
  // A Spotify song starts again from its album's page (as a mixed playlist's do), then goes to its place.
  const sp = lastSong.source === 'spotify' && String(lastSong.id).match(/^sp:([A-Za-z0-9]{22}):(.+)$/);
  if (sp) {
    if (offline) { toast(noSpotify(lastSong.title + ' can\'t continue')); resumeStarted = false; resumeTo = null; return; }
    // (Spotify switched off since: it goes on from YouTube Music, at the same place.)
    if (!$('spotifyOn').checked) { resumeTo = null; playWithoutSpotify({ ...lastSong, from: pos }); return; }
    if (spotifyHolds()) { send('spotifyResume'); return; }
    startOnSpotify(JSON.stringify({ album: sp[1], track: '', title: sp[2] }), lastSong);
    return;
  }
  if (offline) {
    const local = Downloads.endpointFor(lastSong.id);
    if (local) send('play', 0, JSON.stringify(local));
    else { toast('You\'re offline, and this song isn\'t downloaded.'); resumeStarted = false; resumeTo = null; }
    return;
  }
  send('play', 0, JSON.stringify({ watchEndpoint: {
    videoId: lastSong.id, ...(lastSong.playlistId ? { playlistId: lastSong.playlistId } : {}), ...(pos ? { startTimeSeconds: pos } : {}),
  } }));
}

const togglePlay = () => { if (resuming) resumeNow(); else send('toggle'); };

function seekTo(seconds) {
  if (resuming) { lastSong.pos = seconds; store('lastSong', lastSong); announceResume(lastStateSeen); }
  else if (parkedAt != null) { parkedAt = seconds; lastSong.pos = seconds; store('lastSong', lastSong); }
  else send('seek', seconds);
}

// The song on screen as an item, for its menu and links.
let queueNow = [], lastStateSeen = {};
// The song shown: the one waiting to continue after a restart, not the one YouTube Music's page has loaded meanwhile.
// (The heart saved, liked and added that other one, 2026-12-24.)
const shownSong = () => (resuming && lastSong ? { ...lastSong, source: lastSong.source || 'youtube' } : lastStateSeen || {});
function currentItem() {
  if (state.source === 'spotify' || isSpotifyId(state.id)) {
    const t = spotifyTwin.id === state.id ? spotifyTwin.item : null;
    return { id: t ? t.id : '', title: state.title, subtitle: state.artist, artists: (t && t.artists) || [], album: (t && t.album) || null, explicit: !!(t && t.explicit) };
  }
  const q = queueNow.find((t) => t.selected && t.id === state.id);
  const saved = lastSong && lastSong.id === state.id ? lastSong : {};
  return {
    id: state.id, title: state.title, subtitle: state.artist,
    artists: (q && q.artists) || saved.artists || [], album: (q && q.album) || saved.albumLink || null,
    explicit: !!(q && q.explicit),
  };
}

// A line of text with the names in it that open a page. Rows are buttons themselves, so the name
// takes the click for itself; the row's menu reaches the same pages from the keyboard.
function fillLinked(el, text, item) {
  // YouTube joins its parts with "•"; telnes uses one quieter mark everywhere.
  const whole = (text || '').replace(/\s*•\s*/g, ' · ');
  // (An album named after its artist is left out of the line: names.js. Its link too, or it would land on the artist's name.)
  text = ArtistNames.line(whole);
  const links = [
    ...((item && item.artists) || []).map((a) => ({ name: a.name, open: () => openArtist(linkItem(a)) })),
    ...(item && item.album && text === whole ? [{ name: item.album.name, open: () => openDetail(linkItem(item.album, 'Album')) }] : []),
  ];
  const parts = [];
  let rest = text;
  links.forEach((link) => {
    const at = link.name ? rest.indexOf(link.name) : -1;
    if (at < 0) return;
    if (at) parts.push(rest.slice(0, at));
    const span = make('span', 'link', link.name);
    span.addEventListener('click', (e) => { e.stopPropagation(); link.open(); });
    parts.push(span);
    rest = rest.slice(at + link.name.length);
  });
  if (rest) parts.push(rest);
  el.replaceChildren(...parts);
  // YouTube's "explicit" mark goes first on the line, where a long title can't push it out of sight.
  if (item && item.explicit) el.prepend(explicitMark());
}

function explicitMark() {
  const mark = make('span', 'explicit'); // (the letter is drawn by the style sheet)
  mark.setAttribute('role', 'img');
  mark.setAttribute('aria-label', 'Explicit');
  mark.title = 'Explicit';
  return mark;
}

const linkItem = (link, subtitle = '') => ({ title: link.name, subtitle, art: '', endpoint: { browseEndpoint: { browseId: link.browseId } } });

// ---------- what is playing ----------
let artistLineKey = '';
// How long ago (seconds) the page read the position it reports, while playing; at most 3 s.
const reportAge = (s) => (s.playing && s.at > 0 && parkedAt == null ? Math.max(0, Math.min(3, (Date.now() - s.at) / 1000)) : 0);

function applyState(s) {
  aiSwitchCheck(s);
  aiBackFollow(s);
  // YouTube's own pick when the page opens can be a different song from the one last played here.
  // Only something actually started replaces the song waiting to continue.
  const onlyLoaded = !s.playing && (s.playerState === -1 || s.playerState === 5);
  const fromSpotify = s.source === 'spotify';
  const waits = !fromSpotify && !!lastSong && (s.signedIn || Welcome.without) && (!s.title || (onlyLoaded && s.id !== lastSong.id));
  const real = !!s.title && !waits;
  lastStateSeen = s;
  if (typeof Mixes !== 'undefined') Mixes.onState(s);
  state.source = fromSpotify ? 'spotify' : 'youtube';
  document.body.classList.toggle('fromspotify', fromSpotify);
  // (Adding it to a playlist and downloading it go by its twin on YouTube Music.)
  if (fromSpotify) lookForTwin(s);
  // A song from Spotify takes the place of the one waiting to continue: play then goes to Spotify.
  if (fromSpotify && resuming) { resuming = false; resumeStarted = false; send('setResume', 0, ''); checkSpotifyWaits(); }
  if (real) noteRealSong(s);
  else if (waits) {
    if (!resuming) announceResume(s);
    resuming = true;
    checkSpotifyWaits();
    lookForTwin(shownSong());
    s = resumeState(s);
  }
  if (parkedAt != null) s = { ...s, pos: parkedAt };
  // The position as it is now: the page says when it read it, and under load (a game running) the
  // report can take a moment to get here. Without this the lyrics and the time would run behind.
  const age = reportAge(s);
  if (age) s = { ...s, pos: s.pos + age };
  const playingChanged = s.playing !== state.playing;
  state.pos = s.pos; state.dur = s.dur; state.playing = s.playing; state.at = performance.now();
  const heartTurned = s.id === state.id && !!s.liked !== state.liked;
  state.title = s.title; state.artist = s.artist; state.volume = s.volume ?? state.volume; state.liked = !!s.liked;
  savePopFollows(s);
  SeekBar.kick();
  feedLyrics(s);
  if (playingChanged) Vis.refresh();
  document.body.classList.toggle('nosong', !s.title);

  if (s.id !== state.id) {
    if (s.id && state.id) Motion.song();
    state.id = s.id;
    all('.track:not(.mixrow)').forEach((r) => {
      const now = !!s.id && r.dataset.id === s.id;
      r.classList.toggle('current', now);
      Vis.markRow(r, now);
    });
    Downloads.refreshCurrent();
  }
  const repeatTurned = state.repeat !== undefined && s.repeat !== state.repeat;
  state.repeat = s.repeat;
  const repeating = s.repeat === 'ONE' || s.repeat === 'ALL';
  all('[data-repeat]').forEach((b) => {
    b.classList.toggle('active', repeating);
    b.setAttribute('aria-pressed', String(repeating));
    nameButton(b, s.repeat === 'ONE' ? 'Repeat: this song' : s.repeat === 'ALL' ? 'Repeat: this queue' : 'Repeat: off');
    setIcon(b.querySelector('svg'), s.repeat === 'ONE' ? 'repeat-one' : 'repeat');
    if (repeatTurned) Motion.turn(b.querySelector('svg'));
  });
  all('[data-repeat-one]').forEach((e) => { e.hidden = s.repeat !== 'ONE'; });
  $('repeatFlag').hidden = s.repeat !== 'ONE';
  state.shuffle = s.shuffle;
  showShuffle();

  // Real word-by-word timing is rare, so it gets the colours of LRCLIB's "Word Synced" label.
  const api = lyricsApi();
  const lyrics = api && api.engine.model;
  const wordSynced = !!(lyrics && lyrics.kind === 'synced' && lyrics.items.some((i) => i.words));
  $('wordFlag').hidden = !wordSynced;
  // (Clicked, it says where the lyrics come from, with the link to their page: fillWordInfo.)
  setText($('wordFlag'), bySyllable(lyrics) ? 'Syllable Synced' : 'Word Synced');
  showLocalSync(api, wordSynced);

  // Audio levels are only read while the lyrics have several timings to choose between.
  const wantAudio = !!(api && api.engine.picker.wanted && s.playing);
  if (wantAudio !== audioWanted) {
    audioWanted = wantAudio;
    send('audio', wantAudio ? 1 : 0);
  }

  // Only when it changes: this runs many times a second, and rewriting the name clears a highlight on it.
  // (With no song, the words there are the app's own: marked data-tr so they're translated.)
  all('[data-title], [data-artist]').forEach((e) => e.toggleAttribute('data-tr', !s.title));
  all('[data-title]').forEach((e) => setText(e, songName(s.title, s.artist) || I18N.tr('Nothing playing'))); // (compared with what's shown, so in its language)
  if (s.title) checkTitleShown(songName(s.title, s.artist));
  const artistLine = s.title ? latinName([ArtistNames.once(s.artist), ArtistNames.album(s.album, s.artist)].filter(Boolean).join(' · ')) : 'Pick a song to start';
  const nowItem = s.title ? currentItem() : null, lineItem = nowItem ? { ...latinLinks(nowItem), explicit: nowItem.explicit } : null;
  if (lineItem && lineItem.album) lineItem.album.name = ArtistNames.album(lineItem.album.name, latinName(s.artist)); // (as in the line: that makes it a link)
  const lineKey = JSON.stringify([artistLine, lineItem && lineItem.artists, lineItem && lineItem.album, lineItem && lineItem.explicit]);
  if (lineKey !== artistLineKey) {
    artistLineKey = lineKey;
    // (Home's has little room: the artist alone, without the album.)
    all('[data-artist]').forEach((e) => fillLinked(e, e.dataset.artist === 'only' && s.title ? artistName(s.artist) : artistLine, lineItem));
  }
  document.title = s.title ? s.title + ' · telnes' : 'telnes';
  showHeroContext(s);

  const isVideo = !!s.art && s.source !== 'spotify' && !!safeArt(s.art) && isVideoStill(safeArt(s.art));
  const art = safeArt((isVideo && albumCoverOfVideo.get(s.id)) || s.art);
  // (Not on a song of an album seen here, where YouTube Music plays its video: it's the song asked for, and looks like one.
  // Svedok Saradnik, 2027-01-02.)
  all('[data-songsfor]').forEach((b) => { b.hidden = !isVideo || !s.title || albumCoverOfVideo.has(s.id); });
  // Spotify's DJ (s.dj: 1 playing, 2 talking).
  const dj = s.source === 'spotify' && s.title ? Number(s.dj) || 0 : 0;
  document.body.classList.toggle('djon', !!dj);
  all('[data-dj]').forEach((b) => {
    b.hidden = !dj;
    b.classList.toggle('talking', dj === 2);
    b.title = (dj === 2 ? 'Spotify’s DJ is talking' : 'Spotify’s DJ is playing') + '. Click for its next pick';
  });
  if (art !== state.art) {
    state.art = art;
    showNowCover(art, art && typeof PlayingScreen !== 'undefined' && PlayingScreen.placeOf(art));
    refreshAmbient();
    Theme.sample(art);
    Vis.setCover(art);
  }
  // The album's animated cover, if it has one (not over a music video's still, which isn't the album's).
  const motionKey = JSON.stringify([art, s.artist, s.album, s.title]);
  if (motionKey !== nowMotionKey) {
    nowMotionKey = motionKey;
    const album = art && s.album && !isVideo && !isVideoStill(art) ? { artist: s.artist, album: s.album, songs: [s.title] } : null;
    all('img.npart[data-art], img.heroart[data-art]').forEach((img) => MotionCovers.show(img, album));
  }

  $('view-playing').classList.toggle('paused', !!s.title && !s.playing);
  $('ambient').classList.toggle('quiet', !!s.title && !s.playing);
  all('[data-toggle]').forEach((e) => { e.setAttribute('aria-label', s.playing ? 'Pause' : 'Play'); e.classList.toggle('playing', s.playing); });
  // These are drawings, which have no "hidden" setting of their own: only the attribute works.
  all('[data-iplay]').forEach((e) => e.toggleAttribute('hidden', s.playing));
  all('[data-ipause]').forEach((e) => e.toggleAttribute('hidden', !s.playing));

  $('like').classList.toggle('liked', s.liked);
  all('[data-add]').forEach((b) => b.classList.toggle('liked', !!s.liked));
  nameButton($('like'), s.liked ? 'Remove like' : 'Like');
  if (heartTurned) all('#like .ic, [data-add] .ic').filter((ic) => ic.getClientRects().length).forEach(Motion.pop);

  all('[data-seek]').forEach((e) => { e.max = Math.max(1, Math.floor(s.dur)); });
  all('[data-dur]').forEach((e) => { e.textContent = fmt(s.dur); });
  if (!state.volumeHeld && s.volume != null) all('[data-volume]').forEach((e) => { e.value = s.volume; fillSlider(e); });

  if (!homeLocalReady) { homeLocalReady = true; if (typeof Mixes !== 'undefined') Mixes.onChange(renderHomeLocal); renderHomeLocal(); }
  loadOnceSignedIn(s);
  if (real) { Stats.note(s); Playlists.onState(s); SpotifyRest.onState(s); }
  updateControls(s, dj);
  if (typeof PlayingScreen !== 'undefined') PlayingScreen.onState(s, dj);
  if (typeof SpotifyDj !== 'undefined') SpotifyDj.onState(s, dj);
}

// Home and the playlists, once it's known who is signed in to YouTube Music; and again after signing in or out, as they
// were the other account's, or nobody's. (Without an account YouTube Music has a Home too, and no playlists.)
function loadOnceSignedIn(s) {
  const who = s.signedIn ? 'in' : 'out';
  if (s.source === 'spotify' || homeLoaded === who) return;
  homeLoaded = who;
  libraryLoaded = false;
  loadHome();
  if (s.signedIn) loadRailLists();
  if (current === 'library') loadLibrary();
}

// Dims the controls that can't work right now (controls.js decides).
function updateControls(s, dj) {
  const download = currentItem().id;
  Controls.update(s, {
    resuming, dj, offline,
    mix: typeof Mixes !== 'undefined' ? Mixes.running : null,
    shuffleAsked: performance.now() < shuffleAsked,
    downloadId: download, downloadState: Downloads.stateOfSong(download),
    looking: spotifyTwin.id === s.id && spotifyTwin.looking,
  }, (name) => { if (name === 'download') Downloads.refreshCurrent(); });
}

// How far along a slider is, for the coloured part of its track.
function fillSlider(input) {
  const min = Number(input.min), max = Number(input.max);
  input.style.setProperty('--p', (max > min ? (Number(input.value) - min) / (max - min) * 100 : 0) + '%');
  // (The speaker beside a volume slider shows as many waves: motion.css.)
  const vol = input.closest('.vol');
  if (vol) vol.dataset.level = Number(input.value) <= min ? 0 : Number(input.value) < 50 ? 1 : 2;
}

// The room behind the Playing and album screens takes its colour from the cover showing there.
function refreshAmbient() {
  const own = current === 'detail' && !$('detailArt').hidden && !isBare($('detailArt')) ? $('detailArt').src
    : current === 'artist' && !$('artistArt').hidden ? $('artistArt').src : '';
  const src = settings.room === 'off' ? '' : own || (current === 'playing' || settings.room === 'all' ? state.art : '');
  const ambient = $('ambient');
  // Remembers what was asked for, as a saved cover may be what's showing.
  if (src && ambient.asked !== src) {
    ambient.asked = src;
    roomPicture(src, CrateModel.spotifyArt(src)).then((pre) => { if (ambient.asked === src) Motion.room(ambient, pre || src, !!pre); });
  }
  ambient.classList.toggle('on', !!src);
}

// The room's picture: the cover blurred once into a small picture, strong in colour and dim, which
// the window only stretches. Blurring the screen-sized cover itself had to be redone around anything
// that moved over it (the lyrics, the visualizer), many times a second. (If the cover can't be read
// back, it's blurred the old way.) Its look is the style sheet's for .ambient: blur 90px on a layer
// 128% of the window, saturate 1.9, brightness 0.42.
const ROOM = { blur: 90, saturate: 1.9, bright: 0.42, layer: 1.28, size: 256 };
// `few`: a Spotify cover isn't to be blurred, so only a few of its colours are taken (Theme.coverCells), which
// run into each other.
function roomPicture(src, few = false) {
  return new Promise((resolve) => {
    const img = new Image();
    if (/^https?:/.test(src)) img.crossOrigin = 'anonymous';
    img.onerror = () => resolve(null);
    img.onload = () => {
      try {
        const N = ROOM.size, c = document.createElement('canvas');
        c.width = c.height = N;
        // Drawn without the graphics card: getting the first one back from it held the whole window up for a third of a second.
        const g = c.getContext('2d', { willReadFrequently: true });
        const layer = Math.max(innerWidth, innerHeight, 800) * ROOM.layer;
        const r = ROOM.blur * N / layer, pad = Math.ceil(r * 3), sq = Math.min(img.naturalWidth, img.naturalHeight);
        if (!sq) { resolve(null); return; }
        g.filter = `blur(${r.toFixed(2)}px) saturate(${ROOM.saturate}) brightness(${ROOM.bright})`;
        let from = img, x = (img.naturalWidth - sq) / 2, y = (img.naturalHeight - sq) / 2, side = sq;
        if (few) {
          from = document.createElement('canvas');
          from.width = from.height = 50;
          const t = from.getContext('2d', { willReadFrequently: true });
          t.drawImage(img, x, y, sq, sq, 0, 0, 50, 50);
          const cells = Theme.coverCells(t.getImageData(0, 0, 50, 50).data, 50, 5);
          from.width = from.height = 5;
          cells.forEach((c, i) => { t.fillStyle = `rgb(${c.join(' ')})`; t.fillRect(i % 5, Math.floor(i / 5), 1, 1); });
          x = y = 0; side = 5;
        }
        // Drawn a little larger than the canvas, so its edges don't fade to nothing.
        g.drawImage(from, x, y, side, side, -pad, -pad, N + 2 * pad, N + 2 * pad);
        resolve(c.toDataURL('image/png'));
      } catch { resolve(null); } // a cover that can't be read back
    };
    img.src = src;
  });
}

let shuffleAsked = 0;

// Shuffle is a real on and off in YouTube's queue, and the button follows it however it was turned on.
// The note sits beside the tabs, so it never moves the queue. A repeating song shows under the song instead.
function showShuffle() {
  if (state.shuffle) shuffleAsked = 0;
  const mix = mixPlaying(), on = mix ? mix.shuffled : state.shuffle || performance.now() < shuffleAsked;
  all('[data-shuffle]').forEach((b) => {
    if (b.hasAttribute('aria-pressed') && b.classList.contains('active') !== on) Motion.pop(b.querySelector('svg'));
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
    nameButton(b, on ? 'Shuffle: on' : 'Shuffle: off');
  });
  const looping = !mix && state.repeat === 'ALL';
  $('tabNote').textContent = on && looping ? 'Shuffled, repeating queue' : on ? 'Shuffled' : looping ? 'Repeating queue' : '';
}

// YouTube's own "shuffle this playlist" request. A slow line can take a while to answer, so the button
// lights at once and goes out again if the answer never comes.
function shufflePlaylist(playlistId) {
  send('play', 0, JSON.stringify({ watchPlaylistEndpoint: { playlistId, params: 'wAEB8gECKAE%3D' } }));
  shuffleAsked = performance.now() + 8000;
  showShuffle();
}

let queueDragging = null, queueWaiting = null, queueShownId = '';
// YouTube's Autoplay: whether it's on, whether this queue has it at all, and the songs it would add.
let autoNow = { on: true, shown: false, items: [] };

function applyQueue(items, autoplay = autoNow) {
  // A drag in progress keeps its rows, and so does a song on its way to its place in Spotify's queue; the newest list
  // follows when it ends.
  if (queueDragging || spotifyPlacing) { queueWaiting = { items, autoplay }; return; }
  queueNow = items;
  autoNow = autoplay || { on: true, shown: false, items: [] };
  artistLineKey = '';
  // Up next starts at the current song: what already played is left out.
  const at = Math.max(0, items.findIndex((t) => t.selected));
  Motion.list(queueShown, () => drawQueue(items, at));
  prepareNextCover();
  tellUpcomingSong();
  if (typeof Crate !== 'undefined') Crate.render();
}
// A playlist telnes plays itself, while it plays ("On repeat" or a mixed one: mixes.js). The page plays one song at a
// time for it, so the page's own queue (that song's album, or its radio) says nothing about what comes next.
const mixPlaying = () => (typeof Mixes !== 'undefined' ? Mixes.running : null);
// (It began, went on, changed or ended.)
function redrawQueue() {
  if (queueDragging || spotifyPlacing) queueWaiting = queueWaiting || { items: queueNow, autoplay: autoNow }; else applyQueue(queueNow);
}
// (Its rows from top to bottom, for the ones that change places.)
const queueShown = () => [...$('queueRows').children, $('autoplayRow'), ...$('autoRows').children];
function drawQueue(items, at) {
  const mix = mixPlaying();
  if (mix) {
    $('queueRows').replaceChildren(...mix.songs.slice(mix.at).map((e, i) => mixQueueRow(e, mix.at + i, mix.at)));
    $('autoplayRow').hidden = true;
    $('autoRows').replaceChildren();
    const now = 'mix ' + mix.id + ' ' + mix.at;
    if (now !== queueShownId) { queueShownId = now; $('queue').scrollTop = 0; }
    return;
  }
  $('queueRows').replaceChildren(...items.slice(at).map((t) => queueRow(t, at)));
  // Only the rows are rebuilt, so the switch keeps its focus.
  $('autoplayRow').hidden = !autoNow.shown;
  $('autoplayOn').checked = !!autoNow.on;
  $('autoRows').replaceChildren(...(autoNow.shown && autoNow.on ? autoNow.items : []).map(autoRow));
  // Only a new song returns to the top, so editing the list keeps your place in it.
  const nowId = items[at] ? items[at].id : '';
  if (nowId !== queueShownId) { queueShownId = nowId; $('queue').scrollTop = 0; }
}

async function queueAct(query, failure, success) {
  const r = await act(query);
  if (r.ok) { if (success) toast(success); return; }
  toast(failure);
  // (The row was moved or taken out at once. The queue is as it was, so the player doesn't send it again: it's
  // drawn as the player last told it.)
  if (queueDragging) queueWaiting = queueWaiting || { items: queueNow, autoplay: autoNow };
  else applyQueue(queueNow);
}

// What a row is known by when the queue is drawn again: the song. (A Spotify row's id is only its place.)
const queueKey = (t) => (t.spotify ? t.title + '|' + t.artist : t.id);
function queueRow(t, at) {
  // (A Spotify row's id is only its place in Spotify's queue, so the song menus, which act on YouTube, don't get it.)
  const item = { id: t.spotify ? '' : t.id, title: songName(t.title, t.artist), subtitle: artistName(t.artist), time: t.time, art: t.art, explicit: t.explicit, ...latinLinks(t) };
  const wrap = make('div', 'queuerow');
  wrap.moveKey = queueKey(t);
  wrap.place = wrap.was = t.index; // (`was`: as the list says; `place`: also after changes the list doesn't show yet)
  // Spotify's queue is read from its page, which also carries out what's changed here.
  if (t.spotify) {
    const own = songRow(item, () => { if (!t.selected) send('jump', t.index, t.id); }, t.selected ? { current: true } : {});
    wrap.append(own);
    if (t.selected) { own.classList.add('current'); Vis.markRow(own, true); return wrap; }
    if (spotifyChanges.some((c) => !isSpotifyMove(c) && c.id === t.id)) wrap.hidden = true; // (waiting its turn to be taken out)
    const remove = () => { takeRowOut(wrap); changeSpotifyQueue({ index: wrap.place, id: spotifyPlace(t.id, wrap.place) }); };
    own.addEventListener('contextmenu', (e) => { e.preventDefault(); SongMenu.open(e.clientX, e.clientY, [{ label: 'Remove from queue', danger: true, run: remove }]); });
    wrap.append(rowAction('Remove from queue', CLOSE_ICON, remove));
    movable(wrap, item, t, (next, last) => {
      const by = next || last, titled = queueNow.find((q) => q.index === by.was);
      changeSpotifyQueue({ index: wrap.place, id: spotifyPlace(t.id, wrap.place), at: by.place, atId: spotifyPlace(titled ? titled.id : '', by.place), below: !next });
    });
    return wrap;
  }
  const row = songRow(item, () => send('jump', t.index, t.id), t.selected ? { current: true } : {
    top: [
      { label: 'Play next', run: () => queueAct({ kind: 'queueMove', index: t.index, videoId: t.id, to: t.index > at ? at + 1 : at }, 'Could not move this song.', `Playing next: ${item.title}`) },
    ],
    end: [{ label: 'Remove from queue', danger: true, run: () => removeFromQueue(t, wrap) }],
  });
  wrap.append(row);
  if (t.selected) { row.classList.add('current'); Vis.markRow(row, true); return wrap; }
  wrap.append(rowAction('Remove from queue', CLOSE_ICON, () => removeFromQueue(t, wrap)));
  movable(wrap, item, t, (next, last) => {
    const from = t.index, slot = next ? next.place : (last ? last.place : from) + 1, to = from < slot ? slot - 1 : slot;
    if (to !== from) queueAct({ kind: 'queueMove', index: from, videoId: t.id, to }, 'Could not move this song.');
  });
  return wrap;
}
// A song of the playlist telnes plays itself, in place `i` of it. What's changed here is only the order it plays in now.
function mixQueueRow(e, i, at) {
  const sp = e.src === 'sp', selected = i === at;
  const item = { id: sp ? '' : e.id, title: songName(e.title, e.artist), subtitle: artistName(e.artist), time: e.dur ? fmt(e.dur) : '', art: e.art };
  const wrap = make('div', 'queuerow');
  wrap.moveKey = [e.src, e.id || e.album, e.title].join('|');
  wrap.place = wrap.was = i;
  const remove = () => { takeRowOut(wrap); Mixes.takeOut(i); };
  const first = { label: 'Play next', run: () => Mixes.move(i, at + 1) }, last = { label: 'Remove from queue', danger: true, run: remove };
  const row = songRow(item, () => { if (!selected) Mixes.jumpTo(i); }, selected ? { current: true } : { top: [first], end: [last] });
  if (sp) {
    // (Its menu without adding it to the queue: it's there.)
    const own = (end) => spotifySongEntries({ id: `sp:${e.album}:${e.title}`, track: e.track || '', title: e.title, artist: e.artist, dur: e.dur, art: e.art }, end).filter((x) => !/^(Play next|Add to queue)$/.test(x.label));
    attachEntries(row, () => (selected ? own([]) : [first, ...own([last])]));
  }
  wrap.append(row);
  if (selected) { row.classList.add('current'); Vis.markRow(row, true); return wrap; }
  wrap.append(rowAction('Remove from queue', CLOSE_ICON, remove));
  movable(wrap, item, e, (below, end) => {
    const slot = below ? below.was : (end ? end.was : i) + 1;
    Mixes.move(i, i < slot ? slot - 1 : slot);
  });
  return wrap;
}
// A row that can be dragged to another place in Up next. `move` is told the rows it was let go between: the one below it
// (none at the end) and the last one.
function movable(wrap, item, t, move) {
  wrap.classList.add('movable');
  const inQueue = (at) => !!at && $('queue').contains(at);
  Drag.from(wrap, {
    card: { title: item.title, sub: item.subtitle, art: t.art, id: item.id },
    scroller: $('queue'),
    begin({ y0 }) {
      // (The song playing stays on top.)
      const rows = [...$('queueRows').children], first = rows.findIndex((r) => r.classList.contains('movable'));
      queueDragging = { t, wrap, from: rows.indexOf(wrap), hold: y0 - wrap.getBoundingClientRect().top, rows: Motion.drag(wrap, first) };
      wrap.classList.add('dragging');
    },
    // The others make room for it. Out of the queue, they go back.
    over(at, y) { if (inQueue(at)) queueDragging.rows.over(y - queueDragging.hold); else queueDragging.rows.home(); },
    drop(at) {
      if (!inQueue(at)) return;
      const { rows: { to, others }, from } = queueDragging;
      endQueueDrag(true);
      if (to !== from) move(others[to], others.at(-1));
    },
    end() { endQueueDrag(); },
  });
}

// A song Autoplay would add. Pressing it plays it, and YouTube moves it into the queue.
function autoRow(t) {
  const item = { id: t.id, title: songName(t.title, t.artist), subtitle: latinName(t.artist), time: t.time, art: t.art, explicit: t.explicit, ...latinLinks(t) };
  const wrap = make('div', 'queuerow');
  wrap.moveKey = queueKey(t);
  wrap.append(songRow(item, () => send('jumpAuto', t.index, t.id), {}));
  return wrap;
}

$('autoplayOn').addEventListener('change', () => {
  autoNow = { ...autoNow, on: $('autoplayOn').checked };
  if (!autoNow.on) $('autoRows').replaceChildren();
  send('autoplay', autoNow.on ? 1 : 0);
});

function endQueueDrag(keep = false) {
  if (!queueDragging) return; // (dropped already)
  const { wrap, rows } = queueDragging;
  queueDragging = null;
  wrap.classList.remove('dragging');
  rows.done(queueShown, keep);
  if (queueWaiting && !spotifyPlacing) { const w = queueWaiting; queueWaiting = null; applyQueue(w.items, w.autoplay); }
}

function takeRowOut(wrap) {
  const gone = Motion.leaving(wrap);
  Motion.list(queueShown, () => wrap.remove());
  gone();
}
function removeFromQueue(t, wrap) {
  takeRowOut(wrap);
  queueAct({ kind: 'queueRemove', index: t.index, videoId: t.id }, 'Could not remove this song.');
}

// Spotify's queue: its page makes the change, in its own queue panel (removeQueued and moveQueued in spotify-bridge.js).
// { index, id } is taken out; with { at, atId, below } too it's moved above (or below) that song. One at a time: each
// changes the places of others, so those waiting, and the rows here, are counted anew after it.
const SPOTIFY_CHANGE_LIMIT_MS = 20000;
let spotifyChanges = [], spotifyChangeTimer = 0; // the first is being made
const spotifyPlace = (id, index) => id.replace(/^spq:\d+:/, `spq:${index}:`);
const isSpotifyMove = (c) => !!c.atId;
// Where the song in place `i` stands after the change `c`.
function placeAfter(c, i) {
  if (!isSpotifyMove(c)) return i > c.index ? i - 1 : i;
  const slot = c.below ? c.at + 1 : c.at, to = slot > c.index ? slot - 1 : slot;
  if (i === c.index) return to;
  return i > c.index && i <= to ? i - 1 : i < c.index && i >= to ? i + 1 : i;
}
function changeSpotifyQueue(change) {
  if (!isSpotifyMove(change) && spotifyChanges.some((c) => !isSpotifyMove(c) && c.id === change.id)) return Promise.resolve(false);
  return new Promise((done) => {
    spotifyChanges.push({ ...change, done }); // (true when it's made)
    if (spotifyChanges.length === 1) askSpotifyChange();
  });
}
function askSpotifyChange() {
  clearTimeout(spotifyChangeTimer);
  if (!spotifyChanges.length) return;
  const { done, ...c } = spotifyChanges[0];
  spotifyChangeTimer = setTimeout(() => spotifyQueueChanged(false, 'noAnswer'), SPOTIFY_CHANGE_LIMIT_MS);
  send(isSpotifyMove(c) ? 'spotifyMoveQueued' : 'spotifyUnqueue', 0, JSON.stringify(c));
}
function spotifyQueueChanged(ok, why) {
  const made = spotifyChanges.shift();
  if (!made) return;
  if (ok) { // (the queue comes again from the page, as it is now)
    const moved = (i, id) => { const to = placeAfter(made, i); return [to, spotifyPlace(id, to)]; };
    for (const c of spotifyChanges) {
      [c.index, c.id] = moved(c.index, c.id);
      if (isSpotifyMove(c)) [c.at, c.atId] = moved(c.at, c.atId);
    }
    for (const row of $('queueRows').children) if (row.place !== undefined) row.place = placeAfter(made, row.place);
    made.done(true);
    askSpotifyChange();
    return;
  }
  clearTimeout(spotifyChangeTimer);
  const dropped = [made, ...spotifyChanges];
  spotifyChanges = [];
  toast(why === 'elsewhere' ? 'Spotify is playing on another device, so its queue can\'t be changed here.' : isSpotifyMove(made) ? 'Could not move this song.' : 'Could not remove this song.');
  dropped.forEach((c) => c.done(false));
  if (queueDragging || spotifyPlacing) queueWaiting = queueWaiting || { items: queueNow, autoplay: autoNow }; else applyQueue(queueNow);
}

// A song from Search let go at a place in Spotify's queue. Spotify adds it after the ones added before it, so it goes
// from there to its place: above `before` ({ index, id }, as Up next showed it), or to the end. The rows here wait.
const SPOTIFY_ADDED_MS = 5000;
let spotifyPlacing = null;
async function placeInSpotifyQueue(before, had) {
  const list = () => (queueWaiting ? queueWaiting.items : queueNow), added = () => list().filter((t) => t.queued);
  for (let t = 0; t < SPOTIFY_ADDED_MS && added().length <= had; t += 100) await new Promise((r) => setTimeout(r, 100));
  const song = added().at(-1);
  if (!song || added().length <= had) return false; // (it's in the queue, but not to be seen: it stays where Spotify put it)
  // (The song it goes above, wherever it is by now: the queue may have moved on.)
  const now = before.index >= song.index ? before.index + 1 : before.index, far = (t) => Math.abs(t.index - now);
  const at = before.index < 0 ? list().at(-1) : list().filter((t) => t !== song && spotifyPlace(t.id, 0) === spotifyPlace(before.id, 0)).sort((a, b) => far(a) - far(b))[0];
  if (!at || at === song || (before.index >= 0 && at.index === song.index + 1)) return !!at; // (it's there already, or that song is gone)
  return changeSpotifyQueue({ index: song.index, id: song.id, at: at.index, atId: at.id, below: before.index < 0 });
}

// Position reports can arrive slowly while hidden, so the display keeps counting between them.
// The time and the sliders' values change once a second, so they're set only when the second changes.
// (The seek bars are drawn by seekbar.js, which moves them smoothly in between, except during a game.)
let tickShown = '';
function tick() {
  const pos = state.playing ? state.pos + (performance.now() - state.at) / 1000 : state.pos;
  const shown = state.dur ? Math.min(pos, state.dur) : pos;
  const key = [Math.floor(shown), state.dur, state.seeking].join('|');
  if (key !== tickShown) {
    tickShown = key;
    all('[data-seek]').forEach((e) => { if (!state.seeking) e.value = Math.floor(shown); });
    all('[data-pos]').forEach((e) => { e.textContent = fmt(shown); });
  }
  // Just after the next second starts, and at least 5 times a second to catch a seek or a pause.
  setTimeout(tick, state.playing ? Math.max(16, Math.min(200, (1 - (shown % 1)) * 1000 + 8)) : 200);
}

// ---------- screens ----------
let current = 'home', homeLoaded = false;

// Screens left behind, newest last, for Esc and the Back button. An album, playlist or artist keeps its item to reopen it.
const MAX_VISITED = 30;
let visited = [], detailItem = null, artistItem = null;
const openItemOf = (view) => (view === 'detail' ? detailItem : view === 'artist' ? artistItem : null);

function rememberScreen() {
  visited.push({ view: current, item: openItemOf(current), scroll: $('view-' + current).scrollTop });
  if (visited.length > MAX_VISITED) visited.shift();
}

function showView(name) {
  if (name !== current) rememberScreen();
  switchView(name);
}

function goBack() {
  let last = visited.pop();
  // Forgetting a deleted playlist can leave the screen we're already on next in line.
  while (last && last.view === current && !last.item) last = visited.pop();
  if (!last) return;
  // These screens still hold the last one opened, so only a different one is fetched again.
  if (last.view === 'detail' && last.item !== detailItem) { fillDetail(last.item, last.scroll); return; }
  if (last.view === 'artist' && last.item !== artistItem) { fillArtist(last.item, last.scroll); return; }
  // (Its cover flies back to the tile it came from, if that's still in sight there.)
  const came = last.cover && last.cover.opened === itemKey(openItemOf(current)) ? last.cover : null;
  const from = came && Motion.snapshot($(current + 'Art'));
  if (last.view === 'library') Playlists.comingBack();
  switchView(last.view);
  $('view-' + last.view).scrollTop = last.scroll;
  if (from) Motion.connect(from, Motion.findCover(came.bar ? $('railLists') : $('view-' + last.view), came));
}

function switchView(name) {
  const moved = name !== current;
  current = name;
  send('log', 0, 'view ' + name);
  all('.view').forEach((v) => v.classList.toggle('off', v.id !== 'view-' + name));
  // (Now playing has its own heart, so the bar's steps aside: one heart on screen.)
  document.body.classList.toggle('onplaying', name === 'playing');
  if (moved) Motion.screen($('view-' + name)); else Motion.settle();
  all('[data-view]').forEach((b) => b.classList.toggle('on', b.dataset.view === name));
  // The menu button lights up for the screens only the menu leads to.
  $('navButton').classList.toggle('on', name === 'stats' || name === 'settings' || name === 'downloads');
  Playlists.markBar();
  // The box stays on screen everywhere, and coming back to the window shouldn't reopen Search.
  if (name !== 'search' && document.activeElement === $('q')) $('q').blur();
  const barBack = $('bar').hidden && name !== 'playing';
  $('bar').hidden = name === 'playing';
  if (barBack) Motion.rise($('bar'));
  refreshAmbient();
  if (name === 'library') {
    if (!libraryLoaded) loadLibrary();
    Playlists.shown();
    refreshHomeSpotify();
  }
  if (name === 'home') {
    if (Date.now() - lazyAt > HOME_STALE) { lazyRows.clear(); lazyAt = Date.now(); }
    renderHomeLocal();
    setTimeout(refreshHomeSpotify, 1500);
  }
  if (name === 'settings') { showHiddenStatus(); MainList.showSetting(); }
  if (name === 'stats') Stats.render();
  if (typeof Wrapped !== 'undefined') Wrapped.shown(name);
  if (name === 'downloads') Downloads.render();
  if (typeof Search !== 'undefined') Search.viewChanged(name); // (not yet there while telnes starts)
  Vis.refresh();
}

// ---------- music data ----------
let lastQuery = '';
let nextRequest = 1;
const pending = new Map();

// While a page is fetched: faint rows, or faint covers where covers will come.
function skeletonRows(n = 8) {
  const list = make('div', 'skelrows');
  list.setAttribute('aria-busy', 'true');
  list.setAttribute('aria-label', 'Loading…');
  for (let i = 0; i < n; i++) {
    const r = make('div', 'skelcard skelrow'), t = make('div', 'skeltxt');
    t.append(make('i', 'skelln'), make('i', 'skelln short'));
    r.append(make('i', 'skelthumb'), t);
    list.append(r);
  }
  return list;
}
function skeletonCards(n = 10) {
  const grid = make('div', 'grid');
  grid.setAttribute('aria-busy', 'true');
  grid.setAttribute('aria-label', 'Loading…');
  for (let i = 0; i < n; i++) {
    const c = make('div', 'skelcard');
    c.append(make('i', 'skelart'), make('i', 'skelln'), make('i', 'skelln short'));
    grid.append(c);
  }
  return grid;
}
// A page that didn't come: why, and what to do. (Offline, it's fetched by itself once there's internet again.)
const LOAD_WAIT_MS = 25000;
let whenBack = null;
function showLoadFailed(target, isOffline, retry) {
  const req = target.dataset.req;
  whenBack = isOffline ? () => { if (target.dataset.req === req) retry(); } : null;
  target.replaceChildren(isOffline
    ? emptyState('You\'re offline', 'This page shows up when you\'re back. Your downloads still play.', current === 'downloads' ? null : { label: 'Open Downloads', run: () => showView('downloads') })
    : emptyState('This page didn\'t load', 'YouTube Music didn\'t answer.', { label: 'Try again', run: retry }));
}

function load(query, target, after, options = {}) {
  const reqId = nextRequest++;
  const path = query.kind === 'search' ? '/search' : '/browse';
  target.dataset.req = reqId;
  const key = Lists.keyOf(query), kept = key && Lists.get(key);
  if (kept) {
    // Kept ready: it shows at once, then it's checked, and only redrawn if something changed.
    pending.set(reqId, { target, after, options, path });
    applyData({ ...kept, reqId, ok: true });
    Lists.refresh(key, query, {
      first: true,
      listener: (fresh, changed) => {
        if (!changed || target.dataset.req !== String(reqId)) return;
        const view = target.closest('.view'), inside = target.scrollTop;
        pending.set(reqId, { target, after, options: { ...options, scrollTo: view ? view.scrollTop : 0 }, path });
        applyData({ ...fresh, reqId, ok: true });
        target.scrollTop = inside;
      },
    });
    return;
  }
  if (!options.take && !options.home) target.replaceChildren(options.cards ? skeletonCards() : skeletonRows());
  const retry = () => load(query, target, after, options);
  pending.set(reqId, { target, after, options, path, retry });
  // (No answer at all: said so, instead of waiting for ever.)
  if (!options.take && !options.home) setTimeout(() => {
    if (!pending.has(reqId) || target.dataset.req !== String(reqId)) return;
    pending.delete(reqId);
    showLoadFailed(target, offline, retry);
  }, LOAD_WAIT_MS);
  send('fetch', 0, JSON.stringify({ ...query, reqId }));
  if (key) Lists.refresh(key, query);
}

function applyData(m) {
  if (m.offline) setOffline(true);
  else if (m.ok && m.at === undefined) setOffline(false);
  const req = pending.get(m.reqId);
  if (!req) return;
  pending.delete(m.reqId);
  if (req.onAnswer) { req.onAnswer(m); return; }
  // Going back quickly can leave an older answer arriving after the screen moved on.
  if (req.target.dataset.req !== String(m.reqId)) return;
  if (req.options.take) { req.options.take(m); return; } // (the asker draws it: the Playlists page)
  if (!m.ok && req.options.home) { req.target.replaceChildren(); homeYtFailed(m); return; } // (Home's rows stay away until it's asked again)
  if (!m.ok) {
    showLoadFailed(req.target, !!m.offline, req.retry);
    return;
  }
  req.options.editable = !!m.editable;
  if (m.header && !req.options.art) req.options.art = m.header.art;
  if (!m.shelves.length && !req.options.home) req.target.replaceChildren(req.options.empty ? emptyState(...req.options.empty) : emptyState('Nothing here yet'));
  else if (req.options.home) renderHome(m.shelves, req);
  else req.target.replaceChildren(...m.shelves.map((s) => renderShelf(s, req.options, req.path)));
  if (req.after) req.after(m.shelves, !!m.editable, m.header, m.listDownload);
  if (req.options.scrollTo) req.target.closest('.view').scrollTop = req.options.scrollTo;
  if (req.options.scrollTo === undefined) Motion.reveal(req.target);
}

// Long lists arrive in batches: the next one is fetched as the end of the list comes into view.
function addLoadMore(list, token, path, addItems, extra = {}) {
  if (!token) return;
  const marker = make('p', 'note morenote', 'Loading more…');
  list.after(marker);
  // (Also asked for at once by a sorted playlist, which needs the whole of it: playsort.js.)
  const fetchRest = () => {
    if (list.loadRest !== fetchRest) return;
    list.loadRest = null;
    observer.disconnect();
    const reqId = nextRequest++;
    pending.set(reqId, {
      onAnswer: (m) => {
        marker.remove();
        if (!m.ok) {
          const again = make('button', 'textbtn', 'The rest couldn\'t be loaded. Try again');
          again.type = 'button';
          again.addEventListener('click', () => { again.remove(); addLoadMore(list, token, path, addItems, extra); });
          list.after(again);
          return;
        }
        const items = m.shelves.flatMap((s) => s.items);
        addItems(items);
        addLoadMore(list, (m.shelves.find((s) => s.more) || {}).more, path, addItems, extra);
      },
    });
    send('fetch', 0, JSON.stringify({ ...extra, kind: 'more', token, path, reqId }));
  };
  const observer = new IntersectionObserver((seen) => { if (seen.some((e) => e.isIntersecting)) fetchRest(); }, { rootMargin: '600px' });
  list.loadRest = fetchRest;
  observer.observe(marker);
}

const isArtistItem = (item) => /^(UC|MPLA)/.test(browseIdOf(item));

// What a playlist's or album's page is known by: the same keys Home's entries have.
const itemKey = (item) => (!item ? '' : item.mix ? 'm:' + item.mix : item.sp ? 'sp:' + item.sp : browseIdOf(item) ? 'l:' + browseIdOf(item) : '');

function openItem(item) {
  const e = item.endpoint;
  if (e && e.browseEndpoint) { if (isArtistItem(item)) openArtist(item); else { noteRecent(item); openDetail(item); } }
  else playItem(item);
}

// (`fromSpotify`: Spotify is asked first whatever the setting says.)
function playItem(item, fromSpotify = false) {
  const e = item.play || item.endpoint;
  if (!e || e.browseEndpoint) return;
  // Without internet, a song only plays if it's downloaded, and only when asked for from its list.
  if (offline && item.id) {
    const local = Downloads.endpointFor(item.id);
    if (local) send('play', 0, JSON.stringify(local));
    else toast('You\'re offline, and this song isn\'t downloaded.');
    return;
  }
  // (A single song that's in a playlist of theirs plays from there: mainlist.js, off until a playlist is picked.)
  if (MainList.takesItem(item, () => playItem(item, fromSpotify))) return;
  if (spotifyFirst(item, e, fromSpotify)) return;
  send('play', 0, JSON.stringify(e));
}

// ---------- "Play songs from Spotify when it has them" (Settings > App) ----------
// A song clicked is looked for on Spotify (its search page, read in the background); the same song
// there (name, an artist in common, length within 3 s) plays from Spotify. Anything else, or no answer
// in time, plays it from YouTube Music as before.
let spotifyAsk = null, spotifyAskTurn = 0;
const KINDS = /^(song|single|video|ep|album|playlist|episode)$/i;
const artistOfItem = (item) => ((item.artists || []).length ? item.artists.map((a) => a.name).join(', ')
  : String(item.subtitle || '').split(/\s*[•·]\s*/).find((p) => p && !KINDS.test(p) && !/\d/.test(p)) || '');
// An album's song that YouTube Music plays as its video (Svedok Saradnik on Diskretni heroji, 2027-01-02): the song is
// meant, not the video, so Spotify is asked for it like for the album's others.
const songOfAlbum = (item) => !!item.isVideo && current === 'detail' && !!detailItem && /^MPRE/.test(browseIdOf(detailItem));
function spotifyFirst(item, e, always = false) {
  if (!(always || (stored('spotifyFirst', false) && !SpotifyRest.on)) || !$('spotifyOn').checked || offline) return false;
  const video = e.watchEndpoint && e.watchEndpoint.videoId;
  const artist = artistOfItem(item);
  if (!video || !item.title || (item.isVideo && !songOfAlbum(item)) || !artist) return false;
  // (The same song clicked again before the answer to the first click.)
  const tries = spotifyAsk && spotifyAsk.item.title === item.title ? spotifyAsk.tries + 1 : 1;
  dropStarting();
  if (typeof Mixes !== 'undefined') Mixes.onPlayAsked();
  const id = 'sf' + (++spotifyAskTurn);
  const [q, ...more] = spotifyWords(item.title, artist), there = MainList.there;
  spotifyAsk = { id, item, e, artist, dur: lengthIn(item.time) || lengthIn(item.subtitle) || 0, playing: false, more, since: performance.now(), tries, radio: SongRadio.wanted(item) };
  // (Its place on Spotify is known from the playlist it was looked for in: that very song, without a search that could come
  // up with another release of it, and sooner.)
  if (there) { playOnSpotifyFirst(spotifyAsk, there); return true; }
  spotifyAsk.timer = setTimeout(() => spotifyFallBack(id), 7000);
  send('spotifyFind', 0, JSON.stringify({ q, id }));
  return true;
}
const coreTitleWords = (t) => String(t).replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/\s+-\s+.*$/, '').trim() || String(t);
// What to look for on Spotify, one after the other until the song is found: its name, then a second name in
// brackets ("Hello Neighbor Song (Get Out)" is "Get Out" there).
const spotifyWords = (title, artist) => [coreTitleWords(title), ...secondNames(title)]
  .map((name) => `${name} ${String(artist || '').split(/\s*,\s*/)[0]}`.slice(0, 200).trim());
// (Something else was asked for: the song being looked for doesn't start after all.)
function dropSpotifyAsk() {
  if (spotifyAsk) clearTimeout(spotifyAsk.timer);
  spotifyAsk = null;
}
// `why`: Spotify's own answer, or what telnes was still waiting for. Kept in the small problem file, without the
// song's name: a song heard from Spotify for 2 s and then from YouTube Music couldn't be explained (2026-12-23).
function spotifyFallBack(id, why = 'tooSlow') {
  if (!spotifyAsk || spotifyAsk.id !== id) return;
  const { e, hit, since, tries } = spotifyAsk;
  clearTimeout(spotifyAsk.timer);
  spotifyAsk = null;
  // (Spotify plays it after all, only its answer was late or wrong: never the same song a second time from
  // YouTube Music on top of it.)
  const heard = !!hit && state.source === 'spotify' && state.playing, same = heard && coreTitle(state.title || '') === coreTitle(hit.title);
  send('uiProblem', 0, `spotify gave up: ${why} step=${hit ? 'play' : 'find'} after=${Math.round((performance.now() - since) / 100) / 10}s clicks=${tries} spotifyPlaying=${heard} sameSong=${same}`);
  if (same) return;
  if (hit) SpotifyRest.failed(why);
  send('play', 0, JSON.stringify(e));
  if (hit && SpotifyRest.on) toast(SpotifyRest.SAYS);
}
// The same song on Spotify: name, an artist in common, length within 3 s. Spotify often lists a reissue
// or a collection first ("Beat It" from "Thriller 25 Super Deluxe Edition" before "Thriller", 2026-12-04),
// which has another cover and no animated one, so the song's own album wins when it's there.
const albumWords = (t) => String(t || '').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const albumOfItem = (item) => (item.album && item.album.name)
  || (current === 'detail' && detailItem && /^MPRE/.test(browseIdOf(detailItem)) ? detailItem.title : '');
function spotifyHit(found, item, artist, dur) {
  return spotifyHits(found, item, artist, dur)[0];
}
// A recording from a concert, by its title or album ("Song (Live)", "Song - Live at ...", "Live from ...").
const isLiveOne = (title, album) => /[([][^)\]]*\blive\b|\s[-–—]\s+(?:.*\s)?live\b/i.test(title || '')
  || /^live$|\blive (?:at|from)\b|^live (?:in|on)\b|[([:–—-]\s*live\b|\bunplugged\b|\bin concert\b/i.test(album || '');
// What a title says beside the name itself (in brackets, after " - "), and the words there that make it
// another recording.
const besideName = (t) => [...String(t || '').matchAll(/[([]([^)\]]*)[)\]]|\s[-–—]\s+(.*)$/g)].map((m) => m[1] || m[2] || '').join(' ');
const RECORDING = /\b(remix(?:es|ed)?|acoustic|instrumental|karaoke|slowed|sped|speed|nightcore|reverb|unplugged|demo|cover|extended|(?:anime|tv) size)\b/gi;
const recordingWords = (t) => (besideName(t).match(RECORDING) || []).map((w) => w.toLowerCase().replace(/^remix.*/, 'remix').replace('speed', 'sped'));
// Another name the song has, in brackets: not a guest, what it's from, or which recording it is.
const NOT_A_NAME = /^(?:feat|ft|featuring|with|w|from|by|prod|produced|inspired|theme)\b|\b(?:live|version|edit|mix|video|audio|visuali[sz]er|lyrics?|remaster(?:ed)?|soundtrack|ost|part|pt|vol|bonus|explicit|clean|mono|stereo)\b/i;
const secondNames = (t) => [...String(t || '').matchAll(/[([]([^)\]]*)[)\]]/g)].map((m) => m[1].trim())
  .filter((n) => foldName(n).length > 2 && titleWords(n).length && !NOT_A_NAME.test(n) && !n.match(RECORDING)).slice(0, 2);
// (Uploads named that way often have something spoken or shown before or after the song: Hello Neighbor Song
// is 4:22, Get Out on Spotify 4:03.)
const SECOND_NAME_LONGER = 30;
// The whole title's words, without the guests and what says nothing about which recording it is.
const PLAIN_WORD = /^(?:official|video|audio|lyrics?|lyric|music|remaster(?:ed)?|version|single|album|hd|hq|\d{4})$/;
const titleWords = (t) => String(t || '').replace(TITLE_GUEST, ' ').normalize('NFKD').toLowerCase().replace(/[’'`]/g, '').replace(/\p{M}/gu, '')
  .split(/[^\p{L}\p{N}]+/u).filter((w) => w && !PLAIN_WORD.test(w));
const titleApart = (a, b) => { const x = new Set(titleWords(a)), y = new Set(titleWords(b)); return [...x].filter((w) => !y.has(w)).length + [...y].filter((w) => !x.has(w)).length; };
// Is someone who sings in this song missing from the one found? (Of a song with one artist named, only a guest in its title counts.)
function singerMissing(artist, title, x) {
  const known = foldName(x.artists.join(' ') + ' ' + x.title);
  const named = [...String(title).matchAll(TITLE_GUEST)].map((m) => m[1] || m[2] || m[3]);
  if (artistsOf(artist).length > 1) named.push(artist);
  return named.join(' ').normalize('NFC').split(/[^\p{L}\p{N}]+/u).map(foldName).some((w) => w.length > 1 && !JOINING.test(w) && !known.includes(w));
}
// Every release of the song Spotify showed, the best match first: the song's own album, then the one whose
// whole title is nearest, then as Spotify lists them. "(When You Gonna) Give It Up to Me [Radio Version]" with
// Keyshia Cole played "Give It Up to Me" without her, from another album (2026-12-23): with what's in brackets
// left out they have the same name. Without a length to go by, a song missing one of the singers, or that
// isn't the recording asked for (a remix, a live one), isn't taken at all.
// Never a concert recording for a song that isn't one. And a guest only Spotify names is let through when
// a single artist is all that's said of the song and Spotify has it no other way: "Got 2 Luv U" by "Sean
// Paul" is "Got 2 Luv U (feat. Alexis Jordan)" there, and "Live at The Palm Room" played (2026-12-23). With several
// artists said, too, when all of them are there and the title names the guest: "Can't Hold Us" by "Macklemore & Ryan
// Lewis" is "Can't Hold Us (feat. Ray Dalton)" there, and played from YouTube Music (2026-12-26).
function spotifyHits(found, item, artist, dur) {
  const core = coreTitle(item.title), mine = artistsOf(artist), live = isLiveOne(item.title, albumOfItem(item));
  const asked = recordingWords(item.title);
  const second = secondNames(item.title).map(coreTitle), bySecond = (x) => coreTitle(x.title) !== core;
  const named = (found || []).filter((x) => (!bySecond(x) || second.includes(coreTitle(x.title)))
    && artistsOf(x.artists.join(', ')).some((n) => mine.includes(n))
    && (live || !isLiveOne(x.title, x.albumName)) && ((dur && x.dur) || !live || isLiveOne(x.title, x.albumName))
    && recordingWords(x.title).every((w) => asked.includes(w)) && ((dur && x.dur) || asked.every((w) => recordingWords(x.title).includes(w)))
    && (!dur || !x.dur || Math.abs(x.dur - dur) <= 3 || (bySecond(x) && dur > x.dur && dur - x.dur <= SECOND_NAME_LONGER)));
  const alone = named.filter((x) => !hasOtherGuest({ artist, title: item.title }, x.artists.join(', '), x.title));
  const allThere = (x) => { const theirs = artistsOf(x.artists.join(', ')); return mine.every((n) => theirs.includes(n)) && !!String(x.title).match(TITLE_GUEST); };
  const near = (alone.length ? alone : mine.length > 1 ? named.filter(allThere) : named)
    .map((x, i) => ({ x, i, missing: singerMissing(artist, item.title, x), apart: titleApart(item.title, x.title) }))
    .filter((c) => !c.missing || (dur && c.x.dur))
    .sort((a, b) => a.missing - b.missing || bySecond(a.x) - bySecond(b.x) || a.apart - b.apart || a.i - b.i);
  const same = near.map((c) => c.x);
  const album = albumWords(albumOfItem(item)), bare = albumWords(coreTitle(albumOfItem(item)));
  // (A radio edit's single is called as the song's own is, but for the brackets: it isn't taken for it while the song is
  // there without them, and the other way round. 2026-12-31)
  // (Never at the price of a singer: only among those as whole as the best one.)
  const cutOne = (t) => /\b(?:radio|edit)\b/i.test(besideName(t)), alike = near.filter((c) => c.missing === near[0].missing).map((c) => c.x).filter((x) => cutOne(x.title) === cutOne(item.title)), own = alike.length ? alike : same;
  const first = (album && (own.find((x) => albumWords(x.albumName) === album)
    || own.find((x) => albumWords(coreTitle(x.albumName || '')) === bare))) || own[0];
  return first ? [first, ...same.filter((x) => x !== first)] : [];
}
function onSpotifyFound(m) {
  const a = spotifyAsk;
  if (!a || a.id !== m.id || a.playing) return;
  const hit = spotifyHit(m.found, a.item, a.artist, a.dur);
  if (!hit) {
    if (m.unavailable || !a.more.length) { spotifyFallBack(a.id, m.unavailable ? 'off' : 'noMatch'); return; }
    clearTimeout(a.timer);
    const id = a.id = 'sf' + (++spotifyAskTurn);
    a.timer = setTimeout(() => spotifyFallBack(id), 7000);
    send('spotifyFind', 0, JSON.stringify({ q: a.more.shift(), id }));
    return;
  }
  playOnSpotifyFirst(a, hit);
}
function playOnSpotifyFirst(a, hit) {
  a.playing = true;
  a.hit = hit;
  clearTimeout(a.timer);
  // (Spotify's page answers by itself, at the latest after about 23 s when it's slow: its album's page, then
  // the start. Giving up sooner played the song from YouTube Music just as Spotify began.)
  // (With the song's radio tried before its album, at the latest after about 45 s; then only when both fail.)
  a.timer = setTimeout(() => spotifyFallBack(a.id), a.radio ? 50000 : 25000);
  askSpotify('spotifyPlay', SongRadio.ask({ album: hit.album, track: hit.track, title: hit.title }, a.radio));
}
// Spotify's answer to playing it: true when it was this one's.
function onSpotifyFirstPlayed(m) {
  const a = spotifyAsk;
  if (!a || !a.playing) return false;
  if (m.ok) { clearTimeout(a.timer); spotifyAsk = null; Playlists.onFromSpotify((a.e.watchEndpoint || {}).playlistId); } else spotifyFallBack(a.id, m.why || 'no');
  return true;
}

// ---------- "Play next" / "Add to queue" while Spotify plays ----------
// YouTube Music's queue would start the song there at once (nothing plays there), so the same song is
// looked for on Spotify (as above) and added to Spotify's own queue instead.
const spotifyQueueAsks = new Map();
let spotifyQueueTurn = 0;
function addToSpotifyQueue(item, next, before) {
  const artist = artistOfItem(item);
  if (!item.title || !artist) { toast(`Spotify is playing, and ${item.title || 'this'} can't be looked for there.`); return Promise.resolve(false); }
  const id = 'sq' + (++spotifyQueueTurn);
  const [q, ...more] = spotifyWords(item.title, artist);
  // (A song from Spotify itself is added by its own place there; it's searched for only when that isn't found.)
  const place = item.onSpotify && item.onSpotify.album ? item.onSpotify : null;
  const ask = { item, artist, next, dur: lengthIn(item.time) || lengthIn(item.subtitle) || 0, more, search: place ? q : '' };
  ask.timer = setTimeout(() => spotifyQueueDone(id, false, 'noAnswer'), 20000);
  spotifyQueueAsks.set(id, ask);
  toast(`Adding to Spotify's queue: ${item.title}`, true);
  if (place) send('spotifyQueue', 0, JSON.stringify({ album: place.album, track: place.track, title: place.title, id }));
  else send('spotifyFind', 0, JSON.stringify({ q, id }));
  const inQueue = new Promise((resolve) => { ask.done = resolve; }); // (true when it's in the queue)
  if (!before) return inQueue;
  const mine = spotifyPlacing = {}, had = queueNow.filter((t) => t.queued).length;
  return inQueue.then((ok) => (ok ? placeInSpotifyQueue(before, had).then(() => true) : false)).finally(() => {
    if (spotifyPlacing !== mine) return;
    spotifyPlacing = null;
    if (queueWaiting && !queueDragging) { const w = queueWaiting; queueWaiting = null; applyQueue(w.items, w.autoplay); }
  });
}
// True when the answer was for one of these.
function onSpotifyQueueFound(m) {
  const a = spotifyQueueAsks.get(m.id);
  if (!a) return false;
  const hit = spotifyHit(m.found, a.item, a.artist, a.dur);
  if (!hit && !m.unavailable && a.more.length) send('spotifyFind', 0, JSON.stringify({ q: a.more.shift(), id: m.id }));
  else if (!hit) spotifyQueueDone(m.id, false, 'notOnSpotify');
  else send('spotifyQueue', 0, JSON.stringify({ album: hit.album, track: hit.track, title: hit.title, id: m.id }));
  return true;
}
function spotifyQueueDone(id, ok, why) {
  const a = spotifyQueueAsks.get(id);
  if (!a) return;
  if (!ok && why === 'notFound' && a.search) { const q = a.search; a.search = ''; send('spotifyFind', 0, JSON.stringify({ q, id })); return; }
  clearTimeout(a.timer);
  spotifyQueueAsks.delete(id);
  a.done(ok);
  const title = a.item.title;
  toast(ok ? `Added to Spotify's queue: ${title}`
    : why === 'notOnSpotify' ? `Spotify doesn't have ${title}, so it can't go in its queue.`
    : why === 'elsewhere' ? `Spotify is playing on another device, so ${title} wasn't added.`
    : `Could not add ${title} to Spotify's queue. Try again in a moment.`);
}

// ---------- no internet ----------
const OFFLINE_CHECK_MS = 30000;
let offline = false, offlineTimer = 0, offlineShown = false;

// Home has nothing to show without internet, so downloads open instead, once.
function showDownloadsIfOffline() {
  if (!offline || offlineShown || current !== 'home' || !Downloads.hasAny()) return;
  offlineShown = true;
  showView('downloads');
}

function setOffline(on) {
  if (on === offline) return;
  offline = on;
  offlineShown = false;
  $('offlinePill').hidden = !on;
  renderHomeLocal(); // (the playlist tiles say when there are none because it's offline)
  SpLists.render();
  SpPage.refresh();
  if (!on) {
    const again = whenBack;
    whenBack = null;
    if (again) again();
    if (current === 'library') refreshHomeSpotify();
  }
  clearInterval(offlineTimer);
  if (on) {
    showDownloadsIfOffline();
    offlineTimer = setInterval(async () => {
      const m = await Lists.ask({ kind: 'home' });
      if (m.ok) { setOffline(false); if (homeYt.listen) loadHome(); }
    }, OFFLINE_CHECK_MS);
  } else if (homeLoaded) {
    // (Whatever answered first noticed it, a search say, so Home and the playlists that never came are asked for here.
    // Later, not at once: it may be Home's own answer that is just being drawn.)
    setTimeout(() => { if (offline) return; if (!homeYt.listen) loadHome(); loadRailLists(); }, 0);
  }
}
$('offlinePill').addEventListener('click', () => showView('downloads'));

function songRow(item, onClick, menuOptions) {
  const row = make('button', 'row');
  row.type = 'button';
  row.addEventListener('click', onClick);
  attachMenu(row, item, menuOptions);
  if (item.id) { row.dataset.dl = item.id; Downloads.markRow(row); }
  const img = make('img', 'thumb');
  img.alt = '';
  img.loading = 'lazy';
  setItemCover(img, item, 180);
  const txt = make('span', 'txt');
  const sub = make('span', 't2');
  fillLinked(sub, item.subtitle || '', item);
  txt.append(make('span', 't1', item.title), sub);
  row.append(img, txt);
  if (item.time) row.append(make('span', 't2', item.time));
  return row;
}

function card(item, menuOptions) {
  const b = make('button', 'card');
  b.type = 'button';
  b.addEventListener('click', () => openItem(item));
  attachMenu(b, item, menuOptions);
  const img = make('img', 'cardart');
  img.alt = '';
  img.loading = 'lazy';
  setItemCover(img, item, 480);
  if (isArtistItem(item)) img.classList.add('round');
  const txt = make('span', 'txt');
  const sub = make('span', 't2');
  fillLinked(sub, item.subtitle || '', item);
  txt.append(make('span', 't1', item.title), sub);
  b.append(img, txt);
  return b;
}

// One song in an album or playlist: number, cover, title, artist, album, length.
// Albums sometimes list a song only as its music video: playing it shows the album's cover, not the
// video's still (remembered as the album's songs are listed).
const albumCoverOfVideo = new Map();
// A music video playing: the words to search its songs by (its name without "(Official Video)" and the
// like, and without the artist where the name starts with them, "Tame Impala - Let It Happen").
function songsQueryFor(s) {
  let name = String(s.title || '');
  const dash = name.indexOf(' - ');
  if (dash > 0 && artistsOf(name.slice(0, dash)).some((a) => artistsOf(s.artist).includes(a))) name = name.slice(dash + 3);
  name = name.replace(/\s*[([][^)\]]*[)\]]/g, '').trim() || String(s.title || '');
  const by = String(s.artist || '').split(/\s*,\s*/)[0];
  return (name + ' ' + by).trim();
}
function searchSongsFor(s) {
  Search.run(songsQueryFor(s), { filter: 'songs' });
}

function trackRow(item, number, fallbackArt, options) {
  if (item.isVideo && item.id && fallbackArt && options && options.noThumbs && albumCoverOfVideo.size < 2000) albumCoverOfVideo.set(item.id, fallbackArt);
  const row = make('button', 'track');
  row.type = 'button';
  row.dataset.id = item.id || '';
  if (item.id) { row.dataset.dl = item.id; Downloads.markRow(row); }
  if (item.id && item.id === state.id) row.classList.add('current');
  row.addEventListener('click', () => openItem(item));
  // An album's songs all share its cover, already shown big above them, so they go without.
  const img = options && options.noThumbs ? null : make('img', 'thumb small');
  if (img) {
    img.alt = '';
    img.loading = 'lazy';
    setCover(img, safeArt(item.art) || fallbackArt, 140);
  } else row.classList.add('nothumb');
  // YouTube runs these together: "Song • Artist • Album • 3:21 • 56M plays". Each gets its own column.
  const parts = (item.subtitle || '').split(/\s*[·•]\s*/).filter(Boolean);
  const take = (pattern) => { const i = parts.findIndex((p) => pattern.test(p)); return i < 0 ? '' : parts.splice(i, 1)[0]; };
  const length = item.time || take(/^\d+:\d\d(:\d\d)?$/);
  // A year goes in the same column as plays, so the "All" list's columns line up.
  const plays = take(/\d.*\s*(plays?|views?)$/i) || take(/^\d{4}$/);
  const type = /^(song|video|album|single|ep|artist|playlist)$/i.test(parts[0] || '') ? parts.shift() : '';
  const txt = make('span', 'txt');
  const sub = make('span', 't2'), albumCol = make('span', 't2 album');
  fillLinked(sub, [type, parts[0]].filter(Boolean).join(' · '), item);
  fillLinked(albumCol, parts.slice(1).join(' · '), { album: item.album });
  txt.append(make('span', 't1', item.title), sub);
  if (number == null) row.classList.add('nonum');
  else row.append(make('span', 'num', String(number)));
  row.append(...(img ? [img] : []), txt, albumCol);
  if (number == null) row.append(make('span', 't2 plays', plays));
  row.append(make('span', 't2 len', length));
  if (row.classList.contains('current')) Vis.markRow(row, true);
  const findText = plainWords(item.title + ' ' + (item.subtitle || '')).join(' ');
  if (!item.id) { attachMenu(row, item); row.dataset.find = findText; return row; }

  // The buttons sit beside the row rather than inside it, as a button can't hold other buttons.
  const wrap = make('div', 'trackwrap');
  wrap.dataset.find = findText;
  const askRemove = () => askConfirm({
    title: 'Remove this song?', text: `"${item.title}" will be removed from this playlist on your YouTube account.`, yes: 'Remove',
    run: () => act({ kind: 'remove', playlistId: options.playlistId, videoId: item.id, setVideoId: item.setVideoId }),
    done: () => {
      const list = wrap.parentElement, gone = Motion.leaving(wrap);
      if (list) Motion.list(() => list.children, () => wrap.remove());
      gone();
    },
  });
  const removable = options && options.editable && item.setVideoId;
  const menuOptions = removable ? { end: [{ label: 'Remove from this playlist', danger: true, run: askRemove }] } : options && options.end ? { end: options.end } : {};
  attachMenu(row, item, menuOptions);
  const actions = make('div', 'rowacts');
  actions.append(rowAction('Add to playlist', ADD_ICON, () => {
    const by = (item.artists || []).map((a) => a.name).join(', ') || item.subtitle;
    openAddDialog(item.id, item.title, by, Mixes.entryOfVideo(item.id, item.title, by, item));
  }));
  if (removable) actions.append(rowAction('Remove from this playlist', REMOVE_ICON, askRemove));
  actions.append(menuButton(item, menuOptions, () => row.click()));
  wrap.append(row, actions);
  return wrap;
}

const ADD_ICON = 'playlist-add';
const REMOVE_ICON = 'playlist-remove';
const MORE_ICON = 'more';
const CLOSE_ICON = 'close';

function rowAction(label, icon, onClick) {
  const b = make('button', 'ib');
  b.type = 'button';
  b.title = label;
  b.setAttribute('aria-label', label);
  b.append(svgIcon(icon));
  b.addEventListener('click', onClick);
  return b;
}

// ---------- changes to your YouTube account ----------
let nextAct = 1;
const pendingActs = new Map();
// (YouTube Music's page always answers, unless it was loaded again meanwhile or the PC slept: a window that asked stayed
// on "Saving…" for good. Longer than a playlist with many songs takes to change. 2026-12-24)
const ACT_LIMIT_MS = 60000;
function act(query) {
  return new Promise((resolve) => {
    const reqId = nextAct++;
    const limit = setTimeout(() => {
      send('uiProblem', 0, `youtube music never answered: ${query.kind}`);
      resolve({ ok: false, noAnswer: true }); // (one that comes later still counts for the lists kept: Lists.changed)
    }, ACT_LIMIT_MS);
    pendingActs.set(reqId, (m) => {
      clearTimeout(limit);
      if (m.ok) Lists.changed(query);
      resolve(m);
    });
    send('act', 0, JSON.stringify({ ...query, reqId }));
  });
}

// The t✓ label's check: a white tick drawn as a pen line, in an emerald box (tile or the green part).
const withKids = (e, ...kids) => { e.append(...kids); return e; };
function tsCheckBox(cls) {
  const box = make('span', cls);
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'tstick'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', 'M4.5 12.5l5 5L19.5 7');
  s.append(p); box.append(s);
  return box;
}
// The gold label by the cover. Lyrics timed on this PC (by hand or by the AI) get "telnes | sync test"
// until the person says the timing is right, then "telnes | sync". Lyrics from anywhere else get the
// t✓ label: quiet until the person checks the lyrics (looked at them and chose the best source; a score
// and notes are optional, 2026-12-10), then gold and emerald. Either opens the card.
function showLocalSync(api = lyricsApi(), wordSynced = false) {
  const e = api && api.engine;
  const dev = settings.devMode;
  const local = e && e.localSync ? e.localSync() : null;
  const shown = !!(e && e.shownSource && e.shownSource());
  // (Without developer mode the score is telnes.de's, asked for once a song: nobody else scores. Asked in
  // developer mode too, for a song's whole-timing move approved there.)
  if (shown && e.loadSiteReview) e.loadSiteReview();
  const review = e ? (dev ? (e.review ? e.review() : null) : (e.siteReview ? e.siteReview() : null)) : null;
  const mine = review && review.current ? review : null;
  const scored = !!mine; // (checked, with or without a score)
  const flag = $('tsyncFlag');
  // telnes sync stands above t✓: a song timed here shows only "telnes | sync", and its card holds the
  // score and notes too. Every other song with timed lyrics has the t✓ (quiet until it's scored); without
  // developer mode, only songs telnes.de scored have it.
  flag.hidden = !local && !(dev ? shown : scored);
  const style = settings.checkStyle === 'split' ? 'split' : 'tile';
  const kind = local ? (local.checked ? 'sync' : 'test') : scored ? 'scored-' + style : 'ghost';
  flag.classList.toggle('test', kind === 'test');
  flag.classList.toggle('scored', scored && !local);
  flag.classList.toggle('ghost', kind === 'ghost');
  flag.classList.toggle('tile', kind === 'scored-tile' || kind === 'ghost');
  flag.classList.toggle('split', kind === 'scored-split');
  if (flag.dataset.kind !== kind) {
    flag.dataset.kind = kind;
    if (kind === 'scored-tile' || kind === 'ghost') flag.replaceChildren(make('span', 'tsname tsmark', 't'), tsCheckBox('tsknob'));
    else if (kind === 'scored-split') flag.replaceChildren(withKids(make('span', 'tsgold'), make('span', 'tsname tsmark', 't')), tsCheckBox('tsgreen'));
    else flag.replaceChildren(make('span', 'tsname', 'telnes'), make('span', 'tsline'), make('span', 'tsword', kind === 'sync' ? 'sync' : 'sync test'));
  }
  // (Nothing shows on hover: the score is only on the card the label opens.)
  flag.setAttribute('aria-label', (local ? (local.checked ? 'telnes-sync' : 'telnes-sync test') : scored ? 'Checked' : 'Not checked yet')
    + (!dev ? (mine ? '. Open the check' : '') : mine ? '. Open your check' : '. Check these lyrics'));
  flag.removeAttribute('title');
  all('[data-art]').forEach((x) => { x.classList.toggle('tsync', !!local); x.classList.toggle('checked', scored && !local); x.classList.toggle('wordsync', wordSynced && !local && !scored); });
  // The open card is drawn again only when what it shows changed (the source, the timing made here, the
  // saved score): this runs on every lyrics update, and drawing it again would lose a note being typed.
  if (syncPop && syncPop.about && !wordSynced) closeSyncPop(false); // (the next song's words aren't timed)
  if (syncPop) {
    const sig = syncSig(e);
    if (syncPop.sig !== sig) { syncPop.sig = sig; fillSyncPop(); }
  }
}
// (Of a source timed so, or with long words the AI here timed so: "Long words by syllable".)
const longBySyllable = (lyrics) => !!(settings.syllables && lyrics && lyrics.items && lyrics.items.some((i) => i.words && i.words.some((w) => w.syl)));
const bySyllable = (lyrics) => !!(lyrics && lyrics.credit && lyrics.credit.timing === 'syllable') || longBySyllable(lyrics);
const syncSig = (e) => JSON.stringify(e ? [state.id, bySyllable(e.model), e.model && e.model.fit, e.handShift && e.handShift(), settings.devMode, e.shownSource && e.shownSource(), e.localSync && e.localSync(), e.review && e.review(), e.siteReview && e.siteReview(), siteSilent(e)] : null);
// telnes.de doesn't answer telnes: then "not checked" isn't known, and the cards say so.
const siteSilent = (e) => !!(e && e.siteSilent && e.siteSilent());

// ---- the score card: over the label (or the lyrics), where the person scores the lyrics shown ----
// One score out of 10 (a big number and a slider), notes as plain bullet points, the lyrics' source with
// its logo and page, and whether the song is explicit. The score shows only here, never on the label.
let syncPop = null;
function fillSyncPop(focus) {
  const ctx = syncPop, api = lyricsApi(), e = api && api.engine;
  if (!ctx || !e) return;
  const source = e.shownSource ? e.shownSource() : null;
  const local = e.localSync ? e.localSync() : null;
  const review = e.review ? e.review() : null;
  const body = $('syncPopBody');
  body.replaceChildren();
  $('syncPopHead').textContent = ctx.about ? (bySyllable(e.model) ? 'Syllable Synced' : 'Word Synced') : local ? (local.checked ? 'telnes sync' : 'telnes sync test')
    : !settings.devMode || (review && review.current) ? 'Checked' : 'Check these lyrics';
  if (!source) { body.append(make('p', 'spnote', 'No timed lyrics show for this song, so there’s nothing to check.')); return; }

  // Where the lyrics come from: the source's logo, its credit line, and its page.
  const card = api.view && api.view.creditCard ? api.view.creditCard() : null;
  const from = make('div', 'scsource');
  const logo = make('span', 'sclogo');
  if (card && card.icon) { const img = make('img'); img.alt = ''; img.src = card.icon; img.onerror = () => logo.replaceChildren(svgIcon('lyrics')); logo.append(img); }
  else logo.append(svgIcon('lyrics'));
  const what = make('span', 'scsrctext');
  what.append(make('span', 'scsrcname', card ? card.name : source));
  if (card && card.label && card.label !== card.name && card.label !== 'Lyrics from ' + card.name) what.append(make('span', 'scmuted', card.label));
  from.append(logo, what);
  if (card && card.open) {
    // (Short, so a long source name keeps its room: the full words are its tooltip.)
    const go = make('button', 'textbtn scopen', 'Open');
    go.type = 'button';
    go.title = card.openLabel || 'Open';
    go.setAttribute('aria-label', card.openLabel || 'Open');
    go.addEventListener('click', () => card.open());
    from.append(go);
  }
  body.append(from);
  if (ctx.about) { from.classList.add('whole'); fillWordInfo(e, body, local); return; }
  if (!settings.devMode) { fillSiteCard(e, body, local); return; }
  if (review && !review.current) body.append(make('p', 'scnote', 'You checked the lyrics from ' + review.source + ' before. Saving checks the ones from ' + source + ' instead.'));
  if (!review || !review.current) body.append(make('p', 'scmuted scwhat', 'Checking means you looked at these lyrics and chose the best source for now. A score and notes are optional.'));
  if (local) {
    const row = make('div', 'sclocal');
    row.append(make('span', 'scmuted', local.checked ? 'Timed on this PC. You said the timing is right.' : 'Timed on this PC, not checked yet.'));
    const b = make('button', 'textbtn', local.checked ? 'Mark as not checked' : 'The timing is right');
    b.type = 'button';
    b.addEventListener('click', () => { e.checkLocalSync(!local.checked); });
    row.append(b);
    body.append(row);
  }
  const draft = ctx.draft;

  // The score (optional): a big number, and a slider from 1 to 10 under it.
  const sh = make('div', 'schead');
  sh.append(make('span', 'sclabel', 'Score'), make('span', 'schint', 'Optional'));
  body.append(sh);
  const sc = make('div', 'scscore');
  const big = make('div', 'scbig' + (draft.score ? '' : ' none'));
  big.append(make('span', 'scnum', draft.score ? String(draft.score) : '–'), make('span', 'scof', '/10'));
  const slider = make('input', 'scslider');
  slider.type = 'range'; slider.min = '1'; slider.max = '10'; slider.step = '1';
  slider.value = String(draft.score || 5);
  slider.classList.toggle('unset', !draft.score);
  slider.setAttribute('aria-label', 'Score, out of 10');
  slider.setAttribute('aria-valuetext', draft.score ? draft.score + ' out of 10' : 'Not scored');
  const paint = () => { slider.style.setProperty('--fill', ((Number(slider.value) - 1) / 9 * 100) + '%'); };
  paint();
  const pick = () => {
    draft.score = Number(slider.value);
    big.classList.remove('none');
    big.firstChild.textContent = String(draft.score);
    slider.classList.remove('unset');
    slider.setAttribute('aria-valuetext', draft.score + ' out of 10');
    paint();
    big.classList.remove('bump'); void big.offsetWidth; big.classList.add('bump');
    updateSave();
  };
  slider.addEventListener('input', pick);
  // (A click on the slider's knob where it already sits still gives that score.)
  slider.addEventListener('pointerup', () => { if (!draft.score) pick(); });
  const ends = make('div', 'scends');
  ends.append(make('span', '', 'Poor'), make('span', '', 'Perfect'));
  sc.append(big, slider, ends);
  body.append(sc);
  if (focus === 'score') requestAnimationFrame(() => slider.focus());

  // Notes: plain bullet points. The box under them is the next bullet point: write it, then Add (or Enter).
  const notes = make('div', 'scpart');
  const nh = make('div', 'schead');
  nh.append(make('span', 'sclabel', 'Notes'), make('span', 'schint', 'Optional, one bullet point each'));
  notes.append(nh);
  const list = make('ul', 'sclist');
  draft.notes.forEach((text, i) => {
    const li = make('li', 'scitem');
    const rm = make('button', 'scrm');
    rm.type = 'button';
    rm.setAttribute('aria-label', 'Remove this note');
    rm.title = 'Remove';
    rm.textContent = '×';
    rm.addEventListener('click', () => { draft.notes.splice(i, 1); fillSyncPop('add'); });
    li.append(make('span', 'sctext', text), rm);
    list.append(li);
  });
  if (draft.notes.length) notes.append(list);
  const add = make('form', 'scadd');
  const input = make('input', 'scinput');
  input.type = 'text';
  input.maxLength = 300;
  input.placeholder = draft.notes.length ? 'Next bullet point' : 'Write a bullet point';
  input.value = ctx.addText || '';
  input.setAttribute('aria-label', 'A new bullet point');
  const addBtn = make('button', 'btn small scaddbtn', 'Add');
  addBtn.type = 'submit';
  const ready = () => { addBtn.disabled = !input.value.trim() || draft.notes.length >= 50; };
  ready();
  input.addEventListener('input', () => { ctx.addText = input.value; ready(); updateSave(); });
  add.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const text = input.value.replace(/\s+/g, ' ').trim();
    if (!text || draft.notes.length >= 50) return;
    draft.notes.push(text);
    ctx.addText = '';
    fillSyncPop('add');
  });
  add.append(make('span', 'scbullet'), input, addBtn);
  notes.append(add);
  body.append(notes);
  if (focus === 'add') requestAnimationFrame(() => input.focus());

  // Explicit: yes, no, or not said. YouTube Music's own mark, when it has one, is chosen at first.
  const ex = make('div', 'scpart scexplicit');
  const exl = make('span', 'sclabel', 'Explicit');
  exl.id = 'scExplicitLabel';
  const group = make('div', 'scpick');
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-labelledby', exl.id);
  const choices = [[true, 'Explicit'], [false, 'Clean'], [null, 'Not set']].map(([v, name]) => {
    const b = make('button', 'scchip', name);
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(draft.explicit === v));
    if (v === true) b.prepend(explicitMark());
    b.addEventListener('click', () => { draft.explicit = v; fillSyncPop('explicit'); });
    return b;
  });
  group.append(...choices);
  ex.append(exl, group);
  body.append(ex);
  if (focus === 'explicit') requestAnimationFrame(() => { const on = group.querySelector('[aria-checked="true"]'); if (on) on.focus(); });

  const foot = make('div', 'scfoot');
  if (review) {
    const rm = make('button', 'textbtn danger', 'Remove check');
    rm.type = 'button';
    rm.addEventListener('click', () => { e.setReview(null); ctx.draft = { score: 0, notes: [], explicit: null }; $('syncPopStatus').textContent = 'Check removed.'; });
    foot.append(rm);
  }
  foot.append(make('span', 'spacer'));
  const save = make('button', 'btn primary', review && review.current ? 'Save changes' : 'Mark as checked');
  save.type = 'button';
  const pending = () => (ctx.addText || '').replace(/\s+/g, ' ').trim();
  const updateSave = () => {
    save.disabled = false; // (a check needs nothing more)
    save.title = '';
  };
  updateSave();
  save.addEventListener('click', () => {
    // (A note typed but not added with Enter is kept too.)
    if (pending() && draft.notes.length < 50) draft.notes.push(pending());
    e.setReview({ score: draft.score, notes: draft.notes, explicit: draft.explicit });
    closeSyncPop(true);
    toast(e.review() ? 'Checked' : 'Check removed');
  });
  foot.append(save);
  body.append(foot);
  requestAnimationFrame(placeSyncPop);
}
// The card the "Word Synced" label opens: under the source and its link, what the label means and what is
// known about this timing. Only to read (scoring is on the t✓'s card).
function fillWordInfo(e, body, local) {
  const m = e.model, syllable = bySyllable(m);
  body.append(make('p', 'scmuted scwhat', syllable ? (longBySyllable(m) ? 'Long words light up syllable by syllable as they’re sung, the others as a whole.' : 'Each syllable lights up as it’s sung.') : 'Each word lights up as it’s sung.'));
  const review = settings.devMode ? (e.review ? e.review() : null) : (e.siteReview ? e.siteReview() : null);
  const checked = local ? local.checked : !!(review && review.current);
  const facts = [['Checked', checked ? 'Yes' : !settings.devMode && !local && !review && siteSilent(e) ? 'telnes.de isn’t answering' : 'Not yet']];
  if (local) facts.unshift(['Timed', 'On this PC']);
  if (m && m.fit) facts.push(['Fitted', 'From another version of the song']);
  const moved = e.handShift ? e.handShift().ms : 0;
  if (moved) facts.push(['Moved', Math.abs(moved) / 1000 + (moved > 0 ? ' s later' : ' s earlier')]);
  const list = make('dl', 'scfacts');
  for (const [name, value] of facts) { const row = make('div'); row.append(make('dt', '', name), make('dd', '', value)); list.append(row); }
  body.append(list);
  requestAnimationFrame(placeSyncPop);
}
// The card without developer mode: telnes.de's check of the lyrics showing (and its score, if it has one), to read.
function fillSiteCard(e, body, local) {
  const r = e.siteReview ? e.siteReview() : null;
  if (local) body.append(make('p', 'scnote', local.checked ? 'Timed word by word for telnes.' : 'Timed on this PC, not checked yet.'));
  if (!r || !r.current) {
    body.append(make('p', 'spnote', siteSilent(e) && !r ? 'telnes.de isn’t answering right now, so telnes can’t tell if these lyrics were checked. It asks again by itself.' : 'These lyrics haven’t been checked yet.'));
    requestAnimationFrame(placeSyncPop);
    return;
  }
  body.append(make('p', 'scmuted scwhat', 'Someone looked at these lyrics and chose them as the best source for this song.'));
  if (r.score) {
  const sc = make('div', 'scscore readonly');
  const big = make('div', 'scbig');
  big.append(make('span', 'scnum', String(r.score)), make('span', 'scof', '/10'));
  const bar = make('div', 'scmeter');
  bar.setAttribute('role', 'img');
  bar.setAttribute('aria-label', r.score + ' out of 10');
  bar.style.setProperty('--fill', (r.score * 10) + '%');
  sc.append(big, bar);
  body.append(sc);
  }
  if (r.notes.length) {
    const notes = make('div', 'scpart');
    const nh = make('div', 'schead');
    nh.append(make('span', 'sclabel', 'Notes'));
    const list = make('ul', 'sclist');
    for (const text of r.notes) { const li = make('li', 'scitem'); li.append(make('span', 'sctext', text)); list.append(li); }
    notes.append(nh, list);
    body.append(notes);
  }
  if (r.explicit !== null) {
    const ex = make('div', 'scpart scexplicit');
    const chip = make('span', 'scchip on', r.explicit ? 'Explicit' : 'Clean');
    if (r.explicit) chip.prepend(explicitMark());
    ex.append(make('span', 'sclabel', 'Explicit'), chip);
    body.append(ex);
  }
  body.append(make('p', 'scmuted scfrom', 'Checked on telnes.de'));
  requestAnimationFrame(placeSyncPop);
}
function placeSyncPop() {
  const ctx = syncPop;
  if (!ctx) return;
  const pop = $('syncPop'), M = 12, GAP = 10, W = innerWidth, H = innerHeight;
  const a = ctx.anchor && ctx.anchor.getClientRects().length ? ctx.anchor.getBoundingClientRect() : null;
  const top = a ? a.top : H / 2, bottom = a ? a.bottom : H / 2, mid = a ? a.left + a.width / 2 : W / 2;
  const below = ctx.side === 'below';
  pop.style.maxHeight = Math.max(220, Math.min(620, below ? H - bottom - GAP - M : top - GAP - M)) + 'px';
  const w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = Math.round(Math.max(M, Math.min(mid - w / 2, W - w - M))) + 'px';
  pop.style.top = Math.round(Math.max(M, Math.min(below ? bottom + GAP : top - GAP - h, H - h - M))) + 'px';
}
window.addEventListener('resize', placeSyncPop);
function openSyncPop(anchor, about = false) {
  const api = lyricsApi(), e = api && api.engine;
  if (!e || !e.review) return;
  if (syncPop) { closeSyncPop(true); return; }
  closeSavePop(false);
  const review = e.review();
  const a = anchor && anchor.getClientRects().length ? anchor.getBoundingClientRect() : null;
  syncPop = { id: state.id, about, sig: syncSig(e), anchor: a ? anchor : null, opener: document.activeElement, side: a && a.top < 360 && innerHeight - a.bottom > a.top ? 'below' : 'above',
    addText: '',
    draft: { score: review ? review.score : 0, notes: review ? review.notes.slice() : [], explicit: review ? review.explicit : currentItem().explicit ? true : null } };
  const title = state.title || document.querySelector('[data-title]').textContent;
  $('syncPopSong').textContent = [title, state.artist].filter(Boolean).join(' · ');
  $('syncPopStatus').textContent = '';
  const pop = $('syncPop');
  pop.classList.toggle('below', syncPop.side === 'below');
  if (syncPop.anchor) syncPop.anchor.setAttribute('aria-expanded', 'true');
  pop.hidden = false;
  fillSyncPop();
  placeSyncPop();
  pop.focus({ preventScroll: true });
}
function closeSyncPop(refocus) {
  const ctx = syncPop;
  if (!ctx) return false;
  syncPop = null;
  $('syncPop').hidden = true;
  $('syncPopBody').replaceChildren();
  if (ctx.anchor) ctx.anchor.removeAttribute('aria-expanded');
  if (refocus) { const back = ctx.opener && ctx.opener.isConnected && ctx.opener.getClientRects().length ? ctx.opener : ctx.anchor; if (back) back.focus({ preventScroll: true }); }
  return true;
}
const syncPopIsOpen = () => !!syncPop;
$('syncPop').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSyncPop(true); } });
document.addEventListener('pointerdown', (e) => {
  if (!syncPop || $('syncPop').contains(e.target) || (syncPop.anchor && syncPop.anchor.contains(e.target))) return;
  closeSyncPop(false);
}, true);
$('tsyncFlag').addEventListener('click', () => openSyncPop($('tsyncFlag')));
$('wordFlag').addEventListener('click', () => openSyncPop($('wordFlag'), true));


// ---- tying the AI's timing of the person's own words to an LRCLIB upload ----
function openLinkDialog() {
  $('linkId').value = '';
  $('linkResult').replaceChildren();
  $('linkYes').disabled = true;
  $('linkDialog').showModal();
  $('linkId').focus();
}
$('linkForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const api = lyricsApi(), e = api && api.engine, out = $('linkResult');
  const nums = String($('linkId').value).match(/\d{2,}/g);
  const id = nums ? Number(nums[nums.length - 1]) : 0;
  $('linkYes').disabled = true;
  if (!e || !id) { out.replaceChildren(make('p', 'bad', 'Enter the entry’s number (the digits in its LRCLIB link).')); return; }
  $('linkCheck').disabled = true;
  out.replaceChildren(make('p', '', 'Checking LRCLIB entry ' + id + '…'));
  let r;
  try { r = await e.checkLrclibLink(id); } finally { $('linkCheck').disabled = false; }
  if (!r.ok) {
    const why = {
      none: 'LRCLIB has no entry ' + id + '.',
      failed: 'Couldn’t reach LRCLIB. Try again in a moment.',
      plain: 'Entry ' + id + ' has no lyrics (it’s marked instrumental).',
      count: 'Entry ' + id + ' has ' + r.theirs + ' lines, your words have ' + r.yours + '. They need the same lines to link.',
      words: 'Line ' + r.line + ' has a different number of words in entry ' + id + ', so its word times wouldn’t fit.',
    }[r.why];
    out.replaceChildren(make('p', 'bad', why));
    if (r.why === 'count' || r.why === 'words') out.append(make('p', 'scmuted', 'If your words aren’t on LRCLIB yet, upload them first (lyrics menu, Upload to LRCLIB…), then link the new entry here.'));
    return;
  }
  const head = make('p', '', '');
  head.append(make('b', '', [r.name, r.artist].filter(Boolean).join(' · ') || 'Entry ' + id), document.createTextNode(': all ' + r.lines + ' lines fit your timing. '));
  head.append(document.createTextNode(r.differ.length ? r.differ.length + (r.differ.length === 1 ? ' line is' : ' lines are') + ' written a little differently. LRCLIB’s words show after linking:' : 'The words are the same.'));
  out.replaceChildren(head);
  if (r.differ.length) {
    const ul = make('ul');
    r.differ.slice(0, 30).forEach((d) => {
      const li = make('li', '', d.theirs);
      li.prepend(make('span', 'scmuted', 'Line ' + d.line + ', yours: ' + d.yours));
      ul.append(li);
    });
    out.append(ul);
  }
  $('linkYes').disabled = false;
});
$('linkYes').addEventListener('click', () => {
  const api = lyricsApi(), e = api && api.engine;
  const ok = !!(e && e.linkLrclib());
  $('linkDialog').close();
  toast(ok ? 'Linked: the timing now belongs to the LRCLIB entry.' : 'Nothing was linked: the lyrics shown changed meanwhile. Check again.');
});
$('linkCancel').addEventListener('click', () => $('linkDialog').close());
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
    $('confirmError').textContent = result.error || 'YouTube didn\'t accept this, so nothing changed. Try again in a moment.';
  };
  $('confirmDialog').showModal();
}

// The song in that kept list: the same video, or else the same song by the same artist in another version.
function keptItem(entry, videoId, title, artist) {
  const name = plainWords(title || '').join(' '), by = plainWords(artist || '');
  const sameArtist = (i) => {
    const first = (i.artists && i.artists[0] && i.artists[0].name) || '';
    const words = plainWords(first);
    return words.length > 0 && words.every((w) => by.includes(w));
  };
  const items = entry.shelves.flatMap((s) => s.items);
  return items.find((i) => i.id === videoId)
    || items.find((i) => name && by.length && plainWords(i.title).join(' ') === name && sameArtist(i)) || null;
}
const inKeptList = (entry, videoId, title, artist) => !!keptItem(entry, videoId, title, artist);

// The playlists telnes keeps on this PC answer at once; one that isn't kept yet is fetched, quietly, once.
const LIST_CHECK_AGE = 60 * 60000;
function checkList(playlistId, show) {
  const key = 'browse:VL' + playlistId;
  const kept = Lists.get(key);
  if (kept) show(kept);
  const asked = Lists.refresh(key, { kind: 'browse', browseId: 'VL' + playlistId }, { maxAge: LIST_CHECK_AGE, listener: (fresh) => show(fresh) });
  if (!kept) show(asked ? 'checking' : null);
}

// videoId: the song on YouTube Music ('' for a Spotify song not found there); entry: the song as a mixed
// playlist keeps it (from Spotify, or with its cover and length).
async function openAddDialog(videoId, title, artist, entry) {
  $('addHead').textContent = 'Add to playlist';
  $('addDialog').classList.remove('saving');
  $('addSong').textContent = title || '';
  $('addStatus').textContent = '';
  $('addNewName').value = '';
  entry = entry || (videoId ? Mixes.entryOfVideo(videoId, title, artist) : null);
  $('addMixes').hidden = !entry;
  if (entry) Mixes.fillAdd(entry);
  $('addNew').hidden = !videoId;
  if (!videoId) {
    $('addList').replaceChildren(make('p', 'note', 'This song wasn\'t found on YouTube Music, so it can only go in a mixed playlist.'));
    $('addDialog').showModal();
    return;
  }
  $('addList').replaceChildren(make('p', 'note', 'Loading your playlists…'));
  $('addNew').onsubmit = async (e) => {
    e.preventDefault();
    const name = $('addNewName').value.trim();
    if (!name) return;
    $('addStatus').textContent = 'Creating…';
    const result = await act({ kind: 'create', title: name, videoId });
    $('addStatus').textContent = result.ok ? `Created "${name}" with this song.` : 'YouTube didn\'t accept this, so nothing changed.';
    if (result.ok) { $('addNewName').value = ''; libraryLoaded = false; loadRailLists(); }
  };
  $('addDialog').showModal();
  const result = await act({ kind: 'options', videoId });
  if (!result.ok) { $('addList').replaceChildren(make('p', 'note', 'Could not load your playlists. Try again in a moment.')); return; }
  await Lists.ready;
  // Playlists hidden from the Library (mostly ones full of videos) stay out of the way here too.
  const lists = result.playlists.filter((p) => !hiddenPlaylists.includes('VL' + p.id));
  $('addList').replaceChildren(...lists.map((p) => {
    const b = make('button', 'addrow');
    b.type = 'button';
    const note = make('span', 't2');
    note.dataset.tr = '';
    b.append(make('span', 't1', p.title), note);
    let already = false, askedTwice = false, added = false;
    const show = (found) => {
      if (added || askedTwice) return;
      already = found !== 'checking' && found !== null && (found === true || inKeptList(found, videoId, title, artist));
      note.textContent = found === 'checking' ? 'Checking…' : '';
      if (already) note.append(svgIcon('playlist-check'), make('span', 'sr', 'Already in it'));
      b.title = already ? 'Already in this playlist' : '';
      b.classList.toggle('already', already);
    };
    if (p.has) show(true); else checkList(p.id, show);
    b.addEventListener('click', async () => {
      if (already && !askedTwice) {
        askedTwice = true;
        note.textContent = 'Add again?';
        $('addStatus').textContent = `This song is already in "${p.title}". Press it again to add a second copy.`;
        return;
      }
      b.disabled = true;
      $('addStatus').textContent = 'Adding…';
      const r = await act({ kind: 'add', playlistId: p.id, videoId });
      if (r.ok) { added = true; note.textContent = 'Added'; b.classList.remove('already'); } else b.disabled = false;
      $('addStatus').textContent = r.ok ? `Added to "${p.title}".` : 'YouTube didn\'t accept this, so nothing changed.';
    });
    return b;
  }));
  if (!lists.length) $('addList').replaceChildren(make('p', 'note', result.playlists.length ? 'All your playlists are hidden. Show them again in Settings, or create one below.' : 'No playlists yet. Create one below.'));
}

// ---------- the heart: "Save to" ----------
// A popover over the heart that was pressed. One section for each service the song is on, each for its own
// copy of it: YouTube Music (Liked Music and your playlists) and Spotify (Liked Songs and your playlists). The
// song's service comes first; the other one is looked for (a Spotify song's twin on YouTube Music, a
// YouTube Music song on Spotify) and its section says so when there's nothing to show. A round tick on each
// row says where the song is; a click puts it in or takes it out, and the tick goes back if that didn't work.
let savePop = null, savePopTurn = 0, spotifyFindTurn = 0;
const spotifyFinds = new Map();
const popSay = (ctx, text) => { if (savePop === ctx) $('savePopStatus').textContent = text; };
const timeLimit = (promise, ms, otherwise) => new Promise((resolve) => {
  const timer = setTimeout(() => resolve(otherwise), ms);
  promise.then((v) => { clearTimeout(timer); resolve(v); }, () => { clearTimeout(timer); resolve(otherwise); });
});
const waitUntil = async (ok, ms) => { for (let t = 0; t < ms && !ok(); t += 100) await new Promise((r) => setTimeout(r, 100)); return ok(); };

// One row: a cover (or a quiet icon), a name and a round tick. `toggle(want)` puts the song in or takes it
// out and answers whether that worked. `on`: true (in it), false (not in it) or null (still checking).
// `cover`: a playlist as the Library keeps it, or the address of a Spotify cover.
function saveRow(ctx, label, on, toggle, cover, icon) {
  const b = make('button', 'addrow saverow');
  b.type = 'button';
  b.setAttribute('role', 'checkbox');
  const thumb = make('span', 'spthumb');
  const img = cover ? make('img') : null;
  if (img && typeof cover === 'object' && !safeArt(cover.art) && !Covers.has(coverIdOf(cover))) thumb.append(svgIcon(icon || 'playlists'));
  else if (img && typeof cover === 'object') { img.alt = ''; setItemCover(img, cover, 96); thumb.append(img); }
  else if (img && safeArt(cover)) { img.alt = ''; img.src = safeArt(cover); img.onerror = () => thumb.replaceChildren(svgIcon(icon || 'playlists')); thumb.append(img); }
  else thumb.append(svgIcon(icon || 'playlists'));
  const box = make('span', 'tick');
  box.append(svgIcon('check'));
  b.append(thumb, make('span', 't1', label), box);
  b.title = label;
  let busy = false;
  const set = (v) => {
    const was = on;
    on = v;
    b.setAttribute('aria-checked', v === null ? 'mixed' : String(v));
    b.classList.toggle('on', v === true);
    b.classList.toggle('checking', v === null);
    b.title = v === null ? `${label}: checking…` : label;
    if (was !== null && v !== null && was !== v) { b.classList.remove('flip'); void b.offsetWidth; b.classList.add('flip'); }
  };
  set(on);
  box.addEventListener('animationend', () => b.classList.remove('flip'));
  b.addEventListener('click', async () => {
    if (busy || on === null || savePop !== ctx) return;
    busy = true;
    const want = !on;
    set(want);
    let ok = false;
    try { ok = await toggle(want); } catch (err) { ok = false; }
    if (savePop === ctx && !ok) set(!want);
    busy = false;
  });
  return { b, set, busy: () => busy, value: () => on };
}

// A service's part of the list: its logo and name, then skeleton rows, rows, or one muted line.
function saveSection(ctx, kind) {
  const el = make('section', 'spsec');
  el.setAttribute('aria-labelledby', 'spsh-' + kind);
  const head = make('h3', 'spshead');
  head.id = 'spsh-' + kind;
  const logo = kind === 'mix' ? svgIcon('playlists') : document.querySelector(kind === 'yt' ? '#openPage .ytlogo' : '#openSpotify .splogo');
  if (logo) head.append(kind === 'mix' ? logo : logo.cloneNode(true));
  head.append(make('span', '', kind === 'yt' ? 'YouTube Music' : kind === 'mix' ? 'Mixed playlists' : 'Spotify'));
  const rows = make('div', 'sprows');
  el.append(head, rows);
  const put = (...nodes) => {
    if (savePop !== ctx) return;
    rows.replaceChildren(...nodes.filter(Boolean));
    placeSavePop();
    // Focus goes to the first row once there is one, and back to the list if the row it was on is gone.
    const pop = $('savePop');
    if (document.activeElement === pop) { const first = pop.querySelector('button.addrow'); if (first) first.focus({ preventScroll: true }); }
    else if (document.activeElement === document.body) pop.focus({ preventScroll: true });
  };
  return {
    el, rows, put,
    loading(...before) {
      put(...before, ...[0, 1, 2].map(() => {
        const r = make('div', 'spskel');
        r.setAttribute('aria-hidden', 'true');
        r.append(make('i', 'th'), make('i', 'ln'), make('i', 'tk'));
        return r;
      }));
    },
    // One muted line, with a way to try again when that makes sense.
    note(text, retry, ...before) {
      const p = make('p', 'spnote', text);
      if (retry) { const t = make('button', 'textbtn', retry.label || 'Try again'); t.type = 'button'; t.addEventListener('click', retry); p.append(t); }
      put(...before, p);
    },
  };
}

// ---- YouTube Music's part ----
// song: { videoId, title, artist, own }; own: the song playing here, whose Liked Music is the player's own heart.
async function loadYtSection(ctx, sec, song) {
  const { videoId, title, artist } = song;
  if (Welcome.missing()) { sec.note('Sign in to YouTube Music to save songs there.', Object.assign(() => { closeSavePop(false); Welcome.signIn('youtube'); }, { label: 'Sign in' })); return; }
  let liked = null;
  if (song.own) {
    liked = saveRow(ctx, 'Liked Music', !!state.liked, async (want) => {
      if (!!state.liked !== want) { send('like'); Lists.likedChanged(); }
      // (The player's own heart answers in a moment.)
      const ok = await waitUntil(() => !!state.liked === want, 4000);
      popSay(ctx, ok ? (want ? 'Saved to Liked Music.' : 'Removed from Liked Music.') : 'YouTube Music didn\'t take this, so nothing changed.');
      return ok;
    }, null, 'liked');
    ctx.onLiked = (v) => { if (!liked.busy()) liked.set(v); };
  }
  sec.loading(liked && liked.b);
  const result = await timeLimit(act({ kind: 'options', videoId }), 25000, { ok: false });
  if (savePop !== ctx) return;
  if (!result.ok) { sec.note('Couldn\'t load your YouTube Music playlists.', () => loadYtSection(ctx, sec, song), liked && liked.b); return; }
  await Lists.ready;
  if (savePop !== ctx) return;
  const lists = result.playlists.filter((p) => p.id !== 'LM' && !hiddenPlaylists.includes('VL' + p.id));
  const rows = lists.map((p) => {
    const key = 'browse:VL' + p.id, query = { kind: 'browse', browseId: 'VL' + p.id };
    let entry = null, lastToggle = 0, row = null;
    // The playlist as it is now: after an edit, the one kept before is out of date.
    const freshEntry = () => timeLimit(new Promise((resolve) => { Lists.refresh(key, query, { maxAge: 0, listener: (fresh) => resolve(fresh) }); }), 12000, null);
    row = saveRow(ctx, p.title, p.has ? true : null, async (want) => {
      lastToggle = Date.now();
      popSay(ctx, want ? 'Saving…' : 'Removing…');
      let r;
      if (want) r = await act({ kind: 'add', playlistId: p.id, videoId });
      else {
        let item = entry && keptItem(entry, videoId, title, artist);
        if (!item || !item.setVideoId) {
          const fresh = await freshEntry();
          if (fresh) { entry = fresh; item = keptItem(entry, videoId, title, artist); }
        }
        if (!item || !item.setVideoId) { popSay(ctx, `Couldn't find the song in "${p.title}" yet. Try again in a moment.`); return false; }
        r = await act({ kind: 'remove', playlistId: p.id, videoId: item.id, setVideoId: item.setVideoId });
      }
      lastToggle = Date.now();
      // (Where the song is in the playlist now, for taking it out later.)
      if (r.ok) freshEntry().then((fresh) => { if (fresh) entry = fresh; });
      popSay(ctx, !r.ok ? 'YouTube Music didn\'t take this, so nothing changed.' : want ? `Saved to "${p.title}".` : `Removed from "${p.title}".`);
      return r.ok;
    }, railItems.find((i) => browseIdOf(i) === 'VL' + p.id) || null);
    // What telnes keeps of the playlist answers at once; one not kept yet is fetched, quietly, once.
    const show = (found) => {
      if (savePop !== ctx) return;
      if (found && found !== 'checking') entry = found;
      // (YouTube's list lags a moment behind an edit, so what came in just after one doesn't undo its tick.)
      if (row.busy() || Date.now() - lastToggle < 8000) return;
      if (found === 'checking') { if (!p.has) row.set(null); return; }
      row.set(p.has || !!(found && inKeptList(found, videoId, title, artist)));
      p.has = false;
    };
    checkList(p.id, show);
    // A list that never answers doesn't leave its row stuck: adding a song twice is skipped by YouTube anyway.
    setTimeout(() => { if (savePop === ctx && row.value() === null && !row.busy()) row.set(false); }, 20000);
    return row.b;
  });
  const tail = ytNewPlaylist(ctx, sec, song);
  if (!rows.length && !liked) sec.note('No playlists yet.', null, tail);
  else sec.put(liked && liked.b, ...rows, tail);
}

// "New private playlist": one row that opens into a name and Create.
function ytNewPlaylist(ctx, sec, song) {
  const open = make('button', 'addrow saverow spaddbtn');
  open.type = 'button';
  const thumb = make('span', 'spthumb');
  thumb.append(svgIcon('playlist-add'));
  const words = make('span', 't1', 'New private playlist');
  words.dataset.tr = '';
  open.append(thumb, words);
  open.addEventListener('click', () => {
    const form = make('form', 'spnew');
    const input = make('input', 'text');
    input.type = 'text'; input.maxLength = 150; input.autocomplete = 'off'; input.placeholder = 'Name';
    input.setAttribute('aria-label', 'New private playlist name');
    const go = make('button', 'btn', 'Create');
    go.type = 'submit';
    form.append(input, go);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name || go.disabled) return;
      go.disabled = true;
      popSay(ctx, 'Creating…');
      const r = await act({ kind: 'create', title: name, videoId: song.videoId });
      if (savePop !== ctx) return;
      popSay(ctx, r.ok ? `Created "${name}" with this song.` : 'YouTube Music didn\'t take this, so nothing was created.');
      go.disabled = false;
      if (r.ok) { libraryLoaded = false; loadRailLists(); loadYtSection(ctx, sec, song); }
    });
    open.replaceWith(form);
    placeSavePop();
    input.focus({ preventScroll: true });
  });
  return open;
}

// ---- Spotify's part ----
let spotifySavedWait = null, spotifySavedTurn = 0;
function onSpotifySaved(m) { const w = spotifySavedWait; if (w && w.rid === m.rid) { spotifySavedWait = null; w.done(m); } }
// Spotify's own list, read from its page: {name, on} for a song's rows. One ask at a time.
const askSpotifySaved = (q) => new Promise((resolve) => {
  if (spotifySavedWait) { const old = spotifySavedWait; spotifySavedWait = null; old.done({ ok: false, why: '', lists: [] }); }
  const rid = 'sa' + (++spotifySavedTurn);
  const wait = { rid, done: (m) => { clearTimeout(timer); resolve(m); } };
  const timer = setTimeout(() => { if (spotifySavedWait === wait) spotifySavedWait = null; resolve({ ok: false, why: '', lists: [] }); }, 30000);
  spotifySavedWait = wait;
  // (Off in Settings: Spotify's own save in Liked Songs, on the way to a playlist, is taken back.)
  send('spotifySaved', 0, JSON.stringify({ ...q, rid, quiet: !stored('spotifyAutoLike', true) }));
});
// (Through the popover's own line, so nothing else is asked of the Spotify page while one ask is out.)
const spotifyTurn = (ctx, job) => (ctx.spChain = ctx.spChain.then(() => (savePop === ctx ? job() : null), () => null));

// ref: null for the song Spotify is playing, or {album, track, title} for another one found there.
// others: the song's other releases on Spotify. Spotify ticks a playlist only for the very release in it, so
// when the first one is in none of them, these are asked too, and the one in a playlist is shown (Bones: the
// single on YouTube Music, Mercury – Acts 1 & 2 in the Spotify playlist, 2026-12-12).
async function loadSpotifySection(ctx, sec, ref, others = []) {
  sec.loading();
  let m = await spotifyTurn(ctx, () => askSpotifySaved({ ...(ref || {}) }));
  if (savePop !== ctx || !m) return;
  const inSome = (x) => !!(x && x.ok && !x.bare && (x.lists || []).some((l) => l.on));
  for (const alt of inSome(m) || !m.ok ? [] : others) {
    const m2 = await spotifyTurn(ctx, () => askSpotifySaved({ ...alt }));
    if (savePop !== ctx) return;
    if (inSome(m2)) { ref = alt; m = m2; break; }
  }
  if (!m.ok) {
    if (m.why === 'off' || m.why === 'signedOut') { sec.el.remove(); placeSavePop(); return; }
    sec.note(m.why === 'elsewhere' ? 'Spotify is playing on another device, so its list can\'t be read from here.'
      : m.why === 'notFound' ? 'Not found on Spotify.' : 'Spotify didn\'t show its playlists.', m.why === 'elsewhere' ? null : () => loadSpotifySection(ctx, sec, ref));
    return;
  }
  // Kept out of Liked Songs, a song in none of the lists isn't pressed just to look: the playlists' names
  // are the ones read last time (the first time, they're read once and the song is taken back).
  let fromKept = false;
  if (m.bare && !stored('spotifyAutoLike', true)) {
    const kept = stored('spotifySaveLists', []);
    if (kept.length) { m = { ...m, bare: false, lists: kept.map((l) => ({ ...l, on: false })) }; fromKept = true; }
    else {
      const m2 = await spotifyTurn(ctx, () => askSpotifySaved({ ...(ref || {}), peek: true }));
      if (savePop !== ctx) return;
      if (m2 && m2.ok && m2.lists.length) m = m2;
      if (m2 && m2.stillLiked) popSay(ctx, 'Spotify kept this song in Liked Songs.');
    }
  }
  if (!m.bare && !fromKept && m.lists.length) store('spotifySaveLists', m.lists.map((l) => ({ name: l.name, art: l.art })));
  if (m.bare) {
    // In none of Spotify's lists yet: its list can only be read once the song is in Liked Songs.
    const only = saveRow(ctx, 'Liked Songs', false, async (want) => {
      if (!want) return true;
      popSay(ctx, 'Saving…');
      const r = await spotifyTurn(ctx, () => askSpotifySaved({ ...ref, like: true }));
      const ok = !!(r && r.ok && r.changed && r.changed.on);
      popSay(ctx, ok ? 'Saved to Liked Songs.' : 'Spotify didn\'t take this, so nothing changed.');
      if (ok) setTimeout(() => loadSpotifySection(ctx, sec, ref), 400);
      return ok;
    }, null, 'liked');
    sec.put(only.b);
    return;
  }
  if (!m.lists.length) { sec.note('Spotify didn\'t show its playlists.', () => loadSpotifySection(ctx, sec, ref)); return; }
  sec.put(...m.lists.map((l, i) => saveRow(ctx, l.name, l.on, async (want) => {
    popSay(ctx, want ? 'Saving…' : 'Removing…');
    const r = await spotifyTurn(ctx, () => askSpotifySaved({ ...(ref || {}), name: l.name, on: want }));
    const ok = !!(r && r.ok && ((r.changed && r.changed.name === l.name && r.changed.on === want) || (r.lists || []).some((x) => x.name === l.name && x.on === want)));
    // (A playlist renamed or gone since its name was kept: the names are read again next time.)
    if (!ok && fromKept && r && r.why === 'notFound') store('spotifySaveLists', []);
    popSay(ctx, r && r.stillLiked ? (ok && want ? `Saved to "${l.name}", but Spotify kept it in Liked Songs too.` : 'Spotify kept this song in Liked Songs.')
      : !ok ? 'Spotify didn\'t take this, so nothing changed.' : want ? `Saved to "${l.name}".` : `Removed from "${l.name}".`);
    return ok;
  }, l.art, i === 0 ? 'liked' : 'playlists').b));
}

function onSpotifySaveFound(m) {
  const done = spotifyFinds.get(m.id);
  if (!done) return false;
  spotifyFinds.delete(m.id);
  done(m);
  return true;
}
// A YouTube Music song looked for on Spotify, then its list there.
async function spotifyForSong(ctx, sec, song) {
  sec.loading();
  if (!song.title || !song.artist) { sec.note('Not found on Spotify.'); return; }
  let hits = [];
  for (const q of spotifyWords(song.title, song.artist)) {
    const m = await spotifyTurn(ctx, () => new Promise((resolve) => {
      const id = 'sv' + (++spotifyFindTurn);
      const timer = setTimeout(() => { spotifyFinds.delete(id); resolve(null); }, 25000);
      spotifyFinds.set(id, (x) => { clearTimeout(timer); resolve(x); });
      send('spotifyFind', 0, JSON.stringify({ q, id }));
    }));
    if (savePop !== ctx || !m) return;
    if (m.unavailable) { sec.el.remove(); placeSavePop(); return; }
    hits = spotifyHits(m.found, { title: song.title, album: song.album ? { name: song.album } : null }, song.artist, song.dur);
    if (hits.length) break;
  }
  if (!hits.length) { sec.note('Not found on Spotify.'); return; }
  const refOf = (h) => ({ album: h.album, track: h.track || '', title: h.title });
  const others = hits.slice(1).filter((h, i, l) => h.album !== hits[0].album && l.findIndex((x) => x.album === h.album) === i).slice(0, 3);
  loadSpotifySection(ctx, sec, refOf(hits[0]), others.map(refOf));
}

// ---- the popover itself ----
const visibleHeart = () => [$('like'), ...all('[data-add]')].find((e) => e && e.getClientRects().length > 0) || null;

// Over the heart (under it when there's no room above), inside the window.
function placeSavePop() {
  const ctx = savePop;
  if (!ctx) return;
  const pop = $('savePop'), M = 12, GAP = 10, W = innerWidth, H = innerHeight;
  const a = ctx.heart && ctx.heart.getClientRects().length ? ctx.heart.getBoundingClientRect() : null;
  // (No heart on this screen: above the bar at the bottom, in the middle.)
  const top = a ? a.top : H - 96, bottom = a ? a.bottom : H - 96, mid = a ? a.left + a.width / 2 : W / 2;
  const below = ctx.side === 'below';
  const room = below ? H - bottom - GAP - M : top - GAP - M;
  pop.style.maxHeight = Math.max(180, Math.min(560, room)) + 'px';
  const w = pop.offsetWidth, h = pop.offsetHeight;
  const x = Math.max(M, Math.min(mid - w / 2, W - w - M));
  const y = Math.max(M, Math.min(below ? bottom + GAP : top - GAP - h, H - h - M));
  pop.style.left = Math.round(x) + 'px';
  pop.style.top = Math.round(y) + 'px';
}
let savePlaceTimer = 0;
new ResizeObserver(() => { cancelAnimationFrame(savePlaceTimer); savePlaceTimer = requestAnimationFrame(placeSavePop); }).observe($('savePop'));
window.addEventListener('resize', placeSavePop);

// ---- telnes' own mixed playlists: they can hold the song from either service ----
function loadMixSection(ctx, sec, entry) {
  const mixes = Mixes.savedIn(entry);
  if (!mixes.length) { sec.note('No mixed playlists yet'); return; }
  sec.put(...mixes.map((m) => saveRow(ctx, m.name, m.on, async (want) => Mixes.setIn(m.id, entry, want), null, 'playlists').b));
}

// anchor: the button it opens over (the heart, or the bar's "Save to playlists" button); else the heart in view.
function openSavePop(anchor) {
  const heart = anchor || visibleHeart();
  const seen = shownSong(), spotify = seen.source === 'spotify', waiting = resuming ? /^sp:([A-Za-z0-9]{22}):(.+)$/.exec(seen.id) : null;
  const title = state.title || document.querySelector('[data-title]').textContent, artist = state.artist || '';
  const ctx = savePop = { turn: ++savePopTurn, id: state.id, heart, opener: document.activeElement, spChain: Promise.resolve(), side: 'above', onLiked: null };
  const pop = $('savePop');
  $('savePopSong').textContent = [title, artist].filter(Boolean).join(' · ');
  $('savePopStatus').textContent = '';
  $('savePopBody').replaceChildren();
  if (heart) {
    const a = heart.getBoundingClientRect();
    ctx.side = a.top - 22 >= 320 || a.top > innerHeight - a.bottom ? 'above' : 'below';
    heart.setAttribute('aria-expanded', 'true');
  }
  pop.classList.toggle('below', ctx.side === 'below');
  pop.hidden = false;
  placeSavePop();
  pop.focus({ preventScroll: true });
  const yt = saveSection(ctx, 'yt'), sp = saveSection(ctx, 'spotify');
  const song = { title, artist, album: seen.album || '', dur: state.dur || 0 };
  if (!spotify) {
    $('savePopBody').append(yt.el);
    loadYtSection(ctx, yt, { videoId: state.id, title, artist, own: !resuming }); // (its own heart is that of the song in the page)
    if ($('spotifyOn').checked) { $('savePopBody').append(sp.el); spotifyForSong(ctx, sp, song); }
  } else {
    $('savePopBody').append(sp.el, yt.el);
    loadSpotifySection(ctx, sp, waiting ? { album: waiting[1], track: '', title: waiting[2] } : null);
    yt.loading();
    youTubeTwin(seen).then((twin) => {
      if (savePop !== ctx) return;
      if (!twin) { yt.note('Not found on YouTube Music.'); return; }
      loadYtSection(ctx, yt, { videoId: twin.id, title: twin.title, artist: artistOfItem(twin), own: false });
    });
  }
  // (A Spotify song keeps its YouTube Music twin, once found, so a mixed playlist can play it there too.)
  const entry = Mixes.entryOfNow();
  if (entry) { const mix = saveSection(ctx, 'mix'); $('savePopBody').append(mix.el); loadMixSection(ctx, mix, entry); }
  placeSavePop();
}

function closeSavePop(refocus) {
  const ctx = savePop;
  if (!ctx) return false;
  savePop = null;
  const pop = $('savePop');
  pop.hidden = true;
  // (What's in it goes once it has faded away: emptied at once, it would shrink on the way.)
  const empty = () => { if (!savePop) { $('savePopBody').replaceChildren(); $('savePopStatus').textContent = ''; } };
  if (Motion.calm.matches) empty(); else setTimeout(empty, 200);
  if (ctx.heart) ctx.heart.removeAttribute('aria-expanded');
  if (refocus) {
    const back = ctx.opener && ctx.opener.isConnected && ctx.opener.getClientRects().length ? ctx.opener : ctx.heart;
    if (back) back.focus({ preventScroll: true });
  }
  return true;
}
const savePopIsOpen = () => !!savePop;
// Seen on every report of the song's state: a new song closes it, and so does a heart that's gone.
function savePopFollows(s) {
  if (!savePop) return;
  if (s.id !== savePop.id || (savePop.heart && !savePop.heart.getClientRects().length)) closeSavePop(false);
  else if (savePop.onLiked) savePop.onLiked(!!s.liked);
}
$('savePop').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSavePop(true); return; }
  const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
  if (!keys.includes(e.key) || e.target.closest('input')) return;
  const rows = [...$('savePop').querySelectorAll('button.addrow')];
  if (!rows.length) return;
  e.preventDefault();
  const at = rows.indexOf(document.activeElement);
  const to = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : e.key === 'ArrowDown' ? Math.min(rows.length - 1, at + 1) : Math.max(0, at < 0 ? 0 : at - 1);
  rows[to].focus();
});
$('savePop').addEventListener('focusout', (e) => {
  if (savePop && e.relatedTarget && !$('savePop').contains(e.relatedTarget) && !(savePop.heart && savePop.heart.contains(e.relatedTarget))) closeSavePop(false);
});
// A click anywhere else closes it (the heart itself is a toggle, in heartPressed).
document.addEventListener('pointerdown', (e) => {
  if (!savePop || $('savePop').contains(e.target) || (savePop.heart && savePop.heart.contains(e.target))) return;
  closeSavePop(false);
}, true);

function heartPressed(anchor) {
  if (!state.id || (Controls.why('heart') && !savePop)) return;
  if (savePop) { closeSavePop(true); return; }
  openSavePop(anchor instanceof Element ? anchor : null);
}

$('addClose').addEventListener('click', () => $('addDialog').close());
$('like').setAttribute('aria-haspopup', 'dialog');
$('confirmNo').addEventListener('click', () => $('confirmDialog').close());
// The bar's playlist button opens the same "Save to" list as the heart, over itself.
all('[data-add]').forEach((b) => {
  b.setAttribute('aria-haspopup', 'dialog');
  b.addEventListener('click', () => heartPressed(b));
});

// How words are compared, and what a search's results are sorted by, is in searchrank.js.
const { plainWords, songsFirst } = SearchRank;

const isHidden = (i) => hiddenPlaylists.includes(i.endpoint && i.endpoint.browseEndpoint && i.endpoint.browseEndpoint.browseId);

// Your playlists on YouTube Music: for the left bar and the Playlists page (playlists.js), and for Home.
const PRELOAD_AFTER_MS = 3000;
let railItems = [];
function loadRailLists() {
  const take = (entry) => {
    railItems = entry.shelves.flatMap((s) => s.items).filter((i) => browseIdOf(i));
    Playlists.drawBar();
    Playlists.render();
    renderHomeLocal();
  };
  Lists.ready.then(() => {
    const kept = Lists.get('playlists');
    if (kept) take(kept);
    Lists.refresh('playlists', { kind: 'playlists' }, {
      maxAge: 0,
      first: true,
      listener: (fresh, changed) => {
        if (changed) take(fresh);
        Playlists.fresh(railItems);
        // Once Home has had its turn, the rest gets ready in the background.
        setTimeout(() => Lists.preload(railItems.filter((i) => !isHidden(i))), PRELOAD_AFTER_MS);
        // The Library's albums are kept ready by then: they can fill Quick picks too.
        setTimeout(renderHomeLocal, PRELOAD_AFTER_MS + 3000);
      },
    });
  });
}

// What you asked YouTube to stop showing stays off Home here, even if YouTube offers it again.
const MAX_HOME_HIDDEN = 500;
let homeHidden = stored('homeHidden', []);
const hiddenFromHome = (i) => homeHidden.includes(i.id || browseIdOf(i)) || (i.artists || []).some((a) => homeHidden.includes(a.browseId)) || removedFromHome(i);
// Songs the person took off Home (homeremoved.js): in none of its rows, whatever the row is made from.
const removedFromHome = (x) => typeof HomeRemoved !== 'undefined' && HomeRemoved.has(x);

function hideFromHome(key, message) {
  homeHidden = [key, ...homeHidden].slice(0, MAX_HOME_HIDDEN);
  store('homeHidden', homeHidden);
  homeRemovedChanged();
  toast(message);
}

// A song was taken off Home, or brought back: Home at once as it is now, from the songs it has already. Nothing is asked
// for again, and each row stays where it was scrolled to.
function homeRemovedChanged() {
  sortHome(); // (also without any rows of YouTube Music: the covers are worked out anew when `homeShelves` is another list)
  redrawLazyRows();
  if (typeof Crate !== 'undefined') Crate.render(true);
  renderHomeRows(true);
  if (typeof HomeCustom !== 'undefined') HomeCustom.refresh();
}

// YouTube's own "less of this", on what Home recommends.
function homeEntries(item) {
  const artist = (item.artists || [])[0];
  const entries = [];
  if (item.notInterested) {
    entries.push({ label: 'Not interested', run: async () => {
      const r = await act({ kind: 'feedback', token: item.notInterested });
      if (r.ok) { if (item.id && !browseIdOf(item)) HomeRemoved.remove(item, true); else hideFromHome(item.id || browseIdOf(item), `Removed from Home: ${item.title}`); }
      else toast('YouTube didn\'t accept this, so nothing changed. Try again in a moment.');
    } });
  }
  if (item.noArtist && artist) {
    entries.push({ label: 'Don\'t recommend artist', run: () => askConfirm({
      title: `Stop recommending ${artist.name}?`, text: `YouTube will stop recommending ${artist.name} on your account, and they'll leave Home here.`, yes: 'Don\'t recommend',
      run: () => act({ kind: 'feedback', token: item.noArtist }), done: () => hideFromHome(artist.browseId, `Removed from Home: ${artist.name}`),
    }) });
  }
  if (item.historyToken) entries.push({ label: 'Remove from history', danger: true, run: () => askRemoveFromHistory(item) });
  return entries;
}

// ---------- what Home shows: Quick picks, the song playing, and rows of square covers ----------
// The rows chosen (kept on this PC, in homeRows). The built-in rows are on until switched off; one row for
// each playlist (YouTube's by id, Spotify's by id) and YouTube's other rows (by title) are off until switched
// on. `order` is the order set in "Customize Home" (rows not in it follow in the usual order).
const HOME_BUILTIN = ['myLists', 'forgotten', 'listenAgain', 'recent', 'topSongs', 'topArtists', 'liked'];
// Spotify lists its DJ among the playlists. It has no songs, and opening its page starts it, so it's no row and no tile
// on Home: it has a button there (dj.js). A row of it chosen before that (until 2026-12-27) is left out.
const isSpotifyDj = (id) => /^37i9dQZF1EYkqdzj/.test(String(id));
function homeChoice(saved = stored('homeRows', null)) {
  const c = saved || {};
  const list = (v) => (Array.isArray(v) ? v : []);
  return {
    v: 2,
    forgotten: c.forgotten !== false,
    listenAgain: c.listenAgain !== false,
    recent: c.recent !== false,
    topSongs: c.v === 2 && c.topSongs === true, // (off unless chosen; v2: choices saved before 2026-12-14 kept these on by default)
    topArtists: c.v === 2 && c.topArtists === true,
    liked: c.v === 2 && c.liked === true,
    myLists: c.myLists !== false,
    topAll: c.topAll === true,
    playlists: list(c.playlists),
    spPlaylists: list(c.spPlaylists).filter((id) => !isSpotifyDj(id)),
    shelves: list(c.shelves),
    order: list(c.order).filter((k) => !isSpotifyDj(String(k).replace(/^sp:/, ''))),
  };
}
const orderedKeys = (keys, saved) => {
  const rank = (k) => { const i = saved.indexOf(k); return i < 0 ? 1e6 + keys.indexOf(k) : i; };
  return [...keys].sort((a, b) => rank(a) - rank(b));
};

// Playlists and albums opened lately, newest first (their covers and names, for Quick picks).
const MAX_RECENT_LISTS = 12;
let homeRecent = stored('homeRecent', []);
function noteRecent(item) {
  const id = browseIdOf(item);
  if (!id || isArtistItem(item) || item.mix || !item.title) return;
  const keep = { title: item.title, subtitle: item.subtitle || '', art: item.art || '', endpoint: item.endpoint };
  homeRecent = [keep, ...homeRecent.filter((i) => browseIdOf(i) !== id)].slice(0, MAX_RECENT_LISTS);
  store('homeRecent', homeRecent);
}

// Artists and albums opened lately, newest first, for the Search screen. An artist opened from a line of
// text has no picture yet: it's filled in when their page is here.
const Opened = (() => {
  const MOST = 16;
  const list = () => { const v = stored('openedLately', []); return Array.isArray(v) ? v.filter((i) => i && i.title && browseIdOf(i)) : []; };
  function note(item, art) {
    const id = browseIdOf(item);
    if (!item.title || !/^(UC|MPRE)/.test(id)) return;
    const had = list().find((i) => browseIdOf(i) === id);
    const keep = { title: item.title, subtitle: item.subtitle || (had && had.subtitle) || '', art: safeArt(art || item.art) || (had && had.art) || '', endpoint: item.endpoint, artists: item.artists || (had && had.artists) || [] };
    store('openedLately', [keep, ...list().filter((i) => browseIdOf(i) !== id)].slice(0, MOST));
    if (typeof Search !== 'undefined') Search.refreshStart();
  }
  return { list, note };
})();

// ---------- when the music stopped (Home, under the cover) ----------
const STOP_SHOWN_AFTER_MS = 10 * 60 * 1000; // (a pause of a moment is still just "Paused")
function stoppedLabel() {
  const at = Number(stored('heardAt', 0));
  if (!stopTimeOn || !at) return '';
  const when = new Date(at), today = new Date(); today.setHours(0, 0, 0, 0);
  const days = Math.round((today - new Date(when.getFullYear(), when.getMonth(), when.getDate())) / 86400000);
  const time = when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (days === 0) return `Stopped today at ${time}`;
  if (days === 1) return `Stopped yesterday at ${time}`;
  return `Stopped on ${when.getDate()}.${when.getMonth() + 1}. at ${time}`;
}
// When the music stopped, if that's a while ago. (Playing or just paused, the play button says it.)
function heroContext(s) {
  return !s.playing && (resuming || !s.title || Date.now() - Number(stored('heardAt', 0)) > STOP_SHOWN_AFTER_MS) ? stoppedLabel() : '';
}
function showHeroContext(s) {
  const text = heroContext(s);
  setText($('heroLabel'), text);
  if ($('heroLabel').hidden === !!text) $('heroLabel').hidden = !text;
  if (typeof Crate !== 'undefined') Crate.render();
}

// ---------- what can sit on Home: lists, mixed playlists and songs, all as the same kind of entry ----------
const isSpotifyId = (id) => /^sp:[A-Za-z0-9]{22}:/.test(String(id));
const songsText = (n) => (n === 1 ? '1 song' : `${n} songs`);

// A song from Spotify: its album and title are what the Spotify page needs (as when a song carries on after a restart).
function playSpotifyId(x) {
  const sp = /^sp:([A-Za-z0-9]{22}):(.+)$/.exec(String(x.id));
  if (!sp) return;
  if (!$('spotifyOn').checked || offline) { playWithoutSpotify({ id: x.id, title: sp[2], artist: x.artist || '', dur: x.dur || 0 }); return; }
  if (MainList.takesSpotify({ albumId: sp[1], title: sp[2], artist: x.artist }, () => playSpotifyId(x))) return;
  if (typeof Mixes !== 'undefined') Mixes.onPlayAsked();
  startOnSpotify(SongRadio.ask({ album: sp[1], track: '', title: sp[2] }, SongRadio.wanted()), { id: x.id, title: sp[2], artist: x.artist || '', dur: x.dur || 0 });
}

// A whole playlist or album: its own play address, the playlist on YouTube, or the first song of its page.
function playList(item) {
  if (item.mix) { Mixes.play(item.mix); return; }
  if (offline) { openItem(item); return; }
  const id = browseIdOf(item);
  if (item.play) { MainList.asIs(() => playItem(item)); return; }
  if (id.startsWith('VL')) {
    send('play', 0, JSON.stringify({ watchPlaylistEndpoint: { playlistId: id.slice(2) } }));
    return;
  }
  fetchData({ kind: 'browse', browseId: id, params: item.endpoint.browseEndpoint.params }).then((m) => {
    const songs = m.ok ? (m.shelves || []).flatMap((s) => s.items).filter((i) => !(i.endpoint && i.endpoint.browseEndpoint)) : [];
    if (!songs.length) { toast('Could not load this. Try again in a moment.'); return; }
    MainList.asIs(() => playItem(songs[0])); // (the whole of it, not that one song)
  });
}

const listEntry = (item) => ({ key: 'l:' + browseIdOf(item), item, title: item.title, cover: (img, size) => setItemCover(img, item, size), open: () => openItem(item), play: isArtistItem(item) ? null : () => playList(item) });
const mixEntry = (m) => {
  const item = { mix: m.id, title: m.name, subtitle: '', art: '' };
  const cover = (img, size) => setItemCover(img, Mixes.coverItem(m), size);
  return { key: 'm:' + m.id, item, mix: m, get drawn() { return Covers.has('m:' + m.id); }, title: m.name, cover, sub: (m.auto ? 'Updates by itself · ' : 'Mixed · ') + songsText(m.songs.length), open: () => Mixes.open(m), play: m.songs.length ? () => Mixes.play(m.id) : null };
};
// (A mixed playlist's cover is its first song's: a row or tile kept from before is made again when it changes.)
const coverKey = (m) => (Covers.has('m:' + m.id) ? 'made here' : (Mixes.coverOf(m) || { url: '' }).url);
function songEntry(x) {
  // (`song`, not `item`: its id means nothing to YouTube Music.)
  if (isSpotifyId(x.id)) return { key: 's:' + x.id, sp: true, song: x, title: x.title, sub: ArtistNames.once(x.artist), cover: (img, size) => setCover(img, x.art, size), open: () => playSpotifyId(x), play: () => playSpotifyId(x) };
  const item = { id: x.id, title: x.title, subtitle: x.artist, art: x.art, artists: x.artists || [], album: null, endpoint: { watchEndpoint: { videoId: x.id } } };
  return { key: 's:' + x.id, item, record: x, title: x.title, cover: (img, size) => setCover(img, x.art, size, x.id), open: () => playItem(item), play: () => playItem(item) };
}
// Whatever YouTube put on Home or in a playlist: a list opens, a song plays.
function entryOfItem(item) {
  if (browseIdOf(item)) return listEntry(item);
  return { key: 's:' + (item.id || item.title), item, title: item.title, open: () => openItem(item), play: () => playItem(item) };
}

// ---------- a row of square covers ----------
const calmMotion = Motion.calm; // (Settings > Animations too, not only Windows' own setting)
const SQ_GAP = 20;
const rowWatch = new ResizeObserver((list) => list.forEach((x) => x.target.syncArrows && x.target.syncArrows()));

// (`home`: a song in one of Home's rows, which can be removed from there. Search shows these cards too.)
function sqCard(e, home) {
  const wrap = make('div', 'sq');
  let main;
  // (`record`: the song as the stats have it, which says who sings it even without links to the artists.)
  if (e.item && !e.mix) main = card(e.item, home && e.item.id && !browseIdOf(e.item) ? { end: [HomeRemoved.entry(e.record || e.item)] } : undefined);
  else {
    // (A mixed playlist, or a song or playlist from Spotify, or an artist: no YouTube menu, which would send them the wrong ids.)
    main = make('button', 'card');
    main.type = 'button';
    main.addEventListener('click', e.open);
    if (e.song) attachEntries(main, () => spotifySongEntries(e.song, home ? [HomeRemoved.entry(e.song)] : []));
    const img = coverBox(e, 'cardart', 480);
    if (e.round) { img.classList.add('round'); wrap.classList.add('artistsq'); }
    const sub = make('span', 't2', e.sub || '');
    if (e.mix || e.tr) sub.dataset.tr = '';
    const txt = make('span', 'txt');
    const t1 = make('span', 't1', e.title);
    txt.append(t1, sub);
    main.append(img, txt);
  }
  wrap.append(main);
  if (e.play) {
    const b = make('button', 'sqplay');
    b.type = 'button';
    b.setAttribute('aria-label', 'Play: ' + e.title);
    b.title = 'Play';
    b.append(svgIcon('play', 'fi'));
    b.addEventListener('click', (ev) => { ev.stopPropagation(); e.play(); });
    wrap.append(b);
  }
  return wrap;
}

// The arrows show only when the row is wider than the window, and each stops at its end.
function wireArrows(sc, prev, next) {
  const sync = () => {
    const over = sc.scrollWidth > sc.clientWidth + 1;
    if (prev.hidden === over) prev.hidden = next.hidden = !over;
    prev.disabled = sc.scrollLeft <= 1;
    next.disabled = sc.scrollLeft + sc.clientWidth >= sc.scrollWidth - 1;
  };
  sc.syncArrows = sync;
  sc.addEventListener('scroll', sync, { passive: true });
  const page = (dir) => {
    const first = sc.firstElementChild, pitch = (first ? first.getBoundingClientRect().width : 160) + SQ_GAP;
    sc.scrollBy({ left: dir * Math.max(pitch, Math.floor(sc.clientWidth / pitch) * pitch), behavior: calmMotion.matches ? 'auto' : 'smooth' });
  };
  prev.addEventListener('click', () => page(-1));
  next.addEventListener('click', () => page(1));
  rowWatch.observe(sc);
}

function rowHead(title, notr, seeAll) {
  const head = make('div', 'rowhead');
  const h = make('h2', 'sec', title);
  if (notr) h.dataset.notr = '';
  head.append(h);
  if (seeAll) {
    const more = make('button', 'textbtn', 'See all');
    more.type = 'button';
    more.setAttribute('aria-label', 'See all: ' + title);
    more.addEventListener('click', seeAll);
    head.append(more);
  }
  return head;
}

// One row, or nothing at all when there is nothing to put in it.
function homeRow(title, entries, opts = {}) {
  if (!entries.length) return null;
  const sec = make('section', 'homerow');
  const head = rowHead(title, opts.notr, opts.seeAll);
  const arrow = (dir, label) => {
    const b = make('button', 'ib round rowarrow ' + (dir < 0 ? 'prev' : 'next'));
    b.type = 'button';
    b.hidden = true;
    b.setAttribute('aria-label', label);
    b.title = label;
    b.append(svgIcon('expand'));
    return b;
  };
  const prev = arrow(-1, 'Scroll left'), next = arrow(1, 'Scroll right');
  head.append(prev, next);
  const sc = make('div', 'sqrow');
  sc.append(...entries.map((e) => sqCard(e, opts.home)));
  sec.append(head, sc);
  wireArrows(sc, prev, next);
  return sec;
}

// Cards in the same size while a row is still coming.
function skeletonRow(title, notr) {
  const sec = make('section', 'homerow skel');
  sec.setAttribute('aria-busy', 'true');
  const sc = make('div', 'sqrow');
  for (let i = 0; i < 12; i++) {
    const c = make('div', 'sq skelcard');
    c.append(make('i', 'skelart'), make('i', 'skelln'), make('i', 'skelln short'));
    sc.append(c);
  }
  sec.append(rowHead(title, notr), sc);
  return sec;
}

// Replaces what a slot holds only when it differs, so rows that stay keep where they were scrolled to.
function setNodes(slot, nodes) {
  const now = [...slot.children];
  if (now.length === nodes.length && now.every((n, i) => n === nodes[i])) return;
  slot.replaceChildren(...nodes);
}
const rowCache = new Map();
function cachedRow(name, sig, build) {
  const c = rowCache.get(name);
  if (c && c.sig === sig) return c.node;
  const node = build();
  rowCache.set(name, { sig, node });
  return node;
}

// ---------- Spotify playlists on Home ----------
// Asked the way linking a playlist asks (PlLink: the Web API when it's signed in, else the library beside the
// Spotify page), at most every 30 minutes, a moment after Home shows: Home never waits for it. Kept with the time
// it was asked; when Spotify is off, not signed in or doesn't answer, nothing shows and nothing is said.
const SP_HOME_STALE = 30 * 60000, SP_HOME_RETRY = 5 * 60000, SP_ROWS_STALE = 6 * 3600000;
const SP_HOME_V = 4; // (lists kept before 4 are short and have no covers: asked for again)
let homeSpotify = stored('homeSpotify', { at: 0, lists: [] });
let spHomeAsking = false, spHomeTried = 0, spHomeEarly = 0, spHomeWhy = '';
const spotifyHomeLists = () => ($('spotifyOn').checked && homeSpotify && Array.isArray(homeSpotify.lists) ? homeSpotify.lists : []);
const spotifySongLists = () => spotifyHomeLists().filter((p) => !isSpotifyDj(p.id)); // (those with songs: all but the DJ)
// How many songs one has: Spotify's page doesn't say in its list, so telnes remembers it from the last time the whole
// playlist was read (its own page, a row on Home). 0: not known.
const hadCount = (id) => ((homeSpotify.lists || []).find((p) => p.id === id) || {}).count || 0;
function noteSpotifyCounts(counts, onlyMissing = false) {
  let changed = false;
  for (const p of homeSpotify.lists || []) {
    const n = counts.get(p.id);
    if (!n || n === p.count || (onlyMissing && p.count)) continue;
    p.count = n;
    changed = true;
  }
  if (!changed) return;
  store('homeSpotify', homeSpotify);
  Playlists.render();
}
function refreshHomeSpotify() {
  if (spHomeAsking || offline || typeof PlLink === 'undefined' || !$('spotifyOn').checked) return;
  const now = Date.now();
  if ((homeSpotify.v === SP_HOME_V && now - homeSpotify.at < SP_HOME_STALE) || now - spHomeTried < SP_HOME_RETRY) return;
  spHomeAsking = true;
  spHomeTried = now;
  PlLink.homeLists().then((r) => {
    if (!r || !r.ok || !Array.isArray(r.lists)) {
      spHomeWhy = (r && r.why) || 'failed';
      // (While telnes starts, Spotify's page is often not ready yet: asked again soon, a few times.)
      if (spHomeEarly++ < 6) { spHomeTried = 0; setTimeout(refreshHomeSpotify, 15000); }
      return;
    }
    const lists = r.lists.filter((p) => /^[A-Za-z0-9]{22}$/.test(String(p.id)) && typeof p.name === 'string' && p.name && p.name.length <= 150).slice(0, 200)
      .map((p) => ({ id: p.id, name: p.name, art: safeArt(p.art) || '', count: Number(p.count) || hadCount(p.id), ...(p.mine === false ? { mine: false } : {}) }));
    homeSpotify = { v: SP_HOME_V, at: Date.now(), lists };
    store('homeSpotify', homeSpotify);
    Playlists.drawBar();
    renderHomeLocal();
    if (typeof MainList !== 'undefined') MainList.countsKept().then((counts) => noteSpotifyCounts(counts, true));
  }).catch(() => {}).finally(() => { spHomeAsking = false; SpLists.render(); });
}
// What the Playlists page says about them (splists.js).
const spotifyListsState = () => ({ on: $('spotifyOn').checked, read: homeSpotify.at > 0, offline, tries: spHomeEarly, why: spHomeWhy });
function askSpotifyListsAgain() {
  spHomeTried = spHomeEarly = 0;
  spHomeWhy = '';
  SpLists.render();
  refreshHomeSpotify();
}
// A Spotify playlist on Spotify's own page: "Open in Spotify". A click on one opens it in telnes (sppage.js). (The DJ's page starts it.)
function openSpotifyList(id) {
  if (!$('spotifyOn').checked || offline) { toast(noSpotify('this playlist can\'t open')); return; }
  send('spotifyList', 0, JSON.stringify({ playlist: id }));
}
function playSpotifyTrack(x) {
  if (!$('spotifyOn').checked || offline) { playWithoutSpotify({ id: `sp:${x.albumId}:${x.title}`, title: x.title, artist: x.artist || '', dur: x.dur || 0 }); return; }
  if (MainList.takesSpotify(x, () => playSpotifyTrack(x))) return;
  if (typeof Mixes !== 'undefined') Mixes.onPlayAsked();
  startOnSpotify(SongRadio.ask({ album: x.albumId, track: x.id, title: x.title }, SongRadio.wanted(x)), { id: `sp:${x.albumId}:${x.title}`, title: x.title, artist: x.artist || '', dur: x.dur || 0 });
}
// "Start radio" in a Spotify song's menu: the song, then Spotify's own radio for it (songradio.js).
function playSpotifyRadio(x) {
  const song = { id: x.id, title: x.title, artist: x.artist || '', dur: x.dur || 0 };
  if (!$('spotifyOn').checked || offline) { playWithoutSpotify(song); return; }
  if (typeof Mixes !== 'undefined') Mixes.onPlayAsked();
  startOnSpotify(SongRadio.ask(placeOnSpotify(x), true), song);
}
const spListItem = (p) => ({ sp: p.id, title: p.name, art: p.art });
// (`art` is Spotify's own picture, so there's none once a cover was made in telnes: Spotify's rules aren't for that one.
// Asked each time, as Search keeps these for a while.)
const spListEntry = (p) => ({
  key: 'sp:' + p.id, get drawn() { return Covers.has('sp:' + p.id); }, get art() { return this.drawn ? '' : p.art; }, title: p.name, sub: 'Spotify' + (p.count ? ' · ' + songsText(p.count) : ''), tr: true, spotify: true, count: p.count || 0, icon: 'spotify',
  get cover() { return p.art || this.drawn ? (img, size) => setItemCover(img, spListItem(p), size) : null; }, open: () => SpPage.open(p), play: null,
});
const spSongEntry = (x) => ({ key: 'sps:' + x.id, song: { id: `sp:${x.albumId}:${x.title}`, track: x.id, title: x.title, artist: x.artist || '', dur: x.dur || 0, art: x.art || '' }, title: x.title, sub: ArtistNames.once(x.artist), icon: 'spotify', cover: x.art ? (img, size) => setCover(img, x.art, size) : null, open: () => playSpotifyTrack(x), play: () => playSpotifyTrack(x) });

// ---------- a cover for a row card or tile: the picture, or (none yet) a quiet panel with a mark or letter ----------
function coverBox(e, cls, size) {
  if (e.cover) {
    const img = make('img', cls);
    img.alt = '';
    img.loading = 'lazy';
    e.cover(img, size);
    return img;
  }
  if (!e.letter && /\b(cardart|plart)\b/.test(cls)) {
    const img = make('img', cls);
    img.alt = '';
    bareCover(img, e.icon === 'spotify' ? 'playlists' : e.icon);
    return img;
  }
  const ph = make('span', cls + ' ph');
  ph.setAttribute('aria-hidden', 'true');
  if (e.letter) ph.textContent = e.letter; else ph.append(svgIcon(e.icon || 'playlists', 'fi'));
  return ph;
}

// ---------- the rows made from telnes' own data: they don't wait for YouTube ----------
const HOME_ROW_ITEMS = 20, HOME_STALE = 30 * 60000;
const songsOfShelves = (shelves) => shelves.flatMap((s) => s.items).filter((i) => !(i.endpoint && i.endpoint.browseEndpoint));
// Rows that are fetched: the skeleton shows in their place until they are here (all of them fetched at once);
// nothing in it, nothing shown. A failed one is tried again after half a minute (or `again` ms).
const lazyRows = new Map(); // key -> the row (a skeleton while it comes, null when empty)
const lazySongs = new Map(); // key -> { all, shown, draw }: the songs of a row that came, for drawing it again without asking
const songsForRow = (all) => all.filter((x) => !removedFromHome(x)).slice(0, HOME_ROW_ITEMS);
function redrawLazyRows() {
  for (const [key, r] of lazySongs) {
    if (!lazyRows.has(key)) { lazySongs.delete(key); continue; }
    const shown = songsForRow(r.all);
    if (sameItems(shown, r.shown)) continue;
    r.shown = shown;
    lazyRows.set(key, r.draw(shown));
  }
}
const sameItems = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
let lazyAt = Date.now();
function lazyRow(key, title, notr, load) {
  if (lazyRows.has(key)) return lazyRows.get(key);
  const wait = skeletonRow(title, notr);
  lazyRows.set(key, wait);
  lazySongs.delete(key);
  const done = ({ songs = [], draw = () => null, failed, again = 30000 }) => {
    if (lazyRows.get(key) !== wait) return;
    const shown = songsForRow(songs), row = draw(shown);
    lazyRows.set(key, row);
    if (!failed) lazySongs.set(key, { all: songs, shown, draw });
    if (failed) setTimeout(() => { if (lazyRows.get(key) === row) lazyRows.delete(key); }, again);
    if (!row) { wait.remove(); return; }
    wait.replaceWith(row);
    if (row.isConnected && current === 'home') Motion.reveal(row);
  };
  load().then(done, () => done({ failed: true }));
  return wait;
}
function chosenPlaylistRow(item) {
  const id = browseIdOf(item);
  return lazyRow('pl:' + id, item.title, true, async () => {
    const query = { kind: 'browse', browseId: id, params: item.endpoint.browseEndpoint.params };
    const key = Lists.keyOf(query), kept = key && Lists.get(key);
    const m = kept ? { ok: true, shelves: kept.shelves } : await fetchData(query);
    return { songs: m.ok ? songsOfShelves(m.shelves) : [], draw: (songs) => homeRow(item.title, songs.map(entryOfItem), { home: true, notr: true, seeAll: () => openItem(item) }), failed: !m.ok };
  });
}
function likedRow() {
  const draw = (songs) => homeRow('Liked songs', songs.map(entryOfItem), { home: true });
  const kept = Lists.get('liked');
  if (kept) {
    const songs = songsForRow(songsOfShelves(kept.shelves).filter((i) => i.id));
    return cachedRow('liked', songs.map((i) => i.id).join(','), () => draw(songs));
  }
  return lazyRow('liked', 'Liked songs', false, async () => {
    const m = await fetchData({ kind: 'liked' });
    return { songs: m.ok ? songsOfShelves(m.shelves).filter((i) => i.id) : [], draw, failed: !m.ok };
  });
}
function spotifyListRow(p) {
  if (isSpotifyDj(p.id)) return null; // (reading its page would start it)
  return lazyRow('sp:' + p.id, p.name, true, async () => {
    const kept = (stored('homeSpotifyRows', {}) || {})[p.id];
    let songs = kept && kept.v === SP_HOME_V && Date.now() - kept.at < SP_ROWS_STALE ? kept.songs : null, failed = false;
    if (!songs) {
      const r = typeof PlLink !== 'undefined' ? await PlLink.homeSongs(p.id) : null;
      if (r && r.ok && Array.isArray(r.songs)) {
        songs = r.songs.filter((x) => x.id && x.albumId && x.title).slice(0, HOME_ROW_ITEMS * 2).map((x) => ({ id: x.id, title: x.title, artist: x.artist || '', albumId: x.albumId, art: safeArt(x.art) || '' })); // (more than the row shows: some may be removed from Home)
        const chosen = homeChoice().spPlaylists, all = stored('homeSpotifyRows', {}) || {};
        Object.keys(all).forEach((k) => { if (!chosen.includes(k)) delete all[k]; });
        all[p.id] = { v: SP_HOME_V, at: Date.now(), songs };
        store('homeSpotifyRows', all);
      } else { songs = []; failed = true; }
    }
    // (Reading it opens it on Spotify's page, so one that can't be read isn't tried again at once.)
    // (`at`: its place in the playlist, whichever of them are shown.)
    return { songs: songs.map((x, at) => ({ ...x, list: p.id, listName: p.name, at })), draw: (shown) => homeRow(p.name, shown.map(spSongEntry), { home: true, notr: true, seeAll: () => SpPage.open(p) }), failed, again: SP_HOME_RETRY };
  });
}

// The artists most played, as round pictures: the artist's own picture when it is known (see stats.js), else
// the cover of their top song, else their first letter.
const artistPicTried = new Set();
function artistEntry(a, pics) {
  const pic = a.browseId && pics[a.browseId];
  const art = safeArt((pic && pic.art) || a.art);
  const open = () => {
    if (a.browseId) openArtist(linkItem({ name: a.name, browseId: a.browseId }));
    else Search.run(a.name);
  };
  return { key: 'a:' + (a.browseId || a.name), title: a.name, sub: '', round: true, letter: ([...a.name][0] || '?').toUpperCase(), cover: art ? (img, size) => setCover(img, art, size) : null, open, play: null };
}
const topArtistsTitle = (all) => (all ? 'Your top artists of all time' : 'Your top artists this month');
function topArtistsRow(all) {
  const top = Stats.top(all ? 0 : 30, HOME_ROW_ITEMS).artists;
  const pics = artistPics();
  const missing = top.filter((a) => a.browseId && !pics[a.browseId] && !artistPicTried.has(a.browseId)).slice(0, 8);
  if (missing.length) {
    missing.forEach((a) => artistPicTried.add(a.browseId));
    Promise.resolve(fetchArtistPics(missing, { isConnected: false, children: [] })).then(() => { rowCache.delete('topArtists'); renderHomeRows(); }, () => {});
  }
  const sig = (all ? 'a' : 'm') + top.map((a) => a.name + a.browseId + ((pics[a.browseId] && pics[a.browseId].art) || a.art)).join('|');
  return cachedRow('topArtists', sig, () => homeRow(topArtistsTitle(all), top.map((a) => artistEntry(a, pics))));
}

// ---------- the rows in order ----------
// What YouTube Music's Home brought: its first shelf is "Listen again", the others are rows to switch on.
const homeYt = { loaded: false, listen: null, skel: null, shelves: new Map() };
// (Without an account that shelf is YouTube Music's own choice: nothing in it was ever played here.)
const listenTitle = () => (homeLoaded === 'out' ? 'From YouTube Music' : 'Listen again');
function ytShelfRow(title) {
  if (!homeYt.loaded) return null;
  if (!homeYt.shelves.has(title)) {
    const s = homeShelves.slice(1).find((x) => x.title === title);
    homeYt.shelves.set(title, s ? homeRow(s.title, s.items.map(entryOfItem), { home: true, notr: true }) : null);
  }
  return homeYt.shelves.get(title);
}
// The keys of the rows that are on, in the usual order (the saved order is applied after).
function homeKeys(choice) {
  const keys = HOME_BUILTIN.filter((k) => choice[k]);
  choice.playlists.forEach((id) => keys.push('pl:' + id));
  choice.spPlaylists.forEach((id) => keys.push('sp:' + id));
  choice.shelves.forEach((t) => keys.push('yt:' + t));
  return keys;
}
// The rows that come from the listening stats: what each is called, and its songs.
// ("Listen again" is one of them while telnes picks the covers: crate.js. No songs: it's YouTube Music's row.)
function statsRow(key, all) {
  if (key === 'listenAgain') return { title: 'Listen again', songs: typeof Crate !== 'undefined' ? Crate.listenAgain() : [] };
  if (key === 'recent') return { title: 'Recently played', songs: Stats.recent(HOME_ROW_ITEMS, 90, removedFromHome) }; // (as the Recently played tab: only songs that counted as played)
  if (key === 'topSongs') return { title: all ? 'Your top songs of all time' : 'Your top songs this month', songs: Stats.top(all ? 0 : 30, HOME_ROW_ITEMS, removedFromHome).songs };
  const songs = Stats.forgotten(HOME_ROW_ITEMS, removedFromHome);
  return { title: 'Not played lately', songs: songs.length < 4 ? [] : songs };
}
// (On "Not played lately" and "Listen again" a Spotify song gets no play button over its cover: Spotify's rules. Pressing the cover plays it.)
const statsCards = (key, songs) => songs.map(songEntry).map((e) => (['forgotten', 'listenAgain'].includes(key) && e.sp && !SpotifyCovers.free ? { ...e, play: null } : e));
function buildHomeRow(key, choice) {
  switch (key) {
    case 'listenAgain':
    case 'recent':
    case 'topSongs':
    case 'forgotten': {
      const { title, songs } = statsRow(key, choice.topAll);
      if (key === 'listenAgain' && !songs.length) return homeYt.loaded ? homeYt.listen : homeYt.skel;
      return cachedRow(key, title + songs.map((x) => x.id + (key === 'topSongs' ? x.plays : '')).join(','), () => homeRow(title, statsCards(key, songs), { home: true }));
    }
    case 'topArtists': return topArtistsRow(choice.topAll);
    case 'liked': return likedRow();
    case 'myLists': return typeof Crate !== 'undefined' ? Crate.playlists() : null;
  }
  const id = key.slice(3);
  if (key.startsWith('pl:')) { const item = railItems.find((i) => browseIdOf(i) === id && !isHidden(i)); return item ? chosenPlaylistRow(item) : null; }
  if (key.startsWith('sp:')) { const p = spotifyHomeLists().find((x) => x.id === id); return p ? spotifyListRow(p) : null; }
  if (key.startsWith('yt:')) return ytShelfRow(id);
  return null;
}
let homeNodes = new Map(); // key -> the row on Home now
function renderHomeRows(stay = false) {
  if (typeof Stats === 'undefined' || typeof Lists === 'undefined') return;
  const choice = homeChoice(), songsIn = (row) => row.querySelector('.sqrow');
  const next = new Map(orderedKeys(homeKeys(choice), choice.order).map((k) => [k, buildHomeRow(k, choice)]).filter(([, row]) => row));
  // (`stay`: a row drawn anew goes on from where the one before was scrolled to.)
  const at = stay ? [...homeNodes].map(([k, row]) => [k, songsIn(row) ? songsIn(row).scrollLeft : 0]).filter(([k, x]) => x && next.has(k)) : [];
  setNodes($('homeRows'), [...next.values()]);
  homeNodes = next;
  at.forEach(([k, x]) => { const songs = songsIn(next.get(k)); if (songs) songs.scrollLeft = x; });
}
function renderHomeLocal() {
  if (typeof Crate !== 'undefined') Crate.render(true);
  renderHomeRows();
}
if (typeof Mixes !== 'undefined') Mixes.onChange(renderHomeLocal);

// (`homeAll`: as YouTube Music sent them. `homeShelves`: without what's hidden from Home, which can come back.)
let homeAll = [], homeShelves = [], homeRequest = null, homeLocalReady = false;
function loadHome() {
  lazyRows.clear();
  lazyAt = Date.now();
  Object.assign(homeYt, { loaded: false, here: false, listen: null, skel: skeletonRow(listenTitle()), shelves: new Map() });
  renderHomeRows();
  load({ kind: 'home' }, $('homeBody'), null, { home: true });
  // (Its "Loading…" note isn't wanted: the rows are on their way.)
  const note = $('homeBody').firstElementChild;
  if (note && note.classList.contains('note')) note.remove();
  setTimeout(refreshHomeSpotify, 1500);
}
// (YouTube didn't answer: its rows just stay away.)
// YouTube didn't answer though the internet is there (a slow start, a hiccup): asked again a few times. Without
// internet, setOffline asks once it's back.
const HOME_AGAIN_MS = [5000, 30000, 120000];
let homeTries = 0;
function homeYtFailed(m) {
  if (!m.offline && homeTries < HOME_AGAIN_MS.length) {
    setTimeout(() => { if (!offline && !homeYt.listen) loadHome(); }, HOME_AGAIN_MS[homeTries++]);
    if (homeTries === HOME_AGAIN_MS.length) send('uiProblem', 0, `home not loaded from YouTube Music, 3 times: ${m.error || 'no answer'}`);
  }
  Object.assign(homeYt, { loaded: true, here: false, listen: null, shelves: new Map() });
  renderHomeRows();
  if (typeof Crate !== 'undefined') Crate.render();
}

function sortHome() {
  homeShelves = homeAll.map((s) => ({ ...s, items: s.items.filter((i) => !hiddenFromHome(i)) })).filter((s) => s.items.length);
  if (!homeYt.here) return; // (asked for again, or not answered: these are the ones from before)
  const [first] = homeShelves;
  Object.assign(homeYt, { listen: first ? homeRow(listenTitle(), songsFirst(first.items).slice(0, 24).map(entryOfItem), { home: true }) : null, shelves: new Map() });
}
function renderHome(shelves, req) {
  homeRequest = req;
  homeTries = 0;
  homeAll = shelves;
  homeYt.loaded = homeYt.here = true;
  sortHome();
  renderHomeRows();
  if (typeof Crate !== 'undefined') Crate.render();
  if (homeYt.listen && homeYt.listen.isConnected && req.options.scrollTo === undefined) Motion.reveal(homeYt.listen);
}

// A very long list appears at once and fills in behind the scenes, so opening it never freezes.
const ROWS_AT_ONCE = 120, ROWS_PER_STEP = 200, ROW_HEIGHT = 56;
function addInSteps(list, items, add, scrollTo) {
  let at = Math.max(ROWS_AT_ONCE, Math.ceil(scrollTo / ROW_HEIGHT) + ROWS_AT_ONCE);
  // (While rows are still coming, a sorted playlist waits before asking for the next batch: playsort.js.)
  list.filling = at < items.length;
  add(items.slice(0, at));
  const more = () => {
    if (at >= items.length || !list.isConnected) return;
    if (at + ROWS_PER_STEP >= items.length) list.filling = false;
    add(items.slice(at, at + ROWS_PER_STEP));
    at += ROWS_PER_STEP;
    setTimeout(more, 16);
  };
  setTimeout(more, 60);
}

// Songs of an album or playlist are one long list; other shelves of albums and playlists scroll
// sideways (or wrap into a grid in the library), and other songs fill the width.
function renderShelf(shelf, options, path) {
  const wrap = make('section', 'shelf');
  if (shelf.title && !options.tracks) {
    if (options.artist && shelf.seeAll) {
      const head = make('div', 'shelfhead');
      const more = make('button', 'textbtn', 'See all');
      more.type = 'button';
      more.setAttribute('aria-label', 'See all: ' + shelf.title);
      more.addEventListener('click', () => openDetail({ title: shelf.title, subtitle: artistItem ? artistItem.title : '', art: '', endpoint: shelf.seeAll, notYours: true }));
      head.append(make('h2', 'sec', shelf.title), more);
      wrap.append(head);
    } else wrap.append(make('h2', 'sec', shelf.title));
  }
  const opens = shelf.items.filter((i) => i.endpoint && i.endpoint.browseEndpoint).length;
  let list, addItems;
  if (opens > shelf.items.length / 2) {
    list = make('div', options.library || options.tracks ? 'grid' : 'cards');
    addItems = (items) => list.append(...(options.library ? items.filter((i) => !isHidden(i)).map(Playlists.albumCard) : items.map(card)));
  } else if (options.tracks) {
    list = make('div', 'tracks');
    let number = 0;
    // Lists can open with a "Shuffle all" row, which isn't a song: the Shuffle button covers that.
    addItems = (items) => list.append(...items.filter((i) => i.id || browseIdOf(i)).map((i) => trackRow(i, ++number, options.art, options)));
  } else {
    list = make('div', 'rows');
    addItems = (items) => list.append(...(options.history ? items : songsFirst(items)).map((i) => (options.history && i.historyToken ? historyRow(i) : songRow(i, () => openItem(i)))));
  }
  if (options.tracks) addInSteps(list, shelf.items, addItems, options.scrollTo || 0);
  else addItems(shelf.items);
  wrap.append(list);
  addLoadMore(list, shelf.more, path, addItems);
  return wrap;
}

const openDetail = (item) => openPage(item, fillDetail, $('detailArt'));

// The page of a playlist, an album or an artist. The cover on what was pressed flies into the page's head, wherever
// that was, if it's the same picture (or the same playlist's, whose own cover is still being drawn).
function openPage(item, fill, art) {
  const cover = Motion.pressedCover(), key = cover && cover.item && itemKey(cover.item);
  rememberScreen();
  const left = visited.at(-1);
  fill(item);
  if (!cover) return;
  if (!samePicture(art.src, cover.src) && (!key || key !== itemKey(item))) return;
  cover.same = (img) => samePicture(img.src, cover.src) || (!!key && !!img.coverItem && itemKey(img.coverItem) === key);
  cover.opened = itemKey(item);
  left.cover = cover;
  Motion.connect(cover, art);
}

function fillDetail(item, scrollTo = 0) {
  $('detailArt').coverItem = null; // (the page before's: a cover made for that one isn't for this)
  $('detailArt').dataset.coverId = '';
  $('detailRename').hidden = $('detailLink').hidden = $('detailSpotify').hidden = $('detailPair').hidden = $('detailMake').hidden = $('detailMore').hidden = true;
  $('detailLast').textContent = '';
  $('detailPlay').hidden = $('detailShuffle').hidden = $('detailPlay').disabled = $('detailShuffle').disabled = false;
  if (item.mix) { Mixes.fill(item, scrollTo); return; }
  if (item.sp) { SpPage.fill(item, scrollTo); return; }
  detailItem = item;
  const id = browseIdOf(item);
  // (Opened from a link, there may be a cover YouTube is still to tell: a plain square until it has.)
  $('detailArt').hidden = false;
  if (item.art || item.subtitle || Covers.has(id)) setItemCover($('detailArt'), item, 680); else bareCover($('detailArt'), '');
  MotionCovers.show($('detailArt'), null);
  // Your own playlists have ids starting with VL; albums keep their real covers.
  $('detailCover').hidden = !id.startsWith('VL') || !!item.notYours;
  $('detailCover').onclick = () => Covers.open(id, item.title);
  $('detailTitle').textContent = item.title;
  showDetailSub(item);
  $('detailBtns').hidden = true;
  $('detailFilterBox').hidden = true;
  $('detailFilter').value = '';
  $('detailNone').hidden = true;
  switchView('detail');
  $('view-detail').scrollTop = 0;
  const browseId = item.endpoint.browseEndpoint.browseId;
  const isPlaylist = browseId.startsWith('VL');
  const playlistKey = browseId.replace(/^VL/, '');
  $('detailDelete').hidden = true;
  Downloads.showList('');
  Playlists.markPage();
  load({ kind: 'browse', browseId, params: item.endpoint.browseEndpoint.params }, $('detailBody'), (shelves, editable, header, listDownload) => {
    // (YouTube's page doesn't offer it for the person's own playlists; telnes can download any, as its menus do.)
    Downloads.showList(listDownload || (isPlaylist && shelves.some((s) => s.items.length) ? playlistKey : ''), item.title, Math.max(shelves.reduce((sum, s) => sum + s.items.length, 0), Downloads.songsIn(item.subtitle)));
    // Opened from a link, the page itself says what it looks like.
    if (header) {
      if (!item.art && header.art && !Covers.has(id)) item.art = header.art;
      if (!item.subtitle && header.subtitle) item.subtitle = header.subtitle;
      if (!(item.artists || []).length && (header.artists || []).length) item.artists = header.artists;
      showDetailSub(item);
    }
    if (isBare($('detailArt'))) setItemCover($('detailArt'), item, 680);
    Opened.note(item);
    const shown = shelves.reduce((sum, s) => sum + s.items.length, 0);
    $('detailFilterBox').hidden = shown < 12 && !shelves.some((s) => s.more);
    // A playlist of the person's own can be linked with a Spotify playlist (pllink.js).
    if (isPlaylist && !item.notYours) PlLink.showFor(item, editable);
    $('detailRename').hidden = !isPlaylist || !editable || playlistKey === 'LM' || !!item.notYours;
    $('detailRename').onclick = () => Playlists.rename(item);
    // Liked songs is a built-in list, so it can't be deleted.
    if (isPlaylist && playlistKey !== 'LM' && !item.notYours) {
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
    // Your own: how many songs and how long. (Somebody else's keeps YouTube's line, which says whose it is.)
    if (isPlaylist && (editable || playlistKey === 'LM')) {
      const whole = !shelves.some((s) => s.more), secs = songs.map((i) => lengthIn(i.time) || lengthIn(i.subtitle));
      const count = whole ? songs.filter((i) => i.id).length : Downloads.songsIn((header && header.subtitle) || item.subtitle);
      if (count) Playlists.says({ songs: count, secs: whole && secs.every(Boolean) ? secs.reduce((a, b) => a + b, 0) : 0 });
    }
    Playlists.markPage();
    // An album (not a playlist, and without a cover made here) may have an animated cover.
    const albumArtist = ((item.artists || [])[0] || {}).name;
    if (browseId.startsWith('MPRE') && !Covers.has(id) && albumArtist && songs.length && detailItem === item) {
      const year = Number((String(item.subtitle || '').match(/\b(19|20)\d\d\b/) || [])[0]) || 0;
      MotionCovers.show($('detailArt'), { artist: albumArtist, album: item.title, songs: songs.map((i) => i.title), count: songs.length, year });
    }
    const first = item.play ? item : songs[0];
    if (!first) return;
    $('detailBtns').hidden = false;
    const withList = songs.find((s) => s.playlistId);
    const playlistId = withList ? withList.playlistId : browseId.replace(/^VL/, '');
    $('detailPlay').onclick = () => { playItem(first); };
    $('detailShuffle').onclick = () => { shufflePlaylist(playlistId); };
  }, { tracks: true, art: item.art, playlistId: playlistKey, scrollTo, noThumbs: browseId.startsWith('MPRE'),
    empty: isPlaylist ? ['No songs yet', 'Songs you add to this playlist show up here.'] : undefined });
}

// The line under an album's or playlist's name, with the artist's name opening the artist.
// An album page's own line leaves the artist out ("Album • 2019"), so it's put back after the type.
function showDetailSub(item) {
  const parts = (item.subtitle || '').split(/\s*[·•]\s*/).filter(Boolean);
  const names = (item.artists || []).map((a) => a.name).filter((n) => n && !parts.some((p) => p.includes(n)));
  if (names.length) parts.splice(/^(album|single|ep|playlist)$/i.test(parts[0] || '') ? 1 : 0, 0, names.join(', '));
  fillLinked($('detailSub'), parts.join(' · '), { artists: item.artists });
}

// Filters what's loaded. Rows that don't match leave the list short, which brings the "load more"
// marker into view, so a long playlist keeps loading until the whole of it has been searched.
function applyDetailFilter() {
  const words = plainWords($('detailFilter').value);
  const rows = all('#detailBody .tracks > *');
  let shown = 0;
  rows.forEach((r) => {
    const match = words.every((w) => (r.dataset.find || '').includes(w));
    r.hidden = !match;
    if (match) shown++;
  });
  $('detailNone').hidden = !words.length || shown > 0 || !!document.querySelector('#detailBody .tracks ~ .note');
}
$('detailFilter').addEventListener('input', applyDetailFilter);
new MutationObserver(() => { if ($('detailFilter').value) applyDetailFilter(); }).observe($('detailBody'), { childList: true, subtree: true });

// ---------- artists ----------
const openArtist = (item) => openPage(item, fillArtist, $('artistArt'));

function fillArtist(item, scrollTo = 0) {
  artistItem = item;
  $('artistName').textContent = item.title;
  $('artistSub').textContent = '';
  $('artistAbout').textContent = '';
  $('artistBtns').hidden = true;
  const art = safeArt(item.art);
  $('artistArt').hidden = !art;
  if (art) setCover($('artistArt'), art, 480);
  switchView('artist');
  $('view-artist').scrollTop = 0;
  load({ kind: 'browse', browseId: browseIdOf(item) }, $('artistBody'), (shelves, editable, header) => {
    Opened.note(item, header && header.art);
    if (!header) return;
    $('artistName').textContent = header.title || item.title;
    $('artistSub').textContent = header.subtitle || '';
    $('artistAbout').textContent = header.about || '';
    if (header.art) { $('artistArt').hidden = false; setCover($('artistArt'), header.art, 480); }
    $('artistPlay').hidden = !header.play;
    $('artistRadio').hidden = !header.radio;
    $('artistPlay').onclick = () => send('play', 0, JSON.stringify(header.play));
    $('artistRadio').onclick = () => send('play', 0, JSON.stringify(header.radio));
    $('artistBtns').hidden = !header.play && !header.radio;
    refreshAmbient();
  }, { artist: true, scrollTo, empty: ['Nothing here yet', 'YouTube Music has no songs or albums on this artist\'s page.'] });
}
$('artistArt').addEventListener('load', refreshAmbient);

function afterPlaylistGone() {
  // Going back must not lead to the playlist that no longer exists.
  const goneId = browseIdOf(detailItem);
  visited = visited.filter((v) => !v.item || browseIdOf(v.item) !== goneId);
  PlLink.forget(goneId.replace(/^VL/, ''));
  Covers.forget(goneId);
  detailItem = null;
  Playlists.forget('l:' + goneId);
  switchView('library');
  loadLibrary();
  loadHome();
  loadRailLists();
}

let libraryLoaded = false;
// What the Playlists page shows (playlists.js draws the playlists; the other two tabs are lists as anywhere).
function loadLibrary() {
  libraryLoaded = true;
  load({ kind: 'playlists' }, $('libAll'), null, { take: Playlists.took });
  loadAlbums();
  loadHistory();
}
function loadAlbums() {
  load({ kind: 'albums' }, $('libAlbums'), null, { library: true, cards: true, empty: Welcome.missing() ? ['No albums yet', 'Sign in to YouTube Music and the albums you saved show up here.', { label: 'Sign in', run: () => Welcome.signIn('youtube') }] : ['No albums yet', 'Albums you save on YouTube Music show up here.', { label: 'Search for music', run: () => Search.focus() }] });
}

const loadHistory = () => RecentSongs.show(); // (its tab, when that's open: recentsongs.js)

// ---------- taking a song off your YouTube history: only from its button or menu, after you confirm ----------
function askRemoveFromHistory(item) {
  askConfirm({
    title: 'Remove from your history?', yes: 'Remove',
    text: `${item.title} comes off your YouTube Music history, on every device. Your listening stats in telnes don't change.`,
    run: () => act({ kind: 'feedback', token: item.historyToken }),
    done: () => {
      // Gone from the list at once; then the list comes again from YouTube.
      const kept = Lists.get('history');
      if (kept) {
        kept.shelves = kept.shelves.map((s) => ({ ...s, items: s.items.filter((i) => i.historyToken !== item.historyToken) }));
        kept.at = 0;
      }
      if (libraryLoaded) loadHistory();
      toast(`Removed from history: ${item.title}`);
    },
  });
}

function historyRow(item) {
  const wrap = make('div', 'rowwrap');
  wrap.append(songRow(item, () => openItem(item)), rowAction('Remove from history', CLOSE_ICON, () => askRemoveFromHistory(item)));
  return wrap;
}

// ---------- settings screen ----------
function showHiddenStatus() {
  const n = hiddenPlaylists.length;
  $('hiddenStatus').textContent = n === 0
    ? 'On the Playlists page, a playlist\'s "..." menu can hide it in telnes. Nothing is deleted from your YouTube account.'
    : n + (n === 1 ? ' playlist is' : ' playlists are') + ' hidden in this app. Nothing was deleted from your YouTube account.';
  $('showHidden').hidden = n === 0;
  HomeRemoved.showStatus();
}

function showKeyStatus(message) {
  $('keyRemove').hidden = !geminiKey;
  $('geminiKey').placeholder = geminiKey ? 'Saved. Type a new key to replace it.' : 'Paste your Gemini API key';
  $('keyStatus').textContent = message || (geminiKey ? 'Key saved and encrypted on this PC.' : 'No key saved.');
  showAiFirst();
}

$('keyForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const key = $('geminiKey').value.trim();
  if (!key) return;
  $('geminiKey').value = '';
  send('setKey', 0, key);
});
$('keyRemove').addEventListener('click', () => send('setKey', 0, ''));

// The other AIs' keys (Mistral, DeepSeek), and who is asked first when there are several.
const CHAT_AIS = { mistral: ['Mistral', 'setMistralKey'], deepseek: ['DeepSeek', 'setDeepseekKey'] };
function giveChatKeys(api) {
  if (!api || !api.setAiFirst) return;
  for (const [id, [, set]] of Object.entries(CHAT_AIS)) api[set](aiNoteSeen ? chatKeys[id] : '');
  api.setAiFirst(settings.aiFirst);
}
// What a key sends, and that the company may train on it, is said once to everyone who has a key, also one saved
// before this was said. Until it's been read no key is used; after that it's in Settings, under AI.
let aiNoteSeen = !!stored('aiNoteSeen', false), aiNoteWaits = 0;
function giveKeys(api) {
  if (!api) return;
  api.setGeminiKey(aiNoteSeen ? geminiKey : '');
  giveChatKeys(api);
}
function tellAiNote() {
  clearTimeout(aiNoteWaits);
  if (aiNoteSeen || $('aiNote').open || !(geminiKey || Object.values(chatKeys).some(Boolean))) return;
  // (Not over another dialog or the setup, and not to nobody.)
  if (document.hidden || document.querySelector('dialog[open]') || Welcome.isOpen) { aiNoteWaits = setTimeout(tellAiNote, 1500); return; }
  $('aiNote').showModal();
}
$('aiNote').addEventListener('close', () => { // (Esc too)
  aiNoteSeen = true;
  store('aiNoteSeen', true);
  giveKeys(lyricsApi());
});
$('aiNoteOk').addEventListener('click', () => $('aiNote').close());
$('aiNoteSettings').addEventListener('click', () => { $('aiNote').close(); showView('settings'); setGo.find((b) => b.dataset.setGo === 'set-ai').click(); });
all('[data-terms]').forEach((b) => b.addEventListener('click', () => send('openAiTerms', 0, b.dataset.terms)));
function showAiFirst() {
  const has = [['gemini', 'Gemini', geminiKey], ...Object.entries(CHAT_AIS).map(([id, [name]]) => [id, name, chatKeys[id]])].filter((x) => x[2]);
  $('aiFirstPanel').hidden = has.length < 2;
  $('aiFirst').replaceChildren(...has.map(([id, name]) => new Option(name, id)));
  $('aiFirst').value = has.some((x) => x[0] === settings.aiFirst) ? settings.aiFirst : has.length ? has[0][0] : '';
}
$('aiFirst').addEventListener('change', () => {
  settings.aiFirst = $('aiFirst').value;
  store('aiFirst', settings.aiFirst);
  giveChatKeys(lyricsApi());
});
function showChatStatus(id) {
  const key = chatKeys[id];
  $(id + 'Remove').hidden = !key;
  $(id + 'Key').placeholder = key ? 'Saved. Type a new key to replace it.' : `Paste your ${CHAT_AIS[id][0]} API key`;
  $(id + 'Status').textContent = key ? 'Key saved and encrypted on this PC.' : 'No key saved.';
  showAiFirst();
}
for (const [id, [, set]] of Object.entries(CHAT_AIS)) {
  $(id + 'Form').addEventListener('submit', (e) => {
    e.preventDefault();
    const key = $(id + 'Key').value.trim();
    if (!key) return;
    $(id + 'Key').value = '';
    send(set, 0, key);
  });
  $(id + 'Remove').addEventListener('click', () => send(set, 0, ''));
}

$('adblock').addEventListener('change', () => send('setAdblock', $('adblock').checked ? 1 : 0, ''));

$('trLang').value = settings.translateTo;
$('showTr').checked = settings.showTranslations;
$('lineByLine').checked = settings.lineByLine;
$('speakerColours').checked = settings.speakerColours;
$('animatedCovers').checked = settings.animatedCovers;
MotionCovers.setOn(settings.animatedCovers);
$('animatedCovers').addEventListener('change', () => {
  settings.animatedCovers = $('animatedCovers').checked;
  store('animatedCovers', settings.animatedCovers);
  MotionCovers.setOn(settings.animatedCovers);
});
// (Everything that moves in the app itself: motion.js.)
$('animations').checked = settings.animations;
Motion.setOn(settings.animations);
$('animations').addEventListener('change', () => {
  settings.animations = $('animations').checked;
  store('animations', settings.animations);
  Motion.setOn(settings.animations);
  Theme.apply(); // (the mini player's too)
});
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
$('aiModel').value = settings.aiModel;
$('aiModel').addEventListener('change', () => { settings.aiModel = $('aiModel').value; store('aiModel', settings.aiModel); wireAiHears(lyricsApi()); });
$('syllables').checked = settings.syllables;
$('syllables').addEventListener('change', () => { settings.syllables = $('syllables').checked; store('syllables', settings.syllables); applyLyricsOptions(); });
$('letterEffect').value = ['pop', 'trail'].includes(settings.letterEffect) ? settings.letterEffect : 'off';
$('letterEffect').addEventListener('change', () => { settings.letterEffect = $('letterEffect').value; store('letterEffect', settings.letterEffect); applyLyricsOptions(); });
// The Latin letters button: what a line shows with it on, and which languages it's for.
if (!Array.isArray(settings.latinOff)) settings.latinOff = [];
if (!['under', 'above', 'only'].includes(settings.latinLook)) settings.latinLook = 'auto';
$('latinLook').value = settings.latinLook;
$('latinLook').addEventListener('change', () => { settings.latinLook = $('latinLook').value; store('latinLook', settings.latinLook); applyLyricsOptions(); });
function showLatinLangs() {
  all('[data-latin]').forEach((b) => {
    const on = !settings.latinOff.includes(b.dataset.latin);
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  });
}
all('[data-latin]').forEach((b) => b.addEventListener('click', () => {
  const lang = b.dataset.latin, off = settings.latinOff;
  settings.latinOff = off.includes(lang) ? off.filter((l) => l !== lang) : [...off, lang];
  store('latinOff', settings.latinOff);
  showLatinLangs();
  applyLyricsOptions();
  if (settings.latinLetters) applyQueue(queueNow);
}));
showLatinLangs();
$('checkStyle').value = settings.checkStyle;
$('checkStyle').addEventListener('change', () => { settings.checkStyle = $('checkStyle').value; store('checkStyle', settings.checkStyle); showLocalSync(); });
$('aiAuto').checked = settings.aiAuto;
$('aiDev').addEventListener('change', () => send('setAiDev', $('aiDev').checked ? 1 : 0));
$('aiAuto').addEventListener('change', () => {
  settings.aiAuto = $('aiAuto').checked;
  store('aiAuto', settings.aiAuto);
  if (settings.aiAuto) aiAutoCheck();
});
$('speakerColours').addEventListener('change', () => {
  settings.speakerColours = $('speakerColours').checked;
  store('speakerColours', settings.speakerColours);
  applyLyricsOptions();
});
$('lineByLine').addEventListener('change', () => {
  settings.lineByLine = $('lineByLine').checked;
  store('lineByLine', settings.lineByLine);
  applyLyricsOptions();
});
$('offset').addEventListener('change', () => {
  settings.offsetMs = Number($('offset').value) || 0;
  store('offsetMs', settings.offsetMs);
  applyLyricsOptions();
});
$('startup').addEventListener('change', () => send('setStartup', $('startup').checked ? 1 : 0));
// Where a YouTube Music song is on Spotify ({ album, track, title }), for a playlist telnes plays itself (mixes.js):
// null when Spotify doesn't have it, undefined when it didn't answer.
async function spotifyPlaceOf(song) {
  for (const q of spotifyWords(song.title, song.artist)) {
    const m = await new Promise((resolve) => {
      const id = 'sv' + (++spotifyFindTurn);
      const timer = setTimeout(() => { spotifyFinds.delete(id); resolve(null); }, 15000);
      spotifyFinds.set(id, (x) => { clearTimeout(timer); resolve(x); });
      send('spotifyFind', 0, JSON.stringify({ q, id }));
    });
    if (!m || m.unavailable) return undefined;
    // (Its album isn't known; said as a blank, or an album whose page is open would count as the song's.)
    const hit = spotifyHit(m.found, { title: song.title, album: { name: ' ' } }, song.artist, song.dur || 0);
    if (hit) return { album: hit.album, track: hit.track || '', title: hit.title };
  }
  return null;
}
// ---------- telnes.de: the song's Spotify track and whether it has an animated cover go along ----------
// (The site keeps them for later; they aren't shown there yet.)
let appVersion = '';
const sitePause = (ms) => new Promise((r) => setTimeout(r, ms));
// The song's track on Spotify (its 22-letter id), looked for on Spotify's search page; '' when not found.
function spotifyTrackOf(title, artist, album, waitMs = 25000) {
  if (!$('spotifyOn').checked || offline || !title || !artist) return Promise.resolve('');
  const q = `${coreTitleWords(title)} ${String(artist).split(/\s*,\s*/)[0]}`.slice(0, 200).trim();
  return new Promise((resolve) => {
    const id = 'sv' + (++spotifyFindTurn);
    const timer = setTimeout(() => { spotifyFinds.delete(id); resolve(''); }, waitMs);
    spotifyFinds.set(id, (m) => {
      clearTimeout(timer);
      const hit = m && !m.unavailable ? spotifyHit(m.found, { title, album: album ? { name: album } : null }, artist, 0) : null;
      resolve(hit && /^[A-Za-z0-9]{22}$/.test(hit.track || '') ? hit.track : '');
    });
    send('spotifyFind', 0, JSON.stringify({ q, id }));
  });
}
const animatedCoverOf = (title, artist, album) =>
  (typeof MotionCovers !== 'undefined' && MotionCovers.has && album && artist ? MotionCovers.has({ artist, album, songs: [title] }) : Promise.resolve(null));
// A send to telnes.de with the Spotify track and the animated cover added (as far as they can be found soon).
async function withSiteFacts(body) {
  let b;
  try { b = JSON.parse(body); } catch { return body; }
  const [sp, cv] = await Promise.all([spotifyTrackOf(b.title, b.artists, b.album, 10000), animatedCoverOf(b.title, b.artists, b.album)]);
  if (sp) b.spotify = sp;
  if (cv != null) b.cover = cv;
  return JSON.stringify(b);
}
// Songs already on telnes.de get the facts they lack (Spotify track, animated cover, timing type) filled in,
// once, by this version only (asked 2026-12-10: "only on this version, not the next release"). One song at a
// time, while nothing plays, with a pause between; the site only fills empty facts, never changes others.
const FILL_VERSION = '1.1.0';
let fillRun = null;
function startTelnesDeFill() {
  if (fillRun || appVersion !== FILL_VERSION || !settings.devMode || !telnesDeKeySet || offline || stored('telnesDeFillDone', false)) return;
  fillRun = { songs: null, waiting: null };
  send('telnesDeList');
}
const fillTried = () => new Set(stored('telnesDeFillTried', []));
async function onTelnesDeList(songs) {
  if (!fillRun || fillRun.songs) return;
  if (!Array.isArray(songs)) { fillRun = null; return; }
  fillRun.songs = songs;
  const tried = fillTried();
  const todo = songs.filter((s) => s && s.key && (s.spotify == null || s.cover == null) && !tried.has(s.key));
  for (const s of todo) {
    while (state.playing || savePop) await sitePause(30000);
    const facts = {};
    if (s.spotify == null) { const sp = await spotifyTrackOf(s.title, s.artists, s.album); if (sp) facts.spotify = sp; }
    if (s.cover == null) { const cv = await animatedCoverOf(s.title, s.artists, s.album); if (cv != null) facts.cover = cv; }
    if (Object.keys(facts).length) {
      const ok = await new Promise((resolve) => {
        fillRun.waiting = resolve;
        send('telnesDeFill', 0, JSON.stringify({ key: s.key, title: s.title, artists: s.artists, album: s.album || '', fill: true, ...facts }));
        setTimeout(() => { if (fillRun.waiting === resolve) { fillRun.waiting = null; resolve(false); } }, 30000);
      });
      // (Not sent: tried again on a later start, still by this version.)
      if (!ok) { await sitePause(60000); continue; }
      Object.assign(s, facts);
    }
    tried.add(s.key);
    store('telnesDeFillTried', [...tried]);
    await sitePause(8000);
  }
  if (songs.every((s) => !s || (s.timingType != null && ((s.spotify != null && s.cover != null) || tried.has(s.key))))) store('telnesDeFillDone', true);
}
// The timing type is known only while a song's lyrics show: filled in then, for a song on the site without one.
function fillTimingTypeNow() {
  const api = lyricsApi();
  if (!fillRun || !fillRun.songs || !api || !api.engine.siteFacts) return;
  const f = api.engine.siteFacts();
  const s = f && fillRun.songs.find((x) => x && x.key === f.key && x.timingType == null);
  if (!s) return;
  s.timingType = f.timingType;
  send('telnesDeFill', 0, JSON.stringify({ key: s.key, title: s.title, artists: s.artists, album: s.album || '', fill: true, timingType: f.timingType }));
}

// Updates: the version, what the last check found, and one button that does the next sensible thing.
let updateInfo = null;
const showUpdate = (m) => {
  updateInfo = m;
  $('autoUpdate').checked = !!m.auto;
  Welcome.refresh();
  $('appVersion').textContent = 'telnes ' + m.version;
  appVersion = String(m.version || '');
  startTelnesDeFill();
  const btn = $('updateBtn');
  btn.disabled = m.state === 'checking';
  btn.classList.toggle('primary', m.state === 'ready');
  btn.textContent = m.state === 'ready' ? 'Restart and update' : 'Check for updates';
  $('updateDesc').textContent = m.state === 'checking' ? 'Checking for a new version…'
    : m.state === 'ready' ? 'Version ' + m.ready + ' is ready.' + (m.auto ? ' It installs when telnes closes, or restart now.' : ' Restart to install it.')
    : m.state === 'current' ? 'You have the newest version.'
    : m.state === 'failed' ? 'Couldn’t check for updates. Check the internet connection and try again.'
    : 'Checks for new versions on its own.';
};
$('autoUpdate').addEventListener('change', () => send('setAutoUpdate', $('autoUpdate').checked ? 1 : 0));
// (Turned off, the time kept is forgotten too.)
$('stopTimeOn').checked = stopTimeOn;
$('stopTimeOn').addEventListener('change', () => {
  stopTimeOn = $('stopTimeOn').checked;
  store('stopTimeOn', stopTimeOn);
  if (stopTimeOn && state.playing) store('heardAt', Date.now());
  if (!stopTimeOn) store('heardAt', 0);
  if (lastStateSeen) showHeroContext(lastStateSeen);
});

// The language (see i18n.js): the app keeps it (setup or Windows' own language picks it at first); this
// copy shows it straight away at the next start, before the app has said.
const showLang = (code) => {
  try { localStorage.setItem('lang', code); } catch { /* (storage full or off) */ }
  $('langPick').value = code === 'hr' ? 'hr' : 'en';
  I18N.setLang(code);
};
I18N.watch(document);
showLang((() => { try { return localStorage.getItem('lang'); } catch { return null; } })() || (navigator.language || '').slice(0, 2));
$('langPick').addEventListener('change', () => { showLang($('langPick').value); send('setLang', 0, $('langPick').value); });

// Developer mode: clicking the version 7 times turns it on (the telnes logo builds itself from dots), and
// its switch then shows under the version, to turn it off again.
let devTaps = 0, devTapAt = 0;
$('appVersion').addEventListener('click', () => {
  const now = performance.now();
  devTaps = now - devTapAt < 1500 ? devTaps + 1 : 1;
  devTapAt = now;
  if (settings.devMode) { if (devTaps >= 3) { toast('Developer mode is already on.'); devTaps = 0; } return; }
  if (devTaps >= 7) {
    devTaps = 0;
    playDevDots().then(() => { send('setDevMode', 1); toast('Developer mode is on.'); });
  } else if (devTaps >= 4) toast((7 - devTaps) + (7 - devTaps === 1 ? ' more click' : ' more clicks') + ' to developer mode.', 1200);
});
$('devMode').addEventListener('change', () => send('setDevMode', $('devMode').checked ? 1 : 0));

// The telnes logo as a halftone: its icon read into a grid of round dots in its own colours, which swell
// into place in a wave from the top left, hold, then fade. Skipped when motion is reduced.
function playDevDots() {
  return new Promise((done) => {
    if (calmMotion.matches) { done(); return; }
    const img = new Image();
    img.onerror = () => done();
    img.onload = () => {
      const N = 30, SIZE = 300, STEP = SIZE / N;
      const grid = document.createElement('canvas');
      grid.width = grid.height = N;
      const g = grid.getContext('2d');
      g.drawImage(img, 0, 0, N, N);
      const px = g.getImageData(0, 0, N, N).data;
      const dots = [];
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const i = (y * N + x) * 4, a = px[i + 3] / 255;
        if (a < 0.4) continue;
        // Each dot is the logo's yellow or white; the dark outline (and its soft edges) stays as gaps,
        // so the letter reads.
        const r = px[i], gr = px[i + 1], b = px[i + 2];
        const c = r > 200 && gr > 200 && b > 200 ? '#ffffff' : r > 200 && gr > 150 && b < 140 ? '#ffd23f' : null;
        if (!c) continue;
        dots.push({ x: (x + 0.5) * STEP, y: (y + 0.5) * STEP, c, d: (x + y) / (2 * N) });
      }
      const wrap = make('div', 'devdots');
      wrap.setAttribute('aria-hidden', 'true');
      const cv = document.createElement('canvas');
      const dpr = devicePixelRatio || 1;
      cv.width = cv.height = SIZE * dpr;
      cv.style.width = cv.style.height = SIZE + 'px';
      wrap.append(cv);
      document.body.append(wrap);
      const c = cv.getContext('2d');
      c.scale(dpr, dpr);
      const ease = (t) => 1 - Math.pow(1 - t, 3);
      const t0 = performance.now(), GROW = 520, WAVE = 640, HOLD = 650, FADE = 320;
      const frame = (now) => {
        const t = now - t0;
        c.clearRect(0, 0, SIZE, SIZE);
        for (const p of dots) {
          const k = ease(Math.max(0, Math.min(1, (t - p.d * WAVE) / GROW)));
          if (k <= 0) continue;
          c.fillStyle = p.c;
          c.beginPath();
          c.arc(p.x, p.y, STEP * 0.46 * k, 0, Math.PI * 2);
          c.fill();
        }
        const end = WAVE + GROW + HOLD;
        wrap.style.opacity = t > end ? String(Math.max(0, 1 - (t - end) / FADE)) : '1';
        if (t < end + FADE) requestAnimationFrame(frame);
        else { wrap.remove(); done(); }
      };
      requestAnimationFrame(frame);
    };
    img.src = 'icon.png';
  });
}
$('updateBtn').addEventListener('click', () => send(updateInfo && updateInfo.state === 'ready' ? 'applyUpdate' : 'checkUpdate'));
$('spotifyOn').addEventListener('change', () => send('setSpotify', $('spotifyOn').checked ? 1 : 0));
$('spotifyFirst').checked = !!stored('spotifyFirst', false);
$('spotifyFirst').addEventListener('change', () => store('spotifyFirst', $('spotifyFirst').checked));
$('spotifyCovers').checked = SpotifyCovers.free;
$('spotifyCovers').addEventListener('change', () => {
  const box = $('spotifyCovers');
  if (!box.checked) { SpotifyCovers.set(false); return; }
  // Only the button in the window turns it on.
  box.checked = false;
  askConfirm({
    title: 'Treat Spotify like any other?',
    text: 'Spotify asks apps to show its covers whole, not blurred, cropped or covered, and to keep its playlists apart from those of other services. telnes doesn\'t recommend turning this on. It\'s your own decision, and you are responsible for what comes of it, not telnes.',
    yes: 'Turn it on', run: async () => ({ ok: true }), done: () => { box.checked = true; SpotifyCovers.set(true); },
  });
});
$('spotifyAutoLike').checked = !!stored('spotifyAutoLike', true);
$('spotifyAutoLike').addEventListener('change', () => store('spotifyAutoLike', $('spotifyAutoLike').checked));
$('drawMode').addEventListener('change', () => send('setDrawMode', 0, $('drawMode').value));
// The games telnes noticed: on, it draws lighter while that one runs; off, the game is ignored.
function showGames(list, now) {
  const games = Array.isArray(list) ? list : [];
  $('gamesRow').hidden = !games.length || $('drawMode').value !== 'auto';
  const ul = $('gameList');
  ul.replaceChildren(...games.map((g) => {
    const li = document.createElement('li');
    li.className = 'gameitem';
    const label = document.createElement('label');
    label.className = 'gamename';
    const name = document.createElement('span');
    name.textContent = g.title || g.name;
    name.translate = false;
    const state = document.createElement('span');
    state.className = 'setdesc';
    state.textContent = g.ignore ? 'Ignored' : now && now.toLowerCase() === String(g.name).toLowerCase() ? 'Running now' : 'Lighter drawing while it runs';
    const text = document.createElement('span');
    text.className = 'settext';
    text.append(name, state);
    const sw = document.createElement('input');
    sw.type = 'checkbox';
    sw.className = 'switch';
    sw.checked = !g.ignore;
    sw.setAttribute('aria-label', (g.title || g.name) + ': lighter drawing');
    sw.addEventListener('change', () => send('ignoreGame', sw.checked ? 0 : 1, g.name));
    label.append(text, sw);
    const forget = document.createElement('button');
    forget.type = 'button';
    forget.className = 'btn small';
    forget.textContent = 'Remove';
    forget.title = 'Remove from the list. It comes back if telnes notices it again.';
    forget.addEventListener('click', () => send('forgetGame', 0, g.name));
    li.append(label, forget);
    return li;
  }));
}
const saveDiscord = () => send('setDiscord', 0, JSON.stringify({
  enabled: $('discordOn').checked, appId: $('discordId').value.trim(),
  skipSpotify: $('discordSkipSpotify').checked, show: $('discordShow').value, button: $('discordButton').checked,
}));
for (const id of ['discordOn', 'discordSkipSpotify', 'discordShow', 'discordButton']) $(id).addEventListener('change', saveDiscord);
$('discordForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const id = $('discordId').value.trim();
  if (id && !/^\d{15,25}$/.test(id)) { $('discordStatus').textContent = 'An application ID is a long number, like 1234567890123456789.'; return; }
  $('discordId').blur();
  saveDiscord();
});
$('discordPortal').addEventListener('click', () => send('openDiscordPortal'));
$('discordGuide').addEventListener('click', () => send('openDiscordGuide'));
$('showHidden').addEventListener('click', () => {
  hiddenPlaylists = [];
  store('hiddenPlaylists', hiddenPlaylists);
  Playlists.hiddenChanged();
});

// ---------- the window's buttons: this bar is the window's title bar (see TopBar.cs) ----------
function applyWinBar(m) {
  $('winBtns').hidden = !m.own;
  document.querySelector('.app').classList.toggle('ownbar', m.own);
  document.querySelector('.app').classList.toggle('inactive', !m.active);
  const max = $('winMax');
  // Windows' own icons: restore while maximized.
  max.textContent = m.max ? '\uE923' : '\uE922';
  max.title = m.max ? 'Restore down' : 'Maximize';
  max.setAttribute('aria-label', max.title);
  // The pointer over this button reaches an invisible window of the app's instead, so the app says how it looks.
  max.classList.toggle('hover', m.hover);
  max.classList.toggle('down', m.down);
}
$('winMin').addEventListener('click', () => send('winMin', 0));
$('winMax').addEventListener('click', () => send('winMax', 0));
$('winClose').addEventListener('click', () => send('winClose', 0));

// ---------- the lyrics' buttons: icons under the tabs, and in the full-screen bar ----------
// The lyrics only work them.
// (In this order so a button that isn't there for a song leaves the ones before it where they are: the
// rarer a button, the further right.)
const LYRIC_TOOLS = [
  ['genius', 'Look this song up on Genius, in your browser', 'explore'],
  ['report', 'Report wrong lyrics', 'flag'],
  ['translate', 'Translate', 'translate'],
  ['latin', 'Latin letters', 'abc'],
];
let translateMenuWasOpen = false;
const lyricTools = ['lyricTools', 'bigTools'].map((id) => Object.fromEntries(LYRIC_TOOLS.map(([key, label, icon]) => {
  const b = make('button', 'ib tool');
  b.type = 'button';
  b.dataset.tool = key;
  b.title = label;
  b.setAttribute('aria-label', label);
  b.append(svgIcon(icon));
  b.hidden = true;
  b.addEventListener('click', () => runLyricTool(key, b));
  if (key === 'translate') {
    b.setAttribute('aria-haspopup', 'menu');
    // (The press takes the focus from the menu, which closes it: seen before that, so it isn't opened again.)
    b.addEventListener('pointerdown', () => { const api = lyricsApi(); translateMenuWasOpen = !!api && api.view.translateMenuOpen(); });
  }
  $(id).append(b);
  return [key, b];
})));

// While the AI listens to a song or works on it (asked, or by itself): a sign at the bar's end, so
// it's plain that it's on. Its words say what it does, and for which song.
// Clicked, it offers to stop.
const aiChips = ['lyricTools', 'bigTools'].map((id, i) => {
  const c = make('button', 'aichip');
  c.type = 'button';
  c.setAttribute('aria-haspopup', 'menu');
  c.hidden = true;
  const text = make('span', 'aitext');
  if (i === 0) text.setAttribute('role', 'status');
  c.append(make('span', 'aidot'), text);
  c.addEventListener('click', () => {
    const busy = [...aiJobs.entries()].filter(([, j]) => j.state), last = busy[busy.length - 1];
    if (!last) return;
    const [key, j] = last, write = j.kind === 'write', r = c.getBoundingClientRect();
    SongMenu.open(r.left, r.bottom + 4, [
      { label: write ? 'Stop writing the words' : j.state === 'working' ? 'Stop timing the words' : 'Stop listening', danger: true, run: () => send('aiStop', 0, key) },
      { label: 'Keep going', run: () => {} },
    ]);
  });
  $(id).append(c);
  return c;
});
function showAiChip() {
  // (The one heard from last.)
  const busy = [...aiJobs.entries()].filter(([, j]) => j.state);
  const last = busy[busy.length - 1];
  aiChips.forEach((c) => {
    c.hidden = !last;
    if (!last) return;
    const [key, j] = last, song = aiSong(key), listening = j.state !== 'working', write = j.kind === 'write';
    c.querySelector('.aitext').textContent = listening ? 'AI is listening' : write ? 'AI is writing the words' : 'AI is timing the words';
    c.title = listening
      ? 'The AI is listening to ' + song + ' to ' + (write ? 'write down its words' : 'time its words') + (j.state === 'listeningWhole' ? '. Play it from its start to its end.' : j.state === 'listeningLines' ? ', just the lines you marked: the song moves to them.' : '. Let it play through.')
      : 'The AI is ' + (write ? 'writing down the words of ' : 'timing the words of ') + song + '. They follow in a minute.';
    c.title += ' Click to stop it.';
    c.classList.toggle('working', !listening);
  });
}

function runLyricTool(key, button) {
  const api = lyricsApi();
  if (!api) return;
  const view = api.view;
  if (key === 'latin') view.latin();
  else if (key === 'genius') view.genius();
  else {
    // The menu or the question opens in the lyrics, beside this button.
    const b = button.getBoundingClientRect(), f = lyricsFrame.getBoundingClientRect();
    const near = { left: b.left - f.left, top: b.top - f.top, right: b.right - f.left, bottom: b.bottom - f.top };
    if (key === 'report') { view.report(near); return; }
    const wasOpen = translateMenuWasOpen;
    translateMenuWasOpen = false;
    if (!wasOpen) view.translate(near, () => button.focus());
  }
}

function showLyricTools() {
  const api = lyricsApi();
  const s = api && api.view.buttonState ? api.view.buttonState() : null;
  lyricTools.forEach((set) => {
    Object.entries(set).forEach(([key, b]) => { b.hidden = !(s && s[key].can); });
    if (!s) return;
    const tr = s.translate, label = tr.busy ? 'Translating…' : 'Translate';
    set.translate.title = label;
    set.translate.setAttribute('aria-label', label);
    set.translate.classList.toggle('active', tr.showing && !tr.busy);
    set.translate.classList.toggle('busy', tr.busy);
    set.latin.setAttribute('aria-pressed', String(s.latin.on));
    set.latin.classList.toggle('active', s.latin.on);
  });
}

// ---------- messages from the app ----------
// ---------- lighter drawing during games ----------
// The app switches by starting the interface again, while the music plays on. It asks first where
// you are (see the app's LightDrawing.cs), and the new interface goes back there.
function placeForSwitch() {
  if (lastSong) store('lastSong', lastSong);
  return JSON.stringify({
    view: current, item: openItemOf(current), scroll: $('view-' + current).scrollTop,
    tab: visTab, big: bigLyrics, stats: Stats.handOver(),
  });
}

function restorePlace(text) {
  let p;
  try { p = JSON.parse(text); } catch { return; }
  if (!p || typeof p !== 'object') return;
  if (p.stats) Stats.takeOver(p.stats);
  if (p.tab && TABS[p.tab]) showTab(p.tab);
  if (p.big) { setBigLyrics(true); return; }
  const scroll = Number(p.scroll) || 0;
  if (p.view === 'detail' && p.item) { rememberScreen(); fillDetail(p.item, scroll); }
  else if (p.view === 'artist' && p.item) { rememberScreen(); fillArtist(p.item, scroll); }
  else if (typeof p.view === 'string' && $('view-' + p.view) && p.view !== 'detail' && p.view !== 'artist') {
    showView(p.view);
    $('view-' + p.view).scrollTop = scroll;
  }
}

// The person's uploads to LRCLIB, in the settings: each song, when it went, and a button that opens
// its page on LRCLIB (only its number goes to the host) once LRCLIB lists it.
// (Grouped by Today / This week / Older, with All / On LRCLIB / Waiting, five at first: 2026-12-10.)
const UPLOADS_FEW = 5;
let uploads = [], uploadsWhich = 'all', uploadsAll = false;
const uploadIdOf = (u) => (/^[1-9]\d{0,11}$/.test(String(u.id || '')) ? String(u.id) : '');
function showUploads(list) {
  uploads = (list || []).slice(0, 300);
  $('uploadsRow').hidden = !uploads.length || !settings.devMode;
  drawUploads();
}
function drawUploads() {
  const ul = $('uploadsList');
  const on = uploads.filter((u) => uploadIdOf(u)).length;
  const counts = { all: uploads.length, on, wait: uploads.length - on };
  $('uploadsChips').replaceChildren(...[['all', 'All'], ['on', 'On LRCLIB'], ['wait', 'Waiting']].map(([k, name]) => {
    const b = make('button', 'chip' + (uploadsWhich === k ? ' on' : ''));
    b.type = 'button';
    b.setAttribute('aria-pressed', String(uploadsWhich === k));
    b.append(make('span', '', name), make('span', 'upcount', String(counts[k])));
    b.addEventListener('click', () => { uploadsWhich = k; uploadsAll = false; drawUploads(); });
    return b;
  }));
  const picked = uploads.filter((u) => uploadsWhich === 'all' || (uploadsWhich === 'on') === !!uploadIdOf(u));
  const shown = uploadsAll ? picked : picked.slice(0, UPLOADS_FEW);
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const groupOf = (u) => { const t = Number(u.at) || 0; return t >= day.getTime() ? 'Today' : t >= day.getTime() - 6 * 86400000 ? 'This week' : 'Older'; };
  const items = [];
  let group = '';
  for (const u of shown) {
    const g = groupOf(u);
    if (g !== group) { group = g; items.push(make('li', 'upgroup', g)); }
    items.push(uploadRow(u));
  }
  if (!picked.length) items.push(make('li', 'upnone', uploadsWhich === 'on' ? 'None of these are on LRCLIB yet.' : 'Nothing is waiting. LRCLIB lists them all.'));
  ul.replaceChildren(...items);
  const more = $('uploadsMore');
  more.hidden = picked.length <= UPLOADS_FEW;
  more.textContent = uploadsAll ? 'Show fewer' : 'Show all ' + picked.length;
}
$('uploadsMore').addEventListener('click', () => { uploadsAll = !uploadsAll; drawUploads(); });
function uploadRow(u) {
  {
    const li = document.createElement('li');
    const text = document.createElement('span'); text.className = 'uptext';
    const name = document.createElement('span'); name.className = 'upname';
    name.textContent = [u.track, u.artist].filter(Boolean).join(' – ');
    name.title = name.textContent;
    const meta = document.createElement('span'); meta.className = 'upmeta';
    const at = new Date(Number(u.at) || 0);
    const when = at.toLocaleDateString(I18N.lang === "hr" ? "hr-HR" : undefined, { day: 'numeric', month: 'short', year: 'numeric' }) + ', ' + at.toLocaleTimeString(I18N.lang === "hr" ? "hr-HR" : undefined, { hour: '2-digit', minute: '2-digit' });
    const id = uploadIdOf(u);
    meta.textContent = 'Uploaded ' + when + (id ? '' : '. LRCLIB doesn’t list it yet.');
    text.append(name, meta);
    li.append(text, make('span', 'upstate' + (id ? ' on' : ''), id ? 'On LRCLIB' : 'Waiting'));
    if (id) {
      const b = document.createElement('button');
      b.className = 'btn small'; b.type = 'button';
      b.title = 'Open this upload on LRCLIB'; b.setAttribute('aria-label', 'Open ' + name.textContent + ' on LRCLIB, in your browser');
      b.append('Open');
      b.insertAdjacentHTML('beforeend', '<svg class="ic" aria-hidden="true"><use href="#i-open"/></svg>');
      b.addEventListener('click', () => send('openLrclib', 0, id));
      li.append(b);
    }
    return li;
  }
}

window.chrome.webview.addEventListener('message', (e) => {
  const m = e.data;
  if (m.type === 'vis') Vis.data(m.b, m.s);
  else if (m.type === 'state') { applyState(m); Eq.check(m.eq); }
  else if (m.type === 'winBar') applyWinBar(m);
  else if (m.type === 'volume') knowVolume(m.value);
  else if (m.type === 'fullScreen') { if (fullSettled) fullSettled(m.on); }
  else if (m.type === 'uiSize') { Size.take(m); Welcome.refresh(); }
  else if (m.type === 'account') Welcome.take(m); // (who is signed in, and whether the welcome is due)
  else if (m.type === 'queue') applyQueue(m.items, m.autoplay);
  else if (m.type === 'spotifyPlayed') { SpotifyRest.answered(); if (!m.ok && m.saw) send('uiProblem', 0, 'spotify start: ' + m.saw); if (m.ok && !m.why && m.list) Playlists.noteHeard('sp:' + m.list); SongRadio.onPlayed(m); if (!SpotifyDj.onPlayed(m) && !MainList.onPlayed(m) && !SpPage.onPlayed(m) && !onSpotifyDirectPlayed(m) && !onSpotifyFirstPlayed(m)) Mixes.onSpotifyPlayed(m); }
  else if (m.type === 'spotifyStuck') onSpotifyStuck(m);
  else if (m.type === 'spApi' || m.type === 'spPage') PlLink.answer(m);
  else if (m.type === 'spotifyFound') { if (!PlLink.onFound(m) && !onSpotifySaveFound(m) && !onSpotifyQueueFound(m)) onSpotifyFound(m); }
  else if (m.type === 'spotifyLoaded') { spotifyLoaded = String(m.id || ''); checkSpotifyWaits(); }
  else if (m.type === 'spotifyQueued') spotifyQueueDone(m.id, m.ok, m.why);
  else if (m.type === 'spotifyQueueChanged') spotifyQueueChanged(m.ok, m.why);
  else if (m.type === 'spotifySaved') onSpotifySaved(m);
  else if (m.type === 'mix') Mixes.onKey(m.cmd);
  else if (m.type === 'data') applyData(m);
  else if (m.type === 'motionCover') MotionCovers.answer(m);
  else if (m.type === 'startup') { $('startup').checked = m.on; Welcome.refresh(); }
  else if (m.type === 'paused') dropStarting();
  else if (m.type === 'spotify') { if (!m.on) dropStarting(); $('spotifyOn').checked = m.on; $('openSpotify').hidden = !m.on; $('spotifyFirstRow').hidden = $('spotifyAutoLikeRow').hidden = $('spotifyCoversRow').hidden = !m.on; PlLink.showSetting(); MainList.showSetting(); SpLists.render(); SpPage.refresh(); if (m.on) setTimeout(refreshHomeSpotify, 3000); }
  else if (m.type === 'devMode') {
    const was = settings.devMode;
    settings.devMode = !!m.on;
    $('devMode').checked = settings.devMode;
    $('devModeRow').hidden = !settings.devMode;
    $('aiTimingPanel').hidden = !settings.devMode;
    $('uploadsRow').hidden = !settings.devMode || !uploads.length;
    if (was !== settings.devMode) closeSyncPop(false);
    const api = lyricsApi();
    if (api) wireDev(api);
    showLocalSync();
  }
  else if (m.type === 'aiDev') {
    settings.aiDev = !!m.on;
    $('aiDev').checked = settings.aiDev;
    $('aiAutoRow').hidden = !settings.aiDev;
    $('aiModelRow').hidden = !settings.aiDev;
    $('syllablesRow').hidden = !settings.aiDev;
    const api = lyricsApi();
    if (api) wireAi(api);
    if (settings.aiDev) aiAutoCheck();
  }
  else if (m.type === 'latinPairs') { latinPairs = String(m.pairs || ''); wireLatin(lyricsApi()); }
  else if (m.type === 'jaDict') { jaDict = m; showJaDict(); wireLatin(lyricsApi()); }
  else if (m.type === 'jaWords') { const done = jaWaiting.get(m.ask); if (jaWaiting.delete(m.ask)) done(m.words); }
  else if (m.type === 'aiHears') { aiHears = String(m.omni || ''); wireAiHears(lyricsApi()); }
  else if (m.type === 'drawMode') {
    $('drawMode').value = m.mode;
    $('drawModeNow').textContent = m.mode === 'auto' ? (m.light ? 'On now: a game is running.' : 'Off now: no game is running.') : '';
    showGames(m.games, m.game);
    // (The lyrics blur fewer lines while drawing lighter.)
    lightDrawing = !!m.light;
    MotionCovers.setLight(lightDrawing); // (no animated covers during games)
    Motion.setLight(lightDrawing); // (nor anything else that only moves to look good)
    Theme.apply();
    SeekBar.setSlow(lightDrawing); // (the seek bars move once a second then)
    const doc = lyricsFrame.contentDocument;
    if (doc && doc.documentElement) doc.documentElement.classList.toggle('light', lightDrawing);
  }
  else if (m.type === 'restorePlace') restorePlace(m.place);
  else if (String(m.type).startsWith('backup') || m.type === 'restored') Backup.answer(m); // backup.js
  else if (m.type === 'discord') {
    $('discordOn').checked = m.enabled;
    $('discordSkipSpotify').checked = !!m.skipSpotify;
    $('discordShow').value = m.show || 'song';
    $('discordButton').checked = !!m.button;
    if (document.activeElement !== $('discordId')) $('discordId').value = m.appId;
    $('discordStatus').textContent = m.status;
    syncNeeds();
  }
  else if (m.type === 'actResult') {
    const done = pendingActs.get(m.reqId);
    pendingActs.delete(m.reqId);
    if (done) done(m);
  }
  else if (m.type === 'aiTimed' || m.type === 'aiWritten' || m.type === 'aiStatus') onAiMessage(m);
  else if (m.type === 'publishResult') {
    const api = lyricsApi();
    if (api) api.view.uploaded(!!m.ok, Number(m.wait) || 0);
  }
  else if (m.type === 'lrclibUploads') showUploads(Array.isArray(m.list) ? m.list : []);
  else if (m.type === 'timingSaved') {
    const api = lyricsApi();
    if (api) api.view.toast(m.file ? 'Timing file saved as “' + m.file + '”.' : 'The timing file couldn’t be saved.', 4000);
  }
  else if (m.type === 'audio') {
    const api = lyricsApi();
    if (api) api.engine.pushAudio(m.t, m.e);
  }
  else if (m.type === 'update') showUpdate(m);
  else if (m.type === 'lang') showLang(m.code);
  else if (m.type === 'adblock') {
    $('adblock').checked = !!m.on;
    $('adblockDesc').textContent = !m.on ? 'Off. When on, it blocks ads and updates by itself.'
      : m.version ? 'Blocks ads (version ' + m.version + '). Updates by itself. Turn it off if YouTube has problems.'
      : m.fetching ? 'Getting uBlock Origin Lite from its release page…'
      : 'uBlock Origin Lite isn’t working yet: it’s fetched when there’s internet, and tried again on the next start.';
  }
  else if (m.type === 'telnesDeKey') {
    telnesDeKeySet = !!m.has;
    const api = lyricsApi();
    if (api) wireDev(api);
  }
  else if (m.type === 'testCopy') testCopy = true;
  else if (m.type === 'telnesDeList') onTelnesDeList(m.songs);
  else if (m.type === 'telnesDeFilled') { const f = fillRun && fillRun.waiting; if (f) { fillRun.waiting = null; f(!!m.ok); } }
  else if (m.type === 'telnesDeResult') {
    const api = lyricsApi();
    if (api && api.view.telnesDeSent) api.view.telnesDeSent(!!m.ok);
  }
  else if (m.type === 'mistralKey' || m.type === 'deepseekKey') {
    const id = m.type.slice(0, -3);
    chatKeys[id] = m.key || '';
    giveKeys(lyricsApi());
    showChatStatus(id);
    tellAiNote();
  }
  else if (m.type === 'geminiKey') {
    geminiKey = m.key || '';
    giveKeys(lyricsApi());
    showKeyStatus();
    tellAiNote();
  }
  else if (m.type === 'betterLyricsResult' || m.type === 'lrcRedResult') {
    const done = pendingBetter.get(m.reqId);
    pendingBetter.delete(m.reqId);
    if (done) done(m);
  }
  else if (m.type === 'flagResult') {
    const done = pendingReports.get(m.reqId);
    pendingReports.delete(m.reqId);
    if (done) done(!!m.ok);
  }
  else if (m.type === 'resumeNow' && resuming) resumeNow();
  else if (m.type === 'continue') Continue.take(m.data);
  else if (m.type === 'audioOff') { Vis.unavailable(); Eq.unavailable(); }
  else if (m.type === 'downloads') Downloads.apply(m);
});

// ---------- controls ----------
all('[data-toggle]').forEach((b) => b.addEventListener('click', togglePlay));
all('[data-cmd]').forEach((b) => b.addEventListener('click', () => {
  if (Controls.why(b.dataset.cmd)) return;
  if (resuming && (b.dataset.cmd === 'next' || b.dataset.cmd === 'prev')) resumeNow();
  else send(b.dataset.cmd);
}));
$('like').addEventListener('click', heartPressed);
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
    key = [e.key, m.trackId, m.shift, i, settings.latinLetters, settings.latinLook, settings.latinOff.join(), settings.lineByLine, settings.syllables].join('|');
    if (key === miniKey) return;
    const it = m.items[i], next = m.items.slice(i + 1).find((x) => !x.gap && x.text);
    const end = it ? it.end : 0;
    // (One line only there: with the Latin letters on it's those, also where they stand small under the original.)
    const oneLine = (text) => { const l = e.latinLine(text); return l ? l.latin : e.shown(text); };
    const shown = it && (it.latin || it.show || it.words || (settings.lineByLine ? null : it.est));
    const words = !it || it.gap ? [] : shown && shown.length
      ? shown.filter((w) => w.text.trim()).map((w, j, a) => ({ text: e.shown(w.text).trim(), t: w.t, end: w.end, joined: !/\s$/.test(w.text) && !!a[j + 1] && !/^\s/.test(a[j + 1].text) }))
      : [{ text: oneLine(it.text), t: it.t, end: settings.lineByLine ? it.t : end }];
    message = { type: 'line', offset, gap: !it || !!it.gap, words, next: next ? oneLine(next.text) : '' };
  } else {
    const text = !e.key ? '' : m.kind === 'plain' ? 'Unsynced lyrics' : e.statusText();
    key = [e.key, m.kind, text, settings.latinLetters, settings.latinOff.join()].join('|');
    if (key === miniKey) return;
    message = { type: 'line', offset, status: text, next: '' };
  }
  // The mini player gets the song's name from Windows' copy of the state, so the Latin one comes along here.
  if (settings.latinLetters) message.names = { from: state.title, title: e.shownName(state.title), artist: e.shownName(state.artist) };
  miniKey = key;
  send('miniLine', 0, JSON.stringify(message));
}, 150);
$('openPage').addEventListener('click', () => { setNavMenu(false); send('showPage'); });
$('openSpotify').addEventListener('click', () => { setNavMenu(false); send('showSpotify'); });
$('barNow').addEventListener('click', () => showView('playing'));
$('heroOpen').addEventListener('click', () => { if (!Crate.front()) showView('playing'); });
$('detailArt').addEventListener('load', refreshAmbient);
$('back').addEventListener('click', goBack);
all('[data-back]').forEach((b) => b.addEventListener('click', goBack));
all('[data-view]').forEach((b) => b.addEventListener('click', () => { setNavMenu(false); showView(b.dataset.view); }));

// ---------- the sandwich menu ----------
function setNavMenu(open) {
  const wasOpen = !$('navMenu').hidden;
  // (Only for the keyboard: after a mouse click Space is play and pause, not the button again.)
  if (!open && document.activeElement.matches('#navMenu :focus-visible')) $('navButton').focus({ preventScroll: true });
  $('navMenu').hidden = !open;
  $('navButton').setAttribute('aria-expanded', String(open));
  if (open) $('navMenu').querySelector('button').focus({ preventScroll: true });
  return wasOpen;
}
$('navButton').addEventListener('click', () => setNavMenu($('navMenu').hidden));
$('navMenu').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  e.stopPropagation();
  const items = Array.from($('navMenu').querySelectorAll('button'));
  const at = items.indexOf(document.activeElement);
  items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
});
window.addEventListener('mousedown', (e) => {
  if (!$('navMenu').contains(e.target) && !$('navButton').contains(e.target)) setNavMenu(false);
}, true);
// (Left with Tab: it closes, instead of staying open over what has the keyboard now.)
$('navMenu').addEventListener('focusout', (e) => { if (e.relatedTarget && !$('navMenu').contains(e.relatedTarget) && e.relatedTarget !== $('navButton')) setNavMenu(false); });
window.addEventListener('blur', () => setNavMenu(false));
window.addEventListener('resize', () => setNavMenu(false));

all('[data-songsfor]').forEach((b) => b.addEventListener('click', () => { if (lastStateSeen) searchSongsFor(lastStateSeen); }));
// A drag ends in a seek even when the mouse is let go outside the bar or the window (a fast pull to the
// start overshoots it, and the browser then never says "change": the drag did nothing, 2026-12-05).
// The DJ pill asks Spotify's DJ for its next pick, as its button in Spotify's bar does.
all('[data-dj], [data-djbtn]').forEach((b) => {
  const go = (e) => { e.preventDefault(); e.stopPropagation(); send('djNext'); toast('Asked the DJ for its next pick.'); };
  b.addEventListener('click', go);
  if (b.tagName !== 'BUTTON') b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') go(e); });
});

all('[data-seek]').forEach((input) => {
  const commit = () => {
    if (!state.seeking) return;
    const value = Number(input.value);
    state.seeking = false; state.pos = value; state.at = performance.now();
    seekTo(value);
  };
  input.addEventListener('pointerdown', (e) => { try { input.setPointerCapture(e.pointerId); } catch { /* (no capture) */ } });
  input.addEventListener('input', () => { state.seeking = true; });
  input.addEventListener('change', () => { state.seeking = true; commit(); });
  input.addEventListener('lostpointercapture', () => setTimeout(commit, 0));
});

all('[data-volume]').forEach((input) => {
  input.addEventListener('input', () => {
    state.volumeHeld = true;
    fillSlider(input);
    send('volume', Number(input.value));
  });
  input.addEventListener('change', () => { state.volumeHeld = false; });
});

let visTab = 'lyrics';
const TABS = { lyrics: ['tabl', 'lyrics'], queue: ['tabq', 'queue'], vis: ['tabv', 'visPane'] };
const showTab = (name) => {
  if (name !== visTab) Motion.fade($(TABS[name][1]));
  visTab = name;
  Object.entries(TABS).forEach(([key, [tab, pane]]) => {
    $(tab).classList.toggle('on', key === name);
    $(pane).classList.toggle('off', key !== name);
  });
  $('lyricTools').hidden = name !== 'lyrics';
  Vis.refresh();
};
Object.entries(TABS).forEach(([key, [tab]]) => $(tab).addEventListener('click', () => { tabPicked(); showTab(key); }));

// A song with no lyrics, or an instrumental, shows the visualizer instead (in full screen too, and
// "Both" shows the visualizer alone), and the lyrics come back with the next song that has some.
// Picking a tab or a full-screen mode during that song leaves it as picked.
let autoVis = false, pickedFor = '';
const lyricsKey = () => { const api = lyricsApi(); return api ? api.engine.key || '' : ''; };
function tabPicked() {
  if (!autoVis) return;
  autoVis = false;
  pickedFor = lyricsKey();
  showBigMode();
}
function lyricsOrVis() {
  const api = lyricsApi();
  if (!api) return;
  const key = api.engine.key, kind = key ? api.engine.model.kind : null;
  if (kind === 'none' || kind === 'instrumental') {
    if (visTab !== 'lyrics' || pickedFor === key) return;
    autoVis = true;
    showTab('vis');
    showBigMode();
  } else if (autoVis && (kind === 'synced' || kind === 'plain')) {
    autoVis = false;
    if (visTab === 'vis') showTab('lyrics');
    showBigMode();
  }
}

// ---------- full-screen lyrics ----------
const BIG_SCALE = '1.7', BIG_BAR_HIDES_AFTER = 3000;
let bigLyrics = false, bigBarTimer = 0, tabBeforeBig = 'lyrics';
// Full screen shows the lyrics, the visualizer, or both: the visualizer dimmed behind the lyrics.
// "Both" is remembered; otherwise it shows whichever tab was open.
let bigBoth = stored('bigBoth', false);
const bothNow = () => bigBoth && !autoVis;
const bigMode = () => (bothNow() ? 'both' : visTab === 'vis' ? 'vis' : 'lyrics');

function setBigMode(mode) {
  tabPicked();
  bigBoth = mode === 'both';
  store('bigBoth', bigBoth);
  showTab(mode === 'vis' ? 'vis' : 'lyrics');
  showBigMode();
  wakeBigBar();
}

function showBigMode() {
  document.body.classList.toggle('bigboth', bigLyrics && bothNow());
  $('bigTools').hidden = bigMode() === 'vis';
  all('[data-big-mode]').forEach((b) => {
    const on = b.dataset.bigMode === bigMode();
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  });
  Vis.refresh();
  showVisCorner();
}
// Full screen with the visualizer in an upper corner: the lyrics are told, and keep their column
// clear of it (see the lyrics' styles). Also called by the visualizer when its place changes.
function showVisCorner() {
  const doc = lyricsFrame.contentDocument;
  if (!doc || !doc.documentElement) return;
  const on = document.body.classList.contains('bigboth') && ['left', 'right'].includes(document.body.dataset.blobPlace);
  if (doc.documentElement.classList.contains('viscorner') === on) return;
  doc.documentElement.classList.toggle('viscorner', on);
  // (The lines are measured again at their new width.)
  if (lyricsFrame.contentWindow) lyricsFrame.contentWindow.dispatchEvent(new Event('resize'));
}
all('[data-big-mode]').forEach((b) => b.addEventListener('click', () => setBigMode(b.dataset.bigMode)));

function setBigLyrics(on) {
  if (on === bigLyrics) return;
  bigLyrics = on;
  // The queue can't fill the screen; with "both" the lyrics are open, and the tab comes back after.
  if (on) {
    tabBeforeBig = visTab;
    showView('playing');
    if (visTab === 'queue' || (bigBoth && !autoVis)) showTab('lyrics');
  } else if (bigBoth && tabBeforeBig === 'vis') showTab('vis');
  document.body.classList.toggle('biglyrics', on);
  lyricsOrVis();
  showBigMode();
  goFullScreen(on);
  const win = lyricsFrame.contentWindow, doc = lyricsFrame.contentDocument;
  if (doc && doc.documentElement) {
    doc.documentElement.style.setProperty('--scale', on ? BIG_SCALE : '1');
    doc.documentElement.classList.toggle('big', on);
  }
  wakeBigBar();
}

// The window goes full screen, or back, while nothing is drawn: the page would be seen at its old size in the new
// window first, and its parts would jump to their places (2026-12-24). Then all of it fades in, in place.
let fullTurn = 0, fullSettled = null;
function goFullScreen(on) {
  const turn = ++fullTurn, root = document.documentElement;
  let sent = false;
  const go = () => { if (!sent && turn === fullTurn) { sent = true; send('fullscreen', on ? 1 : 0); } };
  const show = () => {
    if (turn !== fullTurn || !fullSettled) return;
    fullSettled = null;
    // The lyrics measure their lines again at the size they have now.
    if (lyricsFrame.contentWindow) lyricsFrame.contentWindow.dispatchEvent(new Event('resize'));
    root.classList.remove('fullswap');
    Motion.wake(document.body);
  };
  fullSettled = (now) => {
    if (now !== on) return;
    // (The new size reaches the page a moment after the window has it: until it stays the same for three pictures.)
    let last = '', same = 0;
    const look = () => {
      const size = [innerWidth, innerHeight, devicePixelRatio].join();
      same = size === last ? same + 1 : 0;
      last = size;
      if (same > 2) show(); else requestAnimationFrame(look);
    };
    look();
  };
  root.classList.add('fullswap');
  // (Once the empty page has been drawn. A page nobody sees draws nothing, and never waits.)
  if (document.hidden) go(); else requestAnimationFrame(() => requestAnimationFrame(go));
  setTimeout(() => { go(); setTimeout(show, 600); }, 200);
}

// The controls step aside while the lyrics play, and come back when the mouse moves.
function wakeBigBar() {
  if (!bigLyrics) { document.body.classList.remove('bigidle'); setLyricsCursor(false); return; }
  document.body.classList.remove('bigidle');
  setLyricsCursor(false);
  clearTimeout(bigBarTimer);
  bigBarTimer = setTimeout(() => {
    if (!bigLyrics || $('bigBar').matches(':hover')) return;
    // (The bar stays while the Translate menu is open over the lyrics.)
    const api = lyricsApi();
    if (api && api.view.translateMenuOpen()) { wakeBigBar(); return; }
    document.body.classList.add('bigidle');
    setLyricsCursor(true);
  }, BIG_BAR_HIDES_AFTER);
}

function setLyricsCursor(hidden) {
  const doc = lyricsFrame.contentDocument;
  if (doc && doc.documentElement) doc.documentElement.classList.toggle('hidecursor', hidden);
}

$('bigOpen').addEventListener('click', () => setBigLyrics(true));
$('bigClose').addEventListener('click', () => setBigLyrics(false));
window.addEventListener('mousemove', wakeBigBar);

// ---------- keyboard and mouse ----------
const backOne = () => { if (bigLyrics) setBigLyrics(false); else goBack(); };

function seekBy(seconds) {
  if (!state.title || Controls.why('seek')) return;
  const pos = state.playing ? state.pos + (performance.now() - state.at) / 1000 : state.pos;
  const to = Math.max(0, state.dur ? Math.min(pos + seconds, state.dur - 1) : pos + seconds);
  state.pos = to; state.at = performance.now();
  seekTo(to);
}

let volumeBeforeMute = 50;
// telnes' volume, told as the window opens. (The players say it only once they have loaded: until then the volume keys
// counted from 0, so Ctrl + ↑ made 60 into 5, and M muted nothing. 2026-12-24)
function knowVolume(v) {
  if (!Number.isFinite(v) || state.volume != null) return;
  state.volume = v;
  all('[data-volume]').forEach((e) => { e.value = v; fillSlider(e); });
}
function setVolume(volume) {
  const v = Math.max(0, Math.min(100, Math.round(volume)));
  state.volume = v;
  send('volume', v);
  all('[data-volume]').forEach((e) => { e.value = v; fillSlider(e); });
  toast(v ? `Volume ${v}%` : 'Muted');
}

// Each shortcut: the ways to press it, then what it does. In a way, ' + ' joins keys held together and a
// space separates keys that do the same job. A way in brackets is said in words instead of drawn as keys.
const SHORTCUTS = [
  [['Space'], 'Play or pause'], [['N'], 'Next song'], [['P'], 'Previous song'],
  [['← →'], 'Back or ahead 5 seconds'], [['Shift + ← →'], 'Back or ahead 30 seconds'],
  [['Ctrl + ↑ ↓'], 'Volume'], [['M'], 'Mute'], [['L'], 'Save to playlists'], [['D'], 'Download the current song'],
  [['S'], 'Shuffle queue'], [['R'], 'Repeat'], [['F'], 'Full screen, for lyrics or the visualizer'],
  [['Ctrl + K', 'Ctrl + F', '/'], 'Search'], [['Ctrl + + −'], 'Larger or smaller'], [['Ctrl + 0'], 'Automatic size'], [['Esc', '(mouse back button)'], 'Go back'],
];
const KEY_SAYS = { '←': 'Left', '→': 'Right', '↑': 'Up', '↓': 'Down' };
function keyWay(way) {
  if (way.startsWith('(')) return [make('span', 'keyword', way.slice(1, -1))];
  return way.split(' + ').flatMap((held, i) => {
    const caps = held.split(' ').map((k) => {
      const cap = make('kbd', '', k);
      if (KEY_SAYS[k]) { cap.title = KEY_SAYS[k]; cap.setAttribute('aria-label', KEY_SAYS[k]); }
      return cap;
    });
    return i ? [make('span', 'keyjoin', '+'), ...caps] : caps;
  });
}
$('keyList').replaceChildren(...SHORTCUTS.map(([ways, what]) => {
  const row = make('div', 'keyrow');
  const keys = make('dt');
  ways.forEach((way, i) => keys.append(...(i ? [make('span', 'keyword', 'or')] : []), ...keyWay(way)));
  row.append(keys, make('dd', '', what));
  return row;
}));

// Settings: the list on the left jumps to a part and marks the part in view.
const setView = $('view-settings');
const setGo = all('[data-set-go]');
const setPage = $('setPage');
let setPinned = 0, setCur = 'set-play';
function markSetPart(on) {
  setGo.forEach((b) => {
    b.classList.toggle('on', b === on);
    if (b === on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
  });
}
function partInView() {
  if (performance.now() < setPinned) return;
  if (setLayIs('a') && !setPage.classList.contains('finding')) return; // (A marks the part that's open)
  const below = stickyBelow();
  const line = setView.getBoundingClientRect().top + below + Math.min(220, (setView.clientHeight - below) * 0.3);
  // (Parts left out by "Find a setting" don't count.)
  const shown = setGo.filter((b) => !b.classList.contains('setmiss'));
  if (!shown.length) { markSetPart(null); return; }
  let on = shown[0];
  // (The lowest part that has reached the line; in B's columns, parts level with each other go by order.)
  let at = -Infinity;
  for (const b of shown) { const top = $(b.dataset.setGo).getBoundingClientRect().top; if (top <= line && top > at + 1) { on = b; at = top; } }
  if (setView.scrollTop + setView.clientHeight >= setView.scrollHeight - 2) on = shown[shown.length - 1];
  markSetPart(on);
}

// Finding a setting: the rows whose name or description has the words typed stay (all of a part whose
// name has them); the other rows go, and parts with none left.
const foldFind = (t) => String(t).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ');
// (Customize Home stands for what's in its window: its options, but no names of playlists.)
const wordsOf = (row) => foldFind(row.textContent + (row.dataset.finds ? ' ' + all(row.dataset.finds).map((e) => e.textContent).join(' ') : ''));
function findSetting() {
  const typed = $('setFind').value.trim(), q = foldFind(typed);
  let any = false;
  all('#view-settings .setsec').forEach((sec) => {
    const whole = !q || foldFind(sec.querySelector('.seth').textContent).includes(q);
    let shown = 0;
    sec.querySelectorAll('.setpanel').forEach((panel) => {
      let inPanel = 0;
      panel.querySelectorAll(':scope > .setrow, :scope > .setfoot, :scope > dl').forEach((row) => {
        const hit = whole || wordsOf(row).includes(q);
        row.classList.toggle('setmiss', !hit);
        if (hit && !row.hidden) inPanel++;
      });
      panel.classList.toggle('setmiss', !inPanel);
      const sub = panel.previousElementSibling;
      if (sub && sub.classList.contains('setsubh')) sub.classList.toggle('setmiss', !inPanel);
      shown += inPanel;
    });
    const lead = sec.querySelector('.setlead');
    if (lead) lead.classList.toggle('setmiss', !!q && !whole);
    sec.classList.toggle('setmiss', !shown);
    any = any || shown > 0;
  });
  setGo.forEach((b) => b.classList.toggle('setmiss', $(b.dataset.setGo).classList.contains('setmiss')));
  $('setNone').hidden = any;
  $('setNone').textContent = any ? '' : `No setting matches “${typed}”. Try another word, like “lyrics” or “colour”.`;
  setPage.classList.toggle('finding', !!q); // (in A, finding shows every part that has a match)
  setView.scrollTop = 0;
  if (setLayIs('a') && !q) markSetPart(setGo.find((b) => b.dataset.setGo === setCur));
  partInView();
}
$('setFind').addEventListener('input', findSetting);
$('setFind').addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('setFind').value) { e.stopPropagation(); $('setFind').value = ''; findSetting(); }
});

// Options that matter only while a switch is on (data-needs names it) are dimmed while it's off.
function syncNeeds() {
  all('[data-needs]').forEach((row) => {
    const off = !$(row.dataset.needs).checked;
    row.classList.toggle('needsoff', off);
    row.querySelectorAll('input, select, button').forEach((x) => { x.disabled = off; });
  });
}
new Set(all('[data-needs]').map((r) => r.dataset.needs)).forEach((id) => $(id).addEventListener('change', syncNeeds));
syncNeeds();
setGo.forEach((b) => b.addEventListener('click', () => {
  if (setLayIs('a') && !setPage.classList.contains('finding')) {
    setCur = b.dataset.setGo;
    markSetPart(b);
    showSetPart();
    setView.scrollTop = 0;
    Motion.fade($(setCur));
    return;
  }
  const calm = calmMotion.matches;
  // The last parts are short and can't reach the top, so the pressed one stays marked while it scrolls.
  setPinned = performance.now() + (calm ? 100 : 900);
  markSetPart(b);
  // Only the settings page scrolls; scrollIntoView would also shift the whole window.
  const top = $(b.dataset.setGo).getBoundingClientRect().top - setView.getBoundingClientRect().top + setView.scrollTop - stickyBelow();
  setView.scrollTo({ top, behavior: calm ? 'auto' : 'smooth' });
}));
setView.addEventListener('scroll', partInView, { passive: true });
markSetPart(setGo[0]);

// Three layouts for Settings (2026-12-10: the person couldn't choose from pictures, so all three, to
// try): A, a list with one part open at a time and a preview beside it; B, every part as a card, the
// preview beside them; C, a preview strip on top of one long page. The same rows in each.
const SET_LAYS = ['a', 'b', 'c'];
// (Only List shows; Cards and Strip are an easter egg, 2026-12-10: five quick clicks on the "Settings" title
// bring the layout switch, five more put it away and List back.)
let layoutsFound = !!stored('setLayoutsFound', false), setLay = 'a';
const pickLay = () => { const s = stored('setLayout', 'a'); setLay = layoutsFound && SET_LAYS.includes(s) ? s : 'a'; };
pickLay();
let setPrevOff = !!stored('setPreviewHidden', false);
const narrowSettings = matchMedia('(max-width: 1040px)');
function setLayIs(k) { return setLay === k && !narrowSettings.matches; }
// What stays on top while the page scrolls under it (C's tabs and preview), so a part jumped to isn't hidden.
function stickyBelow() {
  if (!setLayIs('c')) return 10;
  const prev = $('setPrev');
  return document.querySelector('.setnav').offsetHeight + (setPrevOff ? 0 : prev.offsetHeight) + 24;
}
// Which preview cards go with which part: in A, the open part's; B and C show them all.
const PREVIEW_OF = { 'set-look': ['player', 'room'], 'set-lyrics': ['lyrics'] };
function showSetPart() {
  all('#view-settings .setsec').forEach((sec) => sec.classList.toggle('cur', sec.id === setCur));
  const parts = setLayIs('a') ? PREVIEW_OF[setCur] || ['player'] : setLayIs('c') ? ['player', 'lyrics', 'room'] : ['player', 'room', 'lyrics'];
  all('#setPrev [data-part]').forEach((c) => { c.hidden = !parts.includes(c.dataset.part); });
}
function showSetLayout() {
  SET_LAYS.forEach((k) => setPage.classList.toggle('lay-' + k, k === setLay));
  setPage.classList.toggle('noprev', setPrevOff);
  $('setLayout').hidden = !layoutsFound;
  all('#setLayout [data-lay]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.lay === setLay)));
  const t = $('setPrevToggle');
  t.querySelector('span').textContent = setPrevOff ? 'Show preview' : 'Hide preview';
  setIcon(t.querySelector('svg'), setPrevOff ? 'show' : 'hide');
  showSetPart();
  if (setLayIs('a') && !setPage.classList.contains('finding')) markSetPart(setGo.find((b) => b.dataset.setGo === setCur));
  else partInView();
  drawSetPreview();
}
all('#setLayout [data-lay]').forEach((b) => b.addEventListener('click', () => {
  if (setLay === b.dataset.lay) return;
  setLay = b.dataset.lay;
  store('setLayout', setLay);
  setView.scrollTop = 0;
  showSetLayout();
}));
let titleTaps = [];
document.querySelector('.sethead .pageh').addEventListener('click', () => {
  const now = performance.now();
  titleTaps = titleTaps.filter((t) => now - t < 2000);
  titleTaps.push(now);
  if (titleTaps.length < 5) return;
  titleTaps = [];
  layoutsFound = !layoutsFound;
  store('setLayoutsFound', layoutsFound);
  pickLay();
  setView.scrollTop = 0;
  showSetLayout();
  toast(layoutsFound ? 'You found two more Settings layouts. Switch them at the top right.' : 'The extra layouts are hidden again.');
});
$('setPrevToggle').addEventListener('click', () => { setPrevOff = !setPrevOff; store('setPreviewHidden', setPrevOff); showSetLayout(); });
narrowSettings.addEventListener('change', showSetLayout);

// The preview: the playing song with the chosen seek bar and checked label, the colour behind the
// screens, sample lyrics (made up) as they'd show, and what Discord friends see. The theme's own
// colours reach it by themselves.
function seekPreview(style) {
  const W = 300, y = 8, cut = 118;
  let s = '';
  if (style === 'dots') for (let x = 4; x < W; x += 9) s += `<circle cx="${x}" cy="${y}" r="${x < cut ? 2.6 : 1.6}" class="${x < cut ? 'on' : 'off'}"/>`;
  else if (style === 'wave') {
    let d = 'M2 ' + y;
    for (let x = 4; x <= cut; x += 2) d += ` L${x} ${(y + 3.4 * Math.sin(x / 5.5)).toFixed(1)}`;
    s = `<path class="on" d="${d}"/><path class="off" d="M${cut + 8} ${y}H${W - 2}"/>`;
  } else s = `<path class="on" d="M2 ${y}H${cut}"/><path class="off" d="M${cut} ${y}H${W - 2}"/>`;
  return `<svg viewBox="0 0 ${W} 16">${s}</svg>`;
}
// (The word bars' widths: set here, since the page's rules refuse style written in the HTML.)
all('#spLyrics [data-w]').forEach((e) => e.style.setProperty('--w', e.dataset.w + 'px'));
function drawSetPreview() {
  $('spBar').innerHTML = seekPreview(stored('barStyle', 'line'));
  const split = settings.checkStyle === 'split';
  const flag = make('span', 'tsyncflag scored ' + (split ? 'split' : 'tile'));
  if (split) flag.append(withKids(make('span', 'tsgold'), make('span', 'tsname tsmark', 't')), tsCheckBox('tsgreen'));
  else flag.append(make('span', 'tsname tsmark', 't'), tsCheckBox('tsknob'));
  $('spFlag').replaceChildren(flag);
  const room = $('roomMode').value;
  all('#spRooms [data-room]').forEach((r) => r.classList.toggle('lit', room === 'all' || (room === 'media' && (r.dataset.room === 'playing' || r.dataset.room === 'album'))));
  const ly = $('spLyrics');
  ly.classList.toggle('bylines', $('lineByLine').checked);
  ly.classList.toggle('tr', $('showTr').checked);
  ly.classList.toggle('singers', $('speakerColours').checked);
  const ms = Math.round(Number($('offset').value) || 0);
  $('spOffset').textContent = ms > 0 ? `Lyrics show ${ms} ms earlier.` : ms < 0 ? `Lyrics show ${-ms} ms later.` : 'Lyrics show right on time.';
}
['change', 'input'].forEach((t) => setView.addEventListener(t, () => drawSetPreview()));
// (Some settings arrive from the app after this runs, Discord's for one: drawn again when Settings opens.)
new MutationObserver(() => { if (!setView.classList.contains('off')) drawSetPreview(); }).observe(setView, { attributes: true, attributeFilter: ['class'] });
showSetLayout();

function onKey(e) {
  if (Size.key(e)) { e.preventDefault(); return; } // (whatever is open)
  if (Welcome.isOpen) return; // (the setup's own keys: welcome.js. The player's wait behind it.)
  // While the lyrics' word timing is open, its keys (arrows, comma, period, Esc) are its own, wherever the focus is.
  const lyr = lyricsFrame.getClientRects().length ? lyricsApi() : null;
  if (lyr && lyr.view.timingKey && !document.querySelector('dialog[open]') && !(e.target.closest && e.target.closest('input, select, textarea')) && lyr.view.timingKey(e)) { e.preventDefault(); return; }
  if (e.key === 'Escape') {
    // An open dialog closes by itself; holding the key shouldn't run through every screen.
    if (e.repeat || document.querySelector('dialog[open]')) return;
    if (closeSavePop(true)) { e.preventDefault(); return; }
    if (SongMenu.close()) { e.preventDefault(); return; }
    if (setNavMenu(false)) { e.preventDefault(); $('navButton').focus(); return; }
    if (e.target === $('detailFilter') && $('detailFilter').value) return;
    e.preventDefault();
    backOne();
    return;
  }
  if (document.querySelector('dialog[open]') || SongMenu.isOpen() || !$('navMenu').hidden || (savePopIsOpen() && e.key.toLowerCase() !== 'l') || syncPopIsOpen()) return;
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && (e.key.toLowerCase() === 'f' || e.key.toLowerCase() === 'k')) { e.preventDefault(); Search.focus(); return; }
  // The seek bar after a click: its own arrow keys moved 1 s (its step), so they skip as everywhere else.
  if (e.target.matches && e.target.matches('input[data-seek]') && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !ctrl && !e.altKey) {
    e.preventDefault();
    seekBy((e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 30 : 5));
    return;
  }
  // Typing, and sliders using their own arrow keys, come first.
  if (e.target.closest && e.target.closest('input, select, textarea')) return;
  if (ctrl && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    e.preventDefault();
    if (state.volume != null) setVolume(state.volume + (e.key === 'ArrowUp' ? 5 : -5));
    return;
  }
  if (ctrl || e.altKey) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    seekBy((e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 30 : 5));
    return;
  }
  if (e.repeat) return;
  if (e.code === 'Space') {
    // Tabbing to a button and pressing Space still presses it; after a mouse click Space is play and pause.
    if (e.target.closest && e.target.closest('button') && e.target.matches(':focus-visible')) return;
    e.preventDefault();
    togglePlay();
    return;
  }
  const key = e.key.toLowerCase();
  if (key === 'n' || key === 'p') { if (Controls.why(key === 'n' ? 'next' : 'prev')) return; if (resuming) resumeNow(); else send(key === 'n' ? 'next' : 'prev'); }
  else if (key === 'l') heartPressed();
  else if (key === 'd') { const item = currentItem(); if (item.id) { if (Controls.why('download')) toast(Controls.why('download')); else Downloads.pressSong(item); } else if (state.id) toast(noTwinText()); }
  else if (key === 's') document.querySelector('[data-shuffle]').click();
  else if (key === 'r') { if (!Controls.why('repeat')) send('repeat'); }
  else if (key === 'f' || e.key === 'F11') { e.preventDefault(); setBigLyrics(!bigLyrics); }
  else if (key === '/') { e.preventDefault(); Search.focus(); }
  else if (key === 'm' && state.volume != null) {
    if (state.volume > 0) { volumeBeforeMute = state.volume; setVolume(0); }
    else setVolume(volumeBeforeMute || 50);
  }
}
window.addEventListener('keydown', onKey);

function onMouseButton(e) {
  if (e.button !== 3) return;
  e.preventDefault();
  if (document.querySelector('dialog[open]')) return;
  if (Welcome.isOpen) { Welcome.back(); return; }
  if (!closeSavePop(false) && !SongMenu.close() && !setNavMenu(false)) backOne();
}
window.addEventListener('mouseup', onMouseButton);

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
