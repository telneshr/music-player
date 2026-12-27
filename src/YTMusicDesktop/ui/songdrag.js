'use strict';

// A song carried from Search into Up next (drag.js): a place opens where it would go. Up next is only on the Playing
// screen, so holding the song over "Playing" opens it, and letting go there adds the song. (Songs already in
// Up next are moved by queueRow in app.js.) A song is { item } from YouTube Music, or { sp } from Spotify.
const SongDrag = (() => {
  const HOLD_MS = 450; // (over "Playing" or "Up next", before it opens)
  const queue = $('queue'), rows = $('queueRows'), playing = document.querySelector('.rail > [data-view="playing"]'), upNext = $('tabq');
  let held = null, holdTimer = 0;

  function openQueue() {
    if (current !== 'playing') showView('playing');
    if (visTab !== 'queue') { tabPicked(); showTab('queue'); }
  }
  function hold(el) {
    if (held === el) return;
    if (held) { clearTimeout(holdTimer); held.classList.remove('dropon'); }
    held = el;
    if (!el) return;
    el.classList.add('dropon');
    holdTimer = setTimeout(openQueue, HOLD_MS);
  }

  function add(song, next, before) {
    if (song.sp) return addSpotifySong(song.sp, next, before);
    return addToQueue({ videoId: song.item.id, ...(before ? { before } : {}) }, next, song.item.title, song.item);
  }

  // ---------- the place it would go ----------
  // An empty place among the rows, which make room for it (Motion.drag). While it's there the queue isn't drawn
  // again (queueDragging, app.js).
  function show(song, y) {
    if (!queueDragging) {
      const at = queueNow.findIndex((t) => t.selected), x = song.sp || song.item, wrap = make('div', 'queuerow dragging');
      if (!queueOfMix() && !queueNow.length && queueOnSpotify()) return; // (the DJ has no list)
      wrap.append(songRow({ id: '', title: x.title, subtitle: '', art: '' }, () => {}));
      rows.append(wrap);
      // (The song playing stays on top.)
      queueDragging = { song, wrap, hold: wrap.offsetHeight / 2, rows: Motion.drag(wrap, at < 0 && !queueOfMix() ? 0 : 1) };
      wrap.style.transition = 'none'; // (it opens where the mouse is, not at the end of the list first)
      queueDragging.rows.over(y - queueDragging.hold);
      void wrap.offsetHeight;
      wrap.style.transition = '';
    } else if (queueDragging.song) queueDragging.rows.over(y - queueDragging.hold);
  }
  function hide() {
    if (!queueDragging || !queueDragging.song) return;
    const { wrap } = queueDragging;
    endQueueDrag();
    wrap.remove();
  }
  // The song it was let go above: that song's place and id, or none at the end.
  function beforeWhat({ others, to }) {
    const next = others[to];
    if (queueOfMix()) return { index: next ? next.was : -1, id: '' };
    const t = next && queueNow.find((q) => q.index === next.was);
    return t ? { index: t.index, id: t.id } : { index: -1, id: '' };
  }

  const doorOf = (at) => (at && [playing, upNext].find((el) => el.contains(at))) || null;
  function over(song, at, y) {
    hold(doorOf(at));
    if (at && queue.contains(at)) show(song, y); else hide();
  }
  function drop(song, at) {
    if (doorOf(at)) { add(song, false); return; }
    if (!at || !queue.contains(at)) return;
    if (!queueDragging || !queueDragging.song) { add(song, false); return; }
    const { rows: list, wrap } = queueDragging, before = beforeWhat(list);
    endQueueDrag(true);
    // (Its place stays until the queue has the song, or until it's known that it doesn't.)
    wrap.classList.add('dragging');
    Promise.resolve(add(song, false, before)).then((ok) => setTimeout(() => wrap.remove(), ok ? 3000 : 0));
  }

  /** Lets this row be carried. `started` runs when it's picked up. */
  function from(el, song, started) {
    const x = song.sp || song.item;
    el.classList.add('carried');
    return Drag.from(el, {
      card: { title: x.title, sub: song.sp ? x.artist : artistOfItem(x), art: x.art, id: song.sp ? '' : x.id },
      scroller: queue,
      begin() {
        if (started) started();
        if (current === 'playing') openQueue();
        else toast('Hold it over Playing to open Up next');
      },
      over: (at, y) => over(song, at, y),
      drop: (at) => drop(song, at),
      end() { hold(null); hide(); },
    });
  }
  return { from, add };
})();
