// Croatian for linking and copying a playlist (plreview.js, pllink.js). See i18n.js.
(() => {
  const L = (window.TELNES_LANG = window.TELNES_LANG || {});
  const hr = (L.hr = L.hr || { exact: {}, patterns: [] });
  const plural = (n, one, few, many) => { const a = n % 10, b = n % 100; return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many; };
  const count = (n, one, few, many) => n + ' ' + plural(Number(n), one, few, many);
  const songs = (n) => count(n, 'pjesma', 'pjesme', 'pjesama');
  Object.assign(hr.exact, {
    // ---- the two ways ----
    'With telnes': 'S telnesom',
    'With Tune My Music': 'S Tune My Musicom',
    'Everything stays in telnes, and you check the songs it isn’t sure about.': 'Sve ostaje u telnesu, a ti provjeriš pjesme za koje nije siguran.',
    'Long lists take longer this way.': 'Za duge popise ovako treba više vremena.',
    'Usually quicker for long lists, and free for up to 500 songs.': 'Za duge popise obično je brži, a do 500 pjesama je besplatan.',
    'It’s another company’s website, and you sign in to both services there.': 'To je web-stranica druge tvrtke i tamo se prijavljuješ na obje usluge.',
    'Use telnes': 'Koristi telnes',
    'Use Tune My Music': 'Koristi Tune My Music',
    // ---- before going to Tune My Music ----
    'Go to Tune My Music?': 'Otvoriti Tune My Music?',
    'It opens in your browser.': 'Otvara se u tvom pregledniku.',
    'You sign in to Spotify and YouTube Music there.': 'Tamo se prijaviš na Spotify i YouTube Music.',
    'It can pick a wrong version now and then, so look through the songs afterwards.': 'Ponekad uzme krivu verziju, pa poslije prođi kroz pjesme.',
    'When it’s done, open the new playlist in telnes and press “Link with Spotify” to keep both in step.': 'Kad završi, otvori novu playlistu u telnesu i pritisni „Poveži sa Spotifyjem” da obje ostanu usklađene.',
    'When it’s done, press “Link with Spotify” here again and pick the new playlist.': 'Kad završi, ovdje opet pritisni „Poveži sa Spotifyjem” i odaberi novu playlistu.',
    'Open Tune My Music': 'Otvori Tune My Music',
    // ---- while telnes works ----
    'Looking for the songs on Spotify': 'Tražim pjesme na Spotifyju',
    'Looking for the songs on YouTube Music': 'Tražim pjesme na YouTube Musicu',
    'Adding to Spotify': 'Dodajem na Spotify',
    'Adding to YouTube Music': 'Dodajem na YouTube Music',
    'Taking away from Spotify': 'Uklanjam sa Spotifyja',
    'Taking away from YouTube Music': 'Uklanjam s YouTube Musica',
    'Putting back on Spotify': 'Vraćam na Spotify',
    'Putting back on YouTube Music': 'Vraćam na YouTube Music',
    'What’s found is kept: you can close this and go on later.': 'Ono što je pronađeno ostaje spremljeno: možeš zatvoriti i nastaviti kasnije.',
    'You can close this window: telnes goes on.': 'Možeš zatvoriti ovaj prozor: telnes nastavlja.',
    // ---- the review ----
    'Nothing to add': 'Nema se što dodati',
    'Nothing left to look at.': 'Sve je pregledano.',
    '1 song is in both already.': 'Već na obje playliste: 1 pjesma.',
    'Your Spotify playlist isn’t changed.': 'Tvoja Spotify playlista se ne mijenja.',
    'Needs a look': 'Pogledaj još',
    'Not found': 'Nije pronađeno',
    'These stay where they are; nothing is taken away for that.': 'Ostaju gdje jesu; zbog toga se ništa ne uklanja.',
    'To take away': 'Za uklanjanje',
    'Untick a song to keep it.': 'Makni kvačicu s pjesme koju želiš zadržati.',
    'From Spotify': 'Sa Spotifyja',
    'From YouTube Music': 'S YouTube Musica',
    'Use this': 'Uzmi ovu',
    'Skip': 'Preskoči',
    'Same song': 'Ista pjesma',
    'Not the same': 'Nije ista',
    'Change': 'Promijeni',
    'Chosen': 'Odabrano',
    'Skipped': 'Preskočeno',
    'Other finds': 'Ostali nalazi',
    'Close search': 'Zatvori pretragu',
    'Look again for these': 'Potraži ih ponovno',
    'Already goes with another song': 'Već ide uz drugu pjesmu',
    'Chosen for another song': 'Odabrana za drugu pjesmu',
    'Song and artist': 'Pjesma i izvođač',
    'Searching…': 'Tražim…',
    'That search didn’t go through. Try again in a moment.': 'Pretraga nije prošla. Pokušaj ponovno za trenutak.',
    'Nothing found. Try fewer words.': 'Ništa nije pronađeno. Probaj s manje riječi.',
    '1 result': '1 rezultat',
    'Its length isn’t known, so it can’t be compared.': 'Ne zna se koliko traje, pa se duljina ne može usporediti.',
    'The length is a little different.': 'Duljina je malo drukčija.',
    'One of them names another guest.': 'Jedna od njih navodi drugog gosta.',
    'By someone else, but it names the artist.': 'Objavio ju je netko drugi, ali se spominje izvođač.',
    'Check that the channel is the artist’s.': 'Provjeri je li kanal izvođačev.',
    'Found only as a video. Check that the channel is the artist’s.': 'Pronađeno samo kao video. Provjeri je li kanal izvođačev.',
    'Maybe another version of it.': 'Možda je druga verzija.',
    'The name is written differently.': 'Naziv je napisan drukčije.',
    'telnes isn’t sure it’s the same song.': 'telnes nije siguran da je to ista pjesma.',
  });
  const left = (t) => t.replace(/(\d+) needs? a look/, (m, n) => n + ' treba pogledati')
    .replace(/(\d+) (?:wasn’t|weren’t) found/, (m, n) => count(n, 'nije pronađena', 'nisu pronađene', 'nije pronađeno'));
  const time = (t) => ({ 'A few seconds': 'Nekoliko sekundi', 'About a minute': 'Oko minute' }[t]
    || t.replace(/^About (\d+) seconds$/, (m, n) => 'Oko ' + count(n, 'sekunde', 'sekunde', 'sekundi')).replace(/^About (\d+) minutes$/, (m, n) => 'Oko ' + count(n, 'minute', 'minute', 'minuta')));
  const TIME = '(A few seconds|About a minute|About \\d+ (?:seconds|minutes))';
  // (First of all: older patterns know some of these shapes too. Song names are put back as they are.)
  hr.patterns.unshift(
    [new RegExp('^' + TIME + ' for these (\\d+) songs$'), (m, t, n) => time(t) + ' za ' + count(n, 'pjesmu', 'pjesme', 'pjesama')],
    [new RegExp('^' + TIME + ' for this song$'), (m, t) => time(t) + ' za ovu pjesmu'],
    [/^(A few seconds|About a minute|About \d+ (?:seconds|minutes))$/, (m) => time(m)],
    [/^This list has (\d+) songs\.$/, (m, n) => 'Ovaj popis ima ' + count(n, 'pjesmu', 'pjesme', 'pjesama') + '.'],
    [/^(\d+) of (\d+)$/, '$1 od $2'],
    [/^(\d+)% done$/, 'Gotovo $1 %'],
    [/^(\d+) of (\d+) are ready$/, (m, a, b) => 'Spremno: ' + a + ' od ' + b],
    [/^\d+ (?:needs? a look|wasn’t found|weren’t found)(?:, \d+ (?:wasn’t|weren’t) found)?\.$/, (m) => left(m)],
    [/^“(.+)” on YouTube Music and “(.+)” on Spotify\.$/, '„$1” na YouTube Musicu i „$2” na Spotifyju.'],
    [/^(\d+) songs are in both already\.$/, (m, n) => 'Već na obje playliste: ' + songs(n) + '.'],
    [/^1 song couldn’t be looked up this time; it will be next time\.$/, '1 pjesmu ovaj put nije bilo moguće potražiti; bit će sljedeći put.'],
    [/^(\d+) songs couldn’t be looked up this time; they will be next time\.$/, (m, n) => count(n, 'pjesmu', 'pjesme', 'pjesama') + ' ovaj put nije bilo moguće potražiti; bit će sljedeći put.'],
    [/^(\d+) or more songs went from one side at once, so these start unticked\. Tick the ones to take away on the other side too\.$/, '$1 ili više pjesama nestalo je odjednom s jedne strane, pa ove nisu označene. Označi one koje treba ukloniti i s druge strane.'],
    [/^It’s (\d+) seconds (longer|shorter)\.$/, (m, n, how) => (how === 'longer' ? 'Dulja je za ' : 'Kraća je za ') + n + ' s.'],
    [/^It’s (\d+:\d\d) longer: maybe the album version\.$/, 'Dulja je za $1: možda je verzija s albuma.'],
    [/^It’s (\d+:\d\d) shorter: maybe the radio edit\.$/, 'Kraća je za $1: možda je radijska verzija.'],
    [/^(Show|Hide) the ready song$/, (m, v) => (v === 'Show' ? 'Prikaži' : 'Sakrij') + ' spremnu pjesmu'],
    [/^(Show|Hide) the (\d+) ready songs$/, (m, v, n) => (v === 'Show' ? 'Prikaži' : 'Sakrij') + ' spremne pjesme (' + n + ')'],
    [/^(\d+) results$/, (m, n) => count(n, 'rezultat', 'rezultata', 'rezultata')],
    [/^Use this: ([\s\S]+)$/, (m, s) => 'Uzmi ovu: ' + s],
    [/^Skip: ([\s\S]+)$/, (m, s) => 'Preskoči: ' + s],
    [/^Same song: ([\s\S]+)$/, (m, s) => 'Ista pjesma: ' + s],
    [/^Not the same: ([\s\S]+)$/, (m, s) => 'Nije ista: ' + s],
    [/^Change: ([\s\S]+)$/, (m, s) => 'Promijeni: ' + s],
    [/^Search: ([\s\S]+)$/, (m, s) => 'Pretraži: ' + s],
    [/^Close search: ([\s\S]+)$/, (m, s) => 'Zatvori pretragu: ' + s],
    [/^Search for ([\s\S]+)$/, (m, s) => 'Potraži ' + s],
    [/^Other finds: ([\s\S]+)$/, (m, s) => 'Ostali nalazi: ' + s],
    [/^Take away: ([\s\S]+)$/, (m, s) => 'Ukloni: ' + s],
    [/^Include: ([\s\S]+)$/, (m, s) => 'Uključi: ' + s],
    // (pllink.js's last line can say how many were only linked.)
    [/^Synced: ((?:\d+ (?:added|taken away), )*\d+ linked)\.$/, (m, s) => 'Usklađeno: ' + s.replace(/(\d+) added/, (x, n) => count(n, 'dodana', 'dodane', 'dodanih')).replace(/(\d+) taken away/, (x, n) => count(n, 'uklonjena', 'uklonjene', 'uklonjenih')).replace(/(\d+) linked/, (x, n) => count(n, 'povezana', 'povezane', 'povezanih')) + '.'],
  );
})();
