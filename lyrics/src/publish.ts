/* Uploading lyrics to LRCLIB (its POST /api/publish): only the person's own (lyrics they gave, or words
   timed here over LRCLIB's lyrics), and only after they confirm what goes. The app sends it. */
import type { Line } from './types.ts';

/** What would be uploaded for a song, before the person checks the names. */
export interface UploadDraft {
  trackName: string;
  artistName: string;
  albumName: string;
  /** Seconds. */
  duration: number;
  /** The lyrics' lines as text (also sent as plain lyrics). */
  plain: string;
  /** The lines with their times (null: not timed). */
  lines: Line[] | null;
  /** How they're timed. */
  timing: 'word' | 'line' | 'none';
  /** LRCLIB already has lyrics for the song: this goes in as a new version (it keeps the others). */
  update: boolean;
}

/** What LRCLIB's publish takes. */
export interface UploadBody {
  trackName: string;
  artistName: string;
  albumName: string;
  duration: number;
  plainLyrics: string;
  syncedLyrics: string | null;
  lyricsfile?: string;
}

const ms = (t: number) => Math.max(0, Math.round(t * 1000));
const q = (s: string) => JSON.stringify(s); // (a JSON string is a YAML string too)

/** Line-timed lyrics in the LRC format: [mm:ss.xx]text */
export function lrcOf(lines: Line[]): string {
  const stamp = (t: number) => {
    const cs = Math.max(0, Math.round(t * 100)), m = Math.floor(cs / 6000), s = Math.floor((cs % 6000) / 100), c = cs % 100;
    return '[' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + '.' + String(c).padStart(2, '0') + ']';
  };
  const out = lines.map((l) => stamp(l.t) + l.text.trim());
  const last = lines[lines.length - 1];
  if (last && last.end != null) out.push(stamp(last.end));
  return out.join('\n');
}

/** A Lyricsfile (LRCLIB's YAML format, lrclib.net/lyricsfile) with each word's time. */
export function lyricsfileOf(m: { title: string; artist: string; album: string; duration: number }, lines: Line[], plain: string): string {
  const out = ['version: "1.0"', 'metadata:', '  title: ' + q(m.title), '  artist: ' + q(m.artist)];
  if (m.album) out.push('  album: ' + q(m.album));
  if (m.duration > 0) out.push('  duration_ms: ' + ms(m.duration));
  out.push('lines:');
  for (const l of lines) {
    out.push('  - text: ' + q(l.text.trim()));
    if (l.words && l.words.length) {
      out.push('    words:');
      for (const w of l.words) {
        out.push('      - text: ' + q(w.text), '        start_ms: ' + ms(w.t));
        if (w.end != null) out.push('        end_ms: ' + ms(w.end));
      }
    }
    out.push('    start_ms: ' + ms(l.t));
    if (l.end != null) out.push('    end_ms: ' + ms(l.end));
  }
  out.push('plain: ' + q(plain));
  return out.join('\n') + '\n';
}

/** What goes to LRCLIB, with the names the person checked (timed false: the words only, no times). */
export function uploadBody(d: UploadDraft, names: { trackName: string; artistName: string; albumName: string }, timed = true): UploadBody {
  const n = { trackName: names.trackName.trim(), artistName: names.artistName.trim(), albumName: names.albumName.trim() };
  const lines = timed && d.lines && d.lines.length ? d.lines : null;
  const body: UploadBody = { ...n, duration: Math.round(d.duration), plainLyrics: d.plain, syncedLyrics: lines ? lrcOf(lines) : null };
  if (lines && d.timing === 'word') body.lyricsfile = lyricsfileOf({ title: n.trackName, artist: n.artistName, album: n.albumName, duration: d.duration }, lines, d.plain);
  return body;
}
