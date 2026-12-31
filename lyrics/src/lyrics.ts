/* From an LRCLIB record to lines ready to show: labels, translations, filled holes, word timing. */
import { parseLRC, parseLyricsfile, splitTranslations, borrowedTr } from './parse.ts';
import { backgroundFlags, estimateWords, EST, leadingParens, lyricsLang, songRate, syllables } from './estimate.ts';
import { applyAnchors, applyMoves, timingEnd } from './timing.ts';
import { hasSynced } from './record.ts';
import { joinedLines } from './join.ts';
import { cleanText, LEAD_LABEL, lineLike, norm, REPEAT_MARK, SECTION, sungPart, writtenSpeakers } from './text.ts';
import type { Item, Line, LrcRecord, LyricsModel, Media, Word } from './types.ts';

export const MUSIC_END = '$end'; // the key of a music part at the end of the song (a line key always ends in #n)
export const MUSIC_AFTER_MIN = 1.5, MUSIC_END_MIN = 2; // seconds a music part put by hand needs
export const GAP_MIN = 5; // seconds of silence before showing the "•••" indicator

// Lines that only say who sings next ("Ana i Marko", "[Ana]", "Marko:") aren't sung:
// they become a small label on the following line. Section headers ("[Chorus]") are dropped.
const LABEL_JOIN = new Set(['i', 'and', 'und', 'y', 'e', 'et', 'x', 'feat', 'ft', 'featuring', 'with', 'sa', 'all', 'both', 'svi', 'oba', 'oboje', 'zajedno']);
// What the lyrics say but no one sings is left out: a heading written out ("Ref.", "Pripjev x2"), a repeat
// mark alone or at a line's end ("x4"), a heading's name at its start ("Ref: ..."). A line marked to be
// sung again keeps its last word lit through the repeats, as long as the mark was timed (the AI does).
// A line of only dots or music marks ("...", "…", "♪") stands for a part with no singing, as an empty line
// does: LRCLIB's own cleaned-up copy leaves them out, so its lyrics showed a break there, while the AI's timing
// (made on the plain LRC) showed "..." (2026-12-11, Ego).
const BREAK_MARK = /^[\s.…·•*~♪♫♩♬-]+$/u;
export function dropMarks(lines: Line[]): Line[] {
  const out: Line[] = [];
  for (const l of lines) {
    if (l.text && BREAK_MARK.test(l.text) && /[.…♪♫♩♬]/u.test(l.text)) { out.push({ t: l.t, text: '' }); continue; }
    const text = sungPart(l.text || '');
    if (text == null) continue;
    if (text === l.text) { out.push(l); continue; }
    let words = l.words;
    if (words && words.length > 1) {
      words = words.slice();
      const last = words[words.length - 1];
      if (REPEAT_MARK.test(last.text.trim()) && words.slice(0, -1).some((w) => /\p{L}/u.test(w.text))) {
        words.pop();
        const prev = words[words.length - 1], to = last.end ?? null;
        if (to != null && to > prev.t) words[words.length - 1] = { ...prev, end: Math.max(prev.end ?? 0, to) };
      }
      if (words.length > 1 && LEAD_LABEL.test(words[0].text.trim())) words.shift();
    }
    out.push({ ...l, text, words });
  }
  return out;
}

