'use strict';
// Linking a YouTube Music playlist with a Spotify playlist (2026-12-10): the window behind the playlist page's
// "Link with Spotify" button, and the Spotify app setting. What to change is decided in plsync.js; this reads
// both playlists, looks up the songs missing on the other side, shows the plan (Preview changes: nothing
// happens before the person presses Sync), carries it out, and keeps an Undo. What makes a long copy quick (songs
// known on both services, songs added many at a time) is in plcopy.js.
//
// Spotify is reached two ways: through the person's own Spotify developer app (the Web API, SpotifyApi.cs:
// fast and sure; Spotify asks its owner to have Premium), or else through Spotify's hidden page (slower,
// song by song). The link is kept by Spotify's playlist id, so either way can carry on a link the other made.
const PlLink = (() => {
  const TEST = 'telnes link test';
  const links = () => stored('plLinks', []);
  const keepLinks = (list) => { store('plLinks', list); if (typeof Playlists !== 'undefined') { Playlists.render(); Playlists.markPage(); } if (typeof SpPage !== 'undefined') SpPage.refresh(); };
  const linkedFrom = (spId) => links().find((l) => l.sp.id === spId) || null;
  const linkFor = (ytId) => links().find((l) => l.yt.id === ytId) || null;
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------- asking C# (both ways answer by rid) ----------
  let nextRid = 1;
  const waiting = new Map();
  const ask = (cmd, body, limitMs = 120000, onPart = null) => new Promise((resolve) => {
    const rid = 'pl' + nextRid++;
    const timer = setTimeout(() => { waiting.delete(rid); resolve({ ok: false, why: 'slow' }); }, limitMs);
    waiting.set(rid, (m) => { if (m.part) { if (onPart) onPart(m); return; } clearTimeout(timer); resolve(m); });
    send(cmd, 0, JSON.stringify({ ...body, rid }));
  });
  function answer(m) {
    const done = waiting.get(m.rid);
    if (!done) return false;
    if (!m.part) waiting.delete(m.rid);
    done(m);
    return true;
  }
  // Spotify's search page answers by the id it was given (the page way of finding a song).
  const finds = new Map();
  function onFound(m) {
    const done = finds.get(m.id);
    if (!done) return false;
    finds.delete(m.id);
    done(m.found || []);
    return true;
  }

  // ---------- Spotify: the Web API when signed in, else the page ----------
  let api = { clientId: false, signedIn: false };
  async function apiStatus() {
    const m = await ask('spApi', { op: 'status' }, 10000);
    if (m.ok && m.data) api = m.data;
    return api;
  }
  const viaApi = () => api.clientId && api.signedIn;
  // (Spotify may refuse a personal app's changes (403) while still letting it read: then changes go through the
  // page for the rest of this session, and reading stays on the Web API.)
  let writesViaPage = false;
  const spSong = (x) => ({ id: x.id, title: x.title, artist: x.artist || '', album: x.album || '', albumId: x.albumId || '', dur: x.dur || 0, art: x.art || '' });
  const Sp = {
    async lists() {
      if (viaApi()) {
        const m = await ask('spApi', { op: 'playlists' });
        if (m.ok) return { ok: true, lists: m.data.filter((p) => p.mine) };
        if (m.why !== 'signedOut' && m.why !== 'denied') return { ok: false, why: m.why };
        if (m.why === 'signedOut') api.signedIn = false;
      }
      const m = await ask('spPage', { op: 'lists' });
      return m.ok ? { ok: true, lists: m.lists } : { ok: false, why: m.why };
    },
    async read(id, onPart = null) {
      if (viaApi()) {
        const m = await ask('spApi', { op: 'read', playlist: id });
        if (m.ok) return { ok: true, songs: m.data.map(spSong) };
        if (m.why !== 'denied' && m.why !== 'signedOut') return { ok: false, why: m.why };
      }
      const m = await ask('spPage', { op: 'read', playlist: id }, 300000, onPart && ((p) => onPart(p.songs.map(spSong))));
      return m.ok ? { ok: true, songs: m.songs.map(spSong) } : { ok: false, why: m.why };
    },
    async search(song) {
      const q = `${song.title} ${String(song.artist).split(',')[0]}`.trim().slice(0, 200);
      if (viaApi()) {
        const m = await ask('spApi', { op: 'search', q });
        if (m.ok) return m.data.map(spSong);
        if (m.why !== 'denied') return null;
      }
      const id = 'pl:' + nextRid++;
      const found = await new Promise((resolve) => {
        const timer = setTimeout(() => { finds.delete(id); resolve(null); }, 25000);
        finds.set(id, (f) => { clearTimeout(timer); resolve(f); });
        send('spotifyFind', 0, JSON.stringify({ q, id }));
      });
      return found && found.map((x) => ({ id: x.track, title: x.title, artist: (x.artists || []).join(', '), album: x.albumName || '', albumId: x.album, dur: x.dur || 0, q })).filter((x) => x.id); // (`q`: where its row is, to add it from there)
    },
    // Changes: a list of songs at once through the Web API, or one at a time on the page. `settled`: see plcopy.js.
    async change(link, songs, add, settled) {
      if (viaApi() && !writesViaPage) {
        const m = await ask('spApi', { op: add ? 'add' : 'remove', playlist: link.sp.id, tracks: songs.map((s) => s.id) });
        if (m.why !== 'denied') { settled(m.ok ? songs : [], songs.length); return songs.map(() => m.ok ? '' : m.why || 'failed'); }
        writesViaPage = true;
      }
      const out = [], unseen = [];
      for (const s of songs) {
        const m = await ask('spPage', { op: 'change', playlist: link.sp.id, name: link.sp.name, track: s.id, album: s.albumId || '', title: s.title, q: s.q || '', on: add }, 60000);
        const seen = m.ok && m.sure; // (Spotify showed that it's in: nothing left to wait for)
        if (m.ok && add && !seen) unseen.push(out.length);
        out.push(m.ok ? '' : m.why || 'failed');
        settled(seen || (m.ok && !add) ? [s] : [], out.length);
        await pause(add && m.ok ? 100 : 1200); // (one it didn't show was waited for on the page already)
      }
      // The ones it didn't show are looked for in the playlist. One that isn't there is tried again at the next check:
      // taken for added, it would look taken away there, and go from YouTube Music too.
      if (unseen.length) {
        await pause(1500);
        const now = await Sp.read(link.sp.id);
        const there = now.ok ? new Set(now.songs.map((s) => s.id)) : null;
        for (const i of unseen) if (!there || !there.has(songs[i].id)) out[i] = there ? 'failed' : 'slow';
        settled(unseen.filter((i) => !out[i]).map((i) => songs[i]), songs.length);
      }
      return out;
    },
  };

  // ---------- YouTube Music ----------
  const ytArtist = (it) => ((it.artists || []).length ? it.artists.map((a) => a.name).join(', ') : String(it.subtitle || '').split(/\s*[•·]\s*/)[0]);
  const ytSong = (it) => ({ id: it.id, setVideoId: it.setVideoId || '', title: it.title, artist: ytArtist(it), album: (it.album && it.album.name) || '', dur: lengthIn(it.time) || lengthIn(it.subtitle) });
  const YT_REFUSED_MS = 10 * 60000;
  let ytRefusedAt = 0;
  // One question to YouTube Music that changes a playlist. No answer in 45 s: nobody knows.
  const change = (q) => Promise.race([act(q), pause(45000).then(() => ({ ok: false, code: 0 }))]);
  const Yt = {
    async read(id) {
      const whole = await Lists.fetchWhole({ kind: 'browse', browseId: 'VL' + id });
      if (!whole) return { ok: false, why: 'failed' };
      return { ok: true, songs: whole.shelves.flatMap((s) => s.items).filter((i) => i.id && !(i.endpoint && i.endpoint.browseEndpoint)).map(ytSong) };
    },
    // What was found is kept (plcopy.js: Found): closing this window and coming back asks nothing again.
    // Once YouTube refuses searches (too many came quickly), the rest aren't asked: they're left for next time.
    async search(song) {
      if (Date.now() - ytRefusedAt < YT_REFUSED_MS) return null;
      const m = await fetchData({ kind: 'search', query: `${song.title} ${String(song.artist).split(',')[0]}`, filter: 'songs' });
      if (m.refused) ytRefusedAt = Date.now();
      if (!m.ok) return null;
      return m.shelves.flatMap((s) => s.items).filter((i) => i.id && !i.isVideo).map(ytSong);
    },
    // Many at a time. A song added gets its place's own id (setVideoId), so an Undo finds it.
    async change(link, songs, add, settled) {
      const can = songs.filter((s) => add || s.setVideoId);
      const out = await PlCopy.inGroups(can, add, {
        send: async (list) => {
          const videoIds = list.map((s) => s.id);
          const m = await change({ kind: add ? 'addMany' : 'removeMany', playlistId: link.yt.id, videoIds, ...(add ? {} : { setVideoIds: list.map((s) => s.setVideoId) }) });
          const added = m.added || [];
          if (add && added.length) {
            for (const s of list) { const at = added.findIndex((x) => x.id === s.id); if (at >= 0) s.setVideoId = added[at].setVideoId; }
            return { state: 'done', in: added.map((x) => x.id) };
          }
          if (m.ok) return { state: add ? 'unknown' : 'done', in: null };
          return { state: [401, 403, 429].includes(m.code) ? 'busy' : m.code >= 400 && m.code < 500 ? 'refused' : 'unknown' };
        },
        read: async () => { const r = await Yt.read(link.yt.id); return r.ok ? new Set(r.songs.map((s) => s.id)) : null; },
        wait: pause, settled,
      });
      // (The list kept for its page is read again once, a little later: right after a change YouTube may still show the old one.)
      setTimeout(() => Lists.refresh('browse:VL' + link.yt.id, { kind: 'browse', browseId: 'VL' + link.yt.id }, { maxAge: 0 }), 4000);
      return songs.map((s) => { const at = can.indexOf(s); return at < 0 ? 'failed' : out[at] === 'busy' ? 'ytBusy' : out[at]; });
    },
  };

  // (While telnes is tested, a test copy changes only playlists named "telnes link test…", on both services.)
  const allowed = (link) => !testCopy || (link.yt.name.toLowerCase().startsWith(TEST) && link.sp.name.toLowerCase().startsWith(TEST));

  // ---------- the window ----------
  const dlg = () => $('plLinkDialog');
  let ctx = null; // { yt: {id, name}, link, plan, now, run, from } (from: opened from this Spotify playlist)
  const body = () => $('plLinkBody');
  const foot = (...btns) => { const f = $('plLinkFoot'); f.replaceChildren(make('span', 'spacer'), ...btns); };
  const button = (text, cls, run) => { const b = make('button', cls && cls.startsWith('textbtn') ? cls : 'btn' + (cls ? ' ' + cls : ''), text); b.type = 'button'; b.addEventListener('click', run); return b; };
  const say = (text, cls = 'spnote') => body().replaceChildren(make('p', cls, text));
  // How far a long job is, and about how long the rest takes once that's known. The same two lines are kept, so
  // nothing on screen jumps.
  function progress(text, leftMs = 0) {
    const kids = body().children, own = kids && kids.length === 2 && kids[1].className === 'scmuted plnote';
    if (!own) body().replaceChildren(make('p', 'spnote', text), make('p', 'scmuted plnote', PlCopy.leftText(leftMs)));
    else { kids[0].textContent = text; kids[1].textContent = PlCopy.leftText(leftMs); }
  }
  const close = button.bind(null, 'Close', '', () => dlg().close());
  const how = () => (viaApi() && !writesViaPage ? 'Through your Spotify app.' : 'Through the Spotify page, song by song. Slower; your Spotify app in Settings makes it faster.');

  // `check`: a linked one goes straight to looking for changes.
  async function open(item, check = false) {
    const id = browseIdOf(item).replace(/^VL/, '');
    ctx = { yt: { id, name: item.title }, link: linkFor(id), run: 0 };
    $('plLinkHead').textContent = 'Link with Spotify';
    $('plLinkWhat').textContent = '';
    say('Checking Spotify…');
    foot(close());
    dlg().showModal();
    await apiStatus();
    if (!spotifyIsOn()) { say('Turn on “Play from Spotify too” in Settings and sign in to Spotify first.'); return; }
    if (!ctx.link) pickList(); else if (check) preview(); else showLinked();
  }
  const spotifyIsOn = () => $('spotifyOn').checked;

  // From a Spotify playlist (splists.js): one that is linked shows its link; else the same playlist is made new
  // on YouTube Music. What would go in it is looked up and shown first; it is made when the person presses the
  // button (sync), and the two are linked from then on. The link isn't kept before that: it has no yt.id.
  async function openFrom(p, check = false) {
    if (isSpotifyDj(p.id)) return;
    const link = linkedFrom(p.id);
    ctx = { yt: link ? link.yt : { id: '', name: p.name }, link, run: 0, from: p };
    $('plLinkHead').textContent = link ? 'Linked with YouTube Music' : 'Make this playlist on YouTube Music';
    $('plLinkWhat').textContent = '';
    say('Checking Spotify…');
    foot(close());
    dlg().showModal();
    const mine = ctx;
    await apiStatus();
    if (ctx !== mine || !dlg().open) return;
    if (!spotifyIsOn()) { say('Turn on “Play from Spotify too” in Settings and sign in to Spotify first.'); return; }
    if (link) { if (check) preview(); else showLinked(); return; }
    ctx.link = { yt: ctx.yt, sp: { id: p.id, name: p.name }, mem: { pairs: [], last: null, lonely: { yt: [], sp: [] } }, at: Date.now(), synced: 0 };
    preview();
  }

  async function pickList() {
    const run = ++ctx.run;
    $('plLinkWhat').textContent = `Pick the Spotify playlist to keep in step with “${ctx.yt.name}”. ${how()}`;
    say('Getting your Spotify playlists…');
    const got = await Sp.lists();
    if (run !== ctx.run || !dlg().open) return;
    if (!got.ok) { say(whyText(got.why)); return; }
    const taken = new Set(links().map((l) => l.sp.id));
    const free = got.lists.filter((p) => !taken.has(p.id) && !isSpotifyDj(p.id));
    if (!free.length) { say('No Spotify playlist of yours is free to link. Make one in Spotify first.'); return; }
    const list = make('div', 'pllists');
    list.setAttribute('role', 'radiogroup');
    list.setAttribute('aria-label', 'Spotify playlists');
    let chosen = null;
    const go = button('Link', 'primary', () => chosen && makeLink(chosen));
    go.disabled = true;
    for (const p of free) {
      const b = make('button', 'plpick');
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', 'false');
      b.append(make('span', 'plname', p.name), make('span', 'plcount', p.count ? p.count + (p.count === 1 ? ' song' : ' songs') : ''));
      b.addEventListener('click', () => {
        chosen = p;
        list.querySelectorAll('.plpick').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
        go.disabled = false;
      });
      list.append(b);
    }
    body().replaceChildren(list);
    foot(button('Cancel', '', () => dlg().close()), go);
  }

  function makeLink(p) {
    const link = { yt: ctx.yt, sp: { id: p.id, name: p.name }, mem: { pairs: [], last: null, lonely: { yt: [], sp: [] } }, at: Date.now(), synced: 0 };
    if (!allowed(link)) { say('This test copy only links playlists named “telnes link test”.'); return; }
    keepLinks([...links().filter((l) => l.yt.id !== link.yt.id), link]);
    ctx.link = link;
    markButton();
    preview();
  }

  function showLinked() {
    const l = ctx.link;
    $('plLinkWhat').textContent = ctx.from ? `Kept in step with “${l.yt.name}” on YouTube Music. ${how()}` : `Kept in step with “${l.sp.name}” on Spotify. ${how()}`;
    const when = l.synced ? 'Last synced ' + new Date(l.synced).toLocaleString() + '.' : 'Not synced yet.';
    body().replaceChildren(make('p', 'spnote', when));
    foot(button('Unlink', 'textbtn danger', unlink), button('Check for changes', 'primary', preview));
  }

  function unlink() {
    keepLinks(links().filter((l) => l.yt.id !== ctx.yt.id));
    ctx.link = null;
    markButton();
    say('Unlinked. Both playlists stay as they are.');
    foot(close());
  }

  /** From the playlist page's menu. The two playlists aren't touched. */
  const askUnlink = (link) => askConfirm({
    title: 'Unlink these playlists?', text: 'Both stay as they are. telnes forgets which songs belong together, so linking them again starts from the beginning.', yes: 'Unlink',
    run: async () => ({ ok: true }), done: () => { keepLinks(links().filter((l) => l.yt.id !== link.yt.id)); markButton(); toast('Unlinked'); },
  });
  /** The YouTube Music one got a new name here. */
  function renamed(ytId, name) {
    if (linkFor(ytId)) keepLinks(links().map((l) => (l.yt.id === ytId ? { ...l, yt: { ...l.yt, name } } : l)));
  }

  const whyText = (why) => ({
    signedOut: 'Spotify isn’t signed in. Sign in on the Spotify page (menu), or again in Settings for your Spotify app.',
    noClient: 'Your Spotify app’s Client ID is missing. Add it in Settings.',
    denied: 'Spotify refused this for your Spotify app. telnes will use the Spotify page instead: try again.',
    busy: 'Spotify asks to slow down. Try again in a minute.',
    ytBusy: 'YouTube Music isn’t taking changes right now. Try again in a few minutes.',
    off: 'Turn on “Play from Spotify too” in Settings first.',
    test: 'This test copy only changes playlists named “telnes link test”.',
    notFound: 'That playlist wasn’t found. It may have been deleted.',
  }[why] || 'Something went wrong. Try again in a moment.');

  // ---------- preview: read both, look up what's missing, show the plan ----------
  async function preview() {
    const run = ++ctx.run, l = ctx.link;
    const live = () => run === ctx.run && dlg().open;
    const isNew = !l.yt.id;
    $('plLinkWhat').textContent = isNew ? `A new YouTube Music playlist with the songs of “${l.sp.name}”. You see them first; nothing is made before you press the button.`
      : `“${l.yt.name}” on YouTube Music and “${l.sp.name}” on Spotify. ${how()}`;
    foot(button('Cancel', '', () => { ctx.run++; dlg().close(); }));
    say(isNew ? 'Reading the Spotify playlist…' : 'Reading both playlists…');
    const [yt, sp] = await Promise.all([isNew ? { ok: true, songs: [] } : Yt.read(l.yt.id), Sp.read(l.sp.id)]);
    if (!live()) return;
    if (!yt.ok || !sp.ok) {
      if (!sp.ok && sp.why === 'denied' && viaApi()) api.signedIn = false; // (falls back to the page next time)
      say(whyText(!yt.ok ? yt.why : sp.why)); foot(close()); return;
    }
    if (isNew && !sp.songs.length) { say('No songs were found in this Spotify playlist.'); foot(close()); return; }
    const now = { yt: yt.songs, sp: sp.songs };
    let plan = PlSync.plan(now, l.mem);
    const answers = await findTwins(plan, live);
    if (!live()) return;
    // (A search that failed isn't "no twin": the song is left out of this sync and looked for next time.)
    const failed = new Set([...answers].filter(([, v]) => v === null).map(([k]) => k));
    plan = PlSync.withTwins({ ...plan, needTwin: plan.needTwin.filter((n) => !failed.has(n.song.id)) }, new Map([...answers].filter(([, v]) => v)));
    ctx.now = now; ctx.plan = plan; ctx.failed = failed.size;
    if (!isNew) { l.checked = Date.now(); keepLinks(links().map((x) => (x.yt.id === l.yt.id ? { ...x, checked: l.checked } : x))); }
    showPlan();
  }

  /** The songs that could be each one's twin: song id -> [songs], or null when it couldn't be looked up now. */
  async function findTwins(plan, live) {
    const answers = new Map(), total = plan.needTwin.length;
    for (const side of ['sp', 'yt']) {
      const waiting = new Map(plan.needTwin.filter((n) => n.side === side).map((n) => [n.song.id, n.song]));
      if (!waiting.size) continue;
      const took = [];
      const pauseOf = (more) => (side === 'sp' ? (viaApi() ? 250 : 600) : searchPause(more));
      const show = () => progress(`Looking for ${total === 1 ? 'a song' : 'songs'} on ${sideName(side)}… ${answers.size} of ${total}`, PlCopy.left(took, waiting.size, pauseOf));
      show();
      // Looked up before, now or another day; then the songs telnes knows from playlists and from listening.
      await PlCopy.Found.ready;
      // (Never one song for two: the other one is looked for on its own. Nor one YouTube Music didn't take lately.)
      const taken = new Set(plan.have[side]), not = (id) => taken.has(id) || PlCopy.Found.isRefused(id);
      const settle = (song, found) => {
        const best = found && PlSync.judge(song, found.filter((c) => !taken.has(c.id)));
        if (best && best.kind === 'sure') taken.add(best.song.id);
        answers.set(song.id, found);
        waiting.delete(song.id);
      };
      for (const song of [...waiting.values()]) {
        const had = PlCopy.Found.get(side, song), good = had && had.filter((c) => !not(c.id));
        if (had && (good.length || !had.length)) settle(song, good);
      }
      const seen = await PlCopy.seen(side);
      const fromSeen = () => { for (const song of [...waiting.values()]) { const twin = seen.find(song, not); if (twin) { PlCopy.Found.keep(side, song, [twin]); settle(song, [twin]); } } };
      fromSeen();
      if (side === 'yt' && waiting.size && live()) { seen.add(await PlCopy.heard([...waiting.values()], pause, live)); fromSeen(); }
      // The rest is searched for, one after the other. What a search brings is looked through for the others too:
      // songs of one artist often come together.
      while (waiting.size && live()) {
        show();
        const song = waiting.values().next().value, from = performance.now();
        const asks = side === 'sp' || Date.now() - ytRefusedAt >= YT_REFUSED_MS;
        const all = await (side === 'yt' ? Yt.search(song) : Sp.search(song)), found = all && all.filter((c) => !PlCopy.Found.isRefused(c.id));
        if (found) { PlCopy.Found.keep(side, song, found); seen.add(found); }
        settle(song, found);
        fromSeen();
        if (!asks) continue;
        if (side === 'yt') searched.push(Date.now());
        took.push(performance.now() - from);
        if (waiting.size) await pause(pauseOf(0));
      }
      if (!live()) break;
    }
    return answers;
  }
  // (YouTube refuses searches for a while when very many come quickly, so after the first 30 they go slower. Those of
  // the last half hour count, whichever playlist they were for.)
  const searched = [], QUICK = 30, QUICK_MS = 30 * 60000;
  function searchPause(more) {
    while (searched.length && Date.now() - searched[0] > QUICK_MS) searched.shift();
    return searched.length + more < QUICK ? 250 : 1500;
  }

  const sideName = (s) => (s === 'yt' ? 'YouTube Music' : 'Spotify');
  function showPlan() {
    const p = ctx.plan, l = ctx.link;
    const rows = [];
    const group = (title, items, checked, note) => {
      if (!items.length) return;
      const box = make('div', 'plgroup');
      box.append(make('h3', 'plgh', title + ' (' + items.length + ')'));
      if (note) box.append(make('p', 'scmuted plnote', note));
      const ul = make('ul', 'plsongs');
      for (const it of items) {
        const li = make('li', 'plsong');
        if (checked !== null) {
          const cb = make('input', 'plcheck');
          cb.type = 'checkbox'; cb.checked = checked;
          cb.setAttribute('aria-label', it.song.title);
          rows.push({ cb, it });
          li.append(cb);
        }
        const t = make('span', 'pltxt');
        t.append(make('b', '', it.song.title), make('span', 'scmuted', [it.song.artist, it.twinOf && it.twinOf.dur && it.song.dur && Math.abs(it.twinOf.dur - it.song.dur) > 3 ? fmt(it.song.dur) + ' on ' + sideName(it.side) + ', ' + fmt(it.twinOf.dur) + ' on ' + sideName(it.side === 'yt' ? 'sp' : 'yt') : ''].filter(Boolean).join(' · ')));
        li.append(t);
        ul.append(li);
      }
      box.append(ul);
      body().append(box);
    };
    body().replaceChildren();
    const by = (op, side) => p.steps.filter((s) => s.op === op && s.side === side);
    group('Add to Spotify', by('add', 'sp'), true);
    group('Add to YouTube Music', by('add', 'yt'), true);
    group('Remove from Spotify', by('remove', 'sp'), true, 'Taken off YouTube Music since the last sync.');
    group('Remove from YouTube Music', by('remove', 'yt'), true, 'Taken off Spotify since the last sync.');
    const unsure = p.okay.filter((o) => o.why === 'unsure'), many = p.okay.filter((o) => o.why === 'manyRemoved');
    group('Needs your okay: maybe the same song', unsure, false, 'Same name and artist, but a different length or guest artist (or the same length, another artist). Tick the ones that are the same song.');
    group('Needs your okay: many songs taken away', many, false, PlSync.DELETE_GUARD + ' or more songs went on one side at once. Tick the ones to take away on the other side too.');
    const lonely = p.lonely;
    if (lonely.length) {
      const box = make('div', 'plgroup');
      box.append(make('h3', 'plgh', 'Only on one service (' + lonely.length + ')'));
      box.append(make('p', 'scmuted plnote', 'No twin was found for these. They stay where they are and are never taken away for that.'));
      const ul = make('ul', 'plsongs');
      for (const it of lonely) {
        const li = make('li', 'plsong');
        const t = make('span', 'pltxt');
        t.append(make('b', '', it.song.title), make('span', 'scmuted', it.song.artist));
        li.append(make('span', 'plonly ' + it.side, 'Only on ' + sideName(it.side)), t);
        ul.append(li);
      }
      box.append(ul);
      body().append(box);
    }
    if (ctx.failed) body().append(make('p', 'scmuted plnote', ctx.failed + (ctx.failed === 1 ? ' song couldn’t be looked up this time; it will be next time.' : ' songs couldn’t be looked up this time; they will be next time.')));
    const count = () => rows.filter((r) => r.cb.checked).length;
    const go = button('', 'primary', () => sync(rows.filter((r) => r.cb.checked).map((r) => r.it), rows.filter((r) => !r.cb.checked).map((r) => r.it)));
    const isNew = !l.yt.id;
    const label = () => { const n = count(); go.disabled = isNew && !n; go.textContent = isNew ? 'Make playlist with ' + n + (n === 1 ? ' song' : ' songs') : n ? 'Sync ' + n + (n === 1 ? ' change' : ' changes') : 'Save without changes'; };
    rows.forEach((r) => r.cb.addEventListener('change', label));
    label();
    if (!rows.length && !lonely.length) body().replaceChildren(make('p', 'spnote', 'Both playlists already hold the same songs.'));
    foot(...(isNew ? [] : [button('Unlink', 'textbtn danger', unlink)]), button('Cancel', '', () => dlg().close()), go);
  }
  const fmt = (s) => Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0');

  // ---------- carrying it out ----------
  // `kept`: hears of the songs that are in, as they go in.
  async function runSteps(steps, link, note, kept = () => {}) {
    const done = [], failed = [];
    const groups = [['sp', true], ['sp', false], ['yt', true], ['yt', false]];
    let at = 0;
    for (const [side, add] of groups) {
      const list = steps.filter((s) => s.side === side && (s.op === 'add') === add);
      if (!list.length) continue;
      const took = [];
      let from = performance.now(), had = 0;
      const show = (n) => note(`${add ? 'Adding to' : 'Taking away from'} ${sideName(side)}… ${at + n} of ${steps.length}`,
        side === 'sp' && took.length > 2 ? PlCopy.left(took, list.length - n) : 0);
      show(0);
      const out = await (side === 'sp' ? Sp : Yt).change(link, list.map((s) => s.song), add, (went, n) => {
        for (let i = had; i < n; i++) took.push((performance.now() - from) / (n - had));
        from = performance.now(); had = n;
        show(n);
        if (add && went.length) kept(went.map((song) => list.find((s) => s.song === song)));
      });
      list.forEach((s, i) => {
        (out[i] ? failed : done).push(out[i] ? { ...s, why: out[i] } : s);
        // (A song YouTube Music doesn't take: another one is looked for next time.)
        if (out[i] === 'failed' && side === 'yt' && add) PlCopy.Found.refused(s.song, s.twinOf);
      });
      at += list.length;
    }
    return { done, failed };
  }

  async function sync(chosen, declined) {
    const l = ctx.link;
    if (!allowed(l)) { say('This test copy only changes playlists named “telnes link test”.'); foot(close()); return; }
    const mine = ctx, showing = () => ctx === mine; // (this one goes on if another is opened meanwhile)
    ctx.run++;
    foot();
    const before = JSON.parse(JSON.stringify(l.mem)), isNew = !l.yt.id;
    let first = null;
    if (isNew) {
      if (!chosen.length) return;
      // (In Spotify's order. YouTube Music makes a playlist with its first song in it.)
      const place = new Map(mine.now.sp.map((s, i) => [s.id, i]));
      chosen = chosen.slice().sort((a, b) => place.get(a.twinOf.id) - place.get(b.twinOf.id));
      say('Making the playlist…');
      first = chosen[0];
      const made = await act({ kind: 'create', title: l.yt.name, videoId: first.song.id });
      if (!made.ok || !made.playlistId) {
        if (made.ok) freshPlaylist();
        if (showing()) { say(made.ok ? 'The playlist was made with its first song, but YouTube Music didn’t say where it is, so the rest couldn’t be added.' : 'YouTube Music didn’t take this, so nothing was made.'); foot(close()); }
        return;
      }
      // (Kept at once: if telnes closes before every song is in, the next check adds the rest.)
      l.yt = mine.yt = { id: made.playlistId, name: l.yt.name };
      keepLinks([...links().filter((x) => x.sp.id !== l.sp.id), l]);
      chosen = chosen.slice(1);
    }
    // (Which songs belong together is kept as they go in: if telnes closes halfway, the next check has them. The rest
    // of the link's memory waits for the end, so nothing looks taken away before.)
    const pairs = new Map(l.mem.pairs);
    if (first) pairs.set(first.song.id, first.twinOf.id);
    const keepPairs = (steps) => {
      for (const s of steps) if (s.twinOf) pairs.set(...(s.side === 'yt' ? [s.song.id, s.twinOf.id] : [s.twinOf.id, s.song.id]));
      l.mem = { ...l.mem, pairs: [...pairs] };
      store('plLinks', links().map((x) => (x.yt.id === l.yt.id ? { ...x, mem: { ...x.mem, pairs: [...pairs] } } : x)));
    };
    const { done, failed } = await runSteps(chosen, l, (t, ms) => { if (showing()) progress(t, ms); }, keepPairs);
    if (first) done.unshift(first);
    // The link's memory: what both hold now; unsure twins not ticked count as songs on one side only.
    const mem = PlSync.remember(mine.now, mine.plan, done);
    for (const d of declined) if (d.why === 'unsure' && d.twinOf) mem.lonely[d.side === 'yt' ? 'sp' : 'yt'].push(d.twinOf.id);
    // (A step that failed is tried again next time: its song isn't remembered as handled.)
    for (const f of failed) {
      if (f.op === 'add' && f.twinOf) {
        const from = f.side === 'yt' ? 'sp' : 'yt';
        mem.last[from] = mem.last[from].filter((id) => id !== f.twinOf.id);
      }
      if (f.op === 'remove') {
        // (The song taken away on the other side counts as still there, so its going is seen again next time.)
        const from = f.side === 'yt' ? 'sp' : 'yt';
        const pair = mem.pairs.find(([y, s]) => (f.side === 'yt' ? y : s) === f.song.id);
        const gone = pair && (from === 'yt' ? pair[0] : pair[1]);
        if (gone && !mem.last[from].includes(gone)) mem.last[from].push(gone);
      }
    }
    const fresh = { ...l, mem, synced: Date.now(), undo: isNew ? null : { steps: PlSync.undoSteps(done), mem: before } };
    keepLinks([...links().filter((x) => x.yt.id !== l.yt.id), fresh]);
    mine.link = fresh;
    if (isNew) freshPlaylist();
    if (!showing()) { toast(isNew ? 'Playlist made on YouTube Music' : done.length ? 'Playlists synced' : 'Nothing to change'); return; }
    const added = done.filter((s) => s.op === 'add').length, removed = done.length - added;
    const parts = [added ? added + ' added' : '', removed ? removed + ' taken away' : ''].filter(Boolean).join(', ');
    body().replaceChildren(make('p', 'spnote', isNew ? `Made “${l.yt.name}” on YouTube Music with ${done.length === 1 ? '1 song' : done.length + ' songs'}.` : done.length ? 'Synced: ' + parts + '.' : 'Nothing changed.'));
    if (isNew) body().append(make('p', 'scmuted plnote', 'It stays linked with the Spotify playlist. Nothing changes by itself: “Check for changes” on its page looks at both when you want.'));
    if (failed.length) body().append(make('p', 'scmuted plnote', failed.length + (failed.length === 1 ? ' change didn’t go through: ' : ' changes didn’t go through: ') + whyText(failed[0].why) + ' They will be tried again next time.'));
    if (isNew) {
      foot(button('Done', '', () => dlg().close()), button('Open playlist', 'primary', () => { dlg().close(); openDetail({ title: l.yt.name, subtitle: '', art: '', endpoint: { browseEndpoint: { browseId: 'VL' + l.yt.id } } }); }));
      return;
    }
    foot(done.length ? button('Undo', '', undo) : make('span'), button('Done', 'primary', () => dlg().close()));
    toast(done.length ? 'Playlists synced' : 'Nothing to change');
  }

  // A playlist of the person's was just made: the bar and the Playlists page show it.
  function freshPlaylist() {
    libraryLoaded = false;
    loadRailLists();
    if (current === 'library') loadLibrary();
  }

  /** A YouTube Music playlist was deleted in telnes: its link goes too. */
  function forget(ytId) {
    if (linkFor(ytId)) keepLinks(links().filter((l) => l.yt.id !== ytId));
  }

  async function undo() {
    const l = ctx.link;
    if (!l.undo) return;
    foot();
    say('Undoing…');
    // (Songs added on YouTube Music get their place in the playlist only now: read again to take them away.)
    let steps = l.undo.steps;
    if (steps.some((s) => s.side === 'yt' && s.op === 'remove')) {
      const yt = await Yt.read(l.yt.id);
      if (yt.ok) steps = steps.map((s) => (s.side === 'yt' && s.op === 'remove' ? { ...s, song: yt.songs.find((x) => x.id === s.song.id) || s.song } : s));
    }
    const { failed } = await runSteps(steps, l, (t, ms) => progress(t.replace(/^Adding to/, 'Putting back on'), ms));
    const back = { ...l, mem: l.undo.mem, undo: null };
    keepLinks([...links().filter((x) => x.yt.id !== l.yt.id), back]);
    ctx.link = back;
    say(failed.length ? 'Undone, except ' + failed.length + (failed.length === 1 ? ' change.' : ' changes.') : 'Undone. Both playlists are as they were.');
    foot(button('Done', 'primary', () => dlg().close()));
    toast('Sync undone');
  }

  // ---------- the playlist page's button ----------
  let shown = null;
  function markButton() {
    const b = $('detailLink');
    if (!b || !shown || (detailItem && detailItem.sp)) return; // (a Spotify playlist's page has its own: sppage.js)
    const linked = !!linkFor(shown.id);
    b.classList.toggle('on', linked);
    const label = linked ? 'Linked with Spotify: sync' : 'Link with Spotify';
    b.title = label; b.setAttribute('aria-label', label);
  }
  /** The playlist page shows this playlist (only the person's own: editable). */
  function showFor(item, editable) {
    const b = $('detailLink');
    const id = browseIdOf(item).replace(/^VL/, '');
    shown = editable && id !== 'LM' && spotifyIsOn() ? { id, item } : null;
    b.hidden = !shown;
    if (!shown) return;
    b.onclick = () => open(item);
    markButton();
  }

  // ---------- Settings: the Spotify app ----------
  async function showSetting() {
    $('spApiForm').hidden = !spotifyIsOn();
    if (!spotifyIsOn()) return;
    await apiStatus();
    $('spApiSignIn').hidden = !api.clientId;
    $('spApiSignIn').textContent = api.signedIn ? 'Sign in again' : 'Sign in';
    $('spApiStatus').textContent = !api.clientId ? 'Not set: telnes uses the Spotify page for linking playlists.'
      : api.signedIn ? 'Signed in: telnes uses your Spotify app for linking playlists.' : 'Saved. Sign in to let telnes use it.';
    if (api.clientId) $('spApiId').placeholder = 'Saved (enter a new one to change it)';
  }
  $('spApiForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = $('spApiId').value.trim();
    if (!v) return;
    const m = await ask('spApi', { op: 'setClientId', clientId: v }, 10000);
    if (!m.ok) { $('spApiStatus').textContent = 'That isn’t a Client ID: it is 32 letters and digits, on your app’s Settings page.'; return; }
    $('spApiId').value = '';
    await showSetting();
  });
  $('spApiSignIn').addEventListener('click', async () => {
    $('spApiStatus').textContent = 'Sign in in the window that opened…';
    const m = await ask('spApi', { op: 'signIn' }, 600000);
    $('spApiStatus').textContent = m.ok ? 'Signed in.' : m.why === 'cancelled' ? 'Sign-in cancelled.' : 'Sign-in didn’t work. Check the Redirect URI in your Spotify app: http://127.0.0.1:43117/callback';
    if (m.ok) setTimeout(showSetting, 1500);
  });
  $('spApiDash').addEventListener('click', () => send('openSpotifyDashboard'));
  $('spotifyOn').addEventListener('change', () => setTimeout(showSetting, 300));

  // ---------- for Home: the person's Spotify playlists, and one playlist's songs (nothing is changed) ----------
  // The Web API when the person's own Spotify app is signed in, else the library beside the Spotify page.
  async function homeLists() {
    if (!spotifyIsOn()) return { ok: false, why: 'off' };
    await apiStatus();
    return Sp.lists();
  }
  // `onPart` gets a long playlist's first songs while the rest is still being read.
  async function homeSongs(id, onPart) {
    if (!spotifyIsOn()) return { ok: false, why: 'off' };
    await apiStatus();
    const r = await Sp.read(id, onPart);
    if (r.ok) MainList.keep(id, r.songs);
    return r;
  }
  return { open, openFrom, linkedFrom, linkFor, askUnlink, renamed, forget, showFor, answer, onFound, showSetting, homeLists, homeSongs };
})();
