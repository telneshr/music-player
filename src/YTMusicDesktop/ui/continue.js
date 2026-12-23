'use strict';

// After an update telnes goes on with the song that was playing (ContinueSong.cs keeps what's needed while
// telnes is closed). Only a song that was playing when the update began: a paused one waits, as always.
const ContinueModel = (() => {
  const GIVE_UP_MS = 60000, SPOTIFY_MS = 25000, AGAIN_MS = 9000, TRIES = 3;
  // What to do now. c: { waited, sincePress, presses, playing, spotify (the song's from there), held (Spotify's page
  // has it waiting, with its queue), waiting (telnes shows it as the song to continue), loaded (YouTube Music's page
  // has it, paused), mix (a mixed playlist played it), ready (signed in, so pages can play) }
  function step(c) {
    if (c.playing) return 'done';
    if (c.waited > GIVE_UP_MS) return 'stop';
    if (c.presses && c.sincePress < AGAIN_MS) return 'wait';
    if (c.presses >= TRIES) return 'stop';
    if (c.mix) return c.ready && (!c.spotify || c.held || c.waited > SPOTIFY_MS) ? 'mix' : 'wait'; // (Spotify's page takes a while to open)
    if (c.spotify) return c.held || (c.waiting && c.waited > SPOTIFY_MS) ? 'resume' : 'wait';
    return c.waiting ? 'resume' : c.loaded ? 'toggle' : 'wait';
  }
  return { step };
})();

const Continue = typeof window === 'undefined' ? null : (() => {
  let wanted = null, since = 0, pressedAt = 0, presses = 0, timer = 0;

  // Asked by the app as it closes for an update: the song playing and where it is, or nothing.
  function place() {
    if (wanted) return JSON.stringify(wanted); // (still on its way from the update before)
    if (!state.playing || resuming || !lastSong || lastSong.id !== state.id) return '';
    lastSong.pos = Math.min(state.dur || Infinity, state.pos + (performance.now() - state.at) / 1000);
    store('lastSong', lastSong);
    return JSON.stringify({ song: lastSong, mix: Mixes.handOver() });
  }

  function end() { clearInterval(timer); timer = 0; wanted = null; }

  function look() {
    const song = wanted.song, now = performance.now();
    const what = ContinueModel.step({
      waited: now - since, sincePress: now - pressedAt, presses, playing: state.playing, mix: !!wanted.mix,
      spotify: song.source === 'spotify', held: spotifyHolds(), waiting: resuming, ready: !!lastStateSeen.signedIn,
      loaded: !resuming && state.id === song.id,
    });
    if (what === 'wait') return;
    if (what === 'done') { if (wanted.sleepSong && state.id === song.id) send('sleep', 0, 'song'); end(); return; }
    if (what === 'stop') { end(); return; }
    presses++;
    pressedAt = now;
    if (what === 'mix') { const mix = wanted.mix; wanted.mix = null; Mixes.carryOn(mix, song); }
    else if (what === 'resume') resumeNow();
    else send('toggle');
  }

  function take(data) {
    if (!data || !data.song || !data.song.id || state.playing || testCopy) return;
    wanted = data;
    lastSong = data.song; // (as it was when telnes closed: what's saved can be a few seconds older)
    store('lastSong', lastSong);
    since = performance.now();
    presses = 0;
    clearInterval(timer);
    timer = setInterval(look, 500);
  }

  return { place, take };
})();
if (typeof module !== 'undefined') module.exports = ContinueModel;
