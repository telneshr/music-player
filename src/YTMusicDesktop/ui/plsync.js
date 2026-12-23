'use strict';
// Linking a YouTube Music playlist with a Spotify playlist, two ways (2026-12-10). This file only decides:
// it is given both playlists as they are now, the link's memory of the last sync and of which songs are the
// same, and answers with a plan (what to add or take away on each side, what needs the person's okay, what
// is only on one service). It never reaches either service: the plan is carried out elsewhere, so it can be
// tested without touching a real playlist (tests/plsync.test.cjs).
//
// Rules (the person's choice, from Gemini's ideas):
// - Two ways, from the last sync: a song added on one side since then is added on the other; a song taken
//   away on one side since then is taken away on the other.
// - The first sync only adds: nothing is ever taken away before there is a last sync to compare with.
// - A song with no twin on the other service gets an "only on YouTube Music / only on Spotify" badge and is
//   never deleted because of that.
// - An unsure twin (same name and artist but a different length, or the same name and length but no artist
//   in common, or a guest named on one side only) goes to "Needs your okay" instead of being added.
// - Taking away 5 or more songs on one side in one sync waits for the person's okay too.
// - Every applied step can be undone: undoSteps gives the steps that reverse them.
(function (root) {
  const DELETE_GUARD = 5;
  const SURE_SECONDS = 3, UNSURE_SECONDS = 20;

  // Names compared the way telnes compares them elsewhere (app.js: foldName, coreTitle, artistsOf).
  const foldName = (s) => String(s || '').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const coreTitle = (t) => foldName(String(t || '').replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/\s+-\s+.*$/, ''));
  const artistsOf = (a) => String(a || '').split(/\s*(?:,|&|\+|\bx\b|\bfeat\.?|\bft\.?|\bwith\b|\band\b)\s*/i).map(foldName).filter(Boolean);
  // Does a found song have a guest this one doesn't? (As app.js: hasOtherGuest, which says how it decides.)
  const TITLE_GUEST = /[([]\s*(?:feat\.?|ft\.?|featuring|with)\s+([^)\]]+)|[\s-](?:feat\.|ft\.|featuring)\s+([^()[\]|]+)|\s-\s+with\s+([^()[\]|]+)/gi;
  const FROM_WORDS = /(?:\s[-–—]\s+|[([]\s*)from\s+[^()[\]]*/i;
  const JOINING = /^(?:and|und|et|the|feat|ft|featuring|with|topic|music)$/;
  function hasOtherGuest(s, artist, title) {
    const known = foldName((s.artist || '') + ' ' + (s.title || '')), from = foldName((FROM_WORDS.exec(title) || [''])[0]);
    const guests = [...String(title || '').matchAll(TITLE_GUEST)].map((m) => (m[1] || m[2] || m[3]).split(/\s+-\s+/)[0])
      .filter((g) => !/\b(?:lyrics?|subtitles?|video|audio|translation|prevod(?:om)?|tekst(?:om)?)\b/i.test(g));
    if (artistsOf(s.artist).length > 1) guests.push(String(artist || ''));
    return guests.join(' ').normalize('NFC').split(/[^\p{L}\p{N}]+/u).map(foldName)
      .some((w) => w.length > 1 && !JOINING.test(w) && !known.includes(w) && !from.includes(w));
  }
  // Either side may be the one with the guest: there's no song playing here.
  const guestDiffers = (a, b) => hasOtherGuest(a, b.artist, b.title) || hasOtherGuest(b, a.artist, a.title);

  /** How sure it is that `cand` (on the other service) is the same song as `song`: 'sure', 'unsure' or null. */
  function likeness(song, cand) {
    if (!song || !cand || coreTitle(song.title) !== coreTitle(cand.title) || !coreTitle(song.title)) return null;
    const mine = artistsOf(song.artist), theirs = artistsOf(cand.artist);
    const shared = mine.some((a) => theirs.includes(a));
    const known = song.dur > 0 && cand.dur > 0, off = known ? Math.abs(song.dur - cand.dur) : 0;
    if (shared && off <= SURE_SECONDS) return guestDiffers(song, cand) ? 'unsure' : 'sure'; // (same name, other words)
    if (shared && off <= UNSURE_SECONDS) return 'unsure';
    if (!shared && known && off <= SURE_SECONDS) return 'unsure';
    return null;
  }

  /** The best twin among candidates: { kind: 'sure'|'unsure'|'none', song }. A sure one on the same album wins. */
  function judge(song, cands) {
    let best = null, kind = 'none';
    for (const c of cands || []) {
      const k = likeness(song, c);
      if (!k) continue;
      const off = song.dur > 0 && c.dur > 0 ? Math.abs(song.dur - c.dur) : 1.5;
      const sameAlbum = song.album && c.album && foldName(song.album) === foldName(c.album);
      const score = (k === 'sure' ? 100 : 0) + (sameAlbum ? 10 : 0) - (guestDiffers(song, c) ? 30 : 0) - off;
      if (!best || score > best.score) { best = { score, c }; kind = k; }
    }
    return best ? { kind, song: best.c } : { kind: 'none', song: null };
  }

  /** Songs already on both sides, paired: first the pairs the link remembers, then sure look-alikes. */
  function pairUp(yt, sp, known) {
    const pairs = [], ytLeft = new Map(yt.map((s) => [s.id, s])), spLeft = new Map(sp.map((s) => [s.id, s]));
    for (const [y, s] of known || []) {
      if (ytLeft.has(y) && spLeft.has(s)) { pairs.push([y, s]); ytLeft.delete(y); spLeft.delete(s); }
    }
    for (const a of [...ytLeft.values()]) {
      const j = judge(a, [...spLeft.values()]);
      if (j.kind === 'sure') { pairs.push([a.id, j.song.id]); ytLeft.delete(a.id); spLeft.delete(j.song.id); }
    }
    return { pairs, ytOnly: [...ytLeft.values()], spOnly: [...spLeft.values()] };
  }

  /**
   * The plan for one sync.
   *   now:  { yt: [{id, setVideoId?, title, artist, album, dur}], sp: [{id, title, artist, album, dur}] }
   *   link: { pairs: [[videoId, trackId]], last: { yt: [videoId], sp: [trackId] } | null,
   *           lonely: { yt: [videoId], sp: [trackId] } (looked for before, no twin), okayed: { remove: bool } }
   * Answers { steps, needTwin, okay, lonely, pairs }:
   *   steps:    sure steps to do now: {op: 'add'|'remove', side: 'yt'|'sp', song, because}
   *   needTwin: songs to look up on the other service before their add can be planned ({side, song}:
   *             side is where the twin is wanted); give the answers to withTwins.
   *   okay:     steps waiting for the person: {op, side, song, twin?, why: 'unsure'|'manyRemoved'}
   *   lonely:   songs only on one service ({side, song}: side is where the song is).
   */
  function plan(now, link) {
    const yt = now.yt || [], sp = now.sp || [];
    const last = link && link.last ? link.last : null;
    const { pairs, ytOnly, spOnly } = pairUp(yt, sp, link && link.pairs);
    const steps = [], okay = [], needTwin = [], lonely = [];
    const lonelyBefore = { yt: new Set((link && link.lonely && link.lonely.yt) || []), sp: new Set((link && link.lonely && link.lonely.sp) || []) };
    const pairOf = { yt: new Map(), sp: new Map() };
    for (const [y, s] of (link && link.pairs) || []) { pairOf.yt.set(y, s); pairOf.sp.set(s, y); }
    for (const [y, s] of pairs) { pairOf.yt.set(y, s); pairOf.sp.set(s, y); }

    // Taken away on one side since the last sync: take its twin away on the other (if it's still there).
    const removals = { yt: [], sp: [] };
    if (last) {
      const ytNow = new Set(yt.map((s) => s.id)), spNow = new Set(sp.map((s) => s.id));
      const spById = new Map(sp.map((s) => [s.id, s])), ytById = new Map(yt.map((s) => [s.id, s]));
      for (const y of last.yt || []) {
        if (ytNow.has(y)) continue;
        const twin = pairOf.yt.get(y);
        if (twin && spById.has(twin)) removals.sp.push(spById.get(twin));
      }
      for (const s of last.sp || []) {
        if (spNow.has(s)) continue;
        const twin = pairOf.sp.get(s);
        if (twin && ytById.has(twin)) removals.yt.push(ytById.get(twin));
      }
    }
    // (A song removed on one side is not added back from the other.)
    const goneYt = new Set(removals.yt.map((s) => s.id)), goneSp = new Set(removals.sp.map((s) => s.id));
    for (const side of ['yt', 'sp']) {
      const list = removals[side];
      const many = list.length >= DELETE_GUARD && !(link && link.okayed && link.okayed.remove);
      for (const song of list) {
        const step = { op: 'remove', side, song, because: 'removedOnOther' };
        if (many) okay.push({ ...step, why: 'manyRemoved' }); else steps.push(step);
      }
    }

    // On one side only: new since the last sync (or the first sync) → add its twin on the other side.
    // Older ones that were on one side only already stay lonely (looked for before, no twin).
    const lastSet = { yt: new Set((last && last.yt) || []), sp: new Set((last && last.sp) || []) };
    for (const [side, other, only] of [['yt', 'sp', ytOnly], ['sp', 'yt', spOnly]]) {
      for (const song of only) {
        if ((side === 'yt' ? goneYt : goneSp).has(song.id)) continue;
        // Its twin was on the other side and was taken away there since: this song goes too (planned above),
        // so it isn't added back.
        if (last && lastSet[side].has(song.id) && pairOf[side].has(song.id)) continue;
        if (lonelyBefore[side].has(song.id)) { lonely.push({ side, song }); continue; }
        needTwin.push({ side: other, song });
      }
    }
    const have = { yt: new Set(yt.map((s) => s.id)), sp: new Set(sp.map((s) => s.id)) };
    return { steps, needTwin, okay, lonely, pairs, have };
  }

  /**
   * Adds the twins looked up to a plan: answers is a Map from the song's id to the candidates found on the
   * other service ([] for none). Sure twins become add steps, unsure ones wait for an okay, none: lonely.
   * A song already on that side is never added there again (the search finds it too), nor one found for two
   * songs: it goes to the one it's surely the same as.
   */
  function withTwins(p, answers) {
    const steps = p.steps.slice(), okay = p.okay.slice(), lonely = p.lonely.slice();
    const taken = { yt: new Set((p.have && p.have.yt) || []), sp: new Set((p.have && p.have.sp) || []) };
    const look = ({ side, song }) => {
      const j = judge(song, (answers.get(song.id) || []).filter((c) => !taken[side].has(c.id)));
      if (j.song) taken[side].add(j.song.id);
      return j;
    };
    const surely = new Map();
    for (const n of p.needTwin) {
      const free = (answers.get(n.song.id) || []).filter((c) => !taken[n.side].has(c.id));
      if (judge(n.song, free).kind === 'sure') surely.set(n, look(n));
    }
    for (const n of p.needTwin) {
      const { side, song } = n, j = surely.get(n) || look(n);
      const from = side === 'yt' ? 'sp' : 'yt';
      if (j.kind === 'sure') steps.push({ op: 'add', side, song: j.song, twinOf: song, because: 'addedOnOther' });
      else if (j.kind === 'unsure') okay.push({ op: 'add', side, song: j.song, twinOf: song, because: 'addedOnOther', why: 'unsure' });
      else lonely.push({ side: from, song });
    }
    return { ...p, steps, okay, lonely, needTwin: [] };
  }

  /** The link's memory after the steps done: what both sides hold now, the pairs and the lonely songs. */
  function remember(now, p, done) {
    const yt = new Map((now.yt || []).map((s) => [s.id, s])), sp = new Map((now.sp || []).map((s) => [s.id, s]));
    const pairs = new Map(p.pairs.map(([y, s]) => [y, s]));
    for (const st of done) {
      const map = st.side === 'yt' ? yt : sp;
      if (st.op === 'add') {
        map.set(st.song.id, st.song);
        if (st.twinOf) { if (st.side === 'yt') pairs.set(st.song.id, st.twinOf.id); else pairs.set(st.twinOf.id, st.song.id); }
      } else map.delete(st.song.id);
    }
    // (Pairs are kept for songs on either side, so a removal later still finds its twin.)
    const keep = [...pairs].filter(([y, s]) => yt.has(y) || sp.has(s));
    return {
      pairs: keep,
      last: { yt: [...yt.keys()], sp: [...sp.keys()] },
      lonely: { yt: p.lonely.filter((l) => l.side === 'yt').map((l) => l.song.id), sp: p.lonely.filter((l) => l.side === 'sp').map((l) => l.song.id) },
    };
  }

  /** The steps that reverse the ones done, last first. */
  function undoSteps(done) {
    return done.slice().reverse().map((st) => ({ ...st, op: st.op === 'add' ? 'remove' : 'add', because: 'undo' }));
  }

  const api = { plan, withTwins, remember, undoSteps, judge, likeness, pairUp, coreTitle, artistsOf, hasOtherGuest, DELETE_GUARD };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PlSync = api;
})(typeof window !== 'undefined' ? window : globalThis);
