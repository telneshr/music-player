'use strict';

// The welcome somebody new meets (2026-12-24), and what telnes knows about the accounts. Few steps, each can be
// skipped, Esc closes it: where they listen, signing in on that service's own page, Google's question about
// cookies when there is one, and a first song. It stands under the top bar, so the window can still be moved and
// closed. The app says when it's due (FirstStart.cs: nothing was ever saved on this PC, or the welcome was cut
// short); Settings > App opens it again. Without an account everything but one's own playlists and likes works.
const WelcomeModel = {
  /** Shown by itself? `waits`: the app never finished showing it; `used`: something of the person's is saved here. */
  due({ waits, used, open, seen }) { return !!waits && !used && !open && !seen; },
  /** The steps in order. Signing in only for what was picked; Google's question only while it stands in the way. */
  steps({ picked = [], consent = false, signedIn = false }) {
    return ['services', ...(picked.length ? ['signin'] : []), ...(consent && !signedIn ? ['consent'] : []), 'begin'];
  },
  /** The step after (or before) this one. A step no longer needed is passed over. */
  beside(step, by, about) {
    const all = ['services', 'signin', 'consent', 'begin'], now = this.steps(about);
    for (let i = all.indexOf(step) + by; i >= 0 && i < all.length; i += by) if (now.includes(all[i])) return all[i];
    return null;
  },
  /** The services picked, each with whether it's signed in, and the one to sign in to next. */
  signins(picked, account) {
    const rows = picked.map((id) => ({ id, done: id === 'youtube' ? !!account.signedIn : !!account.spotifySignedIn }));
    return { rows, next: (rows.find((r) => !r.done) || {}).id || '' };
  },
  /** What YouTube Music's part of a screen says while there's no account: 'consent', 'signedOut' or ''. */
  missing(account, signedIn) { return signedIn ? '' : account.consent ? 'consent' : signedIn === false || account.known ? 'signedOut' : ''; },
};

