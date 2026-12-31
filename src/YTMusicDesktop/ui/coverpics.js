'use strict';

// The pictures in playlist covers: the person's own, or covers of the playlist's songs laid side by side. Each is kept
// scaled down in a database of its own (localStorage is small, and the lyrics live there), under an id its cover's
// recipe names (covers.js). A picture never changes: another one gets another id. One no cover names is deleted.
// A new picture is only in memory until its cover is saved.
const CoverPics = (() => {
  const DB = 'telnes-coverpictures', STORE = 'pictures', SIDE = 1200, QUALITY = 0.84;
  const loaded = new Map(); // id -> the picture, ready to draw (or being read)
  const fresh = new Map(); // id -> its data, not kept yet
  let db = null;

  const opened = () => db || (db = new Promise((resolve) => {
    let ask;
    try { ask = indexedDB.open(DB, 1); } catch { resolve(null); return; }
    ask.onupgradeneeded = () => ask.result.createObjectStore(STORE);
    ask.onerror = () => { db = null; resolve(null); };
    ask.onsuccess = () => resolve(ask.result);
  }));
  /** Runs `fn` on the store and answers its result once it's on the disk, or undefined when that didn't work. */
  async function ask(mode, fn) {
    const store = await opened();
    if (!store) return undefined;
    return new Promise((resolve) => {
      try {
        const tx = store.transaction(STORE, mode), r = fn(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(r ? r.result : true);
        tx.onerror = tx.onabort = () => resolve(undefined);
      } catch { resolve(undefined); }
    });
  }

  const picture = (src, cross) => new Promise((resolve) => {
    const img = new Image();
    if (cross) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });

  /** The picture with this id, ready to draw, or null when it isn't there. */
  function load(id) {
    if (!id) return Promise.resolve(null);
    if (!loaded.has(id)) {
      const reading = (async () => { const data = fresh.get(id) || await ask('readonly', (s) => s.get(id)); return data ? picture(data) : null; })();
      loaded.set(id, reading);
      reading.then((img) => { if (!img) loaded.delete(id); else if (loaded.has(id)) loaded.set(id, img); });
    }
    return Promise.resolve(loaded.get(id));
  }
  /** The same without waiting: null while it's still being read. */
  const now = (id) => { const p = loaded.get(id); return p && !(p instanceof Promise) ? p : null; };

  async function add(canvas) {
    // (WebP keeps see-through parts, and is about half the size of a JPEG.)
    const data = canvas.toDataURL('image/webp', QUALITY), id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    fresh.set(id, data);
    if (!await load(id)) { fresh.delete(id); return ''; }
    return id;
  }
  const board = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  /** A picture from a file: its id, or '' when it can't be read. */
  async function fromFile(file) {
    let bitmap;
    try { bitmap = await createImageBitmap(file); } catch { return ''; }
    const by = Math.min(1, SIDE / Math.max(bitmap.width, bitmap.height)), c = board(Math.max(1, Math.round(bitmap.width * by)), Math.max(1, Math.round(bitmap.height * by)));
    const pen = c.getContext('2d');
    pen.imageSmoothingQuality = 'high';
    pen.drawImage(bitmap, 0, 0, c.width, c.height);
    bitmap.close();
    return add(c);
  }

  /** Song covers side by side, `n` of them (1, 4, 9 or 16), as one picture. '' when too few can be loaded. */
  async function fromCovers(urls, n) {
    const row = Math.round(Math.sqrt(n)), cell = Math.round(SIDE / row), c = board(cell * row, cell * row), pen = c.getContext('2d');
    const waiting = [...urls];
    let at = 0;
    // (A cover that can't be loaded gives its place to the next one.)
    while (at < n && waiting.length) {
      const some = await Promise.all(waiting.splice(0, n - at).map((url) => songCover(url, cell)));
      for (const img of some) {
        if (!img) continue;
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        pen.imageSmoothingQuality = 'high';
        pen.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, at % row * cell, Math.floor(at / row) * cell, cell, cell);
        at++;
      }
    }
    return at < n ? '' : add(c);
  }
  // From the internet, else the copy a downloaded song has.
  async function songCover(url, size) {
    const large = url.replace(/=w\d+-h\d+[^/]*$/, `=w${size}-h${size}`).replace(/=s\d+[^/]*$/, `=s${size}`);
    const img = await picture(large, true);
    if (img) return img;
    const saved = await SavedCovers.find(url);
    return saved ? picture(saved) : null;
  }

  /** Puts a new picture on the disk. False when that didn't work. */
  async function keep(id) {
    if (!fresh.has(id)) return true;
    if (await ask('readwrite', (s) => s.put(fresh.get(id), id)) === undefined) return false;
    return await ask('readonly', (s) => s.count(id)) === 1;
  }
  const isFresh = (id) => fresh.has(id);
  /** The editor closed: what it tried out isn't needed any more. used: the ids saved covers name. */
  function dropFresh(used) {
    for (const id of fresh.keys()) if (!used.has(id)) loaded.delete(id);
    fresh.clear();
  }
  /** Deletes the pictures no cover names. */
  async function clean(used) {
    const ids = await ask('readonly', (s) => s.getAllKeys());
    const gone = (ids || []).filter((id) => !used.has(id) && !fresh.has(id));
    if (!gone.length) return;
    gone.forEach((id) => loaded.delete(id));
    await ask('readwrite', (s) => { gone.forEach((id) => s.delete(id)); return null; });
  }

  return { load, now, fromFile, fromCovers, keep, isFresh, dropFresh, clean };
})();
