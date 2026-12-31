// What telnes says an AI key sends: the same in Settings and in the one-time message, in both languages, and complete.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const html = read('src/YTMusicDesktop/ui/index.html'), app = read('src/YTMusicDesktop/ui/app.js'), hr = read('src/YTMusicDesktop/ui/lang-hr-app.js');
const said = (block) => [...block.matchAll(/<(p|li)(?: class="\w+")?>(.*?)<\/\1>/g)].map((m) => m[2]);
const notes = [...html.matchAll(/<div class="[^"]*\bainote\b[^"]*">([\s\S]*?)<\/div>/g)].map((m) => said(m[1]));

test('Settings and the one-time message say the same', () => {
  assert.equal(notes.length, 2);
  assert.ok(notes[0].length >= 6);
  assert.deepEqual(notes[1].slice(0, notes[0].length), notes[0]);
});

test('everything it says is there in Croatian', () => {
  for (const line of notes[1]) assert.ok(hr.includes("'" + line + "':"), line);
});

// A new way of asking an AI company has to be named in the note: add it here once it is.
test('every kind of question an AI key is used for is known', () => {
  const asks = [...read('lyrics/src/gemini.ts').matchAll(/^  async (\w+)\(/gm)].map((m) => m[1]).filter((n) => !/^(call|ask|send|post|chat)/i.test(n));
  assert.deepEqual(asks.sort(), ['explain', 'identify', 'readJapanese', 'readNotes', 'translate']);
});

test('the AI that times words has no way to reach the internet', () => {
  const dir = path.join(root, 'src/YTMusicDesktop');
  const files = fs.readdirSync(dir).filter((f) => /^Ai.*\.cs$/.test(f));
  assert.ok(files.length > 0);
  for (const f of files) assert.doesNotMatch(read('src/YTMusicDesktop/' + f), /HttpClient|WebRequest|System\.Net|Socket/, f);
});

test('no key reaches the lyrics before the message was read', () => {
  assert.equal(app.split('.setGeminiKey(').length - 1, 1);
  assert.match(app, /setGeminiKey\(aiNoteSeen \? geminiKey : ''\)/);
  assert.match(app, /api\[set\]\(aiNoteSeen \? chatKeys\[id\] : ''\)/);
});
