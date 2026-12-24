'use strict';

// A Spotify playlist inside telnes (2026-12-23), on the same page YouTube Music's playlists get: its cover, name
// and songs, with Play and Shuffle. The songs are read through PlLink.homeSongs (Spotify's hidden page, or the
// person's own Spotify app) and kept while telnes is open. Playing starts the song from its playlist on Spotify, so
// the rest of the playlist follows it (spotify-bridge.js: playList); when that can't be done, telnes says so.
// The DJ never gets this page: it has no songs, and reading its page starts it.
const SpPageModel = {
  /** What the page's body shows: 'songs', 'loading', 'empty', 'off', 'offline', 'signedOut' or 'failed'. */
  view({ on, offline, kept, reading, why }) {
    if (kept && kept.songs.length) return 'songs';
    if (!on) return 'off';
    if (offline) return 'offline';
    if (reading) return 'loading';
    if (kept && kept.whole) return 'empty';
    return why === 'signedOut' ? 'signedOut' : 'failed';
  },
  /** What to say after Spotify answered: '' when it plays from the playlist. */
  says(m, title) {
    const why = {
      elsewhere: 'Spotify is set to play on another device, so this can\'t play here.',
      notFound: `${title} wasn't found in this playlist on Spotify.`,
      unavailable: `Spotify can't play ${title}.`,
      off: 'Spotify isn\'t on, so this song can\'t play.',
      otherList: `${title} plays, but Spotify didn't start it from this playlist, so other songs may come next.`,
    }[m.why];
    return why || (m.ok ? '' : `Spotify didn't start ${title}. Try again.`);
  },
};

