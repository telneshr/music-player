// A song of Spotify's that Spotify can't start, and one picked after it (ui/app.js, bridge/spotify-bridge.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (p) => fs.readFileSync(path.join(__dirname, '../src/YTMusicDesktop', p), 'utf8').replace(/\r\n/g, '\n');
const app = read('ui/app.js'), bridge = read('bridge/spotify-bridge.js');
const cut = (src, from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a + 1); assert.ok(a >= 0 && b > a, from); return src.slice(a, b); };
const settle = () => new Promise((r) => setTimeout(r, 5));

// telnes with a Spotify song picked; the clock is turned by hand.
function telnes({ twin = { endpoint: { watchEndpoint: { videoId: 'v1' } } } } = {}) {
  const c = {
    sent: [], toasts: [], timers: new Map(), n: 0, state: { source: 'youtube' }, offline: false, performance, console,
    window: { chrome: { webview: { postMessage: (m) => c.sent.push(m) } } },
    setTimeout: (f, ms) => { c.timers.set(++c.n, { f, ms }); return c.n; }, clearTimeout: (id) => c.timers.delete(id),
    hidden: 0, $: () => ({ checked: true, classList: { remove: () => { c.hidden++; } } }), toast: (t) => c.toasts.push(t), coreTitle: (t) => String(t).toLowerCase(), twinSearchFailed: false,
    MainList: { onSend: () => {}, takesSpotify: () => false }, Mixes: { onPlayAsked: () => {} }, SongRadio: { ask: (hit) => JSON.stringify(hit), wanted: () => false },
    find: null, youTubeTwin: (s) => new Promise((r) => { c.find = () => r(s.source === 'spotify' && s.id && s.title && s.artist ? twin : null); }), resuming: false, spotifyHolds: () => false, lastSong: null, resumeStarted: false, resumeTo: null, Downloads: {},
    SpotifyRest: vm.runInNewContext(read('ui/spotifyrest.js') + ';SpotifyRest', { performance: { now: () => c.clock }, setTimeout: (f, ms) => { c.slow = { f, ms }; return 1; }, clearTimeout: () => { c.slow = null; }, toast: (t) => c.toasts.push(t), I18N: { tr: (s) => s }, $: () => ({ textContent: '', classList: { remove() {} } }) }), clock: 1000,
    stored: () => true, artistOfItem: () => 'Adele', lengthIn: () => 200, secondNames: () => [],
  };
  const code = [cut(app, 'const send = (cmd', '\n};') + '\n};', cut(app, "// Spotify's page got stuck", '// The twin of the Spotify song playing, once'),
    'let spotifyAsk = null, spotifyAskTurn = 0;', cut(app, 'function dropSpotifyAsk', '\n}') + '\n}',
    cut(app, 'const coreTitleWords', '// (Something else was asked for'), cut(app, 'function spotifyFirst', '\n}') + '\n}', cut(app, 'function playOnSpotifyFirst', '\n}') + '\n}',
    cut(app, 'function playSpotifyId', '\n}') + '\n}', cut(app, 'function playSpotifyTrack', '\n}') + '\n}', cut(app, 'function resumeNow', '\n}') + '\n}',
    `({ playSpotifyId, playSpotifyTrack, resumeNow, send, stuck: onSpotifyStuck,
      played: (m) => (typeof onSpotifyDirectPlayed === 'function' ? onSpotifyDirectPlayed(m) : false), looking: (a) => { spotifyAsk = a; }, asked: () => spotifyAsk, first: spotifyFirst, message: (m) => { ${/m\.type === 'paused'\) .*?;/.exec(app)[0].replace(/^/, 'if (')} if (m.type === 'spotify') { ${/m\.type === 'spotify'\) \{ (.*?;)/.exec(app)[1]} } } })`].join('\n');
  return Object.assign(vm.runInNewContext(code, vm.createContext(c)), { c, cmds: () => c.sent.map((m) => m.cmd).filter((x) => x !== 'uiProblem') });
}
const ALBUM = 'a'.repeat(22), SONG = { id: `sp:${ALBUM}:Hello`, title: 'Hello', artist: 'Adele' };

