'use strict';

// Artists as they're shown. Spotify lists a duo and then each of its two again ("Macklemore & Ryan Lewis,
// Macklemore, Ryan Lewis"): everyone is named once. Only what's shown: lyrics and saved timing go by the names
// as they came.
const ArtistNames = (() => {
  const fold = (s) => String(s).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  function once(text) {
    const all = String(text || ''), parts = all.split(/\s*,\s+/);
    if (parts.length < 2) return all;
    const kept = parts.filter((p, i) => p && parts.findIndex((q) => fold(q) === fold(p)) === i);
    // A name made of others that are listed too: those others are in it already.
    const inside = new Set();
    kept.forEach((p) => {
      const members = p.split(/\s+(?:&|\+|x|and|und|i)\s+/i).map(fold);
      if (members.length > 1 && members.every((m) => kept.some((q) => q !== p && fold(q) === m))) members.forEach((m) => inside.add(m));
    });
    return kept.filter((p) => !inside.has(fold(p))).join(', ');
  }

  // Guests named in a song's or an album's name: "Symphony (feat. Zara Larsson)", "Symphony ft. Zara Larsson",
  // "Symphony (with Zara Larsson)".
  const GUEST = /\s*[([]\s*(feat\.?|ft\.?|featuring|with)\s+([^()[\]]+)[)\]]|\s+(feat\.|ft\.|featuring)\s+([^()[\]|]+?)(?=\s+[-–—|]\s|\s*[([|]|\s*$)/gi;
  const JOINING = /^(?:and|und|et|i|y|x|the|feat|ft|featuring|with)$/;
  const VERSION = /\b(?:(?:re)?mix|remixed|version|edit|live|acoustic)\b/i;
  const words = (s) => fold(s).normalize('NFKD').replace(/\p{M}/gu, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  function without(name, goes) {
    const all = String(name || '');
    return all.replace(GUEST, (whole, a, inside, b, bare) => (goes((a || b).toLowerCase(), inside || bare) ? '' : whole)).trim() || all;
  }
  const allNamed = (artist) => {
    const known = new Set(words(artist));
    return (who) => { const w = words(who).filter((x) => !JOINING.test(x)); return !!w.length && w.every((x) => known.has(x)); };
  };
  // A song's name without the guests the line of artists names already. One named nowhere else stays.
  const song = (title, artist) => { const named = allNamed(artist); return without(title, (word, who) => named(who)); };
  // An album's name without its guests ("with" can also be part of a name: only for someone among the artists).
  const album = (name, artist) => {
    const named = allNamed(artist);
    return without(name, (word, who) => named(who) || (word !== 'with' && !VERSION.test(who)));
  };
  // An album can be named after its artist (Boney M.'s "Boney M.", Metallica's "Metallica"): in a line of both,
  // "Boney M. · Boney M." says the name once. Only what's shown, as above: the album keeps its name everywhere else.
  const plain = (s) => words(s).join(' ') || fold(s); // (a name of signs alone, "!!!", has no words)
  function line(text) {
    const parts = String(text || '').split(/(\s+[•·]\s+)/); // (every second one is the mark between two)
    return parts.filter((p, i) => {
      const at = i + (i % 2); // (a mark goes with the part after it)
      return at < 2 || !parts[at].trim() || plain(parts[at]) !== plain(parts[at - 2]);
    }).join('');
  }
  return { once, song, album, line };
})();
if (typeof module !== 'undefined') module.exports = ArtistNames;
