'use strict';

// "On repeat": a playlist telnes makes by itself, from the songs the person using it played most in the last
// 30 days (their own listening stats, on their PC). It is worked out each time it's shown and never saved among
// the mixed playlists, which it's shown and played beside (mixes.js): no renaming, no taking songs out. Its cover can be one made here (covers.js).
const OnRepeat = (() => {
  const ID = 'onrepeat', DAYS = 30, MOST_SONGS = 50, LEAST_SONGS = 5, LEAST_PLAYS = 2;

  // A song of the stats as a mixed playlist keeps one: a Spotify song's id there is "sp:<album>:<title>".
  function entryOf(x) {
    const base = { title: x.title, artist: x.artist || '', dur: 0, art: x.art || '', plays: x.plays, artists: x.artists || [] };
    const placeOf = (id) => { const m = /^sp:([A-Za-z0-9]{22}):(.+)$/.exec(id || ''); return m ? { album: m[1], title: m[2] } : null; };
    // (Heard on both services, it's counted as YouTube Music's: where it is on Spotify goes along, for who plays from there first.)
    const sp = placeOf(x.sp);
    if (!isSpotifyId(x.id)) return x.id ? { src: 'yt', id: x.id, ...base, ...(sp ? { sp: { ...sp, track: '' } } : {}) } : null;
    const at = placeOf(x.id);
    return at ? { src: 'sp', album: at.album, ...base, yt: '' } : null;
  }

  const counting = () => stored('statsOn', true);
  // The list as it is now; null while there's too little to show.
  function now() {
    if (typeof Stats === 'undefined' || !counting()) return null;
    const songs = Stats.top(DAYS, MOST_SONGS).songs.filter((x) => x.plays >= LEAST_PLAYS).map(entryOf).filter(Boolean);
    return songs.length >= LEAST_SONGS ? { id: ID, name: I18N.tr('On repeat'), auto: true, songs } : null;
  }

  // Its page shows the list as it was when the page opened, and plays from that one: each song played can
  // change the order, and a row pressed has to play the song it names.
  let page = null;
  const open = () => (page = now());
  const onPage = () => current === 'detail' && !!detailItem && detailItem.mix === ID;
  const toPlay = () => (onPage() && page) || now();
  // Where the song playing is on its page (-1: not there).
  const rowOf = (same) => (onPage() && page ? page.songs.findIndex(same) : -1);

  const missing = () => (counting()
    ? 'On repeat shows up here once you\'ve played 5 songs at least twice in 30 days.'
    : 'On repeat needs listening stats, which are turned off in Settings.');

  return { ID, now, open, toPlay, rowOf, missing };
})();
