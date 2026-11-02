'use strict';

// Visualizers: the small five bars around the app and the Visualizer tab. The page reports how loud
// each frequency band is; that's drawn and forgotten, and nothing is sent while nothing shows it.
const Vis = (() => {
  const BANDS = 32, TAB_FPS = 30, SMALL_FPS = 15;
  // Five bars from the bands, bass to treble, shown with the bass in the middle.
  const GROUPS = [[0, 3], [4, 9], [10, 16], [17, 23], [24, 31]];
  const ORDER = [3, 1, 0, 2, 4];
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

  // ---------- the Visualizer tab ----------
  const barsCanvas = $('visCanvas'), paint = barsCanvas.getContext('2d');

  // Bars from a line through the middle, with the bass at the centre.
  function drawBars(g, w, h, levels, colour) {
    const count = levels.length * 2, step = w / count, width = Math.max(2, step * 0.62), middle = h / 2, tall = h * 0.36;
    g.fillStyle = colour;
    for (let i = 0; i < count; i++) {
      const fromCentre = i < count / 2 ? count / 2 - 1 - i : i - count / 2;
      // Softened with its neighbours, or it looks grainy.
      const v = (levels[Math.max(0, fromCentre - 1)] + 2 * levels[fromCentre] + levels[Math.min(levels.length - 1, fromCentre + 1)]) / 4;
      // Every band fills its own range, so without this they'd all stand equally tall, like a wall:
      // tallest at the centre and tapering out, with the dips deepened a little.
      const taper = 1 - 0.62 * Math.pow(fromCentre / (levels.length - 1), 1.2);
      const half = Math.max(width / 2, Math.pow(v, 1.4) * taper * tall);
      g.beginPath();
      g.roundRect(i * step + (step - width) / 2, middle - half, width, half * 2, width / 2);
      g.fill();
    }
  }

  // The styles to choose from in the tab. A new one needs a canvas of its own and an entry here.
  const STYLES = {
    blob: { label: 'Blob', canvas: $('blobCanvas'), usable: VisBlob.available },
    bars: { label: 'Bars', canvas: barsCanvas, usable: true },
  };
  let style = stored('visStyle', 'blob');
  if (!STYLES[style] || !STYLES[style].usable) style = 'bars';

  const tabShowing = () => current === 'playing' && visTab === 'vis';

  function drawTab() {
    if (!tabShowing() || style !== 'bars') return;
    paint.clearRect(0, 0, barsCanvas.width, barsCanvas.height);
    drawBars(paint, barsCanvas.width, barsCanvas.height, bands.value, getComputedStyle(document.documentElement).getPropertyValue('--accent'));
  }

  new ResizeObserver(() => {
    const scale = devicePixelRatio || 1;
    barsCanvas.width = Math.round(barsCanvas.clientWidth * scale);
    barsCanvas.height = Math.round(barsCanvas.clientHeight * scale);
    drawTab();
  }).observe(barsCanvas);

  function chooseStyle(name) {
    style = name;
    store('visStyle', name);
    Object.entries(STYLES).forEach(([key, s]) => { s.canvas.hidden = key !== name; });
    all('.chip[data-vis-style]').forEach((c) => c.classList.toggle('on', c.dataset.visStyle === name));
    refresh();
  }

  $('visStyles').replaceChildren(...Object.entries(STYLES).filter(([, s]) => s.usable).map(([key, s]) => {
    const c = make('button', 'chip', s.label);
    c.type = 'button';
    c.dataset.visStyle = key;
    c.addEventListener('click', () => chooseStyle(key));
    return c;
  }));

  // ---------- the blob's colours: the strongest of the cover, or the accent if it has none ----------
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

  let coverAsked = '', coverHasColours = false;

  async function setCover(url) {
    coverAsked = url;
    const pixels = url ? await Theme.coverPixels(url) : null;
    if (coverAsked !== url) return;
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
    VisBlob.setColours([
      hslToRgb(hues[0], sat(picked[0]), 0.6),
      hslToRgb(hues[1], sat(picked[1]), 0.66),
      hslToRgb(hues[2], sat(picked[2]), 0.52),
    ]);
  }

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
      for (let i = 0; i < GROUPS.length; i++) box.children[i].style.transform = `scaleY(${(0.18 + 0.82 * shownBars[i]).toFixed(3)})`;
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
    drawTab();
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
    // The blob gets the readings as they are: smoothing them first would put it behind the beat.
    if (style === 'blob' && tabShowing()) VisBlob.hear(b, shownBars.reduce((sum, v) => sum + v, 0) / shownBars.length);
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
    if (tabShowing()) return TAB_FPS;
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
    VisBlob.setPlaying(!!state.playing);
    VisBlob.show(style === 'blob' && tabShowing() && document.visibilityState === 'visible');
    if (tabShowing() && !coverHasColours) setCover(state.art);
    drawTab();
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
  chooseStyle(style);

  return { data, refresh, markRow, unavailable, setCover };
})();