if (typeof module !== 'undefined' && module.exports) module.exports = SpPageModel;
else window.SpPage = (() => {
  const STALE = 10 * 60000, AGAIN = 5000;
  const lists = new Map(); // playlist id -> { songs, whole, at }: what was read of it
  const reading = new Set(), whys = new Map();
  const showing = (id) => !!detailItem && detailItem.sp === id;

  function open(p, from) {
    if (isSpotifyDj(p.id)) { openSpotifyList(p.id); return; }
    openDetail({ sp: p.id, title: p.name, art: p.art, count: p.count || 0 }, from);
  }

  async function read(id, again = true) {
    if (reading.has(id) || offline || !$('spotifyOn').checked) return;
    reading.add(id);
    const old = lists.get(id);
    const clean = (songs) => (songs || []).filter((x) => x.id && x.title);
    const r = await PlLink.homeSongs(id, (first) => {
      if (old) return; // (the ones kept show until the whole list is here)
      lists.set(id, { songs: clean(first), whole: false, at: 0 });
      if (showing(id)) draw();
    }).catch(() => ({ ok: false, why: 'failed' }));
    reading.delete(id);
    if (r.ok) lists.set(id, { songs: clean(r.songs), whole: true, at: Date.now() });
    // (Spotify's page went on to something else meanwhile, a song being started for one: once more.)
    else if (again && showing(id) && (r.why === 'moved' || r.why === 'replaced')) { setTimeout(() => { if (showing(id)) read(id, false).then(() => showing(id) && draw()); }, AGAIN); return; }
    whys.set(id, r.ok ? '' : r.why);
    if (showing(id)) draw();
  }

  function fill(item, scrollTo = 0) {
    detailItem = item;
    $('detailBody').dataset.req = ''; // (an answer from YouTube still on its way doesn't land here)
    $('detailCover').hidden = $('detailDelete').hidden = $('detailNone').hidden = true;
    $('detailFilter').value = '';
    Downloads.showList('');
    MotionCovers.show($('detailArt'), null);
    $('detailTitle').textContent = item.title;
    $('detailArt').hidden = false;
    if (safeArt(item.art)) setCover($('detailArt'), item.art, 680); else bareCover($('detailArt'), isSpotifyDj(item.sp) ? 'dj' : 'playlists');
    const kept = lists.get(item.sp);
    if (!kept || !kept.whole || Date.now() - kept.at > STALE) read(item.sp);
    drawn = '';
    switchView('detail');
    draw(scrollTo);
    $('view-detail').scrollTop = scrollTo;
  }

  const openThere = (id) => () => openSpotifyList(id);
  const NOTES = {
    empty: () => emptyState('No songs yet', 'Songs you add to this playlist on Spotify show up here.'),
    off: () => emptyState('Spotify isn\'t on', 'Turn on “Play from Spotify too” in Settings to see this playlist.'),
    offline: () => emptyState('You\'re offline', 'This playlist\'s songs show up when you\'re back.'),
    signedOut: (id) => emptyState('Spotify isn\'t signed in', 'Sign in on the Spotify page to see this playlist\'s songs.', { label: 'Open in Spotify', run: openThere(id) }),
    failed: (id) => {
      const box = emptyState('This playlist couldn\'t be read', 'Spotify\'s page didn\'t answer. Try again, or open it there.', { label: 'Try again', run: () => { read(id); draw(); } });
      const there = make('button', 'btn', 'Open in Spotify');
      there.type = 'button';
      there.addEventListener('click', openThere(id));
      box.append(there);
      return box;
    },
  };
  function loading() {
    const list = make('div', 'tracks');
    list.setAttribute('aria-busy', 'true');
    list.setAttribute('aria-label', 'Reading the Spotify playlist…');
    for (let i = 0; i < 8; i++) {
      const r = make('div', 'skelcard skelrow'), t = make('div', 'skeltxt');
      t.append(make('i', 'skelln'), make('i', 'skelln short'));
      r.append(make('i', 'skelthumb'), t);
      list.append(r);
    }
    return list;
  }

  let drawn = '';
  function draw(scrollTo = 0) {
    const item = detailItem, id = item.sp, kept = lists.get(id), busy = reading.has(id);
    const view = SpPageModel.view({ on: $('spotifyOn').checked, offline, kept, reading: busy, why: whys.get(id) });
    const songs = view === 'songs' ? kept.songs : [], whole = !!kept && kept.whole;
    const count = whole ? songs.length : item.count;
    Playlists.says({ songs: count, secs: whole && songs.every((x) => x.dur) ? songs.reduce((sum, x) => sum + x.dur, 0) : 0, note: 'On Spotify.' });
    // (Link and Open in Spotify stay, whatever became of the songs.)
    $('detailBtns').hidden = false;
    $('detailPlay').hidden = $('detailShuffle').hidden = !songs.length && view !== 'loading';
    $('detailPlay').disabled = $('detailShuffle').disabled = !songs.length;
    $('detailPlay').onclick = () => play(item, 0, false);
    $('detailShuffle').onclick = () => play(item, Math.floor(Math.random() * songs.length), true);
    $('detailSpotify').hidden = false;
    $('detailSpotify').onclick = openThere(id);
    const linked = PlLink.linkedFrom(id), link = $('detailLink');
    link.hidden = false;
    link.title = linked ? 'Kept the same on YouTube Music: check for changes' : 'Make this playlist on YouTube Music';
    link.setAttribute('aria-label', link.title);
    link.onclick = () => PlLink.openFrom({ id, name: item.title });
    Playlists.markPage();
    $('detailFilterBox').hidden = songs.length < 12;
    // (Drawn again only when something differs, so the list keeps its place.)
    const sig = [id, view, whole, busy, whys.get(id) || '', songs.map((x) => x.id).join('')].join('|');
    if (sig === drawn) return;
    drawn = sig;
    if (view !== 'songs') { $('detailBody').replaceChildren(view === 'loading' ? loading() : NOTES[view](id)); return; }
    const list = make('div', 'tracks');
    let at = 0;
    addInSteps(list, songs, (some) => { list.append(...some.map((x) => row(item, x, at++))); if ($('detailFilter').value) applyDetailFilter(); }, scrollTo || $('view-detail').scrollTop);
    $('detailBody').replaceChildren(list);
    if (whole) return;
    if (busy) $('detailBody').append(make('p', 'note', 'Getting the rest of the songs…'));
    else {
      const more = make('button', 'textbtn', 'The rest couldn\'t be read. Try again');
      more.type = 'button';
      more.addEventListener('click', () => { read(id); draw(); });
      $('detailBody').append(more);
    }
  }

  // A song's row. (No menu: what YouTube Music's songs offer there works by YouTube's ids, not Spotify's.)
  function row(item, x, i) {
    const wrap = make('div', 'trackwrap'), b = make('button', 'track');
    b.type = 'button';
    b.dataset.id = x.albumId ? `sp:${x.albumId}:${x.title}` : ''; // (how the song playing on Spotify is known)
    wrap.dataset.find = plainWords([x.title, x.artist, x.album].join(' ')).join(' ');
    b.addEventListener('click', () => play(item, i));
    const img = make('img', 'thumb small');
    img.alt = '';
    img.loading = 'lazy';
    if (safeArt(x.art)) setCover(img, x.art, 140); else img.src = NO_COVER;
    const txt = make('span', 'txt');
    txt.append(make('span', 't1', x.title), make('span', 't2', ArtistNames.once(x.artist)));
    b.append(make('span', 'num', String(i + 1)), img, txt, make('span', 't2 album', x.album), make('span', 't2 len', x.dur ? fmt(x.dur) : ''));
    if (b.dataset.id && b.dataset.id === state.id) { b.classList.add('current'); Vis.markRow(b, true); }
    wrap.append(b);
    return wrap;
  }

  let asked = null; // the song asked for last: { id, title }
  // `shuffle`: true or false sets Spotify's shuffle, left out it stays as it is.
  function play(item, i, shuffle) {
    const kept = lists.get(item.sp), x = kept && kept.songs[i];
    if (!x) return;
    if (!$('spotifyOn').checked || offline) { toast('Spotify isn\'t on, so this song can\'t play.'); return; }
    if (typeof Mixes !== 'undefined') Mixes.onPlayAsked();
    dropSpotifyAsk();
    asked = { id: item.sp, title: x.title };
    send('spotifyPlayList', 0, JSON.stringify({ playlist: item.sp, track: x.id, at: i, shuffle }));
  }
  // Spotify's answer: true when it was about a playlist.
  function onPlayed(m) {
    if (!m.list) return false;
    if (!asked || asked.id !== m.list) return true;
    const says = SpPageModel.says(m, asked.title);
    if (says) toast(says);
    return true;
  }

  // Spotify turned on or off, or the internet came back, while its page shows.
  function refresh() {
    if (current !== 'detail' || !detailItem || !detailItem.sp) return;
    const kept = lists.get(detailItem.sp);
    if (!kept || !kept.whole) read(detailItem.sp);
    draw();
  }
  /** The songs of a Spotify playlist, when they were read already (else null). */
  const songsOf = (id) => { const l = lists.get(id); return l && l.whole ? l.songs : null; };
  return { open, fill, onPlayed, refresh, songsOf };
})();
