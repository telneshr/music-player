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
    // ---- Search (search.js)
    'Artists': 'Izvođači',
    'Song': 'Pjesma',
    'Video': 'Videozapis',
    'Playlist': 'Playlista',
    'Mixed playlist': 'Miješana playlista',
    'Spotify playlist': 'Spotify playlista',
    'Played before': 'Već slušano',
    'Suggestions': 'Prijedlozi',
    'In your music': 'U tvojoj glazbi',
    'Show': 'Prikaži',
    'Show more': 'Prikaži više',
    'Show less': 'Prikaži manje',
    'Top songs': 'Najslušanije pjesme',
    'Singles & EPs': 'Singlovi i EP-ovi',
    'More versions of this song': 'Druge verzije ove pjesme',
    '1 more version': 'Još 1 verzija',
    'No songs found.': 'Nema pronađenih pjesama.',
    'No songs found': 'Nema pronađenih pjesama',
    'Try another spelling, or look under All: some music is only there as a video.': 'Pokušaj drukčije napisati ili pogledaj pod Sve: neke glazbe ima samo kao videozapis.',
    "You're offline": 'Nema internetske veze',
    'Your downloads still play, and your own music can still be found here.': 'Preuzete pjesme i dalje sviraju, a tvoja se glazba i dalje može pronaći ovdje.',
    "YouTube isn't answering searches right now": 'YouTube trenutačno ne odgovara na pretraživanja',
    'It limits searches made without an account for a while. You can wait a few minutes, or make this search with your account. It then shows in your YouTube search history.': 'Neko vrijeme ograničava pretraživanja bez računa. Možeš pričekati nekoliko minuta ili ovo potražiti sa svojim računom. Tada će se vidjeti u tvojoj YouTube povijesti pretraživanja.',
    'Search with my account': 'Traži s mojim računom',
    "YouTube Music didn't answer": 'YouTube Music nije odgovorio',
    'Your connection may have dropped for a moment.': 'Veza je možda nakratko pukla.',
    'Clear all': 'Očisti sve',
    'Recent searches cleared': 'Nedavna pretraživanja su očišćena',
    'Opened lately': 'Nedavno otvoreno',
    'Search for music': 'Potraži glazbu',
    'Songs, artists, albums and playlists. Your own music shows as you type.': 'Pjesme, izvođači, albumi i playliste. Tvoja se glazba pojavljuje dok pišeš.',
    // The choice of Playing screen (playing.js).
    'Playing screen': 'Zaslon za slušanje',
    'Simple': 'Jednostavan',
    'Two cards': 'Dvije kartice',
    'Big cover': 'Velika naslovnica',
    'Shelf': 'Polica',
    'More': 'Više',
    'Playing from': 'Svira iz',
    'Spotify’s DJ': 'Spotifyjev DJ',
    'The DJ picks as it goes': 'DJ bira usput',
    'Nothing after this song': 'Nakon ove pjesme nema ničega',
    'Start radio from it': 'Pokreni radio od nje',
    'Pick up where you left off.': 'Nastavi gdje si stao.',
    'This song has no words to show': 'Ova pjesma nema riječi za prikaz',
    'No lyrics for this song': 'Nema teksta za ovu pjesmu',
    'Add or write the lyrics': 'Dodaj ili napiši tekst',
  });
  // Where a mixed playlist is (the Playing screen).
  hr.patterns.unshift([/^(\d+) of (\d+)$/, '$1 od $2']);
  hr.patterns.unshift([/^(\d+) more versions$/, 'Broj drugih verzija: $1'], [/^Remove: (.+)$/, (m, n) => 'Ukloni: ' + n], [/^Open: (.+)$/, (m, n) => 'Otvori: ' + n]);
  // The credit button's title: the credit (translated on its own), then what a click does.
  hr.patterns.unshift([/^(.+) \(other lyrics, search again\)$/, '$1 (drugi tekstovi, ponovno traženje)']);
  // "Lyrics from <source>" says it the way the lyrics view does (lang-hr-lyrics.js).
  const i = hr.patterns.findIndex(([re]) => String(re) === String(/^Lyrics from (.+)$/));
  if (i >= 0) hr.patterns[i] = [/^Lyrics from (.+)$/, 'Tekst iz $1'];
})();
