'use strict';

// The editor for playlist covers (covers.js says what a cover is). What's asked for most is in front: ready-made looks, then
// one tab each for the background, the shapes, the text and an icon, with the finer things under "More options" there.
// Controls in index.html name the part of the recipe they change (data-cover for fields, data-pick for a choice of a few,
// data-colour for colours) and when they make sense (data-when: "fill:pic" or, with no value, "is it set at all").
const CoverEditor = (() => {
  const $ = (id) => document.getElementById(id);
  const D = CoverDraw, dialog = $('coverEditor');
  const PALETTE = ['#ffd23f', '#ff5c5c', '#f472b6', '#a78bfa', '#5cc8ff', '#34d399', '#f4f4f5', '#121212', '#1e3a5f', '#5b1e3a'];
  const ICONS = ['♥', '★', '✦', '♪', '♫', '☀', '☾', '☁', '❄', '✿', '♛', '∞', '🔥', '⚡', '🎧', '🎸', '🎹', '🎷', '🥁', '🎤', '💃', '🎉', '🚗', '🏖', '🏋', '🌙', '🌹', '💔', '🍂', '☕', '🎄', '🎮'];

  // ---------- ready-made looks ----------
  // Everything but the words, the icon and the picture. With a picture, only what goes with one is taken (withPicture).
  const LOOKS = [
    ['Classic', { style: 'Circles', seed: 7, bg: '#121212', fg: '#ffd23f', txt: '#f4f4f5' }],
    ['Sunset', { style: 'Sun', seed: 12, fill: 'line', bg: '#ff8a5c', bg2: '#5b1e3a', angle: 180, fg: '#ffd23f', txt: '#f4f4f5', font: 'Unbounded', size: 55 }],
    ['Night', { style: 'Stars', seed: 21, fill: 'line', bg: '#0b1026', bg2: '#2b3f7a', angle: 180, fg: '#f4f4f5', txt: '#f4f4f5', font: 'Playfair Display', size: 85, pos: 'middle', align: 'center' }],
    ['Newsprint', { style: 'Halftone', seed: 5, strength: 45, bg: '#f1ece0', fg: '#121212', txt: '#121212', font: 'Oswald', size: 115, caps: true, leading: 104, grain: 260, tone: 'grey' }],
    ['Record', { style: 'Record', seed: 9, bg: '#ff5c5c', fg: '#121212', txt: '#f4f4f5', font: 'Manrope', size: 75 }],
    ['Poster', { style: 'Plain', seed: 2, bg: '#ffd23f', fg: '#121212', txt: '#121212', font: 'Oswald', size: 130, caps: true, leading: 100, pos: 'top', shadow: false }],
    ['Neon', { style: 'Rings', seed: 31, fill: 'round', bg: '#3b1466', bg2: '#0c0714', fg: '#f472b6', txt: '#f4f4f5', font: 'Unbounded', size: 60, pos: 'middle', align: 'center', strength: 45, tone: 'duo' }],
    ['Mountains', { style: 'Hills', seed: 16, fill: 'line', bg: '#f6c177', bg2: '#ff5c5c', angle: 180, fg: '#1e3a5f', txt: '#1e3a5f', font: 'Playfair Display', size: 65, pos: 'top', shapeSize: 70, shadow: false }],
    ['Retro', { style: 'Rays', seed: 5, bg: '#f3dfb8', fg: '#e2703a', txt: '#f4f4f5', font: 'Unbounded', size: 65, pos: 'middle', align: 'center', outline: true }],
    ['Sea', { style: 'Waves', seed: 8, fill: 'line', bg: '#a7e3e8', bg2: '#1e3a5f', angle: 180, fg: '#0f4c75', txt: '#f4f4f5', font: 'Manrope', size: 80 }],
    ['Handwritten', { style: 'Plain', seed: 3, bg: '#f4f4f5', fg: '#5cc8ff', txt: '#1e3a5f', font: 'Caveat', size: 125, pos: 'middle', align: 'center', tilt: -6, shadow: false }],
    ['Equalizer', { style: 'Bars', seed: 14, bg: '#121212', fg: '#34d399', txt: '#f4f4f5', font: 'Oswald', size: 90, caps: true, pos: 'top' }],
  ];
  const WORDS = ['text', 'line2'], ICON = ['icon', 'iconSize', 'iconX', 'iconY'];
  const PICTURE = ['fill', 'pic', 'picX', 'picY', 'zoom', 'dim', 'blur'], SHAPE = ['style', 'seed', 'shapeSize', 'amount', 'turn', 'strength'];
  const some = (from, keys) => Object.fromEntries(keys.map((k) => [k, from[k]]));
  const hasPicture = (d) => d.fill === 'pic' && !!d.pic;
  /** The cover with this look: its words, icon and picture stay. */
  const withLook = (now, look) => ({ ...D.DEFAULTS, iconCol: look.txt, ...look, ...some(now, [...WORDS, ...ICON, ...(hasPicture(now) ? [...PICTURE, ...SHAPE] : [])]) });

  // Colours that go together: background, its second colour, shapes, text.
  const COLOURS = [
    ['#121212', '#3a2f00', '#ffd23f', '#f4f4f5'], ['#1e3a5f', '#0b1026', '#5cc8ff', '#f4f4f5'], ['#5b1e3a', '#1c0a14', '#f472b6', '#f4f4f5'], ['#f4f4f5', '#d5dcef', '#5c6cff', '#121212'],
    ['#0d2b22', '#06110d', '#34d399', '#f4f4f5'], ['#ff5c5c', '#a01d4a', '#ffd23f', '#f4f4f5'], ['#a78bfa', '#3b1466', '#f4f4f5', '#121212'], ['#f3dfb8', '#f6c177', '#e2703a', '#5b1e3a'],
    ['#ffd23f', '#ff8a5c', '#121212', '#121212'], ['#0f4c75', '#0b1026', '#a7e3e8', '#f4f4f5'], ['#34d399', '#0f4c75', '#f1ece0', '#121212'], ['#2b2b33', '#121212', '#ff8a5c', '#f4f4f5'],
  ];
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  const newSeed = () => Math.floor(Math.random() * 2 ** 31);
  /** Anything at all, but of parts that go together. Words, icon and picture stay. */
  function surprise(now) {
    const [bg, bg2, fg, txt] = pick(COLOURS), photo = hasPicture(now), [font, size] = pick([['Manrope', 80], ['Unbounded', 60], ['Playfair Display', 85], ['Oswald', 110], ['Caveat', 120]]);
    return withLook(now, {
      style: pick(D.STYLES.filter((s) => s !== 'Plain')), seed: newSeed(), fill: pick(['flat', 'line', 'line', 'round']), bg, bg2, angle: pick([0, 45, 90, 135, 160, 180, 225]), fg,
      txt: photo ? '#f4f4f5' : txt, font, size, pos: pick(['top', 'middle', 'bottom', 'bottom']), align: pick(['left', 'left', 'center', 'right']), caps: font === 'Oswald' && Math.random() < 0.7,
      ...(photo ? { tone: pick(['', '', 'grey', 'duo']) } : { shapeSize: pick([70, 100, 100, 130]), amount: pick([70, 100, 100, 130]) }),
    });
  }

  // ---------- the cover being edited ----------
  let design = null, editing = '', tab = 'looks', turn = 0;
  let past = [], ahead = [], lastKind = '', lastAt = 0;
  const SAME_MS = 1200, MOST_UNDO = 200;

  /** Every change goes through here. kind: changes of one kind right after each other (a slider being moved) are undone as one. */
  function change(what, kind = '') {
    if (Object.entries(what).every(([k, v]) => design[k] === v)) return;
    const now = Date.now();
    if (!kind || kind !== lastKind || now - lastAt > SAME_MS) { past.push(design); if (past.length > MOST_UNDO) past.shift(); }
    ahead = [];
    lastKind = kind; lastAt = now;
    design = { ...design, ...what };
    refresh();
  }
  function step(from, to) {
    if (!from.length) return;
    to.push(design);
    design = from.pop();
    lastKind = '';
    refresh();
  }
  const undo = () => step(past, ahead), redo = () => step(ahead, past);

  // ---------- colours ----------
  const swatches = (host) => {
    const key = host.dataset.colour, put = (v, kind) => change({ [key]: v }, kind);
    const buttons = PALETTE.map((col) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'swatch';
      b.setAttribute('aria-label', 'Colour ' + col);
      b.style.background = col;
      b.addEventListener('click', () => put(col));
      host.append(b);
      return [b, col];
    });
    const custom = document.createElement('input');
    custom.type = 'color'; custom.className = 'swatch custom';
    custom.setAttribute('aria-label', 'Choose any colour');
    custom.title = 'Choose any colour';
    custom.addEventListener('input', () => put(custom.value, key));
    host.append(custom);
    return () => {
      const now = design[key];
      buttons.forEach(([b, col]) => { b.classList.toggle('on', col === now); b.setAttribute('aria-pressed', String(col === now)); });
      custom.classList.toggle('on', !PALETTE.includes(now));
      custom.value = now;
    };
  };
  const all = (what) => Array.from(dialog.querySelectorAll(what));
  const showColours = all('[data-colour]').map(swatches);

  // ---------- fields and choices ----------
  for (const [family, label] of D.FONTS) {
    const o = document.createElement('option');
    o.value = family; o.textContent = label;
    $('coverFont').append(o);
  }
  const fields = all('[data-cover]');
  fields.forEach((el) => {
    const key = el.dataset.cover, slides = el.type === 'range', ticks = el.type === 'checkbox';
    const read = () => (ticks ? el.checked : slides ? Number(el.value) : el.value);
    el.addEventListener(el.tagName === 'SELECT' || ticks ? 'change' : 'input', () => change({ [key]: read() }, slides || el.type === 'text' ? key : ''));
  });
  const showFields = () => fields.forEach((el) => {
    const v = design[el.dataset.cover];
    if (el.type === 'checkbox') el.checked = v;
    // (Typing keeps the cursor where it is: a field that says it already isn't filled in again.)
    else if (String(el.value) !== String(v)) el.value = v;
    if (el.type === 'range') el.style.setProperty('--p', (v - el.min) / (el.max - el.min) * 100 + '%');
  });

  /** Buttons of which one is on: the arrow keys go along them, Tab goes past. */
  function choices(host, buttons, choose) {
    buttons.forEach((b, i) => {
      b.addEventListener('click', () => choose(b));
      b.addEventListener('keydown', (e) => {
        const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: buttons.length - 1 }[e.key];
        if (to === undefined) return;
        e.preventDefault();
        const next = buttons[(to + buttons.length) % buttons.length];
        next.focus();
        choose(next);
      });
    });
    return (now, on = 'aria-checked') => {
      const at = buttons.find((b) => now(b)) || null;
      buttons.forEach((b, i) => { b.classList.toggle('on', b === at); b.setAttribute(on, String(b === at)); b.tabIndex = b === at || (!at && !i) ? 0 : -1; });
    };
  }
  const showPicks = all('[data-pick]').map((host) => {
    const key = host.dataset.pick, show = choices(host, Array.from(host.querySelectorAll('button')), (b) => change({ [key]: b.dataset.v }));
    return () => show((b) => b.dataset.v === design[key]);
  });

  const conditional = all('[data-when]').map((el) => { const [key, values] = el.dataset.when.split(':'); return () => { el.hidden = values ? !values.split(',').includes(design[key]) : !design[key]; }; });

  // ---------- the small pictures to choose from ----------
  const thumb = (host, cls, label, size) => {
    const b = document.createElement('button'), c = document.createElement('canvas');
    b.type = 'button'; b.className = cls;
    c.width = c.height = size;
    b.append(c);
    if (label) { const s = document.createElement('span'); s.textContent = label; b.append(s); }
    host.append(b);
    return { b, c };
  };
  const looks = LOOKS.map(([name, look]) => {
    const t = thumb($('coverLooks'), 'stylepick', name, 176);
    t.b.addEventListener('click', () => change(withLook(design, look)));
    return { ...t, look };
  });
  const styles = D.STYLES.map((name) => ({ name, ...thumb($('coverStyles'), 'stylepick', name, 112) }));
  const showStyle = choices($('coverStyles'), styles.map((s) => s.b), (b) => change({ style: styles.find((s) => s.b === b).name }));
  let others = [];
  function fillOthers() {
    $('coverOthers').replaceChildren();
    others = Covers.others(editing).slice(0, 24).map((d) => {
      const t = thumb($('coverOthers'), 'stylepick', '', 176), look = D.full(d);
      t.b.title = look.text || 'Cover without text';
      t.b.setAttribute('aria-label', t.b.title);
      t.b.dataset.notr = '';
      t.b.addEventListener('click', () => change({ ...look, ...some(design, WORDS) }));
      if (look.pic) CoverPics.load(look.pic).then(() => { drawnFor.looks = ''; refresh(); });
      return { ...t, look };
    });
    $('coverOthersBox').hidden = !others.length;
  }
  // (Drawn only on the tab that shows, and only when something they show changed.)
  const drawnFor = { looks: '', shapes: '' };
  const pictureOf = (d) => (d.fill === 'pic' ? CoverPics.now(d.pic) : null);
  function drawThumbs() {
    if (tab === 'looks') {
      const sig = JSON.stringify([some(design, [...WORDS, ...ICON]), hasPicture(design) && some(design, [...PICTURE, ...SHAPE]), !!pictureOf(design)]);
      if (sig === drawnFor.looks) return;
      drawnFor.looks = sig;
      const drawn = [...looks.map(({ c, look }) => [c, withLook(design, look)]), ...others.map(({ c, look }) => [c, look])];
      // (Each has its own letters: drawn before those are read, the text would show in a plain font and stay that way.)
      Promise.all(drawn.map(([, d]) => D.fontReady(d))).then(() => {
        if (design && sig === drawnFor.looks) drawn.forEach(([c, d]) => D.draw(c, d, true, pictureOf(d)));
      });
    } else if (tab === 'shapes') {
      const sig = JSON.stringify([{ ...design, ...some(D.DEFAULTS, [...WORDS, 'style', 'txt', 'font', 'size']) }, !!pictureOf(design)]);
      if (sig === drawnFor.shapes) return;
      drawnFor.shapes = sig;
      styles.forEach(({ name, c }) => D.draw(c, { ...design, style: name }, false, pictureOf(design)));
    }
  }

  // ---------- icons ----------
  const icons = ['', ...ICONS].map((sign) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'covicon' + (sign ? '' : ' none');
    b.textContent = sign || 'None';
    if (sign) b.dataset.notr = '';
    $('coverIcons').append(b);
    return { sign, b };
  });
  const showIcon = choices($('coverIcons'), icons.map((i) => i.b), (b) => change({ icon: icons.find((i) => i.b === b).sign }));
  /** The first whole sign of what was typed: an emoji can be several characters long. */
  const firstSign = (text) => { const t = text.trim(); return t ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(t)][0].segment : ''; };
  $('coverIconOwn').addEventListener('input', () => { const sign = firstSign($('coverIconOwn').value); if (sign) change({ icon: sign }, 'icon'); });

  // ---------- drawing ----------
  let asked = false;
  const soon = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => fn();
  function refresh() {
    if (!design) return;
    showColours.forEach((f) => f());
    showPicks.forEach((f) => f());
    conditional.forEach((f) => f());
    showFields();
    showStyle((b) => styles.find((s) => s.b === b).name === design.style);
    showIcon((b) => icons.find((i) => i.b === b).sign === design.icon);
    $('coverIconCol').hidden = !design.icon || D.isEmoji(design.icon);
    $('coverHint').hidden = !(design.text.trim() || design.line2.trim() || design.icon || hasPicture(design));
    $('coverUndo').disabled = !past.length;
    $('coverRedo').disabled = !ahead.length;
    if (asked) return;
    asked = true;
    soon(async () => {
      asked = false;
      if (!design) return;
      const mine = ++turn, d = design;
      await D.fontReady(d);
      if (hasPicture(d) && !CoverPics.now(d.pic)) await CoverPics.load(d.pic);
      if (mine !== turn || !design) return; // (changed again, or closed, meanwhile)
      D.draw($('coverPreview'), d, true, pictureOf(d));
      drawThumbs();
    });
  }

  // ---------- tabs ----------
  const tabs = all('[data-covtab]'), panels = all('[data-covpanel]');
  const showTab = choices($('coverTabs'), tabs, (b) => go(b.dataset.covtab));
  function go(to) {
    tab = to;
    showTab((b) => b.dataset.covtab === tab, 'aria-selected');
    panels.forEach((p) => { p.hidden = p.dataset.covpanel !== tab; });
    if (design) refresh();
  }

  // ---------- pictures ----------
  let reading = 0;
  const note = (text, bad = false) => { $('coverPicNote').textContent = text; $('coverPicNote').classList.toggle('errortext', bad); };
  async function take(make, failed) {
    const mine = ++reading, open = editing;
    note('Reading the picture…');
    const id = await make();
    if (mine !== reading || open !== editing || !design) return;
    note(id ? '' : failed, !id);
    if (!id) return;
    // (The shapes would lie over the picture: the first one starts without, and a little darker, for the text.)
    change({ ...some(D.DEFAULTS, ['picX', 'picY', 'zoom', 'blur']), fill: 'pic', pic: id, ...(hasPicture(design) ? {} : { style: 'Plain', dim: 20 }) });
  }
  const takeFile = (file) => { go('background'); return take(() => CoverPics.fromFile(file), 'This picture can’t be read. Try a JPG or PNG.'); };
  const pictureIn = (data) => Array.from((data && data.files) || []).find((f) => f.type.startsWith('image/'));
  $('coverPicChoose').addEventListener('click', () => $('coverPicFile').click());
  $('coverPicFile').addEventListener('change', () => { const [file] = $('coverPicFile').files; $('coverPicFile').value = ''; if (file) takeFile(file); });
  dialog.addEventListener('paste', (e) => { const file = pictureIn(e.clipboardData); if (file) { e.preventDefault(); takeFile(file); } });
  dialog.addEventListener('dragover', (e) => e.preventDefault());
  dialog.addEventListener('drop', (e) => { e.preventDefault(); const file = pictureIn(e.dataTransfer); if (file) takeFile(file); });

  // The covers of the playlist's songs, each once. Spotify's are left out unless the person lets telnes use them like
  // any other cover (Settings): Spotify asks that they aren't cropped, blurred or written on.
  let songArts = [];
  function artsOf(id) {
    const out = new Map(), add = (art) => { const url = safeArt(art); if (url && !CrateModel.spotifyArt(url) && !out.has(SavedCovers.keyOf(url))) out.set(SavedCovers.keyOf(url), url); };
    for (const half of Covers.halves(id)) {
      if (half.startsWith('m:')) { const m = Mixes.shown().find((x) => 'm:' + x.id === half); if (m) m.songs.forEach((s) => add(s.art)); }
      else if (half.startsWith('sp:')) (SpPage.songsOf(half.slice(3)) || []).forEach((s) => add(s.art));
      else { const kept = Lists.get('browse:VL' + half); if (kept) kept.shelves.forEach((s) => s.items.forEach((i) => add(i.art))); }
    }
    return [...out.values()];
  }
  const songButtons = [1, 4, 9, 16].map((n) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip'; b.textContent = String(n);
    b.setAttribute('aria-label', n === 1 ? 'The cover of 1 song' : `The covers of ${n} songs`);
    b.title = 'Press again for other songs';
    b.addEventListener('click', () => {
      // (The first ones first, then any.)
      const again = b.dataset.used === editing, urls = again ? songArts.map((u) => [Math.random(), u]).sort((x, y) => x[0] - y[0]).map(([, u]) => u) : songArts;
      b.dataset.used = editing;
      take(() => CoverPics.fromCovers(urls, n), 'The songs’ covers couldn’t be loaded. Check the internet connection and try again.');
    });
    $('coverSongPics').append(b);
    return { n, b };
  });
  function showSongs() {
    songArts = artsOf(editing);
    songButtons.forEach(({ n, b }) => { b.hidden = songArts.length < n; });
    $('coverSongsBox').hidden = !songArts.length;
  }
  function findSongs() {
    showSongs();
    const id = editing, own = Covers.halves(id).find((h) => !/^(m|sp):/.test(h));
    if (songArts.length || !own || offline) return;
    const query = { kind: 'browse', browseId: 'VL' + own };
    Lists.refresh(Lists.keyOf(query), query, { first: true, listener: () => { if (design && editing === id) showSongs(); } });
  }

  // ---------- moving things on the cover itself ----------
  const preview = $('coverPreview');
  /** What can be moved, the one on top first. On the Background tab the picture goes first. */
  function grabs() {
    const S = preview.width, out = [], text = D.textBox(preview, design);
    if (text) out.push(['text', text]);
    if (design.icon) out.push(['icon', D.iconBox(S, design)]);
    if (pictureOf(design)) out[tab === 'background' ? 'unshift' : 'push'](['picture', { x: 0, y: 0, w: S, h: S }]);
    return out;
  }
  const placeOf = (e) => { const r = preview.getBoundingClientRect(), by = preview.width / r.width; return { x: (e.clientX - r.left) * by, y: (e.clientY - r.top) * by }; };
  const under = (p) => grabs().find(([, b]) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) || null;
  const within = (v) => Math.min(100, Math.max(0, v));
  const part = (v) => { const p = Math.round(within(v) * 10) / 10; return Math.abs(p - 50) < 1.5 ? 50 : p; }; // (the middle holds on a little)
  let held = null;
  preview.addEventListener('pointermove', (e) => {
    if (!design) return;
    const p = placeOf(e), S = preview.width;
    if (!held) { preview.style.cursor = under(p) ? 'grab' : ''; return; }
    const dx = p.x - held.from.x, dy = p.y - held.from.y;
    if (!held.moved && Math.hypot(dx, dy) < S * 0.006) return;
    held.moved = true;
    if (held.what === 'picture') {
      const [w, h] = held.free, to = {};
      if (w > 1) to.picX = Math.round(within(held.at.picX - dx / w * 100) * 10) / 10;
      if (h > 1) to.picY = Math.round(within(held.at.picY - dy / h * 100) * 10) / 10;
      change(to, held.kind);
    } else if (held.what === 'icon') change({ iconX: part(held.at.iconX + dx / S * 100), iconY: part(held.at.iconY + dy / S * 100) }, held.kind);
    else change({ pos: 'free', x: part((held.box.x + held.box.w / 2 + dx) / S * 100), y: part((held.box.y + held.box.h / 2 + dy) / S * 100) }, held.kind);
  });
  preview.addEventListener('pointerdown', (e) => {
    if (!design || e.button !== 0) return;
    const from = placeOf(e), hit = under(from);
    if (!hit) return;
    e.preventDefault();
    const [what, box] = hit, picture = pictureOf(design);
    held = { what, box, from, at: design, free: picture ? D.pictureAt(preview.width, design, picture).free : [0, 0], kind: 'drag' + e.timeStamp };
    preview.setPointerCapture(e.pointerId);
    preview.style.cursor = 'grabbing';
  });
  const letGo = () => { held = null; preview.style.cursor = ''; };
  preview.addEventListener('pointerup', letGo);
  preview.addEventListener('pointercancel', letGo);

  // ---------- the buttons ----------
  $('coverUndo').addEventListener('click', undo);
  $('coverRedo').addEventListener('click', redo);
  $('coverSurprise').addEventListener('click', () => change(surprise(design)));
  $('coverShuffle').addEventListener('click', () => change({ seed: newSeed() }));
  dialog.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    e.preventDefault();
    if (key === 'y' || e.shiftKey) redo(); else undo();
  });
  $('coverCancel').addEventListener('click', () => dialog.close());
  function finish() {
    if (Covers.put(editing, design)) dialog.close();
    else toast('The cover couldn’t be saved: telnes has no room left for it.');
  }
  $('coverSave').addEventListener('click', () => {
    if (!hasPicture(design) || !CoverPics.isFresh(design.pic)) { finish(); return; }
    // The picture first: a cover never names one that isn't on the disk.
    const open = editing;
    $('coverSave').disabled = true;
    CoverPics.keep(design.pic).then((ok) => {
      $('coverSave').disabled = false;
      if (!design || editing !== open) return;
      if (ok) finish(); else toast('The picture couldn’t be saved. The disk may be full.');
    });
  });
  $('coverRemove').addEventListener('click', () => { Covers.remove(editing); dialog.close(); });
  dialog.addEventListener('close', () => {
    if (dialog.open) return; // (This is told a moment later: it's open again already, for another cover.)
    design = null; editing = ''; past = []; ahead = []; held = null; reading++;
    const used = Covers.picturesUsed();
    if (used) CoverPics.dropFresh(used);
  });

  function open(rawId, title) {
    const id = Covers.plainId(rawId), has = Covers.designOf(id);
    editing = id;
    design = D.full(has || { style: 'Circles', seed: newSeed(), text: String(title || '').slice(0, 80) });
    past = []; ahead = []; lastKind = ''; drawnFor.looks = drawnFor.shapes = '';
    const spotify = id.startsWith('sp:'), own = id.startsWith('m:'), linked = Covers.halves(id).length > 1;
    $('coverNote').textContent = own ? 'Saved in this app on this PC.' : linked ? "Saved in this app on this PC, for the playlist on both services. Nothing changes on YouTube or Spotify." : spotify ? "Saved in this app on this PC. Your playlist on Spotify doesn't change." : "Saved in this app on this PC. Your playlist on YouTube doesn't change.";
    $('coverRemove').textContent = linked || own ? 'Remove this cover' : spotify ? "Use Spotify's cover" : "Use YouTube's cover";
    $('coverRemove').hidden = !has;
    $('coverSave').disabled = false;
    $('coverIconOwn').value = '';
    note('');
    all('.covmore').forEach((m) => { m.open = false; });
    fillOthers();
    findSongs();
    go('looks');
    dialog.showModal();
    dialog.scrollTop = 0;
  }

  return { open, LOOKS, withLook, surprise, firstSign };
})();
