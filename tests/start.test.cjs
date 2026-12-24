// The end of telnes' start (ui/start.js): whatever fails before it, telnes is told that the page is there.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (p) => fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop', p), 'utf8');
const STEPS = ['showView', 'setUpLyricsView', 'SeekBar', 'requestAnimationFrame', 'Size'];

function start(broken) {
  const done = [], step = (name) => () => { if (name === broken) throw new Error('broken'); done.push(name); };
  const c = { console: { error: () => {} }, stored: (k, v) => v, tick: () => {}, state: {}, send: (cmd) => done.push(cmd),
    showView: step('showView'), setUpLyricsView: step('setUpLyricsView'), SeekBar: { init: step('SeekBar') }, requestAnimationFrame: step('requestAnimationFrame'), Size: { start: step('Size') } };
  if (broken === 'gone') delete c.Size; // (its script didn't load at all)
  vm.runInNewContext(read('ui/start.js'), c);
  return done;
}

test('the page says it is ready, last', () => {
  assert.deepEqual(start(), [...STEPS, 'ready']);
});
test('with any one step failing, the others still run and the page still says it is ready', () => {
  for (const broken of STEPS) assert.deepEqual(start(broken), [...STEPS.filter((s) => s !== broken), 'ready'], broken);
  assert.deepEqual(start('gone'), [...STEPS.filter((s) => s !== 'Size'), 'ready']);
});
test('updates are looked for even if the page never says so', () => {
  assert.match(read('MainWindow.xaml.cs'), /await StartUi\(moving\);[\s\S]{0,500}StartUpdateChecks\(\);/);
});
