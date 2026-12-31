/* Japanese kana in Latin letters: Hepburn, the usual way for song words, with long vowels written out as
   the kana has them (とうきょう "toukyou"), since each is a beat of its own when it's sung. */

const ROWS: Record<string, string> = {
  あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o', か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko', が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go',
  さ: 'sa', し: 'shi', す: 'su', せ: 'se', そ: 'so', ざ: 'za', じ: 'ji', ず: 'zu', ぜ: 'ze', ぞ: 'zo', た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to',
  だ: 'da', ぢ: 'ji', づ: 'zu', で: 'de', ど: 'do', な: 'na', に: 'ni', ぬ: 'nu', ね: 'ne', の: 'no', は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho',
  ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be', ぼ: 'bo', ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po', ま: 'ma', み: 'mi', む: 'mu', め: 'me', も: 'mo',
  や: 'ya', ゆ: 'yu', よ: 'yo', ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro', わ: 'wa', ゐ: 'i', ゑ: 'e', を: 'o', ん: 'n', ゔ: 'vu',
  ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o', ゃ: 'ya', ゅ: 'yu', ょ: 'yo', ゎ: 'wa', ゕ: 'ka', ゖ: 'ke',
};
const SMALL = /[ぁぃぅぇぉゃゅょゎ]/;
const PARTICLES: Record<string, string> = { は: 'wa', へ: 'e', には: 'niwa', では: 'dewa', とは: 'towa' };
const WHOLE: Record<string, string> = { こんにちは: 'konnichiwa', こんばんは: 'konbanwa' };
// Endings the browser's word list cuts off the word they belong to.
const ENDINGS = /^(?:た|て|ちゃう?|ちゃった|じゃう|ます|まし|ました|ませ|ません|ない|なかっ|なく|なきゃ|たい|たく|たら|たり|れる|られる|せる|させる|れ|られ|せ|ば|した|う|よう|ん|さ|く|き|い|かっ)$/;

export const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const plain = (s: string) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

/** Kana in its beats, each with its reading: きゃ is one, and っ goes with the one after it. */
export function readKana(text: string): { text: string; latin: string }[] {
  const s = plain(text), out: { text: string; latin: string }[] = [];
  let at = 0, double = false;
  for (let i = 0; i < s.length;) {
    if (s[i] === 'っ') { double = true; i++; continue; }
    let n = 1, r: string;
    if (s[i] === 'ー') r = (out[out.length - 1]?.latin || '').match(/[aeiou](?=[^aeiou]*$)/)?.[0] || '';
    else {
      r = ROWS[s[i]] ?? s[i];
      if (s[i + 1] && SMALL.test(s[i + 1]) && !SMALL.test(s[i])) {
        const small = ROWS[s[i + 1]], y = small[0] === 'y';
        const stem = r.slice(0, -1);
        if (y && /i$/.test(r) && r.length > 1) { r = /^(?:sh|ch|j)$/.test(stem) ? stem + small.slice(1) : stem + small; n = 2; }
        else if (y) { r = stem + small; n = 2; } // (デュ, フュ)
        else if (s[i] === 'う') { r = 'w' + small; n = 2; }
        else if (r.length > 1 && r.slice(-1) !== small) { r = (s[i] === 'く' ? 'kw' : s[i] === 'ぐ' ? 'gw' : stem) + small; n = 2; }
      }
      if (s[i] === 'ん' && s[i + 1] && /^[aiueoy]/.test(ROWS[s[i + 1]] || '')) r = "n'";
    }
    if (double) { if (/^[bcdfghjkmpqrstvwz]/.test(r)) r = (r.startsWith('ch') ? 't' : r[0]) + r; double = false; }
    i += n;
    out.push({ text: text.slice(at, i), latin: r });
    at = i;
  }
  if (at < text.length) { if (out.length) out[out.length - 1].text += text.slice(at); else out.push({ text: text.slice(at), latin: '' }); }
  return out;
}

