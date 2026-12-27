'use strict';

// A song dragged from Search into Up next: it lands where it's let go. Up next is only on the Playing screen, so
// holding the song over "Playing" opens it, and letting go there puts the song at the end. (Songs already in
// Up next are moved by queueRow in app.js.) A song is { item } from YouTube Music, or { sp } from Spotify.
const SongDrag = (() => {
  const HOLD_MS = 450; // (over "Playing" or "Up next", before it opens)
  const queue = $('queue'), rows = $('queueRows'), playing = document.querySelector('.rail > [data-view="playing"]'), upNext = $('tabq');
  const titleOf = (song) => (song.sp || song.item).title;
  let now = null; // { el, song }
  let holdTimer = 0;

  // Spotify adds to the end of its queue only, so no place opens up for the song there.
  const canPlace = () => state.source !== 'spotify' && !queueNow.some((t) => t.spotify);
  const queueShows = () => current === 'playing' && visTab === 'queue';
  function openQueue() {
    if (current !== 'playing') showView('playing');
    if (visTab !== 'queue') { tabPicked(); showTab('queue'); }
  }

  function add(song, next, before) {
    if (song.sp) return addSpotifySong(song.sp, next, before);
    return addToQueue({ videoId: song.item.id, ...(before ? { before } : {}) }, next, song.item.title, song.item);
  }

  // ---------- the place it would go ----------
  // A row of its own among the others, which make room for it (Motion.drag). While it's there the queue isn't
  // drawn again (queueDragging, app.js).
  function show(y) {
    if (!queueDragging) {
      const { song } = now, x = song.sp || song.item;
      const wrap = make('div', 'queuerow dragging'), at = queueNow.find((t) => t.selected);
      wrap.append(songRow({ id: '', title: x.title, subtitle: song.sp ? x.artist : artistOfItem(x), art: x.art, time: x.time || '' }, () => {}));
      wrap.moveKey = song.sp ? '' : x.id;
      rows.append(wrap);
      // (The song playing stays on top.)
      queueDragging = { song, wrap, hold: wrap.offsetHeight / 2, rows: Motion.drag(wrap, at ? 1 : 0) };
      wrap.style.transition = 'none'; // (it starts under the mouse, not at the end of the list)
      queueDragging.rows.over(y - queueDragging.hold);
      void wrap.offsetHeight;
      wrap.style.transition = '';
      return;
    }
    if (queueDragging.song) queueDragging.rows.over(y - queueDragging.hold);
  }
  function hide() {
    if (!queueDragging || !queueDragging.song) return;
    const { wrap } = queueDragging;
    endQueueDrag();
    wrap.remove();
  }
  // The song it was let go above: that song's place and id, or none at the end.
  function beforeWhat({ others, to }) {
    const next = others[to], t = next && queueNow.find((q) => q.index === next.place);
    return t ? { index: t.index, id: t.id } : { index: -1, id: '' };
  }

  // ---------- where it can be let go ----------
  const inside = (el, e) => el.contains(e.relatedTarget);
  function zone(el, over, leave, drop) {
    ['dragenter', 'dragover'].forEach((type) => el.addEventListener(type, (e) => {
      if (!now) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      over(e);
    }));
    el.addEventListener('dragleave', (e) => { if (now && !inside(el, e)) leave(); });
    el.addEventListener('drop', (e) => {
      if (!now) return;
      e.preventDefault();
      const { song } = now;
      drop(song);
      end();
    });
  }
  zone(queue, (e) => { if (canPlace()) show(e.clientY); else hide(); }, hide, (song) => {
    if (!queueDragging || !queueDragging.song) { add(song, false); return; }
    const { rows: list, wrap } = queueDragging, before = beforeWhat(list);
    endQueueDrag(true);
    // (Its row stays until the queue has the song, or until it's known that it doesn't.)
    add(song, false, before).then((ok) => { if (!ok && wrap.isConnected) wrap.remove(); });
  });
  const unhold = (el) => { clearTimeout(holdTimer); holdTimer = 0; el.classList.remove('dropon'); };
  [playing, upNext].forEach((el) => zone(el, () => {
    if (el.classList.contains('dropon')) return;
    el.classList.add('dropon');
    holdTimer = setTimeout(openQueue, HOLD_MS);
  }, () => unhold(el), (song) => add(song, false)));

  // ---------- the song under the mouse ----------
  function end() {
    if (!now) return;
    now = null;
    [playing, upNext].forEach(unhold);
    hide();
  }
  // (If what was dragged is gone from the page by now, it never says that the drag is over.)
  window.addEventListener('pointermove', (e) => { if (now && !e.buttons) end(); });

  /** Lets this row be dragged. `started` runs once the drag is under way. */
  function from(el, song, started) {
    el.draggable = true;
    el.querySelectorAll('img').forEach((img) => { img.draggable = false; }); // (the row is dragged, not its picture)
    el.addEventListener('dragstart', (e) => {
      e.stopPropagation();
      now = { el, song };
      e.dataTransfer.effectAllowed = 'copy';
      e.dataTransfer.setData('text/plain', titleOf(song));
      // (After the picture under the mouse is taken: changing the page at once would end the drag.)
      setTimeout(() => {
        if (!now || now.el !== el) return;
        if (started) started();
        if (current === 'playing') openQueue();
        else if (!queueShows()) toast('Hold it over Playing to open Up next');
      }, 0);
    });
    el.addEventListener('dragend', end);
    return el;
  }
  return { from, add };
})();
