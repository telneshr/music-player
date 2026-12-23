/* Puts the engine and the view together on a page, and connects them to the host. */
import { LyricsEngine, type EngineOptions } from './engine.ts';
import { LyricsView } from './view.ts';
import { AI_NAMES } from './gemini.ts';
import type { HostMessage, LyricsHost } from './host.ts';

export interface LyricsApp extends LyricsHost {
  engine: LyricsEngine;
  view: LyricsView;
}

export function createLyricsApp(root: HTMLElement, opts: Omit<EngineOptions, 'onChange' | 'onNotice'> = {}): LyricsApp {
  let view: LyricsView | null = null;
  const engine = new LyricsEngine({
    ...opts,
    onChange: (what) => { if (view) view.update(what); },
    onNotice: (msg) => { if (view) view.toast(msg); },
  });
  view = new LyricsView(root, engine);
  view.update('lyrics');
  view.start();
  return {
    engine, view,
    setTrack: (t) => engine.setTrack(t),
    setPlayback: (p) => engine.setPlayback(p),
    setGeminiKey: (k) => engine.setGeminiKey(k),
    setMistralKey: (k) => engine.setChatKey('mistral', k),
    setDeepseekKey: (k) => engine.setChatKey('deepseek', k),
    setAiFirst: (who) => { engine.gemini.first = AI_NAMES.includes(who) ? who : 'gemini'; },
    setOptions: (o) => engine.setOptions(o),
    toggleTranslation: () => engine.toggleTranslation(),
  };
}

/** Applies one message from the host. */
export function handleHostMessage(host: LyricsHost, data: unknown): void {
  let m = data as HostMessage;
  if (typeof data === 'string') { try { m = JSON.parse(data); } catch { return; } }
  if (!m || typeof m !== 'object') return;
  switch (m.type) {
    case 'setTrack': host.setTrack(m.track); break;
    case 'setPlayback': host.setPlayback(m.playback); break;
    case 'setGeminiKey': host.setGeminiKey(m.key); break;
    case 'setMistralKey': host.setMistralKey?.(m.key); break;
    case 'setDeepseekKey': host.setDeepseekKey?.(m.key); break;
    case 'setAiFirst': host.setAiFirst?.(m.first); break;
    case 'setOptions': host.setOptions(m.options); break;
    case 'toggleTranslation': void host.toggleTranslation(); break;
  }
}

interface WebView2 { addEventListener(type: 'message', fn: (e: { data: unknown }) => void): void; postMessage(m: unknown): void }

/** Listens to WebView2 messages (CoreWebView2.PostWebMessageAsJson / PostWebMessageAsString). */
export function connectWebView2(host: LyricsHost): boolean {
  const wv = (globalThis as { chrome?: { webview?: WebView2 } }).chrome?.webview;
  if (!wv) return false;
  wv.addEventListener('message', (e) => handleHostMessage(host, e.data));
  try { wv.postMessage({ type: 'lyricsReady' }); } catch { /* host not listening */ }
  return true;
}
