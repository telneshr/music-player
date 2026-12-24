// Tests for the guided setup somebody new meets (ui/welcome.js): when it shows by itself, its steps, and what screens
// say without an account. Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const at = (f) => path.join(__dirname, '../src/YTMusicDesktop', f), read = (f) => fs.readFileSync(at(f), 'utf8');
const M = require(at('ui/welcome.js'));

test('shows by itself only where nothing of the person’s is saved, and once a start', () => {
  const due = (x) => M.due({ waits: true, used: false, open: false, seen: false, ...x });
  assert.equal(due({}), true);
  assert.equal(due({ waits: false }), false); // finished or closed before, or telnes was here already
  assert.equal(due({ used: true }), false); // songs, searches or playlists are kept: not somebody new
  assert.equal(due({ open: true }), false);
  assert.equal(due({ seen: true }), false); // closed just now, and the app's next word still says it waits
  assert.equal(due({ used: true, step: 'music' }), true); // cut short: a restored backup or a song played meanwhile doesn't end it
});

test('the app only lets it wait on a PC telnes was never on, until it is over', () => {
  const cs = read('FirstStart.cs');
  assert.match(cs, /if \(!hadData\) Mark\(WelcomeFile, true\);\s+welcomeWaits = File\.Exists\(WelcomeFile\);/);
  assert.match(cs, /void EndWelcome\(\)\s+\{\s+welcomeWaits = false;\s+Mark\(WelcomeFile, false\);/);
  // A test copy on the real data folder writes none of it, and never says the note about the clock.
  assert.match(cs, /bool KeepsNothing => TestCopy && FreshDir == null;\s+bool TestCopy => probeDir != null;/);
  assert.match(cs, /void Mark\(string file, bool on, string text = ""\)\s+\{\s+if \(KeepsNothing\) return;/);
  assert.match(cs, /if \(KeepsNothing \|\| startedInTray \|\| File\.Exists\(TrayToldFile\)\) return;/);
});

test('always the same six steps, on and back, and it goes on where it was cut short', () => {
  assert.equal(M.STEPS.length, 6);
  let at = M.first(''), seen = [at];
  while ((at = M.beside(at, 1))) seen.push(at);
  assert.deepEqual(seen, M.STEPS);
  assert.equal(M.beside('hello', -1), null);
  assert.equal(M.beside('song', -1), 'daily');
  assert.equal(M.first('look'), 'look');
  assert.equal(M.first('services'), 'hello'); // (a step this version doesn't have)
});

test('the step is kept by the app, only while the first setup runs, and is a plain word', () => {
  const cs = read('FirstStart.cs');
  assert.match(cs, /void SetupStep\(string\? step\)\s+\{\s+if \(!welcomeWaits\) return;/);
  assert.match(cs, /step is \{ Length: > 0 and < 20 \} && step\.All\(char\.IsAsciiLetterLower\)/);
  for (const s of M.STEPS) assert.match(s, /^[a-z]{1,19}$/);
  // Opened from Settings nothing is kept; restoring a backup starts the interface again, and it goes on with the sign-ins.
  const js = read('ui/welcome.js');
  assert.equal([...js.matchAll(/if \(account\.welcome\) send\('setupStep', 0, step\);/g)].length, 2);
  assert.match(js, /send\('setupStep', 0, 'music'\); \$\('backupOpen'\)\.click\(\)/);
});

test('a service\'s card: connected, its page up, back without signing in, or a page that never came', () => {
  let asked = M.asked({}, { asking: 'youtube' });
  assert.equal(M.card('youtube', { asking: 'youtube' }, asked), ''); // (nobody sees it now)
  asked = M.asked(asked, { asking: '' });
  assert.equal(M.card('youtube', {}, asked), 'back');
  assert.equal(M.card('spotify', {}, asked), '');
  assert.equal(M.card('youtube', { signedIn: true }, asked), 'on');
  assert.deepEqual(M.asked(asked, { signedIn: true }), {});
  asked = M.asked(M.asked({}, { asking: 'spotify', failed: true }), { failed: true });
  assert.equal(M.card('spotify', {}, asked), 'failed');
});

test('Skip leaves a step as it was, and keys of the player stay out of the setup', () => {
  const js = read('ui/welcome.js'), app = read('ui/app.js');
  assert.match(js, /\[\.\.\.before\.values\(\)\]\.forEach\(\(put\) => put\(\)\); move\(1\);/);
  assert.match(app, /function onKey\(e\) \{\s+if \(Size\.key\(e\)\)[^\n]+\s+if \(Welcome\.isOpen\) return;/);
  assert.match(app, /if \(Welcome\.isOpen\) \{ Welcome\.back\(\); return; \}/);
  assert.match(js, /if \(box\.hidden \|\| e\.defaultPrevented \|\| document\.querySelector\('dialog\[open\]'\)\) return;/); // (Esc in the backup window)
});

test('Skip undoes only what was changed there: what the app said meanwhile, and what nobody touched, stays', () => {
  const js = read('ui/welcome.js');
  // The real thing, on made-up switches.
  const part = js.slice(js.indexOf('  const before = new Map();'), js.indexOf('  const skip = '))
    + js.match(/  const press = .*/)[0] + '\n' + js.match(/  const pickIn = .*/)[0];
  const made = { startup: { checked: false }, room: { value: 'all' } };
  for (const e of Object.values(made)) e.dispatchEvent = () => {};
  const s = new Function('$', part + '\nreturn { before, press, pickIn, skip: () => [...before.values()].forEach((put) => put()) };')((id) => made[id]);
  made.startup.checked = true; // (the app's word, after the step was drawn)
  s.skip();
  assert.equal(made.startup.checked, true);
  s.pickIn('room', 'off'); s.pickIn('room', 'media');
  s.press('startup', false); s.press('startup', true); s.press('startup', false);
  s.skip();
  assert.deepEqual([made.room.value, made.startup.checked], ['all', true]);
  assert.match(js, /if \(moved\) before\.clear\(\);/);
});

test('Spotify is off again after backing out, on a second try too, unless its page is already past the sign-in', () => {
  const cs = read('FirstStart.cs');
  assert.match(cs, /spotifyByAsking \|= !spotifyOn;/);
  assert.match(cs, /spotifyByAsking && !spotifySignedIn && HostOf\(Spotify\.CoreWebView2\?\.Source \?\? ""\) != "open\.spotify\.com"\) _ = SetSpotify\(false\);\s+spotifyByAsking = false;/);
});

test('a test copy never writes the PC\'s own "Start with Windows"', () => {
  const c = read('MainWindow.xaml.cs').match(/case "setStartup":[\s\S]+?SetStartup\(value != 0\);/)[0];
  assert.match(c, /#if DEBUG[\s\S]+if \(probeDir != null\) \{[^}]+\}\)\); return; \}\s+#endif/);
});

test('what a screen says without an account: nothing before it is known', () => {
  assert.equal(M.missing({ known: false }, undefined), '');
  assert.equal(M.missing({ known: false, consent: true }, undefined), 'consent');
  assert.equal(M.missing({ known: true }, false), 'signedOut');
  assert.equal(M.missing({ known: true, consent: true }, true), '');
});

test('every text of it is there in Croatian too', () => {
  global.window = { TELNES_LANG: {} };
  for (const f of fs.readdirSync(at('ui')).filter((x) => /^lang-hr/.test(x))) (0, eval)(read('ui/' + f));
  const { exact } = window.TELNES_LANG.hr;
  delete global.window;
  // Every string in it that is a text: it begins with a capital, or is a sentence of more words.
  const own = new Set(['YouTube Music', 'Spotify', 'English', 'Hrvatski', 'Sign in to ', 'Enter', 'Escape', 'ArrowRight']);
  const src = read('ui/welcome.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const texts = [...src.matchAll(/'((?:[^'\\\n]|\\.)+)'/g)].map((m) => m[1].replace(/\\'/g, '\'')).filter((t) => (/^[A-Z][a-z]/.test(t) || /^telnes .* /.test(t)) && !own.has(t));
  assert.ok(texts.length > 45, String(texts.length));
  assert.deepEqual(texts.filter((t) => !(t in exact)), []);
  const cs = read('Lang.cs');
  const hr = cs.slice(cs.indexOf('Hr = new()'), cs.indexOf('En = new()'));
  for (const [, t] of (read('FirstStart.cs') + read('TrayNote.cs')).matchAll(/"(Go back|Try again|Back to telnes|Quit instead|OK|telnes is still on|Your music[^"]+|It waits[^"]+|To open it[^"]+)"/g)) assert.ok(hr.includes(`["${t}"]`), t);
  for (const which of ['youtube', 'spotify', 'consent', 'again', 'failed']) for (const part of ['head', 'line']) assert.equal(cs.split(`["Sign in ${part}: ${which}"]`).length, 3, which); // (both languages)
});

test('Home says "Listen again" only to somebody who has listened: without an account it is YouTube Music\'s choice', () => {
  const app = read('ui/app.js'), line = app.match(/const listenTitle = .*;/)[0];
  const title = (homeLoaded) => new Function('homeLoaded', `${line} return listenTitle();`)(homeLoaded);
  assert.equal(title('out'), 'From YouTube Music');
  assert.equal(title('in'), 'Listen again');
  assert.equal(title(false), 'Listen again');
  assert.match(app, /homeRow\(listenTitle\(\), songsFirst/);
  assert.match(read('ui/homecustom.js'), /key === 'listenAgain'\) return \{ title: listenTitle\(\)/);
});

test('back in telnes without having signed in, YouTube Music\'s page comes back too', () => {
  // (Google's page takes its place, and without it nothing can be searched or played.)
  const leave = read('MainWindow.xaml.cs').match(/void LeavePage\(\)\s+\{[^}]+\}/)[0];
  assert.ok(leave.indexOf('LeaveSignIn();') > 0 && leave.indexOf('LeaveSignIn();') < leave.indexOf('ShowPage(false)'), 'before ShowPage, which forgets which page was asked for');
  assert.match(read('FirstStart.cs'), /if \(askedPage == "youtube" \|\| \(!AtMusic && !AtConsent\)\) \{ pageComing = true; Player\.CoreWebView2\?\.Navigate\(Home\);/);
  // What is searched or pressed before it is there waits for its first word, instead of being lost.
  const cs = read('MainWindow.xaml.cs');
  assert.match(cs, /if \(pageComing && cmd is "fetch" or "play"\) \{ held\.Add/);
  assert.match(cs, /if \(type == "state"\)\s+\{\s+if \(pageComing\) PageCame\(\);/);
});

test('YouTube Music never gets to ask "Leave site?" when telnes goes to the sign-in page', () => {
  const js = read('bridge/player-bridge.js'), line = js.match(/  window\.addEventListener\('beforeunload'.*/)[0];
  assert.ok(js.indexOf(line) < js.indexOf('const player ='), 'before anything else');
  const page = new EventTarget();
  new Function('window', line)(page);
  page.addEventListener('beforeunload', (e) => e.preventDefault()); // (the page's own, added later)
  const e = new Event('beforeunload', { cancelable: true });
  page.dispatchEvent(e);
  assert.equal(e.defaultPrevented, false);
});
