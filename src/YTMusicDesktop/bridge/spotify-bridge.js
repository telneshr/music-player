// Runs inside the hidden open.spotify.com page, and only there (never on Spotify's or Google's sign-in pages).
// Reports what is playing to the app, in the same shape as player-bridge.js, and carries out its commands.
// Spotify's page gives its parts scrambled names that change often, so this reads what the page itself
// hands the browser (the standard media controls: the song, its place, play/pause/skip/seek) and uses the
// page's buttons, found by their test labels, only for what the browser isn't told (like, shuffle, repeat).
(() => {
  if (window.top !== window || location.origin !== 'https://open.spotify.com') return;

  const post = (o) => window.chrome.webview.postMessage(o);
  const $ = (s) => document.querySelector(s);

  // ---------- what the page hands the browser (this runs before the page's own scripts) ----------
  // Spotify gives the browser its play, pause and skip, but not where the song is: that comes from the
  // element the sound plays from (never put on the page), checked against the page's own progress bar.
  const handlers = {};
  const ms = navigator.mediaSession;
  if (ms) {
    const setHandler = ms.setActionHandler.bind(ms);
    ms.setActionHandler = (action, fn) => { handlers[action] = fn || null; return setHandler(action, fn); };
  }
  // The element the sound plays from is never put on the page, and the page starts it with the browser's
  // own functions taken from blank frames it makes. So those frames get the same watch as this page, as
  // soon as they exist: which element is started (the page also plays silent looping videos, the moving
  // pictures some songs have, and those don't count).
  let media = null;
  const watched = new WeakSet();
  const watch = (w) => {
    try {
      if (!w || watched.has(w) || !w.HTMLMediaElement) return;
      watched.add(w);
      const P = w.HTMLMediaElement.prototype, play = P.play;
      P.play = function (...args) {
        if (!this.loop && !this.muted && !this.isConnected) {
          if (media !== this) this.addEventListener('volumechange', () => { if (media === this) volume.apply(); });
          media = this;
          volume.apply();
        }
        return play.apply(this, args);
      };
    } catch { /* (another site's frame) */ }
  };
  watch(window);
  const frameWindow = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow');
  Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
    ...frameWindow, get() { const w = frameWindow.get.call(this); watch(w); return w; },
  });
  const frameDocument = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentDocument');
  Object.defineProperty(HTMLIFrameElement.prototype, 'contentDocument', {
    ...frameDocument, get() { watch(frameWindow.get.call(this)); return frameDocument.get.call(this); },
  });
  // (A frame can also be reached as window[0] once it's on the page: watched right as it's put there.)
  const watchFrames = (node) => {
    if (!node || node.nodeType !== 1) return;
    if (node.tagName === 'IFRAME') watch(frameWindow.get.call(node));
    else if (node.querySelectorAll) node.querySelectorAll('iframe').forEach((f) => watch(frameWindow.get.call(f)));
  };
  for (const [P, name] of [[Node.prototype, 'appendChild'], [Node.prototype, 'insertBefore'], [Node.prototype, 'replaceChild'],
    [Element.prototype, 'append'], [Element.prototype, 'prepend'], [Element.prototype, 'after'], [Element.prototype, 'before']]) {
    const f = P[name];
    P[name] = function (...args) { const r = f.apply(this, args); args.forEach(watchFrames); return r; };
  }

  // ---------- the page's own controls, by their test labels (and, without one, their role) ----------
  const button = (id) => $(`[data-testid="${id}"]`);
  const controls = () => $('[data-testid="player-controls"]');
  const nowPlaying = () => $('[data-testid="now-playing-widget-v2"]') || $('[data-testid="now-playing-widget"]');
  const playPause = () => button('control-button-playpause');
  // The progress bar's slider counts milliseconds (it moves in whole seconds).
  const bar = () => $('[data-testid="playback-progressbar"] input[type="range"]');
  const shuffleButton = () => {
    const c = controls();
    return c && [...c.querySelectorAll('button')].find((b) => /shuffle/i.test(b.getAttribute('aria-label') || ''));
  };
  // The tick beside the song: checked when it's in your Liked Songs (or a playlist of yours).
  // Only the song's own tick: the one nearest the song's title. (2026-12-08: playing from an album, another
  // tick in the widget belonged to the album, and a playlist picked in its list got the whole album.)
  const likeButton = () => {
    const w = nowPlaying();
    if (!w) return null;
    const ticks = [...w.querySelectorAll('button[aria-checked]')].filter((b) => b.getAttribute('data-testid') !== 'cover-art-button'
      && !b.closest('a[href*="/album/"], a[href*="/playlist/"], a[href*="/artist/"]'));
    const title = w.querySelector('[data-testid="context-item-info-title"], [data-testid="context-item-link"], a[href*="/track/"]');
    if (!title) return ticks.length === 1 ? ticks[0] : null;
    // (How many steps up from the tick until a box holds the title too: the song's tick shares a small box with it.)
    const steps = (b) => { let n = 0; for (let x = b; x && !x.contains(title); x = x.parentElement) n++; return n; };
    return ticks.map((b) => [b, steps(b)]).sort((a, b) => a[1] - b[1]).map(([b]) => b)[0] || null;
  };

  // The bar is redrawn only while the page is drawn, so it stops while the window is hidden: its time
  // runs on by the clock from when it last moved.
  let barSeen = { v: null, at: 0 };
  const barTime = () => {
    const b = bar();
    if (!b) return null;
    const v = Number(b.value) / 1000, now = performance.now();
    // (While paused nothing runs on: the clock starts from when it plays again.)
    if (v !== barSeen.v || !isPlaying()) barSeen = { v, at: now };
    return Math.min(songLength() || Infinity, v + (now - barSeen.at) / 1000);
  };
  const songLength = () => {
    const b = bar(), max = b ? Number(b.max) / 1000 : 0;
    return max > 0 ? max : media && isFinite(media.duration) ? media.duration : 0;
  };
  const mediaTime = () => (media && isFinite(media.currentTime) ? media.currentTime : null);
  // The element's clock is exact. The bar's says when the element is the wrong one (far off, just after
  // the bar moved), and stands in without one.
  // Just after a seek from the app, the bar still shows where it was for a moment: then the element's clock
  // is the one (clicking a lyric line jumped back to the old place for a beat, 2026-12-05).
  let seekedAt = -1e9;
  const songTime = () => {
    const m = mediaTime(), b = barTime();
    if (m != null && (performance.now() - seekedAt < 5000 || b == null || Math.abs(m - b) < 4 || performance.now() - barSeen.at > 3000)) return m;
    return b ?? 0;
  };
  const isPlaying = () => {
    if (media) return !media.paused;
    const p = playPause();
    return !!p && /pause/i.test(p.getAttribute('aria-label') || '');
  };
  // Spotify's page also shows, and controls, what plays on your other devices (a phone, Spotify's app).
  // Only what plays here, in this page, counts as playing for the app; what plays elsewhere is left alone.
  const playsHere = () => !!media && !media.paused;
  const playsElsewhere = () => {
    if (playsHere()) return false;
    const p = playPause();
    return !!p && /pause/i.test(p.getAttribute('aria-label') || '');
  };

  // The song's own address isn't on the page, so it's known by its album and title.
  const songId = (title) => {
    const w = nowPlaying(), a = w && w.querySelector('a[href*="/album/"]');
    const m = a && a.getAttribute('href').match(/\/album\/([A-Za-z0-9]{22})/);
    return m && title ? `sp:${m[1]}:${title}` : '';
  };
  const signedIn = () => !button('login-button') && !!(button('user-widget-link') || button('user-widget-avatar'));
  // Off: "Enable repeat"; the whole list: "Enable repeat one"; this song: "Disable repeat".
  const repeatMode = () => {
    const b = button('control-button-repeat'), label = (b && b.getAttribute('aria-label')) || '';
    if (!b || b.getAttribute('aria-checked') === 'false') return 'NONE';
    return /disable/i.test(label) ? 'ONE' : 'ALL';
  };
  const shuffleOn = () => {
    const b = shuffleButton();
    return !!b && (b.getAttribute('aria-checked') === 'true' || /^disable/i.test(b.getAttribute('aria-label') || ''));
  };
  // Which of the page's controls can't be used right now, for dimming them in the app (ui/controls.js).
  const controlFacts = () => {
    if (!controls()) return {};
    const dead = (b) => !b || b.disabled || b.getAttribute('aria-disabled') === 'true';
    const slider = bar();
    return {
      off: [
        dead(shuffleButton()) && 'shuffle',
        dead(button('control-button-repeat')) && 'repeat',
        dead(button('control-button-skip-back')) && 'prev',
        dead(button('control-button-skip-forward')) && 'next',
        slider && slider.disabled && 'seek',
      ].filter(Boolean),
    };
  };
  const liked = () => { const b = likeButton(); return !!b && b.getAttribute('aria-checked') === 'true'; };

  // Moves the progress bar's slider the way a person would, which the page answers by seeking.
  // The slider only stops every 5 seconds (its step), so a lyric line clicked at 1:42 played from 1:40 or
  // 1:45, a line early or late (2026-12-10). For the move its steps are taken off, and the page seeks to
  // the exact place.
  const seekTo = (seconds) => {
    const b = bar();
    if (!b) return false;
    const at = Math.round(Math.min(Number(b.max), Math.max(0, seconds * 1000)));
    const step = b.getAttribute('step');
    b.step = 'any';
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(b, String(at));
    b.dispatchEvent(new Event('input', { bubbles: true }));
    b.dispatchEvent(new Event('change', { bubbles: true }));
    if (step == null) b.removeAttribute('step'); else b.setAttribute('step', step);
    return true;
  };

  // Spotify's DJ: while it plays, a round unnamed button sits just before Lyrics in the bar, with the
  // DJ's logo (a moving picture instead while the DJ talks). 0: no DJ, 1: the DJ, 2: the DJ talking.
  const DJ_LOGO = 'M7.813 14.497';
  const djState = () => {
    const bar = $('[data-testid="now-playing-bar"]');
    if (!bar) return 0;
    if (bar.querySelector(`button svg path[d^="${DJ_LOGO}"]`)) return 1;
    const buttons = [...bar.querySelectorAll('button')];
    const lyrics = buttons.findIndex((b) => b.getAttribute('data-testid') === 'lyrics-button');
    const b = lyrics > 0 ? buttons[lyrics - 1] : null;
    return b && !b.getAttribute('aria-label') && !b.getAttribute('data-testid') && b.style.background ? 2 : 0;
  };

  // The song's name as the player bar shows it: after the page opens, Spotify holds the last song paused
  // and may give Windows its name only once it plays (2026-12-11: so telnes didn't know which it was).
  const barTitle = () => {
    const w = nowPlaying(), a = w && (w.querySelector('[data-testid="context-item-link"]') || w.querySelector('a[href*="/track/"]'));
    return a ? (a.textContent || '').trim() : '';
  };
  const sendState = () => {
    const m = ms && ms.metadata, art = (m && m.artwork) || [];
    const big = art.reduce((a, b) => ((parseInt(b.sizes, 10) || 0) > (parseInt(a && a.sizes, 10) || 0) ? b : a), null);
    post({
      type: 'state',
      source: 'spotify',
      id: songId(m && m.title ? m.title : barTitle()),
      playlistId: '',
      repeat: repeatMode(), repeatLabel: '',
      shuffle: shuffleOn(),
      signedIn: signedIn(),
      title: m ? m.title : '', artist: m ? m.artist : '', album: m ? m.album : '',
      art: big ? big.src : '',
      pos: songTime(), dur: songLength(),
      playing: playsHere() && !hushed(),
      elsewhere: playsElsewhere(),
      playerState: null,
      mediaReady: media ? media.readyState : null,
      mediaError: media && media.error ? media.error.code : null,
      volume: volume.level,
      sleep: sleeper.armed, slept: sleeper.slept,
      liked: liked(),
      dj: djState(),
      page: controlFacts(),
      eq: '',
      at: Date.now(),
      lang: document.documentElement.lang || '',
      // (For checking the timing: both clocks the time can come from.)
      barTime: barTime(), mediaTime: mediaTime(),
      can: Object.keys(handlers).filter((k) => handlers[k]),
    });
  };

  // ---------- a song that never starts ----------
  // Spotify's button says it plays here (no "Playing on" another device), yet no sound comes and the bar
  // stays put: the page is stuck on that song (Sofia by Alvaro Soler, 2026-12-16: 0:00 with "pause" shown,
  // while the app showed "play"; other songs played). After 5 s it's pressed again once; after 12 s the page
  // is paused and the app is told, so it plays the song from YouTube Music instead. Once per song.
  let stuck = { key: '', bar: -1, since: 0, tried: false, told: false };
  // (While a song is tried from its radio, nothing is said: its album comes next, and is given the same time from its start.)
  let radioTried = false;
  const watchStuck = () => {
    const m = ms && ms.metadata, title = (m && m.title) || barTitle(), b = bar();
    const at = b ? Number(b.value) : -1, key = songId(title) || title, now = performance.now();
    if (key !== stuck.key || at !== stuck.bar || !playsElsewhere() || otherDevice()) {
      if (key !== stuck.key) stuck = { key, bar: at, since: now, tried: false, told: false };
      else { stuck.bar = at; stuck.since = now; }
      return;
    }
    const hung = now - stuck.since;
    // (Something else was picked since: the button isn't pressed on again, nor is the app told. It would start over that.)
    if (now - droppedAt < 30000) {
      if (hung > 5000 && !stuck.told) { stuck.tried = stuck.told = true; click('control-button-playpause'); }
      return;
    }
    if (hung > 5000 && !stuck.tried) {
      stuck.tried = true;
      // (Spotify's own button, off and on: the sound element kept may still be the song before's.)
      click('control-button-playpause');
      setTimeout(() => { if (!playsElsewhere() && !playsHere()) click('control-button-playpause'); }, 800);
    } else if (hung > 12000 && !stuck.told && title && !radioTried && !starting) {
      stuck.told = true;
      click('control-button-playpause');
      if (now - gaveUp < 30000) return;
      post({ type: 'stuck', source: 'spotify', id: songId(title), title, artist: m ? m.artist : '', album: m ? m.album : '', dur: songLength(), pos: Math.max(0, at / 1000) });
    }
  };

  // ---------- Up next: what Spotify's own queue panel lists ----------
  // The panel is opened on this hidden page (once, and again if it closes) and read as it changes: the
  // song playing, then what's next. Its rows have no song addresses, so a song is known by its place and
  // title. (The DJ has no queue: the panel says so and lists nothing.)
  const queuePanel = () => $('aside[aria-label="Queue"]');
  let queueOpenedAt = 0;
  const openQueue = () => {
    if (queuePanel() || Date.now() - queueOpenedAt < 10000 || !signedIn()) return;
    const b = button('control-button-queue');
    if (!b) return;
    queueOpenedAt = Date.now();
    b.click();
  };
  const QUEUE_MAX = 100;
  const NOT_TITLE = /^(music video|video|e|•|·)$/i;
  const queueRows = () => {
    const panel = queuePanel();
    return panel ? [...panel.querySelectorAll('[role="treegrid"] [role="row"]')].slice(0, QUEUE_MAX) : [];
  };
  const rowTitle = (r) => (r.innerText.split('\n').map((x) => x.trim()).find((x) => x && !NOT_TITLE.test(x)) || '').slice(0, 300);
  const queueId = (i, title) => `spq:${i}:${title}`;
  // Spotify's queue shows 64 px covers (ab67616d00004851..., since 2026-12 ab67616d000011eb...); the same
  // picture at 300 px is the same address with 00001e02, which Up next needs to look sharp. Whatever the
  // small size's code is, it's the four after ab67616d0000 (blurry covers, 2026-12-05 and 2026-12-10).
  const sharper = (src) => src.replace(/^(https:\/\/i\.scdn\.co\/image\/ab67616d0000)[0-9a-f]{4}(?=[0-9a-f]{24}$)/, '$1' + '1e02');
  const queueSongs = () => {
    const now = ms && ms.metadata ? ms.metadata.title : '';
    return queueRows().map((r, i) => {
      const title = rowTitle(r), img = r.querySelector('img');
      const lines = r.innerText.split('\n').map((x) => x.trim());
      return {
        id: queueId(i, title), index: i, title,
        artist: [...r.querySelectorAll('a[href*="/artist/"]')].map((a) => a.textContent.trim()).filter(Boolean).join(', '),
        art: img && /^https:\/\/i\.scdn\.co\//.test(img.src) ? sharper(img.src) : '',
        time: '', explicit: lines.includes('E'), selected: i === 0 && !!now && title === now, spotify: true,
        // (Added by hand: these play before the rest of the list.)
        queued: (r.closest('[role="treegrid"]').getAttribute('aria-label') || '') === 'Next in queue',
      };
    }).filter((t) => t.title);
  };
  let lastQueue = '';
  const sendQueue = () => {
    openQueue();
    const items = queueSongs();
    const s = JSON.stringify(items);
    if (s === lastQueue) return;
    lastQueue = s;
    post({ type: 'queue', source: 'spotify', items, autoplay: { on: false, shown: false, items: [] } });
  };
  // A song in Up next pressed: its row's own play button, if it's still the same song in that place.
  const jumpTo = (index, id) => {
    const r = queueRows()[index];
    if (!r || queueId(index, rowTitle(r)) !== id) return;
    const b = r.querySelector('[data-testid="play-button"]');
    if (b) b.click();
  };

  // ---------- commands from the app ----------
  const act = (name, details) => {
    const fn = handlers[name];
    if (!fn) return false;
    fn({ action: name, ...details });
    return true;
  };
  const click = (id) => { const b = button(id); if (b) b.click(); };
  const seekHere = (v) => { seekedAt = performance.now(); if (!act('seekto', { seekTime: v, fastSeek: false })) seekTo(v); };
  // Play pressed in the app: if after 3 s nothing plays here (nor elsewhere), take the playing back (see
  // claimHere) and press it again.
  let claimWait = 0;
  const startedOrClaim = () => {
    clearTimeout(claimWait);
    claimWait = setTimeout(async () => {
      if (playsHere() || playsElsewhere() || otherDevice()) return;
      if (await claimHere() && !playsHere()) { if (!act('play')) click('control-button-playpause'); }
    }, 3000);
  };
  // The volume (volume.js), with the page's own slider. While Spotify plays on another device, that slider
  // is the other device's volume: left alone. (The slider's number is set the way React hears of it; its
  // steps of a tenth are too coarse.)
  const volumeSlider = () => { const i = $('[data-testid="volume-bar"] input[type="range"]'); return i && !i.disabled && !otherDevice() ? i : null; };
  const volume = telnesVolume({
    now: () => Date.now(),
    settle: 2500, // (Spotify answers the page about a new volume up to 1.5 s later)
    setGain: (g) => { if (media && Math.abs(media.volume - g) > 0.0002) media.volume = g; },
    page: () => { const i = volumeSlider(), v = i ? parseFloat(i.getAttribute('value')) : NaN; return Number.isFinite(v) ? v * 100 : null; },
    setPage: (v) => {
      const i = volumeSlider();
      if (!i) return;
      i.step = 'any';
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, String(v / 100));
      i.dispatchEvent(new Event('input', { bubbles: true }));
    },
    moved: (v) => post({ type: 'volume', value: v }),
  });
  setInterval(() => volume.tick(), 100);

  // The sleep timer (sleeper.js).
  const sleeper = telnesSleeper({
    now: () => Date.now(),
    playing: () => playsHere(),
    key: () => (ms && ms.metadata && ms.metadata.title) || barTitle(),
    pos: () => songTime(),
    dur: () => songLength(),
    volume: () => volume.level,
    setVolume: (v) => volume.fade(volume.level > 0 ? v / volume.level : 1),
    pause: () => { clearTimeout(claimWait); if (playsHere() && !act('pause')) click('control-button-playpause'); },
    remember: () => {},
    remembered: () => null,
  });
  setInterval(() => sleeper.tick(), 100);
  const ASKED = ['toggle', 'playTrack', 'playList', 'playDj', 'next', 'prev', 'seek', 'jump', 'resume', 'aiBack', 'djNext'];

  const commands = {
    // The DJ's button in the bar (its logo, or while it talks the unnamed one before Lyrics): its next pick.
    djNext: () => {
      const bar = $('[data-testid="now-playing-bar"]');
      if (!bar) return;
      const logo = bar.querySelector(`button svg path[d^="${DJ_LOGO}"]`);
      const buttons = [...bar.querySelectorAll('button')], lyrics = buttons.findIndex((b) => b.getAttribute('data-testid') === 'lyrics-button');
      const b = logo ? logo.closest('button') : djState() === 2 && lyrics > 0 ? buttons[lyrics - 1] : null;
      if (b) b.click();
    },
    toggle: () => { const was = playsHere(); if (!act(was ? 'pause' : 'play')) click('control-button-playpause'); if (was) clearTimeout(claimWait); else startedOrClaim(); },
    pause: () => { clearTimeout(claimWait); if (playsHere() && !act('pause')) click('control-button-playpause'); },
    resume: () => { if (!isPlaying() && !act('play')) click('control-button-playpause'); startedOrClaim(); },
    next: () => { if (!act('nexttrack')) click('control-button-skip-forward'); },
    prev: () => { if (!act('previoustrack')) click('control-button-skip-back'); },
    seek: (c) => { if (Number.isFinite(c.value) && c.value >= 0) seekHere(c.value); },
    volume: (c) => volume.set(c.value),
    like: () => { const b = likeButton(); if (b) b.click(); },
    shuffle: () => { const b = shuffleButton(); if (b) b.click(); },
    repeat: () => click('control-button-repeat'),
    jump: (c) => jumpTo(Number(c.value), String(c.id || '')),
    // Back from YouTube Music (the AI listened there): the same song at that moment, if it's still the one
    // here; else, or when it was over, the next one.
    aiBack: (c) => {
      const m = ms && ms.metadata, same = m && c.title && core(m.title) === core(String(c.title));
      if (same && Number.isFinite(c.value) && c.value >= 0) {
        seekHere(c.value);
        setTimeout(() => { if (!isPlaying() && !act('play')) click('control-button-playpause'); }, 300);
      } else {
        if (!act('nexttrack')) click('control-button-skip-forward');
        setTimeout(() => { if (!isPlaying() && !act('play')) click('control-button-playpause'); }, 800);
      }
    },
  };

  // ---------- one song of a telnes mixed playlist ----------
  // The song's own address isn't kept, so it's found on its album's page (by its id there, once known, else
  // its title) and started from its row. Never while Spotify is set to play on another device (a phone),
  // even paused: the row would start it there. It always answers, so the app can play it from YouTube
  // Music instead.
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const otherDevice = () => {
    const bar = $('[data-testid="now-playing-bar"]');
    const box = bar && bar.parentElement;
    // (Asked ten times a second by the volume. innerText makes the page work out its layout, so it's only read when
    // the words are there at all, shown or not.)
    return !!box && /playing\s+on/i.test(box.textContent) && /playing on/i.test(box.innerText);
  };
  const core = (t) => String(t || '').replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/\s+-\s+.*$/, '').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  // The song's row on its album's page; null when another ask came after (`still()` false).
  const albumRow = async (c, still) => {
    const path = '/album/' + c.album;
    const listed = () => [...document.querySelectorAll('[data-testid="tracklist-row"]')];
    const sign = (rows) => rows.slice(0, 8).map((r) => { const a = r.querySelector('a[href*="/track/"]'); return a ? a.getAttribute('href') : ''; }).join(' ');
    let old = '';
    if (location.pathname !== path) {
      old = sign(listed()); // (the rows shown before stay a while: a search's, another album's)
      history.pushState({}, '', path);
      dispatchEvent(new PopStateEvent('popstate', { state: {} }));
      await wait(800);
    }
    let rows = [];
    for (let i = 0; i < 40 && still(); i++) {
      rows = location.pathname === path ? listed() : [];
      if (rows.length && (!old || sign(rows) !== old)) break;
      rows = [];
      await wait(250);
    }
    if (!still()) return null;
    const info = rows.map((r) => {
      const a = r.querySelector('a[href*="/track/"]');
      return { r, t: a ? a.textContent : '', id: a ? ((a.getAttribute('href').match(/track\/([A-Za-z0-9]{22})/) || [])[1] || '') : '' };
    });
    return { hit: (c.track && info.find((x) => x.id === c.track)) || info.find((x) => x.t === c.title) || info.find((x) => core(x.t) === core(c.title)) };
  };

  // Spotify sometimes sends what's played here to another player: one that has gone (another copy of the
  // web player, closed) while this page still shows no "Playing on". Play then does nothing, on the app's
  // button and on Spotify's own (2026-12-10). Picking "This web browser" in Spotify's device list brings it
  // back. Only when nothing plays elsewhere: a phone that's playing is never taken over.
  const claimHere = async () => {
    const bar = $('[data-testid="now-playing-bar"]');
    const open = bar && [...bar.querySelectorAll('button')].find((b) => /connect to a device|devices? available|playing on/i.test(b.getAttribute('aria-label') || ''));
    if (!open) return false;
    const panel = () => document.querySelector('aside[aria-label="Connect to a device"]');
    if (!panel()) { open.click(); await wait(1500); }
    const p = panel();
    const label = p && [...p.querySelectorAll('*')].find((e) => !e.childElementCount && /^this web browser$/i.test(e.textContent.trim()));
    const item = label && label.closest('button, [role="button"], [role="menuitem"], [role="menuitemradio"], li');
    if (item) item.click();
    await wait(1200);
    if (panel()) open.click();
    return !!item;
  };

  let playTurn = 0;
  let playFinds = 0; // (songs clicked that are being looked for here: a newer click ends the one before)
  const playTrack = async (c) => {
    const turn = ++playTurn, finds = playFinds, still = () => turn === playTurn && finds === playFinds;
    let radioWhy = '';
    const reply = (ok, why, track, radio) => { if (still()) post({ type: 'played', ok, why: why || '', track: track || '', ...(why === 'notStarted' ? { saw } : {}), ...(c.radio ? { radio: radio || '', radioWhy } : {}) }); };
    if (otherDevice()) return reply(false, 'elsewhere');
    // A single song clicked: from its own radio, so songs like it come next. Whatever goes wrong there, its album has it.
    if (c.radio) {
      let r;
      listBusy++;
      radioTried = true;
      try { r = await playRadio(c, still); } catch (err) { r = { why: 'failed' }; } finally { listBusy--; radioTried = false; stuck = { key: '', bar: -1, since: 0, tried: false, told: false }; }
      if (document.querySelector('#context-menu')) escape();
      if (!r || !still()) return;
      if (r.ok) return reply(true, r.why, r.track, r.radio);
      if (r.why === 'elsewhere') return reply(false, 'elsewhere');
      radioWhy = r.why;
    }
    let found = await albumRow(c, still);
    // (The radio's page came up late, over the album's.)
    if (found && !found.hit && radioWhy && location.pathname !== '/album/' + c.album) found = await albumRow(c, still);
    if (!found) return;
    const hit = found.hit;
    if (!hit) return reply(false, 'notFound');
    // (Playing already, as when it's clicked twice: its button says pause. It starts over. Without this it
    // counted as a song that can't be played, and YouTube Music took over, 2026-12-23.)
    if (playsHere() && pauseOn(hit)) { seekHere(0); return reply(true, '', hit.id); }
    const why = await startRow(hit, still, radioWhy === 'notStarted');
    if (why !== null) reply(!why, why, hit.id);
  };
  // (While a song is being started its own answer says how it went, and the app plays it from YouTube Music on that: told
  // by watchStuck as well, it began twice there and ended a mixed playlist. 2026-12-24)
  let saw = ''; // what the page showed when a song didn't start, told along with that (no names)
  let starting = 0, gaveUp = -1e9, droppedAt = -1e9, hushTill = -1e9;
  // Presses a row's own Play and waits to hear the song: '' once it plays, else why not (null: another ask came).
  const startRow = async (hit, still, brief) => {
    starting++;
    try {
      const why = await pressRow(hit, still, brief);
      if (why === 'notStarted') gaveUp = performance.now();
      return why;
    } finally { starting--; }
  };
  // Something else is played, or the music is paused: a song still being started here doesn't come after all. With its row
  // pressed already it can still sound seconds later, and took over from the song picked after it: it's paused as it does.
  const dropStart = () => {
    playTurn++;
    droppedAt = performance.now();
    // (Given up a moment ago, it can still come too.)
    if (starting || droppedAt - gaveUp < 10000) hushTill = droppedAt + 8000;
  };
  const askedAgain = () => { droppedAt = hushTill = -1e9; };
  const hushed = () => performance.now() < hushTill;
  const hush = () => { if (hushed() && playsHere()) commands.pause(); };
  // `brief`: its radio's row was pressed twice for nothing just now, so its album's isn't waited for as long.
  const pressRow = async (hit, still, brief) => {
    const button = (what) => [...hit.r.querySelectorAll('button')].find((b) => what.test(b.getAttribute('aria-label') || ''));
    const play = button(/^play\b/i);
    if (!play || hit.r.getAttribute('aria-disabled') === 'true') return 'unavailable';
    if (otherDevice()) return 'elsewhere';
    play.click();
    // (Did Spotify take it? Then its row or its bar says so, and it's given its time to load.)
    const took = () => pauseOn(hit) || playsElsewhere();
    let claimed = '', again = false, most = brief ? 20 : 44;
    saw = '';
    for (let i = 0; i < most && still(); i++) {
      await wait(250);
      const m = navigator.mediaSession.metadata;
      if (playsHere() && m && core(m.title) === core(hit.t)) return '';
      if (took()) most = 44;
      // Nothing after 3 s: Spotify may be sending the play to a player that's gone. This page takes it back.
      if (i === 11 && !brief && !playsHere() && !playsElsewhere()) {
        claimed = await claimHere() ? 'yes' : 'no';
        // (Pressed once more either way, while its button still says play and nothing plays anywhere.)
        const more = button(/^play\b/i);
        if (more && hit.r.isConnected && still() && !playsHere() && !playsElsewhere() && !otherDevice()) { more.click(); again = true; }
        // (And when Spotify shows nothing of it then either, 5 s more are enough.)
        most = 32;
      }
    }
    if (!still()) return null;
    const m = navigator.mediaSession.metadata;
    saw = `row=${!hit.r.isConnected ? 'gone' : pauseOn(hit) ? 'pause' : 'play'} bar=${playsElsewhere() ? 'pause' : 'play'} name=${m && core(m.title) === core(hit.t) ? 'same' : 'other'} sound=${playsHere() ? 'yes' : 'no'} claimed=${claimed || 'untried'} again=${again ? 'yes' : 'no'}`;
    // (Heard, under a name that isn't the row's: the row itself says it's the one playing.)
    return playsHere() && pauseOn(hit) ? '' : 'notStarted';
  };
  const pauseOn = (hit) => [...hit.r.querySelectorAll('button')].some((b) => /^pause\b/i.test(b.getAttribute('aria-label') || ''));

  // ---------- a song of a playlist, played from that playlist (telnes' page of it: ui/sppage.js) ----------
  // Started from its row on the playlist's own page, as a click there does, so the rest of the playlist comes
  // after it. Never from its album instead: when it can't be done, the answer says why. `at` is about where
  // the song is in the list (Spotify draws only the rows in view). `shuffle`: true or false sets it, else it stays.
  const listSection = (id) => $(`[data-testid="playlist-page"][data-test-uri="spotify:playlist:${id}"]`);
  const listRows = (id) => { const s = listSection(id); return s ? [...s.querySelectorAll('[data-testid="playlist-tracklist"] [data-testid="tracklist-row"]')] : []; };
  const rowPlace = (r) => Number((r.closest('[aria-rowindex]') || r).getAttribute('aria-rowindex')) || 0; // (2 is the first song)
  const listRow = async (c, still) => {
    const hit = () => listRows(c.playlist).map((r) => ({ r, a: r.querySelector('a[href*="/track/"]') })).filter((x) => idIn(x.a, 'track') === c.track)
      .map((x) => ({ r: x.r, t: x.a.textContent, id: c.track, off: Math.abs(rowPlace(x.r) - 2 - c.at) })).sort((a, b) => a.off - b.off)[0] || null;
    const first = listRows(c.playlist)[0], box = first && scrollerOf(first);
    if (!box) return hit();
    // Right to where it should be...
    const high = first.getBoundingClientRect().height || 56;
    const top = first.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - (rowPlace(first) - 2) * high;
    box.scrollTop = Math.max(0, top + c.at * high - box.clientHeight / 2);
    await until(() => { const h = hit(); return !still() || (!!h && h.off < 3); }, 2000);
    if (hit() || !still()) return hit();
    // ...and, when the playlist has changed since, through all of it.
    // (`quick`: a song clicked by itself, which can be played without its playlist too: from a little above, and not for long.)
    box.scrollTop = c.quick ? Math.max(0, top + (c.at - 60) * high) : 0;
    for (let i = 0; i < (c.quick ? 16 : 400) && still(); i++) {
      await wait(250);
      if (hit()) return hit();
      const was = box.scrollTop;
      box.scrollTop += box.clientHeight * 0.7;
      if (box.scrollTop === was) return null;
    }
    return null;
  };
  // Shuffle's button names what it does next, and the list that plays: "Disable Shuffle for My list".
  const shuffleSays = () => { const b = shuffleButton(); return (b && b.getAttribute('aria-label')) || ''; };
  const setShuffle = async (on, still) => {
    for (let i = 0; i < 3 && still(); i++) {
      if (!/shuffle/i.test(shuffleSays()) || /^enable shuffle/i.test(shuffleSays()) !== on) return;
      const said = shuffleSays();
      shuffleButton().click();
      await until(() => shuffleSays() !== said, 1500);
    }
  };
  let listBusy = 0; // (reading the playlist waits while a song is looked for in it: plRead)
  const playList = async (c) => {
    const turn = ++playTurn, still = () => turn === playTurn;
    const reply = (ok, why) => { if (still()) post({ type: 'played', list: c.playlist, ok, why: why || '', track: c.track, ...(why === 'notStarted' ? { saw } : {}) }); };
    if (c.playlist.startsWith('37i9dQZF1EYkqdzj')) return reply(false, 'notFound');
    if (otherDevice()) return reply(false, 'elsewhere');
    listBusy++;
    try {
      if (!await go('/playlist/' + c.playlist, () => listRows(c.playlist).length > 0, still)) return reply(false, 'notFound');
      const name = ($('[data-testid="playlist-tracklist"]') || document.body).getAttribute('aria-label') || '';
      const hit = await listRow(c, still);
      if (!still()) return;
      if (!hit) return reply(false, 'notFound');
      // (Playing already: its button says pause. It starts over, as clicking a song does.)
      const on = pauseOn(hit);
      if (on) seekHere(0);
      const why = on ? '' : await startRow(hit, still);
      if (why || !still()) return reply(false, why);
      const from = () => (shuffleSays().match(/shuffle for (.+)$/i) || [])[1] || '';
      await until(() => !still() || from() === name, 3000);
      if (name && from() && from() !== name) return reply(true, 'otherList');
      if (typeof c.shuffle === 'boolean') await setShuffle(c.shuffle, still);
      reply(true);
    } finally { listBusy--; }
  };

  // ---------- Spotify's DJ, asked for by a click (ui/dj.js) ----------
  // Opening its page starts it; when that alone doesn't, as with the page open already, its own play button is pressed.
  // One that only stands paused goes on. The page isn't left open: loaded again later, it would start the DJ unasked.
  const djButton = (path) => {
    if (location.pathname !== path) return null;
    const own = listSection(path.slice(10)), named = (b) => /\bDJ\b/.test(b.getAttribute('aria-label') || '');
    return (own && own.querySelector('[data-testid="action-bar-row"] [data-testid="play-button"]')) || [...document.querySelectorAll('main [data-testid="play-button"]')].find(named) || null;
  };
  const playDj = async (c) => {
    const turn = ++playTurn, finds = playFinds, still = () => turn === playTurn && finds === playFinds, path = '/playlist/' + c.playlist;
    const reply = (ok, why) => { if (still()) post({ type: 'played', list: c.playlist, ok, why: why || '', track: '' }); };
    const says = (what) => { const b = djButton(path); return !!b && what.test(b.getAttribute('aria-label') || ''); };
    // (While it talks first, its button on the page says pause already.)
    const plays = () => playsHere() && (djState() > 0 || says(/^pause\b/i));
    if (plays()) return reply(true);
    if (otherDevice() || playsElsewhere()) return reply(false, 'elsewhere');
    const waits = djState() > 0;
    const press = () => {
      if (otherDevice() || plays()) return;
      if (waits) { if (!playsHere() && !act('play')) click('control-button-playpause'); } else if (says(/^play\b/i)) djButton(path).click();
    };
    listBusy++;
    starting++;
    try {
      if (!waits && location.pathname !== path) {
        await go(path, () => plays() || !!djButton(path), still);
        await until(() => !still() || plays(), 2500);
      }
      if (still()) press();
      await until(() => !still() || plays(), 4000);
      if (still() && !playsHere() && !playsElsewhere() && await claimHere() && still()) press();
      await until(() => !still() || plays(), 8000);
      reply(plays(), plays() ? '' : otherDevice() ? 'elsewhere' : 'notStarted');
    } finally {
      listBusy--;
      starting--;
      if (location.pathname === path) { history.pushState({}, '', '/'); dispatchEvent(new PopStateEvent('popstate', { state: {} })); }
    }
  };

  // ---------- a song, played from its own radio (ui/songradio.js) ----------
  // "Go to song radio" in the menu of the song's row opens a playlist of about 50 songs like it, the song itself
  // first. (2026-12-24: about a second from the search's row, as long as the album's page takes, and 0.4 s once its
  // address is known, which stays the same for a song.) Only looked at, never saved. The song has to be its first
  // one, that very recording: Spotify sometimes puts another release of it there. `c.list`: the radio, when known.
  const RADIO_OPENS_MS = 6000;
  const playRadio = async (c, still) => {
    const end = performance.now() + RADIO_OPENS_MS, soon = () => still() && performance.now() < end;
    const no = (why) => (still() ? { ok: false, why } : null);
    let radio = c.list || '', track = c.track || '';
    if (!radio || !track) {
      // Its row: still there from looking the song up, else on its album's page.
      let row = track ? [...document.querySelectorAll('[data-testid="tracklist-row"]')].find((r) => idIn(r.querySelector('a[href*="/track/"]'), 'track') === track) : null;
      if (!row) {
        const found = await albumRow(c, soon);
        if (!found) return no('slow');
        if (!found.hit) return no('noRow');
        row = found.hit.r;
        track = found.hit.id;
      }
      const more = row.querySelector('[data-testid="more-button"]');
      if (!more || !track) return no('noMenu');
      if (document.querySelector('#context-menu')) { escape(); await wait(200); }
      more.click();
      const item = () => menuItem(/^go to song radio$/i);
      await until(() => !soon() || !!item(), 3000);
      if (!soon()) return no('slow');
      if (!item()) return no('noMenu');
      const before = location.pathname, opened = () => (location.pathname !== before && (location.pathname.match(/^\/playlist\/([A-Za-z0-9]{22})$/) || [])[1]) || '';
      (item().querySelector('a, button') || item()).click();
      await until(() => !soon() || !!opened(), RADIO_OPENS_MS);
      radio = opened();
      if (!radio) return no('slow');
    }
    if (radio.startsWith('37i9dQZF1EYkqdzj')) return no('notRadio');
    // (Left further down, as when it was looked at before: back to its top.)
    const first = () => {
      const r = listRows(radio)[0];
      if (r && rowPlace(r) > 2) { const box = scrollerOf(r); if (box) box.scrollTop = 0; return null; }
      return r && r.querySelector('a[href*="/track/"]') ? r : null;
    };
    if (!await go('/playlist/' + radio, () => !!first(), soon)) return no('slow');
    const r = first(), a = r && r.querySelector('a[href*="/track/"]');
    if (!a || idIn(a, 'track') !== track) return no('otherSong');
    const hit = { r, t: a.textContent, id: track };
    // (Clicked again while it plays: it starts over.)
    const on = playsHere() && pauseOn(hit);
    if (on) seekHere(0);
    const why = on ? '' : await startRow(hit, still);
    if (why || !still()) return no(why);
    // What plays now is named by shuffle's button, as for a playlist.
    const list = listSection(radio), named = list && list.querySelector('[data-testid="playlist-tracklist"]'), name = (named && named.getAttribute('aria-label')) || '';
    const from = () => (shuffleSays().match(/shuffle for (.+)$/i) || [])[1] || '';
    await until(() => !still() || from() === name, 1500);
    return { ok: true, why: name && from() && from() !== name ? 'otherList' : '', track, radio };
  };

  // ---------- "Play next" / "Add to queue" while Spotify plays ----------
  // From the song's row on its album page: its "More options" menu, then "Add to queue" (Spotify's page
  // has no "play next"; songs added this way play before the rest of what's playing, in the order
  // added). Not while Spotify plays on another device: that would change the phone's queue.
  const queueChain = [];
  let queueBusy = false;
  const queueTrack = async (c) => {
    const reply = (ok, why) => post({ type: 'queued', id: c.id, ok, why: why || '' });
    if (otherDevice()) return reply(false, 'elsewhere');
    const found = await albumRow(c, () => true);
    const hit = found && found.hit;
    if (!hit) return reply(false, 'notFound');
    if (hit.r.getAttribute('aria-disabled') === 'true') return reply(false, 'unavailable');
    const more = hit.r.querySelector('[data-testid="more-button"]');
    if (!more) return reply(false, 'noMenu');
    more.click();
    let item = null;
    for (let i = 0; i < 20 && !item; i++) {
      await wait(150);
      // (Its first line: the item holds more than its name. Spotify's own document, as the
      // menu can open in its own layer.)
      const menu = document.querySelector('#context-menu');
      item = menu && [...menu.querySelectorAll('[role="menuitem"]')].find((x) => /^add to queue$/i.test((x.innerText || x.textContent || '').trim().split('\n')[0].trim()));
    }
    if (!item || otherDevice()) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
      return reply(false, item ? 'elsewhere' : 'noMenu');
    }
    (item.querySelector('button') || item).click();
    reply(true);
  };
  // The row of a song in the panel, by its place and title. (One place off is still it: the queue moved on by a song.)
  const queueRow = (index, id) => {
    const rows = queueRows(), title = String(id).replace(/^spq:\d+:/, '');
    return [index, index - 1, index + 1].filter((i) => i > 0 && rows[i]).map((i) => rows[i]).find((r) => rowTitle(r) === title) || null;
  };
  const queueTold = (ok, why) => {
    post({ type: 'queueChanged', ok, why: why || '' });
    lastQueue = ''; // (said again even if it looks the same)
    sendQueue();
  };
  const queueTitles = () => queueRows().map(rowTitle).join('\n');
  // Taken out of the queue: "Remove from queue" in the menu of its row, if it's still there.
  const removeQueued = async (c) => {
    if (otherDevice()) return queueTold(false, 'elsewhere');
    const row = queueRow(c.index, c.id), more = row && row.querySelector('[data-testid="more-button"]');
    if (!more) return queueTold(false, 'notFound');
    const was = queueTitles(), count = queueRows().length;
    if (document.querySelector('#context-menu')) { escape(); await wait(200); }
    more.click();
    await until(() => !!menuItem(/^remove from queue$/i), 3000);
    const item = menuItem(/^remove from queue$/i);
    if (!item || !row.isConnected) { escape(); return queueTold(false, item ? 'notFound' : 'noMenu'); }
    (item.querySelector('button') || item).click();
    const gone = await until(() => queueTitles() !== was || queueRows().length < count, 3000);
    if (!gone && document.querySelector('#context-menu')) escape();
    queueTold(gone, gone ? '' : 'notFound');
  };
  // Moved to another place in the queue, as the mouse would: Spotify's rows are dragged onto each other. `at`: the song
  // it goes above, or below (`below`) at the end. Spotify's first drag after a while can come to nothing: then once more.
  const moveQueued = async (c) => {
    if (otherDevice()) return queueTold(false, 'elsewhere');
    const drag = (type, el, y, data) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer: data, clientX: el.getBoundingClientRect().left + 40, clientY: y, buttons: 1 }));
    for (let turn = 0; turn < 2; turn++) {
      const row = queueRow(c.index, c.id), at = queueRow(c.at, c.atId);
      if (!row || !at || row === at) return queueTold(false, 'notFound');
      const was = queueTitles(), data = new DataTransfer();
      drag('dragstart', row, row.getBoundingClientRect().top + 10, data);
      await wait(200);
      const r = at.getBoundingClientRect(), y = c.below ? r.bottom - 4 : r.top + 4;
      drag('dragenter', at, y, data);
      drag('dragover', at, y, data);
      await wait(200);
      drag('dragover', at, y, data);
      await wait(50);
      const over = at.getAttribute('data-drop-position') === (c.below ? 'after' : 'before');
      if (over) drag('drop', at, y, data); // (else it isn't where it should be let go)
      drag('dragend', row, y, data);
      if (over && await until(() => queueTitles() !== was, 3000)) return queueTold(true);
    }
    queueTold(false, 'notFound');
  };
  // One at a time, in the order asked, as they share the page.
  const runQueue = async () => {
    if (queueBusy) return;
    queueBusy = true;
    while (queueChain.length) {
      const c = queueChain.shift();
      if (c.cmd === 'unqueue' || c.cmd === 'moveQueued') {
        try { await (c.cmd === 'unqueue' ? removeQueued : moveQueued)(c); } catch (err) { queueTold(false, 'notFound'); }
        continue;
      }
      try { await queueTrack(c); } catch (err) { post({ type: 'queued', id: c.id, ok: false, why: 'notFound' }); }
    }
    queueBusy = false;
  };

  // ---------- finding a song on Spotify (for "Play from Spotify when it has the song") ----------
  // Spotify's search page for the words, songs only; the first rows' names, artists, lengths and
  // albums go back. Nothing is clicked here.
  let findTurn = 0;
  const findTrack = async (c) => {
    const turn = ++findTurn;
    const path = '/search/' + encodeURIComponent(c.q) + '/tracks';
    // The page keeps showing the rows before (another search's, an album's) for a while after the address
    // changes, so only rows that differ from those count (2026-12-04: a search read the last one's songs).
    const listed = () => [...document.querySelectorAll('[data-testid="tracklist-row"]')];
    const sign = (rows) => rows.slice(0, 8).map((r) => { const a = r.querySelector('a[href*="/track/"]'); return a ? a.getAttribute('href') : ''; }).join(' ');
    let old = '';
    if (location.pathname !== path) {
      old = sign(listed());
      history.pushState({}, '', path);
      dispatchEvent(new PopStateEvent('popstate', { state: {} }));
      await wait(600);
    }
    let rows = [];
    // (A search that finds nothing shows no rows at all: for a song clicked it's told within the 7 s the app waits, so
    // the song's second name is still looked for. app.js, spotifyFirst)
    const tries = /^sf\d/.test(c.id || '') ? 22 : 40;
    for (let i = 0; i < tries && turn === findTurn; i++) {
      rows = location.pathname === path ? listed() : [];
      if (rows.length && (!old || sign(rows) !== old)) break;
      rows = [];
      await wait(250);
    }
    // (Until the list stands still: read as soon as its first row was there, the song asked for could be
    // missing from it, or come after another one.)
    for (let i = 0, seen = ''; i < 6 && rows.length && turn === findTurn; i++) {
      const now = rows.length + ' ' + sign(rows);
      if (now === seen) break;
      seen = now;
      await wait(200);
      if (location.pathname === path) rows = listed();
    }
    if (turn !== findTurn) return;
    const found = rows.slice(0, 8).map((r) => {
      const t = r.querySelector('a[href*="/track/"]'), al = r.querySelector('a[href*="/album/"]');
      const time = timeIn(r);
      const [m, sec] = time.split(':').map(Number);
      return {
        title: t ? t.textContent : '',
        track: t ? ((t.getAttribute('href').match(/track\/([A-Za-z0-9]{22})/) || [])[1] || '') : '',
        album: al ? ((al.getAttribute('href').match(/album\/([A-Za-z0-9]{22})/) || [])[1] || '') : '',
        albumName: al ? al.textContent.slice(0, 300) : '',
        artists: [...r.querySelectorAll('a[href*="/artist/"]')].map((a) => a.textContent),
        dur: time ? m * 60 + sec : 0, art: coverIn(r),
      };
    }).filter((x) => x.title && x.album);
    post({ type: 'found', id: c.id || '', found });
  };

  // A row's length: the last thing in it that looks like one. A song can be called "10:35", and was taken for that long.
  const timeIn = (r) => [...r.querySelectorAll('div, span')].map((x) => (x.childElementCount || x.closest('a') ? '' : x.textContent.trim())).filter((x) => /^\d{1,2}:\d{2}$/.test(x)).pop() || '';

  // ---------- the heart: Spotify's own "Add to playlist" list for a song ----------
  // Its tick opens a list of Liked Songs and your playlists, ticked where the song is. telnes reads it and
  // shows it; a click there ticks or unticks the same box here and presses Done. For the song playing the
  // tick is the now-playing widget's, and a heart that isn't a tick yet saves the song in Liked Songs first,
  // as Spotify's own does. For another song (album + track asked) it is the tick on that song's row on its
  // album page: nothing starts to play, and a row that isn't ticked is never pressed just to look (that
  // would save the song): the answer is then `bare`, with only Liked Songs, and `like` saves it.
  const sheet = () => $('#curation-sheet-list');
  const sheetRows = () => [...(sheet() ? sheet().querySelectorAll('button[role="menuitemcheckbox"]') : [])]
    .map((b) => {
      const img = b.querySelector('img');
      return { b, name: (b.innerText || '').trim().split('\n')[0].slice(0, 150), on: b.getAttribute('aria-checked') === 'true', art: img && img.src ? String(img.src).slice(0, 400) : '' };
    })
    .filter((r) => r.name);
  const closeSheet = () => {
    const t = document.activeElement || document.body;
    [document, t].forEach((x) => x.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true })));
  };
  const until = async (ok, ms) => { for (let t = 0; t < ms && !ok(); t += 100) await wait(100); return ok(); };
  const hover = (el) => {
    ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove'].forEach((t) => {
      try { el.dispatchEvent(new (t.startsWith('pointer') ? PointerEvent : MouseEvent)(t, { bubbles: true, composed: true, view: window })); } catch (err) { /* (a row that can't be hovered is read as it is) */ }
    });
  };
  // `quiet` (Settings: "Also add to Spotify's Liked Songs" is off): a song in none of the lists is never
  // pressed just to look, and one pressed to reach the list (sheetAuto) is taken out of Liked Songs again.
  // `peek` presses it anyway, to read the playlists' names once, and takes it back. sheetTick is that song's
  // own tick (null once another song plays).
  let sheetWhy = '', sheetBare = null, sheetAuto = false, sheetTick = () => null;
  const nowKey = () => {
    const w = nowPlaying(), t = w && w.querySelector('[data-testid="context-item-info-title"], [data-testid="context-item-link"], a[href*="/track/"]');
    return t ? (t.textContent || '').trim() : '';
  };
  const isTicked = (b) => !!b && b.getAttribute('aria-checked') === 'true';
  const openNowSheet = async (c) => {
    let b = likeButton();
    if (!b) return false;
    const key = nowKey();
    sheetTick = () => (nowKey() === key ? likeButton() : null);
    if (b.getAttribute('aria-checked') !== 'true') {
      if (c.quiet && !c.peek && !c.name) { sheetBare = { tick: b }; return true; }
      sheetAuto = true;
      b.click();
      if (!await until(() => { const x = likeButton(); return x && x.getAttribute('aria-checked') === 'true'; }, 3000)) return false;
      await wait(400);
      b = c.quiet ? sheetTick() : likeButton();
      if (!b) return false;
    }
    b.click();
    return until(() => sheetRows().length > 0, 3000);
  };
  // The tick on the song's row on its album page (null in sheetBare's place: a ticked row opened its list).
  const openRowSheet = async (c, still) => {
    if (otherDevice()) { sheetWhy = 'elsewhere'; return false; }
    const found = await albumRow(c, still);
    if (!found) return false; // (another ask came after)
    if (!found.hit) { sheetWhy = 'notFound'; return false; }
    const row = found.hit.r;
    hover(row);
    await wait(150);
    const tick = [...row.querySelectorAll('button[aria-checked]')].find((x) => !x.getAttribute('role'));
    if (!tick) { sheetWhy = 'noMenu'; return false; }
    const ticked = isTicked(tick);
    if (!ticked && !(c.quiet && (c.peek || c.name))) { sheetBare = { tick }; return true; }
    if (!still() || otherDevice()) { sheetWhy = 'elsewhere'; return false; }
    if (!ticked) {
      sheetTick = () => tick;
      sheetAuto = true;
      tick.click();
      if (!await until(() => isTicked(tick), 3000)) return false;
      await wait(400);
    }
    tick.click();
    return until(() => sheetRows().length > 0, 3000);
  };
  const openSheet = async (c, still) => {
    sheetWhy = ''; sheetBare = null; sheetAuto = false; sheetTick = () => null;
    if (sheet()) { closeSheet(); await until(() => !sheet(), 1500); }
    return c.album ? openRowSheet(c, still) : openNowSheet(c);
  };
  // Presses the list's Done; true once the list is gone.
  const sheetDone = async () => {
    const form = sheet() && sheet().closest('form');
    const done = form && [...form.querySelectorAll('button')].find((b) => !b.getAttribute('role') && b.getAttribute('data-testid') !== 'expand-button' && !/^cancel$/i.test((b.innerText || '').trim()));
    if (done) done.click(); else if (form && form.requestSubmit) form.requestSubmit();
    return until(() => !sheet(), 3000);
  };
  // Unticks every row but `keep`. (Only for a song that was in none of them before telnes pressed its tick.)
  const untickOthers = async (keep) => {
    for (const name of sheetRows().filter((r) => r.on && r.name !== keep).map((r) => r.name)) {
      const r = sheetRows().find((x) => x.name === name);
      if (r && r.on) { r.b.click(); await wait(200); }
    }
    return !sheetRows().some((r) => r.on && r.name !== keep);
  };
  // Takes the song telnes had to save out of Liked Songs again; false when it's still there.
  const takeBack = async () => {
    for (let go = 0; go < 2; go++) {
      if (!sheet()) {
        const b = sheetTick();
        if (!b) return false;
        if (!isTicked(b)) return true;
        b.click();
        if (!await until(() => sheetRows().length > 0, 3000)) continue;
      }
      await untickOthers('');
      if (!await sheetDone()) { closeSheet(); await until(() => !sheet(), 1500); }
      if (await until(() => { const b = sheetTick(); return !!b && !isTicked(b); }, 3000)) return true;
    }
    return false;
  };
  // One at a time: a newer ask waits until the one before has taken its song back.
  let savedTurn = 0, savedChain = Promise.resolve();
  const savedIn = (c) => {
    const turn = ++savedTurn, still = () => turn === savedTurn;
    const run = savedChain.then(() => (still() ? savedInNow(c, still) : null));
    savedChain = run.catch(() => {});
    return run;
  };
  const savedInNow = async (c, still) => {
    const rid = c.rid || '';
    const answer = (ok, extra) => { if (still()) post({ type: 'savedIn', rid, ok, lists: sheetRows().map((r) => ({ name: r.name, on: r.on, art: r.art })), ...extra }); };
    if (!await openSheet(c, still)) {
      if (c.quiet && sheetAuto) { const why = sheetWhy, back = await takeBack(); answer(false, { why, stillLiked: !back }); return; }
      if (still()) { answer(false, { why: sheetWhy }); closeSheet(); }
      return;
    }
    if (sheetBare) {
      // The song isn't in anything yet: only Liked Songs can be asked, by pressing the row's own tick.
      const tick = sheetBare.tick;
      if (c.like && still() && !otherDevice()) {
        tick.click();
        if (await until(() => tick.getAttribute('aria-checked') === 'true', 3000)) { post({ type: 'savedIn', rid, ok: true, changed: { name: 'Liked Songs', on: true }, lists: [] }); return; }
        answer(false, { why: 'notFound' });
        return;
      }
      if (still()) post({ type: 'savedIn', rid, ok: true, bare: true, lists: [{ name: 'Liked Songs', on: false, art: '' }] });
      return;
    }
    const name = typeof c.name === 'string' ? c.name : '';
    if (c.quiet && sheetAuto) { await savedQuietly(c, name, answer); return; }
    if (!name) { answer(true); closeSheet(); return; }
    const row = sheetRows().find((r) => r.name === name);
    if (!row) { answer(false, { why: 'notFound' }); closeSheet(); return; }
    if (row.on !== !!c.on) {
      row.b.click();
      await wait(300);
      if (!await sheetDone()) { answer(false); closeSheet(); return; }
      if (still()) post({ type: 'savedIn', rid, ok: true, changed: { name, on: !!c.on } });
      return;
    }
    answer(true);
    closeSheet();
  };
  // The list is open only because telnes saved the song in Liked Songs a moment ago: the playlist asked for
  // is ticked and Liked Songs unticked in the same go.
  const savedQuietly = async (c, name, answer) => {
    const lists = sheetRows().map((r) => ({ name: r.name, on: false, art: r.art }));
    const row = name ? sheetRows().find((r) => r.name === name) : null;
    if (!row || !c.on) {
      const back = await takeBack();
      if (!name) answer(true, { lists, stillLiked: !back });
      else if (!row) answer(false, { why: 'notFound', stillLiked: !back });
      else answer(true, { changed: { name, on: false }, stillLiked: !back });
      return;
    }
    // (Liked Songs itself was asked for: it's there now.)
    if (row.on) { answer(true, { changed: { name, on: true }, lists: [] }); closeSheet(); return; }
    row.b.click();
    await wait(300);
    const alone = await untickOthers(name);
    const took = sheetRows().some((r) => r.name === name && r.on);
    if (took && await sheetDone()) { answer(true, { changed: { name, on: true }, lists: [], stillLiked: !alone }); return; }
    closeSheet();
    await until(() => !sheet(), 1500);
    answer(false, { lists: [], stillLiked: !await takeBack() });
  };

  // ---------- linking playlists without the Web API (2026-12-10; the Web API needs Premium) ----------
  // The person's playlists from the library beside the page; a playlist's songs from its page, scrolled to
  // the end (Spotify shows only the rows in view); a song added from its row's "More options" → "Add to
  // playlist" (in the search that found it, else on its album page), taken away from its row on the playlist's page ("Remove from this
  // playlist"). One ask at a time; names, ids, lengths and covers go back, nothing else.
  const idIn = (a, kind) => (a ? ((a.getAttribute('href') || '').match(new RegExp(kind + '/([A-Za-z0-9]{22})')) || [])[1] || '' : '');
  const go = async (path, ready, still) => {
    if (location.pathname !== path) {
      history.pushState({}, '', path);
      dispatchEvent(new PopStateEvent('popstate', { state: {} }));
      await wait(900);
    }
    for (let i = 0; i < 48 && still(); i++) { if (location.pathname === path && ready()) return true; await wait(250); }
    return false;
  };
  const rowSong = (r) => {
    const t = r.querySelector('a[href*="/track/"]'), al = r.querySelector('a[href*="/album/"]');
    const time = timeIn(r);
    const [m, sec] = time.split(':').map(Number);
    return {
      id: idIn(t, 'track'), title: t ? t.textContent.slice(0, 300) : '',
      artist: [...r.querySelectorAll('a[href*="/artist/"]')].map((a) => a.textContent).slice(0, 6).join(', '),
      album: al ? al.textContent.slice(0, 300) : '', albumId: idIn(al, 'album'), dur: time ? m * 60 + sec : 0, art: coverIn(r),
    };
  };
  // The cover in a row ('' while Spotify hasn't put it there yet).
  const coverIn = (r) => ([...r.querySelectorAll('img')].map((i) => i.currentSrc || i.src || '').find((u) => /^https:\/\/((i|mosaic)\.scdn\.co|[a-z0-9-]+\.spotifycdn\.com)\//.test(u)) || '').slice(0, 400);
  const scrollerOf = (el) => { for (let x = el; x; x = x.parentElement) { const s = getComputedStyle(x); if (/(auto|scroll)/.test(s.overflowY) && x.scrollHeight > x.clientHeight + 4) return x; } return null; };
  const escape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
  const menuItem = (re) => { const menu = document.querySelector('#context-menu'); return menu && [...menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"], button')].find((x) => re.test((x.innerText || x.textContent || '').trim().split('\n')[0].trim())); };
  // The playlists in the library beside the page. Each row's name carries the playlist's id in its own id
  // ("listrow-title-spotify:playlist:..."); the rows were links before 2026-12.
  const libraryRows = () => {
    const found = [...document.querySelectorAll('[id^="listrow-title-spotify:playlist:"]')].map((t) => ({ el: t, id: t.id.slice(-22), name: t.textContent }));
    for (const a of document.querySelectorAll('a[href^="/playlist/"]')) {
      // (Not the one named beside what's playing, in the queue's panel: a song's radio isn't a playlist of theirs.)
      if (a.closest('aside[aria-label*="Queue" i], aside[aria-label*="playing" i], [data-testid="now-playing-bar"]')) continue;
      if (a.closest('nav, aside, [aria-label*="Library" i]')) found.push({ el: a, id: idIn(a, 'playlist'), name: a.getAttribute('aria-label') || a.innerText || '' });
    }
    return found.map((x) => ({ id: x.id, name: x.name.trim().split('\n')[0].slice(0, 150), row: x.el.closest('[role="row"], li, [role="listitem"]') || x.el.closest('[aria-labelledby]') || x.el }))
      .filter((x) => /^[A-Za-z0-9]{22}$/.test(x.id) && x.name);
  };
  // The library folded up shows covers without names: it's opened to be read, and folded up again after.
  const libraryButton = (re) => [...document.querySelectorAll('nav button[aria-label], aside button[aria-label]')].find((b) => re.test(b.getAttribute('aria-label').trim()));
  let plTurn = 0;
  const plLists = async (rid) => {
    await until(() => document.querySelector('nav [role="row"], nav a[href^="/playlist/"]'), 10000);
    await until(() => libraryRows().length > 0, 1500);
    const folded = !libraryRows().length && libraryButton(/^(open|expand) your library$/i);
    if (folded) folded.click();
    try { await readLibrary(rid); } finally { const fold = folded && libraryButton(/^collapse your library$/i); if (fold) fold.click(); }
  };
  const readLibrary = async (rid) => {
    if (!await until(() => libraryRows().length > 0, 5000)) { post({ type: 'plLists', rid, ok: false, lists: [], why: 'notFound' }); return; } // (not there yet, or no playlists)
    const seen = new Map();
    const first = libraryRows()[0], box = first && scrollerOf(first.row);
    for (let round = 0, still = 0; round < 60 && still < 3; round++) {
      const before = seen.size;
      // (Covers come a moment after their rows; a playlist without one isn't waited for long.)
      await until(() => libraryRows().every((x) => coverIn(x.row)), 300);
      for (const x of libraryRows()) if (!(seen.get(x.id) || {}).art) seen.set(x.id, { id: x.id, name: x.name, art: coverIn(x.row) });
      still = seen.size === before ? still + 1 : 0;
      if (!box) break;
      box.scrollTop += box.clientHeight * 0.8;
      await wait(250);
    }
    if (box) box.scrollTop = 0;
    post({ type: 'plLists', rid, ok: true, lists: [...seen.values()].slice(0, 500) });
  };
  const plRead = async (c) => {
    // (The DJ: no songs, and opening its page starts it. Only a click opens it: playDj, openPlaylist.)
    if (c.playlist.startsWith('37i9dQZF1EYkqdzj')) { post({ type: 'plRead', rid: c.rid, ok: false, why: 'notFound', songs: [] }); return; }
    const turn = ++plTurn, path = '/playlist/' + c.playlist, still = () => turn === plTurn;
    const no = (why) => post({ type: 'plRead', rid: c.rid, ok: false, why, songs: [] });
    const rows = () => listRows(c.playlist); // (only this playlist's: the page before stays a while)
    // (An empty playlist has its row of buttons, but no Play among them and no songs' table, for 3 s.)
    let bareSince = 0;
    const bare = () => {
      const s = listSection(c.playlist), bar = s && s.querySelector('[data-testid="action-bar-row"]');
      if (!bar || bar.querySelector('[data-testid="play-button"]') || s.querySelector('[data-testid="playlist-tracklist"]')) { bareSince = 0; return false; }
      bareSince = bareSince || performance.now();
      return performance.now() - bareSince > 3000;
    };
    const onIt = () => rows().length > 0 || bare();
    if (!await go(path, onIt, still)) return no(still() ? 'notFound' : 'replaced');
    await wait(600);
    const songs = new Map(), seen = new Set(), named = new Map(), PATIENCE = 20000, MOST = 5000;
    // The page says how many rows the whole list has. Half a list is never handed on as the whole one: the songs missing
    // from it would look taken out of the playlist (2026-12-24: 75 of 489 came, as the page was slow to get the rest).
    let long = false; // (more rows than are read: told, as with files of the person's own among them fewer songs come)
    const length = () => {
      const s = listSection(c.playlist), t = s && s.querySelector('[data-testid="playlist-tracklist"][aria-rowcount]');
      const n = t ? Number(t.getAttribute('aria-rowcount')) - 1 || 0 : 0;
      if (n > MOST) long = true;
      return Math.min(MOST, n);
    };
    const missing = () => { for (let at = 2, n = length(); at < n + 2; at++) if (!seen.has(at)) return at; return 0; };
    // Where to scroll: on to a row nothing is known of yet, and only then back to those that showed a name and no song.
    // (Waiting at each of them made a list with many files of the person's own take longer than a reading may.)
    const next = () => { for (let at = 2, n = length(); at < n + 2; at++) if (!seen.has(at) && !named.has(at)) return at; return missing(); };
    const box = rows()[0] && scrollerOf(rows()[0]);
    let top = box ? box.scrollTop = 0 : 0, moved = performance.now(), high = 0, start = 0;
    for (let round = 0, same = 0; round < 1000 && songs.size < MOST; round++) {
      const said = length();
      if (said ? performance.now() - moved > PATIENCE : same >= 4) break;
      // (A song of it being started moves the same list: the reading goes on from its own place after.)
      while (listBusy && still()) { await wait(200); moved = performance.now(); }
      if (!still()) return no('replaced');
      if (location.pathname !== path) return no('moved');
      if (box && Math.abs(box.scrollTop - top) > 2) { box.scrollTop = top; await wait(300); }
      const before = songs.size;
      for (const r of rows()) {
        const at = Number((r.closest('[aria-rowindex]') || r).getAttribute('aria-rowindex')) || 0;
        const s = rowSong(r);
        if (s.id && s.title) songs.set(at || s.id, s);
        // (A row without a song may still be filled in. One that has a name but after 3 s no song is a file of the person's
        // own or a podcast; one that stays blank was never read.)
        if (!at || seen.has(at)) continue;
        if (s.id && s.title) { seen.add(at); moved = performance.now(); }
        else if (/\p{L}/u.test(r.textContent || '')) {
          if (!named.has(at)) { named.set(at, performance.now()); moved = performance.now(); }
          else if (performance.now() - named.get(at) > 3000) { seen.add(at); moved = performance.now(); }
        }
      }
      same = songs.size === before ? same + 1 : 0;
      if (said ? !missing() : !box) break;
      if (!box) { await wait(300); continue; }
      // (The first ones go ahead at once: a long playlist takes a while.)
      if (!round && songs.size) post({ type: 'plRead', rid: c.rid, ok: true, part: true, songs: [...songs.values()] });
      // (On to the next row to be looked at; the page draws some more after it. While it's loading there may be no row.)
      const first = rows()[0];
      if (first && rowPlace(first)) {
        high = first.getBoundingClientRect().height || 56;
        start = first.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - rowPlace(first) * high;
      }
      box.scrollTop = said && high ? Math.max(0, start + next() * high) : top + box.clientHeight * 0.7;
      top = box.scrollTop;
      await wait(300);
    }
    if (box) box.scrollTop = 0;
    if (!still()) return no('replaced');
    if (missing() && songs.size < MOST) return no('slow');
    post({ type: 'plRead', rid: c.rid, ok: true, ...(long ? { long } : {}), nameless: Math.max(0, seen.size - songs.size), name: (document.querySelector('main h1') || {}).textContent || '', songs: [...songs.entries()].sort((a, b) => (a[0] > 0 && b[0] > 0 ? a[0] - b[0] : 0)).map(([, s]) => s) });
  };
  // The row of this very track on a page of Spotify's, as soon as it's there (and still the same a moment later: the
  // page before stays a while, and its rows go).
  const trackRow = async (path, track, ms, still) => {
    if (location.pathname !== path) {
      history.pushState({}, '', path);
      dispatchEvent(new PopStateEvent('popstate', { state: {} }));
    }
    const find = () => (location.pathname === path && [...document.querySelectorAll('[data-testid="tracklist-row"]')].find((r) => idIn(r.querySelector('a[href*="/track/"]'), 'track') === track)) || null;
    for (let t = 0, had = null; t < ms && still(); t += 80) {
      const row = find();
      if (row && row === had) return row;
      had = row;
      await wait(80);
    }
    return null;
  };
  // `sure` in the answer: Spotify showed that the song got in (its tick came on, or "Added to ..." appeared).
  const plChange = async (c) => {
    const turn = ++plTurn, still = () => turn === plTurn;
    const reply = (ok, why, sure) => { if (still()) post({ type: 'plChange', rid: c.rid, ok, why: why || '', sure: !!sure }); };
    let row = null, itself = true;
    if (c.on) {
      // (Tried 2026-12-24: the search it was found by has the row back in 0.15 s, an album's page takes 0.4 s, and
      // some albums don't have it. Another version of the song on its album is no proof that this one is in.)
      if (c.q) row = await trackRow('/search/' + encodeURIComponent(c.q) + '/tracks', c.track, 3000, still);
      if (!row && still()) row = await trackRow('/album/' + c.album, c.track, 4000, still);
      if (!row && still()) {
        const found = await albumRow({ album: c.album, track: c.track, title: c.title }, still);
        row = found && found.hit && found.hit.r;
        itself = !!row && found.hit.id === c.track;
      }
    } else {
      // On the playlist's own page (its name checked), the song's row, scrolled into view.
      const rows = () => [...document.querySelectorAll('[data-testid="tracklist-row"]')];
      if (!await go('/playlist/' + c.playlist, () => rows().length > 0, still)) return reply(false, 'notFound');
      const h1 = document.querySelector('main h1');
      if (!h1 || h1.textContent.trim() !== c.name) return reply(false, 'notFound');
      const box = scrollerOf(rows()[0]);
      for (let i = 0; i < 400 && still() && !row; i++) {
        row = rows().find((r) => idIn(r.querySelector('a[href*="/track/"]'), 'track') === c.track) || null;
        if (row || !box) break;
        const top = box.scrollTop;
        box.scrollTop += box.clientHeight * 0.7;
        await wait(300);
        if (box.scrollTop === top) break;
      }
    }
    if (!still()) return;
    if (!row) return reply(false, 'notFound');
    row.scrollIntoView({ block: 'center' });
    hover(row);
    await wait(150);
    const more = row.querySelector('[data-testid="more-button"]');
    if (!more) return reply(false, 'noMenu');
    more.click();
    if (!c.on) {
      if (!await until(() => !!menuItem(/^remove from this playlist$/i), 2500)) { escape(); return reply(false, 'noMenu'); }
      const it = menuItem(/^remove from this playlist$/i);
      (it.querySelector('button') || it).click();
      return reply(true);
    }
    if (!await until(() => !!menuItem(/^add to playlist$/i), 2500)) { escape(); return reply(false, 'noMenu'); }
    const add = menuItem(/^add to playlist$/i);
    hover(add); (add.querySelector('button') || add).click();
    // (The playlists open as a second menu, with a search box: the name is typed there when it isn't in view.)
    const pick = () => [...document.querySelectorAll('#context-menu [role="menuitem"], [data-tippy-root] [role="menuitem"]')].find((x) => (x.innerText || '').trim().split('\n')[0].trim() === c.name);
    if (!await until(() => !!pick(), 2500)) {
      const box = document.querySelector('#context-menu input, [data-tippy-root] input');
      if (box) {
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        set.call(box, c.name); box.dispatchEvent(new Event('input', { bubbles: true }));
      }
      if (!await until(() => !!pick(), 2500)) { escape(); escape(); return reply(false, 'notFound'); }
    }
    const p = pick();
    const tick = () => isTicked([...row.querySelectorAll('button[aria-checked]')].find((x) => !x.getAttribute('role')));
    const notes = () => [...document.querySelectorAll('[class*="notistack-SnackbarContainer"]')].filter((x) => x.textContent.includes(c.name)).length;
    const ticked = tick(), noted = notes();
    (p.querySelector('button') || p).click();
    // (Neither comes for a song that was in a list already while the last note is still showing: 1.2 s, then on.)
    const sure = await until(() => (!ticked && tick()) || notes() > noted, 1200);
    reply(true, '', sure && itself);
  };

  const still = telnesStill(document);
  window.chrome.webview.addEventListener('message', (e) => {
    const c = e.data;
    if (c && c.cmd === 'shown') { still.shown(c.value === 1); return; }
    // (The sleep timer is set even while Spotify plays on another device: here nothing is pressed.)
    if (c && c.cmd === 'sleep') { sleeper.set(c.id, c.value); return; }
    if (c && ASKED.includes(c.cmd)) { sleeper.asked(); askedAgain(); }
    if (c && c.cmd === 'volume') sleeper.userVolume(c.value);
    if (c && c.cmd === 'playDrop') { dropStart(); return; }
    if (c && c.cmd === 'jump') playTurn++;
    // Home: a playlist of the person's is opened on this page (only its page; nothing is played).
    if (c && c.cmd === 'openPlaylist' && /^[A-Za-z0-9]{22}$/.test(c.playlist || '')) { go('/playlist/' + c.playlist, () => true, () => true).catch(() => {}); return; }
    if (c && c.cmd === 'plLists') { plLists(String(c.rid || '').slice(0, 40)).catch(() => post({ type: 'plLists', rid: c.rid, ok: false, lists: [] })); return; }
    if (c && c.cmd === 'plRead' && /^[A-Za-z0-9]{22}$/.test(c.playlist || '')) {
      plRead({ playlist: c.playlist, rid: String(c.rid || '').slice(0, 40) }).catch(() => post({ type: 'plRead', rid: c.rid, ok: false, why: 'failed', songs: [] }));
      return;
    }
    if (c && c.cmd === 'plChange' && /^[A-Za-z0-9]{22}$/.test(c.playlist || '') && /^[A-Za-z0-9]{22}$/.test(c.track || '') && typeof c.name === 'string' && c.name) {
      if (c.on && !/^[A-Za-z0-9]{22}$/.test(c.album || '')) { post({ type: 'plChange', rid: c.rid, ok: false, why: 'notFound' }); return; }
      plChange({ playlist: c.playlist, track: c.track, album: c.album || '', title: String(c.title || '').slice(0, 300), q: typeof c.q === 'string' ? c.q.trim().slice(0, 200) : '', name: c.name.slice(0, 150), on: !!c.on, rid: String(c.rid || '').slice(0, 40) })
        .catch(() => { escape(); post({ type: 'plChange', rid: c.rid, ok: false, why: 'failed' }); });
      return;
    }
    if (c && c.cmd === 'savedIn') {
      const ask = { name: typeof c.name === 'string' ? c.name : '', on: !!c.on, like: !!c.like, quiet: !!c.quiet, peek: !!c.peek, rid: String(c.rid || '').slice(0, 40) };
      if (c.album !== undefined && c.album !== '') {
        if (!/^[A-Za-z0-9]{22}$/.test(c.album)) { post({ type: 'savedIn', rid: ask.rid, ok: false, lists: [], why: 'notFound' }); return; }
        ask.album = c.album; ask.track = /^[A-Za-z0-9]{22}$/.test(c.track || '') ? c.track : ''; ask.title = String(c.title || '').slice(0, 300);
      }
      savedIn(ask).catch(() => { post({ type: 'savedIn', rid: ask.rid, ok: false, lists: [] }); closeSheet(); });
      return;
    }
    if (c && c.cmd === 'findTrack' && typeof c.q === 'string' && c.q.trim()) {
      if (/^sf\d/.test(c.id || '')) playFinds++; // (a song clicked: app.js, spotifyFirst)
      findTrack({ q: c.q.trim().slice(0, 200), id: String(c.id || '').slice(0, 40) }).catch(() => post({ type: 'found', id: c.id || '', found: [] }));
      return;
    }
    const place = (i, id) => Number.isInteger(i) && i > 0 && typeof id === 'string';
    if (c && (c.cmd === 'unqueue' || c.cmd === 'moveQueued') && place(c.index, c.id) && (c.cmd === 'unqueue' || place(c.at, c.atId)) && queueChain.length < 20) {
      queueChain.push(c);
      runQueue();
      return;
    }
    if (c && c.cmd === 'queueTrack' && /^[A-Za-z0-9]{22}$/.test(c.album || '') && queueChain.length < 20) {
      queueChain.push({ album: c.album, track: String(c.track || ''), title: String(c.title || ''), id: String(c.id || '').slice(0, 40) });
      runQueue();
      return;
    }
    if (c && c.cmd === 'playTrack' && /^[A-Za-z0-9]{22}$/.test(c.album || '')) {
      playTrack({ ...c, radio: c.radio === true, list: /^[A-Za-z0-9]{22}$/.test(c.list || '') ? c.list : '' }).catch((err) => post({ type: 'played', ok: false, why: 'notStarted', track: '', name: err.name }));
      return;
    }
    if (c && c.cmd === 'playDj' && /^37i9dQZF1EYkqdzj[A-Za-z0-9]{6}$/.test(c.playlist || '')) {
      playDj({ playlist: c.playlist }).catch(() => post({ type: 'played', list: c.playlist, ok: false, why: 'notStarted', track: '' }));
      return;
    }
    if (c && c.cmd === 'playList' && /^[A-Za-z0-9]{22}$/.test(c.playlist || '') && /^[A-Za-z0-9]{22}$/.test(c.track || '')) {
      playList({ playlist: c.playlist, track: c.track, at: Math.max(0, Math.floor(Number(c.at) || 0)), shuffle: c.shuffle, quick: c.quick === true })
        .catch(() => post({ type: 'played', list: c.playlist, ok: false, why: 'notStarted', track: '' }));
      return;
    }
    const run = c && commands[c.cmd];
    if (!run || playsElsewhere()) return;
    try { run(c); } catch (err) { post({ type: 'error', cmd: c.cmd, name: err.name }); }
    setTimeout(sendState, 150);
  });

  setInterval(sendState, 500);
  setInterval(hush, 100);
  setInterval(sendQueue, 1000);
  setInterval(watchStuck, 1000);
})();