export function singerLabels(lines: Line[], r: LrcRecord | null, media: Pick<Media, 'title' | 'artist'>): Line[] {
  const names = new Set<string>();
  const feat = String(media.title || '').match(/\b(?:feat\.?|ft\.?|featuring|with)\s+([^\)\]]+)/i);
  // (The upload's artist only when it is the player's: some uploads carry a made-up artist, and
  // a sung line could then pass for a singer's name.)
  const playerArtist = norm(media.artist || '');
  const upArtist = r && r.artistName && (!playerArtist || norm(r.artistName).split(' ').some((t) => t.length >= 3 && playerArtist.split(' ').includes(t))) ? r.artistName : '';
  for (const src of [media.artist, upArtist, feat && feat[1]]) {
    for (const t of norm(src || '').split(' ')) if (t.length >= 2 && !LABEL_JOIN.has(t)) names.add(t);
  }
  // Speakers the lyrics name themselves, though not credited ("Ana:" before her part, "Marko: ..."),
  // where they name two or more (not in lyrics from Unison or Better Lyrics, which mark their own).
  if (!(r && r.unison)) for (const n of writtenSpeakers(lines.map((l) => l.text || ''))) names.add(n);
  if (!names.size) return lines;
  const isLabel = (txt: string) => {
    const bare = txt.replace(/^[\[\(]|[\]\)]:?$|:$/g, '');
    // A name called out ("Akon!", Smack That; "Ana?"; "Marko...") is sung: labels carry no such marks.
    if (/[!?…]\s*$|\.\.\s*$/.test(bare)) return false;
    const t = norm(bare);
    if (!t) return false;
    const toks = t.split(' ');
    if (toks.length > 6 || !toks.some((x) => names.has(x)) || !toks.every((x) => names.has(x) || LABEL_JOIN.has(x))) return false;
    // A name said twice ("Ana, Ana") is sung, not a label.
    const named = toks.filter((x) => names.has(x));
    return new Set(named).size === named.length;
  };
  // A bare name on a line of its own (no brackets, no colon) can just as well be sung: an artist
  // calling out their own name. It only counts as a label where the lyrics name their singers
  // anyway (two or more different labels in the song), never with real word timing (a label has
  // no words to time), and never in lyrics from Unison or Better Lyrics, which mark their singers
  // themselves.
  const whoIn = (label: string) => [...new Set(norm(label).split(' ').filter((x) => names.has(x)))].sort().join(' ');
  const labels = new Set<string>();
  for (const l of lines) {
    const txt = (l.text || '').trim();
    if (!txt) continue;
    if (SECTION.test(txt)) {
      const named = txt.match(/:\s*([^\]\)]+)[\]\)]?$/);
      if (named && isLabel(named[1])) labels.add(whoIn(named[1]));
      continue;
    }
    const lead = txt.match(/^([^:]{2,40}):\s+(.+)$/);
    if (isLabel(txt)) labels.add(whoIn(txt));
    else if (lead && isLabel(lead[1])) labels.add(whoIn(lead[1]));
  }
  const bareNames = labels.size >= 2 && !(r && r.unison);
  const MARKED = /^[\[\(]|[\]\)]:?$|:$/;
  const labelLine = (l: Line, txt: string) => isLabel(txt) && (MARKED.test(txt) || (bareNames && !(l.words && l.words.length)));
  // Singer colours: each named singer gets a colour (in order of appearance) that carries on to
  // the following lines until the next label; lines for several singers at once stay white.
  const order: string[] = [];
  const colourOf = (label: string): number | null => {
    const who = [...new Set(norm(label).split(' ').filter((x) => names.has(x)))];
    if (who.length !== 1) return who.length ? -1 : null;
    let i = order.indexOf(who[0]); if (i < 0) { order.push(who[0]); i = order.length - 1; }
    return i % 4;
  };
  // Each singer's part goes on until the next label, a heading, or a break in the lyrics (an empty
  // line: a pause in the music, or between verses): their lines carry their name (speaker), for sides.
  const out: Line[] = []; let who = '', sc: number | null = null, speaker = '';
  const one = (label: string) => (colourOf(label) != null && colourOf(label)! >= 0 ? label.trim() : '');
  for (const l of lines) {
    const txt = (l.text || '').trim();
    if (!txt) { speaker = ''; sc = null; out.push(l); continue; }
    if (SECTION.test(txt)) {
      // "[Chorus: Ana]" names the singer; a bare "[Chorus]" ends the previous singer's part.
      const named = txt.match(/:\s*([^\]\)]+)[\]\)]?$/);
      if (named && isLabel(named[1])) { who = named[1].trim(); sc = colourOf(who); speaker = one(who); } else { sc = null; speaker = ''; }
      continue;
    }
    if (labelLine(l, txt)) { who = txt.replace(/^[\[\(]\s*|\s*[\]\)]:?$|\s*:$/g, ''); sc = colourOf(who); speaker = one(who); continue; }
    const m = txt.match(/^([^:]{2,40}):\s+(.+)$/);
    if (m && isLabel(m[1])) {
      // (Its timed words go on without the name: the line starts where its first sung word does.)
      const k = m[1].trim().split(/\s+/).length;
      const words = l.words && l.words.length > k ? l.words.slice(k) : null;
      sc = colourOf(m[1]); speaker = one(m[1]);
      out.push({ ...l, t: words ? words[0].t : l.t, text: cleanText(m[2]), words, who: m[1].trim(), sc, speaker });
      who = '';
      continue;
    }
    const sp = speaker ? { speaker } : {};
    if (who) { out.push({ ...l, who, sc, ...sp }); who = ''; continue; }
    out.push(sc != null ? { ...l, sc, ...sp } : speaker ? { ...l, ...sp } : l);
  }
  // Colours tell singers apart: with fewer than two of them named, a colour would only tint the
  // whole song (one stray label at the start did that).
  if (new Set(out.filter((l) => l.sc != null && l.sc >= 0).map((l) => l.sc)).size < 2) return out.map((l) => (l.sc != null ? { ...l, sc: null } : l));
  return out;
}

