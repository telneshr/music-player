'use strict';

// "Find new songs too" (Customize Home, under "Made by telnes"; off until switched on). A few artists
// played often are looked up on YouTube Music, signed out (askSignedOut in player-bridge.js), for artists similar
// to them, and a well-known song of some that were never played here is added. Once a day, about a dozen
// requests, one after the other. YouTube sees those artists' names and nothing else of the listening stats.
// The first part only decides (tests/newsongs.test.cjs).
const NewSongsModel = (() => {
  const FAVOURITES = 4, FROM_BEST = 12, SONGS = 4;
  const fold = (s) => String(s || '').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  // Everyone named on a song: "A & B, C" is that name, and A, B and C.
  const everyone = (x) => [...(x.names || []), ...String(x.artist || '').split(/\s*,\s+/)]
    .flatMap((n) => [n, ...n.split(/\s+(?:&|\+|x|feat\.?|ft\.?|and|und|i)\s+/i)]).map(fold).filter(Boolean);
  const first = (x) => (x.names && x.names[0]) || String(x.artist || '').split(/\s*,\s+/)[0];

  // The artists asked about today: some of those played most, others each day.
  function favourites(songs, day, chance) {
    const sum = new Map();
    songs.forEach((x) => {
      const name = first(x), k = fold(name);
      if (!k || (x.skips || 0) > (x.plays || 0)) return;
      const e = sum.get(k) || { name, id: '', plays: 0 };
      e.plays += (x.plays || 0) + (x.late || 0);
      const link = (x.artists || []).find((a) => fold(a.name) === k);
      e.id = e.id || (link && link.browseId) || '';
      sum.set(k, e);
    });
    return [...sum.values()].filter((e) => e.plays > 0).sort((a, b) => b.plays - a.plays || (a.name < b.name ? -1 : 1)).slice(0, FROM_BEST)
      .map((e) => [chance(day + '|' + e.name), e]).sort((a, b) => a[0] - b[0]).slice(0, FAVOURITES).map((x) => x[1]);
  }

  // Similar artists on an artist's page: the row of artists, whatever it's called. Not the ones played already.
  function similar(shelves, isArtist, known) {
    const row = [...(shelves || [])].reverse().find((s) => s.items.length > 1 && s.items.every(isArtist));
    return row ? row.items.filter((i) => i.title && !known.has(fold(i.title))) : [];
  }

  // A song from the top of an artist's page.
  function song(shelves, isSong, roll) {
    const row = (shelves || []).find((s) => s.items.length && s.items.every(isSong));
    const best = row ? row.items.slice(0, 3) : [];
    return best[Math.floor(roll * best.length)] || null;
  }

  // New ones among the known: every second record, the first one known.
  function mix(known, fresh) {
    const list = [], more = [...fresh];
    known.forEach((x) => { list.push(x); if (more.length) list.push(more.shift()); });
    return list;
  }

  return { SONGS, fold, everyone, favourites, similar, song, mix };
})();
if (typeof module !== 'undefined') module.exports = NewSongsModel;

const NewSongs = typeof document === 'undefined' ? null : (() => {
  const M = NewSongsModel, GAP_MS = 1500, AGAIN_MS = 3600000;
  const on = () => settings.homeCovers === 'own' && stored('newSongs', false) && Stats.on;
  const today = () => new Date().toLocaleDateString('sv');
  let busy = false, triedAt = -AGAIN_MS;

  // Today's, once they're here; asks for them when they aren't. (`quiet`: only what's here, nothing is asked.)
  function now(quiet) {
    if (!on()) return [];
    const kept = stored('newSongsFound', null);
    if (kept && kept.day === today()) return kept.songs.filter((x) => !hiddenFromHome(x));
    if (!quiet && !busy && !offline && !testCopy && performance.now() - triedAt > AGAIN_MS) find();
    return [];
  }

  async function ask(q) {
    await new Promise((r) => setTimeout(r, GAP_MS));
    if (!on()) throw new Error('off');
    const m = await fetchData({ ...q, forSearch: true });
    if (!m.ok) throw new Error(m.refused ? 'refused' : 'no answer');
    return m.shelves || [];
  }

  async function find() {
    busy = true;
    triedAt = performance.now();
    const day = today(), songs = [];
    try {
      const taste = Stats.taste(), known = new Set(taste.flatMap(M.everyone)), roll = (w) => OwnPicks.chance(day + '|' + w);
      const isSong = (i) => !!i.id && !browseIdOf(i);
      const lists = [];
      for (const f of M.favourites(taste, day, OwnPicks.chance)) {
        const id = f.id || browseIdOf(((await ask({ kind: 'search', query: f.name, filter: 'artists' })).flatMap((s) => s.items)
          .find((i) => isArtistItem(i) && M.fold(i.title) === M.fold(f.name))) || {});
        if (!/^UC/.test(id)) continue;
        const near = M.similar(await ask({ kind: 'browse', browseId: id }), isArtistItem, known).filter((i) => !hiddenFromHome(i));
        lists.push({ f, near: near.slice(0, 6).sort((a, b) => roll(a.title) - roll(b.title)) });
      }
      // One similar artist for each favourite, then a second one while there's room.
      for (let turn = 0; turn < 2; turn++) {
        for (const { f, near } of lists) {
          const a = songs.length < M.SONGS && near.find((i) => !known.has(M.fold(i.title)));
          if (!a) continue;
          known.add(M.fold(a.title));
          const s = M.song(await ask({ kind: 'browse', browseId: browseIdOf(a) }), isSong, roll('song ' + a.title));
          if (!s || hiddenFromHome(s)) continue;
          const artists = s.artists && s.artists.length ? s.artists : [{ name: a.title, browseId: browseIdOf(a) }];
          songs.push({ id: s.id, title: s.title, artist: artists.map((x) => x.name).join(', '), artists, art: s.art || '', album: s.album || null, isNew: true, why: `Similar to ${f.name}` });
        }
      }
      store('newSongsFound', { day, songs });
    } catch (e) {
      // (Switched off meanwhile, or YouTube didn't answer: what was found still counts, the rest waits an hour.)
      if (songs.length && on()) store('newSongsFound', { day, songs });
    } finally { busy = false; }
    if (songs.length) { Crate.render(true); HomeCustom.refresh(); }
  }

  // From Spotify when it has the song, else from YouTube Music.
  function play(x) {
    playItem({ id: x.id, title: x.title, subtitle: x.artist, art: x.art, artists: x.artists, album: x.album, endpoint: { watchEndpoint: { videoId: x.id } } }, true);
  }

  const row = $('newSongsRow'), box = $('newSongs');
  const showRow = () => { row.hidden = $('homeCovers').value !== 'own'; }; // (its own listener may not have run yet)
  box.checked = stored('newSongs', false);
  box.addEventListener('change', () => {
    store('newSongs', box.checked);
    triedAt = -AGAIN_MS;
    if (!box.checked) store('newSongsFound', null);
    else if (Stats.on) { now(); toast('Looking for new songs. They stand on Home in a moment.'); }
    else toast('Made by telnes needs listening stats, which are turned off in Settings.');
  });
  $('homeCovers').addEventListener('change', showRow);
  row.hidden = settings.homeCovers !== 'own'; // (the choice itself is filled in by crate.js, after this)

  return { now, play };
})();
