'use strict';

// Circle and Bars, drawn flat on a canvas in the cover's colours.
// Circle is the kind seen on music channels' videos: the cover in a white circle whose edge is the
// sound, bass at the bottom and treble up both sides. Behind the white are the same shape in the
// cover's colours, reaching a little further and falling back more slowly, so colour shows around
// the white on every hit. The whole circle swells with the bass, and motes drift out from behind it,
// faster when the music is busier. What moves it is what's heard, and springs carry it, so it eases
// back; with no sound it comes to rest, and then nothing runs at all.
const VisShapes = (() => {
  const FRAME_MS = 1000 / 60 - 2; // no faster than this, whatever the monitor's rate
  const CALM = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.4 : 1;
  const BANDS = 32, PARTS = 16; // the page's bands, bass first, heard two at a time
  const SILENCE_MS = 300;

  // As the blob hears: how far above its own recent level a sound is, so quiet and loud songs look alike.
  const RECENT_UP = 0.4, RECENT_DOWN = 0.9, LOUDEST_FADE = 6, LOUDEST_MIN = 0.45;
  const ear = () => ({ recent: null, loudest: LOUDEST_MIN, value: 0 });
  function listen(e, level, dt) {
    if (e.recent === null) e.recent = level;
    e.recent += (level - e.recent) * (1 - Math.exp(-dt / (level > e.recent ? RECENT_UP : RECENT_DOWN)));
    const rise = Math.max(0, level - e.recent);
    e.loudest = Math.max(rise, LOUDEST_MIN, e.loudest * Math.exp(-dt / LOUDEST_FADE));
    e.value = Math.min(1, rise / e.loudest);
  }

  // As the small bars used to hear: each part over its own range, so every part of the shape has its say.
  const LEVEL = { rise: 0.6, fall: 0.22, ceilSink: 0.25, floorRise: 0.4, minRange: 2.2, head: 0.3, gamma: 1.2 };
  const tracker = () => ({ env: -9, hi: -9, lo: -12, value: 0 });
  function follow(t, amount, dt) {
    const x = Math.log(1e-5 + amount), frames = dt * 30;
    t.env += (x - t.env) * (1 - Math.pow(1 - (x > t.env ? LEVEL.rise : LEVEL.fall), frames));
    t.hi = Math.max(t.env, t.hi - LEVEL.ceilSink * dt);
    t.lo = Math.min(t.env, t.lo + LEVEL.floorRise * dt);
    const top = t.hi + LEVEL.head, range = Math.max(top - t.lo, LEVEL.minRange);
    t.value = Math.pow(Math.min(1, Math.max(0, 1 - (top - t.env) / range)), LEVEL.gamma);
  }

  const spring = () => ({ y: 0, v: 0 });
  function pull(s, to, { reach, damp }, h) {
    s.v += (reach * reach * (to - s.y) - 2 * damp * reach * s.v) * h;
    s.y += s.v * h;
  }
  const PART_SPRING = { reach: 15, damp: 0.5 }, KICK_SPRING = { reach: 17, damp: 0.42 };

  // The circle's shapes from the back to the white one in front: how much further than the white each
  // reaches, and how long each takes to fall back (seconds). They all rise together.
  const LAYERS = [{ reach: 1.3, fall: 0.27 }, { reach: 1.19, fall: 0.18 }, { reach: 1.09, fall: 0.11 }, { reach: 1, fall: 0.05 }];
  const LAYER_RISE_S = 0.03;
  const WHITE = [255, 255, 255];

  const logOf = (b, from, to) => {
    let sum = 0;
    for (let i = from; i <= to; i++) sum += b[i];
    return Math.log(1e-5 + sum / (to - from + 1) / 100000);
  };
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0, Math.min(1, a)).toFixed(3)})`;

  // A smooth closed path through points.
  function smooth(g, xs, ys, n) {
    g.moveTo((xs[n - 1] + xs[0]) / 2, (ys[n - 1] + ys[0]) / 2);
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; g.quadraticCurveTo(xs[i], ys[i], (xs[i] + xs[j]) / 2, (ys[i] + ys[j]) / 2); }
    g.closePath();
  }

  // Seeded, so the motes start in the same places every time.
  function seeded(seed) { return () => (seed = (seed * 16807) % 2147483647) / 2147483647; }

  function create(canvas, { compact = false } = {}) {
    const g = canvas.getContext('2d');
    let style = 'circle', active = false, playing = false, raf = 0, last = 0, lastHeard = 0, fade = 0;
    const parts = Array.from({ length: PARTS }, () => ({ t: tracker(), e: ear(), s: spring() }));
    const bassEar = ear(), kick = spring();
    let heard = 0, energy = 0;
    const barLevels = new Float32Array(BANDS), barShown = new Float32Array(BANDS);
    let cover = null;
    const colours = [[255, 210, 63], [255, 170, 70], [240, 130, 70]];
    const coloursTo = colours.map((c) => [...c]);
    const N = 128, xs = new Float32Array(N), ys = new Float32Array(N);
    const layers = LAYERS.map(() => new Float32Array(N)); // how far out each shape is at each point, from 0
    // Where each point of the edge listens: 0 at the top (treble), 1 at the bottom (bass).
    const hears = Float32Array.from({ length: N }, (_, j) => 1 - Math.abs(((j / N) * 2 + 1) % 2 - 1));
    const motes = (() => {
      const r = seeded(29);
      return Array.from({ length: compact ? 26 : 84 }, () => ({ a: r() * Math.PI * 2, d: r(), speed: 0.5 + r(), size: 0.6 + 1.2 * r(), alpha: 0.2 + 0.5 * r() }));
    })();

    // A part's level at a point from bass (0) to treble (1), softened with its neighbours.
    function at(f) {
      const x = Math.min(1, Math.max(0, f)) * (PARTS - 1), i = Math.floor(x), t = x - i;
      const v = (k) => Math.max(0, parts[Math.min(PARTS - 1, Math.max(0, k))].s.y);
      const s = (k) => (v(k - 1) + 2 * v(k) + v(k + 1)) / 4;
      return s(i) + (s(i + 1) - s(i)) * (0.5 - 0.5 * Math.cos(Math.PI * t));
    }

    // ---------- each frame ----------
    function step(dt, now) {
      const ease = (v, to, tau) => v + (to - v) * (1 - Math.exp(-dt / tau));
      const hearing = playing && now - lastHeard < SILENCE_MS;
      const steps = Math.max(1, Math.ceil(dt / 0.006)), h = dt / steps;
      for (let i = 0; i < steps; i++) {
        for (const p of parts) pull(p.s, hearing ? p.push : 0, PART_SPRING, h);
        pull(kick, hearing ? bassEar.value : 0, KICK_SPRING, h);
      }
      energy = ease(energy, hearing ? heard : 0, 0.8);
      fade = ease(fade, 1, 0.3);
      colours.forEach((c, i) => c.forEach((v, k) => { c[k] = ease(v, coloursTo[i][k], 0.8); }));
      for (let i = 0; i < BANDS; i++) barShown[i] = ease(barShown[i], hearing ? barLevels[i] : 0, hearing ? 0.03 : 0.12);
      if (style !== 'circle') return;
      for (let j = 0; j < N; j++) {
        // (Treble is held back a little, or the top of the circle would be as busy as the bottom.)
        const want = Math.pow(at(hears[j]), 1.5) * (0.55 + 0.45 * hears[j]);
        for (let l = 0; l < LAYERS.length; l++) {
          const to = want * LAYERS[l].reach, v = layers[l][j];
          layers[l][j] = ease(v, to, to > v ? LAYER_RISE_S : LAYERS[l].fall);
        }
      }
      // The motes drift outward only while there's sound, faster with busier music and on each kick.
      const drift = hearing ? (0.03 + 0.26 * energy + 0.45 * Math.max(0, kick.y)) * CALM : 0;
      for (const p of motes) {
        p.d += p.speed * drift * dt;
        if (p.d > 1) { p.d -= 1; p.a = Math.random() * Math.PI * 2; }
      }
    }

    function settled(now) {
      if (playing && now - lastHeard < SILENCE_MS) return false;
      if (fade < 0.995) return false;
      if (Math.abs(kick.y) > 0.002 || Math.abs(kick.v) > 0.01 || parts.some((p) => Math.abs(p.s.y) > 0.002 || Math.abs(p.s.v) > 0.01)) return false;
      if (barShown.some((v) => v > 0.004)) return false;
      if (style === 'circle' && layers.some((layer) => layer.some((v) => v > 0.002))) return false;
      return colours.every((c, i) => c.every((v, k) => Math.abs(v - coloursTo[i][k]) < 0.5));
    }

    // ---------- the styles ----------
    // A soft glow, an oval that has faded out completely before the edges of the canvas.
    function glow(W, H, colour, alpha, inner) {
      g.save();
      g.translate(W / 2, H / 2);
      g.scale(W / Math.min(W, H), H / Math.min(W, H));
      const r = Math.min(W, H) / 2, d = g.createRadialGradient(0, 0, r * inner, 0, 0, r);
      d.addColorStop(0, rgba(colour, alpha)); d.addColorStop(0.55, rgba(colour, alpha * 0.4)); d.addColorStop(1, rgba(colour, 0));
      g.fillStyle = d; g.fillRect(-r, -r, r * 2, r * 2);
      g.restore();
    }

    function drawCircle(W, H) {
      const [A, B, C] = colours, cx = W / 2, cy = H / 2, m = Math.min(W, H), k = Math.max(0, kick.y) * CALM;
      const base = m * (compact ? 0.29 : 0.25) * (1 + 0.05 * k), push = m * (compact ? 0.19 : 0.18) * CALM;
      const far = Math.hypot(W, H) / 2;
      glow(W, H, B, 0.16 + 0.18 * k, 0.3);
      // Motes, coming out from behind the circle and fading before the edge.
      for (const p of motes) {
        const r = base * 0.8 + p.d * (far - base * 0.8), alpha = p.alpha * Math.min(1, p.d * 5) * Math.min(1, (1 - p.d) * 3);
        if (alpha <= 0.01) continue;
        g.fillStyle = rgba(WHITE, alpha);
        g.beginPath();
        g.arc(cx + Math.cos(p.a) * r, cy + Math.sin(p.a) * r, Math.max(0.6, p.size * m * 0.0026 * (0.6 + 0.8 * p.d)), 0, Math.PI * 2);
        g.fill();
      }
      // The coloured shapes, then the white one over them.
      const tints = [C, B, A, WHITE];
      layers.forEach((layer, l) => {
        for (let j = 0; j < N; j++) {
          const a = (j / N) * Math.PI * 2 - Math.PI / 2, r = base + push * layer[j];
          xs[j] = cx + Math.cos(a) * r; ys[j] = cy + Math.sin(a) * r;
        }
        g.beginPath(); smooth(g, xs, ys, N);
        g.fillStyle = rgba(tints[l], tints[l] === WHITE ? 0.97 : 0.92);
        g.fill();
      });
      // The cover in the middle, round, leaving a band of the white; a soft disc for a song with only a video.
      const R0 = base * 0.94;
      g.save();
      g.beginPath(); g.arc(cx, cy, R0, 0, Math.PI * 2); g.clip();
      if (cover && cover.complete && cover.naturalWidth) {
        const s = Math.min(cover.naturalWidth, cover.naturalHeight);
        g.drawImage(cover, (cover.naturalWidth - s) / 2, (cover.naturalHeight - s) / 2, s, s, cx - R0, cy - R0, R0 * 2, R0 * 2);
      } else {
        g.fillStyle = '#121216'; g.fillRect(cx - R0, cy - R0, R0 * 2, R0 * 2);
        const d = g.createRadialGradient(cx, cy - R0 * 0.3, 0, cx, cy, R0);
        d.addColorStop(0, rgba(A, 0.6 + 0.25 * k)); d.addColorStop(1, rgba(C, 0.25));
        g.fillStyle = d; g.fillRect(cx - R0, cy - R0, R0 * 2, R0 * 2);
      }
      g.restore();
    }

    // Bars from a line through the middle, with the bass at the centre.
    function drawBars(W, H) {
      const levels = barShown, count = levels.length * 2, step = W / count, width = Math.max(2, step * 0.62), middle = H / 2, tall = H * 0.36;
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
        g.roundRect(i * step + (step - width) / 2, middle - half, width, half * 2, width / 2);
        g.fill();
      }
    }

    const DRAW = { circle: drawCircle, bars: drawBars };

    function paint() {
      const W = canvas.width, H = canvas.height;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, W, H);
      if (W < 2 || H < 2) return;
      g.globalAlpha = fade;
      DRAW[style](W, H);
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
    }).observe(canvas);

    return {
      setStyle(name) {
        if (!DRAW[name] || name === style) return;
        style = name;
        for (const layer of layers) layer.fill(0);
        if (active) paint();
        run();
      },
      show(on) {
        if (on === active) return;
        active = on;
        if (on) run();
        else if (raf) { cancelAnimationFrame(raf); raf = 0; }
      },
      // The page's levels (32 bands, bass first), and the bars' steadier ones.
      hear(b, levels) {
        const now = performance.now(), dt = Math.min(0.2, Math.max(0.01, (now - (lastHeard || now - 33)) / 1000));
        lastHeard = now;
        let sum = 0;
        for (let i = 0; i < PARTS; i++) {
          const p = parts[i], amount = (b[2 * i] + b[2 * i + 1]) / 200000;
          follow(p.t, amount, dt);
          listen(p.e, Math.log(1e-5 + amount), dt);
          // Mostly what has just got louder there, so a held sound leaves the circle round and each
          // hit or new note pushes it out; a little of the level itself, so a held sound still shows.
          p.push = Math.min(1, 0.9 * p.e.value + 0.2 * p.t.value);
          sum += p.t.value;
        }
        heard = sum / PARTS;
        if (levels) barLevels.set(levels);
        listen(bassEar, logOf(b, 0, 2), dt);
        run();
      },
      setPlaying(on) { if (on !== playing) { playing = on; run(); } },
      // Colours from 0 to 1, as the blob takes them.
      setColours(list) { list.forEach((c, i) => { coloursTo[i] = c.map((v) => v * 255); }); run(); },
      setCover(img) { cover = img; if (active) paint(); },
    };
  }

  return { create };
})();
