'use strict';

// Runs last: everything the app's first messages need is in place by now.
showView('home');
requestAnimationFrame(tick);
send('ready');
