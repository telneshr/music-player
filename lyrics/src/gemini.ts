/* Optional Gemini help: naming messy titles, and translating lyrics.
   The API key is handed over by the host at runtime and kept in memory only: never written to
   storage, never logged. */
import type { FetchLike } from './lrclib.ts';
import type { Store } from './cache.ts';
import { placeWords, type JaWord } from './japanese.ts';
import { cleanText, norm, plainlyNotIn, sameLine } from './text.ts';

export const AI_MODELS = ['gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-latest'];
// (3.6 before the latest: that one, 3.8 on 2026-12-23, took 48 s to say it was overloaded. 3.5 is 3.6 by now.)
export const AI_BIG_MODELS = ['gemini-3.6-flash', 'gemini-flash-latest', 'gemini-pro-latest'];
// Translations go to the Lite models first: with the same careful instructions they translated a whole
// song in 2 to 4 s on 2026-11-07, where the fuller models think first and took 11 to 12 s, and their
// free allowance runs out after a few songs a day. A Lite model that doesn't know the language hands
// the lines back, and another one is asked then (see translate).
// 3.1 Lite goes first: on 2026-12-23, six of the user's songs (five Balkan, one French) were scored blind by two
// reviewers, out of 10: 3.1 Lite 8.4, 3.5 Lite 8.1, Mistral Medium 6.3, Mistral Small 5.5; the Lites took 4 to 8 s,
// Mistral 5 to 14 s. Each Lite has 500 free requests a day, the fuller ones 20. Gemini Helium scored like 3.1 Lite
// on the one song scored, but took 55 to 82 s, and Gemini 4 Hydrogen was overloaded every time.
export const TR_MODELS = ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.6-flash', 'gemini-flash-latest'];
// For a song handed back unchanged: the other Lite is quick and often knows better, then the fuller ones.
export const TR_AGAIN_MODELS = ['gemini-3.5-flash-lite', ...AI_BIG_MODELS];
// Explaining a line is asked for by hand, one at a time, and needs the meaning understood, so the
// fuller models go first. "latest" is the newest model, which is often the busiest, so the one
// before it comes next.
// (Gemini 4 Argon has no free allowance: on 2026-11-05 Google answered "limit: 0" for it.)
export const EXPLAIN_MODELS = ['gemini-flash-latest', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models/';
// Mistral (a second key, optional): the same questions, asked in its own words. Small first where
// Gemini's Lite models go first, Medium first where the fuller ones do.
const MISTRAL_ENDPOINT = 'https://api.mistral.ai/v1/chat/completions';
export const MISTRAL_SMALL_FIRST = ['mistral-small-latest', 'mistral-medium-latest'];
export const MISTRAL_BIG_FIRST = ['mistral-medium-latest', 'mistral-small-latest'];
// DeepSeek (a third key, optional). Flash first for everything: on 2026-12-23 it was the newer of the two
// (V4.1 of December, where Pro was V4 of August), and the cheaper one. It thinks before answering unless
// told not to, so it's told not to: a song took 41 to 87 s with thinking, even set to low, and 9 to 20 s without.
const DEEPSEEK_ENDPOINT = 'https://api.deepseek.com/chat/completions';
/** Whose model it is, as shown under a translation: Gemini, Mistral or DeepSeek ('' when it isn't known). */
export const aiTitle = (model: string | undefined) => (/^gemini/.test(model || '') ? 'Gemini' : /^mistral/.test(model || '') ? 'Mistral' : /^deepseek/.test(model || '') ? 'DeepSeek' : '');
export const DEEPSEEK_MODELS = ['deepseek-flash', 'deepseek-v4-pro'];
// A key they reject, or one with no credit left (402: also every free Mistral plan's key from 2027-01-01),
// rests this long before it's tried again.
const CHAT_KEY_REST_MS = 10 * 60 * 1000, CHAT_PAY_REST_MS = 60 * 60 * 1000;
// How long one model may take. A whole song's translation is long; the others are short answers.
const NAME_LIMIT_MS = 15000, TRANSLATE_LIMIT_MS = 45000, EXPLAIN_LIMIT_MS = 20000;
// An overloaded model usually stays that way for a good while.
const BUSY_REST_MS = 30 * 60 * 1000;
// A model past its allowance for the day says so again until Google's daily reset, after taking up to
// several seconds to say it; one past its allowance for the minute is fine again soon.
const DAY_LIMIT_REST_MS = 60 * 60 * 1000, MINUTE_LIMIT_REST_MS = 60 * 1000;

/** Who can answer, best translator first: the same six songs scored blind on 2026-12-23 gave Gemini 3.1 Lite 8.3 of 10,
 *  DeepSeek Flash 7.6 (thinking first 7.3, Pro 6.6) and Mistral Medium 6.3 (in a round of its own). */
export type AiName = 'gemini' | 'mistral' | 'deepseek';
export const AI_NAMES: AiName[] = ['gemini', 'deepseek', 'mistral'];
type ChatName = 'mistral' | 'deepseek';
const CHAT_TITLES = { mistral: 'Mistral', deepseek: 'DeepSeek' };

export interface Candidate { t: string; a: string; ai?: boolean }

/** Gemini's answer schema (OBJECT, ARRAY…, propertyOrdering) as JSON Schema, for Mistral. */
export function toJsonSchema(s: any): any {
  if (!s || typeof s !== 'object') return s;
  if (Array.isArray(s)) return s.map(toJsonSchema);
  const out: any = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === 'propertyOrdering' || k === 'nullable') continue;
    if (k === 'type' && typeof v === 'string') out.type = v.toLowerCase();
    else if (k === 'properties' && v && typeof v === 'object') out.properties = Object.fromEntries(Object.entries(v).map(([n, x]) => [n, toJsonSchema(x)]));
    else if (k === 'items') out.items = toJsonSchema(v);
    else out[k] = v;
  }
  if (s.nullable && typeof out.type === 'string') out.type = [out.type, 'null'];
  return out;
}

