'use strict';

// Sphere: the visualizer of NoCopyrightSounds' videos, a ball made of dots, seen from the front.
// A square grid of dots is laid over the middle. Every dot is then pushed straight out from the
// centre until it sits on the ball's surface, so with no sound, when the grid is flat, they all land
// on the ball's outline: a ring. Sound lifts the grid towards the viewer, unevenly, in slowly drifting
// lumps. A lifted dot near the middle ends up on the front of the ball, not on its outline, so the
// louder it is the more dots spill inward from the ring, and the ring itself grows and thickens.
// The dots are drawn so that overlapping ones don't add up, then given a soft glow.
// With no sound it shrinks to its thin ring and comes to rest, and then nothing runs at all.
const VisSphere = (() => {
  const FRAME_MS = 1000 / 60 - 2; // no faster than this, whatever the monitor's rate
  const CALM = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.4 : 1;
  const SILENCE_MS = 300;
  const FEWEST = 80, MOST = 300; // dots along each side of the grid: more on a bigger canvas
  const SIZE = 0.8; // the ball at its largest, as a part of the canvas's half-height
  const SMALLEST = 0.75; // its size in silence, as a part of that
  const LUMPS = 0.2, LUMPS_ACROSS = 4; // how far the lumps move a dot, and how many fit across the grid
  const DRIFT = 0.75; // how fast the lumps change, per second, at full loudness
  const RISE_S = 0.04, FALL_S = 0.1;

  const DOTS_VERTEX = `#version 300 es
    in vec2 cell; // the dot's place in the grid, 0 to 1 each way
    uniform float uTime, uLevel, uRadius, uSoft, uLumps, uPoint;
    uniform vec2 uFit;
    float pick(vec3 p) {
      p = fract(p * vec3(0.1031, 0.1030, 0.0973));
      p += dot(p, p.yxz + 33.33);
      return fract((p.x + p.y) * p.z);
    }
    // A smooth lumpy value from 0 to 1 that changes from place to place and with time.
    float lump(vec3 p) {
      vec3 i = floor(p), f = fract(p);
      f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
      float near = mix(mix(pick(i), pick(i + vec3(1, 0, 0)), f.x), mix(pick(i + vec3(0, 1, 0)), pick(i + vec3(1, 1, 0)), f.x), f.y);
      float far = mix(mix(pick(i + vec3(0, 0, 1)), pick(i + vec3(1, 0, 1)), f.x), mix(pick(i + vec3(0, 1, 1)), pick(i + vec3(1, 1, 1)), f.x), f.y);
      return mix(near, far, f.z);
    }
    void main() {
      vec3 at = vec3(cell * ${LUMPS_ACROSS.toFixed(1)}, uTime);
      float n = ((lump(at) + 0.5 * lump(at * 1.5 + 17.0) + 0.25 * lump(at * 2.25 + 41.0)) / 1.75 * 2.0 - 1.0) * uLumps;
      // On the flat grid, nudged by the lumps, and lifted towards the viewer by the sound.
      vec3 p = vec3(cell - 0.5 + n, (n + 0.5 * uLumps) * uLevel);
      float d = max(length(p), 0.0001), inside = min(d, uRadius);
      // Out to the ball's surface. Dots that were already near it go most of the way, which is what
      // gives the ring its soft inner edge.
      float pull = 1.0 - clamp((inside - (uRadius - uSoft)) / uSoft, 0.0, 1.0);
      vec2 on = p.xy / d * (inside + pull * (uRadius - inside));
      gl_Position = vec4(on.x * uFit.x, -on.y * uFit.y, 0.0, 1.0);
      gl_PointSize = uPoint;
    }`;
  const DOTS_FRAGMENT = `#version 300 es
    precision highp float;
    uniform float uPoint;
    out vec4 colour;
    void main() { colour = vec4(clamp((0.5 - length(gl_PointCoord - 0.5)) * uPoint, 0.0, 1.0)); }`;
  const WHOLE_VERTEX = `#version 300 es
    in vec2 corner;
    out vec2 uv;
    void main() { uv = corner * 0.5 + 0.5; gl_Position = vec4(corner, 0.0, 1.0); }`;
  const BLUR_FRAGMENT = `#version 300 es
    precision highp float;
    uniform sampler2D uFrom;
    uniform vec2 uStep;
    in vec2 uv;
    out vec4 colour;
    void main() {
      float sum = 0.0, total = 0.0;
      for (int k = -6; k <= 6; k++) { float w = exp(-0.125 * float(k * k)); sum += w * texture(uFrom, uv + uStep * float(k)).r; total += w; }
      colour = vec4(sum / total);
    }`;
  const LAST_FRAGMENT = `#version 300 es
    precision highp float;
    uniform sampler2D uDots, uGlow;
    uniform vec3 uColour;
    uniform float uFade;
    in vec2 uv;
    out vec4 colour;
    void main() {
      float v = min(1.0, max(texture(uGlow, uv).r * 1.5, texture(uDots, uv).r)) * uFade;
      colour = vec4(uColour * v, v);
    }`;

  function create(canvas) {
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, powerPreference: 'low-power' });
    let kit = null, side = 0, pictures = null;

    function program(vertex, fragment, names) {
      const compile = (type, source) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, source);
        gl.compileShader(s);
        return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
      };
      const vs = compile(gl.VERTEX_SHADER, vertex), fs = compile(gl.FRAGMENT_SHADER, fragment);
      if (!vs || !fs) return null;
      const p = gl.createProgram();
      gl.attachShader(p, vs);
      gl.attachShader(p, fs);
      gl.bindAttribLocation(p, 0, vertex === DOTS_VERTEX ? 'cell' : 'corner');
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
      const at = { program: p };
      names.forEach((n) => { at[n] = gl.getUniformLocation(p, n); });
      return at;
    }

    function setup() {
      if (!gl) return false;
      const dots = program(DOTS_VERTEX, DOTS_FRAGMENT, ['uTime', 'uLevel', 'uRadius', 'uSoft', 'uLumps', 'uPoint', 'uFit']);
      const blur = program(WHOLE_VERTEX, BLUR_FRAGMENT, ['uFrom', 'uStep']);
      const last = program(WHOLE_VERTEX, LAST_FRAGMENT, ['uDots', 'uGlow', 'uColour', 'uFade']);
      if (!dots || !blur || !last) return false;
      const whole = gl.createVertexArray();
      gl.bindVertexArray(whole);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      const grid = gl.createVertexArray(), cells = gl.createBuffer();
      gl.bindVertexArray(grid);
      gl.bindBuffer(gl.ARRAY_BUFFER, cells);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.clearColor(0, 0, 0, 0);
      kit = { dots, blur, last, whole, grid, cells };
      side = 0;
      pictures = null;
      return true;
    }
    const available = setup();

    // Three pictures the size of the canvas: the dots, and the two steps of softening them.
    function picture(w, h) {
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const frame = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      return { texture, frame };
    }

    function fit() {
      const w = canvas.width, h = canvas.height;
      if (pictures && pictures.w === w && pictures.h === h) return;
      if (pictures) pictures.all.forEach((p) => { gl.deleteTexture(p.texture); gl.deleteFramebuffer(p.frame); });
      pictures = { w, h, all: [picture(w, h), picture(w, h), picture(w, h)] };
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      // As many dots as the size can show.
      const wanted = Math.max(FEWEST, Math.min(MOST, Math.round(Math.min(w, h) * 0.5)));
      if (wanted === side) return;
      side = wanted;
      const cells = new Float32Array(side * side * 2);
      for (let y = 0, k = 0; y < side; y++) for (let x = 0; x < side; x++) { cells[k++] = x / (side - 1); cells[k++] = y / (side - 1); }
      gl.bindBuffer(gl.ARRAY_BUFFER, kit.cells);
      gl.bufferData(gl.ARRAY_BUFFER, cells, gl.STATIC_DRAW);
    }

    // ---------- each frame ----------
    let active = false, playing = false, raf = 0, last = 0, lastHeard = 0;
    let clock = Math.random() * 100, level = 0, heard = 0, fade = 0;
    const colour = [1, 0.82, 0.25], colourTo = [...colour];

    function step(dt, now) {
      const ease = (v, to, tau) => v + (to - v) * (1 - Math.exp(-dt / tau));
      const hearing = playing && now - lastHeard < SILENCE_MS, to = hearing ? heard : 0;
      level = ease(level, to, to > level ? RISE_S : FALL_S);
      // The lumps drift only while there's sound, faster when it's louder.
      clock += dt * (hearing ? DRIFT * (0.35 + 0.65 * level) : 0) * CALM;
      fade = ease(fade, 1, 0.3);
      for (let k = 0; k < 3; k++) colour[k] = ease(colour[k], colourTo[k], 0.8);
    }

    function settled(now) {
      if (playing && now - lastHeard < SILENCE_MS) return false;
      return level < 0.002 && fade > 0.995 && colour.every((v, k) => Math.abs(v - colourTo[k]) < 0.002);
    }

    function paint() {
      const w = canvas.width, h = canvas.height, m = Math.min(w, h);
      if (w < 2 || h < 2) return;
      fit();
      const [dots, across, both] = pictures.all, amount = level * CALM;
      gl.viewport(0, 0, w, h);
      // The dots, where overlapping ones show as one and don't add up.
      gl.bindFramebuffer(gl.FRAMEBUFFER, dots.frame);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.MAX);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(kit.dots.program);
      gl.bindVertexArray(kit.grid);
      gl.uniform1f(kit.dots.uTime, clock);
      gl.uniform1f(kit.dots.uLevel, amount);
      gl.uniform1f(kit.dots.uRadius, SMALLEST + (1 - SMALLEST) * amount);
      gl.uniform1f(kit.dots.uSoft, Math.pow(amount + 3, 2) * 0.032);
      gl.uniform1f(kit.dots.uLumps, LUMPS);
      gl.uniform1f(kit.dots.uPoint, 2 * Math.max(0.6, 0.0016 * m) + 2);
      gl.uniform2f(kit.dots.uFit, SIZE * m / w, SIZE * m / h);
      gl.drawArrays(gl.POINTS, 0, side * side);
      gl.disable(gl.BLEND);
      // Softened across, then up and down, for the glow.
      const reach = 0.01 * m / 2;
      gl.useProgram(kit.blur.program);
      gl.bindVertexArray(kit.whole);
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform1i(kit.blur.uFrom, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, across.frame);
      gl.bindTexture(gl.TEXTURE_2D, dots.texture);
      gl.uniform2f(kit.blur.uStep, reach / w, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, both.frame);
      gl.bindTexture(gl.TEXTURE_2D, across.texture);
      gl.uniform2f(kit.blur.uStep, 0, reach / h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      // The dots over their glow, in the cover's colour.
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(kit.last.program);
      gl.bindTexture(gl.TEXTURE_2D, dots.texture);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, both.texture);
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform1i(kit.last.uDots, 0);
      gl.uniform1i(kit.last.uGlow, 1);
      gl.uniform3f(kit.last.uColour, colour[0], colour[1], colour[2]);
      gl.uniform1f(kit.last.uFade, fade);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    function frame(now) {
      raf = 0;
      if (!active || !kit) return;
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
      if (raf || !active || !kit) return;
      last = performance.now() - FRAME_MS;
      raf = requestAnimationFrame(frame);
    }

    new ResizeObserver(() => {
      const scale = Math.min(devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * scale));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * scale));
      if (active && kit) paint();
      run();
    }).observe(canvas, { box: 'device-pixel-content-box' }); // (also when telnes is drawn larger: size.js)

    // A graphics driver can reset: the drawing comes back by itself when it does.
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); kit = null; });
    canvas.addEventListener('webglcontextrestored', () => { if (setup()) run(); });

    return {
      available,
      show(on) {
        if (on === active) return;
        active = on;
        if (on) run();
        else if (raf) { cancelAnimationFrame(raf); raf = 0; }
      },
      // Only the overall loudness, from 0 to 1, moves it. (The levels by pitch aren't used.)
      hear(b, loudness) {
        lastHeard = performance.now();
        heard = Math.min(1, Math.max(0, (loudness - 0.12) * 1.5));
        run();
      },
      setPlaying(on) { if (on !== playing) { playing = on; run(); } },
      // The cover's main colour, a little towards white so the dots stay bright on dark covers.
      setColours(list) { list[0].forEach((v, k) => { colourTo[k] = v + (1 - v) * 0.2; }); run(); },
    };
  }

  return { create };
})();
