'use strict';

// Spotify's DJ, started from telnes (2026-12-27): its button under Home's covers, and its place on the Playlists page.
// The DJ is only ever asked for in start(), and start() only by a click: opening its page starts it, and Home once did
// that by itself every half minute (2026-12-23). Nothing here asks again by itself.
const SpotifyDjModel = {
  /** Spotify's id of the DJ when it can be started now, else ''. */
  ready: ({ on, signedIn, offline, lists }, isDj) => (on && signedIn && !offline ? (lists.find((p) => isDj(p.id)) || { id: '' }).id : ''),

  /** What the button is: 'on' (the DJ plays: a click asks for its next pick), 'starting' or 'start'. */
  mode: ({ dj, playing, starting }) => (dj && playing ? 'on' : starting ? 'starting' : 'start'),

  /** What to say when it didn't start. */
  says: (why) => ({
    elsewhere: 'Spotify is set to play on another device, so the DJ can\'t start here.',
    off: 'Spotify isn\'t on, so the DJ can\'t start.',
  }[why] || 'Spotify didn\'t start the DJ. Try again.'),
};

if (typeof module !== 'undefined' && module.exports) module.exports = SpotifyDjModel;
else window.SpotifyDj = (() => {
  const M = SpotifyDjModel, WAIT_MS = 45000; // (longer than Spotify's page takes to say that it can't)
  const button = $('djStart'), words = button.querySelector('span');
  let starting = 0, now = { dj: 0, playing: false };

  const ready = () => M.ready({ on: $('spotifyOn').checked, signedIn: Welcome.spotifySignedIn, offline, lists: spotifyHomeLists() }, isSpotifyDj);
  const mode = () => M.mode({ ...now, starting: !!starting });

  function draw() {
    const can = !!ready();
    if (button.hidden === can) button.hidden = !can;
    const is = mode();
    if (button.dataset.mode === is) return;
    button.dataset.mode = is;
    button.setAttribute('aria-busy', String(is === 'starting'));
    words.textContent = is === 'starting' ? 'Starting the DJ…' : 'DJ';
    nameButton(button, is === 'on' ? 'Spotify’s DJ is playing. Click for its next pick' : is === 'starting' ? 'Starting the DJ…' : 'Start Spotify’s DJ');
  }

  /** The person clicked the DJ (its button on Home, or its place among the playlists). */
  function start(id = ready()) {
    if (starting) return;
    if (!id || !$('spotifyOn').checked || offline) { toast(noSpotify('the DJ can\'t start')); return; }
    if (!Welcome.spotifySignedIn) { Welcome.signIn('spotify'); return; }
    Mixes.onPlayAsked();
    if (current !== 'home') toast('Starting the DJ…');
    send('spotifyDj', 0, id); // (this drops whatever was still being started, an earlier ask for the DJ included)
    starting = setTimeout(() => failed('notStarted'), WAIT_MS);
    draw();
  }
  /** Something else was picked, or the music paused: the DJ doesn't come after all, and nothing is said. */
  function drop() {
    clearTimeout(starting);
    starting = 0;
    draw();
  }
  // (Only said. Opening the DJ's page here would start it, maybe over something picked since.)
  function failed(why) {
    drop();
    toast(M.says(why));
  }

  /** Spotify's answer: true when it was about the DJ. */
  function onPlayed(m) {
    if (!isSpotifyDj(m.list)) return false;
    if (starting) { if (m.ok) drop(); else failed(m.why); }
    return true;
  }
  /** Twice a second: what plays, and so also whether Spotify was switched on, signed in to or lost its internet. */
  function onState(s, dj) {
    now = { dj, playing: !!s.playing };
    if (starting && mode() === 'on') drop(); else draw(); // (it plays: whatever became of the answer)
  }

  button.addEventListener('click', () => {
    if (mode() === 'on') { send('djNext'); toast('Asked the DJ for its next pick.'); } else start();
  });
  return { start, drop, onPlayed, onState };
})();
