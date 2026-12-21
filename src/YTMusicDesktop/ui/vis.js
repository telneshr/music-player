'use strict';

// Visualizers: the six small bars around the app, the Visualizer tab (which can also fill the screen,
// or sit behind the lyrics there), and the cover's spot for songs that only have a video. The page
// reports how loud each frequency band is; that's drawn and forgotten, and nothing is sent while
// nothing shows it.
const Vis = (() => {
  const BANDS = 32, TAB_FPS = 30, SMALL_FPS = 15;
  // Six bars from the bands, bass to treble, shown with the bass in the middle.
  const GROUPS = [[0, 2], [3, 6], [7, 11], [12, 17], [18, 24], [25, 31]];
  const ORDER = [4, 2, 0, 1, 3, 5];
  // The page's readings jump from one instant to the next, far more than the levels Wallpaper Engine
  // hands the wallpaper, so they're averaged first: each frame keeps this much of what came before.
  const SETTLE = 0.8;
  // From the wallpaper, made gentler. Loudness is followed in the log domain, like the ear: a rise, a
  // fall, and per band a ceiling that sinks slowly and a floor that rises slowly. Each band then moves
  // over its own range, in loud and quiet parts alike.
  const LEVEL = { rise: 0.5, fall: 0.2, ceilSink: 0.25, floorRise: 0.4, minRange: 2.2, head: 0.3, gamma: 1.2 };

  const tracker = (n) => ({ value: new Float32Array(n), env: new Float32Array(n).fill(-9), hi: new Float32Array(n).fill(-9), lo: new Float32Array(n).fill(-12) });
  const bands = tracker(BANDS), bars = tracker(GROUPS.length);
  const settled = new Float32Array(BANDS);
  const shownBars = new Array(GROUPS.length).fill(0);

  function follow(t, i, amount, dt) {
    const x = Math.log(1e-5 + amount), frames = dt * 30;
    const speed = 1 - Math.pow(1 - (x > t.env[i] ? LEVEL.rise : LEVEL.fall), frames);
    const e = t.env[i] += (x - t.env[i]) * speed;
    const h = t.hi[i] = Math.max(e, t.hi[i] - LEVEL.ceilSink * dt);
    const l = t.lo[i] = Math.min(e, t.lo[i] + LEVEL.floorRise * dt);
    const top = h + LEVEL.head, range = Math.max(top - l, LEVEL.minRange);
    t.value[i] = Math.pow(Math.min(1, Math.max(0, 1 - (top - e) / range)), LEVEL.gamma);
  }

  // ---------- the six bars' levels ----------
  // The page measures six bands, bass to treble, over all of the time since its last reading. A bar
  // then moves the way someone listening would expect. While its part of the sound holds steady it
  // rests low. It jumps when that part gets louder (a beat, an instrument coming in) and sinks when
  // it gets quieter. All six are smaller in a song's quiet parts, and flat in silence.
  const BAR = {
    fall: 0.18, // how much of the way down a level goes in a thirtieth of a second (up is at once)
    usualUp: 1.5, usualDown: 0.7, usualAtFirst: 0.3, learnS: 2, // seconds for "the usual level" to follow; quicker just after silence
    firstJump: 0.7, // the first sound after silence counts as this much louder than usual
    over: 1.2, catchUp: 4, // a level this far above the usual one pulls it up faster, so a loud part after a quiet one keeps its bounce
    rest: 0.35, up: 0.9, down: 1, // the height at the usual level, and how far louder and quieter move it
    quietRange: 3.2, peakSink: 0.025, low: 0.3, // this far under the song's loudest, the bars are down to `low` of their size
    silence: -11.3, silenceOver: 0.8,
    together: 0.18, // each bar takes this much of all six's movement, so they read as one thing
  };
  const six = { env: new Float64Array(6), usual: new Float64Array(6), value: new Float64Array(6), on: false, mute: 0, started: false, loud: 0, peak: -99, since: 0, song: null };

  function followSix(s, dt) {
    const frames = dt * 30, x = [];
    let total = 0;
    for (let g = 0; g < 6; g++) { const a = s[g] / 100000; total += a * a; x.push(Math.log(1e-5 + a)); }
    const all = Math.log(1e-5 + Math.sqrt(total));
    // A new song is judged by its own loudness.
    if (six.song !== state.id) { six.song = state.id; six.peak = -99; }
    if (!six.started) { six.started = true; six.env.set(x); six.usual.set(x); six.loud = all; }
    const sounding = all > BAR.silence + BAR.silenceOver;
    if (sounding && !six.since) for (let g = 0; g < 6; g++) six.usual[g] = Math.max(six.usual[g], x[g] - BAR.firstJump);
    six.since = sounding ? six.since + dt : 0;
    const usualUp = BAR.usualAtFirst + (BAR.usualUp - BAR.usualAtFirst) * Math.min(1, six.since / BAR.learnS);
    six.loud += (all - six.loud) * (1 - Math.pow(1 - (all > six.loud ? 0.35 : 0.08), frames));
    six.peak = Math.max(six.loud, six.peak - BAR.peakSink * dt);
    const size = BAR.low + (1 - BAR.low) * Math.min(1, Math.max(0, 1 - (six.peak - six.loud) / BAR.quietRange));
    let mean = 0;
    for (let g = 0; g < 6; g++) {
      const e = six.env[g] = x[g] > six.env[g] ? x[g] : six.env[g] + (x[g] - six.env[g]) * (1 - Math.pow(1 - BAR.fall, frames));
      const u = six.usual[g] += (e - six.usual[g]) * (1 - Math.exp(-dt / (e > six.usual[g] ? usualUp / (1 + Math.max(0, e - six.usual[g] - BAR.over) * BAR.catchUp) : BAR.usualDown)));
      const d = e - u;
      const v = d >= 0 ? BAR.rest + (1 - BAR.rest) * (1 - Math.exp(-d / BAR.up)) : BAR.rest * Math.exp(d / BAR.down);
      six.value[g] = v * size * Math.min(1, Math.max(0, (e - BAR.silence) / BAR.silenceOver));
      mean += six.value[g] / 6;
    }
    for (let g = 0; g < 6; g++) six.value[g] += (mean - six.value[g]) * BAR.together;
  }

  // ---------- the styles, and the two places they're drawn ----------
  const STYLES = { blob: 'Blob', sphere: 'Sphere', bars: 'Bars' };
  const SAYS = {
    blob: 'A soft shape moving with the music', sphere: 'A ball of glowing dots that swells with the music', bars: 'Bars moving with the music',
  };

  // Each place has a canvas for the blob (WebGL) and one for the rest. The cover's spot is only made
  // once a song needs it.
  function place(blobId, shapesId) {
    const p = { blobCanvas: $(blobId), shapesCanvas: $(shapesId), sphereCanvas: null, blob: null, sphere: null, shapes: null, drawn: '', on: false };
    p.ready = () => {
      if (!p.shapes) {
        // (The sphere's canvas is made here, beside the other two and laid out like them.)
        p.sphereCanvas = p.shapesCanvas.cloneNode(false);
        p.sphereCanvas.removeAttribute('id');
        p.sphereCanvas.hidden = true;
        p.shapesCanvas.after(p.sphereCanvas);
        p.blob = VisBlob.create(p.blobCanvas);
        p.sphere = VisSphere.create(p.sphereCanvas);
        p.shapes = VisShapes.create(p.shapesCanvas);
        if (colours) { p.blob.setColours(colours); p.sphere.setColours(colours); }
      }
      return p;
    };
    return p;
  }
  // The style that's really drawn in a place: one that can't be drawn there gives way to the next.
  const drawnIn = (p) => (style === 'blob' && p.blob.available ? 'blob' : style !== 'bars' && p.sphere.available ? 'sphere' : 'bars');
  let colours = null;
  const tab = place('blobCanvas', 'visCanvas').ready();
  const spot = place('coverBlob', 'coverShapes');
  const blobUsable = tab.blob.available, sphereUsable = tab.sphere.available;
  const usable = (name) => (name === 'blob' ? blobUsable : name === 'sphere' ? sphereUsable : true);

  let style = stored('visStyle', 'blob');
  // (Ring, Line, Particles and Circle are gone: the sphere is what came in their place.)
  if (['ring', 'line', 'particles', 'circle'].includes(style)) style = 'sphere';
  if (!STYLES[style] || !usable(style)) style = ['blob', 'sphere', 'bars'].find(usable);
  let videoOn = stored('videoVis', false);
  // Where the blob or the sphere sits when full screen shows lyrics and the visualizer together.
  const PLACES = ['right', 'left', 'middle'];
  let blobPlace = stored('blobPlace', 'right');
  if (!PLACES.includes(blobPlace)) blobPlace = 'right';

  const isStill = () => !!state.art && isVideoStill(state.art);
  const tabShowing = () => current === 'playing' && (visTab === 'vis' || document.body.classList.contains('bigboth'));
  const spotShowing = () => videoOn && isStill() && current === 'playing' && !document.body.classList.contains('biglyrics');

  function choose(p) {
    const visible = p.on && document.visibilityState === 'visible', drawn = p.drawn = drawnIn(p);
    for (const [name, canvas, vis] of [['blob', p.blobCanvas, p.blob], ['sphere', p.sphereCanvas, p.sphere], ['bars', p.shapesCanvas, p.shapes]]) {
      canvas.hidden = name !== drawn;
      canvas.setAttribute('aria-label', SAYS[name]);
      vis.setPlaying(!!state.playing);
      vis.show(name === drawn && visible);
    }
  }

  function chooseStyle(name) {
    if (!STYLES[name] || !usable(name)) return;
    style = name;
    store('visStyle', name);
    markStyle();
    refresh();
  }

  // ---------- the colours: the strongest of the cover, or the accent if it has none ----------
  const colourReader = document.createElement('canvas').getContext('2d', { willReadFrequently: true });

  function hslToRgb(h, s, l) {
    const f = (n) => {
      const k = (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
      return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return [f(0), f(8), f(4)];
  }

  function accentHue() {
    colourReader.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent');
    colourReader.fillRect(0, 0, 1, 1);
    const [r, g, b] = colourReader.getImageData(0, 0, 1, 1).data;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (!d) return 45;
    const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return h * 60;
  }

  let coverAsked = '', coverHasColours = false, coverBusy = false;

  async function setCover(url) {
    coverAsked = url;
    coverBusy = true;
    const pixels = url ? await Theme.coverPixels(url) : null;
    if (coverAsked !== url) return;
    coverBusy = false;
    const found = pixels ? Theme.coverHues(pixels) : [];
    coverHasColours = found.length > 0;
    const far = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b)) >= 30;
    const picked = [];
    for (const c of found) {
      if (picked.length < 3 && c.weight >= found[0].weight * 0.1 && picked.every((p) => far(p.hue, c.hue))) picked.push(c);
    }
    const first = picked[0] || { hue: accentHue(), sat: 78 };
    // Only one colour on the cover: its neighbours keep it from looking flat. Yellows only go toward
    // orange, as their other neighbour is a sickly green.
    const yellow = first.hue >= 30 && first.hue <= 100;
    const hues = [first.hue, picked[1] ? picked[1].hue : first.hue + (yellow ? -16 : 26), picked[2] ? picked[2].hue : first.hue - (yellow ? 34 : 30)].map((h) => (h + 360) % 360);
    const sat = (c) => Math.max(0.62, Math.min(0.9, (c ? c.sat : first.sat) / 100));
    colours = [
      hslToRgb(hues[0], sat(picked[0]), 0.6),
      hslToRgb(hues[1], sat(picked[1]), 0.66),
      hslToRgb(hues[2], sat(picked[2]), 0.52),
    ];
    for (const p of [tab, spot]) if (p.shapes) { p.blob.setColours(colours); p.sphere.setColours(colours); }
    for (const p of previews) p.vis.setColours(colours);
    showPreviews();
  }

  // ---------- the small bars ----------
  const small = document.getElementsByClassName('minibars');

  function fillBars(box) {
    box.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < GROUPS.length; i++) box.append(document.createElement('i'));
    return box;
  }
  all('.minibars').forEach(fillBars);

  // The levels come 15 times a second for these, so they go halfway at once and the rest of the way in
  // between. (A CSS transition did this before: it never came to rest, so the whole window was put
  // together again at every refresh of the screen, 180 times a second on a 180 Hz one.)
  const drawnBars = new Float32Array(GROUPS.length);
  let restOfWay = 0;
  function drawSmall(halfway = false) {
    clearTimeout(restOfWay);
    restOfWay = halfway ? setTimeout(drawSmall, 1000 / SMALL_FPS / 2) : 0;
    for (let i = 0; i < GROUPS.length; i++) drawnBars[i] = halfway ? (drawnBars[i] + shownBars[i]) / 2 : shownBars[i];
    for (const box of small) {
      for (let i = 0; i < GROUPS.length; i++) box.children[i].style.transform = `scaleY(${(0.2 + 0.8 * drawnBars[i]).toFixed(3)})`;
    }
  }

  // The song playing in a list shows the bars before its title.
  function markRow(row, on) {
    const title = row.querySelector('.t1');
    if (!title) return;
    const box = title.querySelector('.minibars');
    if (on && !box) title.prepend(fillBars(make('span', 'minibars')));
    else if (!on && box) box.remove();
  }

  // ---------- choosing a style in Settings: each one drawn small ----------
  // They're the real ones on a small canvas. While a song plays and Settings is open they move with it;
  // otherwise each is given a moment of made-up music and then held still, so it shows itself in action.
  const previews = [];
  let previewsOn = false, posing = 0;
  const previewsShowing = () => current === 'settings';

  function markStyle() {
    for (const p of previews) {
      p.tile.setAttribute('aria-checked', String(p.key === style));
      p.tile.tabIndex = p.key === style ? 0 : -1;
    }
  }

  // Two beats: bass that hits and fades, with the higher sounds flickering over it.
  const POSE_FRAMES = 28;
  function poseBands(n) {
    const hit = Math.exp(-(n % 13) / 3.2), b = [], levels = new Float32Array(BANDS);
    for (let i = 0; i < BANDS; i++) {
      const wave = 0.5 + 0.5 * Math.sin(i * 0.9 + n * 0.7), part = i < 7 ? hit : 0.45 * hit + 0.55 * wave;
      b.push(Math.round(100000 * (0.002 + 0.06 * Math.pow(0.88, i) * (0.15 + part))));
      levels[i] = Math.min(1, 0.2 + 0.8 * (0.45 * hit + 0.55 * wave) * (0.6 + 0.4 * Math.sin(i * 0.37 + 1)));
    }
    return { b, levels, loudness: 0.35 + 0.5 * hit };
  }

  function showPreviews() {
    const showing = previewsShowing() && document.visibilityState === 'visible';
    clearInterval(posing);
    posing = 0;
    previewsOn = showing && !!state.playing;
    for (const p of previews) { p.vis.setPlaying(showing); p.vis.show(showing); }
    if (!showing || previewsOn) return;
    let n = 0;
    posing = setInterval(() => {
      const made = poseBands(n);
      for (const p of previews) p.vis.hear(made.b, p.key === 'bars' ? made.levels : made.loudness);
      if (++n < POSE_FRAMES) return;
      clearInterval(posing);
      posing = 0;
      for (const p of previews) p.vis.show(false); // (held as it is: nothing runs after this)
    }, 33);
  }

  // ---------- levels coming in ----------
  let lastData = 0, sinking = 0, sentFps = 0, available = true, smallOn = stored('smallVis', true);

  function draw() {
    const from = six.on ? six.value : bars.value;
    for (let i = 0; i < GROUPS.length; i++) shownBars[i] = from[ORDER[i]];
    drawSmall(sentFps === SMALL_FPS);
  }

  function data(b, s) {
    const now = performance.now(), dt = Math.min(0.2, Math.max(0.01, (now - (lastData || now - 33)) / 1000));
    lastData = now;
    const keep = Math.pow(SETTLE, dt * 30);
    for (let i = 0; i < BANDS; i++) {
      settled[i] = settled[i] * keep + (b[i] / 100000) * (1 - keep);
      follow(bands, i, settled[i], dt);
    }
    GROUPS.forEach(([from, to], g) => {
      let sum = 0;
      for (let i = from; i <= to; i++) sum += settled[i];
      follow(bars, g, sum / (to - from + 1), dt);
    });
    // The six bars use the page's own six levels. While those stay at nothing although there is
    // sound, that measuring isn't working, and the bars go by the readings above as they used to.
    const have = Array.isArray(s) && s.length === 6;
    six.mute = have && s.every((v) => !v) && b.some((v) => v > 50) ? six.mute + 1 : 0;
    six.on = have && six.mute <= 60;
    if (six.on) followSix(s, dt);
    draw();
    // The big ones get the readings as they are: smoothing them first would put them behind the beat.
    const loudness = shownBars.reduce((sum, v) => sum + v, 0) / shownBars.length;
    for (const p of [tab, spot]) {
      if (!p.on || !p.shapes) continue;
      if (p.drawn === 'blob') p.blob.hear(b, loudness);
      else if (p.drawn === 'sphere') p.sphere.hear(b, loudness);
      else p.shapes.hear(b, bands.value);
    }
    if (previewsOn) for (const p of previews) p.vis.hear(b, p.key === 'bars' ? bands.value : loudness);
    const api = lyricsApi();
    if (api) api.view.setLevels(shownBars);
  }

  // Paused, or nothing to show: the bars settle, and then nothing runs at all.
  function sink() {
    if (sinking) return;
    const api = lyricsApi();
    if (api) api.view.setLevels(null);
    sinking = setInterval(() => {
      let top = 0;
      for (const t of [bands, bars, six]) for (let i = 0; i < t.value.length; i++) { t.value[i] *= 0.8; top = Math.max(top, t.value[i]); }
      draw();
      if (top < 0.01) { clearInterval(sinking); sinking = 0; }
    }, 33);
  }

  function wantedFps() {
    if (!available || document.visibilityState !== 'visible' || !state.playing) return 0;
    if (tabShowing() || spotShowing() || previewsShowing()) return TAB_FPS;
    if (!smallOn) return 0;
    return lyricBars && current === 'playing' ? TAB_FPS : SMALL_FPS;
  }

  // While an instrumental break's bars are moving in the lyrics, the levels come as often as for the
  // Visualizer tab: they're large there, and every beat shows.
  let lyricBars = false;
  function setLyricBars(on) {
    if (on === lyricBars) return;
    lyricBars = on;
    refresh();
  }

  function refresh() {
    const fps = wantedFps();
    if (fps !== sentFps) {
      sentFps = fps;
      lastData = 0;
      send('vis', fps);
    }
    if (fps && sinking) { clearInterval(sinking); sinking = 0; }
    if (!fps) sink();
    document.body.classList.toggle('videovis', videoOn && isStill());
    // The blob and the sphere can sit in a corner when full screen shows them with the lyrics.
    const placed = drawnIn(tab) !== 'bars';
    document.body.dataset.blobPlace = placed ? blobPlace : '';
    showVisCorner(); // (the lyrics keep clear of that corner)
    $('blobPlaceRow').hidden = !placed;
    tab.on = tabShowing();
    choose(tab);
    spot.on = spotShowing();
    if (spot.on || spot.shapes) choose(spot.ready());
    if ((tab.on || spot.on || previewsShowing()) && !coverHasColours && !coverBusy) setCover(state.art);
    showPreviews();
  }

  // A new song's picture: new colours, and maybe the cover's spot changes.
  function coverChanged(url) {
    setCover(url);
    refresh();
  }

  function unavailable() {
    available = false;
    $('visNote').hidden = false;
    refresh();
  }

  document.addEventListener('visibilitychange', refresh);
  document.body.classList.toggle('nosmallvis', !smallOn);
  $('smallVis').checked = smallOn;
  $('smallVis').addEventListener('change', () => {
    smallOn = $('smallVis').checked;
    store('smallVis', smallOn);
    document.body.classList.toggle('nosmallvis', !smallOn);
    refresh();
  });
  $('visStyle').replaceChildren(...Object.entries(STYLES).filter(([key]) => usable(key)).map(([key, label]) => {
    const tile = make('button', 'vistile'), view = make('canvas', 'visview');
    tile.type = 'button';
    tile.setAttribute('role', 'radio');
    view.setAttribute('aria-hidden', 'true');
    tile.append(view, make('span', 'visname', label));
    tile.title = SAYS[key];
    tile.addEventListener('click', () => chooseStyle(key));
    const vis = key === 'blob' ? VisBlob.create(view) : key === 'sphere' ? VisSphere.create(view) : VisShapes.create(view);
    if (colours) vis.setColours(colours);
    previews.push({ key, tile, vis });
    return tile;
  }));
  // Arrow keys go from one to the next, choosing it, as in any group where only one can be on.
  $('visStyle').addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    e.stopPropagation(); // (left and right would otherwise also move through the song)
    const now = previews.findIndex((p) => p.key === style), next = previews[(now + step + previews.length) % previews.length];
    chooseStyle(next.key);
    next.tile.focus();
  });
  markStyle();
  $('videoVis').checked = videoOn;
  $('videoVis').addEventListener('change', () => {
    videoOn = $('videoVis').checked;
    store('videoVis', videoOn);
    refresh();
  });
  $('blobPlace').value = blobPlace;
  $('blobPlace').addEventListener('change', () => {
    if (!PLACES.includes($('blobPlace').value)) return;
    blobPlace = $('blobPlace').value;
    store('blobPlace', blobPlace);
    refresh();
  });
  chooseStyle(style);

  return { data, refresh, markRow, unavailable, setCover: coverChanged, lyricBars: setLyricBars };
})();
