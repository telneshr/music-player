/* Reporting wrong lyrics: hidden for the rest of the play, looked up afresh the next time. Demo songs only. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { LyricsEngine } from '../src/engine.ts';
import { MemoryStorage } from '../src/cache.ts';
import { cacheKeyOf } from '../src/lookup.ts';
import { fakeFetch } from '../demo/fake-lrclib.ts';
import { DEMO_SONGS } from '../demo/songs.ts';
import type { FetchLike } from '../src/lrclib.ts';

const records = DEMO_SONGS.flatMap((s) => s.records);
const track = (id: string) => { const s = DEMO_SONGS.find((x) => x.id === id)!; return { title: s.title, artist: s.artist, album: s.album, duration: s.duration }; };

function setup() {
  let lrclib = 0;
  const inner = fakeFetch(records);
  const fetch: FetchLike = async (url, init) => { lrclib++; return inner(url, init); };
  const notices: string[] = [];
  const e = new LyricsEngine({ fetch, storage: new MemoryStorage(), debounceMs: 0, durationWaitMs: 0, onNotice: (m) => notices.push(m) });
  return { e, notices, lrclib: () => lrclib };
}
async function until(cond: () => boolean, ms = 8000) {
  const t0 = Date.now();
  while (!cond()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 15)); }
}

test('a report hides the lyrics for this play, sends their id, and the next play looks the song up again', async () => {
  const { e, notices, lrclib } = setup();
  const sent: number[] = [];
  e.reporter = async (id) => { sent.push(id); return true; };
  const t = track('lanterns');
  e.setTrack(t);
  await until(() => e.model.kind === 'synced');
  const id = Number(e.model.trackId);
  assert.ok(e.canReport());
  await e.report();
  assert.deepEqual(sent, [id]);
  assert.equal(e.model.kind, 'none');
  assert.match(e.statusText(), /reported/);
  assert.ok(!e.canReport());
  assert.equal(e.store.get(cacheKeyOf(t.artist, t.title)), null, 'the saved copy is gone');
  assert.ok(notices.includes('Reported to LRCLIB. Thanks!'));

  e.setTrack(track('northbound'));
  await until(() => e.model.kind === 'synced');
  const before = lrclib();
  e.setTrack(t);
  await until(() => e.model.kind === 'synced');
  assert.ok(lrclib() > before, 'asked LRCLIB again');
  assert.equal(Number(e.model.trackId), id, 'and shows the same upload, in case it was fixed');
});

test('when LRCLIB can\'t be reached the lyrics still stay hidden, and it says so', async () => {
  const { e, notices } = setup();
  e.reporter = async () => false;
  e.setTrack(track('lanterns'));
  await until(() => e.model.kind === 'synced');
  await e.report();
  assert.equal(e.model.kind, 'none');
  assert.match(notices[notices.length - 1], /nothing was reported/);
});

test('without the app to send it, there is no report button', async () => {
  const { e } = setup();
  e.setTrack(track('lanterns'));
  await until(() => e.model.kind === 'synced');
  assert.ok(!e.canReport());
});

test('showing lyrics without their timing keeps every sung line, in order', async () => {
  const { e } = setup();
  e.setTrack(track('lanterns'));
  await until(() => e.model.kind === 'synced');
  const lines = e.model.items.filter((it) => !it.gap && it.text).map((it) => it.text);
  e.unsync();
  assert.equal(e.model.kind, 'plain');
  assert.deepEqual(e.model.plain.map((p) => p.text), lines);
});
