// A search without internet can be tried again with one press, like one YouTube Music didn't answer (ui/search.js, problem).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const code = fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop/ui/search.js'), 'utf8').replace(/\r\n/g, '\n');
const a = code.indexOf('  function problem(query, answered) {'), body = code.slice(a, code.indexOf('\n  }\n', a) + 5);

test('offline: "Try again" makes the same search', () => {
  const runs = [], problem = new Function('offline', 'emptyState', 'run', 'filter', `${body}\nreturn problem;`)(true, (title, text, action) => ({ title, action }), (q, o) => runs.push([q, o.filter]), 'songs');
  const e = problem('numb', []);
  assert.equal(e.title, 'You\'re offline');
  assert.equal(e.action.label, 'Try again');
  e.action.run();
  assert.deepEqual(runs, [['numb', 'songs']]);
});
