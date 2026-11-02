'use strict';

// Visualizers: the small five bars around the app and the Visualizer tab. The page reports how loud
// each frequency band is; that's drawn and forgotten, and nothing is sent while nothing shows it.
const Vis = (() => {
  const BANDS = 32, TAB_FPS = 30, SMALL_FPS = 15;
  // Five bars from the bands, bass to treble, shown with the bass in the middle.
  const GROUPS = [[0, 3], [4, 9], [10, 16], [17, 23], [24, 31]];
  const ORDER = [3, 1, 0, 2, 4];
  // From the wallpaper. Loudness is followed in the log domain, like the ear: a fast rise, a quick
  // fall, and per band a ceiling that sinks slowly and a floor that rises slowly. Each band then moves
  // over its own range, in loud and quiet parts alike.
  const LEVEL = { rise: 0.8, fall: 0.35, ceilSink: 0.4, floorRise: 0.4, minRange: 1.4, head: 0.15, gamma: 1.2 };

  const tracker = (n) => ({ value: new Float32Array(n), env: new Float32Array(n).fill(-9), hi: new Float32Array(n).fill(-9), lo: new Float32Array(n).fill(-12) });
  const bands = tracker(BANDS), bars = tracker(GROUPS.length);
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
  const canvas = $('visCanvas'), paint = canvas.getContext('2d');
  // Add a visualizer here: each draws one frame from levels running from 0 to 1, bass first.
  const STYLES = {
    // Bars from a line through the middle, with the bass at the centre.
    bars(g, w, h, levels, colour) {
      const count = levels.length * 2, step = w / count, width = Math.max(2, step * 0.62), middle = h / 2, tall = h * 0.46;
      g.fillStyle = colour;
      for (let i = 0; i < count; i++) {
        const fromCentre = i < count / 2 ? count / 2 - 1 - i : i - count / 2;
        // Softened with its neighbours, or it looks grainy; then the dips are deepened, or loud music is a wall.
        const v = Math.pow((levels[Math.max(0, fromCentre - 1)] + 2 * levels[fromCentre] + levels[Math.min(levels.length - 1, fromCentre + 1)]) / 4, 1.8);
        const half = Math.max(width / 2, v * tall);
        g.beginPath();
        g.roundRect(i * step + (step - width) / 2, middle - half, width, half * 2, width / 2);
        g.fill();
      }
    },
  };
  const style = 'bars';

  const tabShowing = () => current === 'playing' && visTab === 'vis';

  function drawTab() {
    if (!tabShowing()) return;
    const w = canvas.width, h = canvas.height;
    paint.clearRect(0, 0, w, h);
    STYLES[style](paint, w, h, bands.value, getComputedStyle(document.documentElement).getPropertyValue('--accent'));
  }

  new ResizeObserver(() => {
    const scale = devicePixelRatio || 1;
    canvas.width = Math.round(canvas.clientWidth * scale);
    canvas.height = Math.round(canvas.clientHeight * scale);
    drawTab();
  }).observe(canvas);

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
    const bars = title.querySelector('.minibars');
    if (on && !bars) title.prepend(fillBars(make('span', 'minibars')));
    else if (!on && bars) bars.remove();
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
    for (let i = 0; i < BANDS; i++) follow(bands, i, b[i] / 100000, dt);
    GROUPS.forEach(([from, to], g) => {
      let sum = 0;
      for (let i = from; i <= to; i++) sum += b[i];
      follow(bars, g, sum / (to - from + 1) / 100000, dt);
    });
    draw();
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

  return { data, refresh, markRow, unavailable };
})();
