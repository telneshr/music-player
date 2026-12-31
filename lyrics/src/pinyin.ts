/* Chinese in Latin letters: pinyin with its tones, by pinyin-pro (MIT, github.com/zh-lx/pinyin-pro), which knows
   whole words, so 音乐 is "yīn yuè" and 快乐 "kuài lè". It knows words in simplified characters only: traditional
   ones (most songs from Taiwan) are read by their simplified form, which Windows gives (see AiLetters.cs). */
import { pinyin } from 'pinyin-pro';

let simple = new Map<string, string>();
/** Traditional characters and their simplified ones, in turn: "樂乐長长". */
export function setSimplified(pairs: string): void {
  const all = [...pairs];
  simple = new Map(Array.from({ length: all.length >> 1 }, (_, i) => [all[2 * i], all[2 * i + 1]]));
}

// 著 is 着 ("kàn zhe") in Taiwan's spelling, but for the few words it's its own character in.
const ZHU = /著(?=[名作称])|(?<=[名原显土编巨昭论专卓])著/gu;
// Characters Windows leaves alone or turns into a rare one.
const OWN = new Map([...'麼么麽么乾干後后妳你著着'].flatMap((c, i, all) => (i % 2 ? [] : [[c, all[i + 1]] as const])));
function simplified(run: string): string {
  const s = [...run.replace(/甚[麼么]/g, '什么').replace(ZHU, '\u0001')];
  return s.map((c, i) => (c === '\u0001' ? '著' : c === '乾' && s[i + 1] === '坤' ? c : OWN.get(c) ?? simple.get(c) ?? c)).join('');
}

/** The reading of each character, or null. */
export function readPinyin(run: string): string[] | null {
  const chars = [...simplified(run)];
  let out: string[];
  try { out = pinyin(chars.join(''), { type: 'array', toneType: 'symbol', toneSandhi: false }); } catch { return null; }
  if (out.length !== chars.length) return null;
  return out.every((r) => /\p{Script=Latin}/u.test(r)) ? out.map((r, i) => {
    const c = chars[i], before = chars[i - 1] || '', after = chars[i + 1] || '';
    // The little words it reads as if they stood alone.
    if (c === '地' && i > 1 && (before === chars[i - 2] || before === '然')) return 'de'; // (慢慢地, 突然地)
    if (c === '得' && r === 'dé' && i && !/[到了失意奖知罪分]/.test(after) && !/[值获取所应不难求赢]/.test(before)) return 'de'; // (跑得快)
    if (c === '只' && !/[一二两三四五六七八九十几每这那半数]/.test(before)) return 'zhǐ'; // ("only", not a count)
    if (c === '还' && /[给债钱]/.test(after)) return 'huán';
    if (c === '嗯') return 'en';
    if (c === '着' && /[执沉]/.test(before)) return 'zhuó';
    return r;
  }) : null;
}