const sylCount = (text: string, lang: string) => (text.match(/\S+/g) || []).reduce((a, w) => a + syllables(w, lang), 0);

// A line sung on after the next one starts (a held note, a second voice) stays lit for as long as
// its own timing says, unless that's so little it wouldn't show, or so much it's surely a mistake.
const HOLD_MIN = 0.1, HOLD_MAX = 15;

// As on Unison: the second and third singers on the right, the first on the left, and in the middle
// everyone together (v1000) or someone who isn't one of the singers (v2000, "other": Somebody's
// Watching Me, 2026-12-01, where it went left). Only in a real duet: a song with one singer stays centred.
// (Any singer after the first is on the right: v4 and on are more singers on the right, set by hand.)
const onRight = (l: Line) => { const n = Number((l.agent || '').slice(1)); return n >= 2 && n < 1000; };
export const inMiddle = (agent: string | undefined) => !agent || Number(agent.slice(1)) >= 1000;
// Lyrics that name their speakers instead (or speakers named by hand before): the first one named on the
// left, the others on the right, lines no one in particular sings in the middle. Places set by hand (left,
// right, middle: an agent) are kept even with no one on the other side; other lines go by their names.
function sidesOf(lines: Line[]): (l: Line) => Item['side'] {
  const solo = lines.filter((l) => l.text && !inMiddle(l.agent));
  const byAgent = lines.some((l) => l.handSide) || (solo.some(onRight) && !solo.every(onRight));
  const order = [...new Set(lines.filter((l) => l.text && l.speaker && !l.agent).map((l) => norm(l.speaker)))];
  const byName = order.length >= 2;
  if (!byAgent && !byName) return () => undefined;
  return (l) => (l.agent ? (byAgent && !inMiddle(l.agent) ? (onRight(l) ? 'right' : 'left') : undefined)
    : byName && l.speaker ? (norm(l.speaker) === order[0] ? 'left' : 'right') : undefined);
}

