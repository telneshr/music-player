'use strict';

// The right-click menu on songs, albums and playlists.
const SongMenu = (() => {
  const box = make('div', 'menu');
  box.setAttribute('role', 'menu');
  box.hidden = true;
  document.body.append(box);

  let opener = null; // (what had the keyboard before: it gets it back)
  let closed = null; // (what to do once it's gone)
  const isOpen = () => !box.hidden;
  const close = () => {
    if (box.hidden) return false;
    const back = box.contains(document.activeElement) && document.activeElement.matches(':focus-visible') ? opener : null;
    opener = null;
    box.hidden = true;
    if (back && back.isConnected) back.focus({ preventScroll: true });
    const then = closed;
    closed = null;
    if (then) then();
    return true;
  };

  function open(x, y, entries, onClosed = null) {
    if (!entries.length || document.querySelector('dialog[open]')) return;
    closed = onClosed;
    if (!box.contains(document.activeElement)) opener = document.activeElement;
    box.replaceChildren(...entries.map((entry) => {
      if (entry === '-') { const line = make('div', 'menuline'); line.setAttribute('role', 'separator'); return line; }
      const b = make('button', 'menuitem' + (entry.danger ? ' danger' : ''), entry.label);
      b.type = 'button';
      b.setAttribute('role', entry.on === undefined ? 'menuitem' : 'menuitemradio');
      // (`on`: one of a few to choose from, with a tick on the one chosen now.)
      if (entry.on !== undefined) b.setAttribute('aria-checked', String(entry.on));
      if (entry.icon || entry.on !== undefined) { b.classList.add('withic'); const ic = svgIcon(entry.icon || 'check'); if (entry.on === false) ic.style.visibility = 'hidden'; b.prepend(ic); }
      b.addEventListener('click', () => { close(); entry.run(); });
      return b;
    }));
    box.hidden = false;
    // Stays inside the window however close to an edge the click was.
    const r = box.getBoundingClientRect();
    box.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
    box.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
    box.querySelector('button').focus({ preventScroll: true });
  }

  box.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    e.stopPropagation();
    const items = Array.from(box.querySelectorAll('button'));
    const at = items.indexOf(document.activeElement);
    items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
  });
  window.addEventListener('mousedown', (e) => { if (!box.contains(e.target)) close(); }, true);
  window.addEventListener('blur', close);
  window.addEventListener('resize', close);
  document.addEventListener('scroll', (e) => { if (e.target !== box) close(); }, true);
  // (Left with Tab: it closes, instead of staying open over what has the keyboard now.)
  box.addEventListener('focusout', (e) => { if (!box.hidden && e.relatedTarget && !box.contains(e.relatedTarget)) close(); });

  return { open, close, isOpen };
})();

// `stay` keeps it up until the next message, for something still under way. `action` ({ label, run }) puts a button in it,
// such as "Undo": then it's up longer, and doesn't go while it's pointed at or has the keyboard.
const TOAST_MS = 2400, TOAST_ACTION_MS = 8000;
function toast(message, stay, action) {
  const t = $('toast');
  if (t.classList.contains('on') && t.textContent !== message) Motion.fade(t);
  t.classList.toggle('acts', !!action);
  if (action) {
    const b = make('button', '', action.label);
    b.type = 'button';
    b.addEventListener('click', () => { t.classList.remove('on'); action.run(); });
    t.replaceChildren(make('span', '', message), b);
  } else t.textContent = message;
  t.classList.add('on');
  clearTimeout(toast.timer);
  const go = () => { if (action && t.matches(':hover, :focus-within')) toast.timer = setTimeout(go, 1000); else t.classList.remove('on'); };
  if (!stay) toast.timer = setTimeout(go, action ? TOAST_ACTION_MS : TOAST_MS);
}

