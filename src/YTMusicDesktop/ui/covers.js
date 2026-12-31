'use strict';

// Playlist covers made in the app. Each is saved as a small recipe (shapes, colours, text) on this
// PC and drawn when needed. Nothing is changed on YouTube or Spotify, and a cover is never drawn over theirs.
// Kept by the playlist's id: YouTube's as it is, Spotify's with "sp:" before it, telnes' own (mixes.js) with "m:". The two halves of a linked playlist
// (pllink.js) share theirs: made or taken away for one, it's so for both, and one made before they were linked shows
// on the other too.
// Drawing: coverdraw.js. The editor: covereditor.js. A picture in a cover is kept apart, under an id: coverpics.js.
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
  const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(saved)); return true; } catch { return false; } };

  // ---------- the pictures in them ----------
  const pictureOf = (d) => (d && d.fill === 'pic' && typeof d.pic === 'string' ? d.pic : '');
  /** Every picture a saved cover names. Null when what's saved can't be read: then nothing may be deleted. */
  function picturesUsed() {
    try {
      // (As it's saved now, too: another telnes window, the test copy, keeps the same storage.)
      const there = JSON.parse(localStorage.getItem(KEY)) || {};
      return new Set([...Object.values(there), ...Object.values(saved)].map(pictureOf).filter(Boolean));
    } catch { return null; }
  }
  const cleanPictures = () => { const used = picturesUsed(); if (used) CoverPics.clean(used); };
  const CLEAN_MS = 30000;
  if (typeof setTimeout === 'function') setTimeout(cleanPictures, CLEAN_MS); // (what a telnes closed halfway, or a restore, left)

  const images = new Map(), MOST_IMAGES = 150;
  async function image(design, size) {
    const key = size + JSON.stringify(design);
    if (images.has(key)) return images.get(key);
    await CoverDraw.fontReady(CoverDraw.full(design));
    const id = pictureOf(design), picture = id ? await CoverPics.load(id) : null;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    CoverDraw.draw(canvas, design, true, picture);
    const url = picture ? canvas.toDataURL('image/jpeg', 0.92) : canvas.toDataURL('image/png');
    if (id && !picture) return url; // (its picture couldn't be read: tried again next time)
    if (images.size >= MOST_IMAGES) images.delete(images.keys().next().value);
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
    // (Changed or taken away again meanwhile: the later one shows, whichever is drawn first.)
    image(design, size).then((url) => { if (img.dataset.coverId === id && designOf(id) === design) { img.onerror = null; img.src = url; } });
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
  const halves = (rawId) => { const id = plainId(rawId); return [id, twinOf(id)].filter(Boolean); };

  /** Saves the cover for a playlist (for both halves of a linked one). False when it couldn't be. */
  function put(id, design) {
    const was = saved, ids = halves(id);
    saved = { ...saved, ...Object.fromEntries(ids.map((x) => [x, CoverDraw.tidy(design)])) };
    if (!persist()) { saved = was; return false; }
    cleanPictures();
    ids.forEach(changed);
    return true;
  }
  function remove(id) {
    const ids = halves(id);
    ids.forEach((x) => { delete saved[x]; });
    if (persist()) cleanPictures();
    ids.forEach(changed);
  }
  /** The playlist is gone, so its cover goes too. */
  const forget = (rawId) => { const id = plainId(rawId); if (saved[id]) { delete saved[id]; if (persist()) cleanPictures(); } };

  /** The covers of the other playlists, each one once, the last made first. */
  function others(id) {
    const own = halves(id), seen = new Set(own.map((x) => JSON.stringify(saved[x]))), out = [];
    for (const [k, d] of Object.entries(saved).reverse()) {
      const as = JSON.stringify(d);
      if (own.includes(k) || !d || seen.has(as)) continue;
      seen.add(as);
      out.push({ ...d });
    }
    return out;
  }

  return {
    apply, put, remove, forget, others, picturesUsed, halves, plainId, designOf: (id) => designOf(plainId(id)), has: (id) => !!designOf(plainId(id)),
    open: (id, title) => CoverEditor.open(id, title), pairedBy: (fn) => { other = fn; }, joined, parted, onChange: (fn) => onChange.push(fn),
  };
})();