// Turn raw timed lines into display items: fill line ends, word ends, and silence gaps.
export function buildItems(lines: Line[], duration: number, music?: Record<string, boolean> | null): Item[] {
  const items: Item[] = [];
  // Music parts put by hand (by line key, see speakerKeys; MUSIC_END for the end of the song).
  const mKeys = music && Object.keys(music).length ? speakerKeys(lines) : null;
  const mKey = new Map<Line, string>();
  if (mKeys) lines.forEach((l, i) => { if (mKeys[i]) mKey.set(l, mKeys[i]); });
  const lastText = mKeys ? [...lines].reverse().find((l) => l.text) : undefined;
  const sideOf = sidesOf(lines);
  const lang = lyricsLang(lines);
  const rate = songRate(lines.filter((l) => l.text !== ''), lang);
  const src = lines.filter((l, i) => !(l.text === '' && lines[i + 1] && lines[i + 1].t - l.t < 2.5));
  // The pace of this part of the song: a slow sung chorus between fast rap verses isn't sung at
  // the rap's pace (the fill raced 1-2 s ahead there). Lines nearby that follow each other closely
  // tell; the song's own pace is the floor.
  const lineRate = new Map<Line, number>();
  if (EST.localW > 0) {
    const tl = src.filter((l) => l.text);
    const per = tl.map((l, i) => {
      const n = tl[i + 1]; if (!n) return null;
      const syl = sylCount(l.text, lang), dt = n.t - l.t;
      return syl >= 4 && dt > 0.4 && dt < 12 ? dt / syl : null;
    });
    tl.forEach((l, i) => {
      const near = per.slice(Math.max(0, i - EST.localW), i + EST.localW + 1).filter((x): x is number => x != null).sort((a, b) => a - b);
      if (near.length < 3) return;
      const loc = near[Math.floor((near.length - 1) * EST.localQ)] * EST.rateMul;
      if (loc > EST.localMin * rate) lineRate.set(l, Math.min(EST.localMax * rate, Math.min(0.6, loc))); // only a clearly slower part
    });
  }
  // A line that comes back (a chorus) is sung alike every time: the shortest time any of its copies
  // has before the next line also bounds how long it's sung where a pause follows it.
  const spans = new Map<string, number[]>();
  src.forEach((l, i) => {
    if (!l.text || l.end != null || !src[i + 1]) return;
    const k = norm(l.text);
    if (k.includes(' ')) (spans.get(k) || spans.set(k, []).get(k)!).push(src[i + 1].t - l.t);
  });
  const repeatSpan = (l: Line) => {
    const s = spans.get(norm(l.text));
    if (!s || s.length < 2) return Infinity;
    const [a, b] = [...s].sort((x, y) => x - y);
    return a >= 0.6 * b ? a : b; // (a copy far tighter than the others is more likely a timing slip)
  };
  for (let i = 0; i < src.length; i++) {
    const l = src[i];
    const next = src[i + 1];
    const nextT = next ? next.t : (duration > l.t ? duration : l.t + 6);
    if (l.text === '') {
      if (nextT - l.t >= GAP_MIN - 1) items.push({ t: l.t, end: nextT, gap: true });
      continue;
    }
    let end = l.end != null && l.end > l.t ? Math.min(l.end, nextT) : nextT;
    // No end time and no empty line before a long wait: the line is surely over well before the
    // next one, so the gap in between (a solo, an instrumental break) gets the indicator too.
    let openGap = false;
    if (l.end == null && (!next || next.text !== '')) {
      const syl = sylCount(l.text, lang);
      const lastWord = l.words && l.words.length ? l.words[l.words.length - 1].t + 1.5 : 0;
      const sungEnd = Math.max(l.t + Math.max(2.5, syl * rate * 1.5 + 0.8), lastWord);
      if (nextT - sungEnd >= GAP_MIN + 1) { end = sungEnd; openGap = true; }
    }
    const ownEnd = Math.max(l.end ?? 0, ...(l.words || []).map((w) => w.end ?? 0));
    const until = next && next.text !== '' && ownEnd - nextT >= HOLD_MIN ? Math.min(ownEnd, nextT + HOLD_MAX) : undefined;
    const sungTo = until ?? end;
    let words: Word[] | null = null;
    if (l.words && l.words.length) {
      const lw = l.words;
      words = lw.map((w, j) => {
        const nw = lw[j + 1];
        let we = w.end != null && w.end > w.t ? w.end : (nw ? nw.t : sungTo);
        if (!nw && we - w.t > 2.5) we = w.t + Math.min(2.5, Math.max(0.4, sungTo - w.t));
        return { t: w.t, end: Math.max(we, w.t + 0.05), text: w.text, ...(w.syl ? { syl: w.syl } : {}) };
      });
      // Real word timing covers background vocals too: they keep the highlight, just a little smaller.
      const ws = words;
      backgroundFlags(ws.map((w) => w.text)).forEach((b, j) => { if (b) ws[j].bgTimed = true; });
    }
    // Guessed word times, or (better) word times borrowed from a word-split upload of the same recording.
    const span = l.end == null ? repeatSpan(l) : Infinity;
    const est: Word[] | null = words || l.fill ? null : l.borrowed && l.borrowed.length === (l.text.match(/\S+\s*/g) || []).length
      ? l.borrowed.map((w, j, a) => {
        if (w.bg) return { t: w.t, end: Math.max(w.t + 0.1, Math.min(sungTo, w.end as number)), text: w.text, bg: true };
        const nx = a.slice(j + 1).find((x) => !x.bg);
        return { t: w.t, end: nx ? nx.t : Math.min(sungTo, w.t + Math.max(0.4, syllables(w.text, lang) * rate + 0.3)), text: w.text };
      })
      : estimateWords(l.text, l.t, span < end - l.t - 0.3 ? l.t + span : sungTo, lineRate.get(l) || rate, lang);
    // Parentheses that open the line (and aren't all of it) keep the highlight, a little smaller.
    const ws = words || est, lp = ws ? leadingParens(ws.map((w) => w.text)) : 0;
    if (ws && lp && lp < ws.length) for (let j = 0; j < lp; j++) if (!ws[j].bg) ws[j].bgTimed = true;
    items.push({ t: l.t, end, until, side: sideOf(l), speaker: l.speaker || '', text: l.text, tr: l.tr || '', who: l.who || '', sc: l.sc ?? null, fill: !!l.fill, words, est });
    let gapped = false;
    if (l.end != null && next && next.t - l.end >= GAP_MIN && next.text !== '') {
      items.push({ t: l.end, end: next.t, gap: true }); gapped = true;
    } else if (openGap) {
      items.push({ t: end, end: nextT, gap: true }); gapped = true;
    }
    // A music part put here by hand: after the line, or (the last line) up to the song's end.
    if (!gapped && music && mKey.has(l)) {
      const isLast = l === lastText;
      if (isLast ? music[MUSIC_END] : music[mKey.get(l)!]) {
        const nt = isLast ? null : src.slice(i + 1).find((x) => x.text);
        const to = isLast ? duration : nt ? nt.t : 0;
        // the line's last word if it was timed, else where the line ends, else an estimate
        const from = words && words.length ? Math.max(...words.map((w) => w.end as number)) : l.end != null ? l.end : est && est.length ? Math.max(...est.map((w) => w.end as number)) : l.t + Math.max(2.5, sylCount(l.text, lang) * rate * 1.5 + 0.8);
        const nextGap = src[i + 1] && src[i + 1].text === '' && nextT - src[i + 1].t >= GAP_MIN - 1; // (an empty line's gap is already there)
        if (!nextGap && to - from >= (isLast ? MUSIC_END_MIN : MUSIC_AFTER_MIN) && from > l.t) {
          const it = items[items.length - 1];
          if (it.end > from) it.end = from;
          items.push({ t: from, end: to, gap: true });
        }
      }
    }
  }
  if (items.length && items[0].t >= 4) items.unshift({ t: 0.6, end: items[0].t, gap: true });
  return items;
}