if (typeof module !== 'undefined' && module.exports) module.exports = WelcomeModel;
else window.Welcome = (() => {
  const M = WelcomeModel;
  let account = { welcome: false, without: false, known: false, signedIn: false, consent: false, spotifyOn: false, spotifySignedIn: false };
  let step = '', picked = [], seen = false, back = null;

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

  const button = (text, run, cls = 'btn') => {
    const b = make('button', cls, text);
    b.type = 'button';
    b.addEventListener('click', run);
    return b;
  };
  const logo = (id) => {
    const l = document.querySelector(id === 'spotify' ? '#openSpotify .splogo' : '#openPage .ytlogo').cloneNode(true);
    l.classList.add('welmark');
    return l;
  };
  const NAMES = { youtube: 'YouTube Music', spotify: 'Spotify' };
  const about = () => ({ picked, consent: account.consent, signedIn: account.signedIn });

  // ---------- the steps ----------
  const SCREENS = {
    services: () => {
      const go = button('Continue', () => move(1), 'btn primary');
      const cards = make('div', 'welcards');
      const card = (id, text) => {
        const b = button('', () => {
          picked = Object.keys(NAMES).filter((x) => (x === id ? !picked.includes(id) : picked.includes(x)));
          b.setAttribute('aria-pressed', String(picked.includes(id)));
          go.disabled = !picked.length;
          dots();
        }, 'welcard');
        b.setAttribute('aria-pressed', String(picked.includes(id)));
        const words = make('span', 'welcardtext');
        words.append(make('span', 'welname', NAMES[id]), make('span', 'welsub', text));
        const tick = make('span', 'weltick');
        tick.append(svgIcon('check'));
        b.append(logo(id), words, tick);
        return b;
      };
      cards.append(card('youtube', 'Nearly every song, free.'), card('spotify', 'Your Spotify playlists, inside telnes. Needs Spotify Premium.'));
      go.disabled = !picked.length;
      return { head: 'Welcome to telnes', text: 'Where do you listen to music? Pick one, or both.', body: [cards],
        acts: [go, button('Without an account', () => { picked = []; move(1); })], foot: languages() };
    },
    signin: () => {
      const s = M.signins(picked, account), list = make('div', 'welrows');
      for (const r of s.rows) {
        const row = make('div', 'welrow'), words = make('span', 'welcardtext');
        words.append(make('span', 'welname', NAMES[r.id]), make('span', 'welsub', r.done ? 'Signed in' : r.id === 'youtube' ? 'With your Google account' : 'With your Spotify account'));
        row.classList.toggle('done', r.done);
        row.append(logo(r.id), words);
        if (r.done) { const t = make('span', 'weltick on'); t.append(svgIcon('check')); row.append(t); }
        else {
          const b = button('Sign in', () => signIn(r.id), 'btn' + (r.id === s.next ? ' primary' : ''));
          b.setAttribute('aria-label', 'Sign in to ' + NAMES[r.id]);
          row.append(b);
        }
        list.append(row);
      }
      return { head: s.next ? 'Sign in' : 'You\'re signed in', text: s.next ? 'This happens on the service\'s own page. telnes comes back by itself.' : 'Your playlists are on their way.', body: [list],
        acts: [button(s.next ? 'Later' : 'Continue', () => move(1), s.next ? 'btn' : 'btn primary')], back: true };
    },
    consent: () => ({ head: 'One question from Google', text: 'Before YouTube Music opens, Google asks about cookies. Answer it once, as you like, and telnes comes back by itself.', body: [],
      acts: [button('Show the question', () => send('signIn', 0, 'consent'), 'btn primary'), button('Later', () => move(1))], back: true }),
    begin: () => {
      const form = make('form', 'welfind'), input = make('input', 'text');
      input.type = 'search';
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.placeholder = 'Song, artist or album';
      input.setAttribute('aria-label', 'Song, artist or album');
      const go = make('button', 'btn primary', 'Search');
      form.append(input, go);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const words = input.value.trim();
        if (!words) { input.focus(); return; }
        close();
        Search.run(words);
      });
      const tray = make('p', 'weltray');
      tray.append(svgIcon('app'), make('span', '', 'When you close the window, telnes stays by the clock and your music plays on.'));
      const mine = account.signedIn || account.spotifySignedIn;
      return { head: 'What do you want to hear?', text: 'Type a song you love. Its lyrics show up under Playing.', body: [form, tray],
        acts: [...(mine ? [button('Open my playlists', () => { close(); showView('library'); })] : []), button('Look around first', () => { close(); showView('home'); })], back: true, focus: input };
    },
  };

  function languages() {
    const wrap = make('div', 'wellang');
    wrap.setAttribute('role', 'group');
    wrap.setAttribute('aria-label', 'Language');
    for (const [code, name] of [['en', 'English'], ['hr', 'Hrvatski']]) {
      const b = button(name, () => {
        $('langPick').value = code;
        $('langPick').dispatchEvent(new Event('change', { bubbles: true }));
        wrap.querySelectorAll('button').forEach((x) => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-pressed', String(on)); });
      }, 'chip');
      const on = (window.I18N ? I18N.lang : 'en') === code;
      b.dataset.notr = '';
      b.lang = code;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
      wrap.append(b);
    }
    return wrap;
  }

  // Where one is: dots that grow, as everywhere in telnes.
  function dots() {
    const slot = box.querySelector('.weldots');
    if (!slot) return;
    const steps = M.steps(about()), at = steps.indexOf(step);
    slot.replaceChildren(...steps.map((s, i) => {
      const d = make('i', i <= at ? 'on' : '');
      d.style.setProperty('--d', `${8 + i * 4}px`);
      return d;
    }));
    slot.setAttribute('aria-label', `Step ${at + 1} of ${steps.length}`);
  }

  function draw(moved = true) {
    const s = SCREENS[step](), card = make('div', 'welin'), where = make('div', 'weldots');
    where.setAttribute('role', 'img');
    const head = make('h1', 'welhead', s.head), acts = make('div', 'welacts');
    head.id = 'welHead';
    head.tabIndex = -1;
    acts.append(...s.acts);
    if (s.back && M.beside(step, -1, about())) acts.append(button('Back', () => move(-1), 'textbtn welback'));
    if (step === 'services') { const l = make('img', 'wellogo'); l.src = 'logo.png'; l.alt = ''; card.append(l); }
    card.append(where, head, make('p', 'weltext', s.text), ...s.body, acts, ...(s.foot ? [s.foot] : []));
    card.classList.toggle('still', !moved);
    box.replaceChildren(card, make('div', 'welfield'));
    box.scrollTop = 0;
    dots();
    // (The heading, read aloud first: a ring around a card would look like a choice made.)
    if (moved || !box.contains(document.activeElement)) (s.focus || head).focus({ preventScroll: true });
  }

  function move(by) {
    const to = M.beside(step, by, about());
    if (!to) { close(); return; }
    step = to;
    draw();
  }

  // ---------- open and closed ----------
  const rest = () => [...document.querySelectorAll('.app > .rail, .app > .views, .app > .bar, .topbar .homebtn, .topbar .searchform, .topbar .offlinepill')];
  function open() {
    if (!box.hidden) return;
    seen = true;
    back = document.activeElement;
    picked = [...(account.signedIn ? ['youtube'] : []), ...(account.spotifyOn ? ['spotify'] : [])];
    step = 'services';
    if (typeof setNavMenu === 'function') setNavMenu(false);
    box.hidden = false;
    document.body.classList.add('welcoming');
    rest().forEach((e) => { e.inert = true; });
    draw();
  }
  function close() {
    if (box.hidden) return;
    box.hidden = true;
    box.replaceChildren();
    document.body.classList.remove('welcoming');
    rest().forEach((e) => { e.inert = false; });
    if (account.welcome || !account.signedIn) send('welcomeDone');
    account = { ...account, welcome: false, without: account.without || !account.signedIn };
    if (back && back.isConnected && back !== document.body) back.focus({ preventScroll: true });
    redraw();
  }
  document.addEventListener('keydown', (e) => {
    if (box.hidden || e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    close();
  }, true);

  function signIn(id) { send('signIn', 0, id === 'spotify' ? 'spotify' : 'youtube'); }

  // The screens that say something about the account.
  function redraw() {
    renderHomeLocal();
    if (typeof Playlists !== 'undefined') Playlists.render();
  }

  function take(m) {
    const was = account;
    account = { welcome: !!m.welcome, without: !!m.without, known: !!m.known, signedIn: !!m.signedIn, consent: !!m.consent, spotifyOn: !!m.spotifyOn, spotifySignedIn: !!m.spotifySignedIn };
    if (M.due({ waits: account.welcome, used: used(), open: !box.hidden, seen })) open();
    else if (account.welcome && box.hidden) { account.welcome = false; send('welcomeDone'); } // (somebody who already uses telnes)
    if (JSON.stringify(was) === JSON.stringify(account)) return;
    if (!box.hidden) {
      // Google's question is answered (or one signed in instead): on to the first song.
      if (step === 'consent' && (!account.consent || account.signedIn)) move(1);
      else if (step === 'signin') draw(false);
      else dots();
    }
    if (was.signedIn !== account.signedIn || was.consent !== account.consent || was.known !== account.known) redraw();
  }

  // ---------- what a screen says while there's no account ----------
  const missing = () => M.missing(account, 'signedIn' in lastStateSeen && lastStateSeen.source !== 'spotify' ? lastStateSeen.signedIn : account.known ? account.signedIn : undefined);
  /** Google's question stands before YouTube Music: said wherever its music would be (null when it doesn't). */
  const question = () => (missing() === 'consent' ? emptyState('One question from Google first', 'Google asks about cookies before YouTube Music opens. Answer it once and the music is here.', { label: 'Show the question', run: () => send('signIn', 0, 'consent') }) : null);

  $('welcomeAgain').addEventListener('click', open);

  return { take, open, close, signIn, question, missing, get without() { return account.without; }, get spotifyOnly() { return !account.signedIn && account.spotifySignedIn; }, get isOpen() { return !box.hidden; } };
})();
