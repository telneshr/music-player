'use strict';

// Each theme is a room and one bright colour: dark text sits on the accent, so accents stay light.
const THEMES = {
  telnes: { name: 'telnes', bg: '#121212', panel: '#1d1d1f', raise: '#222226', accent: '#ffd23f' },
  black: { name: 'Black', bg: '#000000', panel: '#121214', raise: '#1b1b1f', accent: '#ffd23f' },
  midnight: { name: 'Midnight', bg: '#0d1220', panel: '#171d2e', raise: '#1f2639', accent: '#7fb0ff' },
  plum: { name: 'Plum', bg: '#170f1c', panel: '#241a2b', raise: '#2d2235', accent: '#f58ac4' },
  forest: { name: 'Forest', bg: '#0d1511', panel: '#18211c', raise: '#202b25', accent: '#5fdc94' },
  ember: { name: 'Ember', bg: '#1a0f0c', panel: '#271a16', raise: '#30221d', accent: '#ff9a62' },
};

const Theme = (() => {
  let chosen = THEMES[stored('theme', 'telnes')] ? stored('theme', 'telnes') : 'telnes';
  let follow = stored('followCover', false);
  let coverAccent = '', coverWords = '', sampled = '', sent = '';
  let words = stored('wordColour', 'cover'); // while the app's colour follows the cover: "cover" or "white"
  // The words being sung. (The cover's own colour is behind them too, so it isn't simply the accent: wordsFrom.)
  const wordColour = () => (!follow ? THEMES[chosen].accent : (words === 'cover' && coverWords) || '#ffffff');

  function apply() {
    const t = THEMES[chosen], root = document.documentElement.style;
    const accent = (follow && coverAccent) || t.accent;
    root.setProperty('--bg', t.bg);
    root.setProperty('--panel', t.panel);
    root.setProperty('--raise', t.raise);
    root.setProperty('--accent', accent);
    const doc = lyricsFrame.contentDocument;
    if (doc && doc.documentElement) {
      doc.documentElement.style.setProperty('--fill', wordColour());
      doc.documentElement.style.setProperty('--raise', t.raise); // (its menus, and "Back to current line")
    }
    SeekBar.refresh();
    // (The mini player takes the seek bar's look with the colours, and whether anything moves.)
    const message = JSON.stringify({ type: 'theme', bg: t.bg, panel: t.panel, raise: t.raise, accent, bar: stored('barStyle', 'line'), still: Motion.off });
    if (message !== sent) { sent = message; send('setTheme', 0, message); }
  }

  // The colours of a cover, strongest first.
  function coverHues(pixels) {
    const hues = new Array(24).fill(0), sat = new Array(24).fill(0);
    let total = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i] / 255, g = pixels[i + 1] / 255, b = pixels[i + 2] / 255;
      const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
      if (d < 0.08 || l < 0.1 || l > 0.94) continue;
      const s = d / (1 - Math.abs(2 * l - 1));
      if (s < 0.25) continue;
      const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      const bucket = Math.floor(h * 4) % 24, weight = s * s * (1 - Math.abs(2 * l - 1));
      hues[bucket] += weight;
      sat[bucket] += s * weight;
      total += weight;
    }
    // Mostly black, white or grey: nothing to take a colour from.
    if (total < 12) return [];
    return hues.map((weight, i) => ({ hue: i * 15 + 7, sat: weight ? sat[i] / weight * 100 : 0, weight }))
      .filter((c) => c.weight > 0).sort((a, b) => b.weight - a.weight);
  }

  // The most colourful part of the cover, made light enough to read and to hold dark text.
  function accentFrom(pixels) {
    const [top] = coverHues(pixels);
    return top ? `hsl(${top.hue} ${Math.round(Math.max(68, Math.min(92, top.sat)))}% 70%)` : '';
  }

  // For the words being sung: a light tint of another colour the cover has, so it stands out from the
  // background; of its only colour when there's no other to speak of.
  function wordsFrom(hues) {
    const [top] = hues;
    if (!top) return '';
    const far = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
    const pick = hues.find((c) => far(c.hue, top.hue) >= 45 && c.weight >= top.weight * .12) || top;
    return `hsl(${pick.hue} ${Math.round(Math.max(65, Math.min(95, pick.sat)))}% ${pick === top ? 82 : 76}%)`;
  }

  // The cover as `n` by `n` colours. In each, strong colours count for more than white, grey and black, so a
  // red on a white cover stays red.
  function coverCells(pixels, size, n) {
    const sums = Array.from({ length: n * n }, () => [0, 0, 0, 0]);
    for (let i = 0; i < pixels.length; i += 4) {
      const at = i / 4, s = sums[Math.floor(Math.floor(at / size) * n / size) * n + Math.floor((at % size) * n / size)];
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2], chroma = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
      const w = .04 + chroma * chroma;
      s[0] += r * w; s[1] += g * w; s[2] += b * w; s[3] += w;
    }
    const cells = sums.map((s) => [0, 1, 2].map((k) => s[k] / s[3]));
    // (A dark cover's colours are made stronger, or they'd hardly show. Its greys stay as they are.)
    const chromaOf = (c) => Math.max(...c) - Math.min(...c), bright = Math.max(1, ...cells.map((c) => Math.max(...c)));
    const lift = Math.max(0, Math.min(1.4, 200 / bright - 1));
    return cells.map((c) => { const by = 1 + lift * Math.min(1, chromaOf(c) / 40); return c.map((v) => Math.min(255, Math.round(v * by))); });
  }

  // The cover's colour as a whole, dark: a dull cover gives a dull one.
  function coverTone(pixels) {
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < pixels.length; i += 4) { r += pixels[i]; g += pixels[i + 1]; b += pixels[i + 2]; }
    const n = pixels.length / 4 * 255;
    r /= n; g /= n; b /= n;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (!(d > 0)) return 'hsl(0 0% 22%)';
    const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    const s = d / (1 - Math.abs(max + min - 1));
    return `hsl(${Math.round(h * 60)} ${Math.round(Math.min(.55, s) * 100)}% 22%)`;
  }

  // A cover's pixels at a small size, or nothing if it can't be read.
  function coverPixels(url) {
    return new Promise((resolve) => {
      const src = safeArt(url);
      if (!src) { resolve(null); return; }
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const c = document.createElement('canvas');
          c.width = c.height = 48;
          const g = c.getContext('2d', { willReadFrequently: true });
          g.drawImage(img, 0, 0, 48, 48);
          resolve(g.getImageData(0, 0, 48, 48).data);
        } catch { resolve(null); }
      };
      // Without internet, a downloaded song's colours come from its saved cover.
      img.onerror = async () => {
        const saved = img.src.startsWith('data:') ? '' : await SavedCovers.find(src);
        if (saved) img.src = saved; else resolve(null);
      };
      img.src = src.replace(/=w\d+-h\d+[^/]*$/, '=w96-h96').replace(/=s\d+[^/]*$/, '=s96');
    });
  }

  async function sample(url) {
    const src = safeArt(url);
    if (src === sampled) return;
    sampled = src;
    if (!follow || !src) { coverAccent = coverWords = ''; apply(); return; }
    const pixels = await coverPixels(src);
    if (sampled !== src) return;
    coverAccent = pixels ? accentFrom(pixels) : '';
    coverWords = pixels ? wordsFrom(coverHues(pixels)) : '';
    apply();
  }

  function buildChooser() {
    $('themeGrid').replaceChildren(...Object.entries(THEMES).map(([key, t]) => {
      const b = make('button', 'themepick');
      b.type = 'button';
      b.dataset.theme = key;
      b.setAttribute('aria-pressed', String(key === chosen));
      const chip = make('span', 'themechip'), dot = make('span', 'themedot');
      chip.style.background = t.bg;
      dot.style.background = t.accent;
      chip.append(dot);
      b.append(chip, make('span', '', t.name));
      b.addEventListener('click', () => {
        chosen = key;
        store('theme', key);
        all('.themepick').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        apply();
      });
      return b;
    }));
    $('followCover').checked = follow;
    $('followCover').addEventListener('change', () => {
      follow = $('followCover').checked;
      store('followCover', follow);
      $('wordColourRow').hidden = !follow;
      sampled = null;
      sample(state.art);
    });
    $('wordColourRow').hidden = !follow;
    $('wordColour').value = words;
    $('wordColour').addEventListener('change', () => { words = $('wordColour').value; store('wordColour', words); apply(); });
    $('roomMode').value = settings.room;
    $('roomMode').addEventListener('change', () => {
      settings.room = $('roomMode').value;
      store('room', settings.room);
      refreshAmbient();
    });
    $('barStyle').value = stored('barStyle', 'line');
    $('barStyle').addEventListener('change', () => {
      store('barStyle', $('barStyle').value);
      SeekBar.setStyle($('barStyle').value);
      apply();
    });
  }

  buildChooser();
  apply();
  sampled = null;
  sample(state.art);
  return { apply, sample, coverHues, coverTone, coverCells, coverPixels, wordColour };
})();
