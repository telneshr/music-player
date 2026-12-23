'use strict';

// What the Playlists page says about the person's Spotify playlists while there are none to show (2026-12-23). They
// are the list Home keeps (app.js: homeSpotify, refreshHomeSpotify): nothing is read here a second time. The page
// itself is playlists.js; a playlist's own page is sppage.js, and making one on YouTube Music is in pllink.js.
const SpListsModel = {
  WAITS: 3, // (so many tries while telnes starts, when Spotify's page is often not ready, before saying so)
  /** What the group shows: '' (nothing), 'lists', 'loading', 'empty', 'offline', 'signedOut' or 'failed'. */
  view({ on, count, read, offline, tries, why }) {
    if (!on) return '';
    if (count) return 'lists'; // (kept ones stay, whatever the last try said)
    if (offline) return 'offline';
    if (read) return 'empty';
    if (tries < this.WAITS) return 'loading';
    return why === 'signedOut' ? 'signedOut' : 'failed';
  },
};

if (typeof module !== 'undefined' && module.exports) module.exports = SpListsModel;
else window.SpLists = (() => {
  const spotifyPage = { label: 'Open the Spotify page', run: () => $('openSpotify').click() };
  const NOTES = {
    empty: () => emptyState('No Spotify playlists yet', 'Playlists you make or follow on Spotify show up here.', spotifyPage),
    offline: () => emptyState('Your Spotify playlists aren\'t here yet', 'You\'re offline. They show up when you\'re back.'),
    signedOut: () => emptyState('Spotify isn\'t signed in', 'Sign in on the Spotify page to see your playlists here.', spotifyPage),
    failed: () => emptyState('No Spotify playlists found', 'You may not have any yet, or Spotify\'s page didn\'t answer.', { label: 'Try again', run: askSpotifyListsAgain }),
  };

  function loading() {
    const grid = make('div', 'grid');
    grid.setAttribute('aria-busy', 'true');
    grid.setAttribute('aria-label', 'Getting your Spotify playlists…');
    for (let i = 0; i < 4; i++) {
      const c = make('div', 'skelcard');
      c.append(make('i', 'skelart'), make('i', 'skelln'), make('i', 'skelln short'));
      grid.append(c);
    }
    return grid;
  }

  /** In place of the playlists: why there are none (null when there are, or Spotify is off). */
  function why() {
    const view = SpListsModel.view({ ...spotifyListsState(), count: spotifyHomeLists().length });
    return !view || view === 'lists' ? null : view === 'loading' ? loading() : NOTES[view]();
  }
  /** Something about them changed: the left bar and the page show it. */
  function render() {
    Playlists.drawBar();
    Playlists.render();
  }
  return { why, render };
})();
