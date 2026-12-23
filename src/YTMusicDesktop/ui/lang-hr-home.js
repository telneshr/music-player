// Croatian for telnes: Home's crate and playlist tiles (crate.js), and Customize Home (homecustom.js). See i18n.js.
(() => {
  const L = (window.TELNES_LANG = window.TELNES_LANG || {});
  const hr = (L.hr = L.hr || { exact: {}, patterns: [] });
  const many = (n, one, few, rest) => {
    n = Math.abs(Number(n)); const a = n % 10, b = n % 100;
    return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : rest;
  };

  Object.assign(hr.exact, {
    'Last song in the queue': 'Zadnja pjesma u redu',
    'Recommended': 'Preporučeno',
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
    // Customize Home (homecustom.js)
    'The covers at the top, which rows Home shows, and in what order. With a preview.': 'Omoti na vrhu, koji se retci prikazuju na početnoj i kojim redom. Uz pregled.',
    'Customize': 'Prilagodi',
    'Covers at the top': 'Omoti na vrhu',
    'Behind the song playing': 'Iza pjesme koja svira',
    'The songs that play next.': 'Pjesme koje slijede.',
    'Songs from your Home on YouTube Music.': 'Pjesme s tvoje početne na YouTube Musicu.',
    'Learns from what you play and skip. That stays on this PC.': 'Uči iz onoga što slušaš i preskačeš. To ostaje na ovom računalu.',
    'Rows under them': 'Retci ispod njih',
    'Drag a row by its dots, or use the arrows.': 'Povuci redak za točkice ili koristi strelice.',
    'Move': 'Pomakni',
    'Your Home, smaller': 'Tvoja početna, umanjena',
    'Nothing to show there yet': 'Ondje se još nema što prikazati',
    'More rows': 'Još redaka',
    'From telnes': 'Iz telnesa',
    'Songs of a playlist': 'Pjesme s playliste',
    'Songs of a Spotify playlist': 'Pjesme sa Spotify playliste',
    'From YouTube Music': 'S YouTube Musica',
    'Back to defaults': 'Vrati na zadano',
    'Bring my choices back': 'Vrati moj odabir',
    'Your choices are back': 'Tvoj odabir je vraćen',
    'Home is back to its defaults': 'Početna je opet zadana',
  });
  hr.patterns.push(
    [/^In (\d+) songs$/, (m, n) => 'Za ' + n + ' ' + many(n, 'pjesmu', 'pjesme', 'pjesama')],
    [/^Move: (.+)$/, 'Pomakni: $1'],
    [/^Move up: (.+)$/, 'Pomakni gore: $1'],
    [/^Move down: (.+)$/, 'Pomakni dolje: $1'],
    [/^Add: (.+)$/, 'Dodaj: $1'],
    [/^Added: (.+)$/, 'Dodano: $1'],
    [/^Show all: (.+)$/, 'Prikaži sve: $1'],
    [/^(.+): (\d+) of (\d+)$/, '$1: $2. od $3'],
  );
})();
