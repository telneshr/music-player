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
  return { once };
})();
if (typeof module !== 'undefined') module.exports = ArtistNames;
