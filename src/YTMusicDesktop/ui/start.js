'use strict';

// Runs last: everything the app's first messages need is in place by now.
showView('home');
setUpLyricsView(); // if the lyrics view finished loading before app.js was there to see it
requestAnimationFrame(tick);
send('ready');
