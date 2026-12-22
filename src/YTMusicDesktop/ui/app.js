'use strict';

const $ = (id) => document.getElementById(id);
const all = (sel) => Array.from(document.querySelectorAll(sel));
const send = (cmd, value, id) => {
  // (A song asked for that a mixed playlist didn't ask for ends the mix.)
  if (cmd === 'play' && typeof Mixes !== 'undefined') Mixes.onPlayAsked();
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
    return u.protocol === 'https:' && /(^|\.)(googleusercontent\.com|ytimg\.com|ggpht\.com)$|^i\.scdn\.co$/.test(u.hostname) ? u.href : '';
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

// The playing song's cover. A picture only replaces the one before it once it has fully arrived, which
// on a slow line leaves the last song's cover up for seconds. So the next song's is fetched ahead of
// time, and one that isn't here yet shows its saved copy or the queue row's small one in the meantime.
const NOW_COVER_SIZE = 544, QUEUE_ROW_SIZE = 180, NOW_COVERS_KEPT = 6;
const nowCovers = new Map();
let nowCoverTurn = 0, coverMoved = '', nowMotionKey = '';

const isVideoStill = (url) => /(^|\.)ytimg\.com$/.test(new URL(url).hostname);
const nowCoverUrl = (url, size = NOW_COVER_SIZE) => (isVideoStill(url) ? url : url.replace(/=w\d+-h\d+/, `=w${size}-h${size}`).replace(/=s\d+/, `=s${size}`));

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

async function showNowCover(art) {
  const turn = ++nowCoverTurn;
  all('[data-art]').forEach((e) => { e.hidden = !art; });
  all('[data-noart]').forEach((e) => { e.hidden = !!art; });
  if (!art) return;
  const paint = (src) => {
    all('[data-art]').forEach((e) => { e.src = src; });
    if (art !== coverMoved) { coverMoved = art; Motion.cover(all('[data-art]')); } // (not again when the big picture replaces the small one)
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
  paint(big);
}

// One picture, and only once the current song's has arrived, so it never competes with it. A song
// with a saved copy shows that instantly anyway, and video stills' big addresses can't be worked out.
async function prepareNextCover() {
  const now = state.art && nowCovers.get(nowCoverUrl(state.art));
  if (!now || !now.ready || offline) return;
  const next = queueNow[queueNow.findIndex((t) => t.selected) + 1];
  const art = next && safeArt(next.art);
  if (!art || isVideoStill(art) || nowCovers.has(nowCoverUrl(art)) || await SavedCovers.find(art)) return;
  fetchNowCover(nowCoverUrl(art));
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

const settings = { translateTo: stored('translateTo', 'English'), showTranslations: stored('showTranslations', true), offsetMs: stored('offsetMs', 0), room: stored('room', 'media'), latinLetters: stored('latinLetters', false), lineByLine: stored('lineByLine', false), speakerColours: stored('speakerColours', true), letterEffect: stored('letterEffect', 'off'), animatedCovers: stored('animatedCovers', true), aiAuto: stored('aiAuto', false), aiDev: false, aiModel: stored('aiModel', 'mms'), mistralFirst: stored('mistralFirst', false), checkStyle: stored('checkStyle', 'tile'), devMode: false };
let telnesDeKeySet = false; // (whether telnes.de's write key is saved: it stays with the app too)
let hiddenPlaylists = stored('hiddenPlaylists', []);
let geminiKey = '', mistralKey = '';

function applyLyricsOptions() {
  const api = lyricsApi();
  if (api) api.setOptions({ ...settings });
}

// ---------- the lyrics view, a page of its own inside the Lyrics tab ----------
const lyricsFrame = $('lyrics');
const lyricsApi = () => { try { return lyricsFrame.contentWindow.lyrics || null; } catch { return null; } };
let lyricsTrack = null;
let audioWanted = false;
let wordTrack = ''; // the LRCLIB upload shown, when it is timed word by word (see the Word Synced label)
let wordUnison = ''; // or its page on Unison
let wordLrcRed = ''; // or the song's page on lrc.red (its ISRC)
const setText = (e, text) => { if (e.textContent !== text) e.textContent = text; };
// The song's name has gone unseen under the cover three times (Rhinestone Eyes, then two Balkan songs on
// Spotify, 2026-12-12), with its place kept and the text there: nothing found in the code hides it. Once
// a second, the name on screen is checked; if it can't be seen it's noted (how it looked, never the name)
// and put back: its movements stopped, its own style cleared, the text written anew.
let titleCheckAt = 0, titleNoted = '';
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
    if (e.closest('.view.off, .pane.off, [hidden]') || !e.isConnected) continue;
    // (a place switched off on purpose, like the full-screen bar when it isn't showing)
    let off = false;
    for (let p = e.parentElement; p && !off; p = p.parentElement) off = getComputedStyle(p).display === 'none';
    if (off) continue;
    const anims = e.getAnimations({ subtree: true });
    // (a song change fades it in for a third of a second: only what is still going on after that counts)
    if (anims.some((a) => a.playState === 'running' && (Number(a.currentTime) || 0) < 1000)) continue;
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
    if (titleNoted !== key) { titleNoted = key; send('uiProblem', 0, note); }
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
    api.setGeminiKey(geminiKey);
    if (api.setMistralKey) api.setMistralKey(mistralKey, settings.mistralFirst);
    applyLyricsOptions();
    api.view.onSeek = (seconds) => {
      state.pos = seconds; state.at = performance.now();
      seekHold = { to: seconds, at: performance.now(), playing: state.playing };
      // (Spotify takes about half a second to get there: the lyrics wait on the line until it has.)
      api.setPlayback({ position: seconds, playing: state.playing && state.source !== 'spotify', at: Date.now() });
      seekTo(seconds);
    };
    api.engine.reporter = reportToLrclib;
    api.engine.betterApi.useFetch(askBetterLyrics);
    api.engine.lrcRed.useFetch(askLrcRed);
    api.view.onLatinChange = (on) => {
      settings.latinLetters = on;
      store('latinLetters', on);
      applyQueue(queueNow);
    };
    // Only the song's name goes to Genius, and only when the button is pressed.
    api.view.onGenius = (title, artist) => send('openGenius', 0, [artist, title].filter(Boolean).join(' '));
    // Unison's own pages, and only when one of its links is pressed.
    api.view.onUnison = openUnisonPage;
    api.view.onLrclib = (id) => send('openLrclib', 0, String(id));
    api.view.onBetterLyrics = () => send('openBetterLyrics', 0, '');
    api.view.onLrcRed = (isrc) => send('openLrcRed', 0, String(isrc));
    api.view.onAmll = (login) => send('openAmll', 0, String(login || ''));
    api.view.onSaveTiming = (name, text) => send('saveTiming', 0, JSON.stringify({ name, text }));
    wireDev(api);
    wireAi(api);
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
function wireAi(api) {
  const on = settings.aiDev;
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
  aiSwitch = { video: twin.id, pos: Math.max(0, Number(s.pos) || 0), seeked: false, until: Date.now() + AI_SWITCH_MS,
    fixes: req && req.fixes && req.fixes.length ? req.fixes : null, note: (req && req.note) || '', from: s.title || '' };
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
  if (!w.seeked) { w.seeked = true; if (w.pos > 3) send('seek', w.pos); return; }
  const api = lyricsApi(), made = api && api.engine.aiRequest(w.fixes);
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
  if (s.id === b.video) { b.pos = Number(s.pos) || 0; b.dur = Number(s.dur) || b.dur; b.ended = false; return; }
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
  send('aiTime', auto ? 1 : 0, JSON.stringify({ video: state.id, key: req.key, length: req.length, lines: req.lines, title: state.title || '', ...(req.note ? { note: req.note } : {}), model: settings.aiModel }));
}
function aiAutoCheck() {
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
// "“Title”" when the song is known, else "the song".
function aiSong(key) { const t = aiTitles.get(key); return t ? '“' + t + '”' : 'the song'; }
function onAiMessage(m) {
  const api = lyricsApi();
  const now = !!api && api.engine.key === m.key;
  aiJobState(m.key, m.type === 'aiStatus' ? m.state : 'done');
  aiBackDone(m.key, m.type === 'aiStatus' ? m.state : 'done');
  if (m.type === 'aiTimed') {
    const kept = api && api.engine.saveAiTiming(m.key, m.starts, m.ends);
    // (A Spotify song may have a twin now, see twinKey: the song on is looked at again at its next report,
    // so it shows the timing the AI just made on its twin. Smack That, 2026-12-11: it kept its own lyrics.)
    if (kept) { twins.clear(); lyricsTrack = null; }
    // (Never nothing at all when asked: an answer that couldn't be kept is said.)
    if (!kept && !m.auto && api) { api.view.toast('The AI timed ' + aiSong(m.key) + ' again, but its timing couldn’t be kept: the lyrics shown for it changed meanwhile. Try again with the song on.', 8000); return; }
    const same = kept && api.engine.aiSameAsBefore ? api.engine.aiSameAsBefore(m.key) : false;
    if (kept && !m.auto) {
      const song = aiSong(m.key), when = now ? 'They show now.' : 'They show the next time it plays.';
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
      + 'They may be wrong: right-click a line to write them again with a hint.', 7000);
    return;
  }
  // (The automatic timing works quietly, but says when it can't work at all.)
  if (api && AI_SAYS[m.state] && (!m.auto || m.state === 'missing')) api.view.toast(AI_SAYS[m.state], 4000);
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
  return api ? api.engine.shown(text) : String(text || '');
}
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
function twinKey(s) {
  const own = (s.artist + '|' + s.title).toLowerCase(), ask = own + '|' + Math.round(s.dur || 0);
  const had = twins.get(ask);
  if (had && (had.key || Date.now() - had.at < TWIN_NONE_MS)) return had.key;
  const core = coreTitle(s.title), mine = artistsOf(s.artist);
  let best = null, bestOff = Infinity;
  for (let i = 0; i < localStorage.length; i++) {
    const m = /(?:^|:)(yourwords|mytiming):(.*)$/.exec(localStorage.key(i) || '');
    if (!m) continue;
    const song = m[2];
    if (song === own) { best = null; break; } // (it has its own)
    const at = song.indexOf('|');
    if (at < 0 || coreTitle(song.slice(at + 1)) !== core || !artistsOf(song.slice(0, at)).some((a) => mine.includes(a))) continue;
    if (hasOtherGuest(s, song.slice(0, at), song.slice(at + 1))) continue;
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
  if (!ytTwins.has(s.id)) ytTwins.set(s.id, (async () => {
    const kept = keptTwin(s.id);
    if (kept) return kept.item;
    const core = coreTitle(s.title), mine = artistsOf(s.artist);
    const m = await fetchData({ kind: 'search', query: `${s.title} ${String(s.artist).split(',')[0]}`, filter: 'songs', alone: true });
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
    keepTwin(s.id, best);
    return best;
  })());
  return ytTwins.get(s.id);
}
// Spotify's page got stuck on a song (it says it plays, no sound comes, the time stays at 0:00; Sofia by
// Alvaro Soler, 2026-12-16): the same song plays from YouTube Music instead.
async function onSpotifyStuck(m) {
  toast('Spotify couldn\'t start this song. Looking for it on YouTube Music…', true);
  const twin = await youTubeTwin({ ...m, id: m.id || 'stuck:' + m.title });
  if (!twin || !twin.endpoint || !twin.endpoint.watchEndpoint) {
    toast(twinSearchFailed ? 'Spotify couldn\'t start this song, and YouTube Music didn\'t answer the search. Try playing it again.'
      : 'Spotify couldn\'t start this song, and it wasn\'t found on YouTube Music. Try playing it again.');
    return;
  }
  toast('Spotify couldn\'t start this song, so it plays from YouTube Music.');
  send('play', 0, JSON.stringify({ watchEndpoint: twin.endpoint.watchEndpoint }));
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
    const twin = s.source === 'spotify' && s.title ? twinKey(s) : null;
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
    if (!$('spotifyOn').checked || offline) { toast('Spotify isn\'t on, so ' + lastSong.title + ' can\'t continue.'); resumeStarted = false; resumeTo = null; return; }
    if (spotifyHolds()) { send('spotifyResume'); return; }
    send('spotifyPlay', 0, JSON.stringify({ album: sp[1], track: '', title: sp[2] }));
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
function currentItem() {
  if (state.source === 'spotify') {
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
  text = (text || '').replace(/\s*•\s*/g, ' · ');
  const links = [
    ...((item && item.artists) || []).map((a) => ({ name: a.name, open: () => openArtist(linkItem(a)) })),
    ...(item && item.album ? [{ name: item.album.name, open: () => openDetail(linkItem(item.album, 'Album')) }] : []),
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
  const waits = !fromSpotify && !!lastSong && s.signedIn && (!s.title || (onlyLoaded && s.id !== lastSong.id));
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
    s = resumeState(s);
  }
  if (parkedAt != null) s = { ...s, pos: parkedAt };
  // The position as it is now: the page says when it read it, and under load (a game running) the
  // report can take a moment to get here. Without this the lyrics and the time would run behind.
  const age = reportAge(s);
  if (age) s = { ...s, pos: s.pos + age };
  const playingChanged = s.playing !== state.playing;
  state.pos = s.pos; state.dur = s.dur; state.playing = s.playing; state.at = performance.now();
  state.title = s.title; state.artist = s.artist; state.volume = s.volume; state.liked = !!s.liked;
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
  state.repeat = s.repeat;
  const repeating = s.repeat === 'ONE' || s.repeat === 'ALL';
  all('[data-repeat]').forEach((b) => {
    b.classList.toggle('active', repeating);
    b.setAttribute('aria-pressed', String(repeating));
    b.setAttribute('aria-label', s.repeat === 'ONE' ? 'Repeat: this song' : s.repeat === 'ALL' ? 'Repeat: this queue' : 'Repeat: off');
    setIcon(b.querySelector('svg'), s.repeat === 'ONE' ? 'repeat-one' : 'repeat');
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
  // The upload's page on LRCLIB (only its number goes to the host, and only when the icon is pressed).
  // Whichever source the song's lyrics came from gets a link and a credit, timed or not.
  const found = !!lyrics && ['synced', 'plain', 'instrumental'].includes(lyrics.kind);
  const credit = found ? lyrics.credit : null;
  setText($('wordFlag'), credit && credit.timing === 'syllable' ? 'Syllable Synced' : 'Word Synced');
  wordUnison = credit && !credit.api ? `song/${credit.video}?variantId=${credit.id}` : '';
  wordLrcRed = credit && /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(String(credit.lrcred || '')) ? String(credit.lrcred) : '';
  wordTrack = found && /^[1-9]\d{0,11}$/.test(String(lyrics.trackId)) ? String(lyrics.trackId) : '';
  const source = wordUnison ? 'Unison' : wordLrcRed ? 'lrc.red' : wordTrack ? 'LRCLIB' : '';
  $('wordLink').hidden = !source;
  $('wordLink').title = `Open these lyrics on ${source}`;
  $('wordLink').setAttribute('aria-label', $('wordLink').title + ', in your browser');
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
  all('[data-title]').forEach((e) => setText(e, latinName(s.title) || 'Nothing playing'));
  if (s.title) checkTitleShown(latinName(s.title));
  const artistLine = s.title ? latinName([s.artist, s.album].filter(Boolean).join(' · ')) : 'Pick a song to start';
  const nowItem = s.title ? currentItem() : null, lineItem = nowItem ? { ...latinLinks(nowItem), explicit: nowItem.explicit } : null;
  const lineKey = JSON.stringify([artistLine, lineItem && lineItem.artists, lineItem && lineItem.album, lineItem && lineItem.explicit]);
  if (lineKey !== artistLineKey) {
    artistLineKey = lineKey;
    all('[data-artist]').forEach((e) => fillLinked(e, artistLine, lineItem));
  }
  document.title = s.title ? s.title + ' · telnes' : 'telnes';
  showHeroContext(s);

  const isVideo = !!s.art && s.source !== 'spotify' && !!safeArt(s.art) && isVideoStill(safeArt(s.art));
  const art = safeArt((isVideo && albumCoverOfVideo.get(s.id)) || s.art);
  all('[data-songsfor]').forEach((b) => { b.hidden = !isVideo || !s.title; });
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
    showNowCover(art);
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

  all('[data-toggle]').forEach((e) => { e.setAttribute('aria-label', s.playing ? 'Pause' : 'Play'); e.classList.toggle('playing', s.playing); });
  // These are drawings, which have no "hidden" setting of their own: only the attribute works.
  all('[data-iplay]').forEach((e) => e.toggleAttribute('hidden', s.playing));
  all('[data-ipause]').forEach((e) => e.toggleAttribute('hidden', !s.playing));

  $('like').classList.toggle('liked', s.liked);
  all('[data-add]').forEach((b) => b.classList.toggle('liked', !!s.liked));
  $('like').setAttribute('aria-label', s.liked ? 'Remove like' : 'Like');

  all('[data-seek]').forEach((e) => { e.max = Math.max(1, Math.floor(s.dur)); });
  all('[data-dur]').forEach((e) => { e.textContent = fmt(s.dur); });
  if (!state.volumeHeld) all('[data-volume]').forEach((e) => { e.value = s.volume; fillSlider(e); });

  if (!homeLocalReady) { homeLocalReady = true; if (typeof Mixes !== 'undefined') Mixes.onChange(renderHomeLocal); renderHomeLocal(); }
  if (s.signedIn && !homeLoaded) { homeLoaded = true; loadHome(); loadRailLists(); }
  if (real) Stats.note(s);
}

// How far along a slider is, for the coloured part of its track.
function fillSlider(input) {
  const min = Number(input.min), max = Number(input.max);
  input.style.setProperty('--p', (max > min ? (Number(input.value) - min) / (max - min) * 100 : 0) + '%');
}

// The room behind the Playing and album screens takes its colour from the cover showing there.
function refreshAmbient() {
  const own = current === 'detail' && !$('detailArt').hidden ? $('detailArt').src
    : current === 'artist' && !$('artistArt').hidden ? $('artistArt').src : '';
  const src = settings.room === 'off' ? '' : own || (current === 'playing' || settings.room === 'all' ? state.art : '');
  const ambient = $('ambient');
  // Remembers what was asked for, as a saved cover may be what's showing.
  if (src && ambient.asked !== src) {
    ambient.asked = src;
    roomPicture(src).then((pre) => { if (ambient.asked === src) Motion.room(ambient, pre || src, !!pre); });
  }
  ambient.classList.toggle('on', !!src);
}

// The room's picture: the cover blurred once into a small picture, strong in colour and dim, which
// the window only stretches. Blurring the screen-sized cover itself had to be redone around anything
// that moved over it (the lyrics, the visualizer), many times a second. (If the cover can't be read
// back, it's blurred the old way.) Its look is the style sheet's for .ambient: blur 90px on a layer
// 128% of the window, saturate 1.9, brightness 0.42.
const ROOM = { blur: 90, saturate: 1.9, bright: 0.42, layer: 1.28, size: 256 };
function roomPicture(src) {
  return new Promise((resolve) => {
    const img = new Image();
    if (/^https?:/.test(src)) img.crossOrigin = 'anonymous';
    img.onerror = () => resolve(null);
    img.onload = () => {
      try {
        const N = ROOM.size, c = document.createElement('canvas');
        c.width = c.height = N;
        const g = c.getContext('2d');
        const layer = Math.max(innerWidth, innerHeight, 800) * ROOM.layer;
        const r = ROOM.blur * N / layer, pad = Math.ceil(r * 3), sq = Math.min(img.naturalWidth, img.naturalHeight);
        if (!sq) { resolve(null); return; }
        g.filter = `blur(${r.toFixed(2)}px) saturate(${ROOM.saturate}) brightness(${ROOM.bright})`;
        // Drawn a little larger than the canvas, so its edges don't fade to nothing.
        g.drawImage(img, (img.naturalWidth - sq) / 2, (img.naturalHeight - sq) / 2, sq, sq, -pad, -pad, N + 2 * pad, N + 2 * pad);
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
  const on = state.shuffle || performance.now() < shuffleAsked;
  all('[data-shuffle]').forEach((b) => {
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', on ? 'Shuffle: on' : 'Shuffle: off');
  });
  const looping = state.repeat === 'ALL';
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
  // A drag in progress keeps its rows; the newest list follows when it ends.
  if (queueDragging) { queueWaiting = { items, autoplay }; return; }
  queueNow = items;
  autoNow = autoplay || { on: true, shown: false, items: [] };
  artistLineKey = '';
  // Up next starts at the current song: what already played is left out.
  const at = Math.max(0, items.findIndex((t) => t.selected));
  $('queueRows').replaceChildren(...items.slice(at).map((t) => queueRow(t, at)));
  // Only the rows are rebuilt, so the switch keeps its focus.
  $('autoplayRow').hidden = !autoNow.shown;
  $('autoplayOn').checked = !!autoNow.on;
  $('autoRows').replaceChildren(...(autoNow.shown && autoNow.on ? autoNow.items : []).map(autoRow));
  // Only a new song returns to the top, so editing the list keeps your place in it.
  const nowId = items[at] ? items[at].id : '';
  if (nowId !== queueShownId) { queueShownId = nowId; $('queue').scrollTop = 0; }
  prepareNextCover();
  tellUpcomingSong();
}

async function queueAct(query, failure, success) {
  const r = await act(query);
  if (!r.ok) toast(failure);
  else if (success) toast(success);
}

function queueRow(t, at) {
  // (A Spotify row's id is only its place in Spotify's queue, so the song menus, which act on YouTube, don't get it.)
  const item = { id: t.spotify ? '' : t.id, title: latinName(t.title), subtitle: latinName(t.artist), time: t.time, art: t.art, explicit: t.explicit, ...latinLinks(t) };
  const wrap = make('div', 'queuerow');
  // Spotify's queue (read from its page) can only be played from: moving and removing are YouTube's.
  if (t.spotify) {
    const own = songRow(item, () => { if (!t.selected) send('jump', t.index, t.id); }, t.selected ? { current: true } : {});
    if (t.selected) { own.classList.add('current'); Vis.markRow(own, true); }
    wrap.append(own);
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
  wrap.draggable = true;
  wrap.addEventListener('dragstart', (e) => {
    queueDragging = { t, wrap, at };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', t.title);
    wrap.classList.add('dragging');
  });
  wrap.addEventListener('dragend', endQueueDrag);
  wrap.addEventListener('dragover', (e) => {
    if (!queueDragging || queueDragging.wrap === wrap) return;
    e.preventDefault();
    const r = wrap.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
    clearDropMarks();
    wrap.classList.add(after ? 'dropafter' : 'dropbefore');
  });
  wrap.addEventListener('drop', (e) => {
    if (!queueDragging || queueDragging.wrap === wrap) return;
    e.preventDefault();
    const from = queueDragging.t.index, moving = queueDragging.wrap;
    const r = wrap.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
    const slot = t.index + (after ? 1 : 0);
    const to = from < slot ? slot - 1 : slot;
    if (to !== from) {
      if (after) wrap.after(moving); else wrap.before(moving);
      queueAct({ kind: 'queueMove', index: from, videoId: queueDragging.t.id, to }, 'Could not move this song.');
    }
  });
  return wrap;
}

// A song Autoplay would add. Pressing it plays it, and YouTube moves it into the queue.
function autoRow(t) {
  const item = { id: t.id, title: latinName(t.title), subtitle: latinName(t.artist), time: t.time, art: t.art, explicit: t.explicit, ...latinLinks(t) };
  const wrap = make('div', 'queuerow');
  wrap.append(songRow(item, () => send('jumpAuto', t.index, t.id), {}));
  return wrap;
}

$('autoplayOn').addEventListener('change', () => {
  autoNow = { ...autoNow, on: $('autoplayOn').checked };
  if (!autoNow.on) $('autoRows').replaceChildren();
  send('autoplay', autoNow.on ? 1 : 0);
});

function clearDropMarks() {
  all('.queuerow.dropafter, .queuerow.dropbefore').forEach((x) => x.classList.remove('dropafter', 'dropbefore'));
}

function endQueueDrag() {
  if (queueDragging) queueDragging.wrap.classList.remove('dragging');
  queueDragging = null;
  clearDropMarks();
  if (queueWaiting) { const w = queueWaiting; queueWaiting = null; applyQueue(w.items, w.autoplay); }
}

function removeFromQueue(t, wrap) {
  wrap.remove();
  queueAct({ kind: 'queueRemove', index: t.index, videoId: t.id }, 'Could not remove this song.');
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
    const done = state.dur ? Math.max(0, Math.min(1, shown / state.dur)) : 0;
    all('[data-heroprog]').forEach((e) => e.style.setProperty('--p', String(done)));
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
  switchView(last.view);
  $('view-' + last.view).scrollTop = last.scroll;
}

function switchView(name) {
  const moved = name !== current;
  current = name;
  send('log', 0, 'view ' + name);
  all('.view').forEach((v) => v.classList.toggle('off', v.id !== 'view-' + name));
  // (Now playing has its own heart, so the bar's steps aside: one heart on screen.)
  document.body.classList.toggle('onplaying', name === 'playing');
  if (moved) Motion.screen($('view-' + name));
  all('[data-view]').forEach((b) => b.classList.toggle('on', b.dataset.view === name));
  // The menu button lights up for the screens only the menu leads to.
  $('navButton').classList.toggle('on', name === 'stats' || name === 'settings' || name === 'downloads');
  all('.raillist').forEach((b) => b.classList.toggle('on', name === 'detail' && !!detailItem && browseIdOf(detailItem) === b.dataset.id));
  // The box stays on screen everywhere, and coming back to the window shouldn't reopen Search.
  if (name !== 'search' && document.activeElement === $('q')) $('q').blur();
  $('bar').hidden = name === 'playing';
  refreshAmbient();
  if (name === 'library' && !libraryLoaded) loadLibrary();
  if (name === 'home') {
    if (Date.now() - lazyAt > HOME_STALE) { lazyRows.clear(); lazyAt = Date.now(); }
    renderHomeLocal();
    setTimeout(refreshHomeSpotify, 1500);
  }
  if (name === 'settings') showHiddenStatus();
  if (name === 'stats') Stats.render();
  if (name === 'downloads') Downloads.render();
  if (name === 'search' && !$('searchBody').children.length) showSearchStart();
  Vis.refresh();
}

// ---------- music data ----------
let lastQuery = '';
let nextRequest = 1;
const pending = new Map();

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
  target.replaceChildren(make('p', 'note', 'Loading…'));
  pending.set(reqId, { target, after, options, path });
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
  if (!m.ok && req.options.home) { req.target.replaceChildren(); homeYtFailed(); return; } // (Home's rows just stay away)
  if (!m.ok) {
    req.target.replaceChildren(make('p', 'note', m.offline ? 'You\'re offline. Your downloads still play.' : 'Could not load this. Try again in a moment.'));
    return;
  }
  req.options.editable = !!m.editable;
  if (m.header && !req.options.art) req.options.art = m.header.art;
  if (req.options.limit) {
    const items = m.shelves.flatMap((s) => s.items).slice(0, req.options.limit);
    m.shelves = items.length ? [{ title: '', items, more: '' }] : [];
  }
  if (!m.shelves.length && !req.options.home) req.target.replaceChildren(req.options.empty ? emptyState(...req.options.empty) : make('p', 'note', 'Nothing here.'));
  else if (req.options.search) req.target.replaceChildren(renderSearch(m.shelves, req.path, m.bestSong, m.also));
  else if (req.options.home) renderHome(m.shelves, req);
  else req.target.replaceChildren(...m.shelves.map((s) => renderShelf(s, req.options, req.path)));
  if (req.after) req.after(m.shelves, !!m.editable, m.header, m.listDownload);
  if (req.options.scrollTo) req.target.closest('.view').scrollTop = req.options.scrollTo;
  if (req.options.scrollTo === undefined) Motion.reveal(req.target);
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
      onAnswer: (m) => {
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

const isArtistItem = (item) => /^(UC|MPLA)/.test(browseIdOf(item));

function openItem(item) {
  const e = item.endpoint;
  if (e && e.browseEndpoint) { if (isArtistItem(item)) openArtist(item); else { noteRecent(item); openDetail(item); } }
  else playItem(item);
}

function playItem(item) {
  const e = item.play || item.endpoint;
  if (!e || e.browseEndpoint) return;
  // Without internet, a song only plays if it's downloaded, and only when asked for from its list.
  if (offline && item.id) {
    const local = Downloads.endpointFor(item.id);
    if (local) send('play', 0, JSON.stringify(local));
    else toast('You\'re offline, and this song isn\'t downloaded.');
    return;
  }
  if (spotifyFirst(item, e)) return;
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
function spotifyFirst(item, e) {
  if (!stored('spotifyFirst', false) || !$('spotifyOn').checked || offline) return false;
  const video = e.watchEndpoint && e.watchEndpoint.videoId;
  const artist = artistOfItem(item);
  if (!video || !item.title || item.isVideo || !artist) return false;
  if (spotifyAsk) clearTimeout(spotifyAsk.timer);
  if (typeof Mixes !== 'undefined') Mixes.onPlayAsked();
  const id = 'sf' + (++spotifyAskTurn);
  spotifyAsk = { id, item, e, artist, dur: lengthIn(item.time) || lengthIn(item.subtitle) || 0, playing: false };
  spotifyAsk.timer = setTimeout(() => spotifyFallBack(id), 7000);
  send('spotifyFind', 0, JSON.stringify({ q: `${coreTitleWords(item.title)} ${artist.split(/\s*,\s*/)[0]}`.slice(0, 200), id }));
  return true;
}
const coreTitleWords = (t) => String(t).replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/\s+-\s+.*$/, '').trim() || String(t);
function spotifyFallBack(id) {
  if (!spotifyAsk || spotifyAsk.id !== id) return;
  const e = spotifyAsk.e;
  clearTimeout(spotifyAsk.timer);
  spotifyAsk = null;
  send('play', 0, JSON.stringify(e));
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
// Every release of the song Spotify showed, the song's own album first.
function spotifyHits(found, item, artist, dur) {
  const core = coreTitle(item.title), mine = artistsOf(artist);
  const same = (found || []).filter((x) => coreTitle(x.title) === core
    && artistsOf(x.artists.join(', ')).some((n) => mine.includes(n))
    && !hasOtherGuest({ artist, title: item.title }, x.artists.join(', '), x.title)
    && (!dur || !x.dur || Math.abs(x.dur - dur) <= 3));
  const album = albumWords(albumOfItem(item)), bare = albumWords(coreTitle(albumOfItem(item)));
  const first = (album && (same.find((x) => albumWords(x.albumName) === album)
    || same.find((x) => albumWords(coreTitle(x.albumName || '')) === bare))) || same[0];
  return first ? [first, ...same.filter((x) => x !== first)] : [];
}
function onSpotifyFound(m) {
  const a = spotifyAsk;
  if (!a || a.id !== m.id || a.playing) return;
  const hit = spotifyHit(m.found, a.item, a.artist, a.dur);
  if (!hit) { spotifyFallBack(a.id); return; }
  a.playing = true;
  clearTimeout(a.timer);
  a.timer = setTimeout(() => spotifyFallBack(a.id), 15000);
  send('spotifyPlay', 0, JSON.stringify({ album: hit.album, track: hit.track, title: hit.title }));
}
// Spotify's answer to playing it: true when it was this one's.
function onSpotifyFirstPlayed(m) {
  const a = spotifyAsk;
  if (!a || !a.playing) return false;
  if (m.ok) { clearTimeout(a.timer); spotifyAsk = null; } else spotifyFallBack(a.id);
  return true;
}

// ---------- "Play next" / "Add to queue" while Spotify plays ----------
// YouTube Music's queue would start the song there at once (nothing plays there), so the same song is
// looked for on Spotify (as above) and added to Spotify's own queue instead.
const spotifyQueueAsks = new Map();
let spotifyQueueTurn = 0;
function addToSpotifyQueue(item, next) {
  const artist = artistOfItem(item);
  if (!item.title || !artist) { toast(`Spotify is playing, and ${item.title || 'this'} can't be looked for there.`); return; }
  const id = 'sq' + (++spotifyQueueTurn);
  const ask = { item, artist, next, dur: lengthIn(item.time) || lengthIn(item.subtitle) || 0 };
  ask.timer = setTimeout(() => spotifyQueueDone(id, false, 'noAnswer'), 20000);
  spotifyQueueAsks.set(id, ask);
  toast(`Adding to Spotify's queue: ${item.title}`, true);
  send('spotifyFind', 0, JSON.stringify({ q: `${coreTitleWords(item.title)} ${artist.split(/\s*,\s*/)[0]}`.slice(0, 200), id }));
}
// True when the answer was for one of these.
function onSpotifyQueueFound(m) {
  const a = spotifyQueueAsks.get(m.id);
  if (!a) return false;
  const hit = spotifyHit(m.found, a.item, a.artist, a.dur);
  if (!hit) spotifyQueueDone(m.id, false, 'notOnSpotify');
  else send('spotifyQueue', 0, JSON.stringify({ album: hit.album, track: hit.track, title: hit.title, id: m.id }));
  return true;
}
function spotifyQueueDone(id, ok, why) {
  const a = spotifyQueueAsks.get(id);
  if (!a) return;
  clearTimeout(a.timer);
  spotifyQueueAsks.delete(id);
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
  clearInterval(offlineTimer);
  if (on) {
    showDownloadsIfOffline();
    offlineTimer = setInterval(async () => {
      const m = await Lists.ask({ kind: 'home' });
      if (m.ok) { setOffline(false); loadHome(); }
    }, OFFLINE_CHECK_MS);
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

function card(item) {
  const b = make('button', 'card');
  b.type = 'button';
  b.addEventListener('click', () => openItem(item));
  attachMenu(b, item);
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
  $('q').value = songsQueryFor(s);
  searchFilter = 'songs';
  all('.chip[data-filter]').forEach((x) => x.classList.toggle('on', x.dataset.filter === 'songs'));
  showView('search');
  runSearch();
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
    done: () => wrap.remove(),
  });
  const removable = options && options.editable && item.setVideoId;
  const menuOptions = removable ? { end: [{ label: 'Remove from this playlist', danger: true, run: askRemove }] } : {};
  attachMenu(row, item, menuOptions);
  const actions = make('div', 'rowacts');
  actions.append(rowAction('Add to playlist', ADD_ICON, () => {
    const by = (item.artists || []).map((a) => a.name).join(', ') || item.subtitle;
    openAddDialog(item.id, item.title, by, Mixes.entryOfVideo(item.id, item.title, by, item));
  }));
  if (removable) actions.append(rowAction('Remove from this playlist', REMOVE_ICON, askRemove));
  actions.append(menuButton(item, menuOptions));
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
function act(query) {
  return new Promise((resolve) => {
    const reqId = nextAct++;
    pendingActs.set(reqId, (m) => {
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
  if (syncPop) {
    const sig = syncSig(e);
    if (syncPop.sig !== sig) { syncPop.sig = sig; fillSyncPop(); }
  }
}
const syncSig = (e) => JSON.stringify(e ? [settings.devMode, e.shownSource && e.shownSource(), e.localSync && e.localSync(), e.review && e.review(), e.siteReview && e.siteReview()] : null);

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
  $('syncPopHead').textContent = local ? (local.checked ? 'telnes sync' : 'telnes sync test')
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
  if (card && card.label && card.label !== 'Lyrics from ' + card.name) what.append(make('span', 'scmuted', card.label));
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
// The card without developer mode: telnes.de's check of the lyrics showing (and its score, if it has one), to read.
function fillSiteCard(e, body, local) {
  const r = e.siteReview ? e.siteReview() : null;
  if (local) body.append(make('p', 'scnote', local.checked ? 'Timed word by word for telnes.' : 'Timed on this PC, not checked yet.'));
  if (!r || !r.current) {
    body.append(make('p', 'spnote', 'These lyrics haven’t been checked yet.'));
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
function openSyncPop(anchor) {
  const api = lyricsApi(), e = api && api.engine;
  if (!e || !e.review) return;
  if (syncPop) { closeSyncPop(true); return; }
  closeSavePop(false);
  const review = e.review();
  const a = anchor && anchor.getClientRects().length ? anchor.getBoundingClientRect() : null;
  syncPop = { id: state.id, sig: syncSig(e), anchor: a ? anchor : null, opener: document.activeElement, side: a && a.top < 360 && innerHeight - a.bottom > a.top ? 'below' : 'above',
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
  if (img && typeof cover === 'object') { img.alt = ''; setItemCover(img, cover, 96); thumb.append(img); }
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
      if (retry) { const t = make('button', 'textbtn', 'Try again'); t.type = 'button'; t.addEventListener('click', retry); p.append(t); }
      put(...before, p);
    },
  };
}

// ---- YouTube Music's part ----
// song: { videoId, title, artist, own }; own: the song playing here, whose Liked Music is the player's own heart.
async function loadYtSection(ctx, sec, song) {
  const { videoId, title, artist } = song;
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
  open.append(thumb, make('span', 't1', 'New private playlist'));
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
  const q = `${coreTitleWords(song.title)} ${String(song.artist || '').split(/\s*,\s*/)[0]}`.slice(0, 200).trim();
  if (!q || !song.artist) { sec.note('Not found on Spotify.'); return; }
  const m = await spotifyTurn(ctx, () => new Promise((resolve) => {
    const id = 'sv' + (++spotifyFindTurn);
    const timer = setTimeout(() => { spotifyFinds.delete(id); resolve(null); }, 25000);
    spotifyFinds.set(id, (x) => { clearTimeout(timer); resolve(x); });
    send('spotifyFind', 0, JSON.stringify({ q, id }));
  }));
  if (savePop !== ctx || !m) return;
  if (m.unavailable) { sec.el.remove(); placeSavePop(); return; }
  const hits = spotifyHits(m.found, { title: song.title, album: song.album ? { name: song.album } : null }, song.artist, song.dur);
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
  const spotify = state.source === 'spotify';
  const heart = anchor || visibleHeart();
  const seen = lastStateSeen || {};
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
    loadYtSection(ctx, yt, { videoId: state.id, title, artist, own: true });
    if ($('spotifyOn').checked) { $('savePopBody').append(sp.el); spotifyForSong(ctx, sp, song); }
  } else {
    $('savePopBody').append(sp.el, yt.el);
    loadSpotifySection(ctx, sp, null);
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
  $('savePopBody').replaceChildren();
  $('savePopStatus').textContent = '';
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
  if (!state.id) return;
  if (savePop) { closeSavePop(true); return; }
  openSavePop(anchor instanceof Element ? anchor : null);
}

$('addClose').addEventListener('click', () => $('addDialog').close());
$('like').addEventListener('click', () => Motion.pop($('like')));
$('like').setAttribute('aria-haspopup', 'dialog');
$('confirmNo').addEventListener('click', () => $('confirmDialog').close());
// The bar's playlist button opens the same "Save to" list as the heart, over itself.
all('[data-add]').forEach((b) => {
  b.setAttribute('aria-haspopup', 'dialog');
  b.addEventListener('click', () => heartPressed(b));
});

// Letters without accents, so "Ceca" finds "Čeča"; words of one letter don't count. A part's
// number is one spelling, so "Part 2", "Pt. 2" and "Pt. II" are the same words.
const PART_WORDS = new Map([['pt', 'pt'], ['part', 'pt'], ['vol', 'vol'], ['volume', 'vol']]);
const ROMAN_NUMBERS = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'];
const plainWords = (s) => String(s).toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/\p{M}/gu, '')
  .split(/[^\p{L}\p{N}]+/u)
  .map((w, i, ws) => {
    if (PART_WORDS.has(w)) return PART_WORDS.get(w);
    if (!PART_WORDS.has(ws[i - 1])) return w;
    return ROMAN_NUMBERS.includes(w) ? String(ROMAN_NUMBERS.indexOf(w) + 1) : w;
  })
  .filter((w, i, ws) => w.length > 1 || (/\d/.test(w) && (ws[i - 1] === 'pt' || ws[i - 1] === 'vol')));

// Songs come before videos, keeping YouTube's order otherwise.
const songsFirst = (items) => [...items.filter((i) => !i.isVideo), ...items.filter((i) => i.isVideo)];

// Is this the song that video is of? Its name and artist are all in the video's own text.
function isSongOf(song, video) {
  const words = plainWords(video.title + ' ' + (video.subtitle || ''));
  const found = (text) => plainWords(text).every((w) => words.includes(w));
  return found(song.title) && (song.artists || []).slice(0, 1).every((a) => found(a.name));
}

// The order a search's results are shown in: the first is the top result.
// YouTube Music's own order is often poor for a plain name: "Fairytale" led with a song of 2K plays,
// "Tame Impala" with a song rather than the band, "Currents" with a remix. So the results are sorted
// here: how well each matches the words searched first, then how much it's played. `also` is the other
// search asked beside it (everything beside songs, songs beside everything), for its artists, albums,
// videos and plays.
function searchOrder(shelves, bestSong, query, also = [], filter = 'songs') {
  const found = shelves.flatMap((s) => s.items);
  const extra = also.flatMap((s) => s.items);
  // YouTube's best match can be a song's video: the song itself goes first, not the songs after it.
  const lead = bestSong && found[0] && isSongOf(bestSong, found[0]) ? [bestSong] : [];
  const seen = new Set();
  const once = (i) => { const key = i.id || browseIdOf(i); if (!key) return true; if (seen.has(key)) return false; seen.add(key); return true; };
  const items = songsFirst([...lead, ...found.filter((i) => !lead.some((l) => l.id === i.id))]).filter(once);
  // Songs the search of everything found that the search of songs didn't ("Say My Name" by Destiny's Child).
  if (filter === 'songs') items.push(...extra.filter((i) => i.id && !i.isVideo).filter(once));
  const words = plainWords(query);
  if (!words.length || !items.length) return items;

  const isSong = (i) => !!i.id && !i.isVideo;
  const artistNames = (i) => (i.artists || []).map((a) => a.name).join(' ');
  // 0: the song's name is what was searched, maybe with its artist ("Rammstein Sonne").
  // 1: every word is in its name, artist or album. 2: less related (kept in YouTube's order).
  // (After " - " comes a version, "Remastered 2011"; anything else there and it's "Artist - Name".)
  const tierOf = (i) => {
    const name = nameOf(i.title), byName = plainWords(i.title + ' ' + artistNames(i));
    const dash = String(i.title).match(/\s-\s(.*)$/);
    const plain = !dash || plainWords(dash[1]).every((w) => VERSION_WORD.test(w) || words.some((q) => sameWord(q, w)));
    if (plain && name.length && name.every((w) => words.some((q) => sameWord(q, w))) && hasWords(byName, words)) return 0;
    return hasWords(plainWords(i.title + ' ' + (i.subtitle || '')), words) ? 1 : 2;
  };
  const videos = [...items, ...extra].filter((i) => i.isVideo && i.id && !isEpisode(i));
  // How much a song is played, counting its own music video's views ("Dreams pt. II": 13M plays, 137M views).
  const popularity = (i) => Math.max(playsOf(i) || 0, viewsOf(i) || 0, ...videos.filter((v) => isVersionOf(i, v)).map((v) => viewsOf(v) || 0));
  const scored = items.map((i, at) => ({ i, at, tier: isSong(i) ? tierOf(i) : 3, pop: isSong(i) ? popularity(i) : 0 }));
  // A song whose name holds every word searched, played far more than any named just that, is the one
  // meant: "Rhinestone" is Rhinestone Eyes (343M plays), as on YouTube, not a "Rhinestone" of 75K (2026-12-05).
  const namedPop = Math.max(0, ...scored.filter((s) => s.tier === 0).map((s) => s.pop));
  for (const s of scored) {
    if (s.tier === 1 && s.pop >= Math.max(1e6, namedPop * 100) && hasWords(nameOf(s.i.title), words)) s.tier = 0;
  }
  scored.sort((a, b) => a.tier - b.tier || (a.tier < 2 ? b.pop - a.pop : 0) || a.at - b.at);
  // The same song twice (an album and its deluxe edition): only the first. A remix isn't the same.
  const editions = new Set();
  const ranked = scored.filter((s) => {
    if (s.tier > 1) return true;
    const key = plainWords(s.i.title).join(' ') + '|' + ((s.i.artists || [])[0] || {}).browseId;
    if (editions.has(key)) return false;
    editions.add(key);
    return true;
  });
  let order = ranked.map((s) => s.i);
  const best = ranked[0].tier < 2 ? ranked[0] : null;

  // Words from the lyrics ("la lalalalal tonight we party"): no song is named with them, and YouTube found
  // the song by its words. The songs whose own video it found too go first (YouTube's order among
  // them) and aren't "less related": On The Floor, there as its official video, had gone under songs
  // that merely share "tonight" and "party" (2026-12-04).
  if (!best && words.length >= 3) {
    // (Its name without what's in brackets: "On The Floor (Radio Edit)" is the song of "On The Floor (Official Music Video)".)
    const sungIn = (i, v) => { const t = plainWords(v.title + ' ' + (v.subtitle || '')), a = (i.artists || [])[0]; return !!a && nameOf(i.title).length > 0 && hasWords(t, nameOf(i.title)) && hasWords(t, plainWords(a.name)); };
    const sung = order.filter((i) => isSong(i) && videos.some((v) => sungIn(i, v)));
    if (sung.length) { order = [...sung, ...order.filter((i) => !sung.includes(i))]; order.sung = new Set(sung); }
  }

  // An artist or album named what was searched leads when the songs found are theirs ("Tame Impala",
  // "Currents"; YouTube's own pick for "Currents" was a little-known band called Currents) or when no
  // song is named that. A single named like its song doesn't: the song leads.
  // Which is meant, of several of the name, goes by how much their songs found are played.
  // (YouTube's own first is kept when none of them has a song found.)
  const cards = [...extra, ...found].filter((i) => !i.id && /^(UC|MPRE)/.test(browseIdOf(i)) && sameWords(nameOf(i.title), words));
  const songs = [...items, ...extra].filter((i, k, all) => isSong(i) && all.findIndex((x) => x.id === i.id) === k);
  const byArtist = (i, ids) => (i.artists || []).some((a) => ids.includes(a.browseId));
  const theirs = (card) => {
    const id = browseIdOf(card), by = (card.artists || []).map((a) => a.browseId);
    return songs.filter((i) => (id.startsWith('UC') ? byArtist(i, [id])
      : i.album && (i.album.browseId === id || (byArtist(i, by) && sameWords(nameOf(i.album.name), nameOf(card.title))))));
  };
  const card = cards.map((c, at) => { const t = theirs(c); return { c, at, t, n: t.length, plays: t.reduce((n, i) => n + popularity(i), 0) }; })
    .sort((a, b) => b.plays - a.plays || b.n - a.n || a.at - b.at)[0];
  // (Over a song of the name, too, when the card's songs are played more and it isn't that song's single:
  // "Random Access Memories" by Daft Punk, not a 66-play song called that.)
  const leads = card && (card.n >= CARD_SONGS || !best || best.tier > 0 || (card.plays > best.pop && !card.t.includes(best.i)));
  if (leads) {
    // Its songs first under it, most played first ("Currents": The Less I Know The Better, not other
    // songs called Currents).
    const its = order.filter((i) => card.t.includes(i)).sort((a, b) => popularity(b) - popularity(a));
    return [card.c, ...its, ...order.filter((i) => i !== card.c && !its.includes(i))];
  }

  // A video far more watched than any song of the name, whose song isn't on YouTube Music: Alexander
  // Rybak's "Fairytale" is only there as videos (156M views), so the most watched of them leads. Its name
  // must be what was searched ("Fairytale (LIVE)" in "Alexander Rybak - Fairytale (LIVE) | Norway"; not
  // "Daft Punk - Instant Crush [Random Access Memories]").
  const sidesOf = (v) => String(v.title).replace(/\s*\|.*$/, '').split(/\s+[-–]\s+/).map((s) => plainWords(s.replace(/\s*[([][^)\]]*[)\]]/g, '')));
  const named = videos.filter((v) => sidesOf(v).some((s) => sameWords(s, words)) && !order.some((i) => isSong(i) && tierOf(i) < 2 && isVersionOf(i, v)));
  const top = named.sort((a, b) => (viewsOf(b) || 0) - (viewsOf(a) || 0))[0];
  if (!top) return order;
  // Its other uploads count with it ("fairytale - alexander rybak (slowed + reverb)"): the artist is
  // the side of "Artist - Name" that isn't the name searched.
  const sides = sidesOf(top);
  const by = sides.length > 1 ? sides.find((s) => s.length && !sameWords(s, words)) : null;
  const watched = (by ? named.filter((v) => hasWords(plainWords(v.title + ' ' + (v.subtitle || '')), by)) : [top]).reduce((n, v) => n + (viewsOf(v) || 0), 0);
  if (watched >= MORE_WATCHED * (best ? best.pop : 0)) return [top, ...order.filter((i) => i !== top)];
  return order;
}

// Words after " - " in a song's title that only say which version it is.
const VERSION_WORD = /^(remaster(ed)?|version|edit|mix|remix|live|mono|stereo|acoustic|demo|single|radio|bonus|track|deluxe|edition|original|extended|instrumental|from|feat|ft|\d{4}s?)$/;

// How many of the songs found must be an artist's or album's for it to lead over a song of the name.
const CARD_SONGS = 3;
// How many times more views a video (with its other uploads) needs than the most played song of the
// name to lead.
const MORE_WATCHED = 2;

// A song's name: its title without what's in brackets or after " - " ("Plastic Beach (feat. Mick Jones &
// Paul Simonon)" is named "Plastic Beach").
const nameOf = (t) => plainWords(String(t).replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/\s+-\s+.*$/, ''));
const sameWords = (a, b) => a.length === b.length && a.every((w) => b.some((x) => sameWord(w, x)));

// Two words the same, allowing one wrong letter in a long word ("rapsody") and an unfinished last word.
function sameWord(a, b) {
  if (a === b) return true;
  if (a.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, wrong = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++wrong > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return wrong + (a.length - i) + (b.length - j) <= 1;
}
const hasWords = (textWords, words) => words.every((w) => textWords.some((t) => sameWord(w, t)));

// Is this song what the video is of? Its name and first artist are in the video's own text.
function isVersionOf(song, video) {
  if (!(song.artists || []).length) return false;
  const text = plainWords(video.title + ' ' + (video.subtitle || ''));
  // ("Bohemian Rhapsody (Live In Sheffield / 2005)" isn't the Live Aid video: only "feat." may be missing.)
  const own = plainWords(String(song.title).replace(/\s*[([](feat|ft|with)\b[^)\]]*[)\]]/gi, '').replace(/\s+-\s+.*$/, ''));
  return hasWords(text, own) && (song.artists || []).slice(0, 1).every((a) => hasWords(text, plainWords(a.name)));
}

// A podcast episode ("Episode · Sep 17, 2022 · ..."): never a video of a song, and its line is the
// uploader's to write. One named "Rerlow · 2.3B views · 3 seconds ago" had led the search for
// "California Dreamin'" over the real song (2026-12-07).
const isEpisode = (item) => /^\s*(episode|podcast)\b/i.test(String(item.subtitle || ''));

// "156M views" in an item's line: the count, or null when the line has none (or it's an episode's).
function viewsOf(item) {
  if (isEpisode(item)) return null;
  const m = String(item.subtitle || '').match(/(\d+(?:[.,]\d+)*)\s*([KMB])?\s+views?\b/i);
  if (!m) return null;
  const n = m[2] ? parseFloat(m[1].replace(',', '.')) : Number(m[1].replace(/[.,]/g, ''));
  return n * ({ K: 1e3, M: 1e6, B: 1e9 }[(m[2] || '').toUpperCase()] || 1);
}

// "243M plays" in a song's line: the count, or null when the line has none.
function playsOf(item) {
  const m = String(item.subtitle || '').match(/(\d+(?:[.,]\d+)*)\s*([KMB])?\s+plays?\b/i);
  if (!m) return null;
  // "2.3K" has a decimal point; "1,234" without a letter is a thousand and more.
  const n = m[2] ? parseFloat(m[1].replace(',', '.')) : Number(m[1].replace(/[.,]/g, ''));
  return n * ({ K: 1e3, M: 1e6, B: 1e9 }[(m[2] || '').toUpperCase()] || 1);
}

// Search: the best match large on the left, everything else one under another beside it.
function renderSearch(shelves, path, bestSong, also) {
  const ordered = searchOrder(shelves, bestSong, lastQuery, also, searchFilter);
  const [top, ...rest] = ordered;
  const words = plainWords(lastQuery);
  const isRelated = (i) => {
    if (ordered.sung && ordered.sung.has(i)) return true; // (found by its lyrics)
    const text = plainWords(i.title + ' ' + (i.subtitle || ''));
    const hits = words.filter((w) => text.some((t) => sameWord(w, t))).length;
    return hits >= Math.ceil(words.length / 2);
  };
  const layout = make('div', 'searchlay');

  const best = make('button', 'topresult');
  best.type = 'button';
  best.addEventListener('click', () => openItem(top));
  attachMenu(best, top);
  const img = make('img', 'topart');
  img.alt = '';
  setItemCover(img, top, 680);
  if (isArtistItem(top)) img.classList.add('round');
  const topSub = make('span', 't2 wrap');
  fillLinked(topSub, top.subtitle || '', top);
  best.append(make('span', 'lab', 'Top result'), img, make('span', 'toptitle', top.title), topSub);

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
    showRailLists();
  });
  return b;
}

const isHidden = (i) => hiddenPlaylists.includes(i.endpoint && i.endpoint.browseEndpoint && i.endpoint.browseEndpoint.browseId);

function libraryCard(item) {
  const wrap = make('div', 'cardwrap');
  wrap.append(card(item), hideButton(item, wrap));
  return wrap;
}

// Your playlists on the bar, as covers: the same list and the same hiding as the Library.
const PRELOAD_AFTER_MS = 3000;
let railItems = [];
function loadRailLists() {
  const take = (entry) => {
    railItems = entry.shelves.flatMap((s) => s.items).filter((i) => browseIdOf(i));
    showRailLists();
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
        // Once Home has had its turn, the rest gets ready in the background.
        setTimeout(() => Lists.preload(railItems.filter((i) => !isHidden(i))), PRELOAD_AFTER_MS);
        // The Library's albums are kept ready by then: they can fill Quick picks too.
        setTimeout(renderHomeLocal, PRELOAD_AFTER_MS + 3000);
      },
    });
  });
}

function showRailLists() {
  $('railLists').replaceChildren(...railItems.filter((i) => !isHidden(i)).map((item) => {
    const b = make('button', 'raillist');
    b.type = 'button';
    b.dataset.id = browseIdOf(item);
    b.title = item.title;
    b.setAttribute('aria-label', item.title);
    b.classList.toggle('on', current === 'detail' && !!detailItem && browseIdOf(detailItem) === b.dataset.id);
    b.addEventListener('click', () => openItem(item));
    attachMenu(b, item);
    const img = make('img');
    img.alt = '';
    setItemCover(img, item, 120);
    b.append(img);
    return b;
  }));
}

// What you asked YouTube to stop showing stays off Home here, even if YouTube offers it again.
const MAX_HOME_HIDDEN = 500;
let homeHidden = stored('homeHidden', []);
const hiddenFromHome = (i) => homeHidden.includes(i.id || browseIdOf(i)) || (i.artists || []).some((a) => homeHidden.includes(a.browseId));

function hideFromHome(key, message) {
  homeHidden = [key, ...homeHidden].slice(0, MAX_HOME_HIDDEN);
  store('homeHidden', homeHidden);
  if (homeRequest) renderHome(homeShelves, homeRequest);
  toast(message);
}

// YouTube's own "less of this", on what Home recommends.
function homeEntries(item) {
  const artist = (item.artists || [])[0];
  const entries = [];
  if (item.notInterested) {
    entries.push({ label: 'Not interested', run: async () => {
      const r = await act({ kind: 'feedback', token: item.notInterested });
      if (r.ok) hideFromHome(item.id || browseIdOf(item), `Removed from Home: ${item.title}`);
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
const HOME_BUILTIN = ['listenAgain', 'recent', 'topSongs', 'myLists', 'topArtists', 'liked'];
function homeChoice() {
  const c = stored('homeRows', null) || {};
  const list = (v) => (Array.isArray(v) ? v : []);
  return {
    v: 2,
    listenAgain: c.listenAgain !== false,
    recent: c.recent !== false,
    topSongs: c.v === 2 && c.topSongs === true, // (off unless chosen; v2: choices saved before 2026-12-14 kept these on by default)
    topArtists: c.v === 2 && c.topArtists === true,
    liked: c.v === 2 && c.liked === true,
    myLists: c.myLists !== false,
    topAll: c.topAll === true,
    playlists: list(c.playlists),
    spPlaylists: list(c.spPlaylists),
    shelves: list(c.shelves),
    order: list(c.order),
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

// ---------- where the song playing comes from ("From <name>" on the card) ----------
// Known when it was started from a playlist or album here (its page, or a cover on Home), or when its
// playlist is one of yours or one opened lately. A radio or a search result has no name, so shows none.
let playFrom = null;
function rememberFrom(item, ...ids) {
  const set = new Set(ids.filter(Boolean).map((i) => String(i).replace(/^VL/, '')));
  const b = browseIdOf(item);
  if (b) set.add(b.replace(/^VL/, ''));
  playFrom = item.title ? { name: item.title, ids: set } : null;
}
function playingFrom(s) {
  if (typeof Mixes !== 'undefined' && Mixes.playing) return Mixes.playingName;
  const id = String(s.playlistId || '').replace(/^VL/, '');
  if (!id || s.source === 'spotify') return '';
  if (playFrom && playFrom.ids.has(id)) return playFrom.name;
  const known = [...railItems, ...homeRecent].find((i) => browseIdOf(i).replace(/^VL/, '') === id);
  return known ? known.title : '';
}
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
// "Playing", "Paused · 1:24 left", when it stopped, or the invitation to carry on.
function heroContext(s) {
  const stopped = !s.playing && (resuming || !s.title || Date.now() - Number(stored('heardAt', 0)) > STOP_SHOWN_AFTER_MS) ? stoppedLabel() : '';
  if (stopped) return stopped;
  if (!s.title || resuming) return 'Pick up where you left off';
  if (s.playing) return 'Playing';
  return s.dur > 0 ? 'Paused · ' + fmt(Math.max(0, Math.round(s.dur - s.pos))) + ' left' : 'Paused';
}
function showHeroContext(s) {
  setText($('heroLabel'), heroContext(s));
  const from = s.title && !resuming ? playingFrom(s) : '';
  if ($('heroFrom').hidden === !!from) $('heroFrom').hidden = !from;
  setText($('heroFromName'), from);
}

// ---------- what can sit on Home: lists, mixed playlists and songs, all as the same kind of entry ----------
const isSpotifyId = (id) => /^sp:[A-Za-z0-9]{22}:/.test(String(id));
const songsText = (n) => (n === 1 ? '1 song' : `${n} songs`);

// A song from Spotify: its album and title are what the Spotify page needs (as when a song carries on after a restart).
function playSpotifyId(x) {
  const sp = /^sp:([A-Za-z0-9]{22}):(.+)$/.exec(String(x.id));
  if (!sp) return;
  if (!$('spotifyOn').checked || offline) { toast('Spotify isn\'t on, so this song can\'t play.'); return; }
  if (typeof Mixes !== 'undefined') Mixes.onPlayAsked();
  send('spotifyPlay', 0, JSON.stringify({ album: sp[1], track: '', title: sp[2] }));
}

// A whole playlist or album: its own play address, the playlist on YouTube, or the first song of its page.
function playList(item) {
  if (item.mix) { Mixes.play(item.mix); return; }
  if (offline) { openItem(item); return; }
  const id = browseIdOf(item);
  const own = item.play && item.play.watchPlaylistEndpoint && item.play.watchPlaylistEndpoint.playlistId;
  if (item.play) { rememberFrom(item, own); playItem(item); return; }
  if (id.startsWith('VL')) {
    rememberFrom(item, id);
    send('play', 0, JSON.stringify({ watchPlaylistEndpoint: { playlistId: id.slice(2) } }));
    return;
  }
  fetchData({ kind: 'browse', browseId: id, params: item.endpoint.browseEndpoint.params }).then((m) => {
    const songs = m.ok ? (m.shelves || []).flatMap((s) => s.items).filter((i) => !(i.endpoint && i.endpoint.browseEndpoint)) : [];
    if (!songs.length) { toast('Could not load this. Try again in a moment.'); return; }
    const withList = songs.find((s) => s.playlistId);
    rememberFrom(item, withList && withList.playlistId);
    playItem(songs[0]);
  });
}

const listEntry = (item) => ({ key: 'l:' + browseIdOf(item), item, title: item.title, cover: (img, size) => setItemCover(img, item, size), open: () => openItem(item), play: isArtistItem(item) ? null : () => playList(item) });
const mixEntry = (m) => {
  const item = { mix: m.id, title: m.name, subtitle: '', art: '' };
  const cover = (img, size) => { const c = Mixes.coverOf(m); if (c && c.url) setCover(img, c.url, size, c.video); };
  return { key: 'm:' + m.id, item, mix: m, title: m.name, cover, sub: 'Mixed · ' + songsText(m.songs.length), open: () => Mixes.open(m), play: m.songs.length ? () => Mixes.play(m.id) : null };
};
function songEntry(x) {
  if (isSpotifyId(x.id)) return { key: 's:' + x.id, sp: true, title: x.title, sub: x.artist, cover: (img, size) => setCover(img, x.art, size), open: () => playSpotifyId(x), play: () => playSpotifyId(x) };
  const item = { id: x.id, title: x.title, subtitle: x.artist, art: x.art, artists: x.artists || [], album: null, endpoint: { watchEndpoint: { videoId: x.id } } };
  return { key: 's:' + x.id, item, title: x.title, cover: (img, size) => setCover(img, x.art, size, x.id), open: () => playItem(item), play: () => playItem(item) };
}
// Whatever YouTube put on Home or in a playlist: a list opens, a song plays.
function entryOfItem(item) {
  if (browseIdOf(item)) return listEntry(item);
  return { key: 's:' + (item.id || item.title), item, title: item.title, open: () => openItem(item), play: () => playItem(item) };
}

// ---------- a row of square covers ----------
const calmMotion = matchMedia('(prefers-reduced-motion: reduce)');
const SQ_GAP = 20;
const rowWatch = new ResizeObserver((list) => list.forEach((x) => x.target.syncArrows && x.target.syncArrows()));

function sqCard(e) {
  const wrap = make('div', 'sq');
  let main;
  if (e.item && !e.mix) main = card(e.item);
  else {
    // (A mixed playlist, or a song or playlist from Spotify, or an artist: no YouTube menu, which would send them the wrong ids.)
    main = make('button', 'card');
    main.type = 'button';
    main.addEventListener('click', e.open);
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
  sc.append(...entries.map(sqCard));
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
let homeSpotify = stored('homeSpotify', { at: 0, lists: [] });
let spHomeAsking = false, spHomeTried = 0;
const spotifyHomeLists = () => ($('spotifyOn').checked && homeSpotify && Array.isArray(homeSpotify.lists) ? homeSpotify.lists : []);
function refreshHomeSpotify() {
  if (spHomeAsking || offline || typeof PlLink === 'undefined' || !$('spotifyOn').checked) return;
  const now = Date.now();
  if (now - homeSpotify.at < SP_HOME_STALE || now - spHomeTried < SP_HOME_RETRY) return;
  spHomeAsking = true;
  spHomeTried = now;
  PlLink.homeLists().then((r) => {
    if (!r || !r.ok || !Array.isArray(r.lists)) return;
    const lists = r.lists.filter((p) => /^[A-Za-z0-9]{22}$/.test(String(p.id)) && typeof p.name === 'string' && p.name && p.name.length <= 150).slice(0, 200)
      .map((p) => ({ id: p.id, name: p.name, art: safeArt(p.art) || '', count: Number(p.count) || 0 }));
    homeSpotify = { at: Date.now(), lists };
    store('homeSpotify', homeSpotify);
    renderHomeLocal();
  }).catch(() => {}).finally(() => { spHomeAsking = false; });
}
// A Spotify playlist opens on the Spotify page (its own page, nothing is played there).
function openSpotifyList(id) {
  if (!$('spotifyOn').checked || offline) { toast('Spotify isn\'t on, so this playlist can\'t open.'); return; }
  send('spotifyList', 0, JSON.stringify({ playlist: id }));
}
function playSpotifyTrack(x) {
  if (!$('spotifyOn').checked || offline) { toast('Spotify isn\'t on, so this song can\'t play.'); return; }
  if (typeof Mixes !== 'undefined') Mixes.onPlayAsked();
  send('spotifyPlay', 0, JSON.stringify({ album: x.albumId, track: x.id, title: x.title }));
}
const spListEntry = (p) => ({
  key: 'sp:' + p.id, title: p.name, sub: 'Spotify' + (p.count ? ' · ' + songsText(p.count) : ''), tr: true, spotify: true, icon: 'spotify',
  cover: p.art ? (img, size) => setCover(img, p.art, size) : null, open: () => openSpotifyList(p.id), play: null,
});
const spSongEntry = (x) => ({ key: 'sps:' + x.id, title: x.title, sub: x.artist, icon: 'spotify', cover: null, open: () => playSpotifyTrack(x), play: () => playSpotifyTrack(x) });

// ---------- a cover for a row card or tile: the picture, or (none yet) a quiet panel with a mark or letter ----------
function coverBox(e, cls, size) {
  if (e.cover) {
    const img = make('img', cls);
    img.alt = '';
    img.loading = 'lazy';
    e.cover(img, size);
    return img;
  }
  const ph = make('span', cls + ' ph');
  ph.setAttribute('aria-hidden', 'true');
  if (e.letter) ph.textContent = e.letter; else ph.append(svgIcon(e.icon || 'playlists', 'fi'));
  return ph;
}

// ---------- Quick picks: six big tiles beside the song playing (3 across and 2 down on a wide window) ----------
const quickCols = () => ($('homeWrap').clientWidth >= 1500 ? 3 : 2); // (the width the styles switch at)
let quickColsNow = 2;
function quickEntries(want) {
  const seen = new Set(), picks = [];
  const add = (e) => { if (e && e.key && !seen.has(e.key) && picks.length < want) { seen.add(e.key); picks.push(e); } };
  const lists = (items) => items.filter((i) => browseIdOf(i) && i.title && !isArtistItem(i) && !isHidden(i)).map(listEntry);
  const mixes = typeof Mixes !== 'undefined' ? Mixes.list().map(mixEntry) : [];
  // One of each kind in turn, so lists opened lately, your playlists, Spotify's and the mixed ones all get a place.
  const sources = [lists(homeRecent), lists(railItems), spotifyHomeLists().map(spListEntry), mixes];
  for (let at = 0; picks.length < want && sources.some((s) => s.length > at); at++) sources.forEach((s) => add(s[at]));
  const albums = typeof Lists !== 'undefined' && Lists.get('albums');
  if (albums) lists(albums.shelves.flatMap((s) => s.items)).forEach(add);
  // Still not full: the songs played lately.
  if (typeof Stats !== 'undefined') Stats.recent(30).forEach((x) => add(songEntry(x)));
  return picks;
}
function renderQuickPicks() {
  const cols = quickColsNow = quickCols();
  let picks = quickEntries(6);
  // A full last row, never a hole: 7 picks across 3 columns show 6.
  if (picks.length > cols) picks = picks.slice(0, picks.length - (picks.length % cols));
  const sig = cols + '|' + picks.map((p) => p.key).join(',');
  const grid = $('homeQuickGrid');
  $('homeQuick').hidden = $('homeQuickH').hidden = !picks.length;
  $('homeTop').classList.toggle('noquick', !picks.length);
  if (grid.dataset.sig === sig) return;
  grid.dataset.sig = sig;
  grid.style.setProperty('--qc', String(Math.max(1, Math.min(cols, picks.length))));
  grid.style.setProperty('--qr', String(Math.max(1, Math.ceil(picks.length / cols))));
  grid.replaceChildren(...picks.map((e) => {
    const b = make('button', 'quicktile');
    b.type = 'button';
    b.addEventListener('click', e.open);
    if (e.item && !e.mix) attachMenu(b, e.item);
    const name = make('span', 'quickname', e.title);
    name.title = e.title;
    name.dataset.notr = '';
    b.append(coverBox(e, 'quickart', 120), name);
    if (e.spotify) { const mark = svgIcon('spotify', 'ic spmark'); b.append(mark); }
    return b;
  }));
}
// The window growing or shrinking past 1500px changes how many tiles fit across.
new ResizeObserver(() => { if (quickCols() !== quickColsNow) renderQuickPicks(); }).observe($('homeWrap'));

// ---------- the rows made from telnes' own data: they don't wait for YouTube ----------
const HOME_ROW_ITEMS = 20, HOME_STALE = 30 * 60000;
const songsOfShelves = (shelves) => shelves.flatMap((s) => s.items).filter((i) => !(i.endpoint && i.endpoint.browseEndpoint));
// Rows that are fetched: the skeleton shows in their place until they are here (all of them fetched at once);
// nothing in it, nothing shown. A failed one is tried again after half a minute.
const lazyRows = new Map(); // key -> the row (a skeleton while it comes, null when empty)
let lazyAt = Date.now();
function lazyRow(key, title, notr, load) {
  if (lazyRows.has(key)) return lazyRows.get(key);
  const wait = skeletonRow(title, notr);
  lazyRows.set(key, wait);
  const done = ({ row, failed }) => {
    if (lazyRows.get(key) !== wait) return;
    lazyRows.set(key, row);
    if (failed) setTimeout(() => { if (lazyRows.get(key) === row) lazyRows.delete(key); }, 30000);
    if (row) wait.replaceWith(row); else wait.remove();
  };
  load().then(done, () => done({ row: null, failed: true }));
  return wait;
}
function chosenPlaylistRow(item) {
  const id = browseIdOf(item);
  return lazyRow('pl:' + id, item.title, true, async () => {
    const query = { kind: 'browse', browseId: id, params: item.endpoint.browseEndpoint.params };
    const key = Lists.keyOf(query), kept = key && Lists.get(key);
    const m = kept ? { ok: true, shelves: kept.shelves } : await fetchData(query);
    const songs = m.ok ? songsOfShelves(m.shelves).slice(0, HOME_ROW_ITEMS) : [];
    return { row: homeRow(item.title, songs.map(entryOfItem), { notr: true, seeAll: () => openItem(item) }), failed: !m.ok };
  });
}
function likedRow() {
  const make20 = (songs) => homeRow('Liked songs', songs.map(entryOfItem));
  const kept = Lists.get('liked');
  if (kept) {
    const songs = songsOfShelves(kept.shelves).filter((i) => i.id).slice(0, HOME_ROW_ITEMS);
    return cachedRow('liked', songs.map((i) => i.id).join(','), () => make20(songs));
  }
  return lazyRow('liked', 'Liked songs', false, async () => {
    const m = await fetchData({ kind: 'liked' });
    return { row: m.ok ? make20(songsOfShelves(m.shelves).filter((i) => i.id).slice(0, HOME_ROW_ITEMS)) : null, failed: !m.ok };
  });
}
function spotifyListRow(p) {
  return lazyRow('sp:' + p.id, p.name, true, async () => {
    const kept = (stored('homeSpotifyRows', {}) || {})[p.id];
    let songs = kept && Date.now() - kept.at < SP_ROWS_STALE ? kept.songs : null, failed = false;
    if (!songs) {
      const r = typeof PlLink !== 'undefined' ? await PlLink.homeSongs(p.id) : null;
      if (r && r.ok && Array.isArray(r.songs)) {
        songs = r.songs.filter((x) => x.id && x.albumId && x.title).slice(0, HOME_ROW_ITEMS).map((x) => ({ id: x.id, title: x.title, artist: x.artist || '', albumId: x.albumId }));
        const chosen = homeChoice().spPlaylists, all = stored('homeSpotifyRows', {}) || {};
        Object.keys(all).forEach((k) => { if (!chosen.includes(k)) delete all[k]; });
        all[p.id] = { at: Date.now(), songs };
        store('homeSpotifyRows', all);
      } else { songs = []; failed = true; }
    }
    return { row: homeRow(p.name, songs.map(spSongEntry), { notr: true, seeAll: () => openSpotifyList(p.id) }), failed };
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
    else { showView('search'); $('q').value = a.name; runSearch(); }
  };
  return { key: 'a:' + (a.browseId || a.name), title: a.name, sub: '', round: true, letter: ([...a.name][0] || '?').toUpperCase(), cover: art ? (img, size) => setCover(img, art, size) : null, open, play: null };
}
function topArtistsRow(all) {
  const top = Stats.top(all ? 0 : 30, HOME_ROW_ITEMS).artists;
  const pics = artistPics();
  const missing = top.filter((a) => a.browseId && !pics[a.browseId] && !artistPicTried.has(a.browseId)).slice(0, 8);
  if (missing.length) {
    missing.forEach((a) => artistPicTried.add(a.browseId));
    Promise.resolve(fetchArtistPics(missing, { isConnected: false, children: [] })).then(() => { rowCache.delete('topArtists'); renderHomeRows(); }, () => {});
  }
  const sig = (all ? 'a' : 'm') + top.map((a) => a.name + a.browseId + ((pics[a.browseId] && pics[a.browseId].art) || a.art)).join('|');
  return cachedRow('topArtists', sig, () => homeRow(all ? 'Your top artists of all time' : 'Your top artists this month', top.map((a) => artistEntry(a, pics))));
}

// ---------- the rows in order ----------
// What YouTube Music's Home brought: its first shelf is "Listen again", the others are rows to switch on.
const homeYt = { loaded: false, listen: null, skel: null, shelves: new Map() };
function ytShelfRow(title) {
  if (!homeYt.loaded) return null;
  if (!homeYt.shelves.has(title)) {
    const s = homeShelves.slice(1).find((x) => x.title === title);
    homeYt.shelves.set(title, s ? homeRow(s.title, s.items.map(entryOfItem), { notr: true }) : null);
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
function buildHomeRow(key, choice) {
  switch (key) {
    case 'listenAgain': return homeYt.loaded ? homeYt.listen : homeYt.skel;
    case 'recent': {
      const songs = Stats.recent(HOME_ROW_ITEMS);
      return cachedRow('recent', songs.map((x) => x.id).join(','), () => homeRow('Recently played', songs.map(songEntry)));
    }
    case 'topSongs': {
      const top = Stats.top(choice.topAll ? 0 : 30, HOME_ROW_ITEMS).songs;
      return cachedRow('topSongs', (choice.topAll ? 'a' : 'm') + top.map((x) => x.id + x.plays).join(','), () => homeRow(choice.topAll ? 'Your top songs of all time' : 'Your top songs this month', top.map(songEntry)));
    }
    case 'topArtists': return topArtistsRow(choice.topAll);
    case 'liked': return likedRow();
    case 'myLists': {
      const lists = railItems.filter((i) => !isHidden(i)), mixes = typeof Mixes !== 'undefined' ? Mixes.list() : [], sp = spotifyHomeLists();
      const sig = lists.map(browseIdOf).join(',') + '|' + mixes.map((m) => m.id + m.name + m.songs.length).join(',') + '|' + sp.map((p) => p.id + p.name + p.art + p.count).join(',');
      return cachedRow('lists', sig, () => homeRow('Your playlists', [...mixes.map(mixEntry), ...lists.map(listEntry), ...sp.map(spListEntry)]));
    }
  }
  const id = key.slice(3);
  if (key.startsWith('pl:')) { const item = railItems.find((i) => browseIdOf(i) === id && !isHidden(i)); return item ? chosenPlaylistRow(item) : null; }
  if (key.startsWith('sp:')) { const p = spotifyHomeLists().find((x) => x.id === id); return p ? spotifyListRow(p) : null; }
  if (key.startsWith('yt:')) return ytShelfRow(id);
  return null;
}
function renderHomeRows() {
  if (typeof Stats === 'undefined' || typeof Lists === 'undefined') return;
  const choice = homeChoice();
  const nodes = orderedKeys(homeKeys(choice), choice.order).map((k) => buildHomeRow(k, choice)).filter(Boolean);
  setNodes($('homeRows'), nodes);
}
function renderHomeLocal() { renderQuickPicks(); renderHomeRows(); }
if (typeof Mixes !== 'undefined') Mixes.onChange(renderHomeLocal);

let homeShelves = [], homeRequest = null, homeLocalReady = false;
function loadHome() {
  lazyRows.clear();
  lazyAt = Date.now();
  Object.assign(homeYt, { loaded: false, listen: null, skel: skeletonRow('Listen again'), shelves: new Map() });
  renderHomeRows();
  load({ kind: 'home' }, $('homeBody'), null, { home: true });
  // (Its "Loading…" note isn't wanted: the rows are on their way.)
  const note = $('homeBody').firstElementChild;
  if (note && note.classList.contains('note')) note.remove();
  setTimeout(refreshHomeSpotify, 1500);
}
// (YouTube didn't answer: its rows just stay away.)
function homeYtFailed() {
  Object.assign(homeYt, { loaded: true, listen: null, shelves: new Map() });
  renderHomeRows();
}

function renderHome(shelves, req) {
  homeRequest = req;
  homeShelves = shelves.map((s) => ({ ...s, items: s.items.filter((i) => !hiddenFromHome(i)) })).filter((s) => s.items.length);
  const [first] = homeShelves;
  Object.assign(homeYt, { loaded: true, listen: first ? homeRow('Listen again', songsFirst(first.items).slice(0, 24).map(entryOfItem)) : null, shelves: new Map() });
  renderHomeRows();
  if (homeYt.listen && req.options.scrollTo === undefined) Motion.reveal(homeYt.listen);
  if ($('searchBody').dataset.start) showSearchStart();
}

// "Customize Home": the rows that are on, in order (each with a switch and arrows to move it), then the rows
// that can be added: a playlist's songs, a Spotify playlist's songs, YouTube's own rows.
const HOME_ROW_INFO = {
  listenAgain: ['Listen again', 'Songs YouTube thinks you want to hear again.'],
  recent: ['Recently played', 'Songs you played lately in telnes, newest first.'],
  topSongs: ['Your top songs', 'The songs you played most, this month or of all time.'],
  myLists: ['Your playlists', 'Your playlists, mixed playlists and Spotify playlists, as covers.'],
  topArtists: ['Your top artists', 'The artists you played most, as round pictures.'],
  liked: ['Liked songs', 'The songs you liked on YouTube Music.'],
};
let homeSwitchTurn = 0;
function openHomeDialog() {
  const choice = homeChoice();
  const save = () => store('homeRows', choice);
  const toggle = (list, value, on) => { const i = list.indexOf(value); if (on && i < 0) list.push(value); else if (!on && i >= 0) list.splice(i, 1); };
  const dlg = $('homeDialog'), body = $('homeDialogBody');
  const row = (name, desc, checked, onChange, notr, moves) => {
    const el = make('div', 'setrow');
    const id = 'homeSw' + (++homeSwitchTurn);
    const text = make('label', 'settext');
    text.htmlFor = id;
    const n = make('span', 'setname', name);
    if (notr) n.dataset.notr = '';
    const d = make('span', 'setdesc', desc || '');
    if (notr && desc) d.dataset.notr = '';
    text.append(n, d);
    const sw = make('input', 'switch');
    sw.type = 'checkbox';
    sw.id = id;
    sw.checked = checked;
    sw.addEventListener('change', () => { onChange(sw.checked); save(); });
    el.append(text);
    if (moves) el.append(moves);
    el.append(sw);
    return el;
  };
  const moveButtons = (keys, i, name) => {
    const box = make('div', 'movebtns');
    [['up', -1, 'Move up'], ['down', 1, 'Move down']].forEach(([cls, dir, label]) => {
      const b = make('button', 'ib mv ' + cls);
      b.type = 'button';
      b.title = label;
      b.setAttribute('aria-label', label + ': ' + name);
      b.disabled = i + dir < 0 || i + dir >= keys.length;
      b.append(svgIcon('expand'));
      b.addEventListener('click', () => {
        const next = [...keys];
        [next[i], next[i + dir]] = [next[i + dir], next[i]];
        choice.order = [...next, ...choice.order.filter((k) => !next.includes(k))];
        save();
        renderHomeRows();
        draw();
        const again = body.querySelectorAll('.movebtns')[i + dir];
        const mine = again && again.querySelector('.' + cls);
        if (mine && !mine.disabled) mine.focus(); else if (again) again.querySelector('.mv:not(:disabled)')?.focus();
      });
      box.append(b);
    });
    return box;
  };
  const panel = (...rows) => { const p = make('div', 'setpanel'); p.append(...rows); return p; };
  const draw = () => {
    const top = dlg.scrollTop;
    const lists = railItems.filter((i) => !isHidden(i)), sp = spotifyHomeLists();
    // What each switched-on row is called.
    const info = new Map(HOME_BUILTIN.map((k) => [k, { name: HOME_ROW_INFO[k][0], desc: HOME_ROW_INFO[k][1], on: choice[k], set: (on) => { choice[k] = on; renderHomeRows(); } }]));
    const dynamic = (key, name, desc, list, id) => info.set(key, { name, desc, notr: true, on: true, redraw: true, set: (on) => { toggle(list, id, on); renderHomeRows(); } });
    choice.playlists.forEach((id) => { const item = lists.find((i) => browseIdOf(i) === id); if (item) dynamic('pl:' + id, item.title, '', choice.playlists, id); });
    choice.spPlaylists.forEach((id) => { const p = sp.find((x) => x.id === id); if (p) dynamic('sp:' + id, p.name, 'Spotify', choice.spPlaylists, id); });
    choice.shelves.forEach((t) => dynamic('yt:' + t, t, '', choice.shelves, t));
    const shown = [...info.keys()].filter((k) => HOME_BUILTIN.includes(k) || info.get(k).on);
    const keys = orderedKeys(shown, choice.order);
    const parts = [make('h3', 'addfrom first', 'Your rows')];
    parts.push(panel(...keys.map((k, i) => {
      const r = info.get(k);
      return row(r.name, r.desc, r.on, (on) => { r.set(on); if (r.redraw) draw(); }, r.notr, moveButtons(keys, i, r.name));
    })));
    parts.push(panel(row('Top songs and artists of all time', 'Off: only the last 30 days count.', choice.topAll, (on) => { choice.topAll = on; renderHomeRows(); })));
    const more = (title, items, make1) => { if (items.length) parts.push(make('h3', 'addfrom', title), panel(...items.map(make1))); };
    const add = (list, id, name, desc, notr) => row(name, desc, false, (on) => { toggle(list, id, on); renderHomeRows(); if (on) draw(); }, notr);
    more('Add a row for a playlist', lists.filter((i) => !choice.playlists.includes(browseIdOf(i))), (item) => add(choice.playlists, browseIdOf(item), item.title, '', true));
    more('Add a row for a Spotify playlist', sp.filter((p) => !choice.spPlaylists.includes(p.id)), (p) => add(choice.spPlaylists, p.id, p.name, 'Spotify', true));
    const titles = [...new Set(homeShelves.slice(1).map((s) => s.title).filter(Boolean))].filter((t) => !choice.shelves.includes(t));
    more('Add a row from YouTube Music', titles, (t) => add(choice.shelves, t, t, '', true));
    body.replaceChildren(...parts);
    dlg.scrollTop = top;
  };
  draw();
  dlg.showModal();
}
$('homeCustomize').addEventListener('click', openHomeDialog);
$('homeDialogDone').addEventListener('click', () => $('homeDialog').close());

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

// A very long list appears at once and fills in behind the scenes, so opening it never freezes.
const ROWS_AT_ONCE = 120, ROWS_PER_STEP = 200, ROW_HEIGHT = 56;
function addInSteps(list, items, add, scrollTo) {
  let at = Math.max(ROWS_AT_ONCE, Math.ceil(scrollTo / ROW_HEIGHT) + ROWS_AT_ONCE);
  add(items.slice(0, at));
  const more = () => {
    if (at >= items.length || !list.isConnected) return;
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
    // Only a couple to show? They get wide cards rather than leaving a gap beside them.
    const few = options.library && shelf.items.filter((i) => !isHidden(i)).length <= 2;
    list = make('div', options.library ? (few ? 'grid few' : 'grid') : options.tracks ? 'grid' : 'cards');
    addItems = (items) => list.append(...(options.library ? items.filter((i) => !isHidden(i)).map(libraryCard) : items.map(card)));
  } else if (options.tracks) {
    list = make('div', 'tracks');
    let number = 0;
    // Lists can open with a "Shuffle all" row, which isn't a song: the Shuffle button covers that.
    addItems = (items) => list.append(...items.filter((i) => i.id || browseIdOf(i)).map((i) => trackRow(i, ++number, options.art, options)));
  } else {
    list = make('div', 'rows');
    addItems = (items) => list.append(...songsFirst(items).map((i) => (options.history && i.historyToken ? historyRow(i) : songRow(i, () => openItem(i)))));
  }
  if (options.tracks) addInSteps(list, shelf.items, addItems, options.scrollTo || 0);
  else addItems(shelf.items);
  wrap.append(list);
  addLoadMore(list, shelf.more, path, addItems);
  return wrap;
}

function openDetail(item) {
  rememberScreen();
  fillDetail(item);
}

function fillDetail(item, scrollTo = 0) {
  $('detailRename').hidden = true;
  $('detailPlay').hidden = $('detailShuffle').hidden = false;
  if (item.mix) { Mixes.fill(item, scrollTo); return; }
  detailItem = item;
  const id = browseIdOf(item);
  $('detailArt').hidden = !safeArt(item.art) && !Covers.has(id);
  setItemCover($('detailArt'), item, 680);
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
  $('detailLink').hidden = true;
  Downloads.showList('');
  load({ kind: 'browse', browseId, params: item.endpoint.browseEndpoint.params }, $('detailBody'), (shelves, editable, header, listDownload) => {
    Downloads.showList(listDownload || '', item.title, Math.max(shelves.reduce((sum, s) => sum + s.items.length, 0), Downloads.songsIn(item.subtitle)));
    // Opened from a link, the page itself says what it looks like.
    if (header) {
      if (!item.art && header.art && !Covers.has(id)) {
        item.art = header.art;
        $('detailArt').hidden = false;
        setItemCover($('detailArt'), item, 680);
      }
      if (!item.subtitle && header.subtitle) item.subtitle = header.subtitle;
      if (!(item.artists || []).length && (header.artists || []).length) item.artists = header.artists;
      showDetailSub(item);
    }
    const shown = shelves.reduce((sum, s) => sum + s.items.length, 0);
    $('detailFilterBox').hidden = shown < 12 && !shelves.some((s) => s.more);
    // A playlist of the person's own can be linked with a Spotify playlist (pllink.js).
    if (isPlaylist && !item.notYours) PlLink.showFor(item, editable);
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
    $('detailPlay').onclick = () => { rememberFrom(item, playlistId); playItem(first); };
    $('detailShuffle').onclick = () => { rememberFrom(item, playlistId); shufflePlaylist(playlistId); };
  }, { tracks: true, art: item.art, playlistId: playlistKey, scrollTo, noThumbs: browseId.startsWith('MPRE') });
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
function openArtist(item) {
  rememberScreen();
  fillArtist(item);
}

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
  }, { artist: true, scrollTo });
}
$('artistArt').addEventListener('load', refreshAmbient);

function afterPlaylistGone() {
  // Going back must not lead to the playlist that no longer exists.
  const goneId = browseIdOf(detailItem);
  visited = visited.filter((v) => !v.item || browseIdOf(v.item) !== goneId);
  detailItem = null;
  switchView('library');
  loadLibrary();
  loadHome();
  loadRailLists();
}

let libraryLoaded = false;
function loadLibrary() {
  libraryLoaded = true;
  Mixes.renderLibrary();
  load({ kind: 'playlists' }, $('libPlaylists'), null, {
    library: true,
    empty: ['No playlists yet', 'Playlists you make or save on YouTube Music show up here.', { label: 'Search for music', run: () => $('q').focus() }],
  });
  // Sections only appear when they have something in them.
  load({ kind: 'albums' }, $('libAlbums'), (shelves) => { $('libAlbumsWrap').hidden = !shelves.length; }, { library: true });
  loadHistory();
  load({ kind: 'liked' }, $('libLiked'), null, { tracks: true, empty: ['No liked songs yet', 'Press the heart on a song to keep it here.'] });
  showHiddenNote();
}

function loadHistory() {
  load({ kind: 'history' }, $('libHistory'), (shelves) => { $('libHistoryWrap').hidden = !shelves.length; }, { limit: 12, history: true });
}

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

function showMistralStatus() {
  $('mistralRemove').hidden = !mistralKey;
  $('mistralFirstRow').hidden = !mistralKey;
  $('mistralKey').placeholder = mistralKey ? 'Saved. Type a new key to replace it.' : 'Paste your Mistral API key';
  $('mistralStatus').textContent = mistralKey ? 'Key saved and encrypted on this PC.' : 'No key saved.';
}
$('mistralForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const key = $('mistralKey').value.trim();
  if (!key) return;
  $('mistralKey').value = '';
  send('setMistralKey', 0, key);
});
$('mistralRemove').addEventListener('click', () => send('setMistralKey', 0, ''));
$('mistralFirst').checked = settings.mistralFirst;
$('mistralFirst').addEventListener('change', () => {
  settings.mistralFirst = $('mistralFirst').checked;
  store('mistralFirst', settings.mistralFirst);
  const api = lyricsApi();
  if (api && api.setMistralKey) api.setMistralKey(mistralKey, settings.mistralFirst);
});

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
$('aiModel').addEventListener('change', () => { settings.aiModel = $('aiModel').value; store('aiModel', settings.aiModel); });
$('letterEffect').value = ['pop', 'trail'].includes(settings.letterEffect) ? settings.letterEffect : 'off';
$('letterEffect').addEventListener('change', () => { settings.letterEffect = $('letterEffect').value; store('letterEffect', settings.letterEffect); applyLyricsOptions(); });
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
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { done(); return; }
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
function openLyricsPage() {
  if (wordUnison) openUnisonPage(wordUnison);
  else if (wordLrcRed) send('openLrcRed', 0, wordLrcRed);
  else if (wordTrack) send('openLrclib', 0, wordTrack);
}
$('wordLink').addEventListener('click', openLyricsPage);
$('showHidden').addEventListener('click', () => {
  hiddenPlaylists = [];
  store('hiddenPlaylists', hiddenPlaylists);
  showHiddenStatus();
  showRailLists();
  if (libraryLoaded) loadLibrary();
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
const LYRIC_TOOLS = [
  ['report', 'Report wrong lyrics', 'flag'],
  ['genius', 'Look this song up on Genius, in your browser', 'explore'],
  ['latin', 'Latin letters', 'abc'],
  ['translate', 'Translate', 'translate'],
];
const lyricTools = ['lyricTools', 'bigTools'].map((id) => Object.fromEntries(LYRIC_TOOLS.map(([key, label, icon]) => {
  const b = make('button', 'ib tool');
  b.type = 'button';
  b.dataset.tool = key;
  b.title = label;
  b.setAttribute('aria-label', label);
  b.append(svgIcon(icon));
  b.hidden = true;
  b.addEventListener('click', () => runLyricTool(key, b));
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
  if (key === 'translate') view.translate();
  else if (key === 'latin') view.latin();
  else if (key === 'genius') view.genius();
  else {
    // The question opens in the lyrics, beside this button.
    const b = button.getBoundingClientRect(), f = lyricsFrame.getBoundingClientRect();
    view.report({ left: b.left - f.left, top: b.top - f.top, right: b.right - f.left, bottom: b.bottom - f.top });
  }
}

function showLyricTools() {
  const api = lyricsApi();
  const s = api && api.view.buttonState ? api.view.buttonState() : null;
  lyricTools.forEach((set) => {
    Object.entries(set).forEach(([key, b]) => { b.hidden = !(s && s[key].can); });
    if (!s) return;
    const tr = s.translate, label = tr.busy ? 'Translating…' : tr.showing ? 'Show the original' : 'Translate';
    set.translate.title = label;
    set.translate.setAttribute('aria-label', label);
    set.translate.setAttribute('aria-pressed', String(tr.showing && !tr.busy));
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
  else if (m.type === 'queue') applyQueue(m.items, m.autoplay);
  else if (m.type === 'spotifyPlayed') { if (!onSpotifyFirstPlayed(m)) Mixes.onSpotifyPlayed(m); }
  else if (m.type === 'spotifyStuck') onSpotifyStuck(m);
  else if (m.type === 'spApi' || m.type === 'spPage') PlLink.answer(m);
  else if (m.type === 'spotifyFound') { if (!PlLink.onFound(m) && !onSpotifySaveFound(m) && !onSpotifyQueueFound(m)) onSpotifyFound(m); }
  else if (m.type === 'spotifyLoaded') { spotifyLoaded = String(m.id || ''); checkSpotifyWaits(); }
  else if (m.type === 'spotifyQueued') spotifyQueueDone(m.id, m.ok, m.why);
  else if (m.type === 'spotifySaved') onSpotifySaved(m);
  else if (m.type === 'mix') Mixes.onKey(m.cmd);
  else if (m.type === 'data') applyData(m);
  else if (m.type === 'motionCover') MotionCovers.answer(m);
  else if (m.type === 'startup') $('startup').checked = m.on;
  else if (m.type === 'spotify') { $('spotifyOn').checked = m.on; $('openSpotify').hidden = !m.on; $('spotifyFirstRow').hidden = $('spotifyAutoLikeRow').hidden = !m.on; PlLink.showSetting(); if (m.on) setTimeout(refreshHomeSpotify, 3000); }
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
    const api = lyricsApi();
    if (api) wireAi(api);
    if (settings.aiDev) aiAutoCheck();
  }
  else if (m.type === 'drawMode') {
    $('drawMode').value = m.mode;
    $('drawModeNow').textContent = m.mode === 'auto' ? (m.light ? 'On now: a game is running.' : 'Off now: no game is running.') : '';
    showGames(m.games, m.game);
    // (The lyrics blur fewer lines while drawing lighter.)
    lightDrawing = !!m.light;
    MotionCovers.setLight(lightDrawing); // (no animated covers during games)
    SeekBar.setSlow(lightDrawing); // (the seek bars move once a second then)
    const doc = lyricsFrame.contentDocument;
    if (doc && doc.documentElement) doc.documentElement.classList.toggle('light', lightDrawing);
  }
  else if (m.type === 'restorePlace') restorePlace(m.place);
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
  else if (m.type === 'mistralKey') {
    mistralKey = m.key || '';
    const api = lyricsApi();
    if (api && api.setMistralKey) api.setMistralKey(mistralKey, settings.mistralFirst);
    showMistralStatus();
  }
  else if (m.type === 'geminiKey') {
    geminiKey = m.key || '';
    const api = lyricsApi();
    if (api) api.setGeminiKey(geminiKey);
    showKeyStatus();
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
  else if (m.type === 'audioOff') { Vis.unavailable(); Eq.unavailable(); }
  else if (m.type === 'downloads') Downloads.apply(m);
});

// ---------- controls ----------
all('[data-toggle]').forEach((b) => b.addEventListener('click', togglePlay));
all('[data-cmd]').forEach((b) => b.addEventListener('click', () => {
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
    key = [e.key, m.trackId, m.shift, i, settings.latinLetters, settings.lineByLine].join('|');
    if (key === miniKey) return;
    const it = m.items[i], next = m.items.slice(i + 1).find((x) => !x.gap && x.text);
    const end = it ? it.end : 0;
    const shown = it && (it.show || it.words || (settings.lineByLine ? null : it.est));
    const words = !it || it.gap ? [] : shown && shown.length
      ? shown.filter((w) => w.text.trim()).map((w, j, a) => ({ text: e.shown(w.text).trim(), t: w.t, end: w.end, joined: !/\s$/.test(w.text) && !!a[j + 1] && !/^\s/.test(a[j + 1].text) }))
      : [{ text: e.shown(it.text), t: it.t, end: settings.lineByLine ? it.t : end }];
    message = { type: 'line', offset, gap: !it || !!it.gap, words, next: next ? e.shown(next.text) : '' };
  } else {
    const text = !e.key ? '' : m.kind === 'plain' ? 'Unsynced lyrics' : e.statusText();
    key = [e.key, m.kind, text, settings.latinLetters].join('|');
    if (key === miniKey) return;
    message = { type: 'line', offset, status: text, next: '' };
  }
  // The mini player gets the song's name from Windows' copy of the state, so the Latin one comes along here.
  if (settings.latinLetters) message.names = { from: state.title, title: e.shown(state.title), artist: e.shown(state.artist) };
  miniKey = key;
  send('miniLine', 0, JSON.stringify(message));
}, 150);
$('openPage').addEventListener('click', () => { setNavMenu(false); send('showPage'); });
$('openSpotify').addEventListener('click', () => { setNavMenu(false); send('showSpotify'); });
$('barNow').addEventListener('click', () => showView('playing'));
$('heroOpen').addEventListener('click', () => showView('playing'));
$('detailArt').addEventListener('load', refreshAmbient);
$('back').addEventListener('click', goBack);
all('[data-back]').forEach((b) => b.addEventListener('click', goBack));
all('[data-view]').forEach((b) => b.addEventListener('click', () => { setNavMenu(false); showView(b.dataset.view); }));

// ---------- the sandwich menu ----------
function setNavMenu(open) {
  const wasOpen = !$('navMenu').hidden;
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
window.addEventListener('blur', () => setNavMenu(false));
window.addEventListener('resize', () => setNavMenu(false));

// The search box lives in the top bar, so using it from anywhere opens the Search screen.
let qJustFocused = false;
$('q').addEventListener('focus', () => { qJustFocused = true; showView('search'); });
// Clicking into the box selects what's there, ready to type over it.
$('q').addEventListener('click', () => { if (qJustFocused) $('q').select(); qJustFocused = false; });
$('q').addEventListener('keydown', () => { qJustFocused = false; });

// Only on Enter: each search goes to YouTube and may appear in the account's search history.
let searchFilter = 'songs';
const runSearch = () => {
  const query = $('q').value.trim();
  lastQuery = query;
  if (!query) { showSearchStart(); return; }
  delete $('searchBody').dataset.start;
  store('recentSearches', [query, ...stored('recentSearches', []).filter((q) => q !== query)].slice(0, MAX_RECENT));
  if (query) load({ kind: 'search', query, filter: searchFilter }, $('searchBody'), null, { search: true, empty: ['No results', 'Try another spelling, or fewer words.'] });
};
$('searchForm').addEventListener('submit', (e) => { e.preventDefault(); runSearch(); });
all('[data-songsfor]').forEach((b) => b.addEventListener('click', () => { if (lastStateSeen) searchSongsFor(lastStateSeen); }));
all('.chip[data-filter]').forEach((c) => c.addEventListener('click', () => {
  searchFilter = c.dataset.filter;
  all('.chip[data-filter]').forEach((x) => x.classList.toggle('on', x === c));
  runSearch();
}));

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
  Motion.fade($('view-playing'), 320);
  lyricsOrVis();
  showBigMode();
  send('fullscreen', on ? 1 : 0);
  const win = lyricsFrame.contentWindow, doc = lyricsFrame.contentDocument;
  if (doc && doc.documentElement) {
    doc.documentElement.style.setProperty('--scale', on ? BIG_SCALE : '1');
    doc.documentElement.classList.toggle('big', on);
  }
  // The new sizes settle after the window has changed, and the lyrics measure their lines again then.
  setTimeout(() => win && win.dispatchEvent(new Event('resize')), 350);
  wakeBigBar();
}

// The controls step aside while the lyrics play, and come back when the mouse moves.
function wakeBigBar() {
  if (!bigLyrics) { document.body.classList.remove('bigidle'); setLyricsCursor(false); return; }
  document.body.classList.remove('bigidle');
  setLyricsCursor(false);
  clearTimeout(bigBarTimer);
  bigBarTimer = setTimeout(() => {
    if (!bigLyrics || $('bigBar').matches(':hover')) return;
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
  if (!state.title) return;
  const pos = state.playing ? state.pos + (performance.now() - state.at) / 1000 : state.pos;
  const to = Math.max(0, state.dur ? Math.min(pos + seconds, state.dur - 1) : pos + seconds);
  state.pos = to; state.at = performance.now();
  seekTo(to);
}

let volumeBeforeMute = 50;
function setVolume(volume) {
  const v = Math.max(0, Math.min(100, Math.round(volume)));
  state.volume = v;
  send('volume', v);
  all('[data-volume]').forEach((e) => { e.value = v; fillSlider(e); });
  toast(v ? `Volume ${v}%` : 'Muted');
}

function openSearch() {
  if (bigLyrics) setBigLyrics(false);
  showView('search');
  $('q').focus();
  $('q').select();
}

// Each shortcut: the ways to press it, then what it does. In a way, ' + ' joins keys held together and a
// space separates keys that do the same job. A way in brackets is said in words instead of drawn as keys.
const SHORTCUTS = [
  [['Space'], 'Play or pause'], [['N'], 'Next song'], [['P'], 'Previous song'],
  [['← →'], 'Back or ahead 5 seconds'], [['Shift + ← →'], 'Back or ahead 30 seconds'],
  [['Ctrl + ↑ ↓'], 'Volume'], [['M'], 'Mute'], [['L'], 'Save to playlists'], [['D'], 'Download the current song'],
  [['S'], 'Shuffle queue'], [['R'], 'Repeat'], [['F'], 'Full screen, for lyrics or the visualizer'],
  [['Ctrl + F', '/'], 'Search'], [['Esc', '(mouse back button)'], 'Go back'],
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
function findSetting() {
  const typed = $('setFind').value.trim(), q = foldFind(typed);
  let any = false;
  all('#view-settings .setsec').forEach((sec) => {
    const whole = !q || foldFind(sec.querySelector('.seth').textContent).includes(q);
    let shown = 0;
    sec.querySelectorAll('.setpanel').forEach((panel) => {
      let inPanel = 0;
      panel.querySelectorAll(':scope > .setrow, :scope > .setfoot, :scope > dl').forEach((row) => {
        const hit = whole || foldFind(row.textContent).includes(q);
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
    return;
  }
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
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
  // While the lyrics' word timing is open, its keys (arrows, comma, period, Esc) are its own, wherever the focus is.
  const lyr = lyricsFrame.getClientRects().length ? lyricsApi() : null;
  if (lyr && lyr.view.timingKey && !document.querySelector('dialog[open]') && !(e.target.closest && e.target.closest('input, select, textarea')) && lyr.view.timingKey(e)) { e.preventDefault(); return; }
  if (e.key === 'Escape') {
    // An open dialog closes by itself; holding the key shouldn't run through every screen.
    if (e.repeat || document.querySelector('dialog[open]')) return;
    if (closeSavePop(true)) { e.preventDefault(); return; }
    if (SongMenu.close()) { e.preventDefault(); return; }
    if (setNavMenu(false)) { e.preventDefault(); $('navButton').focus(); return; }
    // Text not searched yet is cleared first, by the search box itself.
    if (e.target === $('q') && $('q').value.trim() && $('q').value.trim() !== lastQuery) return;
    if (e.target === $('detailFilter') && $('detailFilter').value) return;
    e.preventDefault();
    backOne();
    return;
  }
  if (document.querySelector('dialog[open]') || SongMenu.isOpen() || !$('navMenu').hidden || (savePopIsOpen() && e.key.toLowerCase() !== 'l') || syncPopIsOpen()) return;
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && e.key.toLowerCase() === 'f') { e.preventDefault(); openSearch(); return; }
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
    setVolume((state.volume || 0) + (e.key === 'ArrowUp' ? 5 : -5));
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
  if (key === 'n' || key === 'p') { if (resuming) resumeNow(); else send(key === 'n' ? 'next' : 'prev'); }
  else if (key === 'l') heartPressed();
  else if (key === 'd') { const item = currentItem(); if (item.id) Downloads.pressSong(item); else if (state.id) toast(noTwinText()); }
  else if (key === 's') document.querySelector('[data-shuffle]').click();
  else if (key === 'r') send('repeat');
  else if (key === 'f' || e.key === 'F11') { e.preventDefault(); setBigLyrics(!bigLyrics); }
  else if (key === '/') { e.preventDefault(); openSearch(); }
  else if (key === 'm') {
    if (state.volume > 0) { volumeBeforeMute = state.volume; setVolume(0); }
    else setVolume(volumeBeforeMute || 50);
  }
}
window.addEventListener('keydown', onKey);

function onMouseButton(e) {
  if (e.button !== 3) return;
  e.preventDefault();
  if (document.querySelector('dialog[open]')) return;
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
