'use strict';

// The blob: one soft, glowing shape that breathes with the music, in the colours of the cover.
// Nothing here follows the music directly. Sound only sets where a few slow values are heading, and
// the shape moves on its own clock, which speeds up and slows down but can never jump.
const VisBlob = (() => {
  const canvas = $('blobCanvas');
  const FRAME_MS = 1000 / 60 - 2; // no faster than this, whatever the monitor's rate
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const VERTEX = 'attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }';
  const FRAGMENT = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
    #else
    precision mediump float;
    #endif
    uniform vec2 uRes;
    uniform float uT, uSize, uAmp, uRipple, uGlow, uFade;
    uniform vec3 uA, uB, uC;

    // The outline: how far out the edge is at each angle. A few slow waves around the circle
    // always join up smoothly, and each drifts at its own pace, so the shape never repeats.
    float outline(float a) {
      float t = uT, r = 0.0;
      r += 0.50 * sin(2.0 * a + t * 0.90 + 1.3 * sin(t * 0.23));
      r += 0.32 * sin(3.0 * a - t * 0.70 + 1.1 * sin(t * 0.31 + 1.0));
      r += 0.20 * sin(4.0 * a + t * 0.50 + 1.7 * sin(t * 0.17 + 2.0));
      r += 0.09 * sin(5.0 * a - t * 1.10 + sin(t * 0.41 + 3.0));
      return 1.0 + uAmp * r + uRipple * sin(7.0 * a + t * 1.7);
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
      float z = sqrt(max(0.0, 1.0 - dot(q, q)));
      vec3 n = normalize(vec3(q, z + 0.001));

      // Colours drifting inside it, like ink in water.
      vec2 p = uv * 1.7 / uSize;
      float f1 = sin(p.x * 1.1 + uT * 0.55 + 1.7 * sin(p.y * 0.9 - uT * 0.37));
      float f2 = sin(p.y * 1.2 - uT * 0.43 + 1.7 * sin(p.x * 0.8 + uT * 0.29 + 2.0));
      vec3 col = mix(uA, uB, smoothstep(-0.9, 0.9, f1));
      col = mix(col, uC, 0.8 * smoothstep(-0.3, 1.0, f2));

      // Soft light from above, with shade underneath, a rim where light gathers, and a faint sheen.
      vec3 light = normalize(vec3(-0.42, 0.62, 0.72));
      float lit = 0.5 + 0.5 * dot(n, light);
      // Shade leans warm and deep rather than just darker, which turns yellow into a muddy olive.
      col = mix(col * vec3(0.62, 0.36, 0.58), col * 1.12, lit * lit);
      float rim = pow(1.0 - z, 3.0);
      col += mix(uB, vec3(1.0), 0.3) * rim * 0.34;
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
    ['uRes', 'uT', 'uSize', 'uAmp', 'uRipple', 'uGlow', 'uFade', 'uA', 'uB', 'uC'].forEach((n) => { uniforms[n] = gl.getUniformLocation(program, n); });
    return true;
  }
  const available = setup();

  // ---------- movement ----------
  let active = false, playing = false, raf = 0, last = 0;
  let clock = Math.random() * 100, speed = 0, bass = 0, mid = 0, high = 0, energy = 0, fade = 0;
  const heading = { bass: 0, mid: 0, high: 0 };
  const colours = [[1, 0.82, 0.25], [1, 0.7, 0.3], [0.95, 0.55, 0.3]];
  const coloursTo = colours.map((c) => [...c]);

  function step(dt) {
    const ease = (v, to, tau) => v + (to - v) * (1 - Math.exp(-dt / tau));
    const toBass = playing ? heading.bass : 0, toMid = playing ? heading.mid : 0, toHigh = playing ? heading.high : 0;
    bass = ease(bass, toBass, toBass > bass ? 0.16 : 0.45);
    mid = ease(mid, toMid, toMid > mid ? 0.35 : 0.7);
    high = ease(high, toHigh, 0.5);
    energy = ease(energy, (toBass + toMid + toHigh) / 3, 1.4);
    speed = ease(speed, playing ? 0.32 + 0.75 * energy : 0, 0.9);
    clock += dt * speed * (calm ? 0.3 : 1);
    fade = ease(fade, 1, 0.3);
    colours.forEach((c, i) => c.forEach((v, k) => { c[k] = ease(v, coloursTo[i][k], 0.8); }));
  }

  // Paused, it slows to stillness and then nothing runs at all.
  function settled() {
    if (playing || speed > 0.003 || bass > 0.003 || fade < 0.995) return false;
    return colours.every((c, i) => c.every((v, k) => Math.abs(v - coloursTo[i][k]) < 0.002));
  }

  function paint() {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(uniforms.uRes, canvas.width, canvas.height);
    gl.uniform1f(uniforms.uT, clock);
    gl.uniform1f(uniforms.uSize, 0.55 + (calm ? 0.025 : 0.065) * bass);
    gl.uniform1f(uniforms.uAmp, 0.085 + 0.115 * mid);
    gl.uniform1f(uniforms.uRipple, 0.003 + 0.011 * high);
    gl.uniform1f(uniforms.uGlow, 0.3 + 0.2 * bass);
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
      step(Math.min(0.05, passed / 1000));
      paint();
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

  new ResizeObserver(() => {
    const scale = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * scale));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * scale));
    if (active && uniforms) paint();
    run();
  }).observe(canvas);

  // A graphics driver can reset: the drawing comes back by itself when it does.
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); uniforms = null; });
  canvas.addEventListener('webglcontextrestored', () => { if (setup()) run(); });

  return {
    available,
    show,
    setPlaying(on) { if (on !== playing) { playing = on; run(); } },
    // Levels from 0 to 1, bass to treble.
    feed(levels) {
      heading.bass = levels[0];
      heading.mid = (levels[1] + levels[2]) / 2;
      heading.high = (levels[3] + levels[4]) / 2;
    },
    setColours(list) { list.forEach((c, i) => { coloursTo[i] = c; }); run(); },
  };
})();
