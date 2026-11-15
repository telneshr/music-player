'use strict';

// Copies the interface's saved things once, from the browser data it used to share with the YouTube
// page to its own (see LightDrawing.cs). "#out" reads them, "#in" writes them. They only pass
// through the app, and go nowhere else.
(() => {
  const PART = 512 * 1024; // characters per message
  const DBS = [['telnes-lists', 'lists'], ['telnes-covers', 'covers']];
  const post = (m) => window.chrome.webview.postMessage(m);
  const done = (request) => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  // The same database and store as the interface opens (lists.js, savedcovers.js).
  function open(name, store) {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(store);
    return done(request);
  }

  async function readAll(name, store) {
    const db = await open(name, store);
    try {
      const s = db.transaction(store).objectStore(store);
      const [keys, values] = await Promise.all([done(s.getAllKeys()), done(s.getAll())]);
      return keys.map((k, i) => [k, values[i]]);
    } finally { db.close(); }
  }

  async function writeAll(name, store, rows) {
    const db = await open(name, store);
    try {
      const tx = db.transaction(store, 'readwrite'), s = tx.objectStore(store);
      rows.forEach(([k, v]) => s.put(v, k));
      await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
    } finally { db.close(); }
  }

  async function out() {
    const local = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      local[k] = localStorage.getItem(k);
    }
    const there = (await indexedDB.databases()).map((d) => d.name);
    const dbs = {};
    for (const [name, store] of DBS) if (there.includes(name)) dbs[name] = await readAll(name, store);
    const text = JSON.stringify({ local, dbs });
    const n = Math.ceil(text.length / PART);
    for (let i = 0; i < n; i++) post({ type: 'movePart', text: text.slice(i * PART, (i + 1) * PART) });
    post({ type: 'moveOut', n });
  }

  async function write(text) {
    const data = JSON.parse(text);
    Object.entries(data.local || {}).forEach(([k, v]) => { if (typeof v === 'string') localStorage.setItem(k, v); });
    for (const [name, store] of DBS) {
      const rows = data.dbs && data.dbs[name];
      if (Array.isArray(rows) && rows.length) await writeAll(name, store, rows);
    }
  }

  if (location.hash === '#out') {
    out().catch((e) => post({ type: 'moveFailed', name: e && e.name }));
  } else if (location.hash === '#in') {
    const parts = [];
    window.chrome.webview.addEventListener('message', (e) => {
      const m = e.data;
      if (m.type === 'movePart') parts.push(m.text);
      else if (m.type === 'moveIn') {
        if (m.n !== parts.length) { post({ type: 'moveIn', ok: false }); return; }
        write(parts.join('')).then(() => post({ type: 'moveIn', ok: true }), () => post({ type: 'moveIn', ok: false }));
      }
    });
  }
})();
