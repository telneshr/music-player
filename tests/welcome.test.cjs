// Tests for the welcome somebody new meets (ui/welcome.js): when it shows by itself, its steps, and what screens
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
});

test('the app only lets it wait on a PC telnes was never on, until it is over', () => {
  const cs = read('FirstStart.cs');
  assert.match(cs, /if \(!hadData\) Mark\(WelcomeFile, true\);\s+welcomeWaits = File\.Exists\(WelcomeFile\);/);
  assert.match(cs, /void EndWelcome\(\)\s+\{\s+welcomeWaits = false;\s+Mark\(WelcomeFile, false\);/);
  // A test copy on the real data folder writes none of it, and never says the note about the clock.
  assert.match(cs, /bool KeepsNothing => TestCopy && FreshDir == null;\s+bool TestCopy => probeDir != null;/);
  assert.match(cs, /void Mark\(string file, bool on\)\s+\{\s+if \(KeepsNothing\) return;/);
  assert.match(cs, /if \(KeepsNothing \|\| startedInTray \|\| File\.Exists\(TrayToldFile\)\) return;/);
});

test('its steps: four at most, signing in only for what was picked, Google’s question only when it stands there', () => {
  assert.deepEqual(M.steps({}), ['services', 'begin']);
  assert.deepEqual(M.steps({ picked: ['spotify'] }), ['services', 'signin', 'begin']);
  assert.deepEqual(M.steps({ consent: true }), ['services', 'consent', 'begin']);
  assert.equal(M.steps({ picked: ['youtube', 'spotify'], consent: true }).length, 4);
  assert.deepEqual(M.steps({ picked: ['youtube'], consent: true, signedIn: true }), ['services', 'signin', 'begin']);
});

test('on and back, past a step that is no longer needed', () => {
  assert.equal(M.beside('services', 1, { picked: ['youtube'] }), 'signin');
  assert.equal(M.beside('services', 1, { consent: true }), 'consent');
  assert.equal(M.beside('consent', 1, { consent: false }), 'begin'); // (answered while it showed)
  assert.equal(M.beside('begin', -1, {}), 'services');
  assert.equal(M.beside('begin', -1, { picked: ['youtube'] }), 'signin');
  assert.equal(M.beside('begin', 1, {}), null);
  assert.equal(M.beside('services', -1, {}), null);
});

test('one service after the other: the yellow button is the next one to sign in to', () => {
  const both = ['youtube', 'spotify'];
  assert.equal(M.signins(both, {}).next, 'youtube');
  assert.equal(M.signins(both, { signedIn: true }).next, 'spotify');
  assert.deepEqual(M.signins(both, { signedIn: true, spotifySignedIn: true }), { rows: [{ id: 'youtube', done: true }, { id: 'spotify', done: true }], next: '' });
  assert.equal(M.signins(['spotify'], { signedIn: true }).next, 'spotify');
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
  const src = read('ui/welcome.js').slice(read('ui/welcome.js').indexOf('const SCREENS'));
  const texts = [...src.matchAll(/(?:head|text): (?:s\.next \? )?'((?:[^'\\]|\\.)+)'(?: : '((?:[^'\\]|\\.)+)')?|(?:button|emptyState)\((?:s\.next \? )?'((?:[^'\\]|\\.)+)'(?:(?: :|,) '((?:[^'\\]|\\.)+)')?|make\('span', '(?:welsub)?', (?:[^']*)'((?:[^'\\]|\\.)+)'|card\('\w+', '((?:[^'\\]|\\.)+)'/g)]
    .flatMap((m) => m.slice(1)).filter(Boolean).map((t) => t.replace(/\\'/g, '\''));
  assert.ok(texts.length > 15, String(texts.length));
  const missing = texts.filter((t) => !(t in exact) && t !== 'btn primary' && t !== 'span');
  assert.deepEqual(missing, []);
  const cs = read('Lang.cs');
  const hr = cs.slice(cs.indexOf('Hr = new()'), cs.indexOf('En = new()'));
  for (const [, t] of (read('FirstStart.cs') + read('TrayNote.cs')).matchAll(/"(Sign in line: \w+|Go back|Quit instead|OK|telnes is still on|Your music[^"]+|It waits[^"]+|To open it[^"]+)"/g)) assert.ok(hr.includes(`["${t}"]`), t);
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
