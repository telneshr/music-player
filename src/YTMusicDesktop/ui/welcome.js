'use strict';

// The guided setup somebody new meets (2026-12-24), and what telnes knows about the accounts. Six steps, always the
// same six: hello, their music services, the look, lyrics, every day, a first song. Each shows what is set now and
// sets it at once through the switch in Settings that does it anyway, so there is one truth; Continue alone goes
// through with good choices. Signing in happens on the service's own page (FirstStart.cs brings it up and comes back).
// The app says when the setup is due (nothing was ever saved on this PC, or it was cut short: then it goes on at the
// same step); Settings > App opens it again and changes nothing by itself. The small telnes beside it: welcomestage.js.
const WelcomeModel = {
  STEPS: ['hello', 'music', 'look', 'lyrics', 'daily', 'song'],
  /** Shown by itself? `waits`: the app never finished showing it; `used`: something of the person's is saved here;
   *  `step`: where it was cut short (a backup restored on the way brings plenty that is saved). */
  due({ waits, used, step, open, seen }) { return !!waits && (!used || !!step) && !open && !seen; },
  /** The step to begin with. */
  first(step) { return this.STEPS.includes(step) ? step : this.STEPS[0]; },
  /** The step after (or before) this one, or null. */
  beside(step, by) { return this.STEPS[this.STEPS.indexOf(step) + by] || null; },
  /** What a service's card says: 'on', 'failed' (its page didn't open), 'back' (came back without signing in) or ''. */
  card(id, account, asked = {}) {
    if (id === 'youtube' ? account.signedIn : account.spotifySignedIn) return 'on';
    return ['failed', 'back'].includes(asked[id]) ? asked[id] : '';
  },
  /** What became of the sign-in pages asked for, as the app tells which one is up. */
  asked(before, account) {
    const now = { ...before };
    for (const id of ['youtube', 'spotify']) {
      if (this.card(id, account) === 'on') delete now[id];
      else if (account.asking === id) now[id] = 'up';
      else if (now[id] === 'up') now[id] = account.failed ? 'failed' : 'back';
    }
    return now;
  },
  /** What YouTube Music's part of a screen says while there's no account: 'consent', 'signedOut' or ''. */
  missing(account, signedIn) { return signedIn ? '' : account.consent ? 'consent' : signedIn === false || account.known ? 'signedOut' : ''; },
};

