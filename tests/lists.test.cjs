// Tests for the playlists kept ready (ui/lists.js). Made-up answers stand in for YouTube Music. Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop/ui/lists.js'), 'utf8');
const items = (from, n) => Array.from({ length: n }, (_, i) => ({ id: 's' + (from + i), title: 'Song ' + (from + i) }));

// `more`: what each request for the rest of the list answers, one after the other (true: the last 3 songs).
function lists(more) {
  const pending = new Map(), asked = [];
  const answer = (q) => {
    asked.push(q.kind);
    if (q.kind !== 'more') return { ok: true, editable: true, shelves: [{ title: '', items: items(0, 100), more: 'next' }] };
    return more.shift() ? { ok: true, shelves: [{ title: '', items: items(100, 3), more: '' }] } : { ok: false, shelves: [] };
  };
  const context = {
    pending, nextRequest: 1, browseIdOf: () => '', indexedDB: { open() { throw new Error('none'); } }, clearTimeout: () => {},
    setTimeout: (fn, ms) => (ms > 10000 ? 0 : setTimeout(fn, 0)),
    send: (cmd, v, json) => { const q = JSON.parse(json); queueMicrotask(() => pending.get(q.reqId).onAnswer(answer(q))); },
  };
  vm.runInNewContext(src + '\nthis.Lists = Lists;', context);
  return { Lists: context.Lists, asked };
}
const ids = (whole) => whole && whole.shelves.flatMap((s) => s.items).length;

test('a long playlist is read whole, batch by batch', async () => {
  assert.equal(ids(await lists([true]).Lists.fetchWhole({ kind: 'browse', browseId: 'VLa' })), 103);
});
test('a batch that fails once is asked for again', async () => {
  assert.equal(ids(await lists([false, true]).Lists.fetchWhole({ kind: 'browse', browseId: 'VLa' })), 103);
});
test('half a playlist is never taken for the whole one', async () => {
  const { Lists } = lists([false, false]);
  assert.equal(await Lists.fetchWhole({ kind: 'browse', browseId: 'VLa' }), null);
});
test('and never replaces the whole one kept from before', async () => {
  const { Lists } = lists([true, false, false]), query = { kind: 'browse', browseId: 'VLa' };
  await new Promise((done) => Lists.refresh('browse:VLa', query, { listener: done }));
  assert.equal(ids(Lists.get('browse:VLa')), 103);
  Lists.refresh('browse:VLa', query, { maxAge: -1 });
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(ids(Lists.get('browse:VLa')), 103);
});
test('whoever asked for a list hears that it couldn\'t be read', async () => {
  const { Lists } = lists([false, false]), said = [];
  Lists.refresh('browse:VLa', { kind: 'browse', browseId: 'VLa' }, { listener: () => said.push('read'), failed: () => said.push('failed') });
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(said, ['failed']);
});
