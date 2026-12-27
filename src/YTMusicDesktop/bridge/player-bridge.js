// Runs inside the hidden music.youtube.com page, and only there (never on Google's sign-in pages).
// Reports what is playing to the app and carries out the app's player commands.
(() => {
  if (window.top !== window || location.origin !== 'https://music.youtube.com') return;

  // "Leave site?": YouTube Music asks it while a song plays. telnes only leaves this page on purpose (to sign in),
  // and the question held up everything: Google's page never came, and nothing could be searched or played.
  // (This runs before the page's own scripts, so none of them gets to ask.)
  window.addEventListener('beforeunload', (e) => e.stopImmediatePropagation(), true);

  const post = (o) => window.chrome.webview.postMessage(o);
  const $ = (s) => document.querySelector(s);
  const player = () => $('#movie_player');
  const video = () => $('video');
  const text = (r) => (r && (r.simpleText || (r.runs || []).map((x) => x.text).join(''))) || '';

  // YouTube's own mark on explicit songs and albums, the same in every language.
  const isExplicit = (r) => [...(r.badges || []), ...(r.subtitleBadges || [])].some((b) => {
    const icon = b && b.musicInlineBadgeRenderer && b.musicInlineBadgeRenderer.icon;
    return !!icon && icon.iconType === 'MUSIC_EXPLICIT_BADGE';
  });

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

  // The page says who's signed in a moment after it opens: until then nobody can tell (10 s at most).
  const accountKnown = () => !!(window.ytcfg && window.ytcfg.get && window.ytcfg.get('LOGGED_IN') !== undefined) || !!$('.sign-in-link') || performance.now() > 10000;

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

  // What the page can do right now, for dimming the controls that can't work (ui/controls.js).
  const controlFacts = () => {
    const items = queueItems(), store = queueStore(), queue = store && store.getState().queue;
    const bar = $('ytmusic-player-bar');
    // (Shuffle and repeat are presses on the page's own buttons: without one, or with it off, nothing happens.)
    const dead = (name) => { const b = bar && bar.querySelector('.' + name); return !!bar && (!b || b.disabled || b.getAttribute('aria-disabled') === 'true'); };
    // YouTube's own Autoplay switch says how a queue ends: hidden on radios and mixes, which never run
    // out. Without the switch on the page that isn't known.
    const box = $('ytmusic-tab-renderer .autoplay');
    return {
      items: items.length,
      at: items.findIndex((it) => { const r = renderer(it); return r && r.selected; }),
      endless: !!box && box.hidden,
      stops: !!box && !box.hidden && !(queue && queue.autoplay),
      off: ['shuffle', 'repeat'].filter(dead),
      ad: adOn(),
    };
  };

  const sendState = () => {
    if (!accountKnown()) return;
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
      volume: volume.level,
      sleep: sleeper.armed, slept: sleeper.slept,
      liked: !!(like && like.getAttribute('like-status') === 'LIKE'),
      eq: eq.key,
      page: controlFacts(),
      at: Date.now(), // when the position was read (it can reach the interface a moment later)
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
      time: text(r.lengthText), art: lastThumb(r.thumbnail), selected: !!r.selected, explicit: isExplicit(r),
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

  // What a link opens: 'artist', 'album', 'playlist', or something that isn't music ('user_channel': a
  // person's profile, which has an id like an artist's; 'podcast_show_detail_page', ...).
  const pageOf = (e) => {
    const c = e && e.browseEndpoint && e.browseEndpoint.browseEndpointContextSupportedConfigs;
    const type = c && c.browseEndpointContextMusicConfig && c.browseEndpointContextMusicConfig.pageType;
    return String(type || '').replace('MUSIC_PAGE_TYPE_', '').toLowerCase();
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
        endpoint: safeEndpoint(two.navigationEndpoint), play: safeEndpoint(playOverlay(two.thumbnailOverlay)), page: pageOf(two.navigationEndpoint),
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
        page: pageOf(row.navigationEndpoint),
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
    item.explicit = isExplicit(two || row);
    if (withLess) Object.assign(item, lessOfThis(two || row));
    return item;
  };

  // A search's top card, YouTube's own best match: an artist, album or playlist, or a song or video. A song's
  // or video's card is often the only place it's in the whole answer, so leaving those out lost the very
  // song searched for (44 of 56 such searches, 2026-12-22).
  const cardItem = (c) => {
    const e = c && (c.onTap || (c.title && c.title.runs && c.title.runs[0] && c.title.runs[0].navigationEndpoint));
    const endpoint = safeEndpoint(e);
    if (!endpoint || !text(c.title)) return null;
    const thumb = c.thumbnail && c.thumbnail.musicThumbnailRenderer, watch = endpoint.watchEndpoint;
    const config = watch && watch.watchEndpointMusicSupportedConfigs && watch.watchEndpointMusicSupportedConfigs.watchEndpointMusicConfig;
    return {
      title: text(c.title), subtitle: text(c.subtitle), art: lastThumb(thumb && thumb.thumbnail), endpoint, play: null, page: pageOf(e),
      ...linksOf(c.subtitle && c.subtitle.runs), id: (watch && watch.videoId) || '', playlistId: (watch && watch.playlistId) || '',
      isVideo: !!(config && config.musicVideoType && config.musicVideoType !== 'MUSIC_VIDEO_TYPE_ATV'), explicit: isExplicit(c), pick: true,
    };
  };

  // The songs listed on an artist's card don't say whose they are: they're the artist's.
  const cardSongs = (c, card) => (c.contents || []).map((x) => toItem(x)).filter(Boolean).map((i) => {
    if (card.page !== 'artist' || !i.id || i.artists.length) return i;
    const [kind, ...rest] = i.subtitle.split(' • ');
    return { ...i, artists: [{ name: card.title, browseId: card.endpoint.browseEndpoint.browseId }], subtitle: [kind, card.title, ...rest].join(' • ') };
  });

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

  // A song still in a playlist that can't be played any more: greyed out, with nothing to open. It gets no row in telnes, but
  // keeping a playlist the same as one on Spotify mustn't take it for taken away. Its id, '' when it isn't said, or null
  // when this isn't a playlist's song.
  const goneSong = (o) => {
    const row = o.musicResponsiveListItemRenderer, d = row && row.playlistItemData;
    const items = (row && row.menu && row.menu.menuRenderer && row.menu.menuRenderer.items) || [];
    const edit = items.map((x) => x.menuServiceItemRenderer && x.menuServiceItemRenderer.serviceEndpoint && x.menuServiceItemRenderer.serviceEndpoint.playlistEditEndpoint)
      .map((e) => e && (e.actions || [])[0]).find((a) => a && a.setVideoId);
    if (!edit && !(d && d.playlistSetVideoId) && !(row && row.musicItemRendererDisplayPolicy)) return null;
    return (d && d.videoId) || (edit && edit.removedVideoId) || '';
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
          const gone = o.filter((x) => isItem(x) && !toItem(x)).map(goneSong).filter((id) => id !== null);
          if (items.length) shelves.push({ title: titleOf(parent), items, more: moreToken(parent, o), seeAll: seeAllOf(parent), ...(gone.length ? { gone } : {}) });
          return;
        }
        o.forEach((x) => walk(x, parent));
        return;
      }
      const top = o.musicCardShelfRenderer, card = cardItem(top);
      if (card) {
        shelves.push({ title: '', items: [card, ...cardSongs(top, card)], more: '', seeAll: null });
        seen.add(top);
      }
      for (const k of Object.keys(o)) walk(o[k], o);
    };
    walk(root, null);
    return shelves;
  };

  // A song as a queue has it.
  const panelItem = (r) => {
    const watch = r && r.navigationEndpoint && r.navigationEndpoint.watchEndpoint;
    if (!watch || !r.videoId || !text(r.title)) return null;
    const config = watch.watchEndpointMusicSupportedConfigs && watch.watchEndpointMusicSupportedConfigs.watchEndpointMusicConfig;
    return {
      id: r.videoId, title: text(r.title), subtitle: text(r.longBylineText), time: text(r.lengthText), art: lastThumb(r.thumbnail),
      endpoint: safeEndpoint(r.navigationEndpoint), play: null, page: '', playlistId: '', ...linksOf(r.longBylineText && r.longBylineText.runs),
      isVideo: !config || config.musicVideoType !== 'MUSIC_VIDEO_TYPE_ATV', explicit: isExplicit(r),
    };
  };

  // YouTube's own filters. (Playlists by YouTube Music itself, and those people made.)
  const SEARCH_FILTERS = {
    songs: 'EgWKAQIIAWoMEA4QChADEAQQCRAF', videos: 'EgWKAQIQAWoMEA4QChADEAQQCRAF',
    artists: 'EgWKAQIgAWoMEA4QChADEAQQCRAF', albums: 'EgWKAQIYAWoMEA4QChADEAQQCRAF',
    featured: 'EgeKAQQoADgBagwQDhAKEAMQBBAJEAU%3D', playlists: 'EgeKAQQoAEABagwQDhAKEAMQBBAJEAU%3D',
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
      const params = SEARCH_FILTERS[q.filter];
      return ['/search', params ? { ...body, params } : body];
    }
    if (q.kind === 'suggest' && typeof q.input === 'string' && q.input.trim()) return ['/music/get_search_suggestions', { input: q.input.slice(0, 100) }];
    // Songs by their ids, for their names and lengths (copying a playlist: ui/plcopy.js). It is what a queue is made
    // from; without a queue named, nothing is changed.
    if (q.kind === 'songs' && isIds(q.videoIds)) return ['/music/get_queue', { videoIds: q.videoIds }];
    if (q.kind === 'browse' && /^[A-Za-z0-9_-]+$/.test(q.browseId || '')) {
      return ['/browse', q.params ? { browseId: q.browseId, params: q.params } : { browseId: q.browseId }];
    }
    return null;
  };

  const waitForNetwork = async () => {
    for (let i = 0; i < 40; i++) {
      const app = $('ytmusic-app');
      // (In English, whatever language Windows or the account has: "57 tracks", "Song" and "243M plays" are read from the
      // answers. On a Croatian Windows a playlist said it had 0 songs. Only what's asked for changes, 2026-12-24.)
      if (app && app.networkManager) { if (window.ytcfg && window.ytcfg.set) window.ytcfg.set('HL', 'en'); return app.networkManager; }
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error('site not ready');
  };

  // Every search is asked signed out: without the account's cookies or its sign-in header, as anyone
  // without an account would ask. Searches made with the account land in its search history, and telnes also
  // searches by itself (a Spotify song's twin here, linking playlists), so whole song names turned up there
  // (2026-12-22). It never goes over to the account by itself: only for a search the person asks to make with
  // it (withAccount, from a button that says so).
  // YouTube refuses signed-out searches for a while when very many come from one connection (several hundred
  // within half an hour, 2026-12-22). telnes then leaves it alone: what it looks up by itself waits.
  // English, whatever language the account has: "243M plays" is read from the answer.
  const SEARCH_LIMIT_MS = 8000, REFUSED_MS = 10 * 60000;
  let refusedAt = -REFUSED_MS;
  const refusal = () => Object.assign(new Error('refused'), { refused: true });
  const askSignedOut = async (path, body, typed) => {
    if (!typed && performance.now() - refusedAt < REFUSED_MS) throw refusal();
    const cfg = (key) => (window.ytcfg && window.ytcfg.get && window.ytcfg.get(key)) || '';
    const client = { clientName: 'WEB_REMIX', clientVersion: cfg('INNERTUBE_CLIENT_VERSION') || '1.20261214.01.00', hl: 'en', ...(cfg('GL') ? { gl: cfg('GL') } : {}) };
    for (let turn = 0; ; turn++) {
      const stop = new AbortController(), timer = setTimeout(() => stop.abort(), SEARCH_LIMIT_MS);
      try {
        const res = await fetch('/youtubei/v1' + path + '?prettyPrint=false', {
          method: 'POST', credentials: 'omit', cache: 'no-store', signal: stop.signal,
          headers: { 'content-type': 'application/json' }, body: JSON.stringify({ context: { client }, ...body }),
        });
        if (res.status === 403 || res.status === 429) { refusedAt = performance.now(); throw refusal(); }
        if (!res.ok) throw new Error('search ' + res.status);
        return await res.json();
      } catch (err) {
        if (turn || err.refused) throw err; // (a line that dropped the first one gets another try)
      } finally { clearTimeout(timer); }
    }
  };
  // (An artist's page read for a search's results too.)
  const isSearch = (q) => q.kind === 'search' || q.kind === 'suggest' || (q.kind === 'more' && q.path === '/search') || (q.kind === 'browse' && q.forSearch === true);
  // YouTube's own word on whether an answer was given to somebody signed in.
  const answeredSignedIn = (res) => ((res && res.responseContext && res.responseContext.serviceTrackingParams) || [])
    .some((s) => (s.params || []).some((p) => p.key === 'logged_in' && p.value === '1'));

  // What YouTube suggests while something is typed: searches, and a few artists and songs.
  const suggestionsOf = (res) => {
    const out = [];
    const walk = (o) => {
      if (!o || typeof o !== 'object') return;
      const s = o.searchSuggestionRenderer;
      if (s) { const t = text(s.suggestion); if (t) out.push(t); return; }
      Object.keys(o).forEach((k) => walk(o[k]));
    };
    walk(res && res.contents);
    return out;
  };

  const fetchData = async (q) => {
    const reply = { type: 'data', reqId: q.reqId };
    try {
      const req = requestFor(q);
      if (!req) throw new Error('bad request');
      const signedOut = isSearch(q) && q.withAccount !== true;
      const res = signedOut ? await askSignedOut(req[0], req[1], q.typed === true) : await (await waitForNetwork()).fetch(req[0], req[1]);
      const shelves = q.kind === 'songs' ? [{ title: '', items: ((res && res.queueDatas) || []).map((d) => panelItem(renderer(d.content))).filter(Boolean), more: '', seeAll: null }]
        : toShelves(res, q.kind === 'home' || q.kind === 'history');
      // (With nothing found YouTube says so, in words. No songs and no words: an answer telnes can't read, as when YouTube
      // changed something, and saying "No results" would be wrong.)
      if (q.kind === 'search' && !shelves.length && !text((findAll(res, 'messageRenderer').find((x) => x && x.text) || {}).text)) throw new Error('unknown answer');
      post({ ...reply, ok: true, editable: hasKey(res, 'musicEditablePlaylistDetailHeaderRenderer'), shelves, header: headerOf(res), listDownload: listDownloadOf(res),
        ...(q.kind === 'suggest' ? { suggestions: suggestionsOf(res) } : {}), ...(signedOut ? { signedIn: answeredSignedIn(res) } : {}) });
    } catch (err) {
      post({ ...reply, ok: false, shelves: [], error: err && err.name, refused: !!(err && err.refused), offline: await cantReachYouTube() });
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

  const findAll = (root, key, out = []) => {
    if (root && typeof root === 'object') for (const k of Object.keys(root)) { if (k === key) out.push(root[k]); findAll(root[k], key, out); }
    return out;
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
      // An album page names its artist above the title, a link of its own.
      artists: linksOf([...((r.straplineTextOne && r.straplineTextOne.runs) || []), ...((r.subtitle && r.subtitle.runs) || [])]).artists,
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
  // What YouTube's own buttons do after changing the queue. Otherwise its radio refill replaces the
  // upcoming songs, and a song just added goes with them.
  const keepQueueEdits = () => queueStore().dispatch({ type: 'SET_IS_RAAR_ENABLED', payload: false });

  // Where an added song goes. One dragged into Up next goes before the song it was let go above (`before`: its place
  // and id then, no id for the end), wherever that one is by now: the answer from YouTube can take seconds.
  function addPlace(q, ids, current) {
    if (!q.before) return q.next ? current + 1 : ids.length;
    const { index, id } = q.before;
    let at = -1;
    ids.forEach((x, i) => { if (id && x === id && i > current && (at < 0 || Math.abs(i - index) < Math.abs(at - index))) at = i; });
    return at < 0 ? ids.length : at;
  }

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
      // A bad line can leave this unanswered for minutes. An answer after the limit is ignored, so
      // pressing again after "could not" never adds the song twice.
      const res = await Promise.race([
        waitForNetwork().then((net) => net.fetch('/music/get_queue', {
          queueContextParams: store.getState().queue.queueContextParams,
          queueInsertPosition: q.next || (q.before && q.before.id) ? 'INSERT_AFTER_CURRENT_VIDEO' : 'INSERT_AT_END',
          ...(q.videoId ? { videoIds: [q.videoId] } : { playlistId: q.playlistId }),
        })),
        new Promise((resolve) => setTimeout(resolve, QUEUE_ADD_LIMIT_MS)),
      ]);
      const added = ((res && res.queueDatas) || []).map((d) => d.content).filter(Boolean);
      if (!added.length) return false;
      // YouTube's server keeps the queue too, and this says which version of it now has the song.
      if (res.queueContextParams) store.dispatch({ type: 'SET_QUEUE_CONTEXT_PARAMS', payload: res.queueContextParams });
      keepQueueEdits();
      const now = queueItems(), current = now.findIndex((it) => { const r = renderer(it); return r && r.selected; });
      store.dispatch({ type: 'ADD_ITEMS', payload: {
        nextQueueItemId: store.getState().queue.nextQueueItemId, index: addPlace(q, now.map((it) => (renderer(it) || {}).videoId), current),
        items: added, shuffleEnabled: false, shouldAssignIds: true,
      } });
      return queueItems().length === now.length + added.length; // (never "added" unless it's really there)
    },
    queueMove: async (q) => {
      if (!atIndex(q) || !Number.isInteger(q.to) || q.to < 0 || q.to >= queueItems().length) return false;
      queueStore().dispatch({ type: 'MOVE_ITEM', payload: { fromIndex: q.index, toIndex: q.to } });
      keepQueueEdits();
      return true;
    },
    queueRemove: async (q) => {
      if (!atIndex(q)) return false;
      // YouTube's own removal, which tells its server too. A song's id in the queue is its number there.
      const before = queueItems().length;
      $('ytmusic-player-queue').queue.removeItem(String(renderer(queueItems()[q.index]).navigationEndpoint.watchEndpoint.index));
      return queueItems().length === before - 1;
    },
  };

  // ---------- changes to the account: only ever from a button the person pressed ----------
  const isId = (s) => typeof s === 'string' && /^[\w-]+$/.test(s);
  const isSetId = (s) => typeof s === 'string' && /^[\w+/=-]+$/.test(s);
  const isIds = (list) => Array.isArray(list) && list.length > 0 && list.length <= 50 && list.every(isId);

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
    // Many songs in one go, in this order (copying a playlist: ui/plcopy.js). One YouTube doesn't take, and none is.
    // (Its "skip" lets a song in twice all the same.)
    addMany: (q) => isId(q.playlistId) && isIds(q.videoIds)
      && ['/browse/edit_playlist', { playlistId: q.playlistId, actions: q.videoIds.map((id) => ({ action: 'ACTION_ADD_VIDEO', addedVideoId: id, dedupeOption: 'DEDUPE_OPTION_SKIP' })) }],
    removeMany: (q) => isId(q.playlistId) && isIds(q.videoIds) && Array.isArray(q.setVideoIds) && q.setVideoIds.length === q.videoIds.length && q.setVideoIds.every(isSetId)
      && ['/browse/edit_playlist', { playlistId: q.playlistId, actions: q.videoIds.map((id, i) => ({ action: 'ACTION_REMOVE_VIDEO', removedVideoId: id, setVideoId: q.setVideoIds[i] })) }],
    // (With its first song, or empty when no song is named.)
    create: (q) => typeof q.title === 'string' && q.title.trim() && (q.videoId === undefined || isId(q.videoId))
      && ['/playlist/create', { title: q.title.trim().slice(0, 150), privacyStatus: 'PRIVATE', ...(q.videoId ? { videoIds: [q.videoId] } : {}) }],
    rename: (q) => isId(q.playlistId) && typeof q.title === 'string' && q.title.trim()
      && ['/browse/edit_playlist', { playlistId: q.playlistId, actions: [{ action: 'ACTION_SET_PLAYLIST_NAME', playlistName: q.title.trim().slice(0, 150) }] }],
    deletePlaylist: (q) => isId(q.playlistId) && ['/playlist/delete', { playlistId: q.playlistId }],
    removeFromLibrary: (q) => isId(q.playlistId) && ['/like/removelike', { target: { playlistId: q.playlistId } }],
    feedback: (q) => typeof q.token === 'string' && /^[\w%=-]+$/.test(q.token) && ['/feedback', { feedbackTokens: [q.token] }],
  };

  const addedIn = (res) => ((res && res.playlistEditResults) || []).map((r) => r && r.playlistEditVideoAddedResultData)
    .filter((d) => d && isId(d.videoId) && isSetId(d.setVideoId)).map((d) => ({ id: d.videoId, setVideoId: d.setVideoId }));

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
      post({ ...reply, ok: !failed, playlists: q.kind === 'options' ? addOptions(res) : undefined,
        playlistId: q.kind === 'create' && res && isId(res.playlistId) ? res.playlistId : undefined,
        // (Each song that got in, and its place's own id. `code`: YouTube's word on why not; without one, nobody knows.)
        ...(q.kind === 'addMany' ? { added: addedIn(res) } : {}), ...(failed ? { code: 400 } : {}) });
    } catch (err) {
      post({ ...reply, ok: false, code: Number(err && ((err.error && err.error.code) || err.status)) || 0 });
    }
  };

  const playEndpoint = (e) => {
    const safe = safeEndpoint(e);
    if (!safe || safe.browseEndpoint) return;
    $('ytmusic-app').dispatchEvent(new CustomEvent('yt-navigate', { bubbles: true, composed: true, detail: { endpoint: safe } }));
  };

  // ---------- loudness in the vocal range, so the lyrics can check which timing fits ----------
  // Only levels leave this function. Nothing is recorded, saved or downloaded.
  const audio = { on: false, ctx: null, analyser: null, source: null, element: null, bins: null, from: 0, to: 0, ts: [], es: [], silent: 0, proved: false };
  // The same levels by frequency for the visualizers, sent only while one is on screen.
  const VIS_BANDS = 32;
  const vis = { fps: 0, at: 0, edges: [] };

  // For the six small bars: each band is filtered out of the sound and measured over all of the time
  // since the last reading, so a short sound counts the same whenever it falls. (The readings above
  // are snapshots, which can miss one.) It's connected only while levels are being sent, and only
  // the six levels leave here.
  const METER_HZ = [40, 69, 144, 360, 1080, 3900, 14000];
  const meter = { input: null, taps: [], samples: null, on: false, at: 0, sums: new Float64Array(6), n: 0 };

  const buildMeter = () => {
    const ctx = audio.ctx;
    // Room for a tenth of a second, whatever rate the sound card runs at: three readings' worth.
    const room = Math.min(32768, Math.pow(2, Math.ceil(Math.log2(ctx.sampleRate * 0.1))));
    meter.input = ctx.createGain();
    meter.input.channelCount = 1; // (one channel: half the work)
    meter.input.channelCountMode = 'explicit';
    meter.taps = METER_HZ.slice(0, 6).map((from, i) => {
      const above = ctx.createBiquadFilter(), below = ctx.createBiquadFilter(), tap = ctx.createAnalyser();
      above.type = 'highpass'; above.frequency.value = from; above.Q.value = -3;
      below.type = 'lowpass'; below.frequency.value = METER_HZ[i + 1]; below.Q.value = -3;
      tap.fftSize = room;
      meter.input.connect(above).connect(below).connect(tap);
      return tap;
    });
    meter.samples = new Float32Array(room);
  };

  const setMeter = (on) => {
    if (on === meter.on || !audio.source) return;
    try {
      if (!meter.input) buildMeter();
      if (on) {
        audio.source.connect(meter.input);
        meter.at = audio.ctx.currentTime;
        meter.sums.fill(0);
        meter.n = 0;
      } else audio.source.disconnect(meter.input);
      meter.on = on;
    } catch (err) { meter.on = false; } // (the bars then use the snapshots, as before)
  };

  // Adds the sound that has played since the last reading.
  const readMeter = () => {
    const now = audio.ctx.currentTime, size = meter.samples.length;
    const fresh = Math.min(size, Math.round((now - meter.at) * audio.ctx.sampleRate));
    meter.at = now;
    if (fresh <= 0) return;
    for (let i = 0; i < 6; i++) {
      meter.taps[i].getFloatTimeDomainData(meter.samples);
      let sum = 0;
      for (let k = size - fresh; k < size; k++) sum += meter.samples[k] * meter.samples[k];
      meter.sums[i] += sum;
    }
    meter.n += fresh;
  };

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
      audio.source = audio.ctx.createMediaElementSource(v);
      audio.source.connect(audio.analyser);
      if (listen.node) audio.source.connect(listen.node);
      audio.element = v;
      meter.on = false;
      setMeter(vis.fps > 0);
      audio.proved = false;
      audio.silent = 0;
    }
    audio.ctx.resume();
    return true;
  };

  // ---------- the song's sound for the AI word timing, only when asked ----------
  // When the app is asked to time a song's words by AI (the lyrics' menu, or its setting), or to write
  // them down (a song with no lyrics), the sound of that one song goes to the app as it plays, three
  // seconds at a time, with where in the song it is. The app keeps it in memory only, for that song
  // only: the sound goes once the AI has heard it, and what the AI heard in it (the vocals) is kept a
  // while, so asking again needn't play the song again (until another song is heard, or 15 minutes).
  // It's never saved or sent on. Nothing is downloaded: it's the sound already playing
  // here, taken before the equalizer. It stops for an ad, a pause or another song; a seek starts a new
  // stretch. Otherwise nothing of the sound leaves this page but the levels above.
  const listen = { id: '', node: null, chunks: [], n: 0, from: -1, next: -1 };
  const LISTEN_SEND_S = 3;
  const adOn = () => { const m = document.querySelector('#movie_player'); return !!(m && m.classList.contains('ad-showing')); };

  const flushListen = () => {
    if (listen.n && listen.from >= 0 && listen.id) {
      const pcm = new Int16Array(listen.n * 2);
      let o = 0;
      for (const c of listen.chunks) { pcm.set(c, o); o += c.length; }
      const bytes = new Uint8Array(pcm.buffer);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      post({ type: 'aiAudio', id: listen.id, at: Math.round(listen.from * 1000) / 1000, rate: audio.ctx.sampleRate, data: btoa(bin) });
    }
    listen.chunks = []; listen.n = 0; listen.from = -1;
  };

  const onListen = (ev) => {
    const p = player(), v = audio.element, buf = ev.inputBuffer, size = buf.length, rate = audio.ctx.sampleRate;
    const id = p && p.getVideoData ? p.getVideoData().video_id || '' : '';
    if (!v || v.paused || v.seeking || id !== listen.id || adOn()) { flushListen(); listen.next = -1; return; }
    const start = songTime(p, v) - size / rate; // (what's here has just played)
    if (listen.next >= 0 && Math.abs(start - listen.next) > 0.25) flushListen(); // a seek, or a stall
    if (listen.from < 0) listen.from = Math.max(0, start);
    const l = buf.getChannelData(0), r = buf.numberOfChannels > 1 ? buf.getChannelData(1) : l;
    const c = new Int16Array(size * 2);
    const even = v.volume > 0 ? 32767 / v.volume : 32767; // (the song as it is, whatever the volume)
    for (let i = 0; i < size; i++) {
      c[2 * i] = Math.max(-32767, Math.min(32767, l[i] * even));
      c[2 * i + 1] = Math.max(-32767, Math.min(32767, r[i] * even));
    }
    listen.chunks.push(c); listen.n += size; listen.next = start + size / rate;
    // (The next piece goes on from where this one ends: the player's clock wobbles a little, and
    // re-reading it for every piece would leave small gaps between them.)
    if (listen.n >= LISTEN_SEND_S * rate) { flushListen(); listen.from = listen.next; }
  };

  // Listens to this video's song (its id), or stops ('').
  const setListen = (id) => {
    id = typeof id === 'string' && /^[\w-]{6,20}$/.test(id) ? id : '';
    if (id === listen.id && (listen.node || !id)) return;
    if (listen.node) {
      flushListen();
      listen.node.onaudioprocess = null;
      try { audio.source.disconnect(listen.node); } catch (err) { /* (already apart) */ }
      listen.node.disconnect();
      listen.node = null;
    }
    listen.id = id; listen.next = -1;
    if (!id) return;
    if (!connectAudio()) { listen.id = ''; post({ type: 'aiListen', ok: false }); return; }
    const node = audio.ctx.createScriptProcessor(4096, 2, 2);
    node.onaudioprocess = onListen;
    audio.source.connect(node);
    node.connect(audio.ctx.destination); // (it passes no sound on: connected only so it runs)
    listen.node = node;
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
      b.push(Math.round(sum / (to - from) * volume.evenOut * 100000));
    }
    if (!meter.on || !meter.n) { post({ type: 'vis', b }); return; }
    const s = Array.from(meter.sums, (sum) => Math.round(Math.sqrt(sum / meter.n) * volume.evenOut * 100000));
    meter.sums.fill(0);
    meter.n = 0;
    post({ type: 'vis', b, s });
  };

  setInterval(() => {
    const v = audio.element;
    if ((!audio.on && !vis.fps && !eqActive()) || !v || v.paused || audio.ctx.state !== 'running') return;
    audio.analyser.getFloatFrequencyData(audio.bins);
    let e = 0;
    for (let i = audio.from; i <= audio.to; i++) e += Math.pow(10, audio.bins[i] / 20);
    e *= volume.evenOut;
    // Sound has passed through, so the connection is fine: a song's own long silence means nothing.
    if (e >= 0.00001) audio.proved = true;
    // Complete silence from the start, for this long, means the connection cut the sound: undo it for good.
    // (Turned down to nothing, it's silent anyway.)
    else if (!audio.proved && v.volume > 0 && ++audio.silent >= 625) {
      localStorage.setItem('telnes.noAudioLevels', '1');
      post({ type: 'audioOff' });
      location.reload();
      return;
    }
    if (vis.fps && meter.on) readMeter();
    if (vis.fps) sendVisLevels();
    if (!audio.on) return;
    audio.ts.push(Math.round(songTime(player(), v) * 1000) / 1000);
    audio.es.push(Math.round(e * 100000) / 100000);
    if (audio.ts.length < 25) return;
    post({ type: 'audio', t: audio.ts, e: audio.es });
    audio.ts = []; audio.es = [];
  }, 33);

  // The volume (volume.js), with the page's own slider. The page can set its number by itself (its last
  // one, as it starts), so only a change made with the mouse or keyboard there is the person's.
  let handAt = -Infinity;
  for (const what of ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'keydown']) {
    window.addEventListener(what, (e) => { if (e.isTrusted && (what !== 'pointermove' || e.buttons)) handAt = Date.now(); }, { capture: true, passive: true });
  }
  const volume = telnesVolume({
    now: () => Date.now(),
    settle: 600,
    setGain: (g) => {
      const v = video();
      if (!v) return;
      if (!v.telnesVolume) { v.telnesVolume = true; for (const what of ['volumechange', 'play']) v.addEventListener(what, () => volume.apply()); }
      if (Math.abs(v.volume - g) > 0.0002) v.volume = g;
    },
    page: () => { const p = player(); return p && p.getVolume && p.setVolume ? (p.isMuted && p.isMuted() ? 0 : p.getVolume()) : null; },
    setPage: (v) => { const p = player(); if (v > 0 && p.isMuted && p.isMuted() && p.unMute) p.unMute(); p.setVolume(Math.round(v)); },
    moved: (v) => post({ type: 'volume', value: v }),
    byHand: () => Date.now() - handAt < 2000,
  });
  setInterval(() => volume.tick(), 100);

  // The sleep timer (sleeper.js).
  const sleeper = telnesSleeper({
    now: () => Date.now(),
    playing: () => { const v = video(); return !!(v && !v.paused); },
    key: () => { const p = player(); return p && p.getVideoData ? p.getVideoData().video_id || '' : ''; },
    pos: () => songTime(player(), video()),
    dur: () => { const p = player(); return songLength(p, video(), p && p.getVideoData ? p.getVideoData().video_id || '' : ''); },
    volume: () => volume.level,
    setVolume: (v) => volume.fade(volume.level > 0 ? v / volume.level : 1),
    pause: () => { const p = player(); if (p && p.pauseVideo) p.pauseVideo(); },
    remember: () => {},
    remembered: () => null,
  });
  setInterval(() => sleeper.tick(), 100);
  const ASKED = ['toggle', 'play', 'next', 'prev', 'seek', 'jump', 'jumpAuto', 'resume'];

  const still = telnesStill(document);
  const commands = {
    shown: (c) => still.shown(c.value === 1),
    sleep: (c) => sleeper.set(c.id, c.value),
    audio: (c) => { audio.on = !!c.value && connectAudio(); },
    vis: (c) => { vis.fps = c.value > 0 && connectAudio() ? c.value : 0; setMeter(vis.fps > 0); },
    eq: (c) => setEq(c.id),
    aiListen: (c) => setListen(c.id),
    fetch: (c) => fetchData(JSON.parse(c.id)),
    act: (c) => runAction(JSON.parse(c.id)),
    play: (c) => playEndpoint(JSON.parse(c.id)),
    toggle: () => { const p = player(), v = video(); if (v && v.paused) p.playVideo(); else p.pauseVideo(); },
    // (When a song starts on Spotify's page.)
    pause: () => { const v = video(); if (v && !v.paused) player().pauseVideo(); },
    next: () => player().nextVideo(),
    prev: () => player().previousVideo(),
    seek: (c) => player().seekTo(c.value, true),
    // (Plays on if paused: the AI listening again to the lines marked, which it moves the song to.)
    resume: () => { const v = video(); if (v && v.paused) player().playVideo(); },
    volume: (c) => volume.set(c.value),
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
    if (ASKED.includes(c.cmd)) sleeper.asked();
    if (c.cmd === 'volume') sleeper.userVolume(c.value);
    try { run(c); } catch (err) { post({ type: 'error', cmd: c.cmd, name: err.name }); }
    sendState();
  });

  // Songs, not their music videos. Once anything plays a song's video (a video in search results, one the
  // queue brings), YouTube Music switches to "Video" and plays every later song that has a video as its
  // video, until it closes (Let It Happen from its album, 2026-12-03). telnes shows no video, so whenever
  // the song playing also has a plain song version, its Song button is pressed (once per song: a person
  // pressing Video on the page itself isn't overruled again). Songs that are only videos play as they are.
  let songAsked = '';
  const preferSong = () => {
    const t = $('ytmusic-av-toggle'), p = player();
    if (!t || t.getAttribute('is-video-playback-mode-selected') !== 'true' || !t.hasAttribute('audio-only-playback-available')) return;
    const id = p && p.getVideoData ? p.getVideoData().video_id || '' : '';
    const song = t.querySelector('button.song-button');
    if (!id || id === songAsked || !song) return;
    songAsked = id;
    song.click();
  };
  // YouTube's own pop-ups over the page: "Are you still there?" (it pauses the song) and offers of
  // Premium. Nobody sees the page, so they sat there: the song stayed paused and the page half stopped
  // answering, and searching on it by hand did nothing (2026-12-12). They're answered by themselves:
  // "Yes" to still being there (and the song goes on), "No thanks" to an offer. telnes itself opens no
  // dialog on the page (everything goes through YouTube's own requests), so only these are touched.
  const STILL_THERE = 'ytmusic-you-there-renderer, yt-confirm-dialog-renderer.ytmusic-you-there-renderer';
  const OFFERS = 'ytmusic-mealbar-promo-renderer, yt-mealbar-promo-renderer, ytmusic-upsell-dialog-renderer, yt-upsell-dialog-renderer, ytmusic-premium-upsell-renderer, ytmusic-statement-banner-renderer';
  const NO_THANKS = /^(no,? thanks|no thanks|not now|dismiss|close|skip|maybe later|nein,? danke|nicht jetzt|schlie(ß|ss)en|später|ne,? hvala|ne sada|zatvori)$/i;
  const YES = /^(yes|continue|keep (listening|watching)|ja|weiter|da|nastavi)$/i;
  const shown = (e) => !!e && e.isConnected && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const buttonsIn = (root) => [...root.querySelectorAll('button, tp-yt-paper-button, a[role=button], yt-button-shape button')].filter(shown);
  const labelOf = (b) => [b.textContent || '', b.getAttribute('aria-label') || ''].map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const answerPopups = () => {
    let did = '';
    // Still there: its button says yes; then the song plays on if it was stopped by it.
    for (const r of document.querySelectorAll(STILL_THERE)) {
      if (!shown(r)) continue;
      const box = r.closest('tp-yt-paper-dialog') || r;
      const b = buttonsIn(box).find((x) => labelOf(x).some((t) => YES.test(t))) || buttonsIn(box)[0];
      if (b) { b.click(); did = 'stillThere'; }
      const v = video(), p = player();
      if (v && v.paused && p && p.playVideo && !sleeper.slept) setTimeout(() => { const w = video(); if (w && w.paused) p.playVideo(); }, 400);
    }
    // Offers of Premium: in the bar at the bottom or in a dialog.
    const offers = [...document.querySelectorAll(OFFERS)].filter(shown);
    for (const d of document.querySelectorAll('tp-yt-paper-dialog')) {
      if (!shown(d) || d.querySelector(STILL_THERE) || offers.some((o) => d.contains(o))) continue;
      if (/premium/i.test(d.textContent || '') && buttonsIn(d).some((x) => labelOf(x).some((t) => NO_THANKS.test(t)))) offers.push(d);
    }
    for (const o of offers) {
      const box = o.closest('tp-yt-paper-dialog') || o;
      const b = buttonsIn(box).find((x) => labelOf(x).some((t) => NO_THANKS.test(t))) || box.querySelector('#dismiss-button button, #dismiss-button, [aria-label="Close"]');
      if (b) b.click();
      else if (box.tagName === 'TP-YT-PAPER-DIALOG' && typeof box.close === 'function') box.close();
      else box.remove();
      did = did || 'offer';
    }
    // A dark layer left over the page with no dialog under it blocks every click on it.
    if (did || ![...document.querySelectorAll('tp-yt-paper-dialog')].some(shown)) {
      for (const bd of document.querySelectorAll('tp-yt-iron-overlay-backdrop.opened')) if (![...document.querySelectorAll('tp-yt-paper-dialog')].some(shown)) bd.remove();
    }
  };
  setInterval(answerPopups, 1500);
  setInterval(preferSong, 1000);
  setInterval(sendState, 500);
  setInterval(sendQueue, 1500);
  setInterval(sendDownloads, 1500);
})();
