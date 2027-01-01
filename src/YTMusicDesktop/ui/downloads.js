'use strict';

// Downloads: YouTube Music's own Premium feature, run through the page. The page keeps them in its
// protected storage, so they play only inside this app, and no music file is ever written.
const Downloads = (() => {
  const LARGE_LIST = 40, ROUGH_MB_PER_SONG = 4;
  const ICON = { get: 'download', done: 'downloaded', retry: 'retry' };
  // YouTube's name for the list of downloaded songs. Without internet, a song only plays from a list.
  const DOWNLOADED_SONGS = 'PPSV';

  let library = [], lists = [], usedMb = 0, shownList = null;
  const known = new Map();

  const stateOfSong = (id) => { const s = known.get(id); return s ? s.state : ''; };
  const hasAny = () => known.size > 0;

  function listState(id) {
    const list = lists.find((l) => l.id === id);
    if (!list) return null;
    const done = list.songs.filter((s) => s.state === 'done').length;
    const failed = list.songs.some((s) => s.state === 'failed');
    return { state: done === list.songs.length && done > 0 ? 'done' : failed ? 'failed' : 'busy', done, total: list.songs.length };
  }

  // A downloaded song, asked for in a way that also works without internet.
  function endpointFor(id) {
    const s = known.get(id);
    return s && s.state === 'done' ? { watchEndpoint: { videoId: id, playlistId: s.listId } } : null;
  }

  const songsText = (n) => (n === 1 ? '1 song' : `${n} songs`);
  const sizeText = (mb) => (mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${mb} MB`);

  async function run(query, done) {
    const r = await act({ kind: 'download', ...query });
    toast(r.ok ? done : 'YouTube didn\'t accept this, so nothing changed. Try again in a moment.');
    return r;
  }

  // ---------- one song ----------
  const addSong = (item) => run({ what: 'addSong', videoId: item.id }, `Downloading: ${item.title}`);
  const retrySong = (item) => run({ what: 'retrySong', videoId: item.id }, `Trying again: ${item.title}`);
  const askRemoveSong = (item) => askConfirm({
    title: 'Remove this download?', text: `"${item.title}" won't play without internet any more. It stays in your library.`, yes: 'Remove download',
    run: () => act({ kind: 'download', what: 'removeSong', videoId: item.id }), done: () => toast('Download removed'),
  });

  function pressSong(item) {
    const state = stateOfSong(item.id);
    if (!state) addSong(item);
    else if (state === 'failed') retrySong(item);
    else askRemoveSong(item);
  }

  function songEntry(item) {
    const state = stateOfSong(item.id);
    return { label: !state ? 'Download' : state === 'failed' ? 'Try download again' : 'Remove download', run: () => pressSong(item) };
  }

  // ---------- a whole album or playlist ----------
  const addList = (id, title) => run({ what: 'addList', playlistId: id }, `Downloading: ${title}`);

  function pressList(id, title, count) {
    const now = listState(id);
    if (now && now.state === 'failed') { run({ what: 'retryList', playlistId: id }, `Trying again: ${title}`); return; }
    if (now) {
      askConfirm({
        title: 'Remove this download?', text: `"${title}" won't play without internet any more. It stays in your library.`, yes: 'Remove download',
        run: () => act({ kind: 'download', what: 'removeList', playlistId: id }), done: () => toast('Download removed'),
      });
      return;
    }
    if (count >= LARGE_LIST) {
      askConfirm({
        title: `Download ${count} songs?`, text: `"${title}" will take roughly ${sizeText(count * ROUGH_MB_PER_SONG)} on this PC. Telnes needs to stay open while it downloads.`, yes: 'Download',
        run: () => act({ kind: 'download', what: 'addList', playlistId: id }), done: () => toast(`Downloading: ${title}`),
      });
      return;
    }
    addList(id, title);
  }

  function listEntry(id, title, count) {
    const now = listState(id);
    return { label: !now ? 'Download' : now.state === 'failed' ? 'Try download again' : 'Remove download', run: () => pressList(id, title, count || 0) };
  }

  // ---------- showing it around the app ----------
  function setButton(b, id, state, labels) {
    // (It has just finished, before their eyes: the arrow becomes a check mark.)
    const finished = b.shownId === id && b.classList.contains('dlbusy') && state === 'done';
    b.shownId = id;
    b.classList.toggle('active', state === 'done');
    b.classList.toggle('dlbusy', state === 'busy' || state === 'paused');
    setIcon(b.querySelector('svg'), state === 'done' ? ICON.done : state === 'failed' ? ICON.retry : ICON.get);
    if (finished) Motion.pop(b.querySelector('svg'));
    const label = labels[state || 'none'];
    b.title = label;
    b.setAttribute('aria-label', label);
  }

  function markRow(row) {
    const state = stateOfSong(row.dataset.dl);
    if (state) row.dataset.dlstate = state; else delete row.dataset.dlstate;
  }

  function showList(id, title, count) {
    shownList = id ? { id, title, count } : null;
    $('detailDownload').hidden = !id;
    if (!id) return;
    const now = listState(id), text = $('detailDownload').querySelector('span');
    text.textContent = !now ? 'Download' : now.state === 'done' ? 'Downloaded' : now.state === 'failed' ? 'Try again' : `Downloading ${now.done} of ${now.total}`;
    setButton($('detailDownload'), id, now ? now.state : '', {
      none: 'Download', done: 'Downloaded. Press to remove', failed: 'Download failed. Press to try again',
      busy: now && now.total ? `Downloading ${now.done} of ${now.total}. Press to remove` : 'Downloading. Press to remove', paused: 'Download paused. Press to remove',
    });
  }

  function refreshCurrent() {
    // (A Spotify song: its twin on YouTube Music, once found.)
    const id = currentItem().id;
    setButton($('npDownload'), id, stateOfSong(id), {
      none: 'Download', done: 'Downloaded. Press to remove', failed: 'Download failed. Press to try again', busy: 'Downloading. Press to remove', paused: 'Download paused. Press to remove',
    });
  }

  $('npDownload').addEventListener('click', () => { if (Controls.why('download')) return; const item = currentItem(); if (item.id) pressSong(item); });
  $('detailDownload').addEventListener('click', () => { if (shownList) pressList(shownList.id, shownList.title, shownList.count); });

  // ---------- the Downloads screen ----------
  const tr = (s) => (window.I18N ? window.I18N.tr(s) : s);
  const stateText = (s) => tr({ busy: 'Downloading…', paused: 'Paused', failed: 'Download failed' }[s.state] || '');

  function downloadedRow(s) {
    const time = s.ms ? fmt(s.ms / 1000) : '';
    const item = { id: s.id, title: s.title, subtitle: stateText(s) || s.artist, art: s.art, time, endpoint: { watchEndpoint: { videoId: s.id, playlistId: DOWNLOADED_SONGS } } };
    const wrap = make('div', 'queuerow');
    wrap.append(songRow(item, () => { if (s.state === 'done') send('play', 0, JSON.stringify(item.endpoint)); else pressSong(item); }, s.state === 'done' ? {} : { play: () => playItem(item) }));
    wrap.append(rowAction('Remove download', CLOSE_ICON, () => askRemoveSong(item)));
    return wrap;
  }

  function render() {
    const body = $('dlBody');
    const scroll = $('view-downloads').scrollTop;
    const parts = [];
    if (lists.length) {
      parts.push(make('h2', 'sec first', 'Albums and playlists'));
      const grid = make('div', 'grid');
      grid.append(...lists.map((l) => {
        const now = listState(l.id);
        const subtitle = tr(now.state === 'done' ? songsText(now.total) : now.state === 'failed' ? 'Download failed' : `Downloading ${now.done} of ${now.total}`);
        return card({ title: l.title, subtitle, art: l.art, endpoint: { watchPlaylistEndpoint: { playlistId: l.id } }, play: { watchPlaylistEndpoint: { playlistId: l.id } }, downloadedList: true });
      }));
      parts.push(grid);
    }
    if (library.length) {
      parts.push(make('h2', lists.length ? 'sec' : 'sec first', 'Songs'));
      const rows = make('div', 'dlsongs');
      rows.append(...library.map(downloadedRow));
      parts.push(rows);
    }
    if (!parts.length) parts.push(emptyState('Nothing downloaded yet', 'Right-click a song, or press the download button on an album or playlist.'));
    body.replaceChildren(...parts);
    $('dlActions').hidden = !library.length;
    $('view-downloads').scrollTop = scroll;
    $('dlClear').hidden = !parts.length || !known.size;
    $('dlUsed').textContent = known.size ? `Using about ${sizeText(usedMb)} on this PC.` : '';
  }

  $('dlPlay').addEventListener('click', () => send('play', 0, JSON.stringify({ watchPlaylistEndpoint: { playlistId: DOWNLOADED_SONGS } })));
  $('dlShuffle').addEventListener('click', () => shufflePlaylist(DOWNLOADED_SONGS));
  $('dlClear').addEventListener('click', () => askConfirm({
    title: 'Clear all downloads?', text: 'Every download will be deleted from this PC. Your songs and playlists stay in your library.', yes: 'Clear downloads',
    run: () => act({ kind: 'download', what: 'clear' }), done: () => { SavedCovers.clear(); toast('Downloads cleared'); },
  }));

  function apply(m) {
    library = m.songs;
    lists = m.lists;
    usedMb = m.usedMb || 0;
    known.clear();
    lists.forEach((l) => l.songs.forEach((s) => known.set(s.id, { state: s.state, listId: l.id })));
    library.forEach((s) => known.set(s.id, { state: s.state, listId: DOWNLOADED_SONGS }));
    SavedCovers.keep([...lists.map((l) => l.art), ...[...library, ...lists.flatMap((l) => l.songs)].filter((s) => s.state === 'done').map((s) => s.art)]);
    all('[data-dl]').forEach(markRow);
    if (shownList) showList(shownList.id, shownList.title, shownList.count);
    refreshCurrent();
    if (current === 'downloads') render();
    Playlists.render();
    showDownloadsIfOffline();
  }

  // How many songs a line like "posto • 389 tracks" says a list has.
  const songsIn = (text) => Number(((text || '').match(/(\d[\d,.]*)\s+(tracks|songs)/i) || [])[1]?.replace(/[,.]/g, '')) || 0;

  return { apply, render, hasAny, endpointFor, stateOfSong, listState, markRow, songEntry, listEntry, showList, refreshCurrent, pressSong, songsIn };
})();
