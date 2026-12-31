/* The interface between the Windows app (the host) and the lyrics view. */

/** What is playing. Call when the song changes (and again when its length becomes known). */
export interface TrackInfo {
  title: string;
  artist: string;
  album?: string;
  /** Length in seconds; 0 or missing when not known yet. */
  duration?: number;
  /** The YouTube video, for lyrics kept per video (Unison). */
  videoId?: string;
  /** The name it's kept under, when not its own ("artist|title", lower case): the same song from another
   *  service, whose names are written a little differently, keeps the lyrics and timing made for it. */
  key?: string;
}

/** Where playback is. Call on play, pause, seek, and every now and then while playing
    (every 20 seconds or more is fine: the view runs its own smooth clock in between). */
export interface PlaybackInfo {
  /** Song position in seconds. */
  position: number;
  playing: boolean;
  /** When the position was read, in milliseconds since 1970 (JavaScript's Date.now(), C#'s
      DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()). Missing: "just now". */
  at?: number;
}

export interface LyricsOptions {
  /** Language Gemini translates into (default "English"). */
  translateTo?: string;
  /** Show translations the lyrics include, under each line (default true). */
  showTranslations?: boolean;
  /** Show lyrics and titles in Chinese, Japanese, Korean, Cyrillic and Greek in Latin letters (default false). */
  latinLetters?: boolean;
  /** What a line then shows: 'only' the Latin letters, with the original small 'under' them, or the original with
      the Latin letters small under it ('above'). 'auto' (default): 'above' for Chinese, Japanese and Korean,
      'only' for Cyrillic and Greek. */
  latinLook?: LatinLook;
  /** Languages that stay in their own letters (see LATIN_LANGS), for someone who can read them (default none). */
  latinOff?: string[];
  /** Moves the lyrics: positive = earlier, in milliseconds (default 0). */
  offsetMs?: number;
  /** Lyrics timed by line light up a line at a time, instead of word by word at guessed times (default false). */
  lineByLine?: boolean;
  /** Long words the AI timed by syllable light up syllable by syllable (default true). */
  syllables?: boolean;
  /** Singers named by hand light up in a colour of their own (default true). */
  speakerColours?: boolean;
  /** Every sung word's letters, one by one (default 'off'): 'pop' rises and brightens each letter as it's sung;
      'trail' lets each sung letter glow and fade, a soft trail behind the fill. */
  letterEffect?: LetterEffect;
}
import type { AiName } from './gemini.ts';
export type LatinLook = 'auto' | 'only' | 'under' | 'above';
export type LetterEffect = 'off' | 'pop' | 'trail';

/** Everything the host can call. */
export interface LyricsHost {
  setTrack(track: TrackInfo | null): void;
  setPlayback(playback: PlaybackInfo): void;
  /** The Gemini API key (for translations and messy titles), kept in memory only. '' or null: none. */
  setGeminiKey(key: string | null): void;
  /** Mistral's and DeepSeek's API keys, the same way. */
  setMistralKey?(key: string | null): void;
  setDeepseekKey?(key: string | null): void;
  /** Who is asked first (Gemini unless said); the others with a key answer when it can't. */
  setAiFirst?(who: AiName): void;
  setOptions(options: LyricsOptions): void;
  /** Same as the Translate button: show or hide the translation. */
  toggleTranslation(): Promise<void>;
}

/** A message the host can post instead of calling the functions
    (WebView2: CoreWebView2.PostWebMessageAsJson). */
export type HostMessage =
  | { type: 'setTrack'; track: TrackInfo | null }
  | { type: 'setPlayback'; playback: PlaybackInfo }
  | { type: 'setGeminiKey'; key: string | null }
  | { type: 'setMistralKey'; key: string | null }
  | { type: 'setDeepseekKey'; key: string | null }
  | { type: 'setAiFirst'; first: AiName }
  | { type: 'setOptions'; options: LyricsOptions }
  | { type: 'toggleTranslation' };
