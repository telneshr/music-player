// The interface's own pages are on this PC, so SmartScreen isn't asked about them: it held the start up
// for about a second. It counts for every view of one browser, so the mini player says the same, and
// YouTube's and Spotify's pages, real web pages in another browser, keep it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname, '../src/YTMusicDesktop');
const read = (p) => fs.readFileSync(path.join(dir, p), 'utf8');
const OFF = /Settings\.IsReputationCheckingRequired = false;/g;

test('the interface turns it off before its first page', () => {
  const start = read('LightDrawing.cs').split('async Task StartUi(')[1].split('void SetUpCore(')[0];
  const off = start.search(/ui\.Settings\.IsReputationCheckingRequired = false;/);
  assert.ok(off > 0);
  assert.ok(off < start.indexOf('WriteUiData(moving)') && off < start.indexOf('ui.Navigate('));
});
test('the mini player, in the same browser, too', () => {
  assert.match(read('MainWindow.xaml.cs'), /new MiniWindow\(uiEnvironment,/);
  const mini = read('MiniWindow.cs');
  assert.ok(mini.search(OFF) > 0 && mini.search(OFF) < mini.indexOf('core.Navigate('));
});
test('no other view turns it off', () => {
  const found = fs.readdirSync(dir).filter((f) => f.endsWith('.cs')).flatMap((f) => (read(f).match(OFF) || []).map(() => f));
  assert.deepEqual(found.sort(), ['LightDrawing.cs', 'MiniWindow.cs']);
});
