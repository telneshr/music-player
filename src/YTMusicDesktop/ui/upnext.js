'use strict';

// Which songs come before and after the one playing, for the Playing screen's "Next" card and shelf.
// When it isn't certain it says nothing: showing the wrong song is worse than showing none.
const UpNext = (() => {
  const nothing = (note = '') => ({ prev: [], next: [], note });

  // c: { title, id, spotify, dj, resuming, repeat, atEnd (no next song, as the Next button knows it),
  //   mix: { at, count, songs } | null, queue: [{ id, title, selected, spotify }],
  //   auto: { shown, on, items } }.
  // prev is nearest first. note: 'dj' (Spotify's DJ picks as it goes), 'end' (nothing comes after), ''.
  function around(c, most = 3) {
    if (!c.title || c.resuming) return nothing();
    // A mixed playlist has its own order: YouTube's queue underneath says nothing about it.
    if (c.mix) {
      const songs = c.mix.songs || [], at = c.mix.at;
      const next = songs.slice(at + 1, at + 1 + most);
      return { prev: songs.slice(Math.max(0, at - most), at).reverse(), next, note: !next.length && at >= songs.length - 1 ? 'end' : '' };
    }
    if (c.dj) return nothing('dj');
    const queue = c.queue || [];
    const at = queue.findIndex((t) => t.selected);
    const now = queue[at];
    // (A Spotify row's id is only its place in the list, so it's matched by the name. A list left over
    // from the other service doesn't count.)
    const isNow = !!now && !!now.spotify === !!c.spotify && (c.spotify ? now.title === c.title : now.id === c.id);
    if (!isNow) return nothing(c.atEnd ? 'end' : '');
    let next = queue.slice(at + 1);
    if (!c.spotify && c.auto && c.auto.shown && c.auto.on) next = next.concat(c.auto.items || []);
    if (!next.length && c.repeat === 'ALL') next = queue.slice(0, at);
    return {
      prev: c.spotify ? [] : queue.slice(Math.max(0, at - most), at).reverse(),
      next: next.slice(0, most),
      note: !next.length && c.atEnd ? 'end' : '',
    };
  }

  return { around };
})();
if (typeof module !== 'undefined') module.exports = UpNext;