test('a Spotify song picked by itself that Spotify can not start plays from YouTube Music', async () => {
  for (const start of [(t) => t.playSpotifyId(SONG), (t) => t.playSpotifyTrack({ albumId: ALBUM, id: 'x', title: 'Hello', artist: 'Adele' }),
    (t) => { t.c.lastSong = { ...SONG, source: 'spotify', pos: 0 }; t.resumeNow(); }]) {
    const t = telnes();
    start(t);
    assert.deepEqual(t.cmds(), ['spotifyPlay']);
    t.played({ ok: false, why: 'unavailable' });
    if (t.c.find) t.c.find();
    await settle();
    assert.deepEqual(t.cmds(), ['spotifyPlay', 'play']);
    assert.match(t.c.sent.find((m) => m.cmd === 'uiProblem').id, /unavailable/);
    assert.doesNotMatch(t.c.sent.find((m) => m.cmd === 'uiProblem').id, /Hello|Adele/);
  }
});
test('no answer from Spotify at all: the same, after its time', async () => {
  const t = telnes();
  t.playSpotifyId(SONG);
  const wait = [...t.c.timers.values()].find((x) => x.ms >= 25000);
  assert.ok(wait);
  wait.f(); t.c.find(); await settle();
  assert.deepEqual(t.cmds(), ['spotifyPlay', 'play']);
});
test('when nothing sounded, the next song picked plays from YouTube Music at once, for a minute', async () => {
  const t = telnes();
  t.playSpotifyId(SONG);
  t.played({ ok: false, why: 'notStarted' });
  t.c.find(); await settle();
  t.playSpotifyId(SONG);
  t.c.find(); await settle();
  assert.deepEqual(t.cmds(), ['spotifyPlay', 'play', 'play']);
  assert.match(t.c.toasts.at(-1), /^Spotify isn't starting songs right now, so/);
  assert.equal(t.first({ title: 'Skyfall', time: '4:46' }, { watchEndpoint: { videoId: 'v2' } }), false);
  t.c.clock += 61000;
  t.playSpotifyId(SONG);
  assert.deepEqual(t.cmds().slice(3), ['spotifyPlay']);
});
test('a song that takes long is said to be still tried, once, and not after it\'s heard', () => {
  const t = telnes();
  t.playSpotifyId(SONG);
  assert.equal(t.c.slow.ms, 4000);
  t.c.slow.f();
  assert.equal(t.c.toasts.at(-1), 'Spotify is slow to start this song. Still trying…');
  t.playSpotifyId(SONG);
  t.send('play', 0, '{}');
  assert.equal(t.c.slow, null);
  t.playSpotifyId(SONG);
  t.c.SpotifyRest.onState({ id: 'x', source: 'spotify', playing: true, pos: 3 }); // (heard before the answer comes)
  assert.equal(t.c.slow, null);
  assert.match(app, /m\.type === 'spotifyPlayed'\) \{ SpotifyRest\.answered\(\);/);
});
test('Spotify began it after all while YouTube Music was searched: it isn\'t started a second time', async () => {
  const t = telnes();
  t.playSpotifyId(SONG);
  t.played({ ok: false, why: 'notStarted' });
  t.c.state = { source: 'spotify', playing: true, title: 'Hello' };
  t.c.find(); await settle();
  assert.deepEqual([t.cmds(), t.c.hidden], [['spotifyPlay'], 1]); // (nor does "Looking for it" stay up)
  // The same when its playlist was tried first, so that Spotify rests already.
  const r = telnes();
  r.c.SpotifyRest.failed('notStarted');
  r.playSpotifyId(SONG);
  r.c.state = { source: 'spotify', playing: true, title: 'Hello' };
  r.c.find(); await settle();
  assert.deepEqual(r.cmds(), []);
});
test('a song whose place on Spotify is known is played from there without a search', () => {
  const t = telnes(), there = { album: ALBUM, track: 'x'.repeat(22), title: 'Skyfall', dur: 286 };
  t.c.MainList.there = there;
  assert.equal(t.first({ title: 'Skyfall', time: '4:46' }, { watchEndpoint: { videoId: 'v2' } }), true);
  assert.deepEqual(t.cmds(), ['spotifyPlay']);
  assert.deepEqual(JSON.parse(t.c.sent.find((m) => m.cmd === 'spotifyPlay').id), { album: ALBUM, track: there.track, title: 'Skyfall' });
  assert.equal(t.asked().playing, true);
});
test('a song only Spotify has is asked for there all the same', async () => {
  const t = telnes({ twin: null });
  t.playSpotifyId(SONG);
  t.played({ ok: false, why: 'notStarted' });
  t.c.find(); await settle();
  t.playSpotifyId(SONG);
  t.c.find(); await settle();
  assert.deepEqual(t.cmds(), ['spotifyPlay', 'spotifyPlay']);
});
test('a song Spotify can\'t play says nothing about the next one', async () => {
  const t = telnes();
  t.playSpotifyId(SONG);
  t.played({ ok: false, why: 'unavailable' });
  t.c.find(); await settle();
  t.playSpotifyId(SONG);
  assert.deepEqual(t.cmds(), ['spotifyPlay', 'play', 'spotifyPlay']);
});
test('Spotify heard playing ends its rest, a song stuck at the start doesn\'t', () => {
  const { SpotifyRest: rest } = telnes().c, s = { id: 'x', source: 'spotify', playing: true, pos: 0 };
  rest.failed('tooSlow');
  rest.onState(s); rest.onState({ ...s, source: 'youtube', pos: 50 }); rest.onState({ ...s, playing: false, pos: 50 });
  assert.equal(rest.on, true);
  rest.onState({ ...s, pos: 5 });
  assert.equal(rest.on, false);
  // (The song that played there before goes on while the one asked for doesn't start: that isn't Spotify starting songs.)
  rest.failed('notStarted');
  rest.onState({ ...s, pos: 7 });
  assert.equal(rest.on, true);
  rest.onState({ ...s, id: 'y', pos: 3 });
  assert.equal(rest.on, false);
});
test('one that plays after all is not started a second time', async () => {
  const t = telnes();
  t.playSpotifyId(SONG);
  t.c.state = { source: 'spotify', playing: true, title: 'Hello' };
  [...t.c.timers.values()].find((x) => x.ms >= 25000).f(); await settle();
  assert.deepEqual(t.cmds(), ['spotifyPlay']);
});
test('another song picked meanwhile is the one that plays', async () => {
  let t = telnes();
  t.playSpotifyId(SONG);
  t.send('play', 0, '{}');
  assert.equal([...t.c.timers.values()].filter((x) => x.ms >= 25000).length, 0);
  // While its twin is looked for:
  t = telnes();
  t.playSpotifyId(SONG);
  t.played({ ok: false, why: 'unavailable' });
  t.send('play', 0, 'other');
  t.c.find(); await settle();
  assert.deepEqual(t.cmds(), ['spotifyPlay', 'play']);
});
test('a song still looked for on Spotify does not start over one picked after it', () => {
  for (const cmd of ['play', 'spotifyPlay', 'spotifyPlayList', 'jump', 'next']) {
    const t = telnes();
    t.looking({ id: 'sf1', timer: 0 });
    t.send(cmd, 0, '');
    assert.equal(t.asked(), null, cmd);
  }
  const t = telnes();
  t.looking({ id: 'sf1', timer: 0 });
  t.send('volume', 5);
  assert.ok(t.asked());
});
test('the page is told that something else plays, and stops starting its song', () => {
  assert.match(read('MainWindow.xaml.cs'), /cmd is "play" or "jump" or "jumpAuto"\) Spotify\.CoreWebView2\?\.PostWebMessageAsJson\(JsonSerializer\.Serialize\(new \{ cmd = "playDrop" \}\)\)/);
  assert.match(bridge, /c\.cmd === 'playDrop'\) \{ dropStart\(\); return; \}/);
});

