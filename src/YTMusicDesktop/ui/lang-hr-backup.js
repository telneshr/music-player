// Croatian for telnes: Settings › Backup and the window that restores one (backup.js). See i18n.js.
(() => {
  const L = (window.TELNES_LANG = window.TELNES_LANG || {});
  const hr = (L.hr = L.hr || { exact: {}, patterns: [] });

  Object.assign(hr.exact, {
    'Backup': 'Sigurnosna kopija',
    'Save a backup': 'Spremi sigurnosnu kopiju',
    'One file with what you made in telnes: lyrics and timings, scores, mixed playlists, playlist links and covers, stats and settings. Keep it on a USB stick or another disk.':
      'Jedna datoteka sa svime tvojim u telnesu: tekstovi i sinkronizacije, ocjene, miješane playliste, veze i naslovnice playlista, statistika i postavke. Čuvaj je na USB sticku ili drugom disku.',
    'Save a backup…': 'Spremi kopiju…',
    'Restore from a backup': 'Vrati iz kopije',
    'For a new PC, or when something was lost. You see what’s in the backup before anything changes.': 'Za novo računalo ili ako se nešto izgubilo. Prije bilo kakve promjene vidiš što je u kopiji.',
    'Restore from a backup…': 'Vrati iz kopije…',
    'Copies telnes makes itself': 'Kopije koje telnes sam radi',
    'Once a week, on this PC. The last 5 stay. If the PC itself is lost they are too, so save one elsewhere now and then.':
      'Jednom tjedno, na ovom računalu. Čuva se zadnjih 5. Ako izgubiš računalo, izgubit ćeš i njih, zato povremeno spremi kopiju i negdje drugdje.',
    'A backup never holds your sign-ins, API keys or other passwords, so you enter those again on a new PC. It does hold your listening stats, the lyrics you added, the songs you sent to LRCLIB and the names of games telnes noticed, so don’t share it. telnes never uploads it.':
      'U kopiji nikada nema tvojih prijava, API ključeva ni drugih lozinki, pa ih na novom računalu unosiš ponovno. U njoj su tvoja statistika slušanja, dodani tekstovi, pjesme poslane na LRCLIB i imena igara koje je telnes primijetio, zato je ne dijeli. telnes je nikada nikamo ne šalje.',
    'No copy yet. The first one is made soon.': 'Još nema kopije. Prva će uskoro biti napravljena.',
    'The last copy couldn’t be saved. The disk may be full.': 'Zadnju kopiju nije bilo moguće spremiti. Možda je disk pun.',
    'Backup saved': 'Kopija je spremljena',
    'Backup restored': 'Kopija je vraćena',

    'Choose a backup. You see what’s in it before anything changes.': 'Odaberi kopiju. Prije bilo kakve promjene vidiš što je u njoj.',
    'Kept on this PC': 'Na ovom računalu',
    'Weekly copy': 'Tjedna kopija', 'Before a restore': 'Prije vraćanja', 'Can’t be read': 'Ne može se pročitati',
    'Choose a file…': 'Odaberi datoteku…', 'Choose another': 'Odaberi drugu',
    'Reading the backup…': 'Čitam kopiju…', 'Restoring…': 'Vraćam…',
    'Not right now': 'Ne u ovom trenutku',
    'A playlist is still being copied or linked. Finish that first, then restore.': 'Još se kopira ili povezuje jedna playlista. Prvo dovrši to pa vrati kopiju.',
    'This file can’t be used': 'Ova se datoteka ne može koristiti',
    'Nothing was restored': 'Ništa nije vraćeno', 'The restore failed': 'Vraćanje nije uspjelo',
    'Restore this backup?': 'Vratiti ovu kopiju?', 'Restore': 'Vrati',
    'What’s in this backup': 'Što je u ovoj kopiji', 'What changes': 'Što se mijenja', 'Only small details.': 'Samo sitnice.',
    'How to restore': 'Kako vratiti',
    'Add what’s missing': 'Dodaj što nedostaje',
    'What you have here stays. The backup adds what’s missing, and lyrics timings that are newer or marked as right.':
      'Sve što imaš ovdje ostaje. Iz kopije dolazi što nedostaje te sinkronizacije koje su novije ili označene kao točne.',
    'Go back to how it was': 'Vrati kako je bilo',
    'Lyrics, playlists, stats and settings become what they were then. What you made since then goes.':
      'Tekstovi, playliste, statistika i postavke bit će kao tada. Sve novije od toga nestaje.',
    'Everything in this backup is already here.': 'Sve iz ove kopije već je ovdje.',
    'Everything is already as it was in this backup.': 'Sve je već isto kao u ovoj kopiji.',
    'Songs whose timing you marked as right here stay as they are.': 'Pjesme čija je sinkronizacija ovdje označena kao točna ostaju kakve jesu.',
    'Where you marked a timing as right in the backup, it shows instead of the lyrics you chose here.': 'Gdje je u kopiji sinkronizacija označena kao točna, prikazuje se ona umjesto teksta koji je odabran ovdje.',
    'telnes first saves a copy of how things are now, then its window reloads. The music keeps playing.': 'telnes prvo sprema kopiju sadašnjeg stanja, a zatim ponovno učitava svoj prozor. Glazba svira dalje.',
    'The mixed playlist that’s playing stops after this song.': 'Miješana playlista koja svira staje nakon ove pjesme.',
    'Some of this backup can’t be read and is left out.': 'Dio ove kopije ne može se pročitati i bit će izostavljen.',
    'There isn’t enough room in telnes for everything in this backup.': 'U telnesu nema dovoljno mjesta za sve iz ove kopije.',

    // what's in it, and what changes
    'Songs with lyrics timing': 'Pjesme sa sinkronizacijom teksta', 'Timing you marked as right': 'Sinkronizacije označene kao točne', 'Songs with lyrics you added': 'Pjesme s tvojim tekstom',
    'Songs you scored': 'Ocijenjene pjesme', 'Songs with singers or music marked': 'Pjesme s označenim pjevačima ili glazbom', 'Translations of lyrics': 'Prijevodi tekstova',
    'Mixed playlists': 'Miješane playliste', 'Playlist links with Spotify': 'Veze playlista sa Spotifyjem', 'Playlist covers': 'Naslovnice playlista',
    'Songs in your stats': 'Pjesme u statistici', 'Stats since': 'Statistika od',
    'Lyrics and timings added': 'Dodani tekstovi i sinkronizacije', 'Lyrics and timings replaced': 'Zamijenjeni tekstovi i sinkronizacije', 'Scores and notes': 'Ocjene i bilješke',
    'Marks and choices for songs': 'Oznake i odabiri za pjesme', 'Mixed playlists added': 'Dodane miješane playliste', 'Songs added to mixed playlists': 'Pjesme dodane u miješane playliste',
    'Days of stats': 'Dani statistike', 'Lyrics sent to LRCLIB': 'Tekstovi poslani na LRCLIB', 'Taken away': 'Uklanja se',

    // what went wrong
    'This isn’t a telnes backup. Choose a file whose name ends with “.telnes-backup”.': 'Ovo nije telnesova kopija. Odaberi datoteku čiji naziv završava na „.telnes-backup“.',
    'This backup was made by a newer telnes. Update telnes, then try again.': 'Ovu je kopiju napravio noviji telnes. Ažuriraj telnes pa pokušaj ponovno.',
    'This backup is damaged, or was never saved to the end. Try another one.': 'Ova je kopija oštećena ili nije do kraja spremljena. Pokušaj s drugom.',
    'telnes couldn’t open this file. If it’s on a USB stick, check that it’s plugged in.': 'telnes nije mogao otvoriti ovu datoteku. Ako je na USB sticku, provjeri je li uključen.',
    'There isn’t enough room in telnes for everything in this backup. Everything is as it was.': 'U telnesu nema dovoljno mjesta za sve iz ove kopije. Sve je ostalo kako je bilo.',
    'telnes first saves a copy of how things are now, and that didn’t work. The disk may be full. Everything is as it was.':
      'telnes prvo sprema kopiju sadašnjeg stanja, a to nije uspjelo. Možda je disk pun. Sve je ostalo kako je bilo.',
    'telnes first saves a copy of how things are now, and that didn’t work. Everything is as it was.': 'telnes prvo sprema kopiju sadašnjeg stanja, a to nije uspjelo. Sve je ostalo kako je bilo.',
    'A file telnes needs for this is in use by another program. Try again in a minute. Everything is as it was.': 'Drugi program upravo koristi datoteku koja telnesu treba za ovo. Pokušaj ponovno za minutu. Sve je ostalo kako je bilo.',
    'telnes was closed in the middle of a restore, so it was undone. Everything is as it was before.': 'telnes je zatvoren usred vraćanja pa je ono poništeno. Sve je kako je bilo prije.',
    'The restore failed, and not everything could be put back. Restore the newest copy called “Before a restore”, and choose “Go back to how it was”.':
      'Vraćanje nije uspjelo i nije se sve moglo vratiti na staro. Vrati najnoviju kopiju s oznakom „Prije vraćanja“ i odaberi „Vrati kako je bilo“.',
    'The restore didn’t work. Everything is as it was.': 'Vraćanje nije uspjelo. Sve je ostalo kako je bilo.',
    'The backup couldn’t be saved there. Check that there’s room, or choose another folder.': 'Kopiju nije bilo moguće spremiti tamo. Provjeri ima li mjesta ili odaberi drugu mapu.',
    'The backup wasn’t saved: it would have held one of your keys.': 'Kopija nije spremljena: sadržavala bi jedan od tvojih ključeva.',
  });
  hr.patterns.unshift(
    [/^Last copy: (.+)$/, 'Zadnja kopija: $1'],
    [/^Made on (.+)$/, 'Napravljena $1'],
  );
})();
