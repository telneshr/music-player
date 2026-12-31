'use strict';

// How a playlist cover is drawn from its recipe (covers.js keeps the recipes, covereditor.js changes them).
// A cover made long ago has to look the same for ever: DEFAULTS says what a recipe means that doesn't name a thing, and
// a thing added later gets the default that draws what was drawn without it. tests/covers.test.cjs compares every
// stroke with how telnes 1.4.0 drew.
const CoverDraw = (() => {
  // (The first two lines are always written; of the rest only what differs, so a recipe stays small.)
  const FIRST = { style: 'Plain', seed: 1, bg: '#121212', fg: '#ffd23f', txt: '#f4f4f5', text: '', font: 'Manrope', size: 70, pos: 'bottom', align: 'left', outline: false };
  const LATER = {
    fill: 'flat', bg2: '#5b1e3a', angle: 160, // flat, line or round (a gradient), pic (a picture)
    pic: '', picX: 50, picY: 50, zoom: 100, dim: 0, blur: 0, tone: '', // tone: '', grey or duo (in the cover's own colours)
    shapeSize: 100, amount: 100, turn: 0, strength: 100,
    line2: '', size2: 45, caps: false, spacing: 0, leading: 112, tilt: 0, shadow: true, x: 50, y: 50, // x and y: with pos "free"
    icon: '', iconCol: '#f4f4f5', iconSize: 30, iconX: 50, iconY: 35,
    grain: 100,
  };
  const DEFAULTS = { ...FIRST, ...LATER };
  const full = (design) => ({ ...DEFAULTS, ...design });
  /** The recipe as it's kept: without what is as it always was, and without a picture that isn't used. */
  function tidy(design) {
    const d = { ...design };
    if (d.fill === 'pic' && !d.pic) delete d.fill;
    if (d.fill !== 'pic') ['pic', 'picX', 'picY', 'zoom', 'dim', 'blur', 'tone'].forEach((k) => { delete d[k]; });
    for (const k of Object.keys(LATER)) if (d[k] === LATER[k]) delete d[k];
    return d;
  }

  const FONTS = [['Manrope', 'Manrope', 800], ['Unbounded', 'Unbounded', 700], ['Playfair Display', 'Playfair', 700], ['Oswald', 'Oswald', 700], ['Caveat', 'Caveat', 700], ['telnes Script', 'telnes script', 700]];

  const random = (seed) => () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const circle = (c, x, y, r) => { c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); };
  const count = (n, amount) => Math.max(1, Math.round(n * amount));

  // ---------- the shapes ----------
  // o.size and o.amount are 1 unless the person changed them. (The first eight have to take their random numbers in
  // the same order as ever.)
  const STYLES = {
    Plain: () => {},
    Circles: (c, S, r, fg, bg, o) => {
      for (let i = 0, n = count(7, o.amount); i < n; i++) { c.globalAlpha = 0.35 + r() * 0.65; circle(c, r() * S, r() * S, S * (0.06 + r() * 0.2) * o.size); }
    },
    Stripes: (c, S, r, fg, bg, o) => {
      c.save(); c.translate(S / 2, S / 2); c.rotate((-0.25 + r() * 0.5) * Math.PI); c.translate(-S, -S);
      const w = S * (0.07 + r() * 0.07) * o.size, step = Math.max(w * 1.15, w * 2 / o.amount);
      for (let x = 0; x < S * 2; x += step) c.fillRect(x, 0, w, S * 2);
      c.restore();
    },
    Blocks: (c, S, r, fg, bg, o) => {
      const n = Math.max(2, Math.round(4 / o.size)), w = S / n, few = Math.max(0.06, 1 - 0.5 * o.amount);
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (r() > few) c.fillRect(x * w, y * w, w, w);
    },
    Sun: (c, S, r, fg, bg, o) => {
      const y = S * (0.42 + r() * 0.14);
      circle(c, S * (0.35 + r() * 0.3), y, S * 0.27 * o.size);
      c.globalAlpha = 0.55;
      c.fillRect(0, S * 0.66 - S * 0.34 * (o.amount - 1), S, S * 0.34 * o.amount);
    },
    Waves: (c, S, r, fg, bg, o) => {
      const n = count(5, o.amount), lift = S * 0.115 * (5 / n), over = S * 0.05, step = Math.max(2, S / 120);
      for (let k = 0; k < n; k++) {
        const base = S * 0.34 + k * lift, phase = r() * 6.3, phase2 = r() * 6.3;
        const size = S * (0.03 + r() * 0.03) * o.size, size2 = S * (0.01 + r() * 0.015) * o.size;
        // Each wave fades out towards its foot, so the layers show through one another.
        const fade = c.createLinearGradient(0, base - size, 0, S);
        fade.addColorStop(0, fg);
        fade.addColorStop(1, fg + '55');
        c.fillStyle = fade;
        c.globalAlpha = 0.34 + k * 0.15 * (5 / n);
        // Drawn past both sides of the cover, so a wave always reaches the edge.
        c.beginPath(); c.moveTo(-over, S + over);
        for (let x = -over; x <= S + over; x += step) {
          c.lineTo(x, base + Math.sin(x / S * 7 + phase) * size + Math.sin(x / S * 17 + phase2) * size2);
        }
        c.lineTo(S + over, S + over); c.closePath(); c.fill();
      }
      c.fillStyle = fg;
    },
    Rings: (c, S, r, fg, bg, o) => {
      const x = S * (0.2 + r() * 0.6), y = S * (0.2 + r() * 0.5);
      c.strokeStyle = fg; c.lineWidth = S * 0.035 * o.size;
      for (let k = 1, n = count(7, o.amount); k <= n; k++) { c.beginPath(); c.arc(x, y, k * S * 0.095 * o.size, 0, Math.PI * 2); c.stroke(); }
    },
    Split: (c, S, r, fg, bg, o) => {
      const a = S * (0.2 + r() * 0.6), b = S * (0.2 + r() * 0.6);
      c.beginPath(); c.moveTo(0, a); c.lineTo(S, b); c.lineTo(S, S); c.lineTo(0, S); c.closePath(); c.fill();
      c.fillStyle = bg; circle(c, S * (0.25 + r() * 0.5), (a + b) / 2, S * 0.1 * o.size);
      for (let i = 1, n = count(1, o.amount); i < n; i++) { c.fillStyle = i % 2 ? fg : bg; circle(c, S * (0.1 + r() * 0.8), S * (0.1 + r() * 0.8), S * 0.07 * o.size); }
    },
    // telnes' own dots: they grow towards one side.
    Halftone: (c, S, r, fg, bg, o) => {
      const n = count(14, o.amount), w = S / n, way = r() * Math.PI * 2, dx = Math.cos(way), dy = Math.sin(way), reach = (Math.abs(dx) + Math.abs(dy)) / 2;
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const at = (((x + 0.5) / n - 0.5) * dx + ((y + 0.5) / n - 0.5) * dy) / reach / 2 + 0.5, size = w * 0.62 * at * o.size;
        if (size > w * 0.05) circle(c, (x + 0.5) * w, (y + 0.5) * w, size);
      }
    },
    Rays: (c, S, r, fg, bg, o) => {
      const x = S * (0.2 + r() * 0.6), y = S * (0.25 + r() * 0.6), n = count(14, o.amount), turn = r() * Math.PI, wide = Math.PI / n * Math.min(1.8, o.size);
      for (let i = 0; i < n; i++) {
        const at = turn + i / n * Math.PI * 2;
        c.beginPath(); c.moveTo(x, y); c.arc(x, y, S * 1.6, at, at + wide); c.closePath(); c.fill();
      }
    },
    Zigzag: (c, S, r, fg, bg, o) => {
      const rows = count(6, o.amount), gap = S / rows, tooth = S * (0.07 + r() * 0.05) * o.size, shift = r() * tooth * 2;
      c.strokeStyle = fg; c.lineWidth = gap * 0.34; c.lineJoin = 'miter';
      for (let k = 0; k <= rows; k++) {
        c.beginPath();
        for (let x = -tooth * 4 - shift, i = 0; x < S + tooth * 4; x += tooth, i++) { const y = k * gap + (i % 2 ? tooth / 2 : -tooth / 2); if (i) c.lineTo(x, y); else c.moveTo(x, y); }
        c.stroke();
      }
    },
    Hills: (c, S, r, fg, bg, o) => {
      const n = count(3, o.amount);
      for (let k = 0; k < n; k++) {
        const base = S * (0.42 + (k + 0.4) / n * 0.46), peaks = 2 + Math.floor(r() * 3) + k;
        c.globalAlpha = 0.3 + 0.7 * (k + 1) / n;
        c.beginPath(); c.moveTo(-S * 0.1, S * 1.05);
        for (let i = 0; i <= peaks * 2; i++) c.lineTo(S * (-0.1 + 1.2 * (i + (i % 2 ? (r() - 0.5) * 0.5 : 0)) / (peaks * 2)), base - (i % 2 ? S * (0.1 + r() * 0.18) * o.size : -S * r() * 0.05));
        c.lineTo(S * 1.1, S * 1.05); c.closePath(); c.fill();
      }
    },
    Arches: (c, S, r, fg, bg, o) => {
      const n = count(5, o.amount), x = S * (0.35 + r() * 0.3), y = S * (0.72 + r() * 0.2), w = S * 0.085 * o.size;
      c.strokeStyle = fg; c.lineWidth = w * 0.62;
      for (let k = 0; k < n; k++) {
        const size = w * (k + 1);
        c.globalAlpha = 1 - 0.6 * k / n;
        c.beginPath(); c.moveTo(x - size, S * 1.05); c.lineTo(x - size, y); c.arc(x, y, size, Math.PI, 0); c.lineTo(x + size, S * 1.05); c.stroke();
      }
    },
    Record: (c, S, r, fg, bg, o) => {
      const x = S * (0.3 + r() * 0.4), y = S * (0.3 + r() * 0.3), size = S * 0.4 * o.size;
      circle(c, x, y, size);
      c.strokeStyle = bg; c.lineWidth = S * 0.004;
      for (let k = 1, n = count(9, o.amount); k <= n; k++) { c.globalAlpha = 0.3 + r() * 0.4; c.beginPath(); c.arc(x, y, size * (0.38 + 0.58 * k / (n + 1)), 0, Math.PI * 2); c.stroke(); }
      c.globalAlpha = 1;
      c.fillStyle = bg; circle(c, x, y, size * 0.33);
      c.fillStyle = fg; circle(c, x, y, size * 0.05);
    },
    Bars: (c, S, r, fg, bg, o) => {
      const n = count(16, o.amount), w = S / n, phase = r() * 6.3, phase2 = r() * 6.3;
      for (let i = 0; i < n; i++) {
        const at = i / n, tall = S * (0.12 + 0.3 * Math.abs(Math.sin(at * 5 + phase)) + 0.16 * Math.abs(Math.sin(at * 13 + phase2)) + r() * 0.08) * o.size;
        c.beginPath(); c.roundRect(i * w + w * 0.18, S - tall, w * 0.64, tall + w, w * 0.32); c.fill();
      }
    },
    Stars: (c, S, r, fg, bg, o) => {
      for (let i = 0, n = count(26, o.amount); i < n; i++) {
        const x = r() * S, y = r() * S, big = r(), size = S * (big > 0.8 ? 0.05 + r() * 0.05 : 0.008 + r() * 0.02) * o.size;
        c.globalAlpha = 0.45 + r() * 0.55;
        c.beginPath();
        for (let k = 0; k < 8; k++) { const at = k * Math.PI / 4, far = k % 2 ? size * 0.28 : size; c[k ? 'lineTo' : 'moveTo'](x + Math.sin(at) * far, y - Math.cos(at) * far); }
        c.closePath(); c.fill();
      }
    },
  };

  function shapes(c, S, d) {
    const put = (to) => {
      to.fillStyle = d.fg;
      if (d.turn) {
        // (Made larger as it turns, so the corners are never empty.)
        const at = d.turn * Math.PI / 180, grow = Math.abs(Math.sin(at)) + Math.abs(Math.cos(at));
        to.save(); to.translate(S / 2, S / 2); to.rotate(at); to.scale(grow, grow); to.translate(-S / 2, -S / 2);
      }
      (STYLES[d.style] || STYLES.Plain)(to, S, random(d.seed), d.fg, d.bg, { size: d.shapeSize / 100, amount: d.amount / 100 });
      if (d.turn) to.restore();
      to.globalAlpha = 1;
    };
    if (d.strength >= 100) { put(c); return; }
    // Fainter as one: drawn apart first, so shapes lying over each other don't show through.
    const apart = document.createElement('canvas');
    apart.width = apart.height = S;
    put(apart.getContext('2d'));
    c.globalAlpha = Math.max(0, d.strength / 100);
    c.drawImage(apart, 0, 0);
    c.globalAlpha = 1;
  }

  // ---------- behind them ----------
  function gradient(c, S, d) {
    const at = d.angle * Math.PI / 180, dx = Math.sin(at), dy = -Math.cos(at), half = S / 2 * (Math.abs(dx) + Math.abs(dy));
    const g = d.fill === 'round' ? c.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S * 0.71)
      : c.createLinearGradient(S / 2 - dx * half, S / 2 - dy * half, S / 2 + dx * half, S / 2 + dy * half);
    g.addColorStop(0, d.bg);
    g.addColorStop(1, d.bg2);
    c.fillStyle = g; c.fillRect(0, 0, S, S);
  }
  /** Where a picture lies: it always fills the cover. `free`: how far it can be moved, across and down. */
  function pictureAt(S, d, picture) {
    const w = picture.naturalWidth || picture.width, h = picture.naturalHeight || picture.height;
    const soft = S * 0.06 * d.blur / 100; // (blurred, it reaches past the edges: they'd turn dark)
    const by = (S + soft * 4) / Math.min(w, h) * Math.max(100, d.zoom) / 100, free = [w * by - S - soft * 4, h * by - S - soft * 4];
    return { x: -soft * 2 - free[0] * d.picX / 100, y: -soft * 2 - free[1] * d.picY / 100, w: w * by, h: h * by, soft, free };
  }
  function drawPicture(c, S, d, picture) {
    const at = pictureAt(S, d, picture), how = [];
    if (d.tone) how.push('grayscale(1)');
    if (at.soft) how.push(`blur(${at.soft}px)`);
    c.save();
    c.imageSmoothingQuality = 'high';
    if (how.length) c.filter = how.join(' ');
    c.drawImage(picture, at.x, at.y, at.w, at.h);
    c.restore();
    if (d.tone === 'duo') {
      // The light parts take the shape colour, the dark parts the background's.
      c.save();
      c.globalCompositeOperation = 'multiply'; c.fillStyle = d.fg; c.fillRect(0, 0, S, S);
      c.globalCompositeOperation = 'lighten'; c.fillStyle = d.bg; c.fillRect(0, 0, S, S);
      c.restore();
    }
    if (d.dim > 0) { c.fillStyle = `rgba(0, 0, 0, ${Math.min(1, d.dim / 100)})`; c.fillRect(0, 0, S, S); }
  }

  // A very fine grain, the same each time for a design, so flat colour looks less digital.
  function addGrain(c, S, d) {
    if (!(d.grain > 0)) return;
    const r = random(d.seed ^ 0x5bd1e995), dots = Math.round(S * 5), size = Math.max(1, S / 500), as = d.grain / 100;
    const [light, dark] = as === 1 ? ['.05', '.06'] : [0.05 * as, 0.06 * as];
    for (let i = 0; i < dots; i++) {
      c.fillStyle = r() > 0.5 ? `rgba(255, 255, 255, ${light})` : `rgba(0, 0, 0, ${dark})`;
      c.fillRect(r() * S, r() * S, size, size);
    }
  }

  // ---------- the icon ----------
  // A sign or an emoji from Windows' own fonts. A sign takes a colour, an emoji has its own.
  const isEmoji = (s) => /\p{Emoji_Presentation}|\uFE0F/u.test(s);
  const iconBox = (S, d) => { const w = S * d.iconSize / 100; return { x: S * d.iconX / 100 - w / 2, y: S * d.iconY / 100 - w / 2, w, h: w }; };
  function drawIcon(c, S, d) {
    const px = S * d.iconSize / 100 * 0.8;
    c.save();
    c.font = `${px}px ${isEmoji(d.icon) ? '"Segoe UI Emoji"' : '"Segoe UI Symbol", "Segoe UI Emoji"'}`;
    c.textAlign = 'center'; c.textBaseline = 'alphabetic';
    c.fillStyle = d.iconCol;
    // (In the middle by what is really drawn: each sign sits at its own height in the font.)
    const m = c.measureText(d.icon);
    c.fillText(d.icon, S * d.iconX / 100, S * d.iconY / 100 + ((m.actualBoundingBoxAscent || 0) - (m.actualBoundingBoxDescent || 0)) / 2);
    c.restore();
  }

  // ---------- the text ----------
  function fontFor(design, px) {
    const f = FONTS.find((x) => x[0] === design.font) || FONTS[0];
    return `${f[2]} ${px}px "${f[0]}"`;
  }
  const spaced = (c, d, px) => { if (d.spacing) c.letterSpacing = px * d.spacing / 100 + 'px'; };

  // Wraps the text to the width, making it smaller until it fits on four lines.
  function layoutText(c, d, text, S) {
    const words = text.trim().split(/\s+/).filter(Boolean);
    const maxW = S * 0.84;
    for (let px = Math.round(S * 0.16 * d.size / 100); px >= 10; px -= 2) {
      c.font = fontFor(d, px);
      spaced(c, d, px);
      const lines = [];
      let line = '', fits = true;
      for (const w of words) {
        if (c.measureText(w).width > maxW) { fits = false; break; }
        const next = line ? line + ' ' + w : w;
        if (line && c.measureText(next).width > maxW) { lines.push(line); line = w; } else line = next;
      }
      if (line) lines.push(line);
      if (fits && lines.length <= 4) return { lines, px };
    }
    return { lines: [text.slice(0, 40)], px: 10 };
  }

  const said = (d, text) => (d.caps ? text.toLocaleUpperCase() : text);
  const hasText = (d) => !!(d.text.trim() || d.line2.trim());
  /** Where the text goes: its lines, their size and the first one's place. */
  function layout(c, S, d) {
    const main = d.text.trim() ? layoutText(c, d, said(d, d.text), S) : { lines: [], px: Math.round(S * 0.16 * d.size / 100) };
    const { lines, px } = main, lh = px * (d.leading / 100), pad = S * 0.08;
    const at = { lines, px, lh, h: lines.length * lh, second: '', px2: 0, gap: 0 };
    if (d.line2.trim()) {
      at.second = said(d, d.line2.trim());
      at.gap = lines.length ? px * 0.12 : 0;
      for (at.px2 = Math.max(S * 0.02, px * d.size2 / 100); at.px2 > S * 0.02; at.px2 *= 0.94) {
        c.font = fontFor(d, at.px2);
        spaced(c, d, at.px2);
        if (c.measureText(at.second).width <= S * 0.84) break;
      }
      at.h += at.gap + at.px2 * 1.12;
    }
    at.top = d.pos === 'top' ? pad : d.pos === 'middle' ? (S - at.h) / 2 : d.pos === 'free' ? S * d.y / 100 - at.h / 2 : S - pad - at.h;
    at.x = d.align === 'center' ? S / 2 : d.align === 'right' ? S * 0.92 : S * 0.08;
    if (d.pos === 'free') {
      const w = width(c, d, at);
      at.x = S * d.x / 100 + (d.align === 'center' ? 0 : d.align === 'right' ? w / 2 : -w / 2);
    }
    return at;
  }
  function width(c, d, at) {
    c.font = fontFor(d, at.px); spaced(c, d, at.px);
    let w = Math.max(0, ...at.lines.map((l) => c.measureText(l).width));
    if (at.second) { c.font = fontFor(d, at.px2); spaced(c, d, at.px2); w = Math.max(w, c.measureText(at.second).width); }
    return w;
  }
  /** The box the text fills, for picking it up with the mouse. Null without text. */
  function textBox(canvas, design) {
    const S = canvas.width, d = full(design), c = canvas.getContext('2d');
    if (!hasText(d)) return null;
    c.save();
    const at = layout(c, S, d), w = width(c, d, at);
    c.restore();
    return { x: d.align === 'center' ? at.x - w / 2 : d.align === 'right' ? at.x - w : at.x, y: at.top, w, h: at.h };
  }

  const isLight = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 150;
  };

  function drawText(c, S, d) {
    const own = d.spacing || d.tilt; // (letters apart and a turn mustn't stay on the canvas)
    if (own) c.save();
    const at = layout(c, S, d), { px, lh, top, x } = at, pad = S * 0.08;

    // Gentle shading behind the text, so it stays readable on busy shapes.
    const light = isLight(d.txt), shade = light ? '0, 0, 0' : '255, 255, 255';
    if (!d.outline && d.shadow && d.pos !== 'middle' && d.pos !== 'free') {
      const reach = Math.min(S, at.h + pad + S * 0.22);
      const g = d.pos === 'top' ? c.createLinearGradient(0, 0, 0, reach) : c.createLinearGradient(0, S, 0, S - reach);
      g.addColorStop(0, `rgba(${shade}, ${light ? 0.5 : 0.42})`);
      g.addColorStop(1, `rgba(${shade}, 0)`);
      c.fillStyle = g;
      c.fillRect(0, d.pos === 'top' ? 0 : S - reach, S, reach);
    }
    if (d.tilt) {
      const w = width(c, d, at), mx = d.align === 'center' ? x : d.align === 'right' ? x - w / 2 : x + w / 2, my = top + at.h / 2;
      c.translate(mx, my); c.rotate(d.tilt * Math.PI / 180); c.translate(-mx, -my);
    }
    c.shadowColor = d.outline || !d.shadow ? 'transparent' : `rgba(${shade}, .4)`;
    c.shadowBlur = px * 0.22;
    c.shadowOffsetY = px * 0.03;

    const write = (l, y, size) => {
      if (d.outline) {
        // Built like the telnes logo: a thick stroke behind, the letters on top.
        c.lineJoin = 'round'; c.lineWidth = size * 0.2; c.strokeStyle = d.txt === '#121212' ? '#ffffff' : '#111111';
        c.strokeText(l, x, y);
      }
      c.fillStyle = d.txt;
      c.fillText(l, x, y);
    };
    c.font = fontFor(d, px);
    spaced(c, d, px);
    c.textAlign = d.align === 'center' ? 'center' : d.align === 'right' ? 'right' : 'left';
    c.textBaseline = 'top';
    at.lines.forEach((l, i) => write(l, top + i * lh, px));
    if (at.second) {
      c.font = fontFor(d, at.px2);
      spaced(c, d, at.px2);
      write(at.second, top + at.lines.length * lh + at.gap, at.px2);
    }
    c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetY = 0;
    if (own) c.restore();
  }

  /** Draws the cover. picture: the loaded picture its recipe names, or null: then its background colour shows. */
  function draw(canvas, design, withText = true, picture = null) {
    const S = canvas.width, c = canvas.getContext('2d'), d = full(design);
    c.globalAlpha = 1;
    if (d.fill === 'line' || d.fill === 'round') gradient(c, S, d);
    else { c.fillStyle = d.bg; c.fillRect(0, 0, S, S); }
    if (d.fill === 'pic' && picture) drawPicture(c, S, d, picture);
    shapes(c, S, d);
    if (!withText) return;
    addGrain(c, S, d);
    if (d.icon) drawIcon(c, S, d);
    if (hasText(d)) drawText(c, S, d);
  }

  const fontReady = (design) => document.fonts.load(fontFor(design, 40), (design.text || 'telnes') + (design.line2 || '')).catch(() => []);

  return { DEFAULTS, FONTS, STYLES: Object.keys(STYLES), full, tidy, draw, fontReady, textBox, iconBox, pictureAt, isEmoji };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = CoverDraw;
