/* LRCLIB request rules: one request at a time with a gap, Retry-After honoured, client header sent. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Lrclib, LRCLIB_CLIENT, LRC_GAP, retryAfterSeconds, type FetchLike } from '../src/lrclib.ts';
import { fakeResponse } from '../demo/fake-lrclib.ts';
import { virtualClock } from './helpers.ts';

interface Call { url: string; start: number; end: number; headers: Record<string, string> }

/** A fake fetch on the virtual clock: each answer takes `took` ms; `answers` decides the response. */
function fakeServer(clock: ReturnType<typeof virtualClock>, answers: (i: number, url: string) => { status: number; body?: unknown; headers?: Record<string, string> }, took = 50) {
  const calls: Call[] = [];
  let inFlight = 0, maxInFlight = 0;
  const fetch: FetchLike = async (url, init) => {
    const call: Call = { url, start: clock.t, end: -1, headers: { ...(init?.headers || {}) } };
    calls.push(call);
    inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
    // Give any other request a chance to start meanwhile (it must not).
    for (let k = 0; k < 5; k++) await new Promise((r) => setImmediate(r));
    clock.t += took;
    inFlight--;
    call.end = clock.t;
    return fakeResponse(answers(calls.length - 1, url));
  };
  return { fetch, calls, maxInFlight: () => maxInFlight };
}

test('sends the Lrclib-Client header with the client name on every request', async () => {
  const clock = virtualClock();
  const srv = fakeServer(clock, () => ({ status: 200, body: [] }));
  const api = new Lrclib({ fetch: srv.fetch, now: clock.now, sleep: clock.sleep });
  const sig = new AbortController().signal;
  await api.get('search', { track_name: 'Made Up Song', artist_name: 'Nobody' }, sig);
  await api.get('get', { track_name: 'Made Up Song', artist_name: 'Nobody', duration: 200 }, sig);
  assert.equal(LRCLIB_CLIENT, 'telnes-ytmusic-desktop');
  assert.equal(srv.calls.length, 2);
  for (const c of srv.calls) {
    assert.equal(c.headers['Lrclib-Client'], 'telnes-ytmusic-desktop');
    assert.match(c.url, /^https:\/\/lrclib\.net\/api\/(search|get)\?/);
  }
});

test('runs one request at a time, with a gap between them', async () => {
  const clock = virtualClock();
  const srv = fakeServer(clock, () => ({ status: 200, body: [] }), 80);
  const api = new Lrclib({ fetch: srv.fetch, now: clock.now, sleep: clock.sleep });
  const sig = new AbortController().signal;
  // Five different questions asked all at once.
  await Promise.all([1, 2, 3, 4, 5].map((i) => api.get('search', { q: 'placeholder ' + i }, sig)));
  assert.equal(srv.calls.length, 5);
  assert.equal(srv.maxInFlight(), 1, 'never two requests at the same time');
  for (let i = 1; i < srv.calls.length; i++) {
    assert.ok(srv.calls[i].start >= srv.calls[i - 1].end + LRC_GAP, `request ${i} starts ${srv.calls[i].start - srv.calls[i - 1].end} ms after the previous one ended`);
  }
  assert.ok(LRC_GAP >= 200);
});

test('the same question during one lookup is asked only once', async () => {
  const clock = virtualClock();
  const srv = fakeServer(clock, () => ({ status: 200, body: [{ id: 1 }] }));
  const api = new Lrclib({ fetch: srv.fetch, now: clock.now, sleep: clock.sleep });
  const sig = new AbortController().signal;
  const [a, b] = await Promise.all([api.get('search', { q: 'Same Words' }, sig), api.get('search', { q: 'same  words' }, sig)]);
  assert.deepEqual(a, b);
  assert.equal(srv.calls.length, 1);
});