if (typeof module !== 'undefined' && module.exports) module.exports = WelcomeModel;
else window.Welcome = (() => {
  const M = WelcomeModel;
  let account = { welcome: false, without: false, known: false, signedIn: false, consent: false, spotifyOn: false, spotifySignedIn: false, step: '', asking: '', failed: false };
  let step = '', seen = false, back = null, asked = {};

  // Something of the person's from before (their data can outlive the YouTube page's: then it's no first start).
  const used = () => !!lastSong || (typeof Stats !== 'undefined' && Object.keys(Stats.songs() || {}).length > 0)
    || homeRecent.length > 0 || stored('recentSearches', []).length > 0 || stored('mixes', []).length > 0;

  const box = make('div', 'welcome');
  box.id = 'welcome';
  box.hidden = true;
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-labelledby', 'welHead');
  document.querySelector('.app').append(box);

  // ---------- its parts ----------
  const button = (text, run, cls = 'btn') => {
    const b = make('button', cls, text);
    b.type = 'button';
    b.addEventListener('click', run);
    return b;
  };
  const go = (text, run = () => move(1), primary = true) => {
    const b = button(text, run, primary ? 'btn primary' : 'btn');
    b.dataset.go = ''; // (what Enter presses while nothing else has the focus)
    return b;
  };
  // Skip: on, with what was changed on this step as it was before. What nobody touched stays untouched: the app may
  // have said meanwhile how it stands.
  const before = new Map();
  const keep = (name, put) => { if (!before.has(name)) before.set(name, put); };
  const skip = () => {
    const b = button('Skip', () => { [...before.values()].forEach((put) => put()); move(1); });
    b.title = 'Go on and leave this as it was';
    b.classList.add('welskipstep');
    return b;
  };
  const logo = (id) => {
    const l = document.querySelector(id === 'spotify' ? '#openSpotify .splogo' : '#openPage .ytlogo').cloneNode(true);
    l.classList.add('welmark');
    return l;
  };
  const words = (name, sub) => withKids(make('span', 'weltxt'), make('span', 'welname', name), ...(sub ? [make('span', 'welsub', sub)] : []));
  const note = (icon, text) => withKids(make('p', 'welnote'), svgIcon(icon), make('span', '', text));
  const group = (title, ...kids) => withKids(make('section', 'welgroup'), ...(title ? [make('h2', 'wellabel', title)] : []), ...kids);

  // The switches in Settings do the work: this one shows theirs and presses it.
  const press = (id, on) => { const real = $(id), was = real.checked; if (was === on) return; keep(id, () => press(id, was)); real.checked = on; real.dispatchEvent(new Event('change', { bubbles: true })); };
  const pickIn = (id, value) => { const real = $(id), was = real.value; if (was === value) return; keep(id, () => pickIn(id, was)); real.value = value; real.dispatchEvent(new Event('change', { bubbles: true })); };
  function flip(name, sub, get, set) {
    const row = make('label', 'welrow'), sw = make('input', 'switch');
    sw.type = 'checkbox';
    sw.checked = get();
    sw.isNow = get;
    sw.addEventListener('change', () => { set(sw.checked); WelcomeStage.update(); });
    row.append(words(name, sub), sw);
    return row;
  }
  const flipOf = (id, name, sub) => flip(name, sub, () => $(id).checked, (on) => press(id, on));

  // A list to choose from, as it stands in Settings.
  function choice(id, name, sub) {
    const real = $(id), row = make('label', 'welrow'), sel = real.cloneNode(true);
    sel.removeAttribute('id');
    sel.value = real.value;
    sel.follow = () => { sel.value = real.value; };
    sel.addEventListener('change', () => { pickIn(id, sel.value); WelcomeStage.update(); });
    row.append(words(name, sub), sel);
    return row;
  }

  const themeNow = () => (document.querySelector('#themeGrid [aria-pressed=true]') || { dataset: { theme: 'telnes' } }).dataset.theme;
  function pickTheme(name) {
    const was = themeNow();
    if (was === name) return;
    keep('theme', () => pickTheme(was));
    document.querySelector(`#themeGrid [data-theme="${name}"]`).click();
  }
  // (Settings has more ways to light up than this switch: switched on again, it's the one there was.)
  let lit = 'media';
  const litHow = () => lit;
  const noteLit = () => { if ($('roomMode').value !== 'off') lit = $('roomMode').value; };

  // One of a few, each with a small picture of itself. Arrow keys go through them, like any set of radio buttons.
  function tiles(label, list, now, set, cls = '') {
    const wrap = make('div', 'weltiles ' + cls);
    wrap.setAttribute('role', 'radiogroup');
    wrap.setAttribute('aria-label', label);
    const pick = (b, focus) => {
      all.forEach((x) => { const on = x === b; x.setAttribute('aria-checked', String(on)); x.tabIndex = on ? 0 : -1; });
      if (focus) b.focus();
      set(b.dataset.value);
      WelcomeStage.update();
    };
    const all = list.map(({ value, name, picture, notr, lang }) => {
      const b = button('', () => pick(b), 'weltile');
      b.dataset.value = value;
      b.setAttribute('role', 'radio');
      const n = make('span', 'weltilename', name);
      if (notr) n.dataset.notr = '';
      if (lang) n.lang = lang;
      if (picture) b.append(picture);
      b.append(n);
      return b;
    });
    const at = Math.max(0, list.findIndex((x) => x.value === now));
    all.forEach((x, i) => { x.setAttribute('aria-checked', String(i === at)); x.tabIndex = i === at ? 0 : -1; });
    wrap.addEventListener('keydown', (e) => {
      const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!by) return;
      e.preventDefault();
      pick(all[(all.indexOf(document.activeElement) + by + all.length) % all.length], true);
    });
    wrap.append(...all);
    return wrap;
  }

  // ---------- the steps ----------
  const NAMES = { youtube: 'YouTube Music', spotify: 'Spotify' };
  function service(id, about) {
    const how = M.card(id, account, asked), row = make('div', 'welrow welservice');
    const sub = how === 'on' ? 'Connected' : how === 'back' ? 'Sign-in wasn\'t finished' : how === 'failed' ? 'Page didn\'t open. Check your internet.' : about;
    row.dataset.how = how;
    row.append(logo(id), words(NAMES[id], sub));
    if (how === 'on') row.append(withKids(make('span', 'weltick'), svgIcon('check')));
    else {
      const b = button(how ? 'Try again' : 'Sign in', () => signIn(id), 'btn' + (id === 'youtube' && !anyone() ? ' primary' : ''));
      b.setAttribute('aria-label', 'Sign in to ' + NAMES[id]);
      row.append(b);
    }
    return row;
  }
  const anyone = () => account.signedIn || account.spotifySignedIn;

  const SCREENS = {
    hello: () => {
      const old = button('Restore a backup', () => { send('setupStep', 0, 'music'); $('backupOpen').click(); }); // (a backup holds no sign-ins: on with those)
      return { head: 'Welcome to telnes', text: 'YouTube Music and Spotify in one place, with lyrics that follow along. Setting up takes about a minute.',
        body: [
          group('Language', tiles('Language', [{ value: 'en', name: 'English', notr: true, lang: 'en' }, { value: 'hr', name: 'Hrvatski', notr: true, lang: 'hr' }], window.I18N ? I18N.lang : 'en', (v) => pickIn('langPick', v), 'two')),
          group('', withKids(make('div', 'welrow'), words('Coming from another PC?', 'Restore a backup from it to get your settings, telnes playlists, lyrics and stats.'), old)),
        ],
        acts: [go('Set up telnes')] };
    },
    music: () => ({ head: 'Connect your music', text: 'Sign in where your playlists are. One is enough, both work together.',
      body: [
        withKids(make('div', 'welrows'), service('youtube', 'Nearly every song, free'), service('spotify', 'Needs Spotify Premium')),
        ...(account.spotifySignedIn ? [flipOf('spotifyFirst', 'Play songs from Spotify when it has them', 'When off, songs play from YouTube Music.')] : []),
        account.signedIn && account.spotifySignedIn
          ? note('link', 'A playlist can be copied to the other service, or kept in sync on both. You\'ll find that in the playlist\'s menu.')
          : note('key', 'You sign in on Google\'s or Spotify\'s own page. telnes never sees your password.'),
      ],
      acts: [anyone() ? go('Continue') : go('Continue without an account', () => move(1), false)] }),
    look: () => ({ head: 'Make it yours', text: 'What you pick shows right away, here and in all of telnes.',
      body: [
        group('Theme', tiles('Theme', Object.entries(THEMES).map(([value, t]) => ({ value, name: t.name, picture: themeChip(t) })), themeNow(), pickTheme, 'three')),
        group('Seek bar', tiles('Seek bar', [['line', 'Line'], ['wave', 'Wave'], ['dots', 'Dots']].map(([value, name]) => ({ value, name, picture: seekChip(value) })), $('barStyle').value, (v) => pickIn('barStyle', v), 'three')),
        withKids(make('div', 'welrows'),
          flipOf('followCover', 'Accent colour follows the song\'s cover'),
          flip('The cover\'s colours light up the screen', '', () => $('roomMode').value !== 'off', (on) => pickIn('roomMode', on ? litHow() : 'off')),
          choice('uiSize', 'Size', 'Automatic grows with the window.')),
      ],
      acts: [go('Continue'), skip()] }),
    lyrics: () => ({ head: 'Lyrics that sing along', text: 'telnes finds them by itself. Where the words are timed, they light up as they\'re sung.',
      body: [
        group('Letter effect', tiles('Letter effect', [['off', 'Off'], ['pop', 'Pop in'], ['trail', 'Glowing trail']].map(([value, name]) => ({ value, name })), $('letterEffect').value, (v) => pickIn('letterEffect', v), 'three plain')),
        withKids(make('div', 'welrows'), flipOf('showTr', 'Show translations', 'Shown when a song\'s lyrics include one.')),
        note('translate', 'telnes can translate other songs too. That is set up later in Settings, under AI, with a free key.'),
      ],
      acts: [go('Continue'), skip()] }),
    daily: () => ({ head: 'Always at hand', text: 'Closing the window only hides telnes. It stays by the clock, and your music plays on.',
      body: [
        withKids(make('div', 'welrows'),
          flipOf('startup', 'Start with Windows', 'Opens by the clock, without its window.'),
          flipOf('autoUpdate', 'Update automatically', 'New versions install when telnes closes, never during a song.')),
        note('app', 'To open telnes, click its icon by the clock. To end it, right-click the icon.'),
      ],
      acts: [go('Continue'), skip()] }),
    song: () => (account.consent && !account.signedIn ? {
      head: 'Google asks about cookies', text: 'YouTube Music opens once you\'ve answered. Accept or reject, both are fine. Until then nothing can be searched or played from it.',
      body: [], acts: [go('Open Google\'s question', () => send('signIn', 0, 'consent')), button('Not now', () => { close(); showView('home'); })] } : firstSong()),
  };
  function firstSong() {
    const form = make('form', 'welfind'), input = make('input', 'text');
    input.type = 'search';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.placeholder = 'Song, artist or album';
    input.setAttribute('aria-label', 'Song, artist or album');
    form.append(input, make('button', 'btn primary', 'Search'));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const said = input.value.trim();
      if (!said) { input.focus(); return; }
      close();
      Search.run(said);
    });
    return { head: 'What do you want to hear?', text: 'Search for a song you love and click it to play. Its lyrics are under Playing.',
      body: [form, note('settings', 'Everything you just set, and more, is in Settings.')], focus: input,
      acts: [...(anyone() ? [button('Open my playlists', () => { close(); showView('library'); })] : []), button('Go to Home', () => { close(); showView('home'); })] };
  }
  function themeChip(t) {
    const chip = make('span', 'themechip'), dot = make('span', 'themedot');
    chip.style.background = t.bg;
    dot.style.background = t.accent;
    chip.append(dot);
    return chip;
  }
  function seekChip(style) {
    const s = make('span', 'spbar welseek');
    s.innerHTML = seekPreview(style);
    return s;
  }

  // Where one is: dots that grow, as everywhere in telnes, and the same in words.
  function progress() {
    const at = M.STEPS.indexOf(step), n = M.STEPS.length, dots = make('span', 'weldots');
    dots.setAttribute('aria-hidden', 'true');
    dots.append(...M.STEPS.map((s, i) => { const d = make('i', i < at ? 'on' : i === at ? 'on now' : ''); d.style.setProperty('--d', `${7 + i * 2}px`); return d; }));
    const row = withKids(make('div', 'welprogress'), dots, make('span', 'welat', `Step ${at + 1} of ${n}`));
    if (at < n - 1) row.append(button('Skip setup', leave, 'textbtn welskip'));
    return row;
  }

  const stage = make('div', 'welstage');
  stage.setAttribute('aria-hidden', 'true');
  function draw(moved = true) {
    if (moved) before.clear();
    noteLit();
    const s = SCREENS[step](), card = make('div', 'welin'), main = make('div', 'welmain'), acts = make('div', 'welacts');
    const head = make('h1', 'welhead', s.head);
    head.id = 'welHead';
    head.tabIndex = -1;
    // (Back on the left; the way on at the right edge, in the same place on every step.)
    if (M.beside(step, -1)) acts.append(button('Back', () => move(-1), 'btn welback'));
    acts.append(...s.acts.reverse());
    main.append(head, make('p', 'weltext', s.text), ...s.body);
    card.append(progress(), main, acts);
    const held = !moved && box.contains(document.activeElement) && document.activeElement !== head;
    if (box.firstChild) box.firstChild.replaceWith(card); else box.append(card, stage);
    WelcomeStage.show(stage, step, account);
    if (moved) [...main.children].forEach((e, i) => Motion.rise(e, i * 24));
    // (The heading, read aloud first: a ring around a choice would look like a choice made. After signing in too.)
    if (moved || held || !box.contains(document.activeElement)) (s.focus || head).focus({ preventScroll: true });
  }
  // A switch in Settings changed by itself (the app says how it stands a moment after the start).
  function refresh() {
    if (box.hidden) return;
    box.querySelectorAll('.switch').forEach((sw) => { sw.checked = sw.isNow(); });
    box.querySelectorAll('.welrow select').forEach((sel) => sel.follow()); // (Ctrl with + and - changes the size here too)
    WelcomeStage.update();
  }

  function move(by) {
    const to = M.beside(step, by);
    if (!to) return;
    step = to;
    if (account.welcome) send('setupStep', 0, step);
    draw();
  }

  // ---------- open and closed ----------
  const rest = () => [...document.querySelectorAll('.app > .rail, .app > .views, .app > .bar, .topbar .homebtn, .topbar .searchform, .topbar .offlinepill')];
  function open(from) {
    if (!box.hidden) return;
    seen = true;
    asked = {};
    back = document.activeElement;
    step = M.first(from);
    if (typeof setNavMenu === 'function') setNavMenu(false);
    box.hidden = false;
    document.body.classList.add('welcoming');
    rest().forEach((e) => { e.inert = true; });
    if (account.welcome) send('setupStep', 0, step);
    draw();
  }
  function close() {
    if (box.hidden) return;
    box.hidden = true;
    WelcomeStage.stop();
    box.replaceChildren();
    document.body.classList.remove('welcoming');
    rest().forEach((e) => { e.inert = false; });
    if (account.welcome || !account.signedIn) send('welcomeDone');
    account = { ...account, welcome: false, without: account.without || !account.signedIn };
    if (back && back.isConnected && back !== document.body) back.focus({ preventScroll: true });
    redraw();
  }
  function leave() {
    const first = account.welcome;
    close();
    if (first) showView('home'); // (a restored backup leaves Settings open behind it)
    if (first) toast('You can open the setup again in Settings, under App.');
  }
  document.addEventListener('keydown', (e) => {
    if (box.hidden || e.defaultPrevented || document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) leave();
    } else if (e.key === 'Enter' && !e.repeat && !e.target.closest('button, input, select, textarea, a')) {
      const b = box.querySelector('[data-go]');
      if (b) { e.preventDefault(); b.click(); }
    }
  }, true);

  function signIn(id) {
    if (!box.hidden) delete asked[id];
    send('signIn', 0, id === 'spotify' ? 'spotify' : 'youtube');
  }

  // The screens that say something about the account.
  function redraw() {
    renderHomeLocal();
    if (typeof Playlists !== 'undefined') Playlists.render();
  }

  function take(m) {
    const was = account, had = JSON.stringify(asked);
    account = { welcome: !!m.welcome, without: !!m.without, known: !!m.known, signedIn: !!m.signedIn, consent: !!m.consent, spotifyOn: !!m.spotifyOn, spotifySignedIn: !!m.spotifySignedIn,
      step: String(m.step || ''), asking: String(m.asking || ''), failed: !!m.failed };
    asked = M.asked(asked, account);
    if (M.due({ waits: account.welcome, used: used(), step: account.step, open: !box.hidden, seen })) open(account.step);
    else if (account.welcome && box.hidden) { account.welcome = false; send('welcomeDone'); } // (somebody who already uses telnes)
    if (JSON.stringify(was) === JSON.stringify(account)) return;
    const news = was.signedIn !== account.signedIn || was.spotifySignedIn !== account.spotifySignedIn;
    if (!box.hidden && ((step === 'music' && (news || had !== JSON.stringify(asked))) || (step === 'song' && (news || was.consent !== account.consent)))) draw(false);
    if (was.signedIn !== account.signedIn || was.consent !== account.consent || was.known !== account.known) redraw();
  }

  // ---------- what a screen says while there's no account ----------
  const missing = () => M.missing(account, 'signedIn' in lastStateSeen && lastStateSeen.source !== 'spotify' ? lastStateSeen.signedIn : account.known ? account.signedIn : undefined);
  /** Google's question stands before YouTube Music: said wherever its music would be (null when it doesn't). */
  const question = () => (missing() === 'consent' ? emptyState('One question from Google first', 'Google asks about cookies before YouTube Music opens. Answer it once and the music is here.', { label: 'Show the question', run: () => send('signIn', 0, 'consent') }) : null);

  $('welcomeAgain').addEventListener('click', () => open());

  return { take, open, close, refresh, back: () => { if (M.beside(step, -1)) move(-1); }, signIn, question, missing, get without() { return account.without; }, get spotifySignedIn() { return account.spotifySignedIn; }, get spotifyOnly() { return !account.signedIn && account.spotifySignedIn; }, get isOpen() { return !box.hidden; } };
})();