// Sections the timed upload left out (a verse and two choruses missing, the next line timed
// where the missing part starts): when a more complete text of the song is known, put the missing
// lines into the hole. Their timing is a guess (spacing copied from where the same lines are sung
// elsewhere in the song, otherwise estimated), so they're shown quieter and without the word fill.
const HOLE_MIN = 12;
export function fillHoles(lines: Line[], full: string | undefined): Line[] {
  if (!full) return lines;
  const P = String(full).split(/\r?\n/).map((x) => sungPart(cleanText(x)) || '').filter((x) => x && !SECTION.test(x) && !/^[\[\(].*[\]\)]$/.test(x));
  const S = lines.map((_, i) => i).filter((i) => lines[i].text);
  const n = S.length, m = P.length;
  if (!n || m < n + 3 || n * m > 90000) return lines;
  const same = (i: number, j: number) => lineLike(lines[S[i]].text, P[j]) >= 0.8;
  const W = m + 1, dp = new Uint16Array((n + 1) * W);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    const k = i * W + j;
    dp[k] = Math.max(dp[k + W], dp[k + 1], same(i, j) ? dp[k + W + 1] + 1 : 0);
  }
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < n && j < m;) {
    const k = i * W + j;
    if (same(i, j) && dp[k] === dp[k + W + 1] + 1) { pairs.push([i, j]); i++; j++; }
    else if (dp[k + W] >= dp[k + 1]) i++; else j++;
  }
  const lang = lyricsLang(lines);
  const rate = songRate(lines.filter((l) => l.text), lang);
  // How long a line usually lasts: from where it's sung elsewhere in the timed lines, else estimated.
  const span = (text: string) => {
    for (let q = 0; q + 1 < n; q++) {
      const a = lines[S[q]], b = lines[S[q + 1]];
      if (lineLike(a.text, text) >= 0.8 && b.t - a.t > 0.5 && b.t - a.t < 8) return b.t - a.t;
    }
    return Math.max(1.2, sylCount(text, lang) * rate * 1.35 + 0.5);
  };
  const out = lines.map((l) => ({ ...l }));
  const adds: Line[] = [];
  for (let q = 0; q + 1 < pairs.length; q++) {
    const [ia, ja] = pairs[q], [ib, jb] = pairs[q + 1];
    if (ib !== ia + 1 || jb - ja < 3) continue; // at least two lines missing between neighbours
    const missing = P.slice(ja + 1, jb);
    const A = out[S[ia]], B = out[S[ib]], C = ib + 1 < n ? out[S[ib + 1]] : null;
    const need = missing.reduce((a, t) => a + span(t), 0);
    let from: number, to: number;
    if (B.t - A.t >= HOLE_MIN && B.t - A.t >= need * 0.5) {
      from = A.t + span(A.text); to = B.t;                       // the hole is right there
    } else if (C && B.t - A.t < 8 && C.t - B.t >= HOLE_MIN + span(B.text)) {
      // The line after the missing part got the time where the hole starts: move it to just
      // before the line that follows it, and fill the hole before it.
      from = B.t; B.t = C.t - span(B.text); B.end = null; B.words = null; to = B.t;
    } else continue;
    if (to - from < 2) continue;
    const f = Math.min(1.35, (to - from) / need); // no fast-forwarding; a long hole leaves a pause at its end
    let at = from;
    missing.forEach((text, k) => {
      adds.push({ t: at, end: null, text, words: null, fill: true, who: k === 0 ? 'Not timed on LRCLIB' : '' });
      at += span(text) * f;
    });
  }
  if (!adds.length) return lines;
  return out.concat(adds).sort((x, y) => x.t - y.t);
}

