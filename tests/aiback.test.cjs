// Tests for the way back to Spotify once the AI has heard a song on YouTube Music (aiBackFollow, aiBackDone in
// ui/app.js). Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop/ui/app.js'), 'utf8');
const code = app.slice(app.indexOf('let aiBack = null'), app.indexOf('function askAi('));

// Plays these states on YouTube Music, then the AI says `st`. What Spotify is sent: its "at", or null.
function back(states, st = 'partlyWhole') {
  let sent = null;
  const c = { state: {}, lastStateSeen: null, toast() {}, $: () => ({ checked: true }), send: (what, n, text) => { assert.equal(what, 'spotifyBack'); sent = JSON.parse(text).at; } };
  const f = vm.runInNewContext(`${code}; aiBack = { key: 'k', video: 'v', from: 'Song', pos: 0, dur: 0, ended: false }; ({ aiBackFollow, aiBackDone })`, c);
  for (const s of states) { f.aiBackFollow(s); c.state.id = s.id; c.state.source = s.source || 'youtube'; c.lastStateSeen = s; }
  f.aiBackDone('k', 'listening');
  assert.equal(sent, null);
  f.aiBackDone('k', st);
  return sent;
}
const at = (pos, more) => ({ id: 'v', pos, dur: 200, playerState: 1, playing: true, ...more });

test('heard before its end: the same moment on Spotify', () => assert.equal(back([at(10), at(120)], 'working'), 120));
test('over, and nothing follows it: Spotify\'s next song', () => assert.equal(back([at(10), at(150), at(190, { playerState: 0, playing: false })]), -1));
test('in its last seconds: Spotify\'s next song', () => assert.equal(back([at(10), at(198)], 'working'), -1));
test('over, and YouTube Music went on by itself: Spotify\'s next song', () => assert.equal(back([at(199), at(2, { id: 'w' })]), -1));
test('another song picked, Spotify played, or stopped: left alone', () => {
  assert.equal(back([at(50), at(2, { id: 'w' })]), null);
  assert.equal(back([at(50), { id: 's', source: 'spotify', playing: true }]), null);
  assert.equal(back([at(50)], 'stopped'), null);
});
