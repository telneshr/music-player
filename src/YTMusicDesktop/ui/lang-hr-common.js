// Croatian: the words the other lang-hr files share, so each says them the same way everywhere.
// Loaded after them, so these win.
(() => {
  const hr = window.TELNES_LANG.hr;
  Object.assign(hr.exact, {
    'Play': 'Pusti',
    'Play next': 'Pusti sljedeće',
    'Play or pause': 'Pusti ili pauziraj',
    'Nothing to shuffle': 'Nema se što izmiješati',
    'No next song': 'Nema sljedeće pjesme',
    'Press play first': 'Najprije pritisni pusti',
    'Mixed playlists keep their own order': 'Miješani popisi imaju svoj redoslijed',
    'Not available right now': 'Trenutno nije dostupno',
    'Not during an advert': 'Ne tijekom oglasa',
    'Not on YouTube Music': 'Nema na YouTube Musicu',
    'Looking for it on YouTube Music…': 'Traži se na YouTube Musicu…',
    'You’re offline': 'Nisi na internetu',
    'Spotify’s DJ picks the songs': 'Pjesme bira Spotifyjev DJ',
    'Shuffle': 'Izmiješaj',
    'Already in it': 'Već je u njoj',
    'Add again?': 'Dodati ponovno?',
    "YouTube didn't accept this, so nothing changed. Try again in a moment.": 'YouTube nije prihvatio ovo pa se ništa nije promijenilo. Pokušaj ponovno za trenutak.',
    'A soft shape moving with the music': 'Mekan oblik koji se kreće uz glazbu',
    'Bars moving with the music': 'Stupci koji se kreću uz glazbu',
    'Unsynced lyrics': 'Nesinkronizirani tekst',
    'Latin letters': 'Latinica',
    'Look this song up on Genius, in your browser': 'Potraži ovu pjesmu na Geniusu, u pregledniku',
    'Clear': 'Očisti',
    'Lyrics': 'Tekst',
    'The timing is right': 'Sinkronizacija je točna',
  });
  // The credit button's title: the credit (translated on its own), then what a click does.
  hr.patterns.unshift([/^(.+) \(other lyrics, search again\)$/, '$1 (drugi tekstovi, ponovno traženje)']);
  // "Lyrics from <source>" says it the way the lyrics view does (lang-hr-lyrics.js).
  const i = hr.patterns.findIndex(([re]) => String(re) === String(/^Lyrics from (.+)$/));
  if (i >= 0) hr.patterns[i] = [/^Lyrics from (.+)$/, 'Tekst iz $1'];
})();
