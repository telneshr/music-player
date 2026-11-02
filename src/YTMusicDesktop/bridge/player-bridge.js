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

  const queueItems = () => {
    const q = $('ytmusic-player-queue');
    const s = q && q.queue && q.queue.store;
    if (!s) return [];
    return (s.store || s).getState().queue.items || [];
  };

  const lastThumb = (t) => {
    const list = (t && t.thumbnails) || [];
    return list.length ? list[list.length - 1].url : '';
  };

  const signedOut = () => {
    const cfg = window.ytcfg && window.ytcfg.get && window.ytcfg.get('LOGGED_IN');
    return cfg === false || !!$('.sign-in-link');
  };

  const sendState = () => {
    const p = player(), v = video(), m = navigator.mediaSession.metadata;
    const art = (m && m.artwork) || [];
    const like = $('ytmusic-player-bar ytmusic-like-button-renderer');
    post({
      type: 'state',
      signedIn: !signedOut(),
      title: m ? m.title : '', artist: m ? m.artist : '', album: m ? m.album : '',
      art: art.length ? art[art.length - 1].src : '',
      pos: v ? v.currentTime : 0, dur: v && isFinite(v.duration) ? v.duration : 0,
      playing: !!(v && !v.paused),
      playerState: p && p.getPlayerState ? p.getPlayerState() : null,
      mediaReady: v ? v.readyState : null,
      mediaError: v && v.error ? v.error.code : null,
      volume: p && p.getVolume ? p.getVolume() : 100,
      liked: !!(like && like.getAttribute('like-status') === 'LIKE'),
    });
  };

  let lastQueue = '';
  const sendQueue = () => {
    const items = queueItems().map((it, index) => {
      const r = renderer(it);
      return r && {
        index, id: r.videoId || '', title: text(r.title), artist: text(r.shortBylineText),
        time: text(r.lengthText), art: lastThumb(r.thumbnail), selected: !!r.selected,
      };
    }).filter(Boolean);
    const s = JSON.stringify(items);
    if (s === lastQueue) return;
    lastQueue = s;
    post({ type: 'queue', items });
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

  const commands = {
    toggle: () => { const p = player(), v = video(); if (v && v.paused) p.playVideo(); else p.pauseVideo(); },
    next: () => player().nextVideo(),
    prev: () => player().previousVideo(),
    seek: (c) => player().seekTo(c.value, true),
    volume: (c) => player().setVolume(c.value),
    jump: (c) => jump(c.value, c.id),
    like: () => {
      const b = $('ytmusic-player-bar ytmusic-like-button-renderer #button-shape-like button');
      if (b) b.click();
    },
  };

  window.chrome.webview.addEventListener('message', (e) => {
    const c = e.data, run = c && commands[c.cmd];
    if (!run) return;
    try { run(c); } catch (err) { post({ type: 'error', cmd: c.cmd, name: err.name }); }
    sendState();
  });

  setInterval(sendState, 500);
  setInterval(sendQueue, 1500);
})();
