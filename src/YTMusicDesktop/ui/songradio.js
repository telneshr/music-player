// A single song played from Spotify is followed by Spotify's own radio for it (about 50 songs like it), not by the
// rest of its album. Only for a song clicked by itself on Home, in Search, in the stats or the library, and in none of
// the playlists looked through (mainlist.js). Songs of an album, a playlist, a mixed playlist or Up next, and one that
// carries on after a restart, never ask for it. Spotify's page opens the radio (bridge/spotify-bridge.js: playRadio)
// and plays the song from its album when it can't; YouTube Music comes in only when Spotify can't play the song itself.
const SongRadioModel = {
  MOST: 400,
  shape: (id) => /^[A-Za-z0-9]{22}$/.test(String(id || '')),
  place: (hit) => hit.album + ':' + hit.title,
  /** The radio kept for a song: { t: its id on Spotify, p: its album and title, r: the radio's address }. */
  known: (kept, hit) => kept.find((k) => (hit.track ? k.t === hit.track : k.p === SongRadioModel.place(hit)) && SongRadioModel.shape(k.r) && SongRadioModel.shape(k.t)) || null,
  /** With this one first, or without the song when it has no radio (any more). */
  keep: (kept, hit, track, radio) => [...(SongRadioModel.shape(radio) && SongRadioModel.shape(track) ? [{ t: track, p: SongRadioModel.place(hit), r: radio }] : []),
    ...kept.filter((k) => k.t !== track && k.t !== hit.track && k.p !== SongRadioModel.place(hit))].slice(0, SongRadioModel.MOST),
};
if (typeof module !== 'undefined' && module) module.exports = SongRadioModel;
else window.SongRadio = (() => {
  const M = SongRadioModel, KEY = 'songRadios';
  let asked = null; // the song asked for last: { hit, radio, since }
  const all = () => { const k = stored(KEY, []); return Array.isArray(k) ? k.filter((x) => x && typeof x === 'object') : []; };

  /** Is `x`, clicked now, such a song? (Asked at the click: the screen may change before Spotify has found it.) */
  const wanted = (x) => MainList.single(x);
  /** What Spotify's page is asked: the song { album, track, title }, and its radio when it should come after it. */
  function ask(hit, radio) {
    asked = null;
    if (!radio) return JSON.stringify(hit);
    const k = M.known(all(), hit);
    asked = { hit, known: !!k, since: performance.now() };
    return JSON.stringify({ ...hit, track: hit.track || (k ? k.t : ''), radio: true, list: k ? k.r : '' });
  }
  /** Spotify's answer: only looked at, the others that wait for it still get it. */
  function onPlayed(m) {
    if (!asked || !(m.radio || m.radioWhy)) return;
    const { hit, known, since } = asked;
    asked = null;
    if (m.radio) {
      store(KEY, M.keep(all(), hit, m.track, m.radio));
      if (m.ok && !m.why) toast('Playing from song radio');
      return;
    }
    if (known) store(KEY, M.keep(all(), hit, '', ''));
    // (Without the song's name, as when Spotify gives a song up: app.js, spotifyFallBack.)
    send('uiProblem', 0, `spotify song radio not used: ${m.radioWhy} known=${known} albumPlayed=${!!m.ok} after=${Math.round((performance.now() - since) / 100) / 10}s`);
  }
  return { wanted, ask, onPlayed };
})();
