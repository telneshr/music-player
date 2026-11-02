/* Test helpers: a virtual clock, and generated placeholder lyrics (original filler text). */
import type { LrcRecord } from '../src/types.ts';
import { toLRC, toPlain } from '../demo/songs.ts';

/** Virtual time: sleeping moves it on at once, so waits of minutes take no real time. */
export function virtualClock(start = 1_000_000) {
  const c = {
    t: start,
    now: () => c.t,
    sleep: async (ms: number, signal?: AbortSignal) => {
      if (signal && signal.aborted) throw new DOMException('Aborted', 'AbortError');
      c.t += Math.max(0, ms);
      await Promise.resolve();
    },
  };
  return c;
}

const A = ['amber', 'river', 'lantern', 'quiet', 'window', 'paper', 'morning', 'silver', 'garden', 'echo', 'harbor', 'candle', 'meadow', 'velvet', 'thunder', 'cobalt'];
const B = ['walks', 'turns', 'hums', 'waits', 'drifts', 'glows', 'folds', 'calls', 'rests', 'spins', 'leans', 'sways'];
const C = ['beside the', 'under every', 'across a', 'behind the', 'along the', 'inside a', 'beyond the', 'around the'];
/** n original placeholder lines ("amber river walks beside the window"), varied but repeatable. */
export function placeholderLines(n: number, seed = 1): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const k = i * 7 + seed * 13;
    out.push(`${A[k % A.length]} ${A[(k * 3 + 5) % A.length]} ${B[(k + i) % B.length]} ${C[(k + seed) % C.length]} ${A[(k * 5 + 2) % A.length]}`);
  }
  return out;
}
// A second, different vocabulary: "another recording" (another language, as it were).
const D = ['zorvan', 'pelku', 'mirada', 'tosk', 'velun', 'karim', 'oduna', 'freska', 'lumo', 'brisa', 'tanel', 'quero', 'sibel', 'nurak'];
export function otherPlaceholderLines(n: number): string[] {
  return Array.from({ length: n }, (_, i) => `${D[i % D.length]} ${D[(i * 3 + 1) % D.length]} ${D[(i * 5 + 4) % D.length]} ${D[(i * 2 + 7) % D.length]}`);
}

/** Line times: one every `step` s from `start`. */
export function times(n: number, start = 10, step = 4): number[] {
  return Array.from({ length: n }, (_, i) => +(start + i * step).toFixed(2));
}

let nextId = 1000;
/** A synced LRCLIB record. */
export function synced(title: string, artist: string, duration: number, texts: string[], ts: number[], extra: Partial<LrcRecord> = {}): LrcRecord {
  const lines = texts.map((x, i): [number, string] => [ts[i], x]);
  return { id: nextId++, trackName: title, artistName: artist, duration, instrumental: false, plainLyrics: toPlain(lines), syncedLyrics: toLRC(lines), lyricsfile: null, ...extra };
}
/** An unsynced LRCLIB record. */
export function unsynced(title: string, artist: string, duration: number, texts: string[], extra: Partial<LrcRecord> = {}): LrcRecord {
  return { id: nextId++, trackName: title, artistName: artist, duration, instrumental: false, plainLyrics: texts.join('\n'), syncedLyrics: null, lyricsfile: null, ...extra };
}
