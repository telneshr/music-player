/* Optional Gemini help: naming messy titles, and translating lyrics.
   The API key is handed over by the host at runtime and kept in memory only: never written to
   storage, never logged. */
import type { FetchLike } from './lrclib.ts';
import type { Store } from './cache.ts';
import { cleanText, norm } from './text.ts';

export const AI_MODELS = ['gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-latest'];
export const AI_BIG_MODELS = ['gemini-flash-latest', 'gemini-3.5-flash', 'gemini-pro-latest'];
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models/';

export interface Candidate { t: string; a: string; ai?: boolean }

export class Gemini {
  private key = '';
  private model: string | null = null;
  private cooldownUntil = 0;
  problem = '';
  private readonly fetchFn: FetchLike;
  private readonly now: () => number;

  private readonly store: Store;

  constructor(store: Store, opts: { fetch?: FetchLike; now?: () => number } = {}) {
    this.store = store;
    this.fetchFn = opts.fetch || ((url, init) => globalThis.fetch(url, init as RequestInit) as any);
    this.now = opts.now || (() => Date.now());
  }

  /** Sets (or with '' / null, clears) the key. Kept in memory only. */
  setKey(key: string | null | undefined): void {
    const k = String(key || '').trim();
    if (k === this.key) return;
    this.key = k; this.cooldownUntil = 0; this.model = null; this.problem = '';
  }
  get enabled(): boolean { return !!this.key; }

  private async call(body: unknown, models: string[], signal?: AbortSignal): Promise<{ data?: any; problem?: string }> {
    if (!this.key) return { problem: 'No Gemini key' };
    if (this.now() < this.cooldownUntil) return { problem: this.problem || 'Gemini is resting' };
    for (const m of models) {
      let res;
      try {
        res = await this.fetchFn(ENDPOINT + encodeURIComponent(m) + ':generateContent', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.key }, body: JSON.stringify(body), signal,
        });
      } catch (e) { if (signal && signal.aborted) throw e; return { problem: (this.problem = 'Gemini unreachable') }; }
      if (res.status === 429) { this.cooldownUntil = this.now() + 60000; return { problem: (this.problem = 'Gemini rate limit, try again in a minute') }; }
      if (res.status === 401 || res.status === 403) { this.cooldownUntil = this.now() + 600000; return { problem: (this.problem = 'Gemini key rejected') }; }
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        if (/API[_ ]?KEY/i.test(txt)) { this.cooldownUntil = this.now() + 600000; return { problem: (this.problem = 'Gemini key rejected') }; }
        continue; // model not available for this key: try the next one
      }
      try {
        const j = await res.json();
        const text = ((j.candidates?.[0]?.content?.parts || []) as { text?: string }[]).map((p) => p.text || '').join('');
        this.model = m; this.problem = '';
        return { data: JSON.parse(text) };
      } catch { return { problem: 'Gemini answer unreadable' }; }
    }
    return { problem: (this.problem = 'No Gemini model available') };
  }

  /** Titles like "Artist - Song (Official Video)": up to 3 likely songs, best first. */
  async identify(meta: { title: string; artist: string; album: string }, signal?: AbortSignal): Promise<Candidate[]> {
    if (!this.key || this.now() < this.cooldownUntil) return [];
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
    }, this.model ? [this.model] : AI_MODELS, signal);
    if (!Array.isArray(out.data)) return [];
    const list = (out.data as unknown[])
      .filter((x): x is { title: string; artist?: string } => !!x && typeof (x as any).title === 'string' && (x as any).title.trim())
      .slice(0, 3)
      .map((x) => ({ t: cleanText(x.title), a: cleanText(x.artist || ''), ai: true }));
    this.store.set(ck, { list, at: this.now() });
    return list;
  }

  /** Translates the lines that aren't in `lang` already. Returns { line: translation } (only real
      translations), the language Gemini says the lines are in, or a problem. */
  async translate(lines: string[], lang: string, song: { title: string; artist: string }): Promise<{ t: Record<string, string>; language: string } | { problem: string }> {
    const ask = (models: string[]) => this.call({
      contents: [{ role: 'user', parts: [{ text:
        `These are the lyrics of the song "${song.title}" by ${song.artist || 'unknown artist'}, one line per array item. ` +
        `Lines can be in different languages (a verse in one, a chorus or a single line in another).\n` +
        `First name the language or languages they are in. Then go through every line on its own: if it is in any ` +
        `language other than ${lang}, translate it into ${lang}, natural and short; if it is already in ${lang}, or is ` +
        `only names or sounds like "oh oh", return an empty string for it. Return exactly ${lines.length} items, ` +
        `one per line, same order.\n\n` + JSON.stringify(lines) }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 8192, responseMimeType: 'application/json',
        responseSchema: { type: 'OBJECT', properties: { language: { type: 'STRING' }, translations: { type: 'ARRAY', items: { type: 'STRING' } } }, required: ['language', 'translations'] } },
    }, models);
    const build = (data: any) => {
      const m = { t: {} as Record<string, string>, language: String((data && data.language) || '') };
      const tl = data && Array.isArray(data.translations) ? data.translations : [];
      lines.forEach((l, i) => { const x = cleanText(tl[i] || ''); if (x && norm(x) !== norm(l)) m.t[l] = x; });
      return m;
    };
    const sameLang = (m: { language: string }) => norm(m.language).split(' ').includes(norm(lang).split(' ')[0]);
    const out = await ask(this.model ? [this.model] : AI_MODELS);
    if (!out.data) return { problem: out.problem || 'Translation failed' };
    let map = build(out.data);
    // A small model may not know the language and hand the lines back unchanged: try a bigger one once.
    if (!sameLang(map) && Object.keys(map.t).length < lines.length * 0.3) {
      const out2 = await ask(AI_BIG_MODELS);
      if (out2.data) { const m2 = build(out2.data); if (Object.keys(m2.t).length > Object.keys(map.t).length) map = m2; }
    }
    return map;
  }
}

// The translation saved for a line (or for a line spelt almost the same).
export function trFor(text: string, map: { t?: Record<string, string> } | null, like: (a: string, b: string) => number): string {
  if (!map || !map.t) return '';
  if (map.t[text]) return map.t[text];
  let best = '', bs = 0.7;
  for (const k in map.t) { const sc = like(k, text); if (sc > bs) { bs = sc; best = map.t[k]; } }
  return best;
}
