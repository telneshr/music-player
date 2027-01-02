// Croatian for telnes: the lyrics view (lyrics\src\view.ts and the rest). See i18n.js.
(() => {
  const L = (window.TELNES_LANG = window.TELNES_LANG || {});
  const hr = (L.hr = L.hr || { exact: {}, patterns: [] });

  // Croatian plural: 1 / 2-4 / 5+ (11-14 take the 5+ form).
  const pl = (n, one, few, many) => {
    n = Number(n);
    const m10 = n % 10, m100 = n % 100;
    return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
  };
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // Sources and how an answer is timed (they come in one piece such as "LRCLIB · timed by word · 3:21").
  const SRC = {
    'Your lyrics': 'Tvoj tekst', 'Your timing': 'Tvoja sinkronizacija', 'The AI’s words': 'Tekst koji je napisao AI',
    'Automatic': 'Automatski', 'LRCLIB': 'LRCLIB', 'Better Lyrics': 'Better Lyrics', 'Unison': 'Unison', 'lrc.red': 'lrc.red', 'AMLL TTML DB': 'AMLL TTML DB',
  };
  const DET = {
    'timed by word': 'sinkronizirano po riječima',
    'timed by line': 'sinkronizirano po retcima',
    'timed by syllable': 'sinkronizirano po slogovima',
    'timing fitted from another version': 'sinkronizacija prilagođena iz druge verzije',
    'instrumental': 'instrumentalno',
    'not timed': 'nije sinkronizirano',
    'partly timed by word': 'djelomično sinkronizirano po riječima',
    'few votes so far': 'za sada malo glasova',
    'another upload': 'drugo učitavanje',
    'same upload': 'isto učitavanje',
    'none found': 'ništa nije pronađeno',
  };
  const MAP = Object.assign({}, SRC, DET);
  // Lyrics combined from two sources are named by both ("AMLL TTML DB + Better Lyrics").
  const part = (p) => {
    if (Object.prototype.hasOwnProperty.call(MAP, p)) return MAP[p];
    const own = /^from (.+)$/.exec(p);
    if (own) return 'iz ' + own[1];
    const m = /^(.+?), (.+)$/.exec(p);
    return m && MAP[m[1]] && MAP[m[2]] ? MAP[m[1]] + ', ' + MAP[m[2]] : p;
  };
  const joined = (s) => s.split(' · ').map(part).join(' · ');
  const ONE = '(?:' + Object.keys(SRC).map(esc).join('|') + ')';
  const SRCS = ONE + '(?: \\+ ' + ONE + ')?';
  const DETS = Object.keys(DET).filter((k) => k !== 'none found').map(esc).join('|') + '|from ' + SRCS;
  const DETAIL = '(?:(?:' + DETS + ')(?: · (?:' + DETS + '))*|(?:' + SRCS + '), (?:' + DETS + ')|none found)';

  // The source credit, as one string (title and aria-label of its button, the menu's heading).
  const credit = (s) => s
    .replace(/^Lyrics from /, 'Tekst iz ')
    .replace(/^Words written by AI · a test, may be wrong/, 'Riječi je napisao AI · test, može biti pogrešno')
    .replace(/^Timed by AI and you/, 'Sinkronizacija: AI i ti')
    .replace(/^Timed by AI/, 'Sinkronizacija: AI')
    .replace(/^Timed by you/, 'Sinkronizacija: ti')
    .replace(/^Your lyrics/, 'Tvoj tekst')
    .replace(' · words timed by AI', ' · riječi sinkronizirao AI')
    .replace(' · kept on this PC', ' · spremljeno na ovom računalu')
    .replace(' · words from ', ' · riječi s ')
    .replace(', changed by you', ', s tvojim izmjenama')
    .replace(', timed by AI and you', ', sinkronizacija: AI i ti')
    .replace(', timed by AI', ', sinkronizacija: AI')
    .replaceAll(' · submitted by ', ' · dodao korisnik ')
    .replaceAll(' · timed by ', ' · sinkronizirao korisnik ')
    .replace(/ up to (\d+:\d\d)(?= · )/, ' do $1')
    .replace(' · then from ', ' · zatim iz ')
    .replace(/ · your pick(?= · | \(|$)/, ' · tvoj odabir')
    .replace(/Translated by ([^ ]+)/, 'Preveo $1')
    .replace(/Translation from (.+?)(?=, the rest by| \(|$)/, 'Prijevod iz $1')
    .replace(', the rest by ', ', ostalo ')
    .replace(/ \(other lyrics, search again\)$/, ' (drugi tekstovi, ponovno traženje)');

  // Where a time marked before came from (the end of some of the timing problems).
  const whose = (s) => (s === ', the AI’s time' ? ', vrijeme je odredio AI' : s === ', marked before' ? ', označeno ranije' : '');
  const T = '(\\d+:\\d\\d\\.\\d\\d)', W = '((?:, the AI’s time|, marked before)?)';

  Object.assign(hr.exact, DET, SRC, {
    // ---- the song, the buttons beside the lyrics, the status line
    'Nothing playing': 'Ništa ne svira',
    'Finding lyrics…': 'Tražim tekst…',
    'Lyrics reported · hidden for this play': 'Tekst je prijavljen · skriven za ovo puštanje',
    'No lyrics on LRCLIB, Unison, Better Lyrics, lrc.red or AMLL': 'Nema teksta na izvorima LRCLIB, Unison, Better Lyrics, lrc.red ni AMLL',
    'Instrumental': 'Instrumentalna pjesma',
    'Your lyrics · not timed yet': 'Tvoj tekst · još nije sinkroniziran',
    'Unsynced lyrics': 'Nesinkronizirani tekst',
    'Waiting for LRCLIB…': 'Čekam LRCLIB…',
    'Written by AI, may be wrong': 'Napisao AI, može biti pogrešno',
    'Words written by AI': 'Riječi je napisao AI',
    '· a test, may be wrong': '· test, može biti pogrešno',
    'Your lyrics · words timed by AI': 'Tvoj tekst · riječi sinkronizirao AI',
    'Timing fitted from another version': 'Sinkronizacija prilagođena iz druge verzije',
    'Lyrics from a longer version': 'Tekst iz duže verzije',
    'Lyrics from another version · moved to fit': 'Tekst iz druge verzije · pomaknut da stane',
    'Lyrics from another version · timing may differ': 'Tekst iz druge verzije · sinkronizacija se može razlikovati',
    'Not timed on LRCLIB': 'Nije sinkronizirano na LRCLIB-u',
    'Write the words with AI (test)': 'Napiši tekst uz AI (test)',
    'Play the whole song: the AI writes down what it hears, and times it': 'Pusti cijelu pjesmu: AI zapisuje što čuje i sinkronizira to',
    'Add the lyrics yourself': 'Dodaj tekst sam',
    'Paste the song’s lyrics: they show for it from then on, and the AI can time them': 'Zalijepi tekst pjesme: od tada se prikazuje uz nju, a AI ga može sinkronizirati',
    'Translate': 'Prevedi',
    'Translating…': 'Prevodim…',
    'Show translation': 'Prikaži prijevod',
    'Translate again': 'Prevedi ponovno',
    'Translate with AI instead': 'Radije prevedi s AI-jem',
    'Translated again': 'Prevedeno ponovno',
    'Add an AI key in Settings to translate lyrics.': 'Dodaj AI ključ u Postavkama za prevođenje tekstova.',
    'Asking the AI how the Japanese is read…': 'Pitam AI kako se čita japanski…',
    'Reading Japanese kanji needs an AI key or the offline dictionary. Both are in Settings.': 'Za čitanje japanskih kanjija treba AI ključ ili izvanmrežni rječnik. Oboje je u Postavkama.',
    'Original': 'Original',
    'Latin letters': 'Latinica',
    'Report wrong lyrics': 'Prijavi pogrešan tekst',
    'Look this song up on Genius, in your browser': 'Potraži ovu pjesmu na Geniusu, u pregledniku',

    // ---- choosing lines, marking lines timed wrong
    'Explain': 'Objasni',
    'Timed wrong…': 'Krivo sinkronizirano…',
    'Speaker…': 'Tko pjeva…',
    'Cancel': 'Odustani',
    '1 line chosen. Shift+click another to choose the lines between': 'Odabran 1 redak. Shift+klik na drugi odabire retke između',
    'Marked:': 'Označeno:',
  'early': 'prerano',
  'late': 'prekasno',
  'stuck on a word': 'zapne na riječi',
  'too fast': 'prebrzo',
  'time again': 'ponovno sinkroniziraj',
  'note': 'bilješka',
  'Starts too early': 'Počinje prerano',
    'It lights up before it’s sung': 'Zasvijetli prije nego što se otpjeva',
    'Starts too late': 'Počinje prekasno',
    'It lights up after the singing starts': 'Zasvijetli nakon što pjevanje počne',
    'A word stays lit too long': 'Riječ predugo ostaje osvijetljena',
    'It sticks on a word, then rushes the rest': 'Zaglavi na jednoj riječi, a ostale požuri',
    'Words go too fast': 'Riječi idu prebrzo',
    'They light up quicker than they’re sung': 'Svijetle brže nego što se pjevaju',
    'Just time it again': 'Samo ponovno sinkroniziraj',
    'Not timed, or wrong some other way: only this part of the song is heard again': 'Nije sinkronizirano ili je krivo na neki drugi način: ponovno se sluša samo ovaj dio pjesme',
    'A note about the whole song': 'Bilješka o cijeloj pjesmi',
    'Back to current line': 'Natrag na trenutni redak',
    'A note about this line': 'Bilješka o ovom retku',
    'A note about these lines': 'Bilješka o ovim retcima',
    'A note about the lines picked, or with none picked, the whole song': 'Bilješka o odabranim retcima ili, ako nijedan nije odabran, o cijeloj pjesmi',
    'Time again with AI': 'Ponovno sinkroniziraj uz AI',
    '1 line picked: what’s wrong with it?': 'Odabran 1 redak: što nije u redu?',
    '1 line marked. Pick more, or time again.': 'Označen 1 redak. Odaberi još ili ponovno sinkroniziraj.',
    'Click the lines that are timed wrong.': 'Klikni retke koji su krivo sinkronizirani.',
    'That line can’t be matched to the lyrics the AI timed.': 'Taj se redak ne može povezati s tekstom koji je AI sinkronizirao.',

    // ---- adjusting a line by hand
    'Adjust the timing of a line': 'Prilagodi sinkronizaciju retka',
    'The words after it too': 'I riječi nakon nje',
    'Earlier': 'Ranije',
    'Later': 'Kasnije',
    'Starts 0.1 s sooner (←)': 'Počinje 0,1 s ranije (←)',
    'Starts 0.1 s later (→)': 'Počinje 0,1 s kasnije (→)',
    'Undo': 'Poništi',
    'Play the line': 'Pusti redak',
    'Done': 'Gotovo',
    'Shift the whole timing…': 'Pomakni cijeli tajming…',
    'Moves every line of these lyrics. Kept for this song and these lyrics only.': 'Pomiče svaki redak ovog teksta. Čuva se samo za ovu pjesmu i ovaj tekst.',
    'Not moved': 'Nije pomaknuto',
    'Hold to keep going': 'Drži za nastavak',
    'Reset': 'Poništi',
    'telnes.de isn’t answering right now, so word timing and checks from there can be missing. telnes asks again by itself.': 'telnes.de trenutačno ne odgovara, pa mogu nedostajati tajming riječi i provjere koje su tamo. telnes će sam pitati ponovo.',
    'As telnes.de has it for these lyrics.': 'Kako ga telnes.de ima za ovaj tekst.',
    'Click a word, then move it earlier or later.': 'Klikni riječ, pa je pomakni ranije ili kasnije.',
    'It can’t start before the word before it.': 'Ne može početi prije prethodne riječi.',
    'It can’t start after the next word.': 'Ne može početi nakon sljedeće riječi.',
    'That timing couldn’t be kept.': 'Ta se sinkronizacija nije mogla zadržati.',
    'The line is back as it was.': 'Redak je vraćen kakav je bio.',
    'The new timing is kept.': 'Nova sinkronizacija je spremljena.',

    // ---- explanation
    'Close': 'Zatvori',
    'Explanation': 'Objašnjenje',
    'From Gemini, which can be wrong.': 'Piše Gemini, a može pogriješiti.',
    'Asking Gemini…': 'Pitam Gemini…',
    'Add an AI key in Settings to explain lyrics.': 'Za objašnjavanje teksta dodaj AI ključ u Postavkama.',

    // ---- timing the words by hand
    'Start': 'Početak',
    'End': 'Kraj',
    'The word starts where the song is now': 'Riječ počinje ondje gdje je pjesma sada',
    'The word ends where the song is now': 'Riječ završava ondje gdje je pjesma sada',
    'Clear': 'Očisti',
    'Forget this word’s start and end': 'Zaboravi početak i kraj ove riječi',
    'Start earlier': 'Početak ranije',
    'Start later': 'Početak kasnije',
    'End earlier': 'Kraj ranije',
    'End later': 'Kraj kasnije',
    'Move by': 'Pomakni za',
    '0.01 s': '0,01 s',
    '0.05 s': '0,05 s',
    '0.1 s': '0,1 s',
    '0.25 s': '0,25 s',
    'Save': 'Spremi',
    'Keys': 'Tipke',
    'Show or hide the keys': 'Prikaži ili sakrij tipke',
    'Listen': 'Slušanje',
    'Mark the word': 'Označi riječ',
    'Fine-tune': 'Fino podešavanje',
    'Space': 'Razmaknica',
    'Play or pause': 'Pusti ili pauziraj',
    'Play the next 5 s': 'Pusti sljedećih 5 s',
    'Back 5 s': 'Natrag 5 s',
    'Back 30 s': 'Natrag 30 s',
    'Ahead 5 s': 'Naprijed 5 s',
    'Play the next 0.5 s': 'Pusti sljedećih 0,5 s',
    'Back 0.5 s': 'Natrag 0,5 s',
    'The same by 0.1 s': 'Isto za 0,1 s',
    'It starts here': 'Počinje ovdje',
    'It ends here': 'Završava ovdje',
    'Word before or after': 'Prethodna ili sljedeća riječ',
    'Start earlier or later': 'Početak ranije ili kasnije',
    'End earlier or later': 'Kraj ranije ili kasnije',
    'Pick a line to time': 'Odaberi redak za sinkronizaciju',
    'Click a word in it': 'Klikni riječ u njemu',
    'Find where the word starts and press Start, then where it ends and press End. − and + fine-tune them': 'Pronađi gdje riječ počinje i pritisni Početak, zatim gdje završava i pritisni Kraj. − i + ih fino podešavaju',
    'Click a word to mark where it starts and ends': 'Klikni riječ da označiš gdje počinje i završava',
    'Pick a line, then click a word to mark where it starts and ends': 'Odaberi redak, pa klikni riječ da označiš gdje počinje i završava',
    'Timing saved. It shows for this song from now on.': 'Sinkronizacija je spremljena. Od sada se prikazuje za ovu pjesmu.',
    'Not saved yet. Press Close again to throw away what you marked.': 'Još nije spremljeno. Ponovno pritisni Zatvori ako želiš odbaciti oznake.',
    'Click a word first.': 'Prvo klikni riječ.',
    'Mark where the word starts first.': 'Prvo označi gdje riječ počinje.',
    'Mark where the word ends first.': 'Prvo označi gdje riječ završava.',

    // ---- the credit and the lyrics menu
    'Lyrics from': 'Tekst iz',
    'Translation from': 'Prijevod iz',
    'Translated by': 'Preveo',
    'The rest translated by': 'Ostalo preveo',
    '· submitted by': '· dodao korisnik',
    '· timed by': '· sinkronizirao korisnik',
    '· words from': '· riječi s',
    ', timed by AI': ', sinkronizacija: AI',
    ', timed by AI and you': ', sinkronizacija: AI i ti',
    ', changed by you': ', s tvojim izmjenama',
    ', changed by you, timed by AI': ', s tvojim izmjenama, sinkronizacija: AI',
    ', changed by you, timed by AI and you': ', s tvojim izmjenama, sinkronizacija: AI i ti',
    '· your pick': '· tvoj odabir',
    '· then from': '· zatim iz',

    // ---- combining two sources' lyrics
    'Combine two sources…': 'Spoji dva izvora…',
    'Change the combined lyrics…': 'Promijeni spojeni tekst…',
    'Delete the combined lyrics': 'Izbriši spojeni tekst',
    'The combined lyrics are deleted.': 'Spojeni tekst je izbrisan.',
    'Combine two sources': 'Spoji dva izvora',
    'The song starts with one source’s lyrics and goes on with the other’s. Click the line where the second one should start.': 'Pjesma počinje tekstom iz jednog izvora, a nastavlja se tekstom iz drugog. Klikni redak od kojeg treba krenuti drugi.',
    'Start with': 'Počni s',
    'Then use': 'Nastavi s',
    'From here': 'Odavde',
    'The combined lyrics': 'Spojeni tekst',
    'Combine': 'Spoji',
    'Combined': 'Spojeno',
    'Combined. This song keeps these lyrics.': 'Spojeno. Ova pjesma zadržava taj tekst.',
    'These two couldn’t be combined. Try again.': 'Ova dva izvora nije bilo moguće spojiti. Pokušaj ponovno.',
    'Their times couldn’t be compared, so listen to whether the change fits.': 'Njihova vremena nije bilo moguće usporediti, pa poslušaj odgovara li prijelaz.',
    '· words timed by AI': '· riječi sinkronizirao AI',
    '· kept on this PC': '· spremljeno na ovom računalu',
    'Timed by AI and you': 'Sinkronizacija: AI i ti',
    'Timed by AI': 'Sinkronizacija: AI',
    'Timed by you': 'Sinkronizacija: ti',
    'Open on LRCLIB': 'Otvori na LRCLIB-u',
    'Open AMLL TTML DB': 'Otvori AMLL TTML DB',
    'Open on lrc.red': 'Otvori na lrc.red',
    'Open betterlyrics.org': 'Otvori betterlyrics.org',
    'Open on Unison': 'Otvori na Unisonu',
    'Open their page on GitHub': 'Otvori njihovu stranicu na GitHubu',
    'Open this person’s page on Unison': 'Otvori stranicu ove osobe na Unisonu',
    'Website': 'Web-stranica',
    'Lyrics for this song': 'Tekstovi za ovu pjesmu',
    'Still asking the other sources…': 'Još pitam ostale izvore…',
    'Asking every source…': 'Pitam sve izvore…',
    'No other lyrics found for this song.': 'Nema drugih tekstova za ovu pjesmu.',
    'Lyrics': 'Tekst',
    'Word timing': 'Sinkronizacija riječi',
    'Lyrics (asking every source…)': 'Tekst (pitam sve izvore…)',
    'Lyrics: add your own, have the AI write them, or search again': 'Tekst: dodaj svoj, neka ga napiše AI ili traži ponovno',
    'Word timing: time the words, save or upload the timing, or delete it': 'Sinkronizacija riječi: sinkroniziraj riječi, spremi ili učitaj sinkronizaciju ili je izbriši',

    // ---- the AI writing the words, the person's own lyrics
    'The AI listens to the song as it plays, then writes its words down. Names or made-up words it might get wrong help it, if you like.': 'AI sluša pjesmu dok svira, a zatim zapisuje njezine riječi. Ako želiš, pomozi mu imenima ili izmišljenim riječima koje bi mogao pogrešno čuti.',
    'Names, made-up words (optional)': 'Imena, izmišljene riječi (neobavezno)',
    'Words for the AI to listen for': 'Riječi koje AI treba pažljivo slušati',
    'Write the words': 'Napiši tekst',
    'Words the AI got wrong or missed: it listens for them when it writes the song down again.': 'Riječi koje je AI pogriješio ili propustio: pazi na njih kad ponovno zapisuje pjesmu.',
    'Names, made-up words or whole lines it got wrong': 'Imena, izmišljene riječi ili cijeli retci koje je pogriješio',
    'Write again': 'Napiši ponovno',
    'These are the lyrics shown: put right what’s wrong, or paste others. Lines that start with a time, like [01:23.45], show timed. Press Enter inside a line to split it: words already timed keep their times. They stay on this PC and show for this song from then on.': 'Ovo je prikazani tekst: ispravi što je krivo ili zalijepi neki drugi. Retci koji počinju vremenom, poput [01:23.45], prikazuju se sinkronizirano. Pritisni Enter unutar retka da ga podijeliš: riječi koje već imaju vrijeme zadržavaju ga. Ostaju na ovom računalu i od tada se prikazuju za ovu pjesmu.',
    'Paste the song’s lyrics, a line of the song per line. Lines that start with a time, like [01:23.45], show timed. Press Enter inside a line to split it: words already timed keep their times. They stay on this PC and show for this song from then on.': 'Zalijepi tekst pjesme, jedan redak pjesme u svaki redak. Retci koji počinju vremenom, poput [01:23.45], prikazuju se sinkronizirano. Pritisni Enter unutar retka da ga podijeliš: riječi koje već imaju vrijeme zadržavaju ga. Ostaju na ovom računalu i od tada se prikazuju za ovu pjesmu.',
    'The song’s lyrics': 'Tekst pjesme',
    'Save the lyrics': 'Spremi tekst',
    'Add the lyrics': 'Dodaj tekst',
    'Your lyrics for this song are deleted.': 'Tvoj tekst za ovu pjesmu je izbrisan.',
    'Those lyrics couldn’t be kept: no lines in them.': 'Taj se tekst nije mogao spremiti: u njemu nema redaka.',
    'Lyrics saved on this PC. Right-click a line to time the words with AI.': 'Tekst je spremljen na ovom računalu. Desni klik na redak sinkronizira riječi uz AI.',
    'Lyrics saved on this PC.': 'Tekst je spremljen na ovom računalu.',

    // ---- uploading to LRCLIB, telnes.de
    'Title': 'Naslov',
    'Artist': 'Izvođač',
    'Upload the timing too': 'Učitaj i sinkronizaciju',
    'Upload to LRCLIB': 'Učitaj na LRCLIB',
    'Upload to LRCLIB…': 'Učitaj na LRCLIB…',
    'Everyone who uses LRCLIB will see them, and an upload can’t be taken back. Check the names match the song as it was released.': 'Vidjet će ih svi koji koriste LRCLIB, a učitavanje se ne može poništiti. Provjeri odgovaraju li imena pjesmi onako kako je izdana.',
    'LRCLIB has lyrics for this song: these go in as a new version, and it keeps the ones before. Everyone who uses LRCLIB will see them, and an upload can’t be taken back. Check the names match the song as it was released.': 'LRCLIB već ima tekst za ovu pjesmu: ovaj se dodaje kao nova verzija, a prethodni ostaju. Vidjet će ga svi koji koriste LRCLIB, a učitavanje se ne može poništiti. Provjeri odgovaraju li imena pjesmi onako kako je izdana.',
    'The words belong to whoever wrote them. Uploading them is your own choice and your own responsibility.': 'Riječi pripadaju onome tko ih je napisao. Učitavaš ih po vlastitom izboru i na vlastitu odgovornost.',
    'The title and the artist are needed.': 'Potrebni su naslov i izvođač.',
    'An upload to LRCLIB is still on its way.': 'Učitavanje na LRCLIB još traje.',
    'Uploading to LRCLIB. It first gives a small puzzle to solve, which can take a minute.': 'Učitavam na LRCLIB. Prvo traži rješavanje male zagonetke, što može potrajati minutu.',
    'Uploaded to LRCLIB. Thanks! It’s listed in Settings, under Lyrics.': 'Učitano na LRCLIB. Hvala! Nalazi se u Postavkama, pod Tekstovi.',
    'The upload to LRCLIB didn’t go through. Nothing was published.': 'Učitavanje na LRCLIB nije uspjelo. Ništa nije objavljeno.',
    'Sent to telnes.de. It shows there once you approve it on telnes.de/admin.': 'Poslano na telnes.de. Tamo će se prikazati čim ga odobriš na telnes.de/admin.',
    'Couldn’t send it to telnes.de. Try again later.': 'Slanje na telnes.de nije uspjelo. Pokušaj ponovo kasnije.',
    'Send to telnes.de': 'Pošalji na telnes.de',

    // ---- the menus on a line and on the buttons
    'The timing is right': 'Sinkronizacija je točna',
    'Timing checked: telnes-sync': 'Sinkronizacija provjerena: telnes-sync',
    'Time the words with AI again': 'Ponovno sinkroniziraj riječi uz AI',
    'Time the words with AI': 'Sinkroniziraj riječi uz AI',
    'Time the words again yourself': 'Ponovno sinkroniziraj riječi sam',
    'Time the words yourself': 'Sinkroniziraj riječi sam',
    'Save timing file…': 'Spremi datoteku sinkronizacije…',
    'Delete the AI’s timing': 'Izbriši AI-jevu sinkronizaciju',
    'Delete your timing': 'Izbriši svoju sinkronizaciju',
    'Link to an LRCLIB entry…': 'Poveži s unosom na LRCLIB-u…',
    'Mark the timing as not checked': 'Označi sinkronizaciju kao neprovjerenu',
    'Your check…': 'Tvoja provjera…',
    'Check these lyrics…': 'Provjeri ovaj tekst…',
    'The AI’s timing is deleted, with what it heard of the song. It won’t time this song again unless you ask it.': 'AI-jeva sinkronizacija je izbrisana, zajedno s onim što je čuo od pjesme. Ovu pjesmu više neće sinkronizirati dok ga ne zatražiš.',
    'Your timing is deleted.': 'Tvoja sinkronizacija je izbrisana.',
    'Explain line': 'Objasni redak',
    'Choose more lines': 'Odaberi još redaka',
    'Mark as timed wrong…': 'Označi kao krivo sinkronizirano…',
    'Adjust the timing…': 'Prilagodi sinkronizaciju…',
    'Write the words again with AI…': 'Ponovno napiši tekst uz AI…',
    'Write the words with AI…': 'Napiši tekst uz AI…',
    'Delete the AI’s words': 'Izbriši tekst koji je napisao AI',
    'Change your lyrics…': 'Promijeni svoj tekst…',
    'Correct the lyrics…': 'Ispravi tekst…',
    'Use your own lyrics instead…': 'Umjesto toga koristi svoj tekst…',
    'Add the lyrics yourself…': 'Dodaj tekst sam…',
    'Delete your lyrics': 'Izbriši svoj tekst',
    'Search again on every source': 'Ponovno traži na svim izvorima',
    'Add a music part after this line': 'Dodaj glazbeni dio nakon ovog retka',
    'Add a music part at the end of the song': 'Dodaj glazbeni dio na kraj pjesme',
    'Remove the music part after this line': 'Ukloni glazbeni dio nakon ovog retka',
    'Remove the music part at the end of the song': 'Ukloni glazbeni dio s kraja pjesme',
    'The music part is gone.': 'Glazbeni dio je uklonjen.',
    'A music part is added.': 'Glazbeni dio je dodan.',
    'Kept for this song, but there isn’t room for a music part there (or one is already shown).': 'Zapamćeno za ovu pjesmu, ali tamo nema mjesta za glazbeni dio (ili je jedan već prikazan).',

    // ---- who sings
    'Where does this line go?': 'Gdje ide ovaj redak?',
    'Left': 'Lijevo',
    'Right': 'Desno',
    'Middle': 'Sredina',
    'Right, another singer': 'Desno, drugi pjevač',
    'As the lyrics say': 'Kako piše u tekstu',
    'Where the lyrics put them.': 'Prikazani su kako ih tekst određuje.',
    'Words in brackets': 'Riječi u zagradama',
    'Under the line': 'Ispod retka',
    'Under, on the left': 'Ispod, lijevo',
    'Under, on the right': 'Ispod, desno',
    'Words in brackets show under the line.': 'Riječi u zagradama prikazuju se ispod retka.',
    'Words in brackets show under the line, on the left.': 'Riječi u zagradama prikazuju se ispod retka, lijevo.',
    'Words in brackets show under the line, on the right.': 'Riječi u zagradama prikazuju se ispod retka, desno.',
    'Music part at the end of the song': 'Glazbeni dio na kraju pjesme',
    'Music part after this line': 'Glazbeni dio nakon ovog retka',

    // ---- reporting wrong lyrics
    'These lyrics come from Unison. Wrong lines can be reported or fixed on their page there.': 'Ovaj tekst dolazi s Unisona. Pogrešni retci mogu se prijaviti ili ispraviti na njihovoj stranici.',
    'This timing was fitted here from another version of the song, so LRCLIB’s lyrics aren’t wrong.': 'Ova je sinkronizacija ovdje prilagođena iz druge verzije pjesme, pa LRCLIB-ov tekst nije pogrešan.',
    'Report these lyrics as wrong to LRCLIB? They’re hidden for the rest of this play.': 'Prijaviti ovaj tekst LRCLIB-u kao pogrešan? Skriven je do kraja ovog puštanja.',
    'Show without timing': 'Prikaži bez sinkronizacije',
    'Report': 'Prijavi',
    'Reporting to LRCLIB…': 'Prijavljujem LRCLIB-u…',
    'Reported to LRCLIB. Thanks!': 'Prijavljeno LRCLIB-u. Hvala!',
    'Couldn’t reach LRCLIB, so nothing was reported. The lyrics stay hidden for this play.': 'LRCLIB nije dostupan, pa ništa nije prijavljeno. Tekst ostaje skriven za ovo puštanje.',

    // ---- notes read by the AI
    'The AI couldn’t be asked to time these lines again. To fix them yourself, right-click a line and choose “Adjust the timing…”.': 'AI se nije mogao zamoliti da ponovno sinkronizira ove retke. Za ručni ispravak desno klikni redak i odaberi “Prilagodi sinkronizaciju…”.',
    'Timing again with your marks. Your notes weren’t read: that needs an AI key (in Settings).': 'Ponovno sinkroniziram prema tvojim oznakama. Bilješke nisu pročitane: za to treba AI ključ (u Postavkama).',
    'Your notes need an AI key to be read (in Settings).': 'Za čitanje tvojih bilješki treba AI ključ (u Postavkama).',
    'Reading your notes…': 'Čitam tvoje bilješke…',
    'Understood.': 'Razumijem.',

    // ---- problems (Gemini, Mistral, notes)
    'No Gemini key': 'Nema Gemini ključa',
    'No AI key': 'Nema AI ključa',
    'No answer': 'Nema odgovora',
    'Mistral is resting': 'Mistral se odmara',
    'Mistral key rejected': 'Mistral je odbio ključ',
    'Mistral needs credit (its free plan has no API use from 2027)': 'Mistralu treba kredit (njegov besplatni plan od 2027. nema pristup API-ju)',
    'Mistral answer unreadable': 'Mistralov odgovor je nečitljiv',
    'Mistral unreachable': 'Mistral nije dostupan',
    'Mistral rate limit, try again in a minute': 'Mistral je dosegnuo ograničenje, pokušaj ponovo za minutu',
    'Mistral is overloaded, try again in a moment': 'Mistral je preopterećen, pokušaj ponovo za trenutak',
    'No Mistral model available': 'Nema dostupnog Mistralovog modela',
    'DeepSeek is resting': 'DeepSeek se odmara',
    'DeepSeek key rejected': 'DeepSeek je odbio ključ',
    'DeepSeek needs credit': 'DeepSeeku treba kredit',
    'DeepSeek answer unreadable': 'DeepSeekov odgovor je nečitljiv',
    'DeepSeek unreachable': 'DeepSeek nije dostupan',
    'DeepSeek rate limit, try again in a minute': 'DeepSeek je dosegnuo ograničenje, pokušaj ponovo za minutu',
    'DeepSeek is overloaded, try again in a moment': 'DeepSeek je preopterećen, pokušaj ponovo za trenutak',
    'No DeepSeek model available': 'Nema dostupnog DeepSeekovog modela',
    'Gemini is resting': 'Gemini se odmara',
    'Gemini key rejected': 'Gemini je odbio ključ',
    'Gemini answer unreadable': 'Geminijev odgovor je nečitljiv',
    'Gemini unreachable': 'Gemini nije dostupan',
    'Gemini has no free requests left today, try again tomorrow': 'Gemini za danas nema više besplatnih upita, pokušaj ponovo sutra',
    'Gemini rate limit, try again in a minute': 'Gemini je dosegnuo ograničenje, pokušaj ponovo za minutu',
    'Gemini is overloaded, try again in a moment': 'Gemini je preopterećen, pokušaj ponovo za trenutak',
    'No Gemini model available': 'Nema dostupnog Geminijevog modela',
    'Translation failed': 'Prijevod nije uspio',
    'Could not get an explanation': 'Objašnjenje se nije moglo dobiti',
    'Gemini had no explanation for this': 'Gemini nema objašnjenje za ovo',
    'No lyrics shown': 'Nema prikazanog teksta',
    'No notes': 'Nema bilješki',
    'The AI didn’t answer': 'AI nije odgovorio',
    'The AI didn’t answer. Try again in a moment.': 'AI nije odgovorio. Pokušaj ponovo za trenutak.',
    'The lyrics changed meanwhile': 'Tekst se u međuvremenu promijenio',
  });

  hr.patterns.push(
    [/^([\d.]+) s (later|earlier)$/, (m, n, w) => n.replace('.', ',') + ' s ' + (w === 'later' ? 'kasnije' : 'ranije')],
    // ---- LRCLIB busy
    [/^LRCLIB is busy: try again in (\d+) min\.$/, 'LRCLIB je zauzet: pokušaj ponovo za $1 min.'],

    // ---- the status line with a problem after it
    [/^No lyrics on LRCLIB, Unison, Better Lyrics, lrc\.red or AMLL · (.+)$/, 'Nema teksta na izvorima LRCLIB, Unison, Better Lyrics, lrc.red ni AMLL · $1'],

    // ---- counts
    [/^(\d+) lines chosen$/, (m, n) => 'Odabrano: ' + n + ' ' + pl(n, 'redak', 'retka', 'redaka')],
    [/^(\d+) lines picked: what’s wrong with them\?$/, (m, n) => 'Odabrano ' + n + ' ' + pl(n, 'redak', 'retka', 'redaka') + ': što nije u redu?'],
    [/^(\d+) lines marked\. Pick more, or time again\.$/, (m, n) => 'Označeno ' + n + ' ' + pl(n, 'redak', 'retka', 'redaka') + '. Odaberi još ili ponovno sinkroniziraj.'],
    [/^Where do these (\d+) lines go\?$/, 'Gdje idu ovi retci ($1)?'],
    [/^(\d+) of (\d+) words timed$/, 'Sinkronizirano: $1 od $2 riječi'],
    [/^Start (\d+:\d\d\.\d\d)$/, 'Početak $1'],
    [/^End (\d+:\d\d\.\d\d)$/, 'Kraj $1'],
    [/^Right, singer (\d)$/, 'Desno, pjevač $1'],
    [/^Move the (start|end) (earlier|later) \((.+)\)$/, (m, w, d, k) => 'Pomakni ' + (w === 'start' ? 'početak' : 'kraj') + ' ' + (d === 'earlier' ? 'ranije' : 'kasnije') + ' (' + k + ')'],

    // ---- the upload summary: "12 lines, every word timed, 3:21 long."
    [/^(\d+) lines, (not timed|every word timed|timed by line), (.+) long\.$/, (m, n, how, len) =>
      n + ' ' + pl(n, 'redak', 'retka', 'redaka') + ', ' + ({ 'not timed': 'bez sinkronizacije', 'every word timed': 'svaka riječ sinkronizirana', 'timed by line': 'sinkronizirano po retcima' })[how]
      + ', trajanje: ' + (len === 'unknown' ? 'nepoznato' : len) + '.'],

    // ---- who sings: "That line now shows on the left."
    [/^(That line|Those lines) now show (on the left|in the middle|on the right|on the right, as singer (\d))\.$/, (m, which, where, k) => {
      const one = which === 'That line';
      const place = where === 'on the left' ? 'lijevo' : where === 'in the middle' ? 'u sredini' : where === 'on the right' ? 'desno' : 'desno, kao pjevač ' + k;
      return (one ? 'Taj redak sada je ' : 'Ti retci sada su ') + place + '.';
    }],

    // ---- adjusting a line: the word is the song's own
    [/^“(.*)” and the words after it: move it earlier or later\.$/s, (m, w) => '“' + w + '” i riječi nakon nje: pomakni ih ranije ili kasnije.'],
    [/^“(.*)”: move it earlier or later\.$/s, (m, w) => '“' + w + '”: pomakni je ranije ili kasnije.'],

    // ---- problems when marking a word (time, and where the time came from)
    [new RegExp('^That’s before “(.+)” starts \\(' + T + W + '\\)\\. Click that word and move its start first\\.$'),
      (m, w, t, s) => 'To je prije početka riječi “' + w + '” (' + t + whose(s) + '). Prvo klikni tu riječ i pomakni njezin početak.'],
    [new RegExp('^That’s after “(.+)” starts \\(' + T + W + '\\)\\. Click that word and move its start first\\.$'),
      (m, w, t, s) => 'To je nakon početka riječi “' + w + '” (' + t + whose(s) + '). Prvo klikni tu riječ i pomakni njezin početak.'],
    [new RegExp('^This line now starts after the next one does \\(' + T + W + '\\)\\. Move that line’s first word too, or the two show the other way round\\.$'),
      (m, t, s) => 'Ovaj redak sada počinje nakon sljedećeg (' + t + whose(s) + '). Pomakni i prvu riječ tog retka, inače se prikazuju obrnutim redoslijedom.'],
    [new RegExp('^This line now starts before the one above it \\(' + T + W + '\\)\\. Move that line’s first word too, or the two show the other way round\\.$'),
      (m, t, s) => 'Ovaj redak sada počinje prije prethodnog (' + t + whose(s) + '). Pomakni i prvu riječ tog retka, inače se prikazuju obrnutim redoslijedom.'],
    [new RegExp('^That’s before this word starts \\(' + T + W + '\\)\\. If it starts earlier, find where and press Start first\\.$'),
      (m, t, s) => 'To je prije početka ove riječi (' + t + whose(s) + '). Ako počinje ranije, prvo pronađi gdje i pritisni Početak.'],
    [new RegExp('^That’s before this word starts \\(' + T + W + '\\)\\. Move its start first\\.$'),
      (m, t, s) => 'To je prije početka ove riječi (' + t + whose(s) + '). Prvo pomakni njezin početak.'],
    [new RegExp('^That’s past where this word ends \\(' + T + '\\)\\. Move its end first\\.$'),
      (m, t) => 'To je nakon završetka ove riječi (' + t + '). Prvo pomakni njezin kraj.'],

    // ---- notes read by the AI
    [/^Your notes couldn’t be read \((.+)\)\. Timing again with your marks only\.$/, 'Tvoje bilješke nije bilo moguće pročitati ($1). Ponovno sinkroniziram samo prema tvojim oznakama.'],
    [/^Your notes couldn’t be read: (.+)\.$/, 'Tvoje bilješke nije bilo moguće pročitati: $1.'],
    [/^(?:Understood\.|Understood: ([\s\S]*?))( Timing again…| Nothing to change\.)?( Your notes on the (lines?) at (.+?) asked for something the AI can’t do \(it can only move lines or words, or slow them down\): fix (?:those|that) with “Adjust the timing…”\.)?$/,
      (m, summary, tail, left, kind, at) =>
        (summary !== undefined ? 'Razumijem: ' + summary : 'Razumijem.')
        + (tail ? (tail.indexOf('Timing') >= 0 ? ' Ponovno sinkroniziram…' : ' Nema ništa za promijeniti.') : '')
        + (left ? ' Tvoje bilješke o ' + (kind === 'lines' ? 'retcima' : 'retku') + ' na ' + at + ' traže nešto što AI ne može (može samo pomicati retke ili riječi ili ih usporiti): ispravi to s “Prilagodi sinkronizaciju…”.' : '')],

    // ---- whose translation is shown
    [/^Use the translation from Your lyrics$/, 'Koristi prijevod iz tvog teksta'],
    [/^Use the translation from (.+)$/, 'Koristi prijevod iz $1'],
    [/^Translat(?:ed by|ion from) .+$/, (s) => credit(s)],

    // ---- translation notices
    [/^Already in (.+)$/, 'Već je na jeziku: $1'],
    [/^The Japanese couldn’t be read: (.+)$/, 'Japanski se nije mogao pročitati: $1'],
    [/^Gemini couldn’t translate this (?:(.+) )?song$/, (m, lang) => 'Gemini nije uspio prevesti ovu pjesmu' + (lang ? ' (' + lang + ')' : '')],

    // ---- combining two sources' lyrics
    [/^up to (\d+:\d\d)$/, 'do $1'],
    [/^(.+) has (\d+) lines? at the (start|end) that (.+) doesn’t have\.$/,
      (m, a, n, where, b) => a + ' ima ' + n + ' ' + pl(n, 'redak', 'retka', 'redaka') + ' na ' + (where === 'start' ? 'početku' : 'kraju') + ', a ' + b + (pl(n, 'redak', 'retka', 'redaka') === 'redak' ? ' ga' : ' ih') + ' nema.'],
    [/^(.+) is moved ([\d.]+) s (later|earlier) to fit the other\.$/,
      (m, a, s, way) => a + ' je pomaknut ' + s.replace('.', ',') + ' s ' + (way === 'later' ? 'kasnije' : 'ranije') + ' da odgovara drugom.'],
    [/^Every line is from (.+) now\. Pick another line\.$/, 'Sada su svi retci iz izvora $1. Odaberi drugi redak.'],

    // ---- how answers are timed, alone and with a source before them (the picker's title)
    [new RegExp('^' + DETAIL + '$'), (s) => joined(s)],
    [new RegExp('^(?:' + SRCS + ') · ' + DETAIL + '(?: · \\d+:\\d\\d)?$'), (s) => joined(s)],

    // ---- the credit as one string (the button's title and aria-label, the menu's heading)
    [/^(?:Lyrics from (?!a longer version$|another version)|Words written by AI(?= · )|Timed by AI|Timed by you|Your lyrics(?= · )).*$/, (s) => credit(s)],
  );
})();
