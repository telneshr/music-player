'use strict';

// Covers of downloaded songs, kept on this PC so they still show without internet. Each is fetched
// once, one at a time and at a modest size, and songs from one album share a single copy.
const SavedCovers = (() => {
  const DB = 'telnes-covers', STORE = 'covers', SIZE = 480, QUALITY = 0.85, GAP_MS = 400, RETRY_MS = 10 * 60 * 1000;

  // The same cover comes in many sizes, so it's known by what stays the same between them.
  const keyOf = (url) => {
    try {
      const u = new URL(url);
      const video = /(^|\.)ytimg\.com$/.test(u.hostname) && u.pathname.match(/\/vi(?:_webp)?\/([\w-]+)\//);
      return video ? 'video:' + video[1] : u.pathname.replace(/=[^/]*$/, '');
    } catch { return ''; }
  };

  const ready = new Promise((resolve) => {
    let open;
    try { open = indexedDB.open(DB, 1); } catch { resolve(null); return; }
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => resolve(null);
    open.onsuccess = () => resolve(open.result);
  });

  async function ask(mode, run) {
    const db = await ready;
    if (!db) return undefined;
    return new Promise((resolve) => {
      const r = run(db.transaction(STORE, mode).objectStore(STORE));
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(undefined);
    });
  }

  const find = (url) => {
    const key = keyOf(url);
    return key ? ask('readonly', (s) => s.get(key)) : Promise.resolve(undefined);
  };

  function fetchCover(url) {
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const scale = Math.min(1, SIZE / Math.max(img.naturalWidth, img.naturalHeight));
          const c = document.createElement('canvas');
          c.width = Math.round(img.naturalWidth * scale);
          c.height = Math.round(img.naturalHeight * scale);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', QUALITY));
        } catch { resolve(''); }
      };
      img.onerror = () => resolve('');
      img.src = url.replace(/=w\d+-h\d+[^/]*$/, `=w${SIZE}-h${SIZE}`).replace(/=s\d+[^/]*$/, `=s${SIZE}`);
    });
  }

  const have = ask('readonly', (s) => s.getAllKeys()).then((keys) => new Set(keys || []));
  const queued = new Set();
  let waiting = [], missed = [], running = false, retry = 0;

  async function fetchWaiting() {
    if (running) return;
    running = true;
    const known = await have;
    while (waiting.length && !offline) {
      const url = waiting.shift(), key = keyOf(url);
      const data = await fetchCover(url);
      if (data) {
        await ask('readwrite', (s) => s.put(data, key));
        known.add(key);
      } else missed.push(url);
      await new Promise((r) => setTimeout(r, GAP_MS));
    }
    running = false;
    if ((waiting.length || missed.length) && !retry) {
      retry = setTimeout(() => {
        retry = 0;
        waiting.push(...missed);
        missed = [];
        fetchWaiting();
      }, RETRY_MS);
    }
  }

  async function keep(urls) {
    const known = await have;
    urls.map(safeArt).filter(Boolean).forEach((url) => {
      const key = keyOf(url);
      if (!key || known.has(key) || queued.has(key)) return;
      queued.add(key);
      waiting.push(url);
    });
    fetchWaiting();
  }

  async function clear() {
    (await have).clear();
    queued.clear();
    waiting = [];
    missed = [];
    await ask('readwrite', (s) => s.clear());
  }

  // Any picture in the app that can't load gets its saved copy, if there is one.
  document.addEventListener('error', async (e) => {
    const img = e.target;
    if (img.tagName !== 'IMG' || img.src.startsWith('data:')) return;
    const asked = img.src, saved = await find(asked);
    if (saved && img.src === asked) img.src = saved;
  }, true);

  const sameCover = (a, b) => !!a && !!b && keyOf(a) === keyOf(b);

  return { keep, find, clear, sameCover, keyOf };
})();
