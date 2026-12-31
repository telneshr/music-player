/* Cyrillic and Greek shown in Latin letters (ported from the wallpaper's "Show in Latin letters"). */

// The Serbian/Bosnian/Montenegrin standard, plus the extra letters of Macedonian, Russian,
// Ukrainian, Belarusian and Bulgarian.
const CYR: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', ђ: 'đ', е: 'e', ж: 'ž', з: 'z', и: 'i', ј: 'j', к: 'k', л: 'l', љ: 'lj', м: 'm',
  н: 'n', њ: 'nj', о: 'o', п: 'p', р: 'r', с: 's', т: 't', ћ: 'ć', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'č', џ: 'dž', ш: 'š',
  ѓ: 'ǵ', ќ: 'ḱ', ѕ: 'dz', ё: 'jo', й: 'j', щ: 'šč', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'ju', я: 'ja', є: 'je', і: 'i', ї: 'ji', ґ: 'g', ў: 'ŭ',
};
// Greek (simplified ELOT 743): letter pairs first, then single letters; accents dropped.
const GRK2: Record<string, string> = { 'ου': 'ou', 'αυ': 'av', 'ευ': 'ev', 'ηυ': 'iv', 'γγ': 'ng', 'γκ': 'gk', 'γχ': 'nch', 'γξ': 'nx' };
const GRK: Record<string, string> = {
  α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x', ο: 'o',
  π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o',
};
export const GREEK = /[Ͱ-Ͽἀ-῿]/;
export const CYRILLIC = /[Ѐ-ӿ]/;

// Cyrillic and Greek letters drawn exactly like Latin ones. Some uploads (and some AI replies) have
// one inside a Latin word, a Cyrillic "е" in "love" or a "ѕ" in "bastu", invisible on screen.
const LOOKALIKE: Record<string, string> = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', ѕ: 's', і: 'i', ј: 'j', ԁ: 'd', һ: 'h', ԛ: 'q', ԝ: 'w',
  А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', Х: 'X', У: 'Y', Ѕ: 'S', І: 'I', Ј: 'J',
  ο: 'o', ν: 'v', Α: 'A', Β: 'B', Ε: 'E', Ζ: 'Z', Η: 'H', Ι: 'I', Κ: 'K', Μ: 'M', Ν: 'N', Ο: 'O', Ρ: 'P', Τ: 'T', Υ: 'Y', Χ: 'X',
};
const LATIN_LETTER = /[A-Za-zÀ-ɏ]/;
const isOther = (ch: string) => GREEK.test(ch) || CYRILLIC.test(ch);

/** Latin words with a lookalike Cyrillic or Greek letter inside, written in Latin letters only. A word
    with any other Cyrillic or Greek letter is left as it is: it's really in that alphabet. */
export function fixLookalikes(text: string): string {
  if (!text || !(GREEK.test(text) || CYRILLIC.test(text))) return text;
  return text.replace(/[\p{L}\p{M}]+/gu, (w) => {
    if (!LATIN_LETTER.test(w)) return w;
    let mixed = false;
    for (const ch of w) if (isOther(ch)) { if (!LOOKALIKE[ch]) return w; mixed = true; }
    return mixed ? [...w].map((ch) => LOOKALIKE[ch] ?? ch).join('') : w;
  });
}

function greekToLatin(s: string): string {
  // Accents off ("ά" -> "α"), keeping case; then letter pairs, then letters.
  const plain = s.normalize('NFD').replace(/[̀-ͯ]/g, '');
  let out = '';
  for (let i = 0; i < plain.length; i++) {
    const ch = plain[i], lo = ch.toLowerCase();
    const pair = lo + (plain[i + 1] || '').toLowerCase();
    let m: string | undefined, len = 1;
    if (GRK2[pair]) { m = GRK2[pair]; len = 2; }
    else if (pair === 'μπ' || pair === 'ντ') {
      const start = i === 0 || !/[Ͱ-Ͽ]/.test(plain[i - 1]);
      m = start ? (pair === 'μπ' ? 'b' : 'd') : (pair === 'μπ' ? 'mp' : 'nt');
      len = 2;
    }
    else m = GRK[lo];
    if (m === undefined) { out += ch; continue; }
    const cap = ch !== lo;
    const allCaps = cap && (plain[i + len] || '') !== (plain[i + len] || '').toLowerCase();
    out += !cap ? m : allCaps ? m.toUpperCase() : m[0].toUpperCase() + m.slice(1);
    i += len - 1;
  }
  return out;
}

/** Is any of this text written in Cyrillic or Greek, so that toLatin would change it? A lookalike letter
    in a Latin word doesn't count, nor a lone letter used as a sign ("Axwell Λ Ingrosso", "π"). */
export function hasOtherLetters(text: string | null | undefined): boolean {
  if (!text || !(GREEK.test(text) || CYRILLIC.test(text))) return false;
  return (fixLookalikes(text).match(/[\p{L}\p{M}]+/gu) || []).some((w) => [...w].filter(isOther).length >= 2);
}

export function toLatin(text: string | null | undefined): string {
  let s = fixLookalikes(String(text || '')); // (a lookalike "ѕ" stays "s", not "dz")
  if (GREEK.test(s)) s = greekToLatin(s);
  if (!CYRILLIC.test(s)) return s;
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i], lo = ch.toLowerCase(), m = CYR[lo];
    if (m === undefined) { out += ch; continue; }
    if (ch === lo || !m) { out += m; continue; }
    // Capital letter: "Љубав" -> "Ljubav", but "ЉУБАВ" -> "LJUBAV".
    const near = (s[i + 1] || '') + (s[i - 1] || '');
    const allCaps = near && near === near.toUpperCase() && near !== near.toLowerCase();
    out += allCaps ? m.toUpperCase() : m[0].toUpperCase() + m.slice(1);
  }
  return out;
}
