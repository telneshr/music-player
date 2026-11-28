/* What the lyrics wallpaper takes from the app's lyrics engine, as one plain script
   (lyrics-sources.js): the Unison, Better Lyrics, lrc.red and AMLL TTML DB lookups, the order of
   preference between them and LRCLIB, the translator, and which words are held. The wallpaper keeps
   its own LRCLIB lookup, drawing and settings; this file only gives it the same answers the app gets.
   Built by build-wallpaper.mjs. */
import { Amll, AMLL_DB, isGithubLogin } from '../src/amll.ts';
import { BetterLyricsApi } from '../src/betterlyrics.ts';
import { Gemini } from '../src/gemini.ts';
import { heldWords } from '../src/held.ts';
import { fixLookalikes } from '../src/latin.ts';
import { LrcRed, LRC_RED, isIsrc, lrcRedPage } from '../src/lrcred.ts';
import { FIRST_AMLL, FIRST_API, FIRST_LRCLIB, FIRST_LRCRED, LYRICS_PRIORITY, UNISON_API, Unison, chooseLyrics, rankOf, unisonCurator, unisonPage } from '../src/unison.ts';
import type { Store } from '../src/cache.ts';
import type { FetchLike } from '../src/lrclib.ts';

/** The wallpaper's own cache (its `store`, with a remove added): get, set, remove by key. */
type WallpaperStore = Pick<Store, 'get' | 'set' | 'remove'>;

const api = {
  /** The lookups, saving what they find in the wallpaper's cache. */
  create(store: WallpaperStore, o: { fetch?: FetchLike; durationWaitMs?: number } = {}) {
    return {
      unison: new Unison(store as Store, { fetch: o.fetch, durationWaitMs: o.durationWaitMs }),
      betterApi: new BetterLyricsApi(store as Store, { fetch: o.fetch, durationWaitMs: o.durationWaitMs }),
      lrcRed: new LrcRed(store as Store, { fetch: o.fetch, durationWaitMs: o.durationWaitMs }),
      amll: new Amll(store as Store, { fetch: o.fetch, durationWaitMs: o.durationWaitMs }),
    };
  },
  /** The app's translator: the same request to Gemini and the same reading of its answer.
      (The key is given with setKey and kept in memory only.) */
  translator(store: WallpaperStore, o: { fetch?: FetchLike } = {}) { return new Gemini(store as Store, { fetch: o.fetch }); },
  chooseLyrics, rankOf, FIRST_API, FIRST_LRCRED, FIRST_AMLL, FIRST_LRCLIB,
  priority: LYRICS_PRIORITY.map(([name]) => name),
  unisonPage, unisonCurator, UNISON_SITE: UNISON_API,
  LRC_RED, lrcRedPage, isIsrc, AMLL_DB, AMLL_SITE: 'https://github.com/amll-dev/amll-ttml-db', isGithubLogin,
  heldWords,
  /** Latin words with a lookalike Cyrillic or Greek letter inside, in Latin letters only. */
  fixLookalikes,
};
(globalThis as unknown as { LyricsSources: typeof api }).LyricsSources = api;
