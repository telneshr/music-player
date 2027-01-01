'use strict';

// "Recently played" on the Playlists page (2026-12-31): what was played in telnes, from both services, the last one first
// and under the day it was played. It comes from telnes' own record (stats.js), so a song counts once it was heard for 30
// seconds, or half of it when it's short. Until then the tab showed YouTube Music's history of the account: without the
// days it's in, music videos moved to the end, songs that only began among them, and nothing played from Spotify. That
// history is one press away: songs played on the phone are in it, and there a song can be taken off it.
const RecentSongsModel = {
  /** The name of a day ('2026-12-31'), seen from `today`: "Today", "Yesterday", "Monday" (this last week), "Monday, 14 December". */
  heading(day, today, locale) {
    const at = (d) => new Date(d + 'T12:00:00'), ago = Math.round((at(today) - at(day)) / 86400000);
    if (ago === 0) return 'Today';
    if (ago === 1) return 'Yesterday';
    const date = ago > 1 && ago < 7 ? {} : { day: 'numeric', month: 'long', ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }) };
    const name = at(day).toLocaleDateString(locale, { weekday: 'long', ...date });
    return name[0].toUpperCase() + name.slice(1);
  },
  /** When a song was played: "14:05", or '' when only the day is known. */
  clock: (at, locale) => (at === null ? '' : new Date(2000, 0, 1, 0, 0, at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })),
  /** Only the songs that have every one of the words, and the days that still have some. (`wordsIn`: app.js, plainWords.) */
  matching(days, words, wordsIn) {
    if (!words.length) return days;
    const has = (x) => { const text = wordsIn(x.title + ' ' + x.artist).join(' '); return words.every((w) => text.includes(w)); };
    return days.map((d) => ({ ...d, songs: d.songs.filter(has) })).filter((d) => d.songs.length);
  },
  /** How many days from the first hold at least `most` songs. */
  daysFor(days, most) {
    let n = 0, songs = 0;
    while (n < days.length && songs < most) songs += days[n++].songs.length;
    return n;
  },
};

