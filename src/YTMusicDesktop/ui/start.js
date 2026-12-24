'use strict';

// Runs last: everything the app's first messages need is in place by now.
showView('home');
setUpLyricsView(); // if the lyrics view finished loading before app.js was there to see it
SeekBar.init({ style: stored('barStyle', 'line'), source: () => ({ pos: state.playing ? state.pos + (performance.now() - state.at) / 1000 : state.pos, dur: state.dur, playing: state.playing, seeking: state.seeking }) });
requestAnimationFrame(tick);
Size.start();
send('ready');