// YouTube has to answer first, which can take a while on a bad line, so it says so at once. The page
// gives up by itself after 20 seconds; this limit is for a page that can't answer at all.
// (`target.before`: where in the queue, for a song dragged there: songdrag.js. True when it was added.)
const QUEUE_ANSWER_LIMIT_MS = 25000;
// Whether Up next is Spotify's queue: while Spotify plays, and after a restart while a Spotify song waits there to be
// continued. (Then telnes still counts as YouTube Music, whose empty queue would start the song at once, 2026-12-27.)
const queueOnSpotify = () => state.source === 'spotify' || spotifyHolds();
// (While a playlist telnes plays itself is on, Up next is that playlist's, whichever service plays the song: mixes.js.)
const queueOfMix = () => typeof Mixes !== 'undefined' && Mixes.playing;
function addToMix(entry, next, title, before) {
  Mixes.insert(entry, next, before);
  toast(next ? `Playing next: ${title}` : `Added to queue: ${title}`);
  return true;
}
async function addToQueue(target, next, title, item) {
  if (queueOfMix()) {
    if (item) return addToMix(Mixes.entryOfVideo(target.videoId, item.title, artistOfItem(item), item), next, title, target.before);
    toast('Only single songs can be added while this playlist plays.');
    return false;
  }
  // While Spotify plays, YouTube Music's queue would start the song there at once.
  if (queueOnSpotify()) {
    if (item) return addToSpotifyQueue(item, next, target.before);
    toast(`Spotify is playing, so a whole playlist can't be added to its queue. Play it to switch to YouTube Music.`);
    return false;
  }
  toast(next ? `Adding to play next: ${title}` : `Adding to queue: ${title}`, true);
  const r = await Promise.race([
    act({ kind: 'queueAdd', next, ...target }),
    new Promise((resolve) => setTimeout(() => resolve({ ok: false }), QUEUE_ANSWER_LIMIT_MS)),
  ]);
  toast(!r.ok ? `Could not add ${title}. YouTube didn't answer, so try again in a moment.` : next ? `Playing next: ${title}` : `Added to queue: ${title}`);
  return r.ok;
}
// Where a song from Spotify is there: its album's id (from "sp:album:title") and its own, '' when not known.
const placeOnSpotify = (x) => ({ album: (/^sp:([A-Za-z0-9]{22}):/.exec(x.id) || ['', ''])[1], track: x.track || '', title: x.title });
// A song from Spotify ({ id, title, artist, dur, art, track }): in Spotify's own queue while Spotify plays, otherwise
// the same song on YouTube Music, as that's whose queue it is.
async function addSpotifySong(x, next, before) {
  if (queueOfMix() && placeOnSpotify(x).album) {
    return addToMix({ src: 'sp', ...placeOnSpotify(x), artist: x.artist || '', dur: Math.round(x.dur || 0), art: safeArt(x.art) || '', yt: '' }, next, x.title, before);
  }
  if (!queueOfMix() && queueOnSpotify()) {
    return addToSpotifyQueue({ title: x.title, artists: [{ name: x.artist }], time: x.dur ? fmt(x.dur) : '', onSpotify: placeOnSpotify(x) }, next, before);
  }
  toast(next ? `Adding to play next: ${x.title}` : `Adding to queue: ${x.title}`, true);
  const twin = await youTubeTwin({ source: 'spotify', id: x.id, title: x.title, artist: x.artist, dur: x.dur || 0 });
  if (!twin) {
    toast(twinSearchFailed ? `Could not add ${x.title}. YouTube didn't answer, so try again in a moment.` : `${x.title} isn't on YouTube Music, so it can't go in this queue.`);
    return false;
  }
  return addToQueue({ videoId: twin.id, ...(before ? { before } : {}) }, next, x.title, twin);
}
// The menu of any song from Spotify; `end` adds what only makes sense in one place. (Its twin is looked for only once
// something that needs it is picked: YouTube refuses after many searches.)
const spotifySongEntries = (x, end = []) => [
  { label: 'Play next', run: () => addSpotifySong(x, true) },
  { label: 'Add to queue', run: () => addSpotifySong(x, false) },
  ...(placeOnSpotify(x).album ? [{ label: 'Start radio', run: () => playSpotifyRadio(x) }] : []),
  { label: 'Add to playlist', run: () => addSpotifySongToPlaylist(x) },
  '-',
  { label: 'Go to artist', run: () => spotifySongTwin(x, (twin) => {
    const a = twin && (twin.artists || []).find((y) => y.browseId);
    if (a) openArtist(linkItem(a)); else Search.run(x.artist);
  }) },
  { label: 'Go to album', run: () => spotifySongTwin(x, (twin) => {
    if (twin && twin.album && twin.album.browseId) openDetail(linkItem(twin.album, 'Album'));
    else toast(`The album of ${x.title} wasn't found on YouTube Music.`);
  }) },
  ...(end.length ? ['-', ...end] : []),
];
// The same song on YouTube Music (null: it isn't there), for the thing picked last only.
let spotifyTwinTurn = 0;
async function spotifySongTwin(x, then) {
  const turn = ++spotifyTwinTurn;
  let said = false;
  const slow = setTimeout(() => { said = true; toast(`Looking for ${x.title} on YouTube Music…`, true); }, 400);
  const twin = await youTubeTwin({ source: 'spotify', id: x.id, title: x.title, artist: x.artist, dur: x.dur || 0 });
  clearTimeout(slow);
  if (turn !== spotifyTwinTurn) return;
  if (!twin && twinSearchFailed) { toast('YouTube Music didn\'t answer the search. Try again in a moment.'); return; }
  if (said) $('toast').classList.remove('on');
  then(twin);
}
const addSpotifySongToPlaylist = (x) => spotifySongTwin(x, (twin) => {
  const { album, track } = placeOnSpotify(x);
  openAddDialog(twin ? twin.id : '', x.title, x.artist, album
    ? { src: 'sp', album, ...(track ? { track } : {}), title: x.title, artist: x.artist || '', dur: Math.round(x.dur || 0), art: safeArt(x.art) || '', yt: twin ? twin.id : '' } : null);
});

