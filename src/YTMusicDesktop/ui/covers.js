'use strict';

// Playlist covers made in the app. Each is saved as a small recipe (shapes, colours, text) on this
// PC and drawn when needed. Nothing is changed on YouTube or Spotify, and a cover is never drawn over theirs.
// Kept by the playlist's id: YouTube's as it is, Spotify's with "sp:" before it, telnes' own (mixes.js) with "m:". The two halves of a linked playlist
// (pllink.js) share theirs: made or taken away for one, it's so for both, and one made before they were linked shows
// on the other too.
const Covers = (() => {
  const KEY = 'telnes.covers';
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { saved = {}; }
  // The same playlist is "VL…" on some screens and plain on others: all use the plain id.
  const plainId = (id) => String(id || '').replace(/^VL/, '');
  saved = Object.fromEntries(Object.entries(saved).map(([k, v]) => [plainId(k), v]));
  // The other half of a linked playlist, or ''.
  let other = () => '';
  const twinOf = (id) => plainId(other(id));
  const designOf = (id) => saved[id] || saved[twinOf(id)];
  const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* not saved */ } };

  const PALETTE = ['#ffd23f', '#ff5c5c', '#f472b6', '#a78bfa', '#5cc8ff', '#34d399', '#f4f4f5', '#121212', '#1e3a5f', '#5b1e3a'];
  const FONTS = [['Manrope', 'Manrope', 800], ['Unbounded', 'Unbounded', 700], ['Playfair Display', 'Playfair', 700], ['Oswald', 'Oswald', 700], ['Caveat', 'Caveat', 700], ['telnes Script', 'telnes script', 700]];

  const random = (seed) => () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const circle = (c, x, y, r) => { c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); };

  const STYLES = {
    Plain: () => {},
    Circles: (c, S, r) => {
      for (let i = 0; i < 7; i++) { c.globalAlpha = 0.35 + r() * 0.65; circle(c, r() * S, r() * S, S * (0.06 + r() * 0.2)); }
    },
    Stripes: (c, S, r) => {
      c.save(); c.translate(S / 2, S / 2); c.rotate((-0.25 + r() * 0.5) * Math.PI); c.translate(-S, -S);
      const w = S * (0.07 + r() * 0.07);
      for (let x = 0; x < S * 2; x += w * 2) c.fillRect(x, 0, w, S * 2);
      c.restore();
    },
    Blocks: (c, S, r) => {
      const n = 4, w = S / n;
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (r() > 0.5) c.fillRect(x * w, y * w, w, w);
    },
    Sun: (c, S, r) => {
      const y = S * (0.42 + r() * 0.14);
      circle(c, S * (0.35 + r() * 0.3), y, S * 0.27);
      c.globalAlpha = 0.55;
      c.fillRect(0, S * 0.66, S, S * 0.34);
    },
    Waves: (c, S, r, fg) => {
      const lift = S * 0.115, over = S * 0.05, step = Math.max(2, S / 120);
      for (let k = 0; k < 5; k++) {
        const base = S * 0.34 + k * lift, phase = r() * 6.3, phase2 = r() * 6.3;
        const size = S * (0.03 + r() * 0.03), size2 = S * (0.01 + r() * 0.015);
        // Each wave fades out towards its foot, so the layers show through one another.
        const fade = c.createLinearGradient(0, base - size, 0, S);
        fade.addColorStop(0, fg);
        fade.addColorStop(1, fg + '55');
        c.fillStyle = fade;
        c.globalAlpha = 0.34 + k * 0.15;
        // Drawn past both sides of the cover, so a wave always reaches the edge.
        c.beginPath(); c.moveTo(-over, S + over);
        for (let x = -over; x <= S + over; x += step) {
          c.lineTo(x, base + Math.sin(x / S * 7 + phase) * size + Math.sin(x / S * 17 + phase2) * size2);
        }
        c.lineTo(S + over, S + over); c.closePath(); c.fill();
      }
      c.fillStyle = fg;
    },
    Rings: (c, S, r, fg) => {
      const x = S * (0.2 + r() * 0.6), y = S * (0.2 + r() * 0.5);
      c.strokeStyle = fg; c.lineWidth = S * 0.035;
      for (let k = 1; k <= 7; k++) { c.beginPath(); c.arc(x, y, k * S * 0.095, 0, Math.PI * 2); c.stroke(); }
    },
    Split: (c, S, r, fg, bg) => {
      const a = S * (0.2 + r() * 0.6), b = S * (0.2 + r() * 0.6);
      c.beginPath(); c.moveTo(0, a); c.lineTo(S, b); c.lineTo(S, S); c.lineTo(0, S); c.closePath(); c.fill();
      c.fillStyle = bg; circle(c, S * (0.25 + r() * 0.5), (a + b) / 2, S * 0.1);
    },
  };

  function fontFor(design, px) {
    const f = FONTS.find((x) => x[0] === design.font) || FONTS[0];
    return `${f[2]} ${px}px "${f[0]}"`;
  }

  // Wraps the text to the width, making it smaller until it fits on four lines.
  function layoutText(c, design, S) {
    const words = design.text.trim().split(/\s+/).filter(Boolean);
    const maxW = S * 0.84;
    for (let px = Math.round(S * 0.16 * design.size / 100); px >= 10; px -= 2) {
      c.font = fontFor(design, px);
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
    return { lines: [design.text.slice(0, 40)], px: 10 };
  }

  // A very fine grain, the same each time for a design, so flat colour looks less digital.
  function addGrain(c, S, seed) {
    const r = random(seed ^ 0x5bd1e995), dots = Math.round(S * 5), size = Math.max(1, S / 500);
    for (let i = 0; i < dots; i++) {
      c.fillStyle = r() > 0.5 ? 'rgba(255, 255, 255, .05)' : 'rgba(0, 0, 0, .06)';
      c.fillRect(r() * S, r() * S, size, size);
    }
  }

  const isLight = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 150;
  };

  function draw(canvas, design, withText = true) {
    const S = canvas.width, c = canvas.getContext('2d');
    c.globalAlpha = 1;
    c.fillStyle = design.bg; c.fillRect(0, 0, S, S);
    c.fillStyle = design.fg;
    (STYLES[design.style] || STYLES.Plain)(c, S, random(design.seed), design.fg, design.bg);
    c.globalAlpha = 1;
    if (!withText) return;
    addGrain(c, S, design.seed);
    if (!design.text.trim()) return;

    const { lines, px } = layoutText(c, design, S);
    const lh = px * 1.12, h = lines.length * lh, pad = S * 0.08;
    const top = design.pos === 'top' ? pad : design.pos === 'middle' ? (S - h) / 2 : S - pad - h;

    // Gentle shading behind the text, so it stays readable on busy shapes.
    const light = isLight(design.txt), shade = light ? '0, 0, 0' : '255, 255, 255';
    if (!design.outline && design.pos !== 'middle') {
      const reach = Math.min(S, h + pad + S * 0.22);
      const g = design.pos === 'top' ? c.createLinearGradient(0, 0, 0, reach) : c.createLinearGradient(0, S, 0, S - reach);
      g.addColorStop(0, `rgba(${shade}, ${light ? 0.5 : 0.42})`);
      g.addColorStop(1, `rgba(${shade}, 0)`);
      c.fillStyle = g;
      c.fillRect(0, design.pos === 'top' ? 0 : S - reach, S, reach);
    }
    c.shadowColor = design.outline ? 'transparent' : `rgba(${shade}, .4)`;
    c.shadowBlur = px * 0.22;
    c.shadowOffsetY = px * 0.03;

    c.font = fontFor(design, px);
    c.textAlign = design.align === 'center' ? 'center' : 'left';
    c.textBaseline = 'top';
    const x = design.align === 'center' ? S / 2 : S * 0.08;
    lines.forEach((l, i) => {
      const y = top + i * lh;
      if (design.outline) {
        // Built like the telnes logo: a thick stroke behind, the letters on top.
        c.lineJoin = 'round'; c.lineWidth = px * 0.2; c.strokeStyle = design.txt === '#121212' ? '#ffffff' : '#111111';
        c.strokeText(l, x, y);
      }
      c.fillStyle = design.txt;
      c.fillText(l, x, y);
    });
    c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetY = 0;
  }

  const fontReady = (design) => document.fonts.load(fontFor(design, 40), design.text || 'telnes').catch(() => []);

  const images = new Map();
  async function image(design, size) {
    const key = size + JSON.stringify(design);
    if (images.has(key)) return images.get(key);
    await fontReady(design);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    draw(canvas, design);
    const url = canvas.toDataURL('image/png');
    images.set(key, url);
    return url;
  }

  /** Shows the made cover on this image if there is one. Returns whether it did. */
  function apply(img, rawId, size) {
    const id = plainId(rawId);
    img.dataset.coverId = id;
    img.dataset.coverSize = size;
    const design = designOf(id);
    if (!design) return false;
    image(design, size).then((url) => { if (img.dataset.coverId === id) { img.onerror = null; img.src = url; } });
    return true;
  }

  const onChange = [];
  const changed = (id) => {
    onChange.forEach((fn) => fn(id));
    document.querySelectorAll('img[data-cover-id]').forEach((img) => {
      if (img.dataset.coverId === id && designOf(id)) apply(img, id, Number(img.dataset.coverSize));
    });
  };
  // Two playlists were linked: the cover one of them has shows on the other from now on.
  const joined = (a, b) => { if (designOf(plainId(a))) [a, b].map(plainId).forEach(changed); };
  // They aren't linked any more: both keep the cover they had.
  function parted(a, b) {
    const [x, y] = [a, b].map(plainId), one = saved[x] || saved[y];
    if (!one || (saved[x] && saved[y])) return;
    [x, y].forEach((id) => { saved[id] = saved[id] || { ...one }; });
    persist();
    [x, y].forEach(changed);
  }
  const halves = (id) => [id, twinOf(id)].filter(Boolean);

  // ---------- the editor ----------
  const $ = (id) => document.getElementById(id);
  const dialog = $('coverEditor');
  let design = null, editing = '';

  const swatches = (host, get, set) => {
    host.replaceChildren();
    const buttons = PALETTE.map((col) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'swatch';
      b.setAttribute('aria-label', 'Colour ' + col);
      b.style.background = col;
      b.addEventListener('click', () => { set(col); refresh(); });
      host.append(b);
      return [b, col];
    });
    const custom = document.createElement('input');
    custom.type = 'color'; custom.className = 'swatch custom';
    custom.setAttribute('aria-label', 'Choose any colour');
    custom.addEventListener('input', () => { set(custom.value); refresh(); });
    host.append(custom);
    host.refreshSwatches = () => {
      buttons.forEach(([b, col]) => b.classList.toggle('on', col === get()));
      custom.value = get();
    };
  };

  swatches($('coverBg'), () => design.bg, (v) => { design.bg = v; });
  swatches($('coverFg'), () => design.fg, (v) => { design.fg = v; });
  swatches($('coverTxt'), () => design.txt, (v) => { design.txt = v; });

  const styleButtons = Object.keys(STYLES).map((name) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'stylepick'; b.setAttribute('aria-label', name);
    const c = document.createElement('canvas');
    c.width = c.height = 88;
    const label = document.createElement('span');
    label.textContent = name;
    b.append(c, label);
    b.addEventListener('click', () => { design.style = name; refresh(); });
    $('coverStyles').append(b);
    return { name, b, c };
  });

  for (const [family, label] of FONTS) {
    const o = document.createElement('option');
    o.value = family; o.textContent = label;
    $('coverFont').append(o);
  }

  let drawing = 0;
  async function refresh() {
    const ticket = ++drawing;
    styleButtons.forEach(({ name, b, c }) => {
      draw(c, { ...design, style: name, text: '' }, false);
      b.classList.toggle('on', name === design.style);
    });
    ['coverBg', 'coverFg', 'coverTxt'].forEach((id) => $(id).refreshSwatches());
    $('coverText').value = design.text;
    $('coverFont').value = design.font;
    $('coverSize').value = design.size;
    $('coverPos').value = design.pos;
    $('coverAlign').value = design.align;
    $('coverOutline').checked = design.outline;
    await fontReady(design);
    if (ticket === drawing) draw($('coverPreview'), design);
  }

  // Typing keeps the cursor where it is, so the box isn't filled in again while it has focus.
  $('coverText').addEventListener('input', async () => {
    design.text = $('coverText').value;
    const ticket = ++drawing;
    await fontReady(design);
    if (ticket === drawing) draw($('coverPreview'), design);
  });
  $('coverFont').addEventListener('change', () => { design.font = $('coverFont').value; refresh(); });
  $('coverSize').addEventListener('input', () => { design.size = Number($('coverSize').value); refresh(); });
  $('coverPos').addEventListener('change', () => { design.pos = $('coverPos').value; refresh(); });
  $('coverAlign').addEventListener('change', () => { design.align = $('coverAlign').value; refresh(); });
  $('coverOutline').addEventListener('change', () => { design.outline = $('coverOutline').checked; refresh(); });
  $('coverShuffle').addEventListener('click', () => { design.seed = Math.floor(Math.random() * 2 ** 31); refresh(); });
  $('coverCancel').addEventListener('click', () => dialog.close());
  $('coverSave').addEventListener('click', () => {
    halves(editing).forEach((id) => { saved[id] = { ...design }; });
    persist();
    dialog.close();
    halves(editing).forEach(changed);
  });
  $('coverRemove').addEventListener('click', () => {
    halves(editing).forEach((id) => { delete saved[id]; });
    persist();
    dialog.close();
    halves(editing).forEach(changed);
  });

  function open(rawId, title) {
    const id = plainId(rawId);
    editing = id;
    design = designOf(id) ? { ...designOf(id) } : {
      style: 'Circles', seed: Math.floor(Math.random() * 2 ** 31), bg: '#121212', fg: '#ffd23f', txt: '#f4f4f5',
      text: title, font: 'Manrope', size: 70, pos: 'bottom', align: 'left', outline: false,
    };
    const spotify = id.startsWith('sp:'), own = id.startsWith('m:'), linked = !!twinOf(id);
    $('coverNote').textContent = own ? 'Saved in this app on this PC.' : linked ? "Saved in this app on this PC, for the playlist on both services. Nothing changes on YouTube or Spotify." : spotify ? "Saved in this app on this PC. Your playlist on Spotify doesn't change." : "Saved in this app on this PC. Your playlist on YouTube doesn't change.";
    $('coverRemove').textContent = linked || own ? 'Remove this cover' : spotify ? "Use Spotify's cover" : "Use YouTube's cover";
    $('coverRemove').hidden = !designOf(id);
    dialog.showModal();
    refresh();
  }

  /** The playlist is gone, so its cover goes too. */
  const forget = (rawId) => { const id = plainId(rawId); if (saved[id]) { delete saved[id]; persist(); } };

  return { apply, open, forget, plainId, has: (id) => !!designOf(plainId(id)), pairedBy: (fn) => { other = fn; }, joined, parted, onChange: (fn) => onChange.push(fn) };
})();
