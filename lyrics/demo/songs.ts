/* Made-up songs for the demo page and tests. All titles, artists and lines are original placeholder
   text written for this project (not real song lyrics). */
import type { LrcRecord } from '../src/types.ts';

const pad = (n: number) => String(n).padStart(2, '0');
export function lrcTime(t: number): string {
  const m = Math.floor(t / 60), s = t - m * 60;
  return `[${pad(m)}:${s.toFixed(2).padStart(5, '0')}]`;
}
export function toLRC(lines: [number, string][]): string {
  return lines.map(([t, x]) => lrcTime(t) + x).join('\n');
}
export function toPlain(lines: [number, string][]): string {
  return lines.map(([, x]) => x).join('\n');
}
const q = (s: string) => JSON.stringify(s);
/** A Lyricsfile with word timing: each line's words spread evenly over its sung part. */
export function toLyricsfile(lines: [number, string][], title: string, artist: string): string {
  let y = `version: "1.0"\nmetadata:\n  title: ${q(title)}\n  artist: ${q(artist)}\n  instrumental: false\nlines:\n`;
  lines.forEach(([t, text], i) => {
    const words = text.split(' ');
    const end = lines[i + 1] ? Math.min(lines[i + 1][0] - 0.2, t + 3.4) : t + 3.4;
    const per = (end - t - 0.2) / words.length;
    y += `  - text: ${q(text)}\n    start_ms: ${Math.round(t * 1000)}\n    end_ms: ${Math.round(end * 1000)}\n    words:\n`;
    words.forEach((w, j) => {
      y += `      - text: ${q(w + (j < words.length - 1 ? ' ' : ''))}\n        start_ms: ${Math.round((t + j * per) * 1000)}\n        end_ms: ${Math.round((t + (j + 1) * per) * 1000)}\n`;
    });
  });
  return y;
}

/* 1. Word-by-word timing (Lyricsfile). */
export const PAPER_LANTERNS: [number, string][] = [
  [3.0, 'Paper lanterns on the water'],
  [6.6, 'Drifting slowly past the pier'],
  [10.2, 'Every light a little louder'],
  [13.8, 'Every wish a little clear'],
  [19.5, 'Hold the string and let it wander'],
  [23.1, 'Let the evening carry on'],
  [26.7, 'Paper lanterns on the water'],
  [30.3, 'Shining after we are gone'],
];

/* 2. Line timing only: the word fill is estimated (commas, drawn-out words, background vocals,
   an instrumental break, a chorus that comes back). */
export const NORTHBOUND: [number, string][] = [
  [2.0, 'Northbound static on the radio'],
  [5.2, 'Counting mile markers, one by one'],
  [8.8, 'The road keeps humming (humming low)'],
  [12.2, 'And I keep driving to the sun'],
  [15.6, 'Ohhh, the night is sooo long'],
  [19.4, 'Turn the dial, find a song'],
  [22.6, 'Northbound static, carry me home'],
  [26.0, '(Carry me) I was never alone'],
  [41.0, 'Back again to the open road'],
  [44.4, 'Every sign a story told'],
  [47.8, 'Northbound static, carry me home'],
  [51.4, 'I was never, never alone'],
];

/* 3. A translation included in the lyrics ("original / translation" on every line). */
export const PAPER_SUN: [number, string][] = [
  [2.0, 'Sol de papel sobre la mesa / Paper sun upon the table'],
  [5.6, 'Una ventana sin cristal / A window with no glass'],
  [9.2, 'Canto bajito mientras pasa / I sing softly as it passes'],
  [12.8, 'La tarde lenta del portal / The slow afternoon at the door'],
  [16.4, 'Sol de papel, no te apagues / Paper sun, do not go out'],
  [20.0, 'Quédate un rato más aquí / Stay a little longer here'],
];

/* 4. Only unsynced words for this length (a radio-size version); another version is timed: its timing is
   fitted to these words. */
export const QUIET_HARBOR_FULL: [number, string][] = [
  [14.0, 'Quiet harbor, keep the boats in line'],
  [18.0, 'Ropes are singing in the evening wind'],
  [22.0, 'Gulls are counting every hour of mine'],
  [26.0, 'Waiting for the tide to turn again'],
  [34.0, 'Lights along the jetty, one, two, three'],
  [38.0, 'Someone on the water calls for me'],
  [42.0, 'Quiet harbor, keep the boats in line'],
  [46.0, 'I will be home before the morning time'],
];

/* 5. Unsynced only. */
export const LETTERS_UNSENT = [
  'Letters I never sent',
  'Folded in a drawer',
  'Words that came and went',
  'Like waves along the shore',
  '',
  'Maybe one day I will',
  'Read them out to you',
  'Until then they are still',
  'Waiting to be true',
].join('\n');

export interface DemoSong {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  note: string;
  records: LrcRecord[];
}

/* 7. Two instrumental breaks with one short line between them (the bars stay over it). */
export const TWO_BREAKS: [number, string][] = [
  [2.0, 'Count the lights along the station'],
  [5.5, 'Every window passing slow'],
  [9.0, ''],
  [17.0, 'Only one line in between'],
  [20.5, ''],
  [28.0, 'Then the singing comes back home'],
  [31.5, 'And the night is short and low'],
];