export class Gemini {
  private key = '';
  private readonly chat = { mistral: { key: '', restUntil: 0, problem: '' }, deepseek: { key: '', restUntil: 0, problem: '' } };
  /** Who is asked first, if there's a key for it; the others answer when it can't. */
  first: AiName = 'gemini';
  private model: string | null = null;
  private cooldownUntil = 0;
  problem = '';
  private readonly fetchFn: FetchLike;
  private readonly now: () => number;

  private readonly store: Store;
  private readonly busyUntil = new Map<string, number>();
  private readonly modelLimitMs?: number;

  constructor(store: Store, opts: { fetch?: FetchLike; now?: () => number; modelLimitMs?: number } = {}) {
    this.store = store;
    this.modelLimitMs = opts.modelLimitMs;
    this.fetchFn = opts.fetch || ((url, init) => globalThis.fetch(url, init as RequestInit) as any);
    this.now = opts.now || (() => Date.now());
  }

  /** Sets (or with '' / null, clears) the key. Kept in memory only. */
  setKey(key: string | null | undefined): void {
    const k = String(key || '').trim();
    if (k === this.key) return;
    this.key = k; this.cooldownUntil = 0; this.model = null; this.problem = '';
  }
  /** Mistral's or DeepSeek's key, the same way. */
  setChatKey(who: ChatName, key: string | null | undefined): void {
    const k = String(key || '').trim();
    if (k !== this.chat[who].key) this.chat[who] = { key: k, restUntil: 0, problem: '' };
  }
  get enabled(): boolean { return AI_NAMES.some((n) => this.has(n)); }
  has(who: AiName): boolean { return !!(who === 'gemini' ? this.key : this.chat[who].key); }

  // Whichever key comes first answers; when it can't (no key, rejected, busy, out of credit), the other.
  // `fuller`: Mistral answers with its bigger model first (unless said, when Gemini's Lite models don't go first).
  private async call(body: any, models: string[], limitMs: number, signal?: AbortSignal, fuller = !/lite/.test(models[0] || '')): Promise<{ data?: any; model?: string; problem?: string }> {
    if (!this.enabled) return { problem: 'No Gemini key' };
    const order = [this.first, ...AI_NAMES.filter((n) => n !== this.first)];
    let first: { problem?: string } | null = null;
    for (const p of order) {
      if (!this.has(p)) continue;
      const r = p === 'gemini' ? await this.callGemini(body, models, limitMs, signal) : await this.callChat(p, body, fuller, limitMs, signal);
      if (!r.problem) { this.problem = ''; return r; }
      first ??= r;
    }
    return { problem: (this.problem = (first && first.problem) || 'No answer') };
  }

