/* Korean in Latin letters: the Revised Romanization of Korean (South Korea's own standard, 2000), which
   writes words as they're said: sounds that change where two syllables meet are written changed
   (독립 "dongnip", 같이 "gachi", 좋다 "jota"). As the standard says, sounds that only get harder aren't
   (압구정 "apgujeong"). One reading per character, so each can light up at its own time. */

const L = ['g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's', 'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h'];
const V = ['a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i'];
// The letters under a syllable: what stays there, and what goes over to a following vowel.
const T: [stays: string, moves: string][] = [
  ['', ''], ['', 'g'], ['', 'kk'], ['g', 's'], ['', 'n'], ['n', 'j'], ['n', 'h'], ['', 'd'], ['', 'r'], ['l', 'g'], ['l', 'm'], ['l', 'b'], ['l', 's'],
  ['l', 't'], ['l', 'p'], ['l', 'h'], ['', 'm'], ['', 'b'], ['b', 's'], ['', 's'], ['', 'ss'], ['ng', ''], ['', 'j'], ['', 'ch'], ['', 'k'], ['', 't'], ['', 'p'], ['', 'h'],
];
// How they sound at the end of a word or before a consonant.
const END = ['', 'k', 'k', 'k', 'n', 'n', 'n', 't', 'l', 'k', 'm', 'l', 'l', 'l', 'p', 'l', 'm', 'p', 'p', 't', 't', 'ng', 't', 't', 'k', 't', 'p', 't'];
const NASAL: Record<string, string> = { k: 'ng', t: 'n', p: 'm' };
const BREATHED: Record<string, string> = { g: 'k', d: 't', b: 'p', j: 'ch' };
// Words said with a sound that isn't written, spelled here as they're said (the same number of characters).
const SAID: [RegExp, string][] = [
  [/꽃잎/g, '꼰닙'], [/나뭇잎/g, '나문닙'], [/풀잎/g, '풀립'], [/한여름/g, '한녀름'], [/첫여름/g, '천녀름'], [/서울역/g, '서울력'], [/깻잎/g, '깬닙'], [/밟([고는지다])/g, '밥$1'],
];

export const HANGUL = /[가-힣]/;

/** The reading of each character of a Korean word (nothing but whole syllables, 가 to 힣). */
export function readHangul(word: string): string[] {
  for (const [re, as] of SAID) word = word.replace(re, as);
  const s = [...word].map((c) => { const n = c.charCodeAt(0) - 0xac00; return { l: L[Math.floor(n / 588)], v: V[Math.floor(n / 28) % 21], t: n % 28, end: '' }; });
  s.forEach((a, i) => {
    a.end = END[a.t];
    const b = s[i + 1];
    if (!b || !a.t) return;
    const [stays, moves] = T[a.t], h = moves === 'h';
    if (b.l === '' && a.t !== 21) {
      // Before a vowel the last letter goes over to it; ㅎ goes silent; ㄷ and ㅌ before "i" are said "j" and "ch".
      const i1 = b.v === 'i' || b.v === 'yeo';
      a.end = h && stays === 'n' ? '' : h && stays === 'l' ? '' : stays === 'g' ? 'k' : stays === 'b' ? 'p' : stays;
      b.l = h ? (stays === 'n' ? 'n' : stays === 'l' ? 'r' : '') : i1 && moves === 'd' ? 'j' : i1 && moves === 't' ? 'ch' : moves;
    } else if (h && BREATHED[b.l]) { a.end = stays; b.l = BREATHED[b.l]; }
    else if (h && b.l === 's') a.end = stays;
    else if (h && b.l === 'n') { a.end = stays === 'l' ? 'l' : 'n'; if (stays === 'l') b.l = 'l'; }
    else if (b.l === 'h' && NASAL[a.end]) {
      // ㅎ joins the sound before it.
      const said = a.end === 'k' ? 'k' : a.end === 'p' ? 'p' : moves === 'j' || moves === 'ch' || (moves === 'd' && b.v === 'i') ? 'ch' : 't';
      a.end = moves && stays === 'l' ? 'l' : '';
      b.l = said;
    } else if (b.l === 'h' && a.t === 5) { a.end = 'n'; b.l = 'ch'; }
    else if (NASAL[a.end] && (b.l === 'n' || b.l === 'm')) a.end = NASAL[a.end];
    else if (NASAL[a.end] && b.l === 'r') { a.end = NASAL[a.end]; b.l = 'n'; }
    else if ((a.end === 'm' || a.end === 'ng') && b.l === 'r') b.l = 'n';
    else if (a.end === 'n' && b.l === 'r') { a.end = 'l'; b.l = 'l'; }
    else if (a.end === 'l' && (b.l === 'n' || b.l === 'r')) b.l = 'l';
    else if (a.t === 9 && b.l === 'g') a.end = 'l';
  });
  return s.map((a) => a.l + a.v + a.end);
}