// Move every time of a parsed entry by sh seconds (an upload of another version whose extra
// length is at the start, e.g. a longer intro), dropping lines that would start before 0.
export function shiftLines(lines: Line[], sh: number): Line[] {
  if (!sh) return lines;
  const mv = (ws: Word[] | null | undefined) => ws ? ws.map((w) => ({ ...w, t: w.t + sh, end: w.end != null ? w.end + sh : w.end, ...(w.syl ? { syl: w.syl.map(([at, t]): [number, number] => [at, t + sh]) } : {}) })) : ws;
  return lines.map((l) => ({ ...l, t: l.t + sh, end: l.end != null ? l.end + sh : l.end, words: mv(l.words), borrowed: mv(l.borrowed) }))
    .filter((l) => l.t >= 0);
}
// Borrowed word times (see borrowWordTimes), paced between them at this song's speed.
function withAnchors(lines: Line[], r: LrcRecord): Line[] {
  if (!r || !r.anchors || !r.anchors.length) return lines;
  const lang = lyricsLang(lines);
  return applyAnchors(lines, r.anchors, songRate(lines.filter((l) => l.text), lang), lang);
}

function emptyModel(): LyricsModel {
  return { kind: 'none', items: [], plain: [], hasWords: false, source: '', matchDuration: 0, trackId: 0, shift: 0, timingEnd: 0, fit: false };
}