test('429 with Retry-After: no request before that time has passed', async () => {
  const clock = virtualClock();
  const srv = fakeServer(clock, (i) => (i === 0 ? { status: 429, headers: { 'Retry-After': '7' } } : { status: 200, body: [] }));
  const api = new Lrclib({ fetch: srv.fetch, now: clock.now, sleep: clock.sleep });
  const sig = new AbortController().signal;
  await assert.rejects(api.get('search', { q: 'first' }, sig), /429/);
  assert.ok(api.pauseUntil >= srv.calls[0].end + 7000);
  await api.get('search', { q: 'second' }, sig);
  assert.equal(srv.calls.length, 2);
  assert.ok(srv.calls[1].start >= srv.calls[0].end + 7000, `waited ${srv.calls[1].start - srv.calls[0].end} ms`);
});

test('429 without Retry-After still pauses (30 s)', async () => {
  const clock = virtualClock();
  const srv = fakeServer(clock, (i) => (i === 0 ? { status: 429 } : { status: 200, body: [] }));
  const api = new Lrclib({ fetch: srv.fetch, now: clock.now, sleep: clock.sleep });
  const sig = new AbortController().signal;
  await assert.rejects(api.get('search', { q: 'first' }, sig));
  await api.get('search', { q: 'second' }, sig);
  assert.ok(srv.calls[1].start >= srv.calls[0].end + 30000);
});

test('503 with a short Retry-After: tried once more after that pause', async () => {
  const clock = virtualClock();
  const srv = fakeServer(clock, (i) => (i === 0 ? { status: 503, headers: { 'Retry-After': '2' } } : { status: 200, body: [{ id: 7 }] }));
  const api = new Lrclib({ fetch: srv.fetch, now: clock.now, sleep: clock.sleep });
  const out = await api.get('search', { q: 'busy' }, new AbortController().signal);
  assert.deepEqual(out, [{ id: 7 }]);
  assert.equal(srv.calls.length, 2);
  assert.ok(srv.calls[1].start >= srv.calls[0].end + 2000);
});

test('Retry-After as an HTTP date is honoured too', async () => {
  const clock = virtualClock(Date.parse('2026-01-01T12:00:00Z'));
  const srv = fakeServer(clock, (i) => (i === 0 ? { status: 429, headers: { 'Retry-After': 'Thu, 01 Jan 2026 12:01:00 GMT' } } : { status: 200, body: [] }), 0);
  const api = new Lrclib({ fetch: srv.fetch, now: clock.now, sleep: clock.sleep });
  const sig = new AbortController().signal;
  await assert.rejects(api.get('search', { q: 'first' }, sig));
  await api.get('search', { q: 'second' }, sig);
  assert.ok(srv.calls[1].start >= Date.parse('2026-01-01T12:01:00Z'));
  assert.equal(retryAfterSeconds('12', 0), 12);
  assert.ok(Number.isNaN(retryAfterSeconds(null, 0)));
});

test('404 means "not found" (null), not an error', async () => {
  const clock = virtualClock();
  const srv = fakeServer(clock, () => ({ status: 404 }));
  const api = new Lrclib({ fetch: srv.fetch, now: clock.now, sleep: clock.sleep });
  assert.equal(await api.get('get', { track_name: 'x', artist_name: 'y' }, new AbortController().signal), null);
});

test('no answer at all: one more try after a pause, then a longer rest', async () => {
  const clock = virtualClock();
  let n = 0;
  const fetch: FetchLike = async () => { n++; throw new TypeError('Failed to fetch'); };
  const api = new Lrclib({ fetch, now: clock.now, sleep: clock.sleep });
  const t0 = clock.t;
  await assert.rejects(api.get('search', { q: 'offline' }, new AbortController().signal), /Failed to fetch/);
  assert.equal(n, 2);
  assert.ok(clock.t - t0 >= 1500, 'second try waited');
  assert.ok(api.pauseUntil >= clock.t + 9000, 'then LRCLIB gets a real rest');
});

test('a cancelled lookup drops its queued requests', async () => {
  const clock = virtualClock();
  const srv = fakeServer(clock, () => ({ status: 200, body: [] }));
  const api = new Lrclib({ fetch: srv.fetch, now: clock.now, sleep: clock.sleep });
  const ctl = new AbortController();
  const first = api.get('search', { q: 'one' }, ctl.signal);
  const second = api.get('search', { q: 'two' }, ctl.signal);
  ctl.abort();
  await Promise.allSettled([first, second]);
  assert.ok(srv.calls.length <= 1);
});
