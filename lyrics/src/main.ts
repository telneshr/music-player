/* Entry point of the lyrics view the Windows app loads (index.html).
   The host drives it with window.lyrics.setTrack(...) / setPlayback(...), or with WebView2 messages. */
import { createLyricsApp, connectWebView2, handleHostMessage, type LyricsApp } from './app.ts';

declare global {
  interface Window { lyrics: LyricsApp & { handleMessage(m: unknown): void } }
}

const root = document.getElementById('lyrics') || document.body;
const app = createLyricsApp(root);
window.lyrics = { ...app, handleMessage: (m: unknown) => handleHostMessage(app, m) };
connectWebView2(app);
// AMLL TTML DB has no search: its list of songs is read now, so the first song needn't wait for it.
app.engine.amll.warm();
