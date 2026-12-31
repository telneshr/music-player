// A made-up telnes for copying playlists (ui/pllink.js, plcopy.js, plsync.js and plreview.js's model as they are), with made-up services and a
// clock of its own: a copy that takes a quarter of an hour runs in a moment, and says how long it took.
// Used by plcopy.test.cjs; nothing is reached.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ui = path.join(__dirname, '../src/YTMusicDesktop/ui');
const read = (f) => fs.readFileSync(path.join(ui, f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), stats = read('stats.js'), model = read('mainlist.js').split("if (typeof module !== 'undefined'")[0];
const cut = (s, from, to) => { const a = s.indexOf(from), b = s.indexOf(to, a); if (a < 0 || b <= a) throw new Error('not found: ' + from); return s.slice(a, b); };
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const HELPERS = [line('foldName'), line('coreTitle'), line('artistsOf'), line('isSpotifyId'), cut(app, 'const lengthIn', 'const ytTwins'), cut(app, 'const isLiveOne', '// What a title says beside'),
  cut(app, 'const artistOfItem', ';\n') + ';', cut(stats, '  const SAME_RECORDING', "  // Spotify's entries are added"), model.replace("'use strict';", '')].join('\n');
const names = vm.runInNewContext(`${HELPERS}; ({ nameOf, sameSong, isLive: isLiveOne, plain: MainListModel.plainTitle })`);

// ---------- a clock that jumps to whatever is waited for next ----------
function clock() {
  let now = 1e12, n = 0, timers = [];
  return {
    now: () => now,
    set: (fn, ms = 0) => { timers.push({ id: ++n, at: now + Math.max(0, ms), fn }); return n; },
    clear: (id) => { timers = timers.filter((t) => t.id !== id); },
    // Until `ok`, or until nothing is waited for any more.
    async run(ok) {
      for (;;) {
        for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
        if (ok()) return true;
        if (!timers.length) return false;
        const next = timers.reduce((a, b) => (b.at < a.at || (b.at === a.at && b.id < a.id) ? b : a));
        timers = timers.filter((t) => t !== next);
        now = Math.max(now, next.at);
        next.fn();
      }
    },
  };
}

function element(tag, cls = '', text = '') {
  const e = {
    tag, className: cls, own: text, kids: [], dataset: {}, attrs: {}, listeners: {}, hidden: false, disabled: false, open: false, checked: false,
    append(...k) { e.kids.push(...k); }, replaceChildren(...k) { e.own = ''; e.kids = k; }, get children() { return e.kids; },
    setAttribute(k, v) { e.attrs[k] = v; }, addEventListener(k, fn) { e.listeners[k] = fn; }, click() { return e.listeners.click && e.listeners.click(); },
    showModal() { e.open = true; }, close() { e.open = false; if (e.listeners.close) e.listeners.close(); }, classList: { toggle() {} }, querySelectorAll: () => [],
    get textContent() { return e.own + e.kids.map((k) => (k && k.textContent) || '').join(' '); }, set textContent(v) { e.kids = []; e.own = v; },
  };
  return e;
}
const every = (e, ok) => [e, ...e.kids.flatMap((k) => (k && k.kids ? every(k, () => true) : []))].filter(ok);

/** An IndexedDB that lives in a Map, so a second telnes finds what the first one kept. */
function database(disk) {
  const later = (r, f = 'onsuccess') => { queueMicrotask(() => r[f] && r[f]()); return r; };
  const store = (all) => ({
    put: (v, k) => { all.set(k, structuredClone(v)); }, delete: (k) => { all.delete(k); },
    openCursor() {
      const list = [...all.entries()], r = {};
      let i = 0;
      const step = () => { r.result = i < list.length ? { key: list[i][0], value: structuredClone(list[i][1]), continue: () => { i++; queueMicrotask(step); } } : null; if (r.onsuccess) r.onsuccess(); };
      queueMicrotask(step);
      return r;
    },
  });
  return { open: (name) => { const all = disk.get(name) || disk.set(name, new Map()).get(name); return later({ result: { createObjectStore() {}, transaction: () => ({ objectStore: () => store(all) }) } }); } };
}

/**
 * `yt` and `sp`: what both services hold: { songs: [{ id, title, artist, album?, albumId?, dur }] } (all there is to find) and
 * `playlists` (id -> [song ids], changed by the copy). `kept`, `disk`: what telnes keeps, shared by two pages to restart it.
 * `took`: how long each thing takes, ms. `code`: the scripts to run (else the ones here).
 */
function page({ world, kept = {}, disk = new Map(), lists = [], heard = {}, spLists = [], testCopy = false, took = {}, code = null, mine = [], listHere = null, refuse = () => null, api: web = null }) {
  const time = clock(), els = {}, log = [], toasts = [];
  const T = { search: 350, songs: 110, create: 530, act: 650, group: 750, ytRead: 600, spRead: 8000, spFind: 900, spChange: 950, ...took };
  const $ = (id) => els[id] || (els[id] = element('div'));
  $('spotifyOn').checked = true;
  const find = (side, q) => { const words = names.nameOf({ t: q, a: '' }).core; return world[side].songs.filter((s) => words.includes(names.nameOf({ t: s.title, a: '' }).core.slice(0, 60)) || (world.wide && words.includes(names.nameOf({ t: s.artist, a: '' }).core))); };
  const item = (s) => ({ id: s.id, setVideoId: s.setVideoId, title: s.title, artists: s.artist.split(', ').map((name) => ({ name, browseId: (world.yt.artists || {})[name] })), album: s.album ? { name: s.album } : null, time: `${Math.floor(s.dur / 60)}:${String(s.dur % 60).padStart(2, '0')}`, isVideo: !!s.video });
  const ytById = new Map(world.yt.songs.map((s) => [s.id, s])), spById = new Map(world.sp.songs.map((s) => [s.id, s]));
  const wait = (ms) => new Promise((r) => time.set(r, ms));
  let set = 0;
  const VirtualDate = class extends Date { constructor(...a) { if (a.length) super(...a); else super(time.now()); } static now() { return time.now(); } };
  const context = {
    $, make: element, testCopy, console, setTimeout: time.set, clearTimeout: time.clear, performance: { now: time.now }, Date: VirtualDate, queueMicrotask, structuredClone,
    indexedDB: database(disk), stored: (k, f) => (k in kept ? JSON.parse(kept[k]) : f), store: (k, v) => { if (!testCopy) kept[k] = JSON.stringify(v); },
    browseIdOf: (i) => i.browseId || (i.endpoint && i.endpoint.browseId) || (/^PL/.test(i.id) ? i.id : ''), isSpotifyDj: () => false, toast: (t) => toasts.push(t), askConfirm: (q) => { shown.confirm = q; }, railItems: mine.map((m) => ({ title: m.name, browseId: 'VL' + m.id })),
    Stats: { nameOf: names.nameOf, sameSong: names.sameSong, songs: () => heard },
    MainList: { keptSpotify: async () => spLists.map((songs) => ({ songs })), songsKept: async () => listHere, keep() {} },
    Lists: {
      ready: Promise.resolve(), entries: () => lists.map((songs, i) => ['l' + i, { shelves: [{ items: songs.map(item) }] }]), refresh: (key) => log.push(['refresh', key]), get: () => null,
      fetchWhole: async (q) => {
        const by = /^VLOLAK(.+)$/.exec(q.browseId);
        if (by) { log.push(['artist', by[1]]); await wait(T.ytRead); return { shelves: [{ items: world.yt.songs.filter((s) => s.artist === by[1]).map(item) }] }; }
        log.push(['ytRead']); await wait(T.ytRead); const l = (world.yt.stale && world.yt.stale(time.now())) || world.yt.playlists[q.browseId.slice(2)]; return l ? { shelves: [{ ...(world.yt.gone ? { gone: world.yt.gone } : {}), ...(world.yt.more ? { more: 'next' } : {}), items: l.map((x) => item({ ...ytById.get(x.id), setVideoId: x.set })) }] } : null;
      },
    },
    libraryLoaded: true, loadRailLists() {}, loadLibrary() {}, current: 'library', openDetail() {},
    fetchData: async (q) => {
      if (q.kind === 'browse') { await wait(T.search); const by = Object.entries(world.yt.artists || {}).find(([, id]) => id === q.browseId); return { ok: true, shelves: [{ title: 'Top songs', items: [], seeAll: { browseId: 'VLOLAK' + by[0] } }] }; }
      log.push([q.kind, q.query || q.videoIds.length]);
      await wait(q.kind === 'search' ? T.search : T.songs);
      const no = refuse(q); if (no) return no;
      return { ok: true, shelves: [{ items: (q.kind === 'search' ? find('yt', q.query) : q.videoIds.map((id) => ytById.get(id)).filter(Boolean)).map(item) }] };
    },
    act: async (q) => {
      log.push([q.kind, (q.videoIds || [q.videoId]).length]);
      await wait(q.kind === 'create' ? T.create : /Many/.test(q.kind) ? T.group : T.act);
      const no = refuse(q), into = () => world.yt.playlists[q.playlistId];
      if (no) return no;
      const put = (id) => { const x = { id, set: 'S' + ++set }; into().push(x); return { id, setVideoId: x.set }; };
      if (q.kind === 'deletePlaylist') { delete world.yt.playlists[q.playlistId]; return { ok: true }; }
      if (q.kind === 'create') { world.yt.playlists.PLnew = []; q.playlistId = 'PLnew'; put(q.videoId); return { ok: true, playlistId: 'PLnew' }; }
      if (q.kind === 'add') { put(q.videoId); return { ok: true }; }
      if (q.kind === 'addMany') return q.videoIds.some((id) => (ytById.get(id) || { bad: true }).bad) ? { ok: false, code: 400 } : { ok: true, added: q.videoIds.map(put) };
      const sets = q.setVideoIds || [q.setVideoId];
      if (!sets.every((x) => into().some((y) => y.set === x))) return { ok: false, code: 400 };
      world.yt.playlists[q.playlistId] = into().filter((x) => !sets.includes(x.set));
      return { ok: true };
    },
    send: (cmd, n, body) => {
      const q = JSON.parse(body);
      if (cmd === 'spotifyFind') {
        log.push(['spFind', q.q]);
        time.set(() => api.onFound({ id: q.id, found: find('sp', q.q).map((s) => ({ track: s.id, title: s.title, artists: s.artist.split(', '), album: s.albumId, albumName: s.album || '', dur: s.dur })) }), T.spFind);
        return;
      }
      // (`api`: the person's own Spotify app is signed in, and answers this; undefined: no answer at all.)
      if (cmd === 'spApi' && web) {
        log.push(['api ' + q.op, (q.tracks || []).length]);
        const says = q.op === 'status' ? { ok: true, data: { clientId: true, signedIn: true } } : web(q);
        if (says) time.set(() => api.answer({ rid: q.rid, ...says }), T.act);
        return;
      }
      if (cmd === 'spApi') { time.set(() => api.answer({ rid: q.rid, ok: true, data: { clientId: false, signedIn: false } }), 1); return; }
      log.push(['sp ' + q.op, q.track || '']);
      const list = world.sp.playlists[q.playlist];
      time.set(() => {
        if (q.op === 'read') { api.answer({ rid: q.rid, ok: true, songs: list.map((id) => spById.get(id)) }); return; }
        const says = refuse(q) || { ok: true, sure: true };
        if (says.ok && !says.lost) world.sp.playlists[q.playlist] = q.on ? [...list, q.track] : list.filter((id) => id !== q.track);
        api.answer({ rid: q.rid, ...says });
      }, q.op === 'read' ? T.spRead : T.spChange);
    },
  };
  // What plreview.js draws, without the drawing: `shown` is what it was given last.
  const shown = { choice: null, review: null, progress: null, asked: '', pill: null, open: null, same: null, confirm: null };
  const say = (text) => $('plLinkBody').replaceChildren(element('p', '', text));
  context.SpPage = { songsOf: () => null, refresh() {} };
  context.PlReview = {
    pill: (p, open) => { shown.pill = p; shown.open = open; }, sameName: (body, o) => { shown.same = o; say('One with that name'); },
    choose: (body, o) => { shown.choice = o; say('Two ways'); }, askTuneMyMusic: (to) => { shown.asked = to; },
    progress: (body, o) => { shown.progress = o; say(`${o.what} ${o.done} of ${o.total}`); },
    show: (body, model, o) => { shown.review = { model, ...o }; say(o.failed ? o.failed + ' failed' : 'Review'); },
  };
  context.Covers = { pairedBy() {}, joined() {}, parted() {}, forget() {} };
  context.window = context;
  const api = vm.runInNewContext(`${HELPERS}\n${(code || [...['plsync.js', 'plcopy.js'].map(read), read('plreview.js').split("if (typeof module !== 'undefined'")[0], read('pllink.js')]).map((s) => s.replace("'use strict';", '')).join('\n')}\n;PlLink`, context);
  const foot = (re) => every($('plLinkFoot'), (e) => e.tag === 'button' && re.test(e.textContent))[0];
  return { api, $, time, log, toasts, kept, disk, foot, shown, body: () => $('plLinkBody').textContent, count: (kind) => log.filter((x) => x[0] === kind).length };
}
module.exports = { page, names, clock };
