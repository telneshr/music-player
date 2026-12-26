'use strict';

// "Made by telnes" (Home's covers, chosen in Settings > Appearance, off until then): songs to play next, worked out
// on this PC from the listening stats. Nothing is sent anywhere (newsongs.js does ask, when switched on). This part only decides (tests/ownpicks.test.cjs).
//
// Two kinds of songs take turns: those played now, and those played before but not for a while. How many of each
// is chosen in Settings. A song does well when it's played often and when it's by an artist played often; it does
// badly when it's skipped more than played, or was heard just now. Chance, the same all day, gives each day its own list.
const OwnPicks = (() => {
  const LEAST = 5;        // fewer than this isn't a list yet
  const PER_ARTIST = 2;   // so one favourite doesn't fill it
  const ROW = 20, ROW_LEAST = 12, ROW_PER_ARTIST = 3; // for the row "Listen again": fewer than 12 wouldn't fill a wide window
  // Only songs really played are in: three times, for longer than it takes to find it isn't the one wanted, or twice
  // and most of the way through.
  const ENOUGH = 3, THROUGH_SECS = 120, HEARD_SECS = 45; // (seconds for each play: one left early each time isn't liked)
  const AWAY_DAYS = 21, AWAY_PLAYS = 3; // as Home's "Not played lately"
  const AWAY_FEW = 2;     // enough plays when there aren't many of those, or when it was heard through
  const AWAY_BEST = 24;   // the best of them take turns from day to day
  // Which kind stands where, over and over: O for one not played for a while. Home shows the first 5 to 8, and only
  // the first 4 when new songs stand between them (newsongs.js), so each start has its share too. The first one is
  // the big cover when nothing plays.
  const MIXES = { now: 'NNNONNNN', mix: 'NONONNON', old: 'ONOONOON' };
  const TODAY = 'Played today';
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
  const rested = (days) => (days < 2 ? -2 : days < 7 ? 0 : .6);
  const away = (x) => x.last >= AWAY_DAYS && (x.plays || 0) >= AWAY_FEW;

  // How much each artist is liked: 1 for the favourite, down to 0.
  function artists(songs) {
    const sum = new Map();
    songs.forEach((x) => { const a = fold(first(x)); if (a) sum.set(a, (sum.get(a) || 0) + often(x) - .7 * (x.skips || 0)); });
    const top = Math.max(1, ...sum.values());
    return (x) => Math.max(0, (sum.get(fold(first(x))) || 0) / top);
  }

  const enough = (x) => (x.plays || 0) >= (away(x) || (x.secs || 0) >= THROUGH_SECS * 2 ? AWAY_FEW : ENOUGH);
  const begun = (x) => x.secs !== undefined && x.secs < HEARD_SECS * (x.plays || 0);

  // songs: { id, title, artist, plays, late (plays in the last 30 days), on (on how many of those days), skips, last (days since it was heard, if only
  // for a moment), played (days since it counted as played), secs (heard in all) }
  // mix: "now", "mix" or "old", as in MIXES.
  const choose = (songs, day, max, mix) => said(fill(songs, day, max, mix, PER_ARTIST), songs);
  function fill(songs, day, max, mix, perArtist) {
    const liked = artists(songs), turns = MIXES[mix] || MIXES.mix;
    const ranked = songs.filter((x) => x.id && x.title && !disliked(x) && !begun(x) && enough(x))
      .map((x) => ({ x, score: often(x) * .6 + liked(x) * 2 + rested(x.last) - 1.5 * (x.skips || 0) / (1 + (x.plays || 0)) + chance(day + '|' + x.id) * 1.6 }))
      .sort((a, b) => b.score - a.score || (a.x.id < b.x.id ? -1 : 1)).map((r) => r.x);
    // (Nothing about an old song changes until it's played, so by score alone the same few would stand there daily.)
    const gone = ranked.filter(away), often3 = gone.filter((x) => x.plays >= AWAY_PLAYS), roll = (x) => chance(day + '|away|' + x.id);
    const old = [...often3.slice(0, AWAY_BEST).sort((a, b) => roll(a) - roll(b)), ...often3.slice(AWAY_BEST), ...gone.filter((x) => x.plays < AWAY_PLAYS)];
    const now = ranked.filter((x) => !away(x));
    const count = new Map(), list = [];
    // The next one of a kind whose artist isn't there twice (`perArtist` times) already.
    const next = (kind) => {
      while (kind.length) {
        const x = kind.shift(), a = fold(first(x)), n = count.get(a) || 0;
        if (a && n >= perArtist) continue;
        count.set(a, n + 1);
        return x;
      }
      return null;
    };
    while (list.length < max) {
      const [kind, other] = turns[list.length % turns.length] === 'O' ? [old, now] : [now, old];
      const x = next(kind) || next(other);
      if (!x) break;
      list.push(x);
    }
    return list.length >= LEAST ? list : [];
  }

  // Home's row "Listen again" while telnes picks the covers: more of the same, all played before, without the songs
  // that stand as covers (`covers`). Nothing when it wouldn't be a whole row: YouTube Music's stays then.
  function again(songs, day, mix, covers) {
    const there = new Set(covers.map((x) => x.id));
    const list = fill(songs.filter((x) => !there.has(x.id)), day, ROW, mix, ROW_PER_ARTIST);
    return list.length >= ROW_LEAST ? said(spread(list), songs) : [];
  }

  // Songs by one artist kept apart: one that would stand within four of another changes places with a song of
  // its kind (played now, or not for a while) where both then stand well, so the mix stays as it was.
  function spread(list) {
    const by = (x) => fold(first(x));
    const near = (i) => list.some((x, at) => at !== i && Math.abs(at - i) <= 4 && by(x) === by(list[i]));
    const swap = (i, j) => { [list[i], list[j]] = [list[j], list[i]]; };
    for (let i = 1; i < list.length; i++) {
      if (!list.slice(Math.max(0, i - 4), i).some((x) => by(x) === by(list[i]))) continue;
      // (Those after it first: the start of the row is what's seen.)
      for (const j of [...list.keys()].sort((x, y) => (x < i) - (y < i) || Math.abs(x - i) - Math.abs(y - i))) {
        if (j === i || away(list[j]) !== away(list[i])) continue;
        const was = near(j);
        swap(i, j);
        if (!near(i) && (was || !near(j))) break;
        swap(i, j);
      }
    }
    return list;
  }

  // The covers further along, for browsing through them: `covers`, then songs that aren't in the row "Listen again"
  // (`row`), then those of the row. `max` in all; each song once, and it ends when there are no more.
  function further(songs, day, mix, covers, row, max) {
    if (!covers.length) return [];
    const there = new Set([...covers, ...row].map((x) => x.id));
    return [...covers, ...said(fill(songs.filter((x) => !there.has(x.id)), day, max, mix, ROW_PER_ARTIST), songs), ...row].slice(0, max);
  }

  // Why it's there, in a few words that are true today. "A lot" goes by the person's own listening: as often in the
  // last 30 days as the twentieth of their songs played most then, and on enough different days: nine times, four of
  // them on one evening, isn't "a lot" (2026-12-26).
  function said(list, songs) {
    const late = songs.map((x) => x.late || 0).filter(Boolean).sort((a, b) => b - a);
    const lots = Math.max(5, Math.min(15, late[Math.floor(late.length / 20)] || 0));
    return list.map((x) => ({ ...x, why: why(x, lots) }));
  }
  function why(x, lots) {
    const lately = x.late || 0, spreadOut = x.on === undefined || x.on >= Math.min(7, Math.ceil(lots / 2)), days = x.played === undefined ? x.last : x.played;
    if (away(x)) return notFor(days);
    if (lately >= lots && spreadOut && days <= 7) return 'You play this a lot';
    if (x.plays - lately >= Math.max(lots, 8) && lately * 2 < lots) return 'You used to play this a lot';
    return days < 1 ? TODAY : days < 2 ? 'Played yesterday' : days < AWAY_DAYS ? `Last played ${days} days ago` : days < 999 ? notFor(days) : 'You played this before';
  }
  // (999: played before the days the stats still have, so how long ago isn't known.)
  function notFor(days) {
    if (days >= 999) return 'Not played for a while';
    return days < 60 ? `Not played for ${Math.floor(days / 7)} weeks` : `Not played for ${Math.floor(days / 30)} months`;
  }

  return { LEAST, TODAY, choose, again, further, chance };
})();
if (typeof module !== 'undefined') module.exports = OwnPicks;
