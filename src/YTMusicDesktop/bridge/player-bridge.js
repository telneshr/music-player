// Runs inside the hidden music.youtube.com page, and only there (never on Google's sign-in pages).
// Reports what is playing to the app and carries out the app's player commands.
(() => {
  if (window.top !== window || location.origin !== 'https://music.youtube.com') return;

  const post = (o) => window.chrome.webview.postMessage(o);
  const $ = (s) => document.querySelector(s);
  const player = () => $('#movie_player');
  const video = () => $('video');
  const text = (r) => (r && (r.simpleText || (r.runs || []).map((x) => x.text).join(''))) || '';

  const renderer = (it) => it && (it.playlistPanelVideoRenderer
    || (it.playlistPanelVideoWrapperRenderer && it.playlistPanelVideoWrapperRenderer.primaryRenderer
      && it.playlistPanelVideoWrapperRenderer.primaryRenderer.playlistPanelVideoRenderer));

  const queueStore = () => {
    const q = $('ytmusic-player-queue');
    const s = q && q.queue && q.queue.store;
    return s ? s.store || s : null;
  };

  const queueItems = () => {
    const s = queueStore();
    return s ? s.getState().queue.items || [] : [];
  };

  // The names in a line of text that open a page of their own.
  const linksOf = (runs) => {
    const links = { artists: [], album: null };
    (runs || []).forEach((r) => {
      const b = r.navigationEndpoint && r.navigationEndpoint.browseEndpoint;
      const id = b && b.browseId;
      if (!id || !/^[\w-]+$/.test(id)) return;
      const c = b.browseEndpointContextSupportedConfigs && b.browseEndpointContextSupportedConfigs.browseEndpointContextMusicConfig;
      const page = (c && c.pageType) || '';
      if (/ARTIST|USER_CHANNEL/.test(page)) links.artists.push({ name: r.text, browseId: id });
      else if (/ALBUM/.test(page) && !links.album) links.album = { name: r.text, browseId: id };
    });
    return links;
  };

  const lastThumb = (t) => {
    const list = (t && t.thumbnails) || [];
    return list.length ? list[list.length - 1].url : '';
  };

  const signedOut = () => {
    const cfg = window.ytcfg && window.ytcfg.get && window.ytcfg.get('LOGGED_IN');
    return cfg === false || !!$('.sign-in-link');
  };

  // Read only. YouTube keeps this in different places over time, and the button's label is translated.
  const repeatInfo = () => {
    const bar = $('ytmusic-player-bar'), button = $('ytmusic-player-bar .repeat');
    const label = button ? button.getAttribute('title') || button.getAttribute('aria-label') || '' : '';
    let mode = bar && bar.repeatMode_;
    if (!mode) {
      const q = $('ytmusic-player-queue'), s = q && q.queue && q.queue.store;
      const st = s && (s.store || s).getState();
      mode = st && st.queue && st.queue.repeatMode;
    }
    if (!mode) mode = /\bone\b/i.test(label) ? 'ONE' : /\ball\b/i.test(label) ? 'ALL' : 'NONE';
    return { mode: String(mode).toUpperCase(), label };
  };

  // Time within the song, from the player: YouTube can join songs into one stream, and the <video>'s
  // own clock and length then run on from the song before.
  const songTime = (p, v) => (p && p.getCurrentTime ? p.getCurrentTime() || 0 : v ? v.currentTime : 0);

  // Around a change of song the player's length is only what has loaded so far, so the queue's says
  // when it's clearly off.
  const songLength = (p, v, id) => {
    const own = p && p.getDuration ? p.getDuration() || 0 : v && isFinite(v.duration) ? v.duration : 0;
    const selected = queueItems().find((it) => { const r = renderer(it); return r && r.selected; });
    const r = renderer(selected);
    const clock = r && r.videoId === id ? text(r.lengthText).match(/^(?:(\d+):)?(\d+):(\d\d)$/) : null;
    const listed = clock ? (Number(clock[1] || 0) * 60 + Number(clock[2])) * 60 + Number(clock[3]) : 0;
    return listed && Math.abs(own - listed) > 2 ? listed : own;
  };

  // Without internet the page gives a song no cover, or leaves the last one's up. A downloaded song's
  // own record always has the right one.
  const downloadedArt = (id) => {
    const s = queueStore();
    const t = s && id && Object.values((s.getState().entities || {}).musicTrack || {}).find((x) => x.videoId === id);
    return t ? lastThumb(t.thumbnailDetails) : '';
  };

  const shuffleOn = () => {
    const s = queueStore(), st = s && s.getState();
    return !!(st && st.queue && st.queue.shuffleEnabled);
  };

  const sendState = () => {
    const p = player(), v = video(), m = navigator.mediaSession.metadata;
    const art = (m && m.artwork) || [];
    const like = $('ytmusic-player-bar ytmusic-like-button-renderer');
    const repeat = repeatInfo();
    const id = p && p.getVideoData ? p.getVideoData().video_id || '' : '';
    post({
      type: 'state',
      id,
      playlistId: p && p.getPlaylistId ? p.getPlaylistId() || '' : '',
      repeat: repeat.mode, repeatLabel: repeat.label,
      shuffle: shuffleOn(),
      signedIn: !signedOut(),
      title: m ? m.title : '', artist: m ? m.artist : '', album: m ? m.album : '',
      art: downloadedArt(id) || (art.length ? art[art.length - 1].src : ''),
      pos: songTime(p, v), dur: songLength(p, v, id),
      playing: !!(v && !v.paused),
      playerState: p && p.getPlayerState ? p.getPlayerState() : null,
      mediaReady: v ? v.readyState : null,
      mediaError: v && v.error ? v.error.code : null,
      volume: p && p.getVolume ? p.getVolume() : 100,
      liked: !!(like && like.getAttribute('like-status') === 'LIKE'),
      eq: eq.key,
    });
  };

  // When a playlist ends, YouTube keeps its suggestions apart and moves them into the queue one at a time.
  const automixItems = () => {
    const s = queueStore();
    return s ? s.getState().queue.automixItems || [] : [];
  };

  const songOf = (it, index) => {
    const r = renderer(it);
    return r && {
      index, id: r.videoId || '', title: text(r.title), artist: text(r.shortBylineText),
      time: text(r.lengthText), art: lastThumb(r.thumbnail), selected: !!r.selected,
      ...linksOf((r.longBylineText && r.longBylineText.runs) || (r.shortBylineText && r.shortBylineText.runs)),
    };
  };

  // The site's own Autoplay switch. It's hidden for radios and mixes, which never run out.
  const autoplayInfo = () => {
    const s = queueStore(), st = s && s.getState().queue;
    const on = !!(st && st.autoplay);
    const box = $('ytmusic-tab-renderer .autoplay');
    const shown = box ? !box.hidden : automixItems().length > 0;
    return { on, shown, items: on && shown ? automixItems().map(songOf).filter(Boolean) : [] };
  };

  let lastQueue = '';
  const sendQueue = () => {
    const items = queueItems().map(songOf).filter(Boolean);
    const autoplay = autoplayInfo();
    const s = JSON.stringify([items, autoplay]);
    if (s === lastQueue) return;
    lastQueue = s;
    post({ type: 'queue', items, autoplay });
  };

  const jumpAuto = (index, id) => {
    const r = renderer(automixItems()[index]);
    const e = r && r.videoId === id && r.navigationEndpoint;
    if (!e || !e.watchEndpoint) return;
    $('ytmusic-app').dispatchEvent(new CustomEvent('yt-navigate', {
      bubbles: true, composed: true, detail: { endpoint: e },
    }));
  };

  // Does what the site's switch does when it's pressed.
  const setAutoplay = (on) => {
    const s = queueStore();
    if (!s) return;
    s.dispatch({ type: 'SET_AUTOPLAY_ENABLED', payload: on });
    s.dispatch({ type: 'HAS_USER_CHANGED_DEFAULT_AUTOPLAY_MODE', payload: true });
    sendQueue();
  };

  const jump = (index, id) => {
    const r = renderer(queueItems()[index]);
    if (!r || r.videoId !== id) return;
    if (r.navigationEndpoint) {
      $('ytmusic-app').dispatchEvent(new CustomEvent('yt-navigate', {
        bubbles: true, composed: true, detail: { endpoint: r.navigationEndpoint },
      }));
    } else {
      player().playVideoAt(index);
    }
  };

  // ---------- music data: the same requests the site makes for itself, from inside the site ----------
  const safeEndpoint = (e) => {
    if (!e) return null;
    if (e.watchEndpoint) return { watchEndpoint: e.watchEndpoint };
    if (e.watchPlaylistEndpoint) return { watchPlaylistEndpoint: e.watchPlaylistEndpoint };
    if (e.browseEndpoint && e.browseEndpoint.browseId) {
      return { browseEndpoint: { browseId: e.browseEndpoint.browseId, params: e.browseEndpoint.params } };
    }
    return null;
  };

  const playOverlay = (o) => {
    const c = o && o.musicItemThumbnailOverlayRenderer && o.musicItemThumbnailOverlayRenderer.content;
    return c && c.musicPlayButtonRenderer && c.musicPlayButtonRenderer.playNavigationEndpoint;
  };

  // What Home's menus offer for seeing less of something, and History's for taking a play off it,
  // known by icon as the labels are translated.
  const lessOfThis = (r) => {
    const out = {};
    ((r.menu && r.menu.menuRenderer && r.menu.menuRenderer.items) || []).forEach((e) => {
      const m = e.menuServiceItemRenderer, f = m && m.serviceEndpoint && m.serviceEndpoint.feedbackEndpoint;
      const icon = m && m.icon && m.icon.iconType;
      if (f && icon === 'NOT_INTERESTED') out.notInterested = f.feedbackToken;
      if (f && icon === 'REMOVE_CIRCLE') out.noArtist = f.feedbackToken;
      if (f && icon === 'REMOVE_FROM_HISTORY') out.historyToken = f.feedbackToken;
    });
    return out;
  };

  const toItem = (o, withLess) => {
    const two = o.musicTwoRowItemRenderer, row = o.musicResponsiveListItemRenderer;
    let item = null;
    if (two) {
      const thumb = two.thumbnailRenderer && two.thumbnailRenderer.musicThumbnailRenderer;
      item = {
        title: text(two.title), subtitle: text(two.subtitle), art: lastThumb(thumb && thumb.thumbnail),
        endpoint: safeEndpoint(two.navigationEndpoint), play: safeEndpoint(playOverlay(two.thumbnailOverlay)),
        ...linksOf(two.subtitle && two.subtitle.runs),
      };
    } else if (row) {
      const cols = (row.flexColumns || []).map((c) => c.musicResponsiveListItemFlexColumnRenderer && c.musicResponsiveListItemFlexColumnRenderer.text);
      const first = cols[0] && cols[0].runs && cols[0].runs[0];
      const fixed = row.fixedColumns && row.fixedColumns[0] && row.fixedColumns[0].musicResponsiveListItemFixedColumnRenderer;
      const thumb = row.thumbnail && row.thumbnail.musicThumbnailRenderer;
      const play = safeEndpoint(playOverlay(row.overlay));
      item = {
        title: text(cols[0]), subtitle: cols.slice(1).map(text).filter(Boolean).join(' · '),
        art: lastThumb(thumb && thumb.thumbnail), time: fixed ? text(fixed.text) : '',
        setVideoId: (row.playlistItemData && row.playlistItemData.playlistSetVideoId) || '',
        endpoint: safeEndpoint(row.navigationEndpoint) || safeEndpoint(first && first.navigationEndpoint) || play, play,
        ...linksOf(cols.slice(1).flatMap((c) => (c && c.runs) || [])),
      };
    }
    if (!item || !item.title || !(item.endpoint || item.play)) return null;
    const song = (item.endpoint && item.endpoint.watchEndpoint) || (item.play && item.play.watchEndpoint);
    item.id = song ? song.videoId || '' : '';
    item.playlistId = song ? song.playlistId || '' : '';
    // YouTube's own marker, the same in every language: "ATV" is the song itself.
    const config = song && song.watchEndpointMusicSupportedConfigs && song.watchEndpointMusicSupportedConfigs.watchEndpointMusicConfig;
    const type = config && config.musicVideoType;
    item.isVideo = !!type && type !== 'MUSIC_VIDEO_TYPE_ATV';
    if (withLess) Object.assign(item, lessOfThis(two || row));
    return item;
  };

  const isItem = (o) => !!(o && (o.musicTwoRowItemRenderer || o.musicResponsiveListItemRenderer));

  // The heading of a list: on the object holding it, or one level down in its header.
  const titleOf = (parent) => {
    if (!parent) return '';
    const own = text(parent.title);
    if (own) return own;
    const header = parent.header;
    if (header) for (const k of Object.keys(header)) { const t = text(header[k] && header[k].title); if (t) return t; }
    return '';
  };

  const moreToken = (parent, list) => {
    const last = list[list.length - 1];
    const cmd = last && last.continuationItemRenderer && last.continuationItemRenderer.continuationEndpoint
      && last.continuationItemRenderer.continuationEndpoint.continuationCommand;
    if (cmd && cmd.token) return cmd.token;
    const next = parent && parent.continuations && parent.continuations[0] && parent.continuations[0].nextContinuationData;
    return (next && next.continuation) || '';
  };

  // Where a shelf's "see all" leads, wherever YouTube keeps it on this kind of shelf.
  const seeAllOf = (parent) => {
    if (!parent) return null;
    const head = parent.header && parent.header.musicCarouselShelfBasicHeaderRenderer;
    const button = head && head.moreContentButton && head.moreContentButton.buttonRenderer;
    const titleRun = parent.title && parent.title.runs && parent.title.runs[0];
    const e = safeEndpoint(parent.bottomEndpoint) || safeEndpoint(button && button.navigationEndpoint)
      || safeEndpoint(titleRun && titleRun.navigationEndpoint);
    return e && e.browseEndpoint ? e : null;
  };

  // YouTube arranges pages differently from screen to screen, so any list holding music items counts.
  const toShelves = (root, withLess) => {
    const shelves = [], seen = new Set();
    const walk = (o, parent) => {
      if (!o || typeof o !== 'object' || seen.has(o)) return;
      seen.add(o);
      if (Array.isArray(o)) {
        if (o.some(isItem)) {
          const items = o.map((x) => toItem(x, withLess)).filter(Boolean);
          if (items.length) shelves.push({ title: titleOf(parent), items, more: moreToken(parent, o), seeAll: seeAllOf(parent) });
          return;
        }
        o.forEach((x) => walk(x, parent));
        return;
      }
      for (const k of Object.keys(o)) walk(o[k], o);
    };
    walk(root, null);
    return shelves;
  };

  const requestFor = (q) => {
    if (q.kind === 'more' && /^[\w%=-]+$/.test(q.token || '')) return [q.path === '/search' ? '/search' : '/browse', { continuation: q.token }];
    if (q.kind === 'home') return ['/browse', { browseId: 'FEmusic_home' }];
    if (q.kind === 'playlists') return ['/browse', { browseId: 'FEmusic_liked_playlists' }];
    if (q.kind === 'albums') return ['/browse', { browseId: 'FEmusic_liked_albums' }];
    // The whole Liked Music playlist: the Library's own "liked" list only ever has the first few.
    if (q.kind === 'liked') return ['/browse', { browseId: 'VLLM' }];
    if (q.kind === 'history') return ['/browse', { browseId: 'FEmusic_history' }];
    if (q.kind === 'search' && typeof q.query === 'string' && q.query.trim()) {
      const body = { query: q.query.trim().slice(0, 200) };
      const params = { songs: 'EgWKAQIIAWoMEA4QChADEAQQCRAF', videos: 'EgWKAQIQAWoMEA4QChADEAQQCRAF' }[q.filter];
      return ['/search', params ? { ...body, params } : body];
    }
    if (q.kind === 'browse' && /^[A-Za-z0-9_-]+$/.test(q.browseId || '')) {
      return ['/browse', q.params ? { browseId: q.browseId, params: q.params } : { browseId: q.browseId }];
    }
    return null;
  };

  const waitForNetwork = async () => {
    for (let i = 0; i < 40; i++) {
      const app = $('ytmusic-app');
      if (app && app.networkManager) return app.networkManager;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error('site not ready');
  };

  // When a search of everything puts a video first, the first song for that search: it may be that
  // video's song, which YouTube ranks below its remixes here.
  const bestSongFor = async (q, shelves, net) => {
    const first = shelves[0] && shelves[0].items[0];
    if (q.kind !== 'search' || q.filter !== 'all' || !first || !first.isVideo) return null;
    const req = requestFor({ ...q, filter: 'songs' });
    const res = await net.fetch(req[0], req[1]).catch(() => null);
    return toShelves(res).flatMap((s) => s.items).find((i) => !i.isVideo) || null;
  };

  const fetchData = async (q) => {
    const reply = { type: 'data', reqId: q.reqId };
    try {
      const req = requestFor(q);
      if (!req) throw new Error('bad request');
      const net = await waitForNetwork();
      const res = await net.fetch(req[0], req[1]);
      const shelves = toShelves(res, q.kind === 'home' || q.kind === 'history');
      post({ ...reply, ok: true, editable: hasKey(res, 'musicEditablePlaylistDetailHeaderRenderer'), shelves, header: headerOf(res), listDownload: listDownloadOf(res), bestSong: await bestSongFor(q, shelves, net) });
    } catch (err) {
      post({ ...reply, ok: false, shelves: [], error: err && err.name, offline: await cantReachYouTube() });
    }
  };

  const cantReachYouTube = () => fetch('https://music.youtube.com/generate_204', { mode: 'no-cors', cache: 'no-store' }).then(() => false, () => true);

  // The playlist YouTube offers as a whole download on this page, if it does.
  const listDownloadOf = (res) => {
    const button = findKey(res, 'downloadButtonRenderer');
    const c = button && button.command && button.command.offlinePlaylistEndpoint;
    const able = c && c.offlineability && c.offlineability.offlineabilityRenderer;
    return c && isId(c.playlistId) && (!able || able.offlineable !== false) ? c.playlistId : '';
  };

  const hasKey = (root, key) => findKey(root, key) !== undefined;

  const findKey = (root, key) => {
    const seen = new Set();
    const walk = (o) => {
      if (!o || typeof o !== 'object' || seen.has(o)) return undefined;
      seen.add(o);
      if (o[key] !== undefined) return o[key];
      for (const k of Object.keys(o)) { const hit = walk(o[k]); if (hit !== undefined) return hit; }
      return undefined;
    };
    return walk(root);
  };

  // The top of an artist, album or playlist page: name, picture and its big buttons.
  const headerOf = (res) => {
    const h = res && res.header;
    const r = (h && (h.musicImmersiveHeaderRenderer || h.musicVisualHeaderRenderer || h.musicDetailHeaderRenderer))
      || findKey(res, 'musicResponsiveHeaderRenderer');
    if (!r) return null;
    const thumb = r.thumbnail && (r.thumbnail.musicThumbnailRenderer || r.thumbnail.croppedSquareThumbnailRenderer);
    const button = (b) => safeEndpoint(b && b.buttonRenderer && b.buttonRenderer.navigationEndpoint);
    const sub = r.subscriptionButton && r.subscriptionButton.subscribeButtonRenderer;
    const about = findKey(res, 'musicDescriptionShelfRenderer');
    return {
      title: text(r.title), art: lastThumb(thumb && thumb.thumbnail),
      subtitle: text(r.subtitle) || text(r.monthlyListenerCount) || text(sub && sub.subscriberCountText),
      about: text((about && about.description) || r.description),
      play: button(r.playButton), radio: button(r.startRadioButton),
    };
  };

  // ---------- downloads: Premium's own feature, run by the page's own download control ----------
  // The page keeps them in its protected storage. No file is written, and the sound isn't touched here.
  const DOWNLOAD_PARAMS = 'CAI%3D', GIVEN_UP_MS = 2 * 60 * 1000;
  let downloadControl = null;

  const runPageCommand = async (endpoint) => {
    if (!downloadControl) {
      downloadControl = document.createElement('ytmusic-menu-service-item-download-renderer');
      downloadControl.style.display = 'none';
      $('ytmusic-app').appendChild(downloadControl);
    }
    downloadControl.data = { serviceEndpoint: endpoint };
    await new Promise((r) => setTimeout(r, 100));
    (downloadControl.polymerController || downloadControl.inst).sendOfflineAction();
  };

  const pageSignal = (signal, targetId) => ({
    signalServiceEndpoint: { signal: 'CLIENT_SIGNAL', actions: [{ signalAction: { signal, ...(targetId ? { targetId } : {}) } }] },
  });
  const songCommand = (videoId, action) => ({
    offlineVideoEndpoint: { videoId, action, onAddCommand: { getDownloadActionCommand: { videoId, params: DOWNLOAD_PARAMS } } },
  });
  const listCommand = (playlistId, action) => ({
    offlinePlaylistEndpoint: {
      playlistId, action, offlineability: { offlineabilityRenderer: { offlineable: true } },
      onAddCommand: { getDownloadActionCommand: { playlistId, params: DOWNLOAD_PARAMS } },
    },
  });
  const DOWNLOADS = {
    addSong: (q) => isId(q.videoId) && songCommand(q.videoId, 'ACTION_ADD'),
    retrySong: (q) => isId(q.videoId) && songCommand(q.videoId, 'ACTION_RETRY'),
    removeSong: (q) => isId(q.videoId) && pageSignal('DELETE_DOWNLOAD', q.videoId),
    addList: (q) => isId(q.playlistId) && listCommand(q.playlistId, 'ACTION_ADD'),
    retryList: (q) => isId(q.playlistId) && listCommand(q.playlistId, 'ACTION_RETRY'),
    removeList: (q) => isId(q.playlistId) && listCommand(q.playlistId, 'ACTION_REMOVE'),
    clear: () => pageSignal('DELETE_ALL_DOWNLOADS'),
  };

  const downloadStateOf = (s) => (/COMPLETE/.test(s) ? 'done' : /FAILED|ERROR/.test(s) ? 'failed' : /PAUSED/.test(s) ? 'paused' : 'busy');

  // What's downloaded and how far along it is, from the page's own records, whenever that changes.
  let lastDownloads = '';
  const sendDownloads = async () => {
    const store = queueStore();
    if (!store) return;
    const e = store.getState().entities || {};
    const tracks = e.musicTrack || {}, details = e.musicTrackDownloadMetadataEntity || {};
    const moving = Object.values(e.transfer || {}).some((x) => !/COMPLETE|FAILED/.test(x.transferState));
    const songOf = (key) => {
      const t = tracks[key];
      if (!t || !t.videoId) return null;
      const detail = details[t.downloadMetadata];
      const status = detail && detail.downloadStatusEntity && detail.downloadStatusEntity.downloadState;
      // This label can stay on "pending" long after the song has arrived. The transfer says how it really went.
      const playback = detail && (e.playbackData || {})[detail.playbackData];
      const transfer = playback && (e.transfer || {})[playback.transfer];
      const real = /PENDING/.test(status || '') && transfer ? transfer.transferState : status;
      // Some songs in a list can't be downloaded. Long after YouTube stopped working, one it never
      // started on isn't coming, and shouldn't leave the list "downloading" for good.
      if (/PENDING/.test(status || '') && !transfer && !moving && performance.now() > GIVEN_UP_MS && Date.now() - Number(detail.addedTimestampMillis) > GIVEN_UP_MS) return null;
      return { id: t.videoId, title: t.title || '', artist: t.artistNames || '', art: lastThumb(t.thumbnailDetails), ms: Number(t.lengthMs) || 0, state: downloadStateOf(real || '') };
    };
    const library = Object.values(e.musicDownloadsLibraryEntity || {})[0];
    const songs = ((library && library.downloadedTracks) || []).map(songOf).filter(Boolean);
    const lists = Object.values(e.musicPlaylist || {}).map((l) => ({
      id: l.playlistId, title: l.title || '', art: lastThumb(l.thumbnailDetails), songs: (l.tracks || []).map(songOf).filter(Boolean),
    }));
    const now = JSON.stringify([songs, lists]);
    if (now === lastDownloads) return;
    lastDownloads = now;
    let usedMb = 0;
    try { usedMb = Math.round((await navigator.storage.estimate()).usage / 1048576); } catch { /* not known */ }
    post({ type: 'downloads', songs, lists, usedMb });
  };

  // ---------- on this PC only: nothing here changes the account ----------
  const atIndex = (q) => {
    const r = renderer(queueItems()[q.index]);
    return Number.isInteger(q.index) && r && r.videoId === q.videoId;
  };

  const QUEUE_ADD_LIMIT_MS = 20000;

  const LOCAL_ACTIONS = {
    download: async (q) => {
      const make = DOWNLOADS[q.what], endpoint = make && make(q);
      if (!endpoint) return false;
      // Asks the browser not to clear them when the disk runs low. It may say no; they work either way.
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      await runPageCommand(endpoint);
      setTimeout(sendDownloads, 500);
      return true;
    },
    queueAdd: async (q) => {
      if (!isId(q.videoId) && !isId(q.playlistId)) return false;
      const store = queueStore(), items = queueItems();
      // Nothing to add to yet, so this simply starts playing.
      if (!store || !items.length) {
        playEndpoint(q.videoId ? { watchEndpoint: { videoId: q.videoId } } : { watchPlaylistEndpoint: { playlistId: q.playlistId } });
        return true;
      }
      // Asked for "at the end", YouTube sends no song back, so the place is chosen here instead.
      // A bad line can leave this unanswered for minutes. An answer after the limit is ignored, so
      // pressing again after "could not" never adds the song twice.
      const res = await Promise.race([
        waitForNetwork().then((net) => net.fetch('/music/get_queue', {
          queueContextParams: store.getState().queue.queueContextParams, queueInsertPosition: 'INSERT_AFTER_CURRENT_VIDEO',
          ...(q.videoId ? { videoIds: [q.videoId] } : { playlistId: q.playlistId }),
        })),
        new Promise((resolve) => setTimeout(resolve, QUEUE_ADD_LIMIT_MS)),
      ]);
      const added = ((res && res.queueDatas) || []).map((d) => d.content).filter(Boolean);
      if (!added.length) return false;
      const now = queueItems(), current = now.findIndex((it) => { const r = renderer(it); return r && r.selected; });
      store.dispatch({ type: 'ADD_ITEMS', payload: {
        nextQueueItemId: store.getState().queue.nextQueueItemId, index: q.next ? current + 1 : now.length,
        items: added, shuffleEnabled: false, shouldAssignIds: true,
      } });
      return true;
    },
    queueMove: async (q) => {
      if (!atIndex(q) || !Number.isInteger(q.to) || q.to < 0 || q.to >= queueItems().length) return false;
      queueStore().dispatch({ type: 'MOVE_ITEM', payload: { fromIndex: q.index, toIndex: q.to } });
      return true;
    },
    queueRemove: async (q) => {
      if (!atIndex(q)) return false;
      queueStore().dispatch({ type: 'REMOVE_ITEM', payload: q.index });
      return true;
    },
  };

  // ---------- changes to the account: only ever from a button the person pressed ----------
  const isId = (s) => typeof s === 'string' && /^[\w-]+$/.test(s);
  const isSetId = (s) => typeof s === 'string' && /^[\w+/=-]+$/.test(s);

  const addOptions = (res) => {
    const out = [], seen = new Set();
    const walk = (o) => {
      if (!o || typeof o !== 'object' || seen.has(o)) return;
      seen.add(o);
      const p = o.playlistAddToOptionRenderer;
      if (p) out.push({ id: p.playlistId, title: text(p.title), has: p.containsSelectedVideos === 'ALL' });
      Object.keys(o).forEach((k) => walk(o[k]));
    };
    walk(res);
    return out.filter((p) => isId(p.id));
  };

  const ACTIONS = {
    options: (q) => isId(q.videoId) && ['/playlist/get_add_to_playlist', { videoIds: [q.videoId] }],
    add: (q) => isId(q.playlistId) && isId(q.videoId)
      && ['/browse/edit_playlist', { playlistId: q.playlistId, actions: [{ action: 'ACTION_ADD_VIDEO', addedVideoId: q.videoId, dedupeOption: 'DEDUPE_OPTION_SKIP' }] }],
    remove: (q) => isId(q.playlistId) && isId(q.videoId) && isSetId(q.setVideoId)
      && ['/browse/edit_playlist', { playlistId: q.playlistId, actions: [{ action: 'ACTION_REMOVE_VIDEO', removedVideoId: q.videoId, setVideoId: q.setVideoId }] }],
    create: (q) => typeof q.title === 'string' && q.title.trim() && isId(q.videoId)
      && ['/playlist/create', { title: q.title.trim().slice(0, 150), privacyStatus: 'PRIVATE', videoIds: [q.videoId] }],
    deletePlaylist: (q) => isId(q.playlistId) && ['/playlist/delete', { playlistId: q.playlistId }],
    removeFromLibrary: (q) => isId(q.playlistId) && ['/like/removelike', { target: { playlistId: q.playlistId } }],
    feedback: (q) => typeof q.token === 'string' && /^[\w%=-]+$/.test(q.token) && ['/feedback', { feedbackTokens: [q.token] }],
  };

  const runAction = async (q) => {
    const reply = { type: 'actResult', reqId: q.reqId };
    try {
      if (LOCAL_ACTIONS[q.kind]) {
        post({ ...reply, ok: await LOCAL_ACTIONS[q.kind](q) });
        sendQueue();
        return;
      }
      const make = ACTIONS[q.kind], req = make && make(q);
      if (!req) throw new Error('bad request');
      const net = await waitForNetwork();
      const res = await net.fetch(req[0], req[1]);
      const failed = q.kind === 'feedback'
        ? !(res && res.feedbackResponses && res.feedbackResponses.every((r) => r.isProcessed))
        : res && res.status && res.status !== 'STATUS_SUCCEEDED';
      post({ ...reply, ok: !failed, playlists: q.kind === 'options' ? addOptions(res) : undefined });
    } catch (err) {
      post({ ...reply, ok: false });
    }
  };

  // ---------- subtitles a person wrote for the song's video, used as the lyrics' translation ----------
  // Only the text YouTube itself shows with subtitles on: those of the video playing, or else of the
  // music video YouTube Music links to this song. Never subtitles made automatically or translated by
  // machine. Nothing else is fetched, and nothing is saved.
  const subsMemo = new Map();
  const langNamed = (code, name) => {
    const want = String(name || '').trim().toLowerCase(), base = String(code || '').split('-')[0];
    if (!want || !base) return false;
    if (base.toLowerCase() === want) return true;
    for (const where of ['en', base]) {
      try { if (String(new Intl.DisplayNames([where], { type: 'language' }).of(base)).toLowerCase() === want) return true; } catch { /* unknown code */ }
    }
    return false;
  };
  const writtenTrack = (p, lang) => {
    const r = p && p.captions && p.captions.playerCaptionsTracklistRenderer;
    const ok = ((r && r.captionTracks) || []).filter((t) => t && t.baseUrl && t.kind !== 'asr' && langNamed(t.languageCode, lang));
    return ok.find((t) => !String(t.languageCode).includes('-')) || ok[0] || null;
  };
  // The other half of a song: its music video for the audio, or the audio for a video.
  const linkedVideo = async (net, id) => {
    const res = await net.fetch('/next', { videoId: id });
    let found = '';
    const seen = new Set();
    const walk = (o) => {
      if (found || !o || typeof o !== 'object' || seen.has(o)) return;
      seen.add(o);
      const w = o.playlistPanelVideoWrapperRenderer;
      const main = w && w.primaryRenderer && w.primaryRenderer.playlistPanelVideoRenderer;
      if (main && main.videoId === id) {
        const c = w.counterpart && w.counterpart[0] && w.counterpart[0].counterpartRenderer;
        const v = c && c.playlistPanelVideoRenderer && c.playlistPanelVideoRenderer.videoId;
        if (isId(v) && v !== id) found = v;
        return;
      }
      Object.keys(o).forEach((k) => walk(o[k]));
    };
    walk(res);
    return found;
  };
  const cuesOf = (data) => ((data && data.events) || []).map((e) => ({
    t: (Number(e.tStartMs) || 0) / 1000,
    end: ((Number(e.tStartMs) || 0) + (Number(e.dDurationMs) || 0)) / 1000,
    // A line break inside one subtitle is kept: it can be two sung lines' translations.
    text: (e.segs || []).map((x) => x.utf8 || '').join('').replace(/[♪♫]/g, '').split('\n')
      .map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n'),
  })).filter((c) => c.text && c.end > c.t && !/^[\[(][^\])]*[\])]$/.test(c.text)); // "[Music]"
  const subsOf = async (videoId, lang) => {
    const net = await waitForNetwork();
    let from = 'video', track = writtenTrack(await net.fetch('/player', { videoId }), lang);
    if (!track) {
      const other = await linkedVideo(net, videoId);
      if (other) { from = 'linked'; track = writtenTrack(await net.fetch('/player', { videoId: other }), lang); }
    }
    if (!track) return { from: '', cues: [] };
    const url = new URL(track.baseUrl, location.href);
    if (!/(^|\.)youtube\.com$/.test(url.hostname)) return { from: '', cues: [] };
    url.searchParams.set('fmt', 'json3');
    url.searchParams.delete('tlang'); // never YouTube's machine translation
    const res = await fetch(url.href, { credentials: 'include' });
    if (!res.ok) throw new Error('subtitles ' + res.status);
    return { from, cues: cuesOf(await res.json()) };
  };
  const findSubs = async (q) => {
    if (!q || !isId(q.videoId) || typeof q.lang !== 'string' || !q.lang.trim()) return;
    const key = q.videoId + '|' + q.lang.trim().toLowerCase();
    let out = subsMemo.get(key);
    if (!out) {
      try { out = await subsOf(q.videoId, q.lang); subsMemo.set(key, out); } catch { out = { from: '', cues: [] }; } // asked again next time
    }
    post({ type: 'subs', videoId: q.videoId, lang: q.lang, from: out.from, cues: out.cues });
  };

  const playEndpoint = (e) => {
    const safe = safeEndpoint(e);
    if (!safe || safe.browseEndpoint) return;
    $('ytmusic-app').dispatchEvent(new CustomEvent('yt-navigate', { bubbles: true, composed: true, detail: { endpoint: safe } }));
  };

  // ---------- loudness in the vocal range, so the lyrics can check which timing fits ----------
  // Only levels leave this function. Nothing is recorded, saved or downloaded.
  const audio = { on: false, ctx: null, analyser: null, element: null, bins: null, from: 0, to: 0, ts: [], es: [], silent: 0, proved: false };
  // The same levels by frequency for the visualizers, sent only while one is on screen.
  const VIS_BANDS = 32;
  const vis = { fps: 0, at: 0, edges: [] };

  const connectAudio = () => {
    const v = video();
    if (!v) return false;
    if (localStorage.getItem('telnes.noAudioLevels')) { post({ type: 'audioOff' }); return false; }
    if (!audio.ctx) {
      audio.ctx = new AudioContext();
      audio.analyser = audio.ctx.createAnalyser();
      audio.analyser.fftSize = 1024;
      audio.analyser.smoothingTimeConstant = 0;
      audio.analyser.connect(audio.ctx.destination);
      audio.bins = new Float32Array(audio.analyser.frequencyBinCount);
      const hz = audio.ctx.sampleRate / audio.analyser.fftSize;
      audio.from = Math.round(200 / hz);
      audio.to = Math.min(audio.bins.length - 1, Math.round(4000 / hz));
      // Evenly spaced to the ear, from 40 Hz to 14 kHz, and at least one reading wide each.
      let edge = 0;
      for (let i = 0; i <= VIS_BANDS; i++) {
        edge = Math.max(edge + 1, Math.round(40 * Math.pow(350, i / VIS_BANDS) / hz));
        vis.edges.push(Math.min(edge, audio.bins.length));
      }
    }
    if (audio.element !== v) {
      audio.ctx.createMediaElementSource(v).connect(audio.analyser);
      audio.element = v;
      audio.proved = false;
      audio.silent = 0;
    }
    audio.ctx.resume();
    return true;
  };

  // ---------- the equalizer: ten bands from bass to treble, only while it's on ----------
  // Off means the sound skips these filters entirely. Only the sound's shape changes here: nothing
  // is recorded, saved or sent anywhere.
  const EQ_HZ = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const eq = { key: '', pre: null, filters: [] };

  const buildEq = () => {
    const ctx = audio.ctx;
    eq.pre = ctx.createGain();
    eq.filters = EQ_HZ.map((hz, i) => {
      const f = ctx.createBiquadFilter();
      f.type = i === 0 ? 'lowshelf' : i === EQ_HZ.length - 1 ? 'highshelf' : 'peaking';
      f.frequency.value = hz;
      f.Q.value = 1.1;
      f.gain.value = 0;
      return f;
    });
    [eq.pre, ...eq.filters].reduce((a, b) => { a.connect(b); return b; }).connect(ctx.destination);
  };

  // The loudest the filters together make any pitch, so the music can be turned down by that much
  // first and boosts never distort.
  const eqPeak = (gains) => {
    const n = 160, hz = new Float32Array(n), mag = new Float32Array(n), phase = new Float32Array(n), total = new Float32Array(n);
    for (let i = 0; i < n; i++) hz[i] = 20 * Math.pow(1000, i / (n - 1));
    eq.filters.forEach((f, i) => {
      // The response is worked out from the values being moved to, not the ones still sliding there.
      const probe = audio.ctx.createBiquadFilter();
      probe.type = f.type; probe.frequency.value = f.frequency.value; probe.Q.value = f.Q.value; probe.gain.value = gains[i];
      probe.getFrequencyResponse(hz, mag, phase);
      for (let k = 0; k < n; k++) total[k] += 20 * Math.log10(mag[k]);
    });
    return Math.max(0, ...total);
  };

  const eqActive = () => !!eq.key && eq.key.split(',').some((g) => +g !== 0);

  const setEq = (key) => {
    const gains = typeof key === 'string' && key ? key.split(',').map(Number) : null;
    const ok = gains && gains.length === EQ_HZ.length && gains.every((g) => Number.isFinite(g) && Math.abs(g) <= 12);
    if (!ok || gains.every((g) => g === 0)) {
      if (eqActive() && audio.analyser) { audio.analyser.disconnect(); audio.analyser.connect(audio.ctx.destination); }
      eq.key = ok ? key : '';
      return;
    }
    if (!connectAudio()) { eq.key = ''; return; }
    if (!eq.pre) buildEq();
    const now = audio.ctx.currentTime;
    eq.filters.forEach((f, i) => f.gain.setTargetAtTime(gains[i], now, 0.03));
    eq.pre.gain.setTargetAtTime(Math.pow(10, -eqPeak(gains) / 20), now, 0.03);
    if (!eqActive()) { audio.analyser.disconnect(); audio.analyser.connect(eq.pre); }
    eq.key = key;
  };

  const sendVisLevels = () => {
    const now = performance.now();
    if (now - vis.at < 1000 / vis.fps - 8) return;
    vis.at = now;
    const b = [];
    for (let i = 0; i < VIS_BANDS; i++) {
      const from = vis.edges[i], to = Math.max(from + 1, vis.edges[i + 1]);
      let sum = 0;
      for (let k = from; k < to; k++) sum += Math.pow(10, audio.bins[k] / 20);
      b.push(Math.round(sum / (to - from) * 100000));
    }
    post({ type: 'vis', b });
  };

  setInterval(() => {
    const v = audio.element;
    if ((!audio.on && !vis.fps && !eqActive()) || !v || v.paused || audio.ctx.state !== 'running') return;
    audio.analyser.getFloatFrequencyData(audio.bins);
    let e = 0;
    for (let i = audio.from; i <= audio.to; i++) e += Math.pow(10, audio.bins[i] / 20);
    // Sound has passed through, so the connection is fine: a song's own long silence means nothing.
    if (e >= 0.00001) audio.proved = true;
    // Complete silence from the start, for this long, means the connection cut the sound: undo it for good.
    else if (!audio.proved && ++audio.silent >= 625) {
      localStorage.setItem('telnes.noAudioLevels', '1');
      post({ type: 'audioOff' });
      location.reload();
      return;
    }
    if (vis.fps) sendVisLevels();
    if (!audio.on) return;
    audio.ts.push(Math.round(songTime(player(), v) * 1000) / 1000);
    audio.es.push(Math.round(e * 100000) / 100000);
    if (audio.ts.length < 25) return;
    post({ type: 'audio', t: audio.ts, e: audio.es });
    audio.ts = []; audio.es = [];
  }, 33);

  const commands = {
    audio: (c) => { audio.on = !!c.value && connectAudio(); },
    vis: (c) => { vis.fps = c.value > 0 && connectAudio() ? c.value : 0; },
    eq: (c) => setEq(c.id),
    fetch: (c) => fetchData(JSON.parse(c.id)),
    act: (c) => runAction(JSON.parse(c.id)),
    subs: (c) => { void findSubs(JSON.parse(c.id)); },
    play: (c) => playEndpoint(JSON.parse(c.id)),
    toggle: () => { const p = player(), v = video(); if (v && v.paused) p.playVideo(); else p.pauseVideo(); },
    next: () => player().nextVideo(),
    prev: () => player().previousVideo(),
    seek: (c) => player().seekTo(c.value, true),
    volume: (c) => player().setVolume(c.value),
    jump: (c) => jump(c.value, c.id),
    jumpAuto: (c) => { if (Number.isInteger(c.value) && typeof c.id === 'string') jumpAuto(c.value, c.id); },
    autoplay: (c) => setAutoplay(c.value === 1),
    like: () => {
      const b = $('ytmusic-player-bar ytmusic-like-button-renderer #button-shape-like button');
      if (b) b.click();
    },
    shuffle: () => { const b = $('ytmusic-player-bar .shuffle'); if (b) b.click(); },
    repeat: () => { const b = $('ytmusic-player-bar .repeat'); if (b) b.click(); },
  };

  window.chrome.webview.addEventListener('message', (e) => {
    const c = e.data, run = c && commands[c.cmd];
    if (!run) return;
    try { run(c); } catch (err) { post({ type: 'error', cmd: c.cmd, name: err.name }); }
    sendState();
  });

  setInterval(sendState, 500);
  setInterval(sendQueue, 1500);
  setInterval(sendDownloads, 1500);
})();
