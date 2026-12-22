'use strict';

// Home's crate: the song playing stands at the front, and the songs coming next stand behind it like records.
// Below it, your playlists as tiles. The first part here only works out what goes where
// (tests/crate.test.cjs); the second draws it.
const CrateModel = (() => {
  // How big each record is, from the front one back, and how many can stand behind it.
  const SIZES = [1, .945, .89, .835, .78, .725, .67, .615, .56];
  const MOST = SIZES.length - 1;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // Spotify's rules: its artwork is shown as it is, so nothing of telnes' goes over one of its covers.
  const spotifyArt = (url) => /^https:\/\/[^/]*(\.scdn\.co|\.spotifycdn\.com)\//.test(String(url || ''));

  // The front sleeve's side, from the width of Home and the height of the view.
  const frontSize = (width, height) => (width <= 760 ? Math.min(280, width) : clamp(Math.round(height * .525), 248, 460));

  // Where the records behind the front one go: each shows a strip past the one in front of it, all standing on
  // one floor. `raise` says whether one may come forward over the others when pointed at: not if that would
  // cover a Spotify cover.
  function layout(width, f, records, frontSpotify) {
    const room = width - f, usual = clamp(Math.round(room / 108), 1, MOST), count = Math.min(usual, records.length);
    if (room < 40 || !count) return [];
    const strip = Math.min(room / count, f * .45);
    const ahead = [{ right: f, spotify: !!frontSpotify }];
    return records.slice(0, count).map((r, at) => {
      const size = SIZES[at + 1], w = f * size, right = f + (at + 1) * strip, x = right - w;
      const place = { x, y: f - w, size, under: Math.max(0, 1 - strip / w), raise: !ahead.some((a) => a.spotify && a.right > x) };
      ahead.push({ right, spotify: !!r.spotify });
      return place;
    });
  }

  const fold = (s) => String(s || '').trim().toLowerCase();
  // One song's name in the crate, however it was come by. (A Spotify row's id is only its place in the queue.)
  const keyOf = (x) => (x.spotify ? 'sp|' + fold(x.title) : String(x.id || x.key || x.title));
  const same = (a, b) => (a.spotify || b.spotify ? fold(a.title) === fold(b.title) : !!a.id && a.id === b.id);
  const from = (list, what) => list.map((x) => ({ ...x, from: what }));

  // Where the song stands in the queue (the row marked as playing first: a queue can hold a song twice).
  function find(queue, song) {
    const at = queue.findIndex((t) => t.selected && same(t, song));
    return at >= 0 ? at : queue.findIndex((t) => same(t, song));
  }

  // What's in the crate. `next` says what the records behind are: the queue or a mixed playlist (what really
  // comes next), "last" (nothing does), or songs to start from.
  function stack(o) {
    if (!o.ready) return { mode: 'loading', next: '', front: null, back: [] };
    const song = o.song && o.song.title ? o.song : null;
    if (!song) {
      for (const [what, list] of [['recent', o.recent], ['listen', o.listen], ['lists', o.lists]]) {
        if (list && list.length) return { mode: 'pick', next: what, front: from(list.slice(0, 1), what)[0], back: from(list.slice(1, MOST + 1), what) };
      }
      return { mode: 'empty', next: '', front: null, back: [] };
    }
    const queue = o.queue || [];
    let back = [], next = '';
    if (o.mix && !o.resuming) {
      back = from(o.mix, 'mix');
      next = 'mix';
    } else {
      const at = find(queue, song);
      if (at >= 0) {
        back = [...from(queue.slice(at + 1), 'queue'), ...from(o.auto || [], 'auto')];
        next = 'queue';
      } else if (!o.resuming && queue.length && o.before && o.before.next === 'queue' && o.before.back.length) {
        // (The queue is still the one from before the song changed: the records stay until the new one is here.)
        const k = o.before.back.findIndex((x) => same(x, song));
        back = k >= 0 ? o.before.back.slice(k + 1) : o.before.back;
        next = 'queue';
      } else if (o.resuming && o.kept) {
        const k = o.kept.findIndex((x) => same(x, song));
        if (k >= 0) { back = from(o.kept.slice(k + 1), 'kept'); next = 'kept'; }
      }
    }
    if (!back.length) { // nothing coming: the songs played lately stand there, and are called that
      next = next === 'queue' || next === 'mix' ? 'last' : 'recent';
      back = from((o.recent || []).filter((x) => !same(x, song)), 'recent');
    }
    return { mode: 'song', next, front: song, back: back.slice(0, MOST) };
  }

  // The words beside the song: what's after it, or what the record pointed at is (`i` from 1; 0 for none).
  // [the small line, the name, whether the name is telnes' own words]
  const FROM_WHERE = { recent: 'Played lately', last: 'Played lately', listen: 'Listen again', lists: 'Your playlists', kept: 'From the same playlist' };
  function after(crate, i) {
    const x = crate.back[(i || 1) - 1];
    if (crate.next === 'queue' || crate.next === 'mix') return x ? [i > 1 ? `In ${i} songs` : 'Next', x.title, false] : ['', '', false];
    if (i && x) return [FROM_WHERE[crate.next] || '', x.title, false];
    if (crate.next === 'last') return ['Last song in the queue', crate.back.length ? 'Or pick a record' : '', true];
    return crate.back.length ? ['Or start anywhere', 'Pick a record', true] : ['', '', false];
  }

  // Your playlists in the tiles: the one playing first, then those opened lately, then the rest as they came.
  function order(entries, isPlaying, opened) {
    const rank = (e) => { if (isPlaying(e)) return -1; const at = opened.indexOf(e.key); return at < 0 ? opened.length : at; };
    return entries.map((e, i) => [rank(e), i, e]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
  }

  // How many tiles go across, and whether they're big square cards, from the width of Home.
  const columns = (width) => (width >= 2200 ? { n: 9, cards: true } : width >= 1200 ? { n: 7, cards: true } : { n: width > 900 ? 4 : width > 640 ? 3 : 2, cards: false });

  return { MOST, spotifyArt, frontSize, layout, keyOf, same, stack, after, order, columns };
})();

if (typeof module !== 'undefined') module.exports = CrateModel;
