'use strict';

// Runs last: everything the app's first messages need is in place by now.
// (Each by itself: one that fails, as after a script that didn't load, doesn't keep telnes from being told the page is there.)
for (const step of [
  () => showView('home'),
  () => setUpLyricsView(), // if the lyrics view finished loading before app.js was there to see it
  () => SeekBar.init({ style: stored('barStyle', 'line'), source: () => ({ pos: state.playing ? state.pos + (performance.now() - state.at) / 1000 : state.pos, dur: state.dur, playing: state.playing, seeking: state.seeking }) }),
  () => requestAnimationFrame(tick),
  () => Size.start(),
]) { try { step(); } catch (e) { console.error(e); } }
send('ready');