test('paused, or Spotify switched off, while a song is still being started: nothing starts by itself later', async () => {
  for (const m of [{ type: 'paused' }, { type: 'spotify', on: false }]) {
    let t = telnes();
    t.playSpotifyId(SONG);
    t.message(m);
    assert.equal([...t.c.timers.values()].filter((x) => x.ms >= 25000).length, 0);
    t = telnes();
    t.looking({ id: 'sf1', timer: 0 });
    t.message(m);
    assert.equal(t.asked(), null);
    t = telnes(); // (its twin is being looked for)
    t.playSpotifyId(SONG);
    t.played({ ok: false, why: 'unavailable' });
    t.message(m);
    t.c.find(); await settle();
    assert.deepEqual(t.cmds(), ['spotifyPlay']);
  }
  const on = telnes();
  on.looking({ id: 'sf1', timer: 0 });
  on.message({ type: 'spotify', on: true });
  assert.ok(on.asked());
});
test('a song looked for on Spotify first takes the place of the one picked before it', async () => {
  const other = { title: 'Skyfall', time: '4:46' }, e = { watchEndpoint: { videoId: 'v2' } };
  let t = telnes();
  t.playSpotifyId(SONG);
  assert.equal(t.first(other, e), true);
  assert.equal([...t.c.timers.values()].filter((x) => x.ms >= 25000).length, 0);
  assert.ok(t.asked());
  t = telnes();
  t.playSpotifyId(SONG);
  t.played({ ok: false, why: 'unavailable' });
  t.first(other, e);
  t.c.find(); await settle();
  assert.deepEqual(t.cmds(), ['spotifyPlay', 'spotifyFind']);
});
test('every way to pause tells both the interface and Spotify\'s page', () => {
  const main = read('MainWindow.xaml.cs'), view = read('SpotifyView.cs');
  assert.equal(main.split('if (pauses) DropStarting();').length, 3);
  assert.match(view, /cmd = "playDrop"[\s\S]{0,120}type = "paused"/);
  // A song waiting for YouTube Music's page doesn't come after a newer one, or a pause, either.
  assert.match(view, /void DropStarting\(\)\s*\{\s*DropHeldPlay\(\);/);
  for (const part of [/DropHeldPlay\(\);\s*PlayOnSpotify\(id\);/, /DropHeldPlay\(\);\s*PlayListOnSpotify\(id\);/, /"jumpAuto"\) DropHeldPlay\(\);\s*if \(pageComing/]) assert.match(main, part);
});

// Spotify's page: the row is pressed, something else is picked, and the song sounds only then.
test('a song whose row was pressed already is paused as it starts, and never told as playing', async () => {
  const run = async ({ drop, again }) => {
    let now = 0, sounds = false, paused = 0;
    const button = { getAttribute: () => 'Play Hello', click: () => {} };
    const row = { querySelectorAll: () => [button], getAttribute: () => null, isConnected: true };
    const c = { post: () => {}, performance: { now: () => now }, setTimeout: () => {}, otherDevice: () => false, playsHere: () => sounds, playsElsewhere: () => false, claimHere: async () => false,
      commands: { pause: () => { sounds = false; paused++; } }, navigator: { mediaSession: { metadata: { title: 'Hello' } } }, wait: async (ms) => { now += ms; c.tick(); }, tick: () => {} };
    const b = vm.runInNewContext(`${cut(bridge, '  const core = (t)', '\n')}\n${cut(bridge, '  let starting = 0', '  // ---------- a song of a playlist, played')}\n${cut(bridge, '  let playTurn = 0;', '\n')}\n({ startRow, dropStart, askedAgain, hush, hushed })`, vm.createContext(c));
    let on = true;
    c.tick = () => { if (now === 500 && drop) { on = false; b.dropStart(); } };
    await b.startRow({ r: row, t: 'Hello' }, () => on && now < 1000);
    if (again) b.askedAgain();
    now += 1500; sounds = true;
    const told = sounds && !b.hushed();
    b.hush();
    return { sounds, paused, told };
  };
  assert.deepEqual(await run({ drop: true }), { sounds: false, paused: 1, told: false });
  assert.deepEqual(await run({ drop: false }), { sounds: true, paused: 0, told: true });
  assert.deepEqual(await run({ drop: true, again: true }), { sounds: true, paused: 0, told: true }); // (played again by the person)
});

// Spotify's page: how long a row that was pressed is waited for, and how often it's pressed.
test('a song Spotify shows nothing of is pressed once more, and given up sooner than one it\'s loading', async () => {
  const run = async ({ soundsAt = Infinity, loadsAt = Infinity, phoneAt = Infinity, claims = false, brief = false, on = () => true, drop = 0 } = {}) => {
    let now = 0, presses = 0, paused = false;
    const sounds = () => now >= soundsAt && !paused, loads = () => now >= loadsAt;
    const button = { getAttribute: () => (sounds() || loads() ? 'Pause Hello' : 'Play Hello'), click: () => { presses++; } };
    const c = { post: () => {}, performance: { now: () => now }, setTimeout: () => {}, otherDevice: () => now >= phoneAt, playsHere: sounds, playsElsewhere: () => !sounds() && loads(), claimHere: async () => { now += 2700; return claims; },
      commands: { pause: () => { paused = true; } }, navigator: { mediaSession: { get metadata() { return sounds() ? { title: 'Hello' } : null; } } }, wait: async (ms) => { now += ms; } };
    const b = vm.runInNewContext(`${cut(bridge, '  const core = (t)', '\n')}\n${cut(bridge, '  let starting = 0', '  // ---------- a song of a playlist, played')}\n${cut(bridge, '  let playTurn = 0;', '\n')}\n({ startRow, dropStart, hush, saw: () => saw })`, vm.createContext({ ...c, saw: '' }));
    const why = await b.startRow({ r: { querySelectorAll: () => [button], getAttribute: () => null, isConnected: true }, t: 'Hello' }, on, brief), at = now;
    if (drop) { b.dropStart(); now += drop; b.hush(); }
    return { why, at, presses, paused };
  };
  for (const claims of [true, false]) {
    const r = await run({ claims });
    assert.deepEqual([r.why, r.presses], ['notStarted', 2]);
    assert.ok(r.at < 11500, String(r.at));
  }
  assert.deepEqual((await run({ soundsAt: 2000 })).presses, 1);
  assert.deepEqual([(await run({ soundsAt: 9000 })).why, (await run({ loadsAt: 1000, soundsAt: 10500 })).why, (await run({ loadsAt: 1000, soundsAt: 10500 })).presses], ['', '', 1]); // (its button says it's coming)
  assert.equal((await run({ phoneAt: 3000 })).presses, 1); // (a phone took over: never pressed again)
  assert.ok((await run({ brief: true })).at <= 5000);
  // Given up, it comes after all while YouTube Music plays it: paused, so it isn't heard twice.
  assert.equal((await run({ soundsAt: 13000, drop: 4000 })).paused, true);
});

// Spotify's page with a song that says it plays while nothing comes, from its row being pressed on.
test('a song that never starts is told about once', async () => {
  const posts = [], clicks = [];
  let now = 0;
  const button = { getAttribute: () => 'Play Hello', click: () => {} };
  const row = { querySelectorAll: () => [button], getAttribute: () => null, isConnected: true };
  const context = {
    post: (m) => posts.push(m), wait: async (ms) => { now += ms; context.tick(); }, performance: { now: () => now }, setTimeout: () => {},
    otherDevice: () => false, playsHere: () => false, playsElsewhere: () => true, claimHere: async () => false, click: (id) => clicks.push(id), songLength: () => 200, songId: (x) => 'sp:' + x,
    ms: { metadata: { title: 'Hello', artist: 'Adele', album: '' } }, barTitle: () => 'Hello', bar: () => ({ value: 0 }), albumRow: async () => ({ hit: { r: row, t: 'Hello', id: 'x' } }), seekHere: () => {},
    navigator: { mediaSession: { metadata: { title: 'Hello' } } }, tick: () => {},
  };
  const b = vm.runInNewContext(`${cut(bridge, '  let stuck = ', '  // ---------- Up next')}\n${cut(bridge, '  const core = (t)', '\n')}\n${cut(bridge, '  let playTurn = 0;', '  // ---------- a song of a playlist, played')}\n({ watchStuck, playTrack })`, vm.createContext(context));
  context.tick = b.watchStuck;
  await b.playTrack({ title: 'Hello' });
  for (let i = 0; i < 30; i++) { now += 1000; b.watchStuck(); }
  assert.deepEqual(posts.map((m) => [m.type, m.why, m.saw]), [['played', 'notStarted', 'row=play bar=pause name=same sound=no claimed=untried again=no']]);
  assert.ok(clicks.length); // (and the page doesn't go on pretending)
});

test('a song that never starts, with another one picked since: not pressed on again, and not told', () => {
  let now = 0;
  const posts = [], clicks = [];
  const c = { post: (m) => posts.push(m), performance: { now: () => now }, setTimeout: (f) => f(), playsHere: () => false, playsElsewhere: () => true, otherDevice: () => false, click: (id) => clicks.push(id),
    songLength: () => 200, songId: (x) => 'sp:' + x, ms: { metadata: { title: 'Hello' } }, barTitle: () => 'Hello', bar: () => ({ value: 0 }), wait: async () => {}, commands: {}, navigator: {} };
  const b = vm.runInNewContext(`${cut(bridge, '  let stuck = ', '  // ---------- Up next')}\n${cut(bridge, '  let starting = 0', '  // ---------- a song of a playlist, played')}\n${cut(bridge, '  let playTurn = 0;', '\n')}\n({ watchStuck, dropStart })`, vm.createContext(c));
  b.watchStuck();
  now = 2000; b.dropStart();
  for (; now < 60000; now += 1000) b.watchStuck();
  assert.deepEqual([clicks.length, posts.length], [1, 0]);
});

// Spotify's search page with nothing found, by the app's clock.
test('a search that finds nothing is told before the app gives up, so the second name is tried', async () => {
  const LIMIT = Number(/spotifyAsk\.timer = setTimeout\(\(\) => spotifyFallBack\(id\), (\d+)\)/.exec(app)[1]);
  const run = async (id) => {
    let now = 0, at = null;
    const context = { wait: async (ms) => { now += ms; }, post: () => { at = now; }, document: { querySelectorAll: () => [] }, location: { pathname: '/' }, history: { pushState: (a, b, p) => { context.location.pathname = p; } }, dispatchEvent: () => {}, PopStateEvent: class {}, timeIn: () => '', coverIn: () => '' };
    await vm.runInNewContext(`${cut(bridge, '  let findTurn = 0;', '  // A row')}\nfindTrack({ q: 'x', id: '${id}' })`, vm.createContext(context));
    return at;
  };
  assert.ok(await run('sf1') < LIMIT - 500);
  assert.ok(await run('sq1') > 9000); // (adding to the queue waits longer, so it may take its time)
});

test('Spotify switched off or not signed in: a Spotify song on Home or in the stats plays from YouTube Music', async () => {
  for (const start of [(t) => t.playSpotifyId(SONG), (t) => t.playSpotifyTrack({ albumId: ALBUM, id: 'x', title: 'Hello', artist: 'Adele' })]) {
    const t = telnes();
    t.c.$ = () => ({ checked: false });
    start(t);
    if (t.c.find) t.c.find();
    await settle();
    assert.deepEqual([t.cmds(), t.c.toasts.at(-1)], [['play'], 'Spotify isn\'t on, so this song plays from YouTube Music.']);
  }
  const t = telnes({ twin: null });
  t.playSpotifyId(SONG);
  t.played({ ok: false, why: 'off' });
  t.c.find(); await settle();
  assert.deepEqual([t.cmds(), t.c.toasts.at(-1)], [['spotifyPlay'], 'Spotify isn\'t on, and this song wasn\'t found on YouTube Music.']);
  const off = telnes();
  off.c.offline = true;
  off.playSpotifyId(SONG);
  await settle();
  assert.deepEqual([off.cmds(), off.c.toasts.length], [[], 1]);
});

test('a Spotify song waiting after a restart, Spotify switched off since: it goes on from YouTube Music at its place', async () => {
  const wait = (pos) => { const t = telnes(); t.c.$ = () => ({ checked: false }); t.c.lastSong = { ...SONG, source: 'spotify', pos, dur: 200 }; return t; };
  for (const [pos, from] of [[61.4, 61], [0, undefined], [198, undefined]]) {
    const t = wait(pos);
    t.resumeNow(); t.c.find(); await settle();
    assert.deepEqual(t.cmds(), ['play']);
    assert.deepEqual(JSON.parse(t.c.sent.at(-1).id), { watchEndpoint: { videoId: 'v1', ...(from ? { startTimeSeconds: from } : {}) } });
    assert.equal(t.c.resumeTo, null);
  }
  const off = wait(61);
  off.c.offline = true;
  off.resumeNow(); await settle();
  assert.deepEqual([off.cmds(), off.c.toasts], [[], ["You're offline, so Hello can't continue."]]);
});

test('Spotify\'s page put on screen while it\'s being read gets the window\'s size at once', () => {
  assert.match(read('MainWindow.xaml.cs'), /if \(spotifyOn\) Place\(Spotify, spotifyPage\);\s*SpRoomOnScreen\(\);/);
  assert.match(read('TopBar.cs'), /StateChanged \+= .*SpRoomOnScreen\(\);/);
  assert.match(read('SpotifyApi.cs'), /void SpRoomOnScreen\(\) \{ if \(spRoomy && spotifyPage && WindowState != WindowState\.Minimized\) SpRoom\(false\); \}/);
});