/* 8. Korean and Japanese (kana), for the Latin letters: by word, and by line. */
export const PAPER_LAMP: [number, string][] = [
  [2.0, '작은 종이 등을 만들어'],
  [5.6, '같이 강가에 놓는 밤 (yeah)'],
  [9.2, '독립한 바람이 좋아'],
  [12.8, 'Paper lamp, 멀리 가'],
];
export const PAPER_BOAT: [number, string][] = [
  [2.0, 'ちいさなふねをつくって'],
  [5.6, 'みずのうえにそっとおく'],
  [9.2, 'きっとどこかへとどくよ、Paper boat'],
];

export const DEMO_SONGS: DemoSong[] = [
  {
    id: 'lanterns', title: 'Paper Lanterns', artist: 'The Placeholders', album: 'Demo Tapes', duration: 36,
    note: 'Word-by-word timing from a Lyricsfile.',
    records: [{
      id: 101, trackName: 'Paper Lanterns', artistName: 'The Placeholders', albumName: 'Demo Tapes', duration: 36, instrumental: false, hasWordSync: true,
      plainLyrics: toPlain(PAPER_LANTERNS), syncedLyrics: toLRC(PAPER_LANTERNS), lyricsfile: toLyricsfile(PAPER_LANTERNS, 'Paper Lanterns', 'The Placeholders'),
    }],
  },
  {
    id: 'northbound', title: 'Northbound Static', artist: 'Demo Avenue', album: 'Mile Markers', duration: 56,
    note: 'Line timing only: estimated word fill, comma pauses, drawn-out words, background vocals, an instrumental break.',
    records: [{
      id: 201, trackName: 'Northbound Static', artistName: 'Demo Avenue', albumName: 'Mile Markers', duration: 56, instrumental: false,
      plainLyrics: toPlain(NORTHBOUND), syncedLyrics: toLRC(NORTHBOUND), lyricsfile: null,
    }],
  },
  {
    id: 'papersun', title: 'Sol de Papel', artist: 'Demo Avenue', album: 'Mile Markers', duration: 25,
    note: 'A translation included in the lyrics, shown small under each line.',
    records: [{
      id: 301, trackName: 'Sol de Papel', artistName: 'Demo Avenue', duration: 25, instrumental: false,
      plainLyrics: toPlain(PAPER_SUN), syncedLyrics: toLRC(PAPER_SUN), lyricsfile: null,
    }],
  },
  {
    id: 'harbor', title: 'Quiet Harbor (Radio Size)', artist: 'Harbor Lights Demo', album: '', duration: 46,
    note: 'Only unsynced words for this length; the full version’s timing is fitted to them.',
    records: [
      {
        id: 401, trackName: 'Quiet Harbor (Radio Size)', artistName: 'Harbor Lights Demo', duration: 46, instrumental: false,
        plainLyrics: toPlain(QUIET_HARBOR_FULL), syncedLyrics: null, lyricsfile: null,
      },
      {
        id: 402, trackName: 'Quiet Harbor', artistName: 'Harbor Lights Demo', duration: 58, instrumental: false,
        plainLyrics: toPlain(QUIET_HARBOR_FULL), syncedLyrics: toLRC(QUIET_HARBOR_FULL.map(([t, x]) => [t + 10, x])), lyricsfile: null,
      },
    ],
  },
  {
    id: 'letters', title: 'Letters Unsent', artist: 'The Placeholders', album: 'Demo Tapes', duration: 40,
    note: 'Unsynced lyrics only: they scroll slowly through the song.',
    records: [{ id: 501, trackName: 'Letters Unsent', artistName: 'The Placeholders', duration: 40, instrumental: false, plainLyrics: LETTERS_UNSENT, syncedLyrics: null, lyricsfile: null }],
  },
  {
    id: 'interlude', title: 'Interlude for Nobody', artist: 'Demo Avenue', album: '', duration: 30,
    note: 'Instrumental.',
    records: [{ id: 601, trackName: 'Interlude for Nobody', artistName: 'Demo Avenue', duration: 30, instrumental: true, plainLyrics: null, syncedLyrics: null, lyricsfile: null }],
  },
  {
    id: 'twobreaks', title: 'Two Breaks', artist: 'Demo Avenue', album: 'Demo Tapes', duration: 36,
    note: 'A short line between two instrumental breaks.',
    records: [{
      id: 701, trackName: 'Two Breaks', artistName: 'Demo Avenue', albumName: 'Demo Tapes', duration: 36, instrumental: false,
      plainLyrics: toPlain(TWO_BREAKS.filter(([, x]) => x)), syncedLyrics: toLRC(TWO_BREAKS), lyricsfile: null,
    }],
  },
  {
    id: 'lamp', title: '종이 등', artist: '데모 밴드', album: '', duration: 18,
    note: 'Korean, by word: the Latin letters button.',
    records: [{
      id: 801, trackName: '종이 등', artistName: '데모 밴드', duration: 18, instrumental: false, hasWordSync: true,
      plainLyrics: toPlain(PAPER_LAMP), syncedLyrics: toLRC(PAPER_LAMP), lyricsfile: toLyricsfile(PAPER_LAMP, '종이 등', '데모 밴드'),
    }],
  },
  {
    id: 'boat', title: 'かみのふね', artist: 'デモバンド', album: '', duration: 15,
    note: 'Japanese kana, by line: the Latin letters button.',
    records: [{
      id: 811, trackName: 'かみのふね', artistName: 'デモバンド', duration: 15, instrumental: false,
      plainLyrics: toPlain(PAPER_BOAT), syncedLyrics: toLRC(PAPER_BOAT), lyricsfile: null,
    }],
  },
  {
    id: 'missing', title: 'A Song Nobody Uploaded', artist: 'Nobody Yet', album: '', duration: 30,
    note: 'Nothing on LRCLIB.',
    records: [],
  },
];
