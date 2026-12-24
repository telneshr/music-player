// Croatian for telnes: "Encore 2026" (wrapped.js; its sentences are in WrappedSay, wrappedcount.js). See i18n.js.
(() => {
  const L = (window.TELNES_LANG = window.TELNES_LANG || {});
  const hr = (L.hr = L.hr || { exact: {}, patterns: [] });
  // Numbers come as they're written ("1.204"). 1 (also 21, 31 ...), 2-4 (not 12-14), and the rest.
  const many = (n, one, few, rest) => {
    n = Number(String(n).replace(/\D/g, '')); const a = n % 10, b = n % 100;
    return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : rest;
  };
  const N = '([\\d.,\\s]*\\d)';
  const with_ = (re, to) => hr.patterns.push([new RegExp('^' + re.replace(/#/g, N) + '$'), to]);
  const songs = (n) => many(n, 'pjesma', 'pjesme', 'pjesama'), plays = (n) => many(n, 'slušanje', 'slušanja', 'slušanja'), days = (n) => many(n, 'dan', 'dana', 'dana');
  const time = (t) => (t === 'under a minute' ? 'manje od minute' : t);

  Object.assign(hr.exact, {
    'The concert is over, and you get one more round: the songs that made your year.': 'Koncert je gotov, a ti dobivaš bis: pjesme koje su ti obilježile godinu.',
    'One more round': 'Još jednom',
    'The song of your year.': 'Pjesma tvoje godine.',
    'Show me': 'Pokaži mi',
    'Start again': 'Ispočetka',
    'Leave full screen': 'Izađi iz cijelog zaslona',
    'Previous page': 'Prethodna stranica',
    'Next page': 'Sljedeća stranica',
    'Save picture': 'Spremi sliku',
    'YouTube Music and Spotify together.': 'YouTube Music i Spotify zajedno.',
    'YouTube Music and Spotify together': 'YouTube Music i Spotify zajedno',
    '1 hour': '1 sat',
    'of music': 'glazbe',
    'Each dot is a day. The bigger it is, the more you played.': 'Svaka točka je dan. Što je veća, to je više glazbe sviralo.',
    'Each dot is a week. The bigger it is, the more you played.': 'Svaka točka je tjedan. Što je veća, to je više glazbe sviralo.',
    'Your most played song': 'Tvoja najslušanija pjesma',
    'You played it on one day.': 'Svirala je jednog dana.',
    'Your top artists': 'Tvoji najslušaniji izvođači',
    'Played in telnes for the first time.': 'Prvi put svirane u telnesu.',
    'One new artist is among them.': 'Među njima je jedan novi izvođač.',
    'The first two weeks of counting are left out: every song was new then.': 'Prva dva tjedna brojanja nisu uračunata: tada je svaka pjesma bila nova.',
    'Your find of the year': 'Tvoje otkriće godine',
    'Every single day': 'Baš svaki dan',
    'Where it played': 'Gdje je sviralo',
    'Each dot is one of every hundred minutes.': 'Svaka točka je jedna od svakih sto minuta.',
    'One song you played on both.': 'Jedna pjesma svirala je na oba servisa.',
    'No song was played on both.': 'Nijedna pjesma nije svirala na oba servisa.',
    'That much of your music was by one artist.': 'Toliko je tvoje glazbe od jednog izvođača.',
    'Save it as a picture, to keep or to send to someone. telnes doesn\'t send it anywhere.': 'Spremi je kao sliku, za sebe ili da je nekome pošalješ. telnes je nikamo ne šalje.',
    'The picture couldn\'t be saved. Try another folder.': 'Slika se nije mogla spremiti. Pokušaj u drugoj mapi.',
    'There isn\'t enough to show yet. Play some more music first.': 'Još nema dovoljno za prikaz. Najprije poslušaj još glazbe.',
    'Your year in music, one more time.': 'Tvoja godina u glazbi, još jednom.',
    'Don\'t show this on Home': 'Ne prikazuj ovo na početnoj',
    'It stays off Home now. You find it on the Stats page.': 'Više se ne prikazuje na početnoj. Pronaći ćeš je na stranici Statistika.',
    'Encore on Home': 'Encore na početnoj',
    'In December and January, a line on Home opens your year in music. It\'s always on the Stats page.': 'U prosincu i siječnju redak na početnoj otvara tvoju godinu u glazbi. Uvijek je na stranici Statistika.',
  });

  with_('Your (\\d{4}) on one page', 'Tvoja $1. na jednoj stranici');
  with_('Counted by telnes on (.+)\\.', (m, d) => `Brojao telnes ${d}`.replace(/\.?$/, '.'));
  with_('Counted by telnes from (.+) to (.+)\\.', (m, a, b) => `Brojao telnes od ${a} do ${b}.`);
  with_('# hours', (m, n) => `${n} ${many(n, 'sat', 'sata', 'sati')}`);
  with_('# plays? of # (?:different songs|song)\\.', (m, p, n) => `${p} ${plays(p)}, ${n} ${many(n, 'različita pjesma', 'različite pjesme', 'različitih pjesama')}.`);
  with_('On a day with music, that\'s about (.+)\\.', (m, t) => `Na dan s glazbom to je oko ${time(t)}.`);
  with_('Your biggest day was (.+), with (.+)\\.', (m, d, t) => `Najviše glazbe: ${d}, ${time(t)}.`);
  with_('# plays?, (.+)', (m, n, t) => `${n} ${plays(n)}, ${time(t)}`);
  with_('# plays?', (m, n) => `${n} ${plays(n)}`);
  with_('You played it on # different days\\.', (m, n) => `Svirala je ${n} ${many(n, 'različiti dan', 'različita dana', 'različitih dana')}.`);
  with_('Out of # artists, by the time you listened to them\\.', (m, n) => `Od ${n} ${many(n, 'izvođača', 'izvođača', 'izvođača')}, po vremenu slušanja.`);
  with_('# new songs?', (m, n) => `${n} ${many(n, 'nova pjesma', 'nove pjesme', 'novih pjesama')}`);
  with_('# new artists are among them\\.', (m, n) => `Među njima ${many(n, 'je', 'su', 'je')} ${n} ${many(n, 'novi izvođač', 'nova izvođača', 'novih izvođača')}.`);
  with_('First played on (.+)\\. # plays? since\\.', (m, d, n) => `Prvi put svirala ${d}. Od tada ${n} ${plays(n)}.`.replace(/\.\. /, '. '));
  with_('(\\S+) is your day', '$1 je tvoj dan');
  with_('(.+) of music on average\\. (\\S+) is the quietest, with (.+)\\.', (m, a, d, b) => `Prosječno ${time(a)} glazbe. Najtiši dan je ${d.toLowerCase()}: ${time(b)}.`);
  with_('# days in a row', (m, n) => `${n} ${days(n)} zaredom`);
  with_('At least one song a day, from (.+) to (.+)\\.', (m, a, b) => `Barem jedna pjesma na dan, od ${a} do ${b}.`);
  with_('You played music on # of # days\\.', (m, n, of) => `Glazba je svirala ${n} od ${of} ${many(of, 'dana', 'dana', 'dana')}.`);
  with_('# songs you played on both\\.', (m, n) => `${n} ${songs(n)} ${many(n, 'svirala je', 'svirale su', 'sviralo je')} na oba servisa.`);
  with_('The first song from (Spotify|YouTube Music) was on (.+)\\.', (m, s, d) => `Prva pjesma sa ${s === 'Spotify' ? 'Spotifyja' : 'YouTube Musica'}: ${d}.`.replace('sa YouTube', 's YouTube').replace(/\.\.$/, '.'));
  with_('# times in one day', (m, n) => `${n} puta u jednom danu`);
  with_('That\'s how often you played this on (.+)\\.', (m, d) => `Toliko je puta ova pjesma svirala istog dana: ${d}.`.replace(/\.\.$/, '.'));
  with_('Gone for # days, then back', (m, n) => `Nije je bilo ${n} ${days(n)}, pa se vratila`);
  with_('You played this on (.+), and not again until (.+)\\.', (m, a, b) => `Svirala je ${a}, a onda tek ${b}.`.replace(/\.\.$/, '.'));
  with_('There on # days', (m, n) => `Svirala ${n} ${days(n)}`);
  with_('No other song came back on so many of your # days with music\\.', (m, n) => `Od ${n} ${many(n, 'dana', 'dana', 'dana')} s glazbom, nijedna druga pjesma nije svirala u toliko njih.`);
  with_('# songs, once each', (m, n) => `${n} ${songs(n)}, svaka jednom`);
  with_('Played one time and not again, out of #\\.', (m, n) => `Svirale su jednom i nikad više, od ukupno ${n}.`);
  with_('# of every 100 minutes', (m, n) => `${n} od svakih 100 minuta`);
  with_('# songs?', (m, n) => `${n} ${songs(n)}`);
  with_('# artists?', (m, n) => `${n} ${many(n, 'izvođač', 'izvođača', 'izvođača')}`);
  // (Over a dot: a date and what happened then. Dates come in Croatian already.)
  with_('(\\d.*): #( new)? (plays|play|songs|song)', (m, d, n, fresh, what) => `${d}: ${n} ${/^play/.test(what) ? plays(n) : many(n, 'nova pjesma', 'nove pjesme', 'novih pjesama')}`);
  with_('(.*\\d.*): under a minute', '$1: manje od minute');
  with_('Page (\\d+) of (\\d+)', 'Stranica $1 od $2');
  with_('Picture saved as (.+)', 'Slika je spremljena kao $1');
})();
