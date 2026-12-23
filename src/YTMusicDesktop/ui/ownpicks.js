'use strict';

// "Made by telnes" (Home's covers, chosen in Settings > Appearance, off until then): songs to play next, worked out
// on this PC from the listening stats. Nothing is sent anywhere (newsongs.js does ask, when switched on). This part only decides (tests/ownpicks.test.cjs).
//
// A song does well when it's played often, when it's by an artist played often, and when it has had a rest; it
// does badly when it's skipped more than played. A little chance, the same all day, gives each day its own list.
const OwnPicks = (() => {
  const LEAST = 5;        // fewer than this isn't a list yet
  const PER_ARTIST = 2;   // so one favourite doesn't fill it
  const AWAY_DAYS = 21, AWAY_PLAYS = 3; // as Home's "Not played lately"
  const fold = (s) => String(s || '').trim().toLowerCase();

  // The same number from 0 to 1 for the same words.
  function chance(words) {
    let h = 2166136261;
    for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words.charCodeAt(i), 16777619);
    h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13;
    return (h >>> 0) / 4294967296;
  }

  const first = (x) => (x.names && x.names[0]) || String(x.artist || '').split(/\s*,\s+/)[0];
  const often = (x) => Math.log2(1 + (x.plays || 0) + (x.late || 0)); // (this month's plays count twice)
  const disliked = (x) => (x.skips || 0) > (x.plays || 0);
  const rested = (days) => (days < 2 ? -2 : days < 7 ? 0 : days < AWAY_DAYS ? .6 : 1.2);

  // How much each artist is liked: 1 for the favourite, down to 0.
  function artists(songs) {
    const sum = new Map();
    songs.forEach((x) => { const a = fold(first(x)); if (a) sum.set(a, (sum.get(a) || 0) + often(x) - .7 * (x.skips || 0)); });
    const top = Math.max(1, ...sum.values());
    return (x) => Math.max(0, (sum.get(fold(first(x))) || 0) / top);
  }

  // songs: { id, title, artist, plays, late (plays in the last 30 days), skips, last (days since it was heard) }
  function choose(songs, day, max) {
    const liked = artists(songs);
    const ranked = songs.filter((x) => x.id && x.title && !disliked(x) && ((x.plays || 0) > 0 || liked(x) >= .4))
      .map((x) => ({ x, score: often(x) * .6 + liked(x) * 2 + rested(x.last) - 1.5 * (x.skips || 0) / (1 + (x.plays || 0)) + chance(day + '|' + x.id) * 1.6 }))
      .sort((a, b) => b.score - a.score || (a.x.id < b.x.id ? -1 : 1));
    const count = new Map(), list = [];
    for (const { x } of ranked) {
      const a = fold(first(x)), n = count.get(a) || 0;
      if (a && n >= PER_ARTIST) continue;
      count.set(a, n + 1);
      list.push({ ...x, why: why(x) });
      if (list.length >= max) break;
    }
    return list.length >= LEAST ? list : [];
  }

  // Why it's there, in a few words.
  function why(x) {
    if (x.last >= AWAY_DAYS && x.plays >= AWAY_PLAYS) return 'Not played for a while';
    if (x.plays >= 5) return 'You play this a lot';
    return first(x) ? `Because you play ${first(x)}` : 'You played this before';
  }

  return { LEAST, choose, chance };
})();
if (typeof module !== 'undefined') module.exports = OwnPicks;
