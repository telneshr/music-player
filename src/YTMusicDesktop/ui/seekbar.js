'use strict';

// The seek bars. Each is still a real slider (clicking, dragging and the keys work as before), made
// see-through, with a canvas under it that draws the bar in the way of Material 3's progress bars: a
// plain line (the default), a wave or a row of dots (Settings > Appearance > Seek bar). While a song
// plays, the played part moves smoothly: drawn again each time it has moved a quarter of a pixel (the wave
// and the handle: 60 times a second), and the page sleeps in between, whatever the monitor's rate. Nothing
// is drawn while paused, out of sight or unchanged, and while the app draws lighter for a game the bars move once a second, as before.
// Shared by the main window (index.html) and the mini player (mini.html).
const SeekBar = (() => {
  const LINE = 4, GAP = 4; // the track's thickness; the space either side of the handle and after a wave
  const HANDLE_W = 4, HANDLE_HELD = 2, HANDLE_H = 16; // Material 3's thin handle, thinner while held
  const WAVE_LEN = 40, WAVE_AMP = 3, WAVE_SPEED = 20; // px, px and px a second
  const DOT_STEP = 8, DOT_R = 2, DOT_REST = 1.5, DOT_BIG = 3.5, DOT_GROW = 8, DOT_FADE = 48;
  const MOVE_PX = 0.25, MAX_WAIT = 100; // the least movement worth drawing (screen pixels); ms at most between drawings
  const OFFSET_S = 0.25; // how fast a correction of the position eases out
  const REST = 'rgba(255, 255, 255, .22)';
  const STYLES = ['line', 'wave', 'dots'];
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const bars = [];
  let source = () => null, style = 'line', slow = false, minFrame = 1000 / 60, theme = '#ffd23f', fill = theme;
  let raf = 0, timer = 0, last = 0, lastPos = null, offset = 0, wave = 0, phase = 0;

  // Moves `from` towards `to`, about two thirds of the way in `s` seconds.
  const ease = (from, to, dt, s) => to + (from - to) * Math.exp(-dt / s);
  const near = (a, b) => Math.abs(a - b) < 0.002;

  function init(o) {
    source = o.source;
    if (o.fps) minFrame = 1000 / o.fps;
    setStyle(o.style);
    refresh();
    document.querySelectorAll('.seekbox input[type=range]').forEach(attach);
    document.addEventListener('visibilitychange', kick);
    still.addEventListener('change', kick);
  }

  function attach(input) {
    const canvas = input.parentElement.querySelector('.seekdraw');
    if (!canvas) return;
    const bar = { input, canvas, ctx: canvas.getContext('2d'), w: 0, h: 0, dpr: 1, hover: false, focus: false, held: false, shown: 0, width: HANDLE_W, sig: '' };
    bars.push(bar);
    new ResizeObserver(() => { size(bar); kick(); }).observe(canvas, { box: 'device-pixel-content-box' }); // (also when telnes is drawn larger: size.js)
    const set = (key, value) => () => { bar[key] = value; kick(); };
    input.addEventListener('pointerenter', set('hover', true));
    input.addEventListener('pointerleave', set('hover', false));
    input.addEventListener('pointerdown', set('held', true));
    input.addEventListener('focus', () => { bar.focus = input.matches(':focus-visible'); kick(); });
    input.addEventListener('blur', set('focus', false));
    input.addEventListener('input', kick);
    const letGo = () => {
      if (!bar.held) return;
      bar.held = false;
      kick();
      // (A small ring where it was let go. The mini player has none.)
      const p = Number(input.value) / (Number(input.max) || 1);
      if (typeof Motion !== 'undefined' && !input.disabled) Motion.ripple(canvas, HANDLE_W / 2 + p * (bar.w - HANDLE_W), bar.fill || theme);
    };
    addEventListener('pointerup', letGo);
    addEventListener('pointercancel', letGo);
  }

  function size(bar) {
    const dpr = devicePixelRatio || 1, w = bar.canvas.clientWidth, h = bar.canvas.clientHeight;
    bar.w = w; bar.h = h; bar.dpr = dpr;
    const W = Math.round(w * dpr), H = Math.round(h * dpr);
    if (bar.canvas.width !== W || bar.canvas.height !== H) { bar.canvas.width = W; bar.canvas.height = H; bar.sig = ''; }
  }

  // The accent, after a theme or a cover changed it.
  function refresh() {
    theme = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#ffd23f';
    // (A screen with its own accent, as the Playing screens have, colours the bars on it.)
    bars.forEach((b) => { b.fill = getComputedStyle(b.canvas).getPropertyValue('--accent').trim(); });
    kick();
  }

  function setStyle(value) { style = STYLES.includes(value) ? value : 'line'; kick(); }
  function setSlow(on) { slow = !!on; kick(); }

  function kick() {
    if (timer) { clearTimeout(timer); timer = 0; }
    if (!raf) raf = requestAnimationFrame(frame);
  }

  // The next drawing, in `ms`. Asking for a frame at every refresh would keep a 180 Hz screen's page
  // awake 180 times a second, so it sleeps until just before the one it needs.
  function next(ms) {
    if (raf || timer) return;
    if (ms <= 5) raf = requestAnimationFrame(frame);
    else timer = setTimeout(() => { timer = 0; if (!raf) raf = requestAnimationFrame(frame); }, ms - 4);
  }

  function frame(now) {
    raf = 0;
    if (document.hidden) { last = 0; return; }
    if (last && now - last < minFrame - 2) { next(minFrame - (now - last)); return; }
    const s = source();
    if (!s) return;
    const real = last ? (now - last) / 1000 : 0, dt = Math.min(0.1, real);
    last = now;
    const dur = s.dur > 0 ? s.dur : 0, pos = dur ? Math.min(Math.max(s.pos, 0), dur) : 0;
    // A new report of where the song is moves the bar there gently; a seek or a new song jumps.
    if (lastPos != null) {
      const jump = pos - (lastPos + (s.playing ? real : 0));
      offset = Math.abs(jump) > 1 || slow ? 0 : offset - jump;
    }
    lastPos = pos;
    offset = ease(offset, 0, dt, OFFSET_S);
    if (Math.abs(offset) < 0.001) offset = 0;
    const flowing = s.playing && !slow;
    const shown = slow ? Math.floor(pos) : pos + offset;
    const p = dur ? Math.min(1, Math.max(0, shown / dur)) : 0;
    // The wave lies flat while paused, and stands still for reduced motion and lighter drawing.
    wave = ease(wave, style === 'wave' && s.playing ? 1 : 0, dt, 0.15);
    if (near(wave, Math.round(wave))) wave = Math.round(wave);
    if (style === 'wave' && flowing && !still.matches) phase = (phase + dt * WAVE_SPEED) % WAVE_LEN;

    let busy = (offset !== 0 && !flowing) || (wave !== 0 && wave !== 1);
    let wide = 0; // the widest bar in sight, in screen pixels
    for (const bar of bars) {
      const on = bar.hover || bar.focus || bar.held;
      bar.shown = ease(bar.shown, on ? 1 : 0, dt, 0.05);
      bar.width = ease(bar.width, bar.held ? HANDLE_HELD : HANDLE_W, dt, 0.06);
      if (near(bar.shown, on ? 1 : 0)) bar.shown = on ? 1 : 0; else busy = true;
      if (near(bar.width, bar.held ? HANDLE_HELD : HANDLE_W)) bar.width = bar.held ? HANDLE_HELD : HANDLE_W; else busy = true;
      // While playing, a bar out of sight waits; while paused, frames are rare, so all are kept right.
      if (s.playing && bar.canvas.checkVisibility && !bar.canvas.checkVisibility({ visibilityProperty: true })) continue;
      wide = Math.max(wide, bar.w * bar.dpr);
      const held = bar.held || (bar.focus && s.seeking);
      const max = Number(bar.input.max) || 1;
      paint(bar, held ? Math.min(1, Number(bar.input.value) / max) : p);
    }

    if (busy || (style === 'wave' && flowing)) next(minFrame);
    else if (flowing) {
      const speed = dur ? wide / dur * (1 + Math.abs(offset) / OFFSET_S) : 0; // screen pixels a second
      next(speed ? Math.min(MAX_WAIT, Math.max(minFrame, 1000 * MOVE_PX / speed)) : MAX_WAIT);
    }
    else if (s.playing) timer = setTimeout(() => { timer = 0; kick(); }, 250);
    else last = 0;
  }

  function paint(bar, p) {
    const { ctx, w, h } = bar;
    if (!w || !h) return;
    fill = bar.fill || theme;
    const sig = [p.toFixed(5), style, wave, style === 'wave' ? phase.toFixed(2) : 0, bar.shown.toFixed(3), bar.width.toFixed(2), w, h, fill].join('|');
    if (sig === bar.sig) return;
    bar.sig = sig;
    ctx.setTransform(bar.dpr, 0, 0, bar.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const cy = h / 2, x = HANDLE_W / 2 + p * (w - HANDLE_W);
    const cut = bar.shown * (bar.width / 2 + GAP); // the gap opens as the handle shows
    const played = p > 0 ? x - cut : 0, rest = x + Math.max(cut, style === 'wave' ? GAP : 0);

    if (style === 'dots') dots(ctx, w, cy, x, cut);
    else {
      // The line: the rest under the played part, so the two meet cleanly when there's no handle.
      seg(ctx, style === 'line' && cut < 0.5 ? 0 : rest, w, cy, REST);
      if (style === 'line') seg(ctx, 0, played, cy, fill);
      else waveLine(ctx, played, cy);
    }
    if (bar.shown > 0.01) {
      const hh = Math.min(HANDLE_H, h), hw = bar.width;
      ctx.globalAlpha = bar.shown;
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.roundRect(x - hw / 2, cy - hh / 2, hw, hh, hw / 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  function seg(ctx, a, b, cy, color) {
    if (b - a < 0.5) return;
    const r = LINE / 2;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(a, cy - r, b - a, LINE, Math.min(r, (b - a) / 2));
    ctx.fill();
  }

  function waveLine(ctx, end, cy) {
    const r = LINE / 2, stop = end - r;
    if (stop < r) { seg(ctx, 0, end, cy, fill); return; }
    const amp = WAVE_AMP * wave, k = 2 * Math.PI / WAVE_LEN;
    ctx.beginPath();
    for (let x = r; ; x = Math.min(stop, x + 1)) {
      const y = cy + amp * Math.sin(k * (x - phase));
      if (x === r) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      if (x >= stop) break;
    }
    ctx.lineWidth = LINE;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = fill;
    ctx.stroke();
  }

  // The played part as halftone dots, largest just behind where the song is; the rest as small grey dots.
  function dots(ctx, w, cy, x, cut) {
    const on = new Path2D(), off = new Path2D();
    for (let dx = DOT_STEP / 2; dx < w; dx += DOT_STEP) {
      if (cut > 0.5 && Math.abs(dx - x) < cut) continue;
      const d = x - dx;
      let r;
      if (d < 0) r = DOT_REST;
      else if (d < DOT_GROW) r = DOT_REST + (DOT_BIG - DOT_REST) * d / DOT_GROW;
      else r = DOT_BIG - (DOT_BIG - DOT_R) * Math.min(1, (d - DOT_GROW) / DOT_FADE);
      const path = d < 0 ? off : on;
      path.moveTo(dx + r, cy);
      path.arc(dx, cy, r, 0, 2 * Math.PI);
    }
    ctx.fillStyle = REST; ctx.fill(off);
    ctx.fillStyle = fill; ctx.fill(on);
  }

  return { init, kick, refresh, setStyle, setSlow, STYLES };
})();