  // Mistral and DeepSeek are asked the same way, a chat with one message. (A key changed meanwhile has a new `me`.)
  private async callChat(who: ChatName, body: any, fuller: boolean, limitMs: number, signal?: AbortSignal): Promise<{ data?: any; model?: string; problem?: string }> {
    const me = this.chat[who], name = CHAT_TITLES[who], deep = who === 'deepseek';
    if (this.now() < me.restUntil) return { problem: me.problem || `${name} is resting` };
    const g = (body && body.generationConfig) || {};
    let text = ((body && body.contents) || []).flatMap((c: any) => c.parts || []).map((p: any) => p.text || '').join('\n');
    // (An answer that isn't an object goes in one: {"items": …}.)
    let schema = g.responseSchema ? toJsonSchema(g.responseSchema) : null;
    const wrapped = !!schema && schema.type !== 'object';
    if (wrapped) schema = { type: 'object', properties: { items: schema }, required: ['items'] };
    const list = deep ? DEEPSEEK_MODELS : fuller ? MISTRAL_BIG_FIRST : MISTRAL_SMALL_FIRST;
    // (DeepSeek takes no schema of its own: it's told the shape, and has to be told it's JSON.)
    if (deep) text += '\n\nAnswer with one JSON object only' + (schema ? ', in the shape this JSON Schema gives:\n' + JSON.stringify(schema) : '.');
    let limited = false, busy = false;
    for (const m of list) {
      const ctl = new AbortController();
      let tooSlow = false;
      const timer = setTimeout(() => { tooSlow = true; ctl.abort(); }, this.modelLimitMs ?? limitMs);
      const passOn = () => ctl.abort();
      signal?.addEventListener('abort', passOn);
      try {
        const res = await this.fetchFn(deep ? DEEPSEEK_ENDPOINT : MISTRAL_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Bearer ' + me.key },
          body: JSON.stringify({
            model: m, messages: [{ role: 'user', content: text }],
            temperature: typeof g.temperature === 'number' ? g.temperature : 0.2,
            max_tokens: Math.min(Number(g.maxOutputTokens) || 4096, 32768),
            ...(deep ? { thinking: { type: 'disabled' } } : {}),
            response_format: schema && !deep ? { type: 'json_schema', json_schema: { name: 'answer', schema, strict: false } } : { type: 'json_object' },
          }),
          signal: ctl.signal,
        });
        if (res.status === 401 || res.status === 403) { me.restUntil = this.now() + CHAT_KEY_REST_MS; return { problem: (me.problem = `${name} key rejected`) }; }
        if (res.status === 402) { me.restUntil = this.now() + CHAT_PAY_REST_MS; return { problem: (me.problem = deep ? 'DeepSeek needs credit' : 'Mistral needs credit (its free plan has no API use from 2027)') }; }
        if (res.status === 429) { limited = true; continue; }
        if (res.status >= 500) { busy = true; continue; }
        if (!res.ok) continue; // (a model this key can't use: the next one)
        let j;
        try { j = await res.json(); } catch (e) { if (tooSlow || (signal && signal.aborted)) throw e; return { problem: `${name} answer unreadable` }; }
        try {
          const c = j.choices?.[0]?.message?.content;
          // (Its answer: text, or pieces of it, a model that thinks first putting its thoughts apart.)
          const said = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x: any) => x && x.type === 'text').map((x: any) => x.text || '').join('') : '';
          const data = JSON.parse(said);
          me.problem = '';
          return { data: wrapped ? data.items : data, model: m };
        } catch { return { problem: `${name} answer unreadable` }; }
      } catch (e) {
        if (signal && signal.aborted) throw e;
        if (!tooSlow) return { problem: (me.problem = `${name} unreachable`) };
        busy = true;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', passOn);
      }
    }
    if (limited) { me.restUntil = this.now() + 60000; return { problem: (me.problem = `${name} rate limit, try again in a minute`) }; }
    return { problem: (me.problem = busy ? `${name} is overloaded, try again in a moment` : `No ${name} model available`) };
  }

  // An overloaded model can take over a minute just to say so, so each gets a time limit, and one
  // that was just overloaded goes to the back of the line for a while.
  private async callGemini(body: unknown, models: string[], limitMs: number, signal?: AbortSignal): Promise<{ data?: any; model?: string; problem?: string }> {
    if (!this.key) return { problem: 'No Gemini key' };
    if (this.now() < this.cooldownUntil) return { problem: this.problem || 'Gemini is resting' };
    let limited = false, busy = false, forToday = true; // forToday: every model at its limit is there for the day
    const resting = (m: string) => (this.busyUntil.get(m) || 0) > this.now();
    for (const m of [...models.filter((x) => !resting(x)), ...models.filter(resting)]) {
      const ctl = new AbortController();
      let tooSlow = false;
      const timer = setTimeout(() => { tooSlow = true; ctl.abort(); }, this.modelLimitMs ?? limitMs);
      const passOn = () => ctl.abort();
      signal?.addEventListener('abort', passOn);
      try {
        const res = await this.fetchFn(ENDPOINT + encodeURIComponent(m) + ':generateContent', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.key }, body: JSON.stringify(body), signal: ctl.signal,
        });
        if (res.status === 429) { // each model has its own allowance: it waits at the back of the line
          limited = true;
          const txt = await res.text().catch(() => '');
          const day = /per ?day/i.test(txt);
          if (!day) forToday = false;
          this.busyUntil.set(m, this.now() + (day ? DAY_LIMIT_REST_MS : MINUTE_LIMIT_REST_MS));
          continue;
        }
        if (res.status === 401 || res.status === 403) { this.cooldownUntil = this.now() + 600000; return { problem: (this.problem = 'Gemini key rejected') }; }
        if (res.status === 503) { busy = true; this.busyUntil.set(m, this.now() + BUSY_REST_MS); continue; }
        if (!res.ok) {
          const txt = await res.text().catch(() => '');
          if (/API[_ ]?KEY/i.test(txt)) { this.cooldownUntil = this.now() + 600000; return { problem: (this.problem = 'Gemini key rejected') }; }
          continue; // model not available for this key: try the next one
        }
        let j;
        try { j = await res.json(); } catch (e) { if (tooSlow || (signal && signal.aborted)) throw e; return { problem: 'Gemini answer unreadable' }; }
        try {
          const text = ((j.candidates?.[0]?.content?.parts || []) as { text?: string }[]).map((p) => p.text || '').join('');
          const data = JSON.parse(text);
          this.problem = '';
          return { data, model: m };
        } catch { return { problem: 'Gemini answer unreadable' }; }
      } catch (e) {
        if (signal && signal.aborted) throw e;
        if (!tooSlow) return { problem: (this.problem = 'Gemini unreachable') };
        busy = true;
        this.busyUntil.set(m, this.now() + BUSY_REST_MS);
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', passOn);
      }
    }
    if (limited) { this.cooldownUntil = this.now() + 60000; return { problem: (this.problem = forToday && !busy ? 'Gemini has no free requests left today, try again tomorrow' : 'Gemini rate limit, try again in a minute') }; }
    return { problem: (this.problem = busy ? 'Gemini is overloaded, try again in a moment' : 'No Gemini model available') };
  }

  /** Titles like "Artist - Song (Official Video)": up to 3 likely songs, best first. */
  async identify(meta: { title: string; artist: string; album: string }, signal?: AbortSignal): Promise<Candidate[]> {
    if (!this.enabled) return [];
    const ck = 'ai:' + norm(meta.artist) + '|' + norm(meta.title);
    const cached = this.store.get<{ list: Candidate[] }>(ck);
    if (cached && Array.isArray(cached.list)) return cached.list;
    const prompt =
      'A desktop media player reports this "now playing" info. It may come from YouTube or a browser, ' +
      'so the title and artist can be messy (channel names, "Official Video", "Artist - Title" in the title, etc.).\n' +
      `Title: ${meta.title}\nArtist: ${meta.artist || '(none)'}\nAlbum: ${meta.album || '(none)'}\n\n` +
      'Identify the song. Return up to 3 likely matches, best first, as the official song title and the primary ' +
      'performing artist as they would appear on Spotify. Keep the title in the language the info is in; do not ' +
      'translate it. Leave out "Official Video", "Lyrics", "Remastered", years and featured artists. ' +
      'If this clearly is not a song (podcast, video, stream), return an empty list.';
    const out = await this.call({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0, maxOutputTokens: 256, responseMimeType: 'application/json',
        responseSchema: { type: 'ARRAY', items: { type: 'OBJECT', properties: { title: { type: 'STRING' }, artist: { type: 'STRING' } }, required: ['title', 'artist'] } },
      },
    }, this.model ? [this.model] : AI_MODELS, NAME_LIMIT_MS, signal);
    if (out.model && aiTitle(out.model) === 'Gemini') this.model = out.model; // (only ever asked of Gemini)
    if (!Array.isArray(out.data)) return [];
    const list = (out.data as unknown[])
      .filter((x): x is { title: string; artist?: string } => !!x && typeof (x as any).title === 'string' && (x as any).title.trim())
      .slice(0, 3)
      .map((x) => ({ t: cleanText(x.title), a: cleanText(x.artist || ''), ai: true }));
    this.store.set(ck, { list, at: this.now() });
    return list;
  }

  /** Translates the lines that aren't in `lang` already. `sung` is the whole song as it's sung, repeats
      and all, so the model can follow it; `whole` is every line there is to translate.
      Returns { line: translation } (only real translations), the language Gemini says the lines are
      in, or a problem. Lines are numbered so that a skipped one can't shift the rest onto wrong lines.
      Before any line, the model has to say what the song is about and what its tricky phrases mean:
      an answer is written from start to finish, so the translations then follow from that. */
  async translate(lines: string[], lang: string, song: { title: string; artist: string }, whole: string[] = lines, sung: string[] = whole): Promise<{ t: Record<string, string>; language: string; by: string } | { problem: string }> {
    const ask = (list: string[], models: string[], again = false) => this.call({
      contents: [{ role: 'user', parts: [{ text:
        `Translate the lyrics of the song "${song.title}" by ${song.artist || 'unknown artist'} into ${lang}, the way a careful ` +
        `human translator would for someone following along.\n` +
        `The whole song comes first, in the order it is sung. Read all of it before translating anything, and use what ` +
        `you know about this song and artist.\n` +
        `Answer in this order.\n` +
        `"language": the language or languages the song is in.\n` +
        `"about": two or three sentences in ${lang} on what the song is about: who is speaking, to whom, what is going on ` +
        `between them, and the tone (angry, teasing, sad, ironic).\n` +
        `"meanings": the words and phrases a word-for-word translation would get wrong, each with what it ` +
        `means in this song: slang, idioms, wordplay, double meanings, and ordinary words whose sense depends on the ` +
        `situation (a word that can be a quarrel or a payment, a period or a rule). Look for them line by line, and leave ` +
        `out plain contractions and spellings. At most twelve, the ones that matter most.\n` +
        `"lines": one entry for every number n, with the language that line is in, then otherWords, then its translation.\n` +
        `Every translation has to fit "about" and "meanings": a word with several senses takes the one that fits the ` +
        `situation, and what a line says is what the speaker means by it there. A sentence can run across several lines: ` +
        `translate it as one sentence and give each line its part. Translate what a line means rather than word for word, ` +
        `in natural ${lang}, so slang, idioms and wordplay become what they really mean. Translate what is said, not a ` +
        `comment on it: slang for a thing becomes the ${lang} word or slang for that same thing. ` +
        `Stay faithful: don't add, soften or censor anything, and don't shorten a line if that loses meaning. ` +
        `Lines can be in different languages (a verse in one, a chorus or a single line in another).\n` +
        `otherWords lists the words of that one line that are not ` +
        `${lang}, judged word by word and not by the lines around it. Any variety or spelling of ${lang} (such as British ` +
        `or American English), slang, contractions and informal spellings are ${lang}, so they aren't listed, and neither ` +
        `are names or sounds like "oh oh". A line that is mostly names still has its other words listed and translated. ` +
        `If otherWords is empty the translation is an empty string: never reword a line ` +
        `that is in ${lang}, even in a verse in another language. Don't skip, merge or move lines.\n` +
        (again ? `These lines came back without a translation before. Translate each one unless it really is already in ${lang}; a line in ${lang} stays an empty string, even if it's spelled another way.\n` : '') +
        `\nThe whole song, as it is sung:\n${JSON.stringify(sung)}\n\nThe lines to translate:\n` +
        JSON.stringify(list.map((text, i) => ({ n: i + 1, text }))) }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 32768, responseMimeType: 'application/json',
        responseSchema: { type: 'OBJECT', properties: { language: { type: 'STRING' }, about: { type: 'STRING' }, meanings: { type: 'ARRAY', items: { type: 'STRING' } }, lines: { type: 'ARRAY', items: { type: 'OBJECT', properties: { n: { type: 'INTEGER' }, language: { type: 'STRING' }, otherWords: { type: 'ARRAY', items: { type: 'STRING' } }, translation: { type: 'STRING' } }, required: ['n', 'language', 'otherWords', 'translation'], propertyOrdering: ['n', 'language', 'otherWords', 'translation'] } } }, required: ['language', 'about', 'meanings', 'lines'], propertyOrdering: ['language', 'about', 'meanings', 'lines'] } },
    }, models, TRANSLATE_LIMIT_MS, undefined, true);
    // A line Gemini says is in `lang` gets no translation, whatever it answered: a model can still
    // reword it ("wanna" as "want to"), which only repeats the line.
    const want = norm(lang).split(' ')[0];
    const inLang = (name: unknown) => {
      const parts = String(name || '').split(/,|\/|&|\band\b|\bor\b/i).map((p) => norm(p).split(' ')[0]).filter(Boolean);
      return parts.length > 0 && parts.every((p) => p === want);
    };
    // A line spelt with letters `lang` doesn't have is never taken as in `lang`, whatever the model said.
    const foreign = (l: string) => plainlyNotIn(lang, l, `${song.title} ${song.artist}`);
    const build = (list: string[], data: any) => {
      const m = { t: {} as Record<string, string>, language: String((data && data.language) || ''), already: new Set<string>() };
      for (const e of data && Array.isArray(data.lines) ? data.lines : []) {
        const l = e && list[Number(e.n) - 1];
        if (!l) continue;
        // No word from another language means the line is in `lang`, whatever its verse was called.
        // (Only words really in the line count.)
        const other = Array.isArray(e.otherWords) ? e.otherWords.filter((w: unknown) => norm(w) && norm(l).includes(norm(w))) : null;
        const x = cleanText(e.translation || '');
        if (inLang(e.language) || (other && !other.length)) {
          // Plainly another language: keep an answer if there is one, else it's asked for again.
          if (foreign(l) && x && !sameLine(l, x)) m.t[l] = x;
          else if (!foreign(l)) m.already.add(l);
          continue;
        }
        if (x && !sameLine(l, x)) m.t[l] = x; // the line handed back, or respelled, isn't a translation
      }
      return m;
    };
    const sameLang = (m: { language: string }) => norm(m.language).split(' ').includes(want);
    const out = await ask(lines, TR_MODELS);
    if (!out.data) return { problem: out.problem || 'Translation failed' };
    let map = build(lines, out.data), by = aiTitle(out.model);
    // A model may not know the language and hand the lines back unchanged: try another one once.
    if (!sameLang(map) && Object.keys(map.t).length < lines.length * 0.3) {
      const out2 = await ask(lines, TR_AGAIN_MODELS.filter((m) => m !== out.model));
      if (out2.data) { const m2 = build(lines, out2.data); if (Object.keys(m2.t).length > Object.keys(map.t).length) { map = m2; by = aiTitle(out2.model); } }
    }
    // Lines left out of an otherwise translated song get one more try, unless Gemini said they're in
    // `lang` already.
    const left = lines.filter((l) => !map.t[l] && !map.already.has(l) && /\p{L}/u.test(l));
    if (left.length && Object.keys(map.t).length) {
      const out3 = await ask(left, TR_MODELS, true);
      if (out3.data) {
        const m3 = build(left, out3.data);
        Object.assign(map.t, m3.t);
        m3.already.forEach((l) => map.already.add(l));
      }
    }
    // A line plainly in another language that still has none gets one try with a fuller model.
    const stubborn = lines.filter((l) => !map.t[l] && foreign(l));
    if (stubborn.length && Object.keys(map.t).length) {
      const out4 = await ask(stubborn, AI_BIG_MODELS, true);
      if (out4.data) Object.assign(map.t, build(stubborn, out4.data).t);
    }
    // A model can still slip and give a line in `lang` the translation of some other line. The lines
    // it did say are in `lang` show this song's words in that language: a line made of those is too.
    const wordsOf = (l: string) => norm(l).split(' ').filter(Boolean);
    const known = new Set([...map.already].flatMap(wordsOf));
    for (const l of Object.keys(map.t)) {
      const w = wordsOf(l);
      if (w.length && !foreign(l) && w.filter((x) => known.has(x)).length >= w.length * 0.8) delete map.t[l];
    }
    return { t: map.t, language: map.language, by };
  }

  /** How the lines of a Japanese song are sung, word by word in kana. Only answers whose words are exactly the
   *  line's are given back; lines left over are asked for once more. */
  async readJapanese(lines: string[], song: { title: string; artist: string }): Promise<{ r: Record<string, JaWord[]>; by: string } | { problem: string }> {
    const ask = (list: string[], models: string[]) => this.call({
      contents: [{ role: 'user', parts: [{ text:
        `Write how each of these lines is read out loud, in kana, for someone singing along who can't read Japanese. ` +
        `They are from the song "${song.title}" by ${song.artist || 'unknown artist'}, in the order they are sung, and can include its title and ` +
        `its artist's name.\n` +
        `Use what you know about this song. Where a word is sung differently from how it is usually read (運命 sung as さだめ), ` +
        `give what is sung. Read a name the way that person says it.\n` +
        `For every number n give "words": the whole line cut into words, in order, each with\n` +
        `"w": the word exactly as the line has it, character by character. Its endings belong to it (食べました is one word), a particle ` +
        `is a word of its own, and a number goes with its counter (3人).\n` +
        `"k": how it is said, in hiragana, with particles as they are pronounced (は as わ, へ as え). No kanji, digits or Latin letters.\n` +
        `Leave out punctuation and words in Latin letters. Don't skip, change, merge or translate anything else.\n\nThe lines:\n` +
        JSON.stringify(list.map((text, i) => ({ n: i + 1, text }))) }] }],
      generationConfig: { temperature: 0.1, maxOutputTokens: 32768, responseMimeType: 'application/json',
        responseSchema: { type: 'OBJECT', properties: { lines: { type: 'ARRAY', items: { type: 'OBJECT', properties: { n: { type: 'INTEGER' }, words: { type: 'ARRAY', items: { type: 'OBJECT', properties: { w: { type: 'STRING' }, k: { type: 'STRING' } }, required: ['w', 'k'], propertyOrdering: ['w', 'k'] } } }, required: ['n', 'words'], propertyOrdering: ['n', 'words'] } } }, required: ['lines'] } },
    }, models, TRANSLATE_LIMIT_MS, undefined, true);
    const r: Record<string, JaWord[]> = {};
    const take = (list: string[], data: any) => {
      for (const e of data && Array.isArray(data.lines) ? data.lines : []) {
        const l = e && list[Number(e.n) - 1];
        if (!l || r[l] || !Array.isArray(e.words)) continue;
        const words = e.words.map((w: any): JaWord => [String((w && w.w) || ''), String((w && w.k) || '')]);
        if (placeWords(l, words)) r[l] = words;
      }
    };
    const out = await ask(lines, TR_MODELS);
    if (!out.data) return { problem: out.problem || 'No answer' };
    take(lines, out.data);
    const left = lines.filter((l) => !r[l]);
    if (left.length) { const out2 = await ask(left, TR_AGAIN_MODELS); if (out2.data) take(left, out2.data); }
    return { r, by: aiTitle(out.model) };
  }

  /** Reads notes on an AI's word timing: lines to time again and what's wrong with each, who sings
   *  which lines, and what it understood. rows: the lines as shown, numbered from 1 ("(music)" between
   *  parts); notes: each with the lines it's about. The answer is as Gemini gives it (checked by the caller). */
  async readNotes(rows: string[], notes: string[], song: { title: string; artist: string }): Promise<{ data: any } | { problem: string }> {
    const out = await this.call({
      contents: [{ role: 'user', parts: [{ text:
        `Someone is fixing the word-by-word timing of the song "${song.title}" by ${song.artist || 'unknown artist'}. An AI lined the words up ` +
        `with the recording; they marked lines it timed wrong and wrote notes. Read the notes and decide two things.\n\n` +
        `1. fixes: which lines to time again, and what's wrong with each, as any of "early" (it lights up before it's sung), "late" ` +
        `(it lights up after the singing starts), "long" (it sticks on a word, then rushes the rest), "fast" (the words light up quicker ` +
        `than they're sung). Start from the marks they gave and keep them unless a note says otherwise; add what the notes ask for. ` +
        `Only lines the AI timed can be timed again. Notes only about who sings need no fixes.\n` +
        `When a note is about one word of a line rather than the line (say, a word in its middle starts too early), give that word in ` +
        `"word", exactly as written in the line, and its place among the line's words in "pos" (from 1): the fix is then about that word ` +
        `only ("early": that word lights up before it's sung). Don't also mark the line itself "early" or "late" for it: the line's ` +
        `start stays. Leave "word" empty for fixes about the whole line.\n` +
        `A note about several words of one line gives one fix for each of those words (the same line number can come several times), ` +
        `each with what's wrong with that word: say "x goes too fast, y is stuck" gives x "fast" and y "long". Words repeated quickly ` +
        `("na, na, na goes too fast") give one fix for each of those words, "fast". Never fold two problems of a line into one fix ` +
        `about the whole line.\n` +
        `Words in brackets in a line are a second voice (backing vocals, an echo), sung over the line's other words or after them. ` +
        `When a note is about them ("the brackets start earlier", "the backing vocals come in sooner"), set "brackets" true on the fix ` +
        `(with "word" and "pos" of one bracketed word when it's about one group of them, else leave "word" empty for all of the ` +
        `line's brackets): the fix is then about those words only, never about the line's other words or its start. There "late" means ` +
        `they light up after they're sung (they should start earlier), "early" before. Don't mark the line itself for it: a note only ` +
        `about the brackets gives fixes with "brackets" true and nothing else for that line.\n` +
        `"early" and "late" are only about where something starts. Something that ends too early, ends too soon, is too short or goes ` +
        `by too fast should last longer: that's "fast", never "early" or "late" ("the brackets end too early" is brackets "fast" only). ` +
        `Something that lasts too long, ends too late or stays lit too long should be shorter: that's "long", never "early" or ` +
        `"late" ("the bracket is too long" is brackets "long" only).\n` +
        `When a note says when something starts ("it starts at 2:08", "the brackets come in at 1:50"), give that time in "at" as ` +
        `minutes:seconds (2:08, or 2:08.5), on the fix it's about (a line, a word, or brackets).\n` +
        `Names in front of a line ("Ana: ...") aren't sung and are already left out of the timing, so a line that started early because ` +
        `of its name is already right: don't mark it "early" for that.\n` +
        `2. speakers: who sings which lines, only where the notes say so. The first singer goes on the left, the others on the right, ` +
        `lines with no confirmed singer in the middle. A singer's part usually goes on until the next (music) break or the next singer. ` +
        `Give each part as its first and last line numbers and the name; an empty name for lines no one in particular sings. Leave out ` +
        `lines the notes say nothing about: they stay as they are.\n` +
        `Then summary: one short plain sentence, in the language of the notes, on what you understood and will do.\n\n` +
        `The lines as shown (number, start, [who sings it, where known], words):\n${rows.join('\n')}\n\nTheir notes:\n${notes.join('\n')}` }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 8192, responseMimeType: 'application/json',
        responseSchema: { type: 'OBJECT', properties: {
          fixes: { type: 'ARRAY', items: { type: 'OBJECT', properties: { line: { type: 'INTEGER' }, word: { type: 'STRING' }, pos: { type: 'INTEGER' }, brackets: { type: 'BOOLEAN' }, fix: { type: 'ARRAY', items: { type: 'STRING', enum: ['early', 'late', 'long', 'fast'] } }, at: { type: 'STRING' } }, required: ['line', 'fix'], propertyOrdering: ['line', 'word', 'pos', 'brackets', 'fix', 'at'] } },
          speakers: { type: 'ARRAY', items: { type: 'OBJECT', properties: { from: { type: 'INTEGER' }, to: { type: 'INTEGER' }, name: { type: 'STRING' } }, required: ['from', 'to', 'name'], propertyOrdering: ['from', 'to', 'name'] } },
          summary: { type: 'STRING' },
        }, required: ['fixes', 'speakers', 'summary'], propertyOrdering: ['fixes', 'speakers', 'summary'] } },
    }, EXPLAIN_MODELS, EXPLAIN_LIMIT_MS);
    return out.data && typeof out.data === 'object' ? { data: out.data } : { problem: out.problem || 'Gemini answer unreadable' };
  }

  /** What these lines mean, for someone following along, with the whole song for context. */
  async explain(lines: string[], whole: string[], lang: string, song: { title: string; artist: string }): Promise<{ text: string } | { problem: string }> {
    const out = await this.call({
      contents: [{ role: 'user', parts: [{ text:
        `Explain to someone following along what ${lines.length > 1 ? 'these lines' : 'this line'} from the song "${song.title}" by ` +
        `${song.artist || 'unknown artist'} mean${lines.length > 1 ? '' : 's'}. Cover what actually needs explaining: slang, idioms, ` +
        `wordplay, cultural references, who is speaking and to whom, and how it fits the rest of the song. Don't just repeat a translation.\n` +
        `Write in ${lang}, in plain sentences with no lists or formatting: a short paragraph, longer only if there's really more to say. ` +
        `Be honest and direct about the subject, whatever it is. If you aren't sure about something, say so instead of inventing an answer.\n\n` +
        `The whole song, for context:\n${JSON.stringify(whole)}\n\nExplain:\n${JSON.stringify(lines)}` }] }],
      generationConfig: { temperature: 0.3, maxOutputTokens: 8192, responseMimeType: 'application/json',
        responseSchema: { type: 'OBJECT', properties: { explanation: { type: 'STRING' } }, required: ['explanation'] } },
    }, EXPLAIN_MODELS, EXPLAIN_LIMIT_MS);
    if (!out.data) return { problem: out.problem || 'Could not get an explanation' };
    const text = String(out.data.explanation || '').trim();
    return text ? { text } : { problem: 'Gemini had no explanation for this' };
  }
}

// The translation saved for a line, or for a line spelt almost the same. Only almost: a line that
// differs by a word or two means something else, and must not borrow its neighbour's translation.
export function trFor(text: string, map: { t?: Record<string, string> } | null, like: (a: string, b: string) => number): string {
  if (!map || !map.t) return '';
  if (map.t[text]) return map.t[text];
  let best = '', bs = 0.9;
  for (const k in map.t) { const sc = like(k, text); if (sc > bs) { bs = sc; best = map.t[k]; } }
  return best;
}
