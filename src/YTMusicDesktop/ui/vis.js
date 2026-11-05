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

  // ---------- the styles, and the two places they're drawn ----------
  const STYLES = { blob: 'Blob', ring: 'Ring', line: 'Line', particles: 'Particles', bars: 'Bars' };
  const SAYS = {
    blob: 'A soft shape moving with the music', ring: 'A ring around the cover moving with the music',
    line: 'A line rippling with the music', particles: 'Points of light thrown out by the music', bars: 'Bars moving with the music',
  };

  // Each place has a canvas for the blob (WebGL) and one for the rest. The cover's spot is only made
  // once a song needs it.
  function place(blobId, shapesId, compact) {
    const p = { blobCanvas: $(blobId), shapesCanvas: $(shapesId), blob: null, shapes: null, on: false };
    p.ready = () => {
      if (!p.shapes) {
        p.blob = VisBlob.create(p.blobCanvas);
        p.shapes = VisShapes.create(p.shapesCanvas, { compact });
        if (colours) { p.blob.setColours(colours); p.shapes.setColours(colours); }
      }
      return p;
    };
    return p;
  }
  let colours = null;
  const tab = place('blobCanvas', 'visCanvas', false).ready();
  const spot = place('coverBlob', 'coverShapes', true);
  const blobUsable = tab.blob.available;
  const coverImg = document.querySelector('.npl img.npart');

  let style = stored('visStyle', 'blob');
  if (!STYLES[style] || (style === 'blob' && !blobUsable)) style = blobUsable ? 'blob' : 'ring';
  let videoOn = stored('videoVis', false);
  // Where the blob sits when full screen shows lyrics and the visualizer together.
  const PLACES = ['right', 'left', 'middle'];
  let blobPlace = stored('blobPlace', 'right');
  if (!PLACES.includes(blobPlace)) blobPlace = 'right';

  const isStill = () => !!state.art && isVideoStill(state.art);
  const tabShowing = () => current === 'playing' && (visTab === 'vis' || document.body.classList.contains('bigboth'));
  const spotShowing = () => videoOn && isStill() && current === 'playing' && !document.body.classList.contains('biglyrics');

  function choose(p) {
    const useBlob = style === 'blob' && p.blob.available;
    const visible = p.on && document.visibilityState === 'visible';
    p.blobCanvas.hidden = !useBlob;
    p.shapesCanvas.hidden = useBlob;
    // A place where the blob can't be drawn shows the ring instead.
    const drawn = style === 'blob' ? 'ring' : style;
    p.shapes.setStyle(drawn);
    p.shapesCanvas.setAttribute('aria-label', SAYS[drawn]);
    p.blob.setPlaying(!!state.playing);
    p.shapes.setPlaying(!!state.playing);
    p.blob.show(useBlob && visible);
    p.shapes.show(!useBlob && visible);
  }

  function chooseStyle(name) {
    if (!STYLES[name] || (name === 'blob' && !blobUsable)) return;
    style = name;
    store('visStyle', name);
    $('visStyle').value = name;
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
    for (const p of [tab, spot]) if (p.shapes) { p.blob.setColours(colours); p.shapes.setColours(colours); }
    showCover();
  }

  // The ring has the cover in its middle, unless the song's picture is a video's and that's switched off.
  function showCover() {
    tab.shapes.setCover(videoOn && isStill() ? null : coverImg);
    if (spot.shapes) spot.shapes.setCover(null);
  }
  if (coverImg) coverImg.addEventListener('load', showCover);

  // ---------- the small bars ----------
  const small = document.getElementsByClassName('minibars');

  function fillBars(box) {
    box.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < GROUPS.length; i++) box.append(document.createElement('i'));
    return box;
  }
  all('.minibars').forEach(fillBars);

  function drawSmall() {
    for (const box of small) {
      for (let i = 0; i < GROUPS.length; i++) box.children[i].style.transform = `scaleY(${(0.2 + 0.8 * shownBars[i]).toFixed(3)})`;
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

  // ---------- levels coming in ----------
  let lastData = 0, sinking = 0, sentFps = 0, available = true, smallOn = stored('smallVis', true);

  function draw() {
    for (let i = 0; i < GROUPS.length; i++) shownBars[i] = bars.value[ORDER[i]];
    drawSmall();
  }

  function data(b) {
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
    draw();
    // The big ones get the readings as they are: smoothing them first would put them behind the beat.
    const loudness = shownBars.reduce((sum, v) => sum + v, 0) / shownBars.length;
    for (const p of [tab, spot]) {
      if (!p.on || !p.shapes) continue;
      if (style === 'blob' && p.blob.available) p.blob.hear(b, loudness);
      else p.shapes.hear(b, bands.value);
    }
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
      for (const t of [bands, bars]) for (let i = 0; i < t.value.length; i++) { t.value[i] *= 0.8; top = Math.max(top, t.value[i]); }
      draw();
      if (top < 0.01) { clearInterval(sinking); sinking = 0; }
    }, 33);
  }

  function wantedFps() {
    if (!available || document.visibilityState !== 'visible' || !state.playing) return 0;
    if (tabShowing() || spotShowing()) return TAB_FPS;
    return smallOn ? SMALL_FPS : 0;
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
    const blobDrawn = style === 'blob' && tab.blob.available;
    document.body.dataset.blobPlace = blobDrawn ? blobPlace : '';
    $('blobPlaceRow').hidden = !blobDrawn;
    tab.on = tabShowing();
    choose(tab);
    spot.on = spotShowing();
    if (spot.on || spot.shapes) choose(spot.ready());
    if ((tab.on || spot.on) && !coverHasColours && !coverBusy) setCover(state.art);
    showCover();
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
  $('visStyle').replaceChildren(...Object.entries(STYLES).filter(([key]) => key !== 'blob' || blobUsable).map(([key, label]) => {
    const o = make('option', '', label);
    o.value = key;
    return o;
  }));
  $('visStyle').addEventListener('change', () => chooseStyle($('visStyle').value));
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

  return { data, refresh, markRow, unavailable, setCover: coverChanged };
})();
