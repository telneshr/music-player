// Which AI goes first is kept through the update from 1.2.0, which said only whether Mistral does (ui/app.js, settings).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop/ui/app.js'), 'utf8');
const [, code] = app.match(/aiFirst: (stored\('aiFirst', .*?), checkStyle:/);
const first = (saved) => new Function('stored', 'return ' + code)((k, d) => (k in saved ? saved[k] : d));

test('Mistral first in 1.2.0 stays first; what was picked since wins; else Gemini', () => {
  assert.equal(first({ mistralFirst: true }), 'mistral');
  assert.equal(first({ mistralFirst: true, aiFirst: 'gemini' }), 'gemini');
  assert.equal(first({ mistralFirst: false }), 'gemini');
  assert.equal(first({}), 'gemini');
});
