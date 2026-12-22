// Croatian for telnes: Home's crate and playlist tiles (crate.js). See i18n.js.
(() => {
  const L = (window.TELNES_LANG = window.TELNES_LANG || {});
  const hr = (L.hr = L.hr || { exact: {}, patterns: [] });
  const many = (n, one, few, rest) => {
    n = Math.abs(Number(n)); const a = n % 10, b = n % 100;
    return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : rest;
  };

  Object.assign(hr.exact, {
    'Last song in the queue': 'Zadnja pjesma u redu',
    'Or pick a record': 'Ili odaberi ploču',
    'Or start anywhere': 'Ili kreni bilo gdje',
    'Pick a record': 'Odaberi ploču',
    'Recommended': 'Preporučeno',
    'Recommendations': 'Preporuke',
    'Played lately': 'Nedavno slušano',
    'From the same playlist': 'S iste playliste',
    'Nothing played yet': 'Još ništa nije svirano',
    'Songs you play stand here like records.': 'Pjesme koje slušaš stajat će ovdje kao ploče.',
    'Find a song': 'Pronađi pjesmu',
    'Playing from here': 'Svira odavde',
    'Show all': 'Prikaži sve',
    'Show fewer': 'Prikaži manje',
    'No playlists here': 'Ovdje nema playlista',
    'No playlists yet': 'Još nema playlista',
    'You\'re offline. Your playlists show up when you\'re back.': 'Nisi na internetu. Tvoje playliste pojavit će se kad se vratiš.',
    'Sign in to YouTube Music to see your playlists here.': 'Prijavi se na YouTube Music da ovdje vidiš svoje playliste.',
    'Open the YouTube Music page': 'Otvori stranicu YouTube Musica',
    'Playlists you make or follow show up here.': 'Ovdje će biti playliste koje napraviš ili pratiš.',
    'Open Playlists': 'Otvori playliste',
    'Couldn\'t load your playlists': 'Playliste se nisu učitale',
    'YouTube Music didn\'t answer.': 'YouTube Music nije odgovorio.',
    'Not played lately': 'Dugo nije svirano',
    'Songs you played often, but not in the last three weeks.': 'Pjesme koje si često slušao, ali ne u zadnja tri tjedna.',
    'Your playlists, mixed playlists and Spotify playlists, as tiles.': 'Tvoje, miješane i Spotify playliste, kao pločice.',
  });
  hr.patterns.push([/^In (\d+) songs$/, (m, n) => 'Za ' + n + ' ' + many(n, 'pjesmu', 'pjesme', 'pjesama')]);
})();