/** Each line's key for speakers set by hand: its words, and which time they come (a chorus comes back). '' for no words. */
export function speakerKeys(lines: { text?: string }[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((l) => {
    const k = norm(l.text || '');
    if (!k) return '';
    const n = (seen.get(k) || 0) + 1;
    seen.set(k, n);
    return k + '#' + n;
  });
}

// Speakers set by hand (by line key) over what the lyrics say: a place (an agent: v1 left, v2 right, v3
// and v4 more singers on the right, v1000 the middle), or from before, a name ('' for no one in
// particular). A place shows no name; with two or more singers placed, each gets a colour. A name: each
// part's first line carries it as its label, and with two or more speakers each gets a colour. (A line for
// several singers named by the lyrics, and "Not timed on LRCLIB", keep their label.)
export const PLACE = /^v\d{1,4}$/;
export function setSpeakers(lines: Line[], set?: Record<string, string> | null): Line[] {
  if (!set || !Object.keys(set).length) return lines;
  const keys = speakerKeys(lines), own = (i: number) => !!keys[i] && Object.prototype.hasOwnProperty.call(set, keys[i]);
  const out = lines.map((l, i): Line => {
    if (!own(i)) return l;
    const v = set[keys[i]];
    return PLACE.test(v) ? { ...l, agent: v, handSide: true, speaker: '' } : { ...l, speaker: v };
  });
  const order = [...new Set(out.filter((l) => l.text && l.speaker).map((l) => norm(l.speaker)))];
  const placed = new Set(out.filter((l) => l.text && l.handSide && !inMiddle(l.agent)).map((l) => l.agent));
  let prev = '';
  return out.map((l, i) => {
    if (!l.text) { prev = ''; return l; }
    if (l.handSide) { prev = ''; return l.fill ? l : { ...l, who: '', sc: placed.size >= 2 && !inMiddle(l.agent) ? (Number(l.agent!.slice(1)) - 1) % 4 : null }; }
    const s = l.speaker ? norm(l.speaker) : '';
    const first = !!s && s !== prev;
    prev = s;
    if (l.fill) return l;
    if (!s) return l.sc === -1 && !own(i) ? l : { ...l, who: '', sc: null };
    return { ...l, who: first ? l.speaker! : '', sc: order.length >= 2 ? order.indexOf(s) % 4 : null };
  });
}

// A source's lines as they're shown: names and headings read, translations split off, holes filled.
const asShown = (lines: Line[], r: LrcRecord, media: Pick<Media, 'title' | 'artist'>): Line[] =>
  fillHoles(borrowedTr(splitTranslations(singerLabels(dropMarks(shiftLines(lines, r.shift || 0)), r, media), true), r), r.full);
/** The same, from the record (see join.ts). None: not timed, or not readable. */
export function shownLines(r: LrcRecord, media: Pick<Media, 'title' | 'artist'>): Line[] {
  let lines: Line[] = [];
  try { lines = (r.lyricsfile && parseLyricsfile(r.lyricsfile)?.lines) || []; } catch { /* (its plain LRC, then) */ }
  if (!lines.length && r.syncedLyrics) lines = parseLRC(r.syncedLyrics);
  return asShown(withAnchors(applyMoves(lines, r.moves), r), r, media);
}

/** Everything the view needs to show this record's lyrics. */
export function buildLyrics(r: LrcRecord | null, media: Media, speakers?: Record<string, string> | null, music?: Record<string, boolean> | null): LyricsModel {
  const lyr = emptyModel();
  lyr.matchDuration = r && r.duration ? r.duration : 0;
  lyr.trackId = r && r.id ? r.id : 0;
  lyr.shift = r && r.shift ? r.shift : 0;
  lyr.timingEnd = r && hasSynced(r) ? timingEnd(r) : 0;
  lyr.fit = !!(r && r.fit);
  if (r && r.unison) lyr.credit = r.unison;
  if (r && r.mine) lyr.mine = r.mine;
  if (!r) return lyr;
  if (r.instrumental) { lyr.kind = 'instrumental'; return lyr; }
  const dur = media.duration || r.duration || 0;
  // (Joined lyrics were read as each source's own when they were joined.)
  const prep = (lines: Line[]) => buildItems(setSpeakers(r.joined ? shiftLines(joinedLines(lines, r), r.shift || 0) : asShown(lines, r, media), speakers), dur, music);
  let lfPlain: string | null = null;
  if (r.lyricsfile) {
    try {
      const lf = parseLyricsfile(r.lyricsfile);
      if (lf && lf.instrumental) { lyr.kind = 'instrumental'; return lyr; }
      if (lf && !lf.lines.length && lf.plain) lfPlain = lf.plain;
      if (lf && lf.lines.length) {
        lyr.items = prep(withAnchors(applyMoves(lf.lines, r.moves), r));
        lyr.hasWords = lyr.items.some((x) => x.words);
        lyr.kind = 'synced'; lyr.source = 'lyricsfile';
        return lyr;
      }
    } catch (e) { console.warn('Lyricsfile parse failed, falling back to LRC', e); }
  }
  if (r.syncedLyrics) {
    const lines = withAnchors(applyMoves(parseLRC(r.syncedLyrics), r.moves), r);
    if (lines.length) {
      lyr.items = prep(lines);
      lyr.hasWords = lyr.items.some((x) => x.words);
      lyr.kind = 'synced'; lyr.source = 'lrc';
      return lyr;
    }
  }
  const plain = r.plainLyrics || lfPlain;
  if (plain) {
    lyr.plain = splitTranslations(String(plain).split(/\r?\n/).flatMap((t) => { const s = sungPart(cleanText(t)); return s == null ? [] : [{ text: s }]; }), false);
    lyr.kind = 'plain';
    return lyr;
  }
  return lyr;
}
