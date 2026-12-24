// YouTube Music's page asks in Windows' language, and telnes reads its answers in English (bridge/player-bridge.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const bridge = fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop/bridge/player-bridge.js'), 'utf8').replace(/\r\n/g, '\n');
const cut = (from, to) => { const a = bridge.indexOf(from), b = bridge.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return bridge.slice(a, b); };

test('what telnes asks YouTube Music for comes in English on a Croatian Windows', async () => {
  const cfg = { HL: 'hr' };
  // (As the page does it: a request says the language set at that moment.)
  const page = { networkManager: { fetch: async () => cfg.HL } };
  const wait = vm.runInNewContext(`${cut('  const waitForNetwork = ', '\n  };')}\n  };\nwaitForNetwork`, { $: () => page, window: { ytcfg: { set: (k, v) => { cfg[k] = v; } } }, setTimeout });
  assert.equal(await (await wait()).fetch('/browse', {}), 'en');
});
test('a page without that setting is asked all the same', async () => {
  const wait = vm.runInNewContext(`${cut('  const waitForNetwork = ', '\n  };')}\n  };\nwaitForNetwork`, { $: () => ({ networkManager: 1 }), window: {}, setTimeout });
  assert.equal(await wait(), 1);
});
