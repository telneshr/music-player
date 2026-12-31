'use strict';

// "Remove from Home" (2026-12-31): songs that don't belong there, such as a wrong one YouTube Music once played. It's only
// about Home: the song still plays, is found and stays in its playlists, and no account hears of it. What comes next (the
// queue behind the song playing) isn't touched either: it shows what will really play. The first part only decides
// (tests/homeremoved.test.cjs); the second keeps the list and shows it in Settings > Library and stats.
const HomeRemovedModel = {
  MOST: 500,
  /** What's kept of a song: { id, title, artist, art }. */
  entry: (x) => ({ id: String(x.id), title: String(x.title || ''), artist: String(x.artist || ''), art: String(x.art || '') }),
  /** A list as it was saved, or as a backup brought it back: only songs, and each of them once. */
  clean(list) {
    const seen = new Set();
    return (Array.isArray(list) ? list : []).filter((x) => x && typeof x === 'object' && typeof x.id === 'string' && x.id && typeof x.title === 'string' && !seen.has(x.id) && seen.add(x.id))
      .map(HomeRemovedModel.entry).slice(0, HomeRemovedModel.MOST);
  },
  /** Tells whether a song is one of the list, or the same song under another id: the other service's, or its music video.
   *  `names`: how stats.js compares songs ({ nameOf, sameAtHome }). */
  matcher(list, names) {
    const ids = new Set(list.map((x) => x.id)), byCore = new Map(), song = (x) => ({ t: x.title, a: x.artist, art: x.art });
    list.forEach((x) => { const s = song(x), core = names.nameOf(s).core; if (core) byCore.set(core, [...(byCore.get(core) || []), s]); });
    return (x) => {
      if (!ids.size) return false;
      if (ids.has(x.id)) return true;
      const s = song(x);
      return (byCore.get(names.nameOf(s).core) || []).some((y) => names.sameAtHome(y, s));
    };
  },
};

if (typeof module !== 'undefined' && module.exports) module.exports = HomeRemovedModel;
else window.HomeRemoved = (() => {
  const M = HomeRemovedModel, dlg = $('goneDialog'), box = $('goneList');
  let list = M.clean(stored('homeRemoved', [])), match = null;

  // A song however Home has it: a record of the stats, a song of YouTube Music, or one of a Spotify playlist.
  // Null for what isn't a song (a playlist, an album, an artist).
  function songOf(x) {
    if (!x || !x.id || !x.title || browseIdOf(x)) return null;
    return M.entry({ ...x, id: x.albumId ? `sp:${x.albumId}:${x.title}` : x.id, artist: typeof x.artist === 'string' ? x.artist : artistOfItem(x), art: safeArt(x.art) || '' });
  }
  function has(x) {
    if (!list.length) return false;
    const song = songOf(x);
    return !!song && (match || (match = M.matcher(list, Stats)))(song);
  }

  function change(next) {
    list = next;
    match = null;
    store('homeRemoved', list);
    homeRemovedChanged();
    showStatus();
  }
  const back = (song) => change(list.filter((x) => x.id !== song.id));
  // `quiet`: without "Undo" (YouTube was told as well, and that can't be taken back).
  function remove(x, quiet) {
    const song = songOf(x), at = document.activeElement;
    if (!song) return;
    const byKeys = !!at && at.matches(':focus-visible') && $('view-home').contains(at);
    change([song, ...list.filter((y) => y.id !== song.id)].slice(0, M.MOST));
    toast(`Removed from Home: ${song.title}`, false, quiet ? null : { label: 'Undo', run: () => back(song) });
    // (What had the keyboard is gone with the song.)
    if (byKeys && !quiet && !at.isConnected) $('toast').querySelector('button').focus();
  }
  const entry = (x) => ({ label: 'Remove from Home', run: () => remove(x) });

  // ---------- Settings > Library and stats ----------
  function showStatus() {
    const n = list.length;
    $('goneStatus').textContent = !n ? 'Right-click a song on Home to remove it from there. It still plays and stays in your playlists.'
      : n === 1 ? '1 song stays off Home. It still plays and stays in your playlists.' : `${n} songs stay off Home. They still play and stay in your playlists.`;
    $('goneOpen').hidden = !n;
  }
  function row(song) {
    const el = make('div', 'gonerow'), img = make('img', 'thumb small'), txt = make('span', 'txt'), b = make('button', 'btn small', 'Bring back');
    img.alt = '';
    img.loading = 'lazy';
    if (song.art) setCover(img, song.art, 140); else img.src = NO_COVER;
    txt.append(make('span', 't1', song.title), make('span', 't2', ArtistNames.once(song.artist)));
    b.type = 'button';
    b.setAttribute('aria-label', 'Bring back: ' + song.title);
    b.addEventListener('click', () => {
      const i = [...box.children].indexOf(el);
      back(song);
      draw();
      const next = box.querySelectorAll('.btn');
      (next[Math.min(i, next.length - 1)] || $('goneDone')).focus();
    });
    el.append(img, txt, b);
    return el;
  }
  const draw = () => box.replaceChildren(...(list.length ? list.map(row) : [make('p', 'note', 'No songs are removed from Home.')]));
  $('goneOpen').addEventListener('click', () => { draw(); dlg.showModal(); box.scrollTop = 0; });
  $('goneDone').addEventListener('click', () => dlg.close());

  // (`list`: another array after each change, so what's worked out from it can tell.)
  return { has, remove, entry, showStatus, get list() { return list; } };
})();
