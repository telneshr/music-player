'use strict';

// The person's Spotify playlists on the Playlists page (2026-12-23), under YouTube Music's own. It is the list
// Home keeps (app.js: homeSpotify, refreshHomeSpotify): nothing is read here a second time. A cover opens the
// playlist in telnes, as on Home (sppage.js); the button under it makes the same playlist on YouTube Music, or
// checks both for changes once they are linked (pllink.js).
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
  function coverCard(p) {
    const e = spListEntry(p), wrap = make('div', 'cardwrap spwrap');
    const b = make('button', 'card');
    b.type = 'button';
    if (isSpotifyDj(p.id)) b.title = 'Open on Spotify';
    b.addEventListener('click', e.open);
    const txt = make('span', 'txt'), sub = make('span', 't2', e.sub);
    sub.dataset.tr = '';
    txt.append(make('span', 't1', e.title), sub);
    b.append(coverBox(e, 'cardart', 480), txt);
    wrap.append(b);
    // (The DJ has no songs of its own, and reading its page starts it: it only opens, on a click.)
    if (!isSpotifyDj(p.id)) {
      const linked = PlLink.linkedFrom(p.id);
      const go = make('button', 'ib spbring' + (linked ? ' on' : ''));
      go.type = 'button';
      const label = linked ? 'Linked with YouTube Music: check for changes' : 'Make this playlist on YouTube Music';
      go.title = label;
      go.setAttribute('aria-label', label);
      go.append(svgIcon(linked ? 'link' : 'playlist-add'));
      go.addEventListener('click', () => PlLink.openFrom(p));
      wrap.append(go);
    }
    return wrap;
  }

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

  const spotifyPage = { label: 'Open the Spotify page', run: () => $('openSpotify').click() };
  const NOTES = {
    empty: () => emptyState('No Spotify playlists yet', 'Playlists you make or follow on Spotify show up here.', spotifyPage),
    offline: () => emptyState('Your Spotify playlists aren\'t here yet', 'You\'re offline. They show up when you\'re back.'),
    signedOut: () => emptyState('Spotify isn\'t signed in', 'Sign in on the Spotify page to see your playlists here.', spotifyPage),
    failed: () => emptyState('No Spotify playlists found', 'You may not have any yet, or Spotify\'s page didn\'t answer.', { label: 'Try again', run: askSpotifyListsAgain }),
  };

  let drawn = '';
  function render() {
    const lists = spotifyHomeLists(), s = spotifyListsState();
    const view = SpListsModel.view({ ...s, count: lists.length });
    $('libSpotifyWrap').hidden = !view;
    // (Drawn again only when something differs, so covers don't blink.)
    const sig = view + JSON.stringify(lists) + lists.map((p) => (PlLink.linkedFrom(p.id) ? 1 : 0)).join('');
    if (sig === drawn) return;
    drawn = sig;
    $('libSpotifyNote').hidden = view !== 'lists';
    if (view === 'lists') {
      const grid = make('div', lists.length <= 2 ? 'grid few' : 'grid');
      grid.append(...lists.map(coverCard));
      $('libSpotify').replaceChildren(grid);
    } else $('libSpotify').replaceChildren(...(!view ? [] : [view === 'loading' ? loading() : NOTES[view]()]));
  }
  return { render };
})();
