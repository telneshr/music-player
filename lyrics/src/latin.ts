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
const GREEK = /[Ͱ-Ͽἀ-῿]/;
const CYRILLIC = /[Ѐ-ӿ]/;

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

/** Does this text use letters that toLatin would change? */
export function hasOtherLetters(text: string | null | undefined): boolean {
  return !!text && (GREEK.test(text) || CYRILLIC.test(text));
}

export function toLatin(text: string | null | undefined): string {
  let s = String(text || '');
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
