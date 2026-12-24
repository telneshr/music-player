'use strict';

// The halftone dots of "Encore" (wrapped.js): the same dots go from page to page. They stand in
// "2026", then each one is a day in a calendar, then all Mondays are one dot, and so on. They only move when a page
// is turned; at rest nothing is drawn. (Under "reduce motion" they're simply there.)
const WrappedDots = (() => {
  const MOST = 720; // dots moving at once
  const ROOM_MS = 560, MOVE_MS = 760, LAG_MS = 240;

  // ---------- where the dots stand: each gives a list of { x, y, r, tone, label } ----------
  // tone: 'full' (the page's dot colour), 'track' (nothing happened there), 'mark' (this one).

  /** A word or number made of dots, small at the top left and growing to the bottom right, as in print. */
  function letters(text, box, most = MOST, font = 'Manrope, "Segoe UI", sans-serif') {
    const w = Math.max(1, Math.round(box.w)), h = Math.max(1, Math.round(box.h));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.font = `800 100px ${font}`;
    const m = g.measureText(text), tall = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent, wide = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
    const flat = g.measureText('7').actualBoundingBoxAscent, size = 100 * Math.min(w / wide, h / tall);
    g.font = `800 ${size}px ${font}`;
    const k = size / 100;
    const foot = (h - tall * k) / 2 + m.actualBoundingBoxAscent * k, head = foot - flat * k;
    g.fillText(text, (w - wide * k) / 2 + m.actualBoundingBoxLeft * k, foot);
    const pixels = g.getImageData(0, 0, w, h).data, on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && pixels[(Math.floor(y) * w + Math.floor(x)) * 4 + 3] > 110;
    let area = 0;
    for (let y = 0; y < h; y += 3) for (let x = 0; x < w; x += 3) if (on(x, y)) area += 9;
    const step = Math.max(3, Math.sqrt(area / (most * 0.95 * 0.866))), list = [];
    for (let row = 0, y = step / 2; y < h; y += step * 0.866, row++) {
      const line = [];
      for (let x = (row % 2 ? step : step / 2); x < w; x += step) {
        // (Most of the dot has to be on the letter: a round top would else end in a single one. And round letters reach
        // a little over and under the lines flat ones keep to: no dots there, they'd stick out as a lump.)
        const s = step * 0.32;
        if (y + s > foot + 1 || y - s < head - 1) continue;
        if ([[0, 0], [s, 0], [-s, 0], [0, s], [0, -s]].filter(([a, b]) => on(x + a, y + b)).length < 4) continue;
        const grow = Math.min(1, Math.max(0, 0.25 * (x / w) + 0.75 * (y / h)));
        line.push({ x: box.x + x, y: box.y + y, r: step * (0.24 + 0.34 * grow), tone: 'full' });
      }
      // (One without another beside it is the tip of a curve, and looks like a mistake.)
      list.push(...line.filter((d, i) => [line[i - 1], line[i + 1]].some((o) => o && Math.abs(o.x - d.x) < step * 1.1)));
    }
    return list.sort((a, b) => a.x - b.x || a.y - b.y);
  }

  const sizeOf = (value, top, least = 0.22) => (value > 0 && top > 0 ? Math.max(least, Math.sqrt(value / top)) : 0);

  /** Days as a calendar: a column for each week, Monday at the top. `items`: { value, weekday, mark, label }. */
  const weeksIn = (items) => (items.length ? Math.ceil((items[0].weekday + items.length) / 7) : 1);
  function calendar(items, box) {
    const cols = weeksIn(items), cell = Math.min(box.w / cols, box.h / 7), top = Math.max(...items.map((i) => i.value), 0);
    const x0 = box.x + (box.w - cell * cols) / 2, y0 = box.y + (box.h - cell * 7) / 2, shift = items.length ? items[0].weekday : 0;
    return items.map((it, i) => ({
      x: x0 + (Math.floor((i + shift) / 7) + 0.5) * cell, y: y0 + ((i + shift) % 7 + 0.5) * cell,
      r: it.value > 0 ? sizeOf(it.value, top) * cell * 0.46 : Math.max(1.2, cell * 0.07), tone: it.mark ? 'mark' : it.value > 0 ? 'full' : 'track', label: it.label,
    }));
  }

  /** One line of dots, a day each; a long year has a dot for each week instead (see units). */
  function line(items, box) {
    const step = box.w / Math.max(items.length, 1), pitch = Math.min(step, box.h * 1.15), top = Math.max(...items.map((i) => i.value), 0);
    const x0 = box.x + (box.w - pitch * items.length) / 2;
    return items.map((it, i) => ({
      x: x0 + (i + 0.5) * pitch, y: box.y + box.h / 2,
      r: it.value > 0 ? sizeOf(it.value, top, 0.34) * pitch * 0.47 : Math.max(1.2, pitch * 0.08), tone: it.mark ? 'mark' : it.value > 0 ? 'full' : 'track', label: it.label,
    }));
  }

  /** Dots in rows, as many beside each other as make them biggest. */
  function rows(items, box, fill = 0.46) {
    const n = Math.max(items.length, 1);
    let cols = 1, cell = 0;
    for (let c = 1; c <= n; c++) {
      const size = Math.min(box.w / c, box.h / Math.ceil(n / c));
      if (size > cell) { cell = size; cols = c; }
    }
    const lines = Math.ceil(n / cols), top = Math.max(...items.map((i) => i.value), 0);
    const x0 = box.x + (box.w - cell * cols) / 2, y0 = box.y + (box.h - cell * lines) / 2;
    return items.map((it, i) => ({ x: x0 + (i % cols + 0.5) * cell, y: y0 + (Math.floor(i / cols) + 0.5) * cell, r: sizeOf(it.value, top, 0.3) * cell * fill, tone: 'full', label: it.label }));
  }

  /** `n` dots packed around a middle, as seeds in a sunflower. `step`: the room for each. */
  function cluster(n, x, y, step, tone) {
    return Array.from({ length: n }, (_, i) => {
      const far = step * 0.565 * Math.sqrt(i + 0.5), turn = i * 2.399963;
      return { x: x + far * Math.cos(turn), y: y + far * Math.sin(turn), r: step * 0.4, tone };
    });
  }

  // ---------- drawing ----------
  const ease = (t) => 1 - (1 - t) ** 3;
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const css = (c) => `rgb(${c.map(Math.round).join(' ')})`;

  function engine(canvas) {
    const g = canvas.getContext('2d'), calm = typeof Motion === 'undefined' ? matchMedia('(prefers-reduced-motion: reduce)') : Motion.calm;
    let w = 0, h = 0, dots = [], spots = [], room = null, move = null, frame = 0;

    const probe = document.createElement('canvas').getContext('2d');
    /** A colour of the style sheet as [r, g, b]. */
    function colour(text) {
      probe.fillStyle = '#000';
      probe.fillStyle = String(text).trim();
      const hex = probe.fillStyle;
      return hex[0] === '#' ? [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) : (hex.match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3).map(Number);
    }

    function fit() {
      const scale = Math.min(devicePixelRatio || 1, 2);
      w = canvas.clientWidth; h = canvas.clientHeight;
      canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
      g.setTransform(scale, 0, 0, scale, 0, 0);
    }

    function circle(x, y, r, c) {
      if (r <= 0.05) return;
      g.fillStyle = css(c);
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }

    function draw(now) {
      frame = 0;
      const past = move ? now - move.at : Infinity;
      const done = !move || past >= move.long;
      const roomPart = done ? 1 : ease(Math.min(1, past / ROOM_MS));
      g.fillStyle = css(roomPart < 1 && room.from && !room.dark ? room.from : room.to);
      g.fillRect(0, 0, w, h);
      // The light goes out: it draws together to a spot. It comes on: the spot opens.
      if (roomPart < 1 && room.from) { if (room.dark) circle(room.x, room.y, (1 - roomPart) * room.far, room.from); else circle(room.x, room.y, roomPart * room.far, room.to); }
      if (done) {
        move = null;
        spots.forEach((s) => circle(s.x, s.y, s.r, s.c));
        return;
      }
      for (const d of dots) {
        const t = ease(Math.min(1, Math.max(0, (past - d.lag) / MOVE_MS)));
        d.now = { x: d.from.x + (d.to.x - d.from.x) * t, y: d.from.y + (d.to.y - d.from.y) * t, r: d.from.r + (d.to.r - d.from.r) * t, c: mix(d.from.c, d.to.c, t) };
        circle(d.now.x, d.now.y, d.now.r, d.now.c);
      }
      frame = requestAnimationFrame(draw);
    }

    /** The dots go to `list`, and the room turns to its colour. `tones`: the colours by name, with `room`.
        `still`: without moving (the window changed its size). `dark`: the room's light goes out. No spots: the dots shrink away. */
    function go(list, tones, { still = false, from = null, dark = false } = {}) {
      const before = room && room.to, same = before && before.every((v, i) => v === tones.room[i]);
      const x = from ? from.x : w / 2, y = from ? from.y : h / 2;
      room = { from: before && !same ? before : null, to: tones.room, dark, x, y, far: Math.hypot(Math.max(x, w - x), Math.max(y, h - y)) + 2 };
      spots = list.map((s) => ({ ...s, c: tones[s.tone] || tones.full }));
      const at = dots.map((d) => d.now || d.to);
      dots = Array.from({ length: MOST }, (_, i) => {
        const old = at[i];
        const to = spots.length ? spots[Math.min(spots.length - 1, Math.floor(i * spots.length / MOST))] : { ...(old || { x, y, c: tones.full }), r: 0 };
        return { to, from: old && old.r > 0.05 ? old : { x: to.x, y: to.y, r: 0, c: to.c }, lag: i / MOST * LAG_MS, now: null };
      });
      cancelAnimationFrame(frame);
      if (still || calm.matches) { move = null; draw(0); return; }
      move = { at: performance.now(), long: MOVE_MS + LAG_MS };
      draw(move.at);
    }

    /** The spot with something to say nearest to a point. */
    function near(x, y) {
      let best = null, least = Infinity;
      for (const s of spots) {
        if (!s.label) continue;
        const d = Math.hypot(s.x - x, s.y - y) - s.r;
        if (d < 7 && d < least) { least = d; best = s; }
      }
      return best;
    }
    const stop = () => { cancelAnimationFrame(frame); frame = 0; move = null; dots = []; spots = []; room = null; };
    return { fit, go, near, stop, colour, mix, get moving() { return !!move; } };
  }

  return { engine, letters, calendar, line, rows, cluster, weeksIn, sizeOf };
})();
