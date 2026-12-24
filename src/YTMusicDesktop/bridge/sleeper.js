// The sleep timer's work on a player page (the app keeps the time, SleepTimer.cs; both player pages get
// this, joined in front of their bridge): near the end the volume goes down gently, the song is paused,
// and the volume goes back. It's done here, on the page, as it must go on while the interface is closed or
// restarting, and "end of this song" has to stop before the next one is heard.
//
// io: now() ms; playing(); key() (which song), pos(), dur() in seconds; volume() 0-100 (null: not known),
// setVolume(v), pause(); remember(v | null) and remembered(): the volume to go back to, kept in case the
// app closes in the middle of a fade.
const telnesSleeper = (io) => {
  const TIME_FADE = 10, SONG_FADE = 5; // seconds of fading
  const SONG_STOP = 0.35; // seconds before a song's end it's paused
  const LINGER_MS = 20000; // after the time is up, whatever starts by itself is paused too
  const SETTLE_MS = 400, RETRY_MS = 2000, ASKED_MS = 4000, SEEN_MS = 3000;
  let mode = 'off', at = 0; // 'time' (at: when, in ms), or 'song' (at: when it was asked)
  let fade = null; // { volume: before it }
  let stopping = null; // paused, waiting to be quiet before the volume goes back
  let song = null; // "end of this song": the song, as last seen playing
  let slept = ''; // the timer that paused ('time:…' or 'song:…'), until it's played again
  let askedAt = -Infinity;
  let left = io.remembered(); // a fade cut short by the app closing

  const setFactor = (f) => {
    if (f >= 1) { restore(); return; }
    if (!fade) {
      const v = io.volume();
      if (v == null) return;
      fade = { volume: v };
      io.remember(v);
    }
    io.setVolume(fade.volume * Math.max(0, f));
  };
  function restore() {
    if (!fade) return;
    io.setVolume(fade.volume);
    io.remember(null);
    fade = null;
  }
  const gently = (part) => Math.pow(Math.max(0, part), 1.5);
  function stop() {
    setFactor(0);
    slept = mode + ':' + at;
    stopping = { since: io.now(), quiet: 0 };
    if (mode === 'song') { mode = 'off'; song = null; }
    io.pause();
  }

  function timed(t) {
    const rest = (at - t) / 1000;
    if (rest > TIME_FADE || !io.playing()) restore();
    if (rest > 0) { if (rest <= TIME_FADE && io.playing()) setFactor(gently(rest / TIME_FADE)); return; }
    if (t > at + LINGER_MS) {
      // (Never looked at in all that time: the PC slept through it, and the music goes on as it wakes. 2026-12-24)
      if (slept !== mode + ':' + at && io.playing()) stop();
      mode = 'off';
      return;
    }
    slept = mode + ':' + at; // (also with nothing playing: a mixed playlist then doesn't go on)
    if (io.playing()) stop();
  }

  function endOfSong(t) {
    const key = io.key();
    if (!key) return;
    const pos = io.pos(), dur = io.dur(), playing = io.playing(), asked = t - askedAt < ASKED_MS;
    if (song && key !== song.key) {
      // Another song. It's the next one when the last was near its end, or ran out without anyone asking
      // (the length YouTube lists can be longer than the song). Else it was picked: the timer is for it.
      const ranOut = song.dur - song.pos <= 4 || (song.pos > 10 && pos < 3);
      if (!asked && ranOut && t - song.seen < SEEN_MS) { stop(); return; }
      restore();
      song = null;
    }
    if (!playing) {
      // Stopped at its end by itself (the last in the queue).
      if (song && !asked && t - song.seen < SEEN_MS && dur > 0 && dur - pos <= 1.5) { stop(); return; }
      restore();
      return;
    }
    // Played again from the start by "repeat this song".
    if (song && !asked && pos < song.pos - 5 && song.dur - song.pos <= 4) { stop(); return; }
    song = { key, pos, dur, seen: t };
    if (!(dur > 0) || pos < 5) return; // (the length can be wrong while a song is still loading)
    const rest = dur - pos;
    if (rest <= SONG_STOP) stop();
    else if (rest < SONG_FADE) setFactor(gently((rest - SONG_STOP) / (SONG_FADE - SONG_STOP)));
    else restore();
  }

  return {
    set(newMode, newAt) {
      const m = newMode === 'time' || newMode === 'song' ? newMode : 'off';
      const when = m === 'off' ? 0 : Number(newAt) || 0;
      if (m === mode && when === at) return;
      mode = m;
      at = when;
      song = null;
      if (m !== 'off') slept = '';
      if (!stopping) restore();
    },
    // The person asked for something (play, another song, a place in it): that's theirs, not the next
    // song coming by itself.
    asked() {
      askedAt = io.now();
      slept = '';
      if (mode === 'time' && askedAt >= at) mode = 'off';
      if (stopping) { stopping = null; restore(); }
    },
    userVolume(v) { if (fade && Number.isFinite(v)) { fade.volume = v; io.remember(v); } },
    tick() {
      const t = io.now();
      if (left != null && !fade && io.volume() != null) { io.setVolume(left); io.remember(null); left = null; }
      if (stopping) {
        if (io.playing()) {
          stopping.quiet = 0;
          if (t - stopping.since >= RETRY_MS) { stopping.since = t; io.pause(); }
        } else if (!stopping.quiet) stopping.quiet = t;
        else if (t - stopping.quiet >= SETTLE_MS) { restore(); stopping = null; }
        return;
      }
      if (mode === 'time') timed(t);
      else if (mode === 'song') endOfSong(t);
      else if (slept && io.playing()) slept = '';
    },
    get armed() { return mode === 'off' ? 'off' : mode + ':' + at; },
    get slept() { return slept; },
    // The volume to show: the one before the fade, so nothing on screen follows it down.
    get volume() { return fade ? fade.volume : null; },
  };
};
if (typeof module === 'object' && module && module.exports) module.exports = telnesSleeper;
