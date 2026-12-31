'use strict';

// Spotify was asked for a song and nothing sounded. Each such try takes about 15 seconds, and a song clicked could be
// tried twice there (in the main playlist, then by its name) before YouTube Music played it, and the next song clicked
// again: it looked as if songs couldn't be played at all (2026-12-31). So after one Spotify is left alone for a
// minute (it can be back just as soon: that same day it was), and what's clicked plays from YouTube Music at once. Hearing another song from Spotify ends it.
const SpotifyRest = (() => {
  const REST_MS = 60000;
  // (Not when it said why at once: a song it can't play, or one playing on a phone, says nothing about the next one.)
  const SILENT = ['notStarted', 'noAnswer', 'tooSlow'];
  const SLOW_MS = 4000, SLOW = 'Spotify is slow to start this song. Still trying…';
  let slow = 0, over = ''; // (a song asked of Spotify and not heard yet: said after a few seconds, so the quiet isn't a riddle. `over`: what played there until then)
  let till = 0, sounding = '', before = ''; // (`before`: the song that was playing there already, when the one asked for didn't start)
  return {
    SAYS: 'Spotify isn\'t starting songs right now, so this one plays from YouTube Music.',
    get on() { return performance.now() < till; },
    /** Spotify was asked to play a song, and didn't: why. */
    failed(why) { if (!SILENT.includes(why)) return; till = performance.now() + REST_MS; before = sounding; },
    /** What's playing, as it's told all the time. (A song it's stuck on stays at 0:00.) */
    onState(s) {
      sounding = s.source === 'spotify' && s.playing && s.pos > 2 ? s.id : '';
      if (slow && sounding && sounding !== over) this.answered(); // (heard already, its answer can come later)
      if (till && sounding && sounding !== before) till = 0;
    },
    end() { till = 0; },
    /** Spotify is asked to play a song, and has answered (or something else is played). */
    asked() { this.answered(); over = sounding; slow = setTimeout(() => { slow = -1; toast(SLOW, true); }, SLOW_MS); },
    answered() {
      if (slow === -1 && [SLOW, I18N.tr(SLOW)].includes($('toast').textContent)) $('toast').classList.remove('on');
      clearTimeout(slow);
      slow = 0;
    },
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = SpotifyRest;