/** One Japanese word written in kana, as it's said: "は" alone is the particle, said "wa" (not where a
 *  line begins: there it's the start of a word). */
export function readKanaWord(word: string, first = false): { text: string; latin: string }[] {
  const said = WHOLE[word] || (!first && PARTICLES[word]);
  if (!said) return readKana(word);
  const parts = readKana(word), last = parts[parts.length - 1];
  last.latin = last.text === 'は' ? 'wa' : 'e';
  return parts;
}

let words: Intl.Segmenter | null | undefined;
const HAN = /[\p{Script=Han}々]$/u;
const LITTLE = /^(?:[がをにはへともでのやかなだねよ]|から|まで|より|だけ|だった|だろう?|なら|なんて|って|ほど|しか|さえ|では|には|とは|にも|でも|とも|への|での|など|です|でし.*|じゃ.*|する|しな.*|すれ.*|でき.*|こそ|たち|ごと|まま|ばかり|みたい|いる|いた|いて|ある|あっ.*|ない|なる|なっ.*)$/;
const VERB = /(?:ない|なく|なかった|なきゃ|なくて|ます|ました|ません|ず|た|て|る|う|ば|たい|ちゃう|よう|たら|って|いで|れ)$/;
const HELPS = /^([っんい]?[てで])((?:くれ|くだ|いる|いた|いて|いく|いっ|いな|しま|きた|きて|ほし|ゆく|おい|おく|みる|みた|みて|もら|あげ).*)$/;
/** The words of a stretch of kanji and kana: the ends of a verb go with its kanji (戻|らない), what helps it stands
 *  alone (教えて くれた). */
export function japaneseWords(run: string): string[] {
  const out: string[] = [];
  for (const w of kanaWords(run)) {
    const i = out.length - 1, last = out[i] || '', help = HELPS.exec(w);
    const stem = HAN.test(last), begun = !stem && /\p{Script=Han}/u.test(last) && !LITTLE.test(w);
    if (help && (stem || begun)) { out[i] += help[1]; out.push(help[2]); }
    else if ((stem && /^[ぁ-ゖ]/.test(w) && !LITTLE.test(w) && (w.length <= 2 || VERB.test(w))) || (begun && /^(?:ず|ぬ|え|け|せ|て|で|ば|ます|ました|ません|なかった|ない|なく|たい)$/.test(w)) || (last === 'だ' && w === 'ろう')) out[i] += w;
    else out.push(w);
  }
  return out;
}

/** Kana in words (the browser knows them), for the spaces Japanese is written without. */
export function kanaWords(run: string): string[] {
  if (words === undefined) { try { words = new Intl.Segmenter('ja', { granularity: 'word' }); } catch { words = null; } }
  if (!words) return [run];
  const out: string[] = [];
  const all = [...words.segment(run)].map((s) => s.segment);
  // (がい|ない is が いない.)
  all.forEach((s, i) => { if (/^[がはも]い$/.test(s) && /^(?:な[いくか]|ま[すせ])/.test(all[i + 1] || '')) { all[i] = s[0]; all[i + 1] = 'い' + all[i + 1]; } });
  for (const [i, segment] of all.entries()) {
    const last = out[out.length - 1];
    // (をした, がない, にいた: a word of its own after a particle. ように, ような: too.)
    if (((segment.length > 1 || segment === 'い') && /^[をがはもとへに]$/.test(last || '')) || (segment === 'よう' && /^(?:に|な|だ|で|の)/.test(all[i + 1] || ''))) out.push(segment);
    else if (last && (/[っッ]$/.test(last) || (segment === 'で' && /ない$/.test(last)) || ENDINGS.test(segment) || /^[ーっッぁぃぅぇぉゃゅょァィゥェォャュョ]/.test(segment))) out[out.length - 1] += segment;
    else out.push(segment);
  }
  return out;
}
