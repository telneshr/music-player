'use strict';

// The blob: one soft, glowing shape moved by the music, in the colours of the cover. What it does
// comes from what's heard: kicks swell it from inside, and every other sound pushes out its own part
// of the outline, which then wobbles back like jelly. With no sound it rests, almost still.
const VisBlob = (() => {
  const FRAME_MS = 1000 / 60 - 2; // no faster than this, whatever the monitor's rate
  const CALM = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.4 : 1;

  // ---------- how sound moves it ----------
  const BASS = [0, 2];
  // Parts of the outline, each listening to its own sounds. Neighbours hear different ones, so one
  // sound never pushes a whole side out.
  const PARTS = [[3, 4], [17, 19], [7, 9], [23, 25], [13, 16], [5, 6], [20, 22], [10, 12], [29, 31], [26, 28]];
  const PART_PUSH = 0.27;       // how far a part of the outline moves at full strength
  const SWELL = 0.13;           // how much a kick grows the whole shape
  const RECENT_UP = 0.4, RECENT_DOWN = 0.9, LOUDEST_FADE = 6, LOUDEST_MIN = 0.45; // seconds, and a floor
  const SWELL_SPRING = { reach: 15, damp: 0.55 }, PART_SPRING = { reach: 12, damp: 0.42 };
  const SILENCE_MS = 300, LIVING = 0.012;
  const RING_SECONDS = 0.65, RING_REST_MS = 220;

  // How far above its own recent level a sound is, from 0 to 1, so quiet and loud songs look alike.
  const ear = () => ({ recent: null, loudest: LOUDEST_MIN, value: 0 });
  function listen(e, level, dt) {
    if (e.recent === null) e.recent = level;
    e.recent += (level - e.recent) * (1 - Math.exp(-dt / (level > e.recent ? RECENT_UP : RECENT_DOWN)));
    const rise = Math.max(0, level - e.recent);
    e.loudest = Math.max(rise, LOUDEST_MIN, e.loudest * Math.exp(-dt / LOUDEST_FADE));
    e.value = Math.min(1, rise / e.loudest);
  }

  const spring = () => ({ y: 0, v: 0 });
  function pull(s, to, { reach, damp }, h) {
    s.v += (reach * reach * (to - s.y) - 2 * damp * reach * s.v) * h;
    s.y += s.v * h;
  }

  const VERTEX = 'attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }';
  const FRAGMENT = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
    #else
    precision mediump float;
    #endif
    uniform vec2 uRes, uRing;
    uniform float uT, uSize, uGlow, uLight, uRim, uFade;
    uniform vec3 uA, uB, uC;
    uniform vec2 uS2, uS3, uS4;

    // The outline: how far out the edge is at each angle. Slow waves around the circle always join
    // up smoothly, so however hard the music pushes, it stays a blob and never grows a spike.
    float outline(float a) {
      return 1.0
        + uS2.x * cos(2.0 * a) + uS2.y * sin(2.0 * a)
        + uS3.x * cos(3.0 * a) + uS3.y * sin(3.0 * a)
        + uS4.x * cos(4.0 * a) + uS4.y * sin(4.0 * a);
    }

    void main() {
      float shortSide = min(uRes.x, uRes.y);
      vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / (0.5 * shortSide);
      float a = atan(uv.y, uv.x), len = length(uv);
      float edge = uSize * outline(a);
      float d = len - edge, px = 2.0 / shortSide;
      float inside = 1.0 - smoothstep(-1.5 * px, 1.5 * px, d);

      // Treated as a dome, so light can fall across it.
      vec2 q = uv / edge;
      float k2 = dot(q, q), z = sqrt(max(0.0, 1.0 - k2));
      vec3 n = normalize(vec3(q, z + 0.001));

      // Colours drifting inside it, like ink in water.
      vec2 p = uv * 1.7 / uSize;
      float f1 = sin(p.x * 1.1 + uT * 0.55 + 1.7 * sin(p.y * 0.9 - uT * 0.37));
      float f2 = sin(p.y * 1.2 - uT * 0.43 + 1.7 * sin(p.x * 0.8 + uT * 0.29 + 2.0));
      vec3 col = mix(uA, uB, smoothstep(-0.9, 0.9, f1));
      col = mix(col, uC, 0.8 * smoothstep(-0.3, 1.0, f2));

      // Soft light from above, with shade underneath. Shade leans warm and deep rather than just
      // darker, which would turn yellow into a muddy olive.
      vec3 light = normalize(vec3(-0.42, 0.62, 0.72));
      float lit = 0.5 + 0.5 * dot(n, light);
      col = mix(col * vec3(0.62, 0.36, 0.58), col * 1.12, lit * lit) * uLight;

      // A soft wave of light travelling out from the middle on each kick.
      float w = sqrt(k2) - uRing.x;
      col += mix(col, vec3(1.0), 0.35) * exp(-w * w * 26.0) * uRing.y;

      // A rim where light gathers, brighter with the high sounds, and a faint sheen.
      float rim = pow(1.0 - z, 3.0);
      col += mix(uB, vec3(1.0), 0.3) * rim * uRim;
      float sheen = pow(max(dot(n, normalize(light + vec3(0.0, 0.0, 1.0))), 0.0), 14.0);
      col += mix(col, vec3(1.0), 0.35) * sheen * 0.16;

      // The glow around it, fading out well before the edge of the panel.
      float glow = uGlow * exp(-max(d, 0.0) * 5.2) * (1.0 - smoothstep(0.74, 1.0, len));
      vec3 glowCol = mix(uA, uB, 0.5 + 0.5 * sin(a + uT * 0.4));

      vec3 rgb = col * inside + glowCol * glow * (1.0 - inside);
      float alpha = inside + glow * (1.0 - inside);
      // A trace of noise, which stops the dark glow from showing bands.
      float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      rgb += (grain - 0.5) / 255.0;
      gl_FragColor = vec4(rgb, alpha) * uFade;
    }`;

  // One blob on one canvas. The app has two places for it: the Visualizer tab and the cover's spot.
  function create(canvas) {
    const bassEar = ear(), swell = spring();
    const parts = PARTS.map((bands) => ({ bands, ear: ear(), spring: spring() }));
    const shape = new Float32Array(6);

    const gl = canvas.getContext('webgl', { alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, powerPreference: 'low-power' });
    let uniforms = null;

    function setup() {
      if (!gl) return false;
      const compile = (type, source) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, source);
        gl.compileShader(s);
        return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
      };
      const vs = compile(gl.VERTEX_SHADER, VERTEX), fs = compile(gl.FRAGMENT_SHADER, FRAGMENT);
      if (!vs || !fs) return false;
      const program = gl.createProgram();
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const at = gl.getAttribLocation(program, 'p');
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
      gl.clearColor(0, 0, 0, 0);
      uniforms = {};
      ['uRes', 'uRing', 'uT', 'uSize', 'uGlow', 'uLight', 'uRim', 'uFade', 'uA', 'uB', 'uC', 'uS2', 'uS3', 'uS4'].forEach((n) => { uniforms[n] = gl.getUniformLocation(program, n); });
      return true;
    }
    const available = setup();

    // ---------- each frame ----------
    let active = false, playing = false, raf = 0, last = 0, lastHeard = 0;
    let clock = Math.random() * 100, turn = Math.random() * 6, energy = 0, heardEnergy = 0, fade = 0, high = 0;
    let ringAge = RING_SECONDS, ringPower = 0, lastRing = 0, bassWas = 0;
    const colours = [[1, 0.82, 0.25], [1, 0.7, 0.3], [0.95, 0.55, 0.3]];
    const coloursTo = colours.map((c) => [...c]);

    function step(dt, now) {
      const ease = (v, to, tau) => v + (to - v) * (1 - Math.exp(-dt / tau));
      const hearing = playing && now - lastHeard < SILENCE_MS;
      const steps = Math.max(1, Math.ceil(dt / 0.006)), h = dt / steps;
      for (let i = 0; i < steps; i++) {
        pull(swell, hearing ? bassEar.value : 0, SWELL_SPRING, h);
        parts.forEach((part) => pull(part.spring, hearing ? part.ear.value : 0, PART_SPRING, h));
      }
      energy = ease(energy, hearing ? heardEnergy : 0, 1.2);
      high = ease(high, hearing ? (parts[3].ear.value + parts[8].ear.value + parts[9].ear.value) / 3 : 0, 0.18);
      // Its own drift is slow and small: nearly all the movement you see is the music's.
      clock += dt * (playing ? 0.14 + 0.5 * energy : 0) * CALM;
      turn += dt * (playing ? 0.03 + 0.08 * energy : 0) * CALM;
      ringAge += dt;
      fade = ease(fade, 1, 0.3);
      colours.forEach((c, i) => c.forEach((v, k) => { c[k] = ease(v, coloursTo[i][k], 0.8); }));

      shape.fill(0);
      let spread = 0;
      parts.forEach((part, i) => {
        const push = part.spring.y * PART_PUSH * CALM, a = turn + (i / parts.length) * Math.PI * 2;
        spread += push;
        for (let k = 2; k <= 4; k++) {
          shape[(k - 2) * 2] += push * Math.cos(k * a);
          shape[(k - 2) * 2 + 1] += push * Math.sin(k * a);
        }
      });
      for (let i = 0; i < 6; i++) shape[i] *= 2 / parts.length;
      // Enough drift of its own to look alive in a quiet moment.
      shape[0] += LIVING * Math.sin(clock * 0.7);
      shape[1] += LIVING * Math.cos(clock * 0.53);
      shape[2] += LIVING * 0.7 * Math.sin(clock * 0.41 + 1);
      shape[3] += LIVING * 0.7 * Math.cos(clock * 0.61 + 2);
      return spread / parts.length;
    }

    // Paused, it comes to rest and then nothing runs at all.
    function settled() {
      if (playing || Math.abs(swell.y) > 0.002 || Math.abs(swell.v) > 0.01 || fade < 0.995 || ringAge < RING_SECONDS) return false;
      if (parts.some((p) => Math.abs(p.spring.y) > 0.002 || Math.abs(p.spring.v) > 0.01)) return false;
      return colours.every((c, i) => c.every((v, k) => Math.abs(v - coloursTo[i][k]) < 0.002));
    }

    function paint(spread) {
      const kick = Math.max(0, swell.y);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(uniforms.uRes, canvas.width, canvas.height);
      gl.uniform1f(uniforms.uT, clock);
      gl.uniform1f(uniforms.uSize, 0.54 * (1 + SWELL * CALM * swell.y + 0.45 * spread));
      gl.uniform2f(uniforms.uS2, shape[0], shape[1]);
      gl.uniform2f(uniforms.uS3, shape[2], shape[3]);
      gl.uniform2f(uniforms.uS4, shape[4], shape[5]);
      gl.uniform1f(uniforms.uGlow, 0.24 + 0.3 * kick * CALM + 0.1 * energy);
      gl.uniform1f(uniforms.uLight, 1 + (0.15 * kick + 0.06 * energy) * CALM);
      gl.uniform1f(uniforms.uRim, 0.26 + 0.42 * high * CALM);
      const ring = Math.max(0, 1 - ringAge / RING_SECONDS);
      gl.uniform2f(uniforms.uRing, (ringAge / RING_SECONDS) * 1.25, ring * ring * ringPower * 0.3 * CALM);
      gl.uniform1f(uniforms.uFade, fade);
      gl.uniform3fv(uniforms.uA, colours[0]);
      gl.uniform3fv(uniforms.uB, colours[1]);
      gl.uniform3fv(uniforms.uC, colours[2]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    function frame(now) {
      raf = 0;
      if (!active || !uniforms) return;
      const passed = now - last;
      if (passed >= FRAME_MS) {
        last = now;
        const spread = step(Math.min(0.05, passed / 1000), now);
        paint(spread);
        if (settled()) return;
      }
      raf = requestAnimationFrame(frame);
    }

    function run() {
      if (raf || !active || !uniforms) return;
      last = performance.now() - FRAME_MS;
      raf = requestAnimationFrame(frame);
    }

    function show(on) {
      if (on === active) return;
      active = on;
      if (on) run();
      else if (raf) { cancelAnimationFrame(raf); raf = 0; }
    }

    // The levels the page reports (32 bands, bass first), and the overall loudness from 0 to 1.
    function hear(b, loudness) {
      const now = performance.now(), dt = Math.min(0.2, Math.max(0.01, (now - (lastHeard || now - 33)) / 1000));
      lastHeard = now;
      const level = ([from, to]) => {
        let sum = 0;
        for (let i = from; i <= to; i++) sum += b[i];
        return Math.log(1e-5 + sum / (to - from + 1) / 100000);
      };
      listen(bassEar, level(BASS), dt);
      parts.forEach((part) => listen(part.ear, level(part.bands), dt));
      heardEnergy = loudness;
      if (bassEar.value > 0.6 && bassWas <= 0.6 && now - lastRing > RING_REST_MS) {
        ringAge = 0;
        ringPower = bassEar.value;
        lastRing = now;
      }
      bassWas = bassEar.value;
      run();
    }

    new ResizeObserver(() => {
      const scale = Math.min(devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * scale));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * scale));
      if (active && uniforms) paint(0);
      run();
    }).observe(canvas, { box: 'device-pixel-content-box' }); // (also when telnes is drawn larger: size.js)

    // A graphics driver can reset: the drawing comes back by itself when it does.
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); uniforms = null; });
    canvas.addEventListener('webglcontextrestored', () => { if (setup()) run(); });

    return {
      available,
      show,
      hear,
      setPlaying(on) { if (on !== playing) { playing = on; run(); } },
      setColours(list) { list.forEach((c, i) => { coloursTo[i] = c; }); run(); },
    };
  }

  return { create };
})();
