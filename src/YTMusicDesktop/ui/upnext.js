'use strict';

// Which songs come before and after the one playing, for the Playing screen's "Next" card and shelf.
// When it isn't certain it says nothing: showing the wrong song is worse than showing none.
const UpNext = (() => {
  const nothing = (note = '') => ({ prev: [], next: [], note });

  // c: { title, id, spotify, dj, resuming, repeat, atEnd (no next song, as the Next button knows it),
  //   mix: { at, count, songs } | null, queue: [{ id, title, selected, spotify }],
  //   auto: { shown, on, items }, trail: [songs heard before this one, see below] }.
  // prev is nearest first. note: 'dj' (Spotify's DJ picks as it goes), 'end' (nothing comes after), ''.
  function around(c, most = 3) {
    const none = nothing, prev = (c.trail || []).slice(0, most);
    const nothingAfter = (note = '') => ({ ...none(note), prev });
    if (!c.title) return none();
    if (c.resuming) return nothingAfter(); // (waiting to carry on after a restart: what comes after it isn't known yet)
    // A mixed playlist has its own order: YouTube's queue underneath says nothing about it.
    if (c.mix) {
      const songs = c.mix.songs || [], at = c.mix.at;
      const next = songs.slice(at + 1, at + 1 + most);
      return { prev, next, note: !next.length && at >= songs.length - 1 ? 'end' : '' };
    }
    if (c.dj) return nothingAfter('dj');
    const queue = c.queue || [];
    const at = queue.findIndex((t) => t.selected);
    const now = queue[at];
    // (A Spotify row's id is only its place in the list, so it's matched by the name. A list left over
    // from the other service doesn't count.)
    const isNow = !!now && !!now.spotify === !!c.spotify && (c.spotify ? now.title === c.title : now.id === c.id);
    if (!isNow) return nothingAfter(c.atEnd ? 'end' : '');
    let next = queue.slice(at + 1);
    if (!c.spotify && c.auto && c.auto.shown && c.auto.on) next = next.concat(c.auto.items || []);
    if (!next.length && c.repeat === 'ALL') next = queue.slice(0, at);
    return {
      prev,
      next: next.slice(0, most),
      note: !next.length && c.atEnd ? 'end' : '',
    };
  }

  const same = (a, b) => (!!a.id && a.id === b.id) || (!!a.title && String(a.title).toLowerCase() === String(b.title || '').toLowerCase());

  // The songs heard before the one playing, nearest first, remembered as they play (Spotify lists none).
  // `was` gives way to `now`. known: the songs of the list `was` played from, or true when it's surely the
  // same list; empty when it isn't known. A song from outside that list is a new start: nothing before it.
  function trail(list, was, now, known) {
    const back = list.slice(0, 3).findIndex((t) => same(t, now));
    if (back >= 0) return list.slice(back + 1);
    if (known !== true && known.length && !known.some((t) => same(t, now))) return [];
    return [was, ...list].slice(0, 20);
  }

  // The songs kept from the last time, if the song they came before is the one showing now.
  const trailKept = (kept, now) => (kept && kept.of && Array.isArray(kept.songs) && same(kept.of, now) ? kept.songs.filter((t) => t && t.title && !same(t, now)) : []);

  return { around, trail, trailKept, same };
})();
if (typeof module !== 'undefined') module.exports = UpNext;
