'use strict';

// Ring, Line, Particles and Bars, drawn flat on a canvas in the cover's colours. What moves them is
// what's heard: each part of the shape listens to its own sounds, kicks set things off (an echo of
// the ring, a ripple along the line, a burst of light), and springs carry it all, so it moves with
// the sound and eases back. With no sound it comes to rest, and then nothing runs at all.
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

  // As the small bars hear: each part over its own range, so every part of the shape has its say.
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
  const KICK_AT = 0.6, KICK_REST_MS = 220, HIGH_AT = 0.55, HIGH_REST_MS = 120;
  const ECHO_S = 1.1, RIPPLE_S = 1.4, RIPPLE_SPEED = 0.6;

  const logOf = (b, from, to) => {
    let sum = 0;
    for (let i = from; i <= to; i++) sum += b[i];
    return Math.log(1e-5 + sum / (to - from + 1) / 100000);
  };
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0, Math.min(1, a)).toFixed(3)})`;

  // A smooth path through points: closed for the ring, open for the line.
  function smooth(g, xs, ys, n, closed) {
    if (closed) {
      g.moveTo((xs[n - 1] + xs[0]) / 2, (ys[n - 1] + ys[0]) / 2);
      for (let i = 0; i < n; i++) { const j = (i + 1) % n; g.quadraticCurveTo(xs[i], ys[i], (xs[i] + xs[j]) / 2, (ys[i] + ys[j]) / 2); }
      g.closePath();
    } else {
      g.moveTo(xs[0], ys[0]);
      for (let i = 1; i < n - 1; i++) g.quadraticCurveTo(xs[i], ys[i], (xs[i] + xs[i + 1]) / 2, (ys[i] + ys[i + 1]) / 2);
      g.lineTo(xs[n - 1], ys[n - 1]);
    }
  }

  // Seeded, so the dust sits in the same places every time.
  function seeded(seed) { return () => (seed = (seed * 16807) % 2147483647) / 2147483647; }

  function create(canvas, { compact = false } = {}) {
    const g = canvas.getContext('2d');
    let style = 'ring', active = false, playing = false, raf = 0, last = 0, lastHeard = 0, fade = 0;
    const parts = Array.from({ length: PARTS }, () => ({ t: tracker(), s: spring() }));
    const bassEar = ear(), highEar = ear(), kick = spring();
    let heard = 0, energy = 0, phase = 0, turn = 0, lastKick = 0, lastHigh = 0, bassWas = 0, highWas = 0;
    const barLevels = new Float32Array(BANDS), barShown = new Float32Array(BANDS);
    const echoes = [], ripples = [], sparks = [];
    let cover = null;
    const colours = [[255, 210, 63], [255, 170, 70], [240, 130, 70]];
    const coloursTo = colours.map((c) => [...c]);
    const N = 128, xs = new Float32Array(N + 1), ys = new Float32Array(N + 1);

    // A part's level at a point from bass (0) to treble (1), softened with its neighbours.
    function at(f) {
      const x = Math.min(1, Math.max(0, f)) * (PARTS - 1), i = Math.floor(x), t = x - i;
      const v = (k) => Math.max(0, parts[Math.min(PARTS - 1, Math.max(0, k))].s.y);
      const s = (k) => (v(k - 1) + 2 * v(k) + v(k + 1)) / 4;
      return s(i) + (s(i + 1) - s(i)) * (0.5 - 0.5 * Math.cos(Math.PI * t));
    }

    // ---------- moments set off by sounds ----------
    const dust = (() => {
      const r = seeded(29), list = [];
      for (let k = 0; k < (compact ? 46 : 90); k++) list.push({ a: r() * Math.PI * 2, d: 0.2 + Math.pow(r(), 0.7) * 0.75, size: 0.7 + r() * 1.3, c: k % 3, alpha: 0.15 + 0.3 * r() });
      return list;
    })();
    const MAX_SPARKS = compact ? 160 : 320;

    function burst(power) {
      const count = Math.round(((compact ? 12 : 24) + (compact ? 18 : 40) * power) * (0.5 + 0.5 * CALM));
      for (let k = 0; k < count; k++) {
        const a = Math.random() * Math.PI * 2;
        const f = Math.abs(((a / (Math.PI * 2) + 0.75) % 1) * 2 - 1); // 0 at the top, 1 at the bottom
        const band = at(1 - f), speed = (0.18 + 0.5 * band) * (0.6 + 0.4 * power) * (0.75 + 0.5 * Math.random()) * CALM;
        const r0 = 0.17 + 0.03 * Math.random();
        sparks.push({ x: Math.cos(a) * r0, y: Math.sin(a) * r0, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, age: 0, life: 1 + 0.9 * Math.random(), size: 1.3 + 1.6 * Math.random(), c: Math.round((1 - f) * 2) });
      }
      if (sparks.length > MAX_SPARKS) sparks.splice(0, sparks.length - MAX_SPARKS);
    }

    function twinkle(power) {
      const count = 3 + Math.round(4 * power);
      for (let k = 0; k < count; k++) {
        const a = Math.random() * Math.PI * 2, r0 = 0.12 + 0.05 * Math.random(), speed = (0.08 + 0.16 * Math.random()) * CALM;
        sparks.push({ x: Math.cos(a) * r0, y: Math.sin(a) * r0, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, age: 0, life: 0.5 + 0.5 * Math.random(), size: 0.8 + 0.8 * Math.random(), c: 2 });
      }
      if (sparks.length > MAX_SPARKS) sparks.splice(0, sparks.length - MAX_SPARKS);
    }

    function onKick(power) {
      if (style === 'ring') { echoes.push({ age: 0, power }); if (echoes.length > 5) echoes.shift(); }
      else if (style === 'line') { ripples.push({ age: 0, power }); if (ripples.length > 6) ripples.shift(); }
      else if (style === 'particles') burst(power);
    }

    // ---------- each frame ----------
    function step(dt, now) {
      const ease = (v, to, tau) => v + (to - v) * (1 - Math.exp(-dt / tau));
      const hearing = playing && now - lastHeard < SILENCE_MS;
      const steps = Math.max(1, Math.ceil(dt / 0.006)), h = dt / steps;
      for (let i = 0; i < steps; i++) {
        for (const p of parts) pull(p.s, hearing ? p.t.value : 0, PART_SPRING, h);
        pull(kick, hearing ? bassEar.value : 0, KICK_SPRING, h);
      }
      energy = ease(energy, hearing ? heard : 0, 0.8);
      // The line's waves travel outward faster when the music is busier; with no sound, nothing moves.
      phase += dt * (hearing ? 0.5 + 1.6 * energy : 0) * CALM;
      turn += dt * (hearing ? 0.02 + 0.12 * energy : 0) * CALM;
      fade = ease(fade, 1, 0.3);
      colours.forEach((c, i) => c.forEach((v, k) => { c[k] = ease(v, coloursTo[i][k], 0.8); }));
      for (let i = 0; i < BANDS; i++) barShown[i] = ease(barShown[i], hearing ? barLevels[i] : 0, hearing ? 0.03 : 0.12);
      for (const e of echoes) e.age += dt;
      while (echoes.length && echoes[0].age > ECHO_S) echoes.shift();
      for (const r of ripples) r.age += dt;
      while (ripples.length && ripples[0].age > RIPPLE_S) ripples.shift();
      if (style === 'line') settleLine(dt);
      const drag = Math.exp(-dt * 1.3);
      for (const s of sparks) { s.x += s.vx * dt; s.y += s.vy * dt; s.vx *= drag; s.vy *= drag; s.age += dt; }
      for (let i = sparks.length - 1; i >= 0; i--) if (sparks[i].age > sparks[i].life) sparks.splice(i, 1);
    }

    function settled(now) {
      if (playing && now - lastHeard < SILENCE_MS) return false;
      if (fade < 0.995 || echoes.length || ripples.length || sparks.length) return false;
      if (Math.abs(kick.y) > 0.002 || Math.abs(kick.v) > 0.01 || parts.some((p) => Math.abs(p.s.y) > 0.002 || Math.abs(p.s.v) > 0.01)) return false;
      if (barShown.some((v) => v > 0.004)) return false;
      if (style === 'line' && !lineResting()) return false;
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

    function drawRing(W, H) {
      const [A, B, C] = colours, cx = W / 2, cy = H / 2, m = Math.min(W, H), k = Math.max(0, kick.y) * CALM;
      const R0 = m * (compact ? 0.27 : 0.25) * (1 + 0.03 * k), base = R0 * 1.12, push = m * (compact ? 0.15 : 0.13) * CALM;
      glow(W, H, B, 0.18 + 0.14 * k, 0.3);
      // Bass at the bottom, treble up both sides to the top.
      const outline = (scale) => {
        for (let j = 0; j < N; j++) {
          const a = (j / N) * Math.PI * 2 - Math.PI / 2, f = Math.abs(((j / N) * 2 + 1) % 2 - 1);
          const r = (base + m * 0.006 + push * Math.pow(at(1 - f), 1.5) * (1 - 0.45 * (1 - f))) * scale;
          xs[j] = cx + Math.cos(a) * r; ys[j] = cy + Math.sin(a) * r;
        }
      };
      const shade = (alpha) => {
        const l = g.createLinearGradient(cx, cy - base * 1.7, cx, cy + base * 1.7);
        l.addColorStop(0, rgba(C, alpha)); l.addColorStop(0.5, rgba(B, alpha)); l.addColorStop(1, rgba(A, alpha));
        return l;
      };
      // Earlier kicks, widening and fading.
      for (const e of echoes) {
        const t = e.age / ECHO_S;
        outline(1 + 0.6 * t);
        g.beginPath(); smooth(g, xs, ys, N, true);
        g.strokeStyle = shade(Math.pow(1 - t, 2) * 0.4 * e.power * CALM); g.lineWidth = m * 0.004; g.stroke();
      }
      outline(1);
      g.beginPath(); smooth(g, xs, ys, N, true); g.arc(cx, cy, base - m * 0.004, 0, Math.PI * 2, true);
      g.fillStyle = shade(0.24 + 0.12 * k); g.fill();
      g.beginPath(); smooth(g, xs, ys, N, true);
      g.lineJoin = 'round';
      [[0.02, 0.06], [0.01, 0.13], [0.0038, 0.95]].forEach(([w, a]) => { g.strokeStyle = shade(a); g.lineWidth = m * w; g.stroke(); });
      // The cover in the middle, round; a soft disc for a song with only a video.
      g.save();
      g.beginPath(); g.arc(cx, cy, R0, 0, Math.PI * 2); g.clip();
      if (cover && cover.complete && cover.naturalWidth) {
        const s = Math.min(cover.naturalWidth, cover.naturalHeight);
        g.drawImage(cover, (cover.naturalWidth - s) / 2, (cover.naturalHeight - s) / 2, s, s, cx - R0, cy - R0, R0 * 2, R0 * 2);
      } else {
        const d = g.createRadialGradient(cx, cy - R0 * 0.3, 0, cx, cy, R0);
        d.addColorStop(0, rgba(A, 0.55 + 0.25 * k)); d.addColorStop(1, rgba(C, 0.22));
        g.fillStyle = d; g.fillRect(cx - R0, cy - R0, R0 * 2, R0 * 2);
      }
      g.restore();
      g.beginPath(); g.arc(cx, cy, R0, 0, Math.PI * 2); g.strokeStyle = 'rgba(255,255,255,.12)'; g.lineWidth = Math.max(1, m * 0.002); g.stroke();
    }

    // The line: a gentle wave, bass in the middle and treble toward the ends, whose height follows the
    // music. It eases toward where the music puts it rather than jumping there, and two fainter copies
    // trail a little behind it. A kick sends one soft swell outward from the middle.
    const lineNow = new Float32Array(N + 1), lineSoon = new Float32Array(N + 1), lineLater = new Float32Array(N + 1);
    const LINE_EASE_S = 0.09, LINE_TRAIL_S = 0.14;
    function lineTarget(u, k) {
      // Rounded at the very middle, so the two halves meet in a curve rather than a point.
      const r = Math.sqrt(u * u + 0.0016) - 0.04;
      const taper = Math.pow(1 - u * u, 1.2) * (0.55 + 0.45 * (1 - u));
      let d = Math.pow(at(u), 1.2) * taper * (1 + 0.15 * k) * Math.cos(Math.PI * 2 * 1.6 * r - phase);
      for (const rp of ripples) {
        const t = rp.age / RIPPLE_S, x = (r - rp.age * RIPPLE_SPEED) / 0.14;
        d += 0.22 * rp.power * Math.pow(1 - t, 2) * Math.exp(-x * x) * (1 - u);
      }
      return d;
    }
    function settleLine(dt) {
      const k = Math.max(0, kick.y) * CALM, now = 1 - Math.exp(-dt / LINE_EASE_S), trail = 1 - Math.exp(-dt / LINE_TRAIL_S);
      for (let j = 0; j <= N; j++) {
        lineNow[j] += (lineTarget(Math.abs(j / N - 0.5) * 2, k) - lineNow[j]) * now;
        lineSoon[j] += (lineNow[j] - lineSoon[j]) * trail;
        lineLater[j] += (lineSoon[j] - lineLater[j]) * trail;
      }
    }
    const lineResting = () => [lineNow, lineSoon, lineLater].every((l) => l.every((v) => Math.abs(v) < 0.002));

    function drawLine(W, H) {
      const [A, B, C] = colours, mid = H / 2, m = Math.min(W, H), k = Math.max(0, kick.y) * CALM;
      const left = W * 0.05, right = W - left, amp = H * (compact ? 0.2 : 0.17) * CALM;
      glow(W, H, A, 0.08 + 0.06 * k, 0);
      const place = (line) => { for (let j = 0; j <= N; j++) { xs[j] = left + (right - left) * (j / N); ys[j] = mid - amp * line[j]; } };
      const shade = (alpha) => {
        const l = g.createLinearGradient(left, 0, right, 0);
        l.addColorStop(0, rgba(C, alpha * 0.6)); l.addColorStop(0.3, rgba(B, alpha)); l.addColorStop(0.5, rgba(A, alpha));
        l.addColorStop(0.7, rgba(B, alpha)); l.addColorStop(1, rgba(C, alpha * 0.6));
        return l;
      };
      g.lineCap = 'round'; g.lineJoin = 'round';
      [[lineLater, 0.12], [lineSoon, 0.24]].forEach(([line, a]) => {
        place(line);
        g.beginPath(); smooth(g, xs, ys, N + 1, false); g.strokeStyle = shade(a); g.lineWidth = m * 0.003; g.stroke();
      });
      place(lineNow);
      g.beginPath(); smooth(g, xs, ys, N + 1, false);
      [[0.02, 0.05], [0.01, 0.12], [0.0045, 1]].forEach(([w, a]) => { g.strokeStyle = shade(a); g.lineWidth = m * w; g.stroke(); });
    }

    // Soft dots, drawn once per colour and stamped.
    const sprites = [0, 1, 2].map(() => document.createElement('canvas'));
    let spriteKey = '';
    function refreshSprites() {
      const key = colours.map((c) => c.map((v) => Math.round(v / 4)).join(',')).join(';');
      if (key === spriteKey) return;
      spriteKey = key;
      sprites.forEach((s, i) => {
        s.width = s.height = 48;
        // A bright point with a faint halo, so they read as points of light rather than soft blobs.
        const sg = s.getContext('2d'), d = sg.createRadialGradient(24, 24, 0, 24, 24, 24);
        const lit = colours[i].map((v) => v + (255 - v) * 0.55);
        d.addColorStop(0, rgba(lit, 1)); d.addColorStop(0.1, rgba(lit, 0.95)); d.addColorStop(0.2, rgba(colours[i], 0.5));
        d.addColorStop(0.45, rgba(colours[i], 0.12)); d.addColorStop(1, rgba(colours[i], 0));
        sg.clearRect(0, 0, 48, 48); sg.fillStyle = d; sg.fillRect(0, 0, 48, 48);
      });
    }

    function drawParticles(W, H) {
      const [A] = colours, cx = W / 2, cy = H / 2, m = Math.min(W, H), k = Math.max(0, kick.y) * CALM;
      refreshSprites();
      const core = g.createRadialGradient(cx, cy, 0, cx, cy, m * (0.24 + 0.06 * k));
      core.addColorStop(0, rgba(A, 0.26 + 0.3 * k)); core.addColorStop(1, rgba(A, 0));
      g.fillStyle = core; g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'lighter';
      // Each dot's sprite reaches four times as far as its bright point; none is ever smaller than a pixel.
      const unit = m * 0.5, dot = Math.max(1, m * 0.0028) * 4;
      // Fading out toward the canvas's edges, so nothing is cut off there.
      const edge = (x, y) => Math.min(1, x / (W * 0.08), (W - x) / (W * 0.08), y / (H * 0.08), (H - y) / (H * 0.08));
      const stamp = (img, x, y, size, alpha) => {
        const a = alpha * edge(x, y);
        if (a <= 0.004) return;
        g.globalAlpha = a;
        g.drawImage(img, x - size, y - size, size * 2, size * 2);
      };
      // Dust that turns with the music and is pushed out by each kick.
      for (const d of dust) {
        const a = d.a + turn, r = d.d * unit * (1 + 0.1 * k);
        stamp(sprites[d.c], cx + Math.cos(a) * r * (W / m) * 0.9, cy + Math.sin(a) * r, dot * d.size * 0.8, fade * d.alpha * (1 - d.d * 0.6));
      }
      for (const s of sparks) {
        const t = s.age / s.life;
        stamp(sprites[s.c], cx + s.x * unit * 2, cy + s.y * unit * 2, dot * s.size, fade * Math.pow(1 - t, 1.5) * Math.min(1, s.age / 0.06) * 0.95);
      }
      g.globalAlpha = fade;
      g.globalCompositeOperation = 'source-over';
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

    const DRAW = { ring: drawRing, line: drawLine, particles: drawParticles, bars: drawBars };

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
        echoes.length = 0; ripples.length = 0; sparks.length = 0;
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
        for (let i = 0; i < PARTS; i++) { follow(parts[i].t, (b[2 * i] + b[2 * i + 1]) / 200000, dt); sum += parts[i].t.value; }
        heard = sum / PARTS;
        if (levels) barLevels.set(levels);
        listen(bassEar, logOf(b, 0, 2), dt);
        listen(highEar, logOf(b, 22, 31), dt);
        if (bassEar.value > KICK_AT && bassWas <= KICK_AT && now - lastKick > KICK_REST_MS) { lastKick = now; onKick(bassEar.value); }
        bassWas = bassEar.value;
        if (style === 'particles' && highEar.value > HIGH_AT && highWas <= HIGH_AT && now - lastHigh > HIGH_REST_MS) { lastHigh = now; twinkle(highEar.value); }
        highWas = highEar.value;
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
