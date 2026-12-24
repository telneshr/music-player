'use strict';

// Bars, drawn flat on a canvas in the accent colour: one for each band the page reports, bass at the
// centre, growing both ways from a line through the middle. With no sound they sink to rest, and
// then nothing runs at all.
const VisShapes = (() => {
  const FRAME_MS = 1000 / 60 - 2; // no faster than this, whatever the monitor's rate
  const BANDS = 32;
  const SILENCE_MS = 300;

  function create(canvas) {
    const g = canvas.getContext('2d');
    let active = false, playing = false, raf = 0, last = 0, lastHeard = 0, fade = 0;
    const barLevels = new Float32Array(BANDS), barShown = new Float32Array(BANDS);

    function step(dt, now) {
      const ease = (v, to, tau) => v + (to - v) * (1 - Math.exp(-dt / tau));
      const hearing = playing && now - lastHeard < SILENCE_MS;
      fade = ease(fade, 1, 0.3);
      for (let i = 0; i < BANDS; i++) barShown[i] = ease(barShown[i], hearing ? barLevels[i] : 0, hearing ? 0.03 : 0.12);
    }

    function settled(now) {
      if (playing && now - lastHeard < SILENCE_MS) return false;
      return fade > 0.995 && !barShown.some((v) => v > 0.004);
    }

    function paint() {
      const W = canvas.width, H = canvas.height;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, W, H);
      if (W < 2 || H < 2) return;
      g.globalAlpha = fade;
      const levels = barShown, count = levels.length * 2, across = W / count, width = Math.max(2, across * 0.62), middle = H / 2, tall = H * 0.36;
      g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent');
      for (let i = 0; i < count; i++) {
        const fromCentre = i < count / 2 ? count / 2 - 1 - i : i - count / 2;
        // Softened with its neighbours, or it looks grainy.
        const v = (levels[Math.max(0, fromCentre - 1)] + 2 * levels[fromCentre] + levels[Math.min(levels.length - 1, fromCentre + 1)]) / 4;
        // Every band fills its own range, so without this they'd all stand equally tall, like a wall:
        // tallest at the centre and tapering out, with the dips deepened a little.
        const taper = 1 - 0.62 * Math.pow(fromCentre / (levels.length - 1), 1.2);
        const half = Math.max(width / 2, Math.pow(v, 1.4) * taper * tall);
        g.beginPath();
        g.roundRect(i * across + (across - width) / 2, middle - half, width, half * 2, width / 2);
        g.fill();
      }
      g.globalAlpha = 1;
    }

    function frame(now) {
      raf = 0;
      if (!active) return;
      const passed = now - last;
      if (passed >= FRAME_MS) {
        last = now;
        step(Math.min(0.05, passed / 1000), now);
        paint();
        if (settled(now)) return;
      }
      raf = requestAnimationFrame(frame);
    }

    function run() {
      if (raf || !active) return;
      last = performance.now() - FRAME_MS;
      raf = requestAnimationFrame(frame);
    }

    new ResizeObserver(() => {
      const scale = Math.min(devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * scale));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * scale));
      if (active) paint();
      run();
    }).observe(canvas, { box: 'device-pixel-content-box' }); // (also when telnes is drawn larger: size.js)

    return {
      show(on) {
        if (on === active) return;
        active = on;
        if (on) run();
        else if (raf) { cancelAnimationFrame(raf); raf = 0; }
      },
      // The page's own levels aren't used here: the bars go by the steadier ones worked out from them.
      hear(b, levels) {
        lastHeard = performance.now();
        if (levels) barLevels.set(levels);
        run();
      },
      setPlaying(on) { if (on !== playing) { playing = on; run(); } },
      setColours() { /* the bars are in the accent colour */ },
    };
  }

  return { create };
})();
