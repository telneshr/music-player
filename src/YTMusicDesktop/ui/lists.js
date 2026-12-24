'use strict';

// Playlists kept ready. YouTube takes a while over long ones, so whole lists are fetched in the
// background and kept on this PC: opening one shows it at once, and it's then checked for changes.
const Lists = (() => {
  const DB = 'telnes-lists', STORE = 'lists', PAUSE_MS = 300, RETRY_MS = 1500, ANSWER_MS = 30000;
  const MAX_SONGS = 5000, MAX_LISTS = 60;
  const STALE_ON_OPEN = 10 * 60000, STALE_AT_START = 60 * 60000;
  const memory = new Map();
  let db = null;

  // Which songs, in which order, so an edit made anywhere shows up as a difference. Not their other
  // details: YouTube swaps between versions of some songs from one answer to the next. (Whether a song
  // can be taken off History counts too, so a list kept from before that existed is drawn again.)
  const fingerprint = (entry) => JSON.stringify([entry.editable, entry.shelves.map((s) => [s.title, s.items.map((i) => [i.id, browseIdOf(i), i.title, i.setVideoId, !!i.historyToken])])]);

  const ready = new Promise((resolve) => {
    let open;
    try { open = indexedDB.open(DB, 1); } catch { resolve(); return; }
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => resolve();
    open.onsuccess = () => {
      db = open.result;
      const cursor = db.transaction(STORE).objectStore(STORE).openCursor();
      cursor.onerror = () => resolve();
      cursor.onsuccess = () => {
        const c = cursor.result;
        if (!c) { resolve(); return; }
        memory.set(c.key, c.value);
        c.continue();
      };
    };
  });

  let version = 0; // (goes up when anything kept changes)
  ready.then(() => { version++; });
  function save(key, entry) {
    version++;
    memory.set(key, entry);
    if (memory.size > MAX_LISTS) {
      const oldest = [...memory.entries()].sort((a, b) => a[1].at - b[1].at)[0][0];
      memory.delete(oldest);
      if (db) try { db.transaction(STORE, 'readwrite').objectStore(STORE).delete(oldest); } catch { /* kept until next time */ }
    }
    if (db) try { db.transaction(STORE, 'readwrite').objectStore(STORE).put(entry, key); } catch { /* only kept until the app closes */ }
  }

  function forget(key) {
    version++;
    memory.delete(key);
    if (db) try { db.transaction(STORE, 'readwrite').objectStore(STORE).delete(key); } catch { /* replaced next time */ }
  }

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // One question to the page. A page that reloads never answers, so this gives up eventually.
  function ask(query) {
    return new Promise((resolve) => {
      const reqId = nextRequest++;
      const timer = setTimeout(() => { pending.delete(reqId); resolve({ ok: false, shelves: [] }); }, ANSWER_MS);
      pending.set(reqId, { onAnswer: (m) => { clearTimeout(timer); resolve(m); } });
      send('fetch', 0, JSON.stringify({ ...query, reqId }));
    });
  }

  // A whole list, batch by batch. Null when any of it couldn't be read.
  async function fetchWhole(query) {
    const first = await ask(query);
    if (!first.ok) return null;
    const shelves = first.shelves.map((s) => ({ ...s, items: [...s.items] }));
    for (const shelf of shelves) {
      let token = shelf.more;
      while (token && shelf.items.length < MAX_SONGS) {
        await wait(PAUSE_MS);
        const more = { kind: 'more', token, path: '/browse' };
        let m = await ask(more);
        if (!m.ok) { await wait(RETRY_MS); m = await ask(more); }
        // Half a list is never handed on as the whole one: the songs missing from it would look taken out of the
        // playlist, and "Check for changes" would take them out of the linked one on Spotify too.
        if (!m.ok) return null;
        shelf.items.push(...m.shelves.flatMap((s) => s.items));
        const gone = m.shelves.flatMap((s) => s.gone || []);
        if (gone.length) shelf.gone = [...(shelf.gone || []), ...gone];
        token = (m.shelves.find((s) => s.more) || {}).more || '';
      }
      shelf.more = token || '';
    }
    return { shelves, editable: !!first.editable, header: first.header || null, listDownload: first.listDownload || '', at: Date.now() };
  }

  // One list at a time, with a pause between them: this is background work, and it should stay quiet.
  const jobs = [];
  let working = null;

  async function work() {
    if (working) return;
    while (jobs.length) {
      working = jobs.shift();
      const job = working;
      const fresh = await fetchWhole(job.query);
      if (fresh) {
        const kept = memory.get(job.key);
        const changed = !kept || fingerprint(kept) !== fingerprint(fresh);
        save(job.key, fresh);
        job.listeners.forEach((fn) => fn(fresh, changed));
      } else job.failed.forEach((fn) => fn());
      working = null;
      if (jobs.length) await wait(PAUSE_MS);
    }
  }

  // Fetches a list again if it's older than `maxAge`. `listener` hears the result, and whether it changed;
  // `failed` that it couldn't be read.
  function refresh(key, query, { maxAge = STALE_ON_OPEN, first = false, listener = null, failed = null } = {}) {
    const kept = memory.get(key);
    if (kept && Date.now() - kept.at < maxAge) return false;
    const same = (working && working.key === key) ? working : jobs.find((j) => j.key === key);
    if (same) {
      if (listener) same.listeners.push(listener);
      if (failed) same.failed.push(failed);
      if (first && same !== working) { jobs.splice(jobs.indexOf(same), 1); jobs.unshift(same); }
      return true;
    }
    const job = { key, query, listeners: listener ? [listener] : [], failed: failed ? [failed] : [] };
    if (first) jobs.unshift(job); else jobs.push(job);
    work();
    return true;
  }

  // Only what's yours and worth keeping ready: your playlists and the Library's lists.
  function keyOf(query) {
    if (query.kind === 'browse') return /^VL/.test(query.browseId || '') ? 'browse:' + query.browseId : '';
    return ['playlists', 'albums', 'liked', 'history'].includes(query.kind) ? query.kind : '';
  }

  // Everything on the bar and in the Library, so they're ready before they're opened.
  function preload(items) {
    items.forEach((item) => {
      const query = { kind: 'browse', browseId: browseIdOf(item), params: item.endpoint.browseEndpoint.params };
      refresh(keyOf(query), query, { maxAge: STALE_AT_START });
    });
    ['liked', 'albums', 'history'].forEach((kind) => refresh(kind, { kind }, { maxAge: STALE_AT_START }));
  }

  // After an edit, or a like, what's kept is out of date.
  function changed(query) {
    if (query.kind === 'add' || query.kind === 'remove') {
      const key = 'browse:VL' + query.playlistId;
      refresh(key, { kind: 'browse', browseId: 'VL' + query.playlistId }, { maxAge: 0 });
    } else if (query.kind === 'create' || query.kind === 'rename') {
      refresh('playlists', { kind: 'playlists' }, { maxAge: 0 });
    } else if (query.kind === 'deletePlaylist' || query.kind === 'removeFromLibrary') {
      forget('browse:VL' + query.playlistId);
      refresh('playlists', { kind: 'playlists' }, { maxAge: 0 });
    }
  }

  function likedChanged() {
    ['liked', 'browse:VLLM'].forEach((key) => { const kept = memory.get(key); if (kept) kept.at = 0; });
  }

  return { ready, keyOf, get: (key) => memory.get(key), entries: () => [...memory.entries()], get version() { return version; }, refresh, preload, changed, likedChanged, ask, fetchWhole };
})();
