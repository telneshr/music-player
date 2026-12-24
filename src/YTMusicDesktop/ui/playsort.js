'use strict';

// Your own plays in a playlist, and sorting by them (YouTube Music, Spotify and mixed playlists). Only what is
// shown is sorted: the playlist on the account is never reordered. The counts are telnes' listening stats
// (stats.js), so they start when telnes started counting. The page's rows are read and moved here, so
// the code that builds them stays as it is.
(() => {
  // Rows as they are to be shown: by plays, the most or the least first; same count, the playlist's order.
  const arrange = (rows, mode) => rows.slice().sort((a, b) => (mode === 'most' ? b.plays - a.plays
    : mode === 'least' ? a.plays - b.plays : 0) || a.at - b.at);
  const playsText = (n) => (n ? (n === 1 ? '1 play' : `${n} plays`) : 'Not played');
  if (typeof module !== 'undefined' && module.exports) { module.exports = { arrange, playsText }; return; }

  const MODES = [['', 'Playlist order'], ['most', 'Most played'], ['least', 'Least played']];
  const KEPT = 100; // playlists whose chosen order is remembered
  const body = $('detailBody');
  let shownKey = '', since = '', planned = false;

  const pick = make('button', 'pick');
  pick.type = 'button';
  pick.hidden = true;
  pick.setAttribute('aria-haspopup', 'menu');
  const chosen = make('b', '', MODES[0][1]);
  pick.append(make('span', '', 'Sort:'), ' ', chosen, svgIcon('expand'));
  pick.addEventListener('click', () => {
    const r = pick.getBoundingClientRect(), mode = modeOf(shownKey);
    SongMenu.open(r.left, r.bottom + 6, MODES.map(([id, label]) => ({ label, on: id === mode, run: () => choose(id) })));
  });
  const note = make('p', 'playsortnote');
  note.setAttribute('role', 'status');
  note.hidden = true;
  $('detailTools').append(pick);
  $('detailTools').after(note);

  // The playlist showing: a mixed one, or one of YouTube Music's (albums keep their own order).
  const keyNow = () => {
    if (current !== 'detail' || !detailItem) return '';
    // ("On repeat" is in the order of its own counts already: onrepeat.js.)
    if (detailItem.mix) return detailItem.mix === OnRepeat.ID ? '' : 'mix:' + detailItem.mix;
    if (detailItem.sp) return 'sp:' + detailItem.sp;
    const id = browseIdOf(detailItem);
    return id.startsWith('VL') ? id : '';
  };
  const saved = () => stored('listSort', {}) || {};
  const modeOf = (key) => (saved()[key] === 'most' || saved()[key] === 'least' ? saved()[key] : '');
  function choose(mode) {
    const all = saved();
    delete all[shownKey];
    if (mode) all[shownKey] = mode;
    Object.keys(all).slice(0, -KEPT).forEach((k) => delete all[k]);
    store('listSort', all);
    uncount(); // (the counts are looked up afresh)
    apply(true);
  }

  const buttonOf = (row) => (row.classList.contains('track') ? row : row.querySelector('.track'));
  // What a row's song is counted by.
  function songOf(button) {
    const text = (sel) => { const e = button.querySelector(sel); return e ? e.textContent : ''; };
    if (button.dataset.mixAt !== undefined) {
      const mix = Mixes.list().find((m) => m.id === detailItem.mix), e = mix && mix.songs[Number(button.dataset.mixAt)];
      if (e) return { ids: e.src === 'yt' ? [e.id] : [`sp:${e.album}:${e.title}`, e.yt], title: e.title, artist: e.artist };
    }
    return { ids: [button.dataset.id], title: text('.t1'), artist: text('.txt .t2').replace(/^(song|video)\s*·\s*/i, '') };
  }
  function count(rows) {
    const uncounted = rows.filter((r) => r.dataset.plays === undefined);
    if (!uncounted.length) return;
    const plays = Stats.counter();
    // (Said once for the whole batch: writing a date takes long enough to feel over 2000 rows.)
    const told = 'Your own plays, counted by telnes' + (since ? ' since ' + sinceText() : '');
    uncounted.forEach((row) => {
      const button = buttonOf(row);
      if (!button) return;
      const n = plays(songOf(button));
      row.dataset.plays = String(n);
      button.classList.add('counted');
      const cell = make('span', 'yourplays', playsText(n));
      cell.title = told;
      button.querySelector('.len').before(cell);
    });
  }
  function uncount() {
    body.querySelectorAll('.yourplays').forEach((e) => e.remove());
    body.querySelectorAll('.counted').forEach((e) => e.classList.remove('counted'));
    body.querySelectorAll('[data-plays]').forEach((e) => e.removeAttribute('data-plays'));
  }

  // (Croatian dates end in a full stop of their own, and so does the sentence.)
  const sinceText = () => new Date(since + 'T12:00:00').toLocaleDateString(I18N.lang === 'hr' ? 'hr-HR' : undefined, { day: 'numeric', month: 'short', year: 'numeric' }).replace(/\.$/, '');
  function say(mode, loading) {
    const text = loading ? 'Loading the rest of the list to sort it…'
      : (since ? `Your own plays, counted by telnes since ${sinceText()}.` : 'Your own plays, as telnes counts them. Nothing is counted yet.')
        + (!mode ? '' : detailItem.mix ? ' Playing follows the order shown.' : ' Only the view is sorted: playing still follows the playlist’s own order.');
    if (note.dataset.said !== text) { note.dataset.said = text; note.textContent = text; }
  }

  // `picked`: another order was just chosen, so the songs are seen going there. A list that opens sorted, or gets
  // more songs, is simply in order.
  function apply(picked) {
    const key = keyNow();
    const lists = key && Stats.on ? [...body.querySelectorAll('.tracks')] : [];
    const has = lists.some((l) => l.children.length);
    if (key !== shownKey) {
      shownKey = key;
      if (key) Stats.since().then((day) => { since = day; plan(); });
    }
    pick.hidden = !has;
    if (!has) { note.hidden = true; return; }
    const mode = modeOf(key);
    chosen.textContent = MODES.find(([id]) => id === mode)[1];
    // (In the playlist's own order there's nothing to explain: the counts say what they are when pointed at.)
    note.hidden = !mode;
    let moved = false;
    lists.forEach((list) => {
      const rows = [...list.children];
      count(rows);
      // Each row's place in the playlist, noted as it arrives (later batches are added at the end).
      rows.forEach((r) => { if (r.dataset.at === undefined) { r.dataset.at = String(Number(list.dataset.next || 0)); list.dataset.next = String(Number(r.dataset.at) + 1); } });
      const want = arrange(rows.map((row) => ({ row, at: Number(row.dataset.at), plays: Number(row.dataset.plays) || 0 })), mode);
      if (want.some((w, i) => w.row !== rows[i])) {
        const sort = () => list.append(...want.map((w) => w.row));
        if (picked) Motion.list(() => list.children, sort); else sort();
        moved = true;
      }
      // Sorting is over the whole list, so the rest of it is fetched now.
      if (mode && list.loadRest && !list.filling) list.loadRest();
    });
    say(mode, !!mode && (lists.some((l) => l.loadRest) || !!body.querySelector('.morenote')));
    if (moved) watcher.takeRecords(); // (our own moves don't ask for another look)
  }

  function plan() {
    if (planned) return;
    planned = true;
    setTimeout(() => { planned = false; apply(); }, 0);
  }
  const watcher = new MutationObserver(plan);
  watcher.observe(body, { childList: true, subtree: true });

  window.PlaySort = {
    // The mixed playlist's songs (their places in it) in the order shown, when it is sorted.
    order(mixId) {
      if (keyNow() !== 'mix:' + mixId || !modeOf('mix:' + mixId) || !Stats.on) return null;
      apply();
      return [...body.querySelectorAll('.mixrow')].map((r) => Number(r.dataset.mixAt));
    },
  };
})();
