// Croatian for telnes: the welcome (welcome.js) and what empty screens say to somebody new. See i18n.js.
(() => {
  const L = (window.TELNES_LANG = window.TELNES_LANG || {});
  const hr = (L.hr = L.hr || { exact: {}, patterns: [] });
  Object.assign(hr.exact, {
    'Welcome to telnes': 'Dobrodošli u telnes',
    'Where do you listen to music? Pick one, or both.': 'Gdje slušaš glazbu? Odaberi jedno ili oboje.',
    'Nearly every song, free.': 'Gotovo svaka pjesma, besplatno.',
    'Your Spotify playlists, inside telnes. Needs Spotify Premium.': 'Tvoje Spotify playliste u telnesu. Treba ti Spotify Premium.',
    'Continue': 'Nastavi',
    'Without an account': 'Bez računa',
    'Signed in': 'Prijava je gotova',
    'With your Google account': 'S tvojim Google računom',
    'With your Spotify account': 'S tvojim Spotify računom',
    'Sign in to YouTube Music': 'Prijavi se na YouTube Music',
    'Sign in to Spotify': 'Prijavi se na Spotify',
    'You\'re signed in': 'Prijava je uspjela',
    'This happens on the service\'s own page. telnes comes back by itself.': 'Prijavljuješ se na stranici same usluge. telnes se vraća sam.',
    'Your playlists are on their way.': 'Tvoje playliste već stižu.',
    'One question from Google': 'Jedno pitanje od Googlea',
    'One question from Google first': 'Prvo jedno pitanje od Googlea',
    'Before YouTube Music opens, Google asks about cookies. Answer it once, as you like, and telnes comes back by itself.': 'Prije nego što se YouTube Music otvori, Google pita za kolačiće. Odgovori jednom, kako želiš, i telnes se vraća sam.',
    'Google asks about cookies before YouTube Music opens. Answer it once and the music is here.': 'Google pita za kolačiće prije nego što se YouTube Music otvori. Odgovori jednom i glazba je tu.',
    'Show the question': 'Pokaži pitanje',
    'What do you want to hear?': 'Što želiš slušati?',
    'Type a song you love. Its lyrics show up under Playing.': 'Upiši pjesmu koju voliš. Njezin tekst vidiš pod „Svira”.',
    'When you close the window, telnes stays by the clock and your music plays on.': 'Kad zatvoriš prozor, telnes ostaje pokraj sata i glazba svira dalje.',
    'Open my playlists': 'Otvori moje playliste',
    'Look around first': 'Prvo razgledaj',
    'Welcome': 'Dobrodošlica',
    'The first steps again: your music services, signing in and a first song.': 'Prvi koraci ponovno: tvoje glazbene usluge, prijava i prva pjesma.',
    'Show it': 'Pokaži',
    'Opens by the clock, without its window.': 'Otvara se pokraj sata, bez prozora.',
    'Sign in to YouTube Music to save songs there.': 'Prijavi se na YouTube Music da tamo spremaš pjesme.',
    'Sign in to YouTube Music first. A mixed playlist works without an account.': 'Prvo se prijavi na YouTube Music. Miješana playlista radi i bez računa.',
    // Empty screens
    'Search for a song, press it, and it plays.': 'Potraži pjesmu, klikni je i svira.',
    'Sign in to YouTube Music and yours show up here. You can also make one just in telnes.': 'Prijavi se na YouTube Music i tvoje će biti ovdje. Možeš je napraviti i samo u telnesu.',
    'Sign in to YouTube Music and the albums you saved show up here.': 'Prijavi se na YouTube Music i ovdje će biti albumi koje imaš spremljene.',
    'Sign in to YouTube Music and what you played there shows up here.': 'Prijavi se na YouTube Music i ovdje će biti ono što tamo slušaš.',
  });
  hr.patterns.push([/^Step (\d) of (\d)$/, '$1. korak od $2']);
})();
