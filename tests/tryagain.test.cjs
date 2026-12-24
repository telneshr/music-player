// The app's own code (C#), read as text: what a failure at the wrong moment must not cost.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (p) => fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop', p), 'utf8').replace(/\r\n/g, '\n');

test('the ad blocker counts as looked for only once GitHub has answered, and is asked for again until it does', () => {
  const update = read('AdBlock.cs').split('static async Task<bool> Update(')[1];
  assert.ok(update.indexOf('GetStringAsync(Latest)') < update.indexOf('File.WriteAllText(stamp'));
  const main = read('MainWindow.xaml.cs');
  assert.match(main, /if \(await UpdateAdblock\(\)\) return;/);
  const own = main.slice(main.indexOf('async Task<bool> UpdateAdblock()'), main.indexOf('void SendAdblock()'));
  assert.match(own, /return false;/);
  assert.match(own, /NoteProblem\("ad blocker not fetched/);
});
test('no song of a long playlist is left out on the way to Spotify', () => {
  const most = Number(/IsMatch\(x\)\)\.Distinct\(\)\.Take\((\d+)\)/.exec(read('SpotifyApi.cs'))[1]);
  assert.ok(most >= 10000, String(most)); // (Spotify's own limit for a playlist)
});
