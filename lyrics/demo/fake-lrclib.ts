/* A stand-in for lrclib.net (and Gemini) that answers from a fixed list of made-up records, so the
   demo and the tests never need the network. It answers like LRCLIB's /api/get and /api/search. */
import type { FetchLike } from '../src/lrclib.ts';
import type { LrcRecord } from '../src/types.ts';
import { norm, searchTitle } from '../src/text.ts';

export interface FakeResponse { status: number; body?: unknown; headers?: Record<string, string> }

function response(r: FakeResponse) {
  const h = new Map(Object.entries(r.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status: r.status, ok: r.status >= 200 && r.status < 300,
    headers: { get: (n: string) => h.get(n.toLowerCase()) ?? null },
    json: async () => r.body,
    text: async () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? null)),
  };
}

const words = (s: unknown) => norm(s).split(' ').filter(Boolean);

/** LRCLIB's answer for one request, from the records given. */
export function answerLrclib(records: LrcRecord[], url: string): FakeResponse {
  const u = new URL(url);
  const p = u.searchParams;
  const path = u.pathname.replace(/^.*\/api\//, '');
  const artistOk = (r: LrcRecord, a: string | null) => !a || norm(r.artistName) === norm(a) || norm(r.artistName).includes(norm(a));
  if (path === 'get') {
    const t = p.get('track_name'), a = p.get('artist_name'), d = Number(p.get('duration')) || 0;
    const hit = records.find((r) => norm(r.trackName) === norm(t) && norm(r.artistName) === norm(a) && (!d || Math.abs((r.duration || 0) - d) <= 2));
    return hit ? { status: 200, body: hit } : { status: 404, body: { code: 404, name: 'TrackNotFound', message: 'Failed to find specified track' } };
  }
  if (path === 'search') {
    const qq = p.get('q');
    let list: LrcRecord[];
    if (qq) {
      const want = words(qq);
      // Like LRCLIB's, the free search looks at album names too.
      list = records.filter((r) => { const have = new Set(words([r.trackName, r.artistName, r.albumName].filter(Boolean).join(' '))); return want.every((w) => have.has(w)); });
    } else {
      const want = words(searchTitle(p.get('track_name') || ''));
      list = records.filter((r) => { const have = new Set(words(r.trackName)); return want.every((w) => have.has(w)) && artistOk(r, p.get('artist_name')); });
    }
    return { status: 200, body: list };
  }
  return { status: 404, body: null };
}

/** A pretend Gemini translation: each line marked as translated. */
function answerGemini(body: string | undefined): FakeResponse {
  let lines: { n: number; text: string }[] = [];
  try {
    const text = JSON.parse(body || '{}').contents[0].parts[0].text as string;
    lines = JSON.parse(text.slice(text.lastIndexOf('\n') + 1));
  } catch { /* not a translation request */ }
  const out = { language: 'Placeholder', lines: lines.map((l) => ({ n: l.n, translation: '(demo translation) ' + l.text.toLowerCase() })) };
  return { status: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }] } };
}

export interface FakeFetchOptions {
  /** Delay each answer by this many ms (real time). */
  delayMs?: number;
  /** Called with every request (for tests). */
  onRequest?: (url: string, init?: Parameters<FetchLike>[1]) => void;
}

/** A fetch that answers LRCLIB from `records` (and Gemini with a pretend translation). */
export function fakeFetch(records: LrcRecord[], o: FakeFetchOptions = {}): FetchLike {
  return async (url, init) => {
    if (url.startsWith('https://unison.betterlyrics.org/')) return response({ status: 404, body: { success: false } }); // (tested on its own)
    if (url.startsWith('https://api.betterlyrics.org/')) return response({ status: 404, body: {} }); // (and so is this)
    if (o.onRequest) o.onRequest(url, init);
    if (o.delayMs) await new Promise((r) => setTimeout(r, o.delayMs));
    if (init && init.signal && init.signal.aborted) throw new DOMException('Aborted', 'AbortError');
    if (url.startsWith('https://generativelanguage.googleapis.com/')) return response(answerGemini(init && init.body));
    return response(answerLrclib(records, url));
  };
}

export { response as fakeResponse };
