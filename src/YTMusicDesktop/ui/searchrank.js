'use strict';

// What a search's results are sorted by: words, names, plays, and which songs are versions of one another.
// Nothing here touches the screen or the network (search.js does), so tests/search.test.cjs runs it as it is.
const SearchRank = (() => {
  // ---------- words ----------
  // Letters without accents, so "Ceca" finds "Čeča", and Serbian Cyrillic as Latin. "Đ" is written "dj" or
  // "d" by many: all three are the same here ("Djurdjevdan", "Đurđevdan"), except in the word "DJ" itself.
  // A part's number is one spelling, so "Part 2", "Pt. 2" and "Pt. II" are the same words. Words of one
  // letter don't count, unless there's nothing else ("X").
  const PART_WORDS = new Map([['pt', 'pt'], ['part', 'pt'], ['vol', 'vol'], ['volume', 'vol']]);
  const ROMAN_NUMBERS = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'];
  const LETTERS = { đ: 'd', ß: 'ss', ø: 'o', ł: 'l', æ: 'ae', œ: 'oe', ı: 'i',
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', ђ: 'd', е: 'e', ж: 'z', з: 'z', и: 'i', ј: 'j', к: 'k', л: 'l', љ: 'lj', м: 'm', н: 'n', њ: 'nj',
    о: 'o', п: 'p', р: 'r', с: 's', т: 't', ћ: 'c', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'c', џ: 'dz', ш: 's' };
  const PLAIN = new RegExp('[' + Object.keys(LETTERS).join('') + ']', 'g');
  function plainWords(s) {
    const words = String(s).toLowerCase().replace(/['’‘`´]/g, '')
      .replace(/(?<![\p{L}\p{N}])\p{L}(?:\.\p{L})+\.?(?![\p{L}\p{N}])/gu, (m) => m.replace(/\./g, '')) // ("U.S.A." is one word)
      .normalize('NFD').replace(/\p{M}/gu, '').replace(PLAIN, (c) => LETTERS[c])
      .split(/[^\p{L}\p{N}]+/u).filter(Boolean)
      .map((w) => (w.length > 2 ? w.replace(/dj/g, 'd') : w))
      .map((w, i, ws) => {
        if (PART_WORDS.has(w)) return PART_WORDS.get(w);
        if (!PART_WORDS.has(ws[i - 1])) return w;
        return ROMAN_NUMBERS.includes(w) ? String(ROMAN_NUMBERS.indexOf(w) + 1) : w;
      });
    const counted = words.filter((w, i) => w.length > 1 || (/\d/.test(w) && (words[i - 1] === 'pt' || words[i - 1] === 'vol')));
    return counted.length ? counted : words;
  }

  // Two words the same, allowing one wrong letter in a long word ("rapsody").
  function sameWord(a, b) {
    if (a === b) return true;
    if (a.length < 5 || Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, wrong = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++wrong > 1) return false;
      if (a.length > b.length) i++;
      else if (b.length > a.length) j++;
      else { i++; j++; }
    }
    return wrong + (a.length - i) + (b.length - j) <= 1;
  }
  // Every word is in the text. Words run together or apart are the same ("ACDC", "AC/DC"). `unfinished`: the
  // last word may be only the start of one ("imagine drag").
  function hasWords(text, words, unfinished = false) {
    const pairs = text.slice(1).map((w, k) => text[k] + w);
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (text.some((t) => sameWord(w, t)) || pairs.includes(w)) continue;
      if (words[i + 1] && text.includes(w + words[i + 1])) { i++; continue; }
      if (unfinished && i === words.length - 1 && w.length > 1 && text.some((t) => t.startsWith(w))) continue;
      return false;
    }
    return true;
  }
  const sameWords = (a, b) => a.length > 0 && b.length > 0 && hasWords(a, b) && hasWords(b, a);
  // The words searched are the start of this name, its last word maybe not finished ("billie eil").
  const startsName = (name, words) => words.length <= name.length && words.every((w, i) => (i === words.length - 1 ? w.length > 1 && name[i].startsWith(w) : sameWord(w, name[i])));

  // ---------- names ----------
  const BRACKETS = /\s*[([]([^)\]]*)[)\]]/g;
  // A song's name: its title without what's in brackets or after " - " ("Plastic Beach (feat. Mick Jones &
  // Paul Simonon)" is named "Plastic Beach").
  const nameOf = (t) => plainWords(String(t).replace(BRACKETS, '').replace(/\s+-\s+.*$/, '').replace(/\s(feat|ft)\.\s.*$/i, ''));
  // Words in brackets or after " - " that only say which version it is.
  const VERSION_WORD = /^(remaster(ed)?|version|edit|mix|remix|remixed|live|mono|stereo|acoustic|demo|single|radio|bonus|track|deluxe|edition|original|extended|instrumental|from|feat|ft|\d{4}s?)$/;
  // The ones that make it a different recording from the song itself.
  const OTHER_VERSION = /\b(remix(ed|es)?|mix|rmx|edit|live|acoustic|akustik|instrumental|karaoke|slowed|reverb|sped|speed|nightcore|demo|cover|unplugged|rework|bootleg|flip|dub|orchestral|piano|stripped|alternative|extended|techno|hardstyle|a cappella|acapella|session|sessions|uzivo|8d)\b/;
  const versionPart = (title) => {
    const t = String(title), inside = [...t.matchAll(BRACKETS)].map((m) => m[1]), dash = (t.match(/\s-\s(.*)$/) || [])[1];
    return plainWords([...inside, dash || ''].join(' ')).join(' ');
  };
  const isOtherVersion = (item) => OTHER_VERSION.test(versionPart(item.title));

  // ---------- what a result is ----------
  const browseId = (i) => (i.endpoint && i.endpoint.browseEndpoint && i.endpoint.browseEndpoint.browseId) || '';
  // A podcast episode ("Episode · Sep 17, 2022 · ..."): never a video of a song, and its line is the
  // uploader's to write. One named "Rerlow · 2.3B views · 3 seconds ago" had led the search for
  // "California Dreamin'" over the real song (2026-12-07).
  const isEpisode = (item) => /^\s*(episode|podcast)\b/i.test(String(item.subtitle || ''));
  // A person's profile has an id like an artist's, but isn't one ("Acdc" led the search for AC/DC, 2026-12-22).
  function kindOf(i) {
    if (isEpisode(i)) return 'other';
    if (i.id) return i.isVideo ? 'video' : 'song';
    const id = browseId(i);
    if (i.page) return ['artist', 'album', 'playlist'].includes(i.page) ? i.page : 'other';
    if (/^\s*(profile|chart)\b/i.test(String(i.subtitle || ''))) return 'other';
    return /^(UC|MPLA)/.test(id) ? 'artist' : /^MPRE/.test(id) ? 'album' : /^VL/.test(id) ? 'playlist' : 'other';
  }
  const artistNames = (i) => (i.artists || []).map((a) => a.name).join(' ');
  const count = (text, unit) => {
    const m = String(text || '').match(new RegExp('(\\d+(?:[.,]\\d+)*)\\s*([KMB])?\\s+(?:' + unit + ')\\b', 'i'));
    if (!m) return null;
    // "2.3K" has a decimal point; "1,234" without a letter is a thousand and more.
    const n = m[2] ? parseFloat(m[1].replace(',', '.')) : Number(m[1].replace(/[.,]/g, ''));
    return n * ({ K: 1e3, M: 1e6, B: 1e9 }[(m[2] || '').toUpperCase()] || 1);
  };
  // "156M views", "243M plays" in an item's line: the count, or null when the line has none (or it's an episode's).
  const viewsOf = (item) => (isEpisode(item) ? null : count(item.subtitle, 'views?'));
  const playsOf = (item) => count(item.subtitle, 'plays?');
  const lengthOf = (item) => {
    const m = `${item.time || ''} ${item.subtitle || ''}`.match(/(?:^|[\s•·])(?:(\d+):)?(\d{1,2}):(\d\d)(?=$|[\s•·])/);
    return m ? (Number(m[1] || 0) * 60 + Number(m[2])) * 60 + Number(m[3]) : 0;
  };

  // Songs come before videos, keeping YouTube's order otherwise.
  const songsFirst = (items) => [...items.filter((i) => !i.isVideo), ...items.filter((i) => i.isVideo)];

  // Is this song what the video is of? Its name and first artist are in the video's own text.
  function isVersionOf(song, video) {
    if (!(song.artists || []).length) return false;
    const text = plainWords(video.title + ' ' + (video.subtitle || ''));
    // ("Bohemian Rhapsody (Live In Sheffield / 2005)" isn't the Live Aid video: only "feat." may be missing.)
    const own = plainWords(String(song.title).replace(/\s*[([](feat|ft|with)\b[^)\]]*[)\]]/gi, '').replace(/\s+-\s+.*$/, ''));
    return hasWords(text, own) && hasWords(text, plainWords(song.artists[0].name));
  }
  // A video's name can be written "Artist - Name (Official Video) | Channel": each side's words.
  const sidesOf = (v) => String(v.title).replace(/\s*\|.*$/, '').split(/\s+[-–]\s+/).map((s) => plainWords(s.replace(BRACKETS, '')));

  // YouTube treats "Pt. 2" and "Pt. II" as different words: a search naming a part also looks for the other
  // spelling ("Dreams Pt. 2" finds "Dreams pt. II"). Empty when the search names none.
  function otherPartSpelling(query) {
    const m = String(query).match(/\b(pt\.?|part|vol\.?|volume)\s*(\d{1,2}|[ivx]{1,4})\b/i);
    if (!m) return '';
    const n = m[2].toLowerCase();
    const other = /^\d+$/.test(n) ? (ROMAN_NUMBERS[+n - 1] || '').toUpperCase() : (ROMAN_NUMBERS.includes(n) ? String(ROMAN_NUMBERS.indexOf(n) + 1) : '');
    return other ? query.slice(0, m.index) + m[1] + ' ' + other + query.slice(m.index + m[0].length) : '';
  }

  // ---------- versions of a song, kept under it ----------
  // The same name and an artist in common: "Symphony (R3HAB Remix)" is under "Symphony". Somebody else's
  // cover isn't a version. The one played most stands for them ("California Dreamin' (Single Version)" is the
  // one everybody knows), so nothing here depends on how a title is written. When the search itself names a
  // version ("symphony remix"), those stand on their own.
  const idsOf = (i) => (i.artists || []).map((a) => a.browseId || plainWords(a.name).join(' '));
  function foldVersions(scored, words) {
    const asked = words.filter((w) => OTHER_VERSION.test(w));
    const groups = [];
    for (const s of scored) {
      const own = versionPart(s.item.title), part = (own.match(/\b(pt|vol) \d+/) || [''])[0];
      const name = nameOf(s.item.title).join(' ') + ' ' + part, ids = idsOf(s.item);
      const alone = asked.some((w) => own.split(' ').includes(w));
      const g = !alone && name.trim() && groups.find((x) => !x.alone && x.name === name && x.ids.some((id) => ids.includes(id)));
      if (!g) { groups.push({ ...s, name, ids, alone, versions: [] }); continue; }
      // (The very same recording again, from the album and its deluxe edition, is left out.)
      const same = [g.item, ...g.versions].some((v) => plainWords(v.title).join(' ') === plainWords(s.item.title).join(' ')
        && (!lengthOf(v) || !lengthOf(s.item) || Math.abs(lengthOf(v) - lengthOf(s.item)) <= 2));
      if (!same) g.versions.push(s.item);
    }
    return groups;
  }

  // ---------- the order ----------
  // How many of the songs found must be an artist's or album's for it to lead over a song of the name.
  const CARD_SONGS = 3;
  // How many times more views a video needs than a song's plays to go before it.
  const MORE_WATCHED = 2;
  const once = () => { const seen = new Set(); return (i) => { const key = i.id || browseId(i); if (!key || seen.has(key)) return false; seen.add(key); return true; }; };

  // `answers`: the shelves of each search asked ({ all, songs, artists, albums, other }), any of them missing.
  // Gives { top, songs: [{ item, versions, related }], artists, albums, videos, playlists }.
  // YouTube Music's own order is often poor for a plain name: "Fairytale" led with a song of 2K plays,
  // "Tame Impala" with a song rather than the band, "Currents" with a remix. So results are sorted here: how
  // well each matches the words searched first, then how much it's played.
  function rank(answers, query) {
    const itemsOf = (shelves) => (shelves || []).flatMap((s) => s.items);
    const all = itemsOf(answers.all), found = itemsOf(answers.songs);
    const everything = [...found, ...all, ...itemsOf(answers.other), ...itemsOf(answers.artists), ...itemsOf(answers.albums)].filter(once());
    const of = (kind) => everything.filter((i) => kindOf(i) === kind);
    const songs = of('song'), videos = of('video');
    const pick = all.find((i) => i.pick) || null, pickKind = pick ? kindOf(pick) : '';
    const words = plainWords(query);

    // How much a song is played, counting its own music video's views ("Dreams pt. II": 13M plays, 137M views).
    const popularity = (i) => Math.max(playsOf(i) || 0, viewsOf(i) || 0, ...videos.filter((v) => isVersionOf(i, v)).map((v) => viewsOf(v) || 0));

    // 0: the song's name is what was searched, maybe with its artist ("Rammstein Sonne").
    // 0.3: its artist is only there as a guest ("One (feat. U2)" by Mary J. Blige, for "One U2").
    // 0.5: the same with the last word not finished ("blinding li").
    // 1: every word is in its name, artist or album (1.5 unfinished). 2: less related (in YouTube's order).
    // (After " - " comes a version, "Remastered 2011"; anything else there and it's "Artist - Name".)
    const tierOf = (i) => {
      const name = nameOf(i.title), last = words[words.length - 1];
      const dash = String(i.title).match(/\s-\s(.*)$/);
      const plain = !dash || plainWords(dash[1]).every((w) => VERSION_WORD.test(w) || words.some((q) => sameWord(q, w)));
      if (plain && name.length) {
        if (hasWords(words, name)) {
          if (hasWords(plainWords([...name, artistNames(i)].join(' ')), words)) return 0;
          if (hasWords(plainWords(i.title + ' ' + artistNames(i)), words)) return 0.3;
        }
        if (last && last.length > 1 && name.every((w) => words.some((q) => sameWord(q, w)) || w.startsWith(last)) && hasWords(plainWords(i.title + ' ' + artistNames(i)), words, true)) return 0.5;
      }
      const text = plainWords(i.title + ' ' + (i.subtitle || ''));
      return hasWords(text, words) ? 1 : hasWords(text, words, true) ? 1.5 : 2;
    };

    // Videos whose song isn't on YouTube Music, but which are what was searched: they go among the songs.
    // (Alexander Rybak's "Fairytale" was only there as videos for long, 156M views.) The name must be what was
    // searched, not a part of it: "Fairytale (LIVE)" in "Alexander Rybak - Fairytale (LIVE) | Norway".
    const lone = videos.filter((v) => !songs.some((i) => isVersionOf(i, v)));
    const isNamed = (v) => sidesOf(v).some((s) => sameWords(s, words));
    const videoSongs = lone.filter((v) => v === pick || isNamed(v)).map((v) => {
      const sides = sidesOf(v), by = sides.length > 1 ? sides.find((s) => s.length && !sameWords(s, words)) : null;
      // Its other uploads count with it ("fairytale - alexander rybak (slowed + reverb)").
      const uploads = by ? lone.filter((x) => isNamed(x) && hasWords(plainWords(x.title + ' ' + (x.subtitle || '')), by)) : [v];
      return { item: v, tier: isNamed(v) ? 0 : tierOf(v), pop: uploads.reduce((n, x) => n + (viewsOf(x) || 0), 0) / MORE_WATCHED };
    }).sort((a, b) => b.pop - a.pop);
    // (One of them is enough: the rest are under Videos.)
    const videoSong = videoSongs.find((s) => s.item === pick && s.tier < 2) || videoSongs[0];

    const scored = [...songs.map((item) => ({ item, tier: words.length ? tierOf(item) : 2, pop: popularity(item) })), ...(videoSong ? [videoSong] : [])]
      .map((s, at) => ({ ...s, at }));
    const namedPop = Math.max(0, ...scored.filter((s) => s.tier < 1).map((s) => s.pop));
    // The song YouTube puts first in both its answers, played far more than any named just what was
    // searched, is the one meant: "hello from the other side" is Adele's Hello, not a song of 2K plays called that.
    const first = songs[0] && found[0] === songs[0] ? songs[0] : null;
    const agreed = first && pick && (pick === first || pick.id === first.id || (pickKind === 'video' && isVersionOf(first, pick))) ? first : null;
    for (const s of scored) {
      if (s.tier < 1 || s.pop < 1e6) continue;
      // A song whose name holds every word searched, played far more than any named just that, is the one
      // meant: "Rhinestone" is Rhinestone Eyes (343M plays), as on YouTube, not a "Rhinestone" of 75K (2026-12-05).
      if (s.pop >= namedPop * 100 && hasWords(nameOf(s.item.title), words, true)) s.tier = 0;
      if (s.item === agreed && s.pop >= namedPop * 20) { s.tier = 0; s.meant = true; }
    }
    // Words from the lyrics ("la lalalalal tonight we party"): no song is named with them, and YouTube found
    // the song by its words. The songs whose own video it found too go first (YouTube's order among them):
    // On The Floor, there as its official video, had gone under songs that merely share "tonight" and
    // "party" (2026-12-04). (Its name without what's in brackets: "On The Floor (Radio Edit)" is the song of
    // "On The Floor (Official Music Video)".)
    if (words.length >= 3 && !scored.some((s) => s.tier < 2)) {
      const sungIn = (i, v) => { const t = plainWords(v.title + ' ' + (v.subtitle || '')), a = (i.artists || [])[0]; return !!a && nameOf(i.title).length > 0 && hasWords(t, nameOf(i.title)) && hasWords(t, plainWords(a.name)); };
      scored.forEach((s) => { if (videos.some((v) => v !== s.item && sungIn(s.item, v))) { s.tier = 1.9; s.meant = true; } });
    }
    const played = (s) => (s.tier < 1.9 ? s.pop : 0);
    scored.sort((a, b) => a.tier - b.tier || played(b) - played(a) || a.at - b.at);
    const isRelated = (s) => {
      if (s.meant || s.tier < 2) return true;
      const text = plainWords(s.item.title + ' ' + (s.item.subtitle || ''));
      return words.filter((w) => text.some((t) => sameWord(w, t))).length >= Math.ceil(words.length / 2);
    };
    const groups = foldVersions(scored, words).map((g) => ({ item: g.item, versions: g.versions, tier: g.tier, pop: g.pop, related: isRelated(g) }));
    // A song that's only another version of one not found here (a remix) goes after the songs named the same.
    const best = groups[0] && groups[0].tier < 1.9 ? groups[0] : null;

    // An artist or album named what was searched leads when the songs found are theirs ("Tame Impala",
    // "Currents"; YouTube's own pick for "Currents" was a little-known band called Currents) or when no
    // song is named that. A single named like its song doesn't: the song leads.
    // Which is meant, of several of the name, goes by how much their songs found are played.
    // An artist whose name isn't finished ("imagine drag") counts when YouTube picks them too.
    const byArtist = (i, ids) => (i.artists || []).some((a) => a.browseId && ids.includes(a.browseId));
    const theirs = (c) => {
      const id = browseId(c), by = (c.artists || []).map((a) => a.browseId);
      return songs.filter((i) => (kindOf(c) === 'artist' ? byArtist(i, [id])
        : i.album && (i.album.browseId === id || (byArtist(i, by) && sameWords(nameOf(i.album.name), nameOf(c.title))))));
    };
    const cards = !words.length ? [] : [...of('artist'), ...of('album')]
      .filter((c) => sameWords(nameOf(c.title), words) || sameWords(plainWords(c.title), words) || (kindOf(c) === 'artist' && c.pick && startsName(nameOf(c.title), words)))
      .map((c, at) => { const t = theirs(c); return { c, at, t, n: t.length, plays: t.reduce((n, i) => n + popularity(i), 0) }; })
      .sort((a, b) => b.plays - a.plays || b.n - a.n || a.at - b.at);
    const card = cards[0];
    // (Over a song of the name, too, when the card's songs are played more and it isn't that song's single:
    // "Random Access Memories" by Daft Punk, not a 66-play song called that.)
    const isSingle = card && kindOf(card.c) === 'album' && /^\s*(single|ep)\b/i.test(String(card.c.subtitle || ''));
    const leads = !!card && (!best || (!isSingle && (card.n >= CARD_SONGS
      || best.tier >= 1 || (card.plays > best.pop && !card.t.includes(best.item)))));

    let songGroups = groups;
    if (leads) {
      // Its songs first under it, most played first ("Currents": The Less I Know The Better, not other
      // songs called Currents).
      const its = groups.filter((g) => card.t.includes(g.item)).sort((a, b) => b.pop - a.pop).map((g) => ({ ...g, related: true }));
      songGroups = [...its, ...groups.filter((g) => !card.t.includes(g.item))];
    }
    const top = leads ? card.c : songGroups.length ? songGroups[0].item : pickKind && pickKind !== 'other' ? pick : of('artist')[0] || of('album')[0] || videos[0] || of('playlist')[0] || null;

    // Artists: named what was searched, then those of the top result, then YouTube's order.
    const topIds = top ? (kindOf(top) === 'artist' ? [browseId(top)] : (top.artists || []).map((a) => a.browseId)) : [];
    const inOrder = (items, score) => items.map((i, at) => ({ i, at, s: score(i) })).sort((a, b) => b.s - a.s || a.at - b.at).map((x) => x.i);
    const named = (i) => (sameWords(nameOf(i.title), words) ? 2 : hasWords(plainWords(i.title), words, true) ? 1 : 0);
    // (Bands nobody plays share the name of every famous song.)
    const audience = (i) => count(i.subtitle, 'monthly audience|subscribers?') || 0;
    const artists = inOrder(of('artist'), (i) => (topIds.includes(browseId(i)) ? 4 : 0) + (audience(i) >= 1e4 || i.pick ? named(i) : -1));
    const albumOf = top && top.album && top.album.browseId;
    const albums = inOrder(of('album'), (i) => (i === top ? 8 : 0) + (albumOf && browseId(i) === albumOf ? 4 : 0) + (byArtist(i, topIds) ? 2 : 0) + named(i) / 2);
    return {
      top, songs: songGroups, artists, albums,
      videos: videos.filter((v) => !videoSong || v !== videoSong.item), playlists: of('playlist'),
      topIsSong: !!top && !!top.id, topVersions: top && songGroups[0] && songGroups[0].item === top ? songGroups[0].versions : [],
    };
  }

  return { plainWords, sameWord, sameWords, hasWords, startsName, nameOf, kindOf, isEpisode, viewsOf, playsOf, songsFirst, isVersionOf, isOtherVersion, otherPartSpelling, foldVersions, rank };
})();

if (typeof module !== 'undefined') module.exports = SearchRank;