if (typeof module !== 'undefined' && module.exports) module.exports = RecentSongsModel;
else window.RecentSongs = (() => {
  const M = RecentSongsModel, AT_ONCE = 100;
  const body = $('libHistory'), view = $('view-library'), find = $('recentFind');
  const locale = () => (I18N.lang === 'hr' ? 'hr-HR' : undefined);
  let from = 'telnes'; // or 'yt': the account's history on YouTube Music
  let words = [], days = [], drawn = 0, sig = '';
  const visible = () => current === 'library' && !body.closest('[data-panel]').hidden;

  // ---------- a song's row, with the buttons and the menu songs have in any list ----------
  // Out of telnes' own record, so it no longer counts for what telnes picks either. (The account's history on YouTube Music
  // or Spotify stays as it is.)
  function takeOff(x) {
    const undo = Stats.forget(x);
    if (!undo) return;
    const drawn = () => { changed(); renderHomeLocal(); };
    drawn();
    toast(`Removed from Recently played and your stats: ${x.title}`, false, { label: 'Undo', run: () => { undo(); drawn(); } });
  }
  const offEntry = (x) => ({ label: 'Remove from Recently played', danger: true, run: () => takeOff(x) });
  function spotifyRow(x) {
    const wrap = make('div', 'trackwrap'), b = make('button', 'track'), img = make('img', 'thumb small'), txt = make('span', 'txt');
    b.type = 'button';
    b.dataset.id = x.id;
    b.addEventListener('click', () => playSpotifyId(x));
    img.alt = '';
    img.loading = 'lazy';
    setCover(img, x.art, 140);
    txt.append(make('span', 't1', x.title), make('span', 't2', ArtistNames.once(x.artist)));
    b.append(img, txt, make('span', 't2 len'));
    if (x.id === state.id) { b.classList.add('current'); Vis.markRow(b, true); }
    const entries = () => spotifySongEntries(x, [offEntry(x)]);
    attachEntries(b, entries);
    const actions = make('div', 'rowacts');
    actions.append(rowAction('Add to playlist', ADD_ICON, () => addSpotifySongToPlaylist(x)), entriesButton(entries, () => b.click()));
    wrap.append(b, actions);
    return wrap;
  }
  function row(x) {
    const spotify = isSpotifyId(x.id);
    const item = spotify ? null : { id: x.id, title: x.title, subtitle: ArtistNames.once(x.artist), art: x.art, artists: x.artists, album: null, endpoint: { watchEndpoint: { videoId: x.id } } };
    const wrap = spotify ? spotifyRow(x) : trackRow(item, null, '', { end: [offEntry(x)] }), b = wrap.querySelector('.track'), on = make('span', 'heardon');
    if (!safeArt(x.art)) b.querySelector('.thumb').src = NO_COVER;
    b.classList.add('heard');
    // (Where it was heard: a song played on both is there once, as the last one.)
    on.title = spotify ? 'Spotify' : 'YouTube Music';
    on.append(...Playlists.marks([spotify ? 'sp' : 'yt']));
    const time = b.querySelector('.len');
    time.before(on);
    time.textContent = M.clock(x.at, locale());
    SongDrag.from(b, spotify ? { sp: x } : { item });
    return wrap;
  }

  // ---------- the list ----------
  const todayIs = () => new Date().toLocaleDateString('sv');
  function group(d) {
    const sec = make('section', 'heardday'), head = make('h2', 'sec', M.heading(d.day, todayIs(), locale())), list = make('div', 'tracks');
    list.append(...d.songs.map(row));
    sec.append(head, list);
    return sec;
  }
  // The next days come as the end of the list does: a month can be thousands of songs.
  const observer = new IntersectionObserver((seen) => { if (seen.some((e) => e.isIntersecting)) more(); }, { root: view, rootMargin: '800px' });
  function more() {
    observer.disconnect();
    const next = days.slice(drawn, drawn + M.daysFor(days.slice(drawn), AT_ONCE));
    drawn += next.length;
    body.append(...next.map(group));
    if (drawn < days.length) observer.observe(body.lastElementChild);
  }
  function nothing() {
    if (words.length) return make('p', 'note', 'No songs here match that.');
    if (!Stats.on) return emptyState('telnes isn\'t noting what you play', 'Turn on listening stats in Settings, and songs show up here from then on.', { label: 'Open Settings', run: () => showView('settings') });
    return emptyState('Nothing played yet', 'Songs show up here once you\'ve listened to them for 30 seconds.', { label: 'Find a song', run: () => Search.focus() });
  }
  function draw() {
    const all = Stats.playedDays();
    days = M.matching(all, words, plainWords);
    $('recentFindBox').hidden = !all.length;
    const now = JSON.stringify([todayIs(), I18N.lang, Stats.on, words, days.map((d) => [d.day, d.songs.map((x) => [x.id, x.at])])]);
    if (now === sig) return;
    // (Drawn again while it's read, as a song played goes on top: what's in sight stays where it is, and so does the keyboard.)
    const kept = sig && view.scrollTop > 0 ? { top: view.scrollTop, high: body.offsetHeight, songs: body.querySelectorAll('.track').length } : null;
    const on = body.contains(document.activeElement) && document.activeElement.closest('.trackwrap'), focus = on && on.querySelector('.track').dataset.id;
    sig = now;
    drawn = 0;
    body.replaceChildren();
    if (!days.length) { observer.disconnect(); body.append(nothing()); return; }
    if (!Stats.on) body.append(make('p', 'note', 'Listening stats are turned off in Settings, so new songs don\'t show up here.'));
    do more(); while (kept && drawn < days.length && body.querySelectorAll('.track').length < kept.songs);
    if (kept) view.scrollTop = kept.top + body.offsetHeight - kept.high;
    if (focus) { const b = [...body.querySelectorAll('.track')].find((x) => x.dataset.id === focus); if (b) b.focus({ preventScroll: true }); }
  }

  // ---------- the account's own history on YouTube Music ----------
  function drawYouTube() {
    observer.disconnect();
    sig = '';
    $('recentFindBox').hidden = true;
    load({ kind: 'history' }, body, null, { history: true, empty: Welcome.missing()
      ? ['Nothing played yet', 'Sign in to YouTube Music and what you played there shows up here.', { label: 'Sign in', run: () => Welcome.signIn('youtube') }]
      : ['Nothing played yet', 'Songs you play on YouTube Music show up here.', { label: 'Find a song', run: () => Search.focus() }] });
  }

  function show() {
    if (!visible()) return;
    if (from === 'yt') { drawYouTube(); return; }
    body.dataset.req = ''; // (an answer from YouTube still on its way doesn't land here)
    draw();
  }
  $('recentChips').addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b || b.dataset.from === from) return;
    from = b.dataset.from;
    all('#recentChips .chip').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
    sig = '';
    view.scrollTop = 0;
    body.replaceChildren();
    show();
    Motion.refresh(body);
  });
  const search = () => { words = plainWords(find.value); view.scrollTop = 0; show(); };
  find.addEventListener('input', search);
  find.addEventListener('keydown', (e) => { if (e.key === 'Escape' && find.value) { e.stopPropagation(); find.value = ''; search(); } });

  // A song has just counted as played, or the stats were cleared. (Not while the mouse is pressed: the click, or the song
  // being carried, would lose its row.)
  let pressed = false, waiting = false;
  function changed() {
    if (from !== 'telnes') return;
    if (pressed) waiting = true; else show();
  }
  body.addEventListener('pointerdown', () => { pressed = true; });
  ['pointerup', 'pointercancel', 'blur'].forEach((what) => window.addEventListener(what, () => {
    pressed = false;
    if (waiting) { waiting = false; setTimeout(changed, 0); }
  }));

  return { show, changed };
})();