const goToEntries = (item) => [
  ...(item.artists || []).map((a) => ({ label: item.artists.length > 1 ? `Go to ${a.name}` : 'Go to artist', run: () => openArtist(linkItem(a)) })),
  ...(item.album ? [{ label: 'Go to album', run: () => openDetail(linkItem(item.album, 'Album')) }] : []),
];

// For any song; `options` adds what only makes sense in one place.
function songEntries(item, options = {}) {
  const top = options.top || (options.current ? [] : [
    { label: 'Play next', run: () => addToQueue({ videoId: item.id }, true, item.title, item) },
    { label: 'Add to queue', run: () => addToQueue({ videoId: item.id }, false, item.title, item) },
  ]);
  const links = goToEntries(item);
  const end = options.end || [];
  return [
    ...top,
    { label: 'Start radio', run: () => send('play', 0, JSON.stringify({ watchEndpoint: { videoId: item.id, playlistId: 'RDAMVM' + item.id, params: 'wAEB' } })) },
    { label: 'Add to playlist', run: () => {
      // (The song playing goes in a mixed playlist as it plays: from Spotify, a Spotify song.)
      const by = (item.artists || []).map((a) => a.name).join(', ') || item.subtitle || '';
      openAddDialog(item.id, item.title, by, options.current ? Mixes.entryOfNow() : Mixes.entryOfVideo(item.id, item.title, by, item));
    } },
    Downloads.songEntry(item),
    ...(links.length ? ['-', ...links] : []),
    ...(end.length ? ['-', ...end] : []),
  ];
}

// For an album or playlist.
function listEntries(item) {
  const play = item.play && item.play.watchPlaylistEndpoint;
  const browse = browseIdOf(item);
  const listId = (play && play.playlistId) || (browse.startsWith('VL') ? browse.slice(2) : '');
  const entries = [];
  if (browse) entries.push({ label: 'Open', run: () => openItem(item) });
  if (listId) {
    entries.push(
      { label: 'Play', run: () => send('play', 0, JSON.stringify({ watchPlaylistEndpoint: { playlistId: listId } })) },
      { label: 'Shuffle', run: () => shufflePlaylist(listId) },
      { label: 'Play next', run: () => addToQueue({ playlistId: listId }, true, item.title) },
      { label: 'Add to queue', run: () => addToQueue({ playlistId: listId }, false, item.title) },
      Downloads.listEntry(listId, item.title, Downloads.songsIn(item.subtitle)),
    );
  }
  const links = goToEntries(item);
  return links.length ? [...entries, '-', ...links] : entries;
}

const entriesFor = (item, options) => {
  const own = item.id ? songEntries(item, options) : isArtistItem(item) ? [] : listEntries(item);
  const less = homeEntries(item);
  return own.length && less.length ? [...own, '-', ...less] : [...own, ...less];
};

// A song's menu starts with Play, which does what a click on the song does (so a song in a list goes on with the list).
// Only where there's something to play: the song playing has none, nor has an artist.
const withPlay = (entries, play) => (entries.some((e) => e.label === 'Play next') && !entries.some((e) => /^Play( from here)?$/.test(e.label))
  ? [{ label: 'Play', run: play }, ...entries] : entries);

// `entries`: makes the menu's entries when it's opened. `play`: what Play does, if not the same as a click on `el`.
function attachEntries(el, entries, play = () => el.click()) {
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    SongMenu.open(e.clientX, e.clientY, withPlay(entries(), play));
  });
}
function entriesButton(entries, play) {
  const b = rowAction('More', MORE_ICON, () => {
    const r = b.getBoundingClientRect();
    SongMenu.open(r.left, r.bottom + 4, play ? withPlay(entries(), play) : entries());
  });
  return b;
}
// (A song whose click opens its album is played by itself. `options.play`: where a click does something else again.)
const playOf = (item, options, click) => (options && options.play) || (item.id && browseIdOf(item) ? () => playItem(item) : click);
const attachMenu = (el, item, options) => attachEntries(el, () => entriesFor(item, typeof options === 'function' ? options() : options),
  () => playOf(item, typeof options === 'function' ? options() : options, () => el.click())());
const menuButton = (item, options, click) => entriesButton(() => entriesFor(item, options), playOf(item, options, click || (() => openItem(item))));

// The song on screen, wherever it's shown.
['barNow', 'heroOpen'].forEach((id) => {
  $(id).addEventListener('contextmenu', (e) => {
    e.preventDefault();
    // (With nothing playing, a song to start from stands at the front of Home: its menu, not the playing one's.)
    if (id === 'heroOpen' && Crate.frontMenu(e.clientX, e.clientY)) return;
    openCurrentMenu(e.clientX, e.clientY);
  });
});
document.querySelector('.npinfo .txt').addEventListener('contextmenu', (e) => {
  e.preventDefault();
  openCurrentMenu(e.clientX, e.clientY);
});
// (A Spotify song's menu is its twin's on YouTube Music.)
function openCurrentMenu(x, y) {
  if (!state.id) return;
  const item = currentItem();
  if (item.id) SongMenu.open(x, y, songEntries(item, { current: true })); else toast(noTwinText());
}
