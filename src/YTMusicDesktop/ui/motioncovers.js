'use strict';

// Animated covers: the moving picture an album has on Apple Music, played over its still cover.
// The app finds it (MotionCovers.cs) and only its address comes here; the video is played, never saved.
// It plays only while it can be seen, the window is up and no game is running; with reduced motion
// asked for, or the setting off, the still cover stays. Anything that goes wrong leaves the still.
const MotionCovers = (() => {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const answers = new Map(); // album → address ('' none)
  const waiting = new Map(); // album → callbacks waiting for its answer
  const shown = new Set(); // the pictures with a video over them
  const pictures = new Set(); // every picture asked about (a handful), to show again when turned back on
  let on = true, light = false;

  // The song playing (one song, no count) is asked by song as well: on an album without one, the app
  // looks for its song's first album's (MotionCovers.cs), which differs from song to song.
  const songOf = (a) => (a.songs && a.songs.length === 1 && !a.count ? String(a.songs[0]) : '');
  const keyOf = (a) => a.artist + '\n' + a.album + (songOf(a) ? '\n' + songOf(a) : '');
  const albumPart = (key) => key.split('\n').slice(0, 2).join('\n');

  function ask(a, then) {
    const key = keyOf(a);
    if (answers.has(key)) { then(answers.get(key)); return; }
    if (waiting.has(key)) { waiting.get(key).push(then); return; }
    waiting.set(key, [then]);
    send('motionCover', 0, JSON.stringify(a));
  }

  // When Apple couldn't be asked (it said to slow down, or didn't answer), nothing is remembered and the
  // pictures still wanting that album ask again after a while. (Remembering it as "none" kept Plastic
  // Beach's moving cover away until telnes restarted, 2026-12-04.)
  const AGAIN_MS = 2 * 60 * 1000;
  const failedOnce = new Set(); // albums whose video failed to load once (see attach)
  function answer(m) {
    const key = m.artist + '\n' + m.album + (m.song ? '\n' + m.song : '');
    const url = typeof m.url === 'string' && /^https:\/\/mvod\.itunes\.apple\.com\//.test(m.url) ? m.url : '';
    if (m.unknown) {
      setTimeout(() => pictures.forEach((img) => {
        if (img.isConnected && img.motionWant === key && !img.motion) show(img, img.motionAsk);
      }), AGAIN_MS);
    } else answers.set(key, url);
    (waiting.get(key) || []).forEach((then) => then(url, !!m.unknown));
    waiting.delete(key);
  }

  // Plays while on screen; a picture in a screen not showing isn't. Until the video starts the still
  // is what shows, and after, the video: either one being in view counts.
  const seen = new IntersectionObserver((entries) => entries.forEach((e) => {
    const video = e.target.tagName === 'VIDEO' ? e.target : e.target.motion;
    if (!video) return;
    video[e.target === video ? 'videoIn' : 'stillIn'] = e.isIntersecting;
    play(video);
  }));

  function play(video) {
    if (!video.isConnected) return;
    const go = on && (video.videoIn || video.stillIn) && !document.hidden && !light && !calm.matches;
    if (go && video.paused) video.play().catch(() => {});
    else if (!go && !video.paused) video.pause();
  }
  const playAll = () => shown.forEach((img) => img.motion && play(img.motion));

  // The video wears the picture's own classes (its size, place and sync outline), and hides with it.
  const mirror = (img, video) => {
    video.className = img.className.replace(/\bmotionunder\b/, '') + ' motioncover' + (video.started ? '' : ' motionwait');
    video.hidden = img.hidden;
  };

  function clear(img) {
    const video = img.motion;
    img.motion = null;
    img.classList.remove('motionunder');
    shown.delete(img);
    if (!video) return;
    seen.unobserve(video);
    seen.unobserve(img);
    if (video.watch) video.watch.disconnect();
    video.removeAttribute('src');
    video.load();
    video.remove();
  }

  // Some albums' "animated" covers are a still, softer than YouTube's picture, that jumps a little every
  // few seconds (Tomahawk Technique, 2026-12-04): that reads as the cover flickering. The first time one
  // plays its frames are compared, tiny ones; a clip that hardly moves but then jumps is dropped for the
  // still, and the app remembers the album has none. Real animations move all along, cuts or not.
  // A still: nine frames in ten hardly change (STILL_P90; Tomahawk 0.39, real animations 1.5 to 5),
  // and a jump is one frame alone, the next calm again. A real cut or real motion isn't that: THINK
  // LATER cuts once in an animation that moves all along, and THE E.N.D. starts calm, then moves fast
  // for frames on end; both were dropped as stills by the first check (2026-12-04).
  const CHECK_SIZE = 24, JUMP = 5, JUMP_TIMES = 12, CHECK_AFTER = 30, STILL_P90 = 1;
  function stillJump(change, changes) {
    if (changes.length < CHECK_AFTER || change <= JUMP) return false;
    const s = [...changes].sort((x, y) => x - y);
    return s[Math.floor(s.length * 0.9)] < STILL_P90 && change > JUMP_TIMES * Math.max(s[s.length >> 1], 0.05);
  }
  // The same over a whole list of changes: the frame where a still's jump is known, or -1. (For checks.)
  function flickerAt(list) {
    const changes = [];
    let jump = false;
    for (let i = 0; i < list.length; i++) {
      if (jump) { if (list[i] <= JUMP) return i; jump = false; }
      if (stillJump(list[i], changes)) jump = true;
      changes.push(list[i]);
    }
    return -1;
  }
  function check(video, img, a) {
    if (!video.requestVideoFrameCallback || !video.crossOrigin) return;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = CHECK_SIZE;
    const g = canvas.getContext('2d', { willReadFrequently: true });
    const changes = [];
    let prev = null, last = -1, jump = false;
    const frame = (now, meta) => {
      if (img.motion !== video) return;
      let d;
      try { g.drawImage(video, 0, 0, CHECK_SIZE, CHECK_SIZE); d = g.getImageData(0, 0, CHECK_SIZE, CHECK_SIZE).data; } catch { return; }
      const looped = meta.mediaTime < last;
      if (prev) {
        let diff = 0;
        for (let i = 0; i < d.length; i += 4) diff += Math.abs(d[i] - prev[i]) + Math.abs(d[i + 1] - prev[i + 1]) + Math.abs(d[i + 2] - prev[i + 2]);
        const change = diff / (d.length / 4) / 3;
        if (jump) { if (change <= JUMP) { drop(keyOf(a), a); return; } jump = false; }
        if (stillJump(change, changes)) jump = true;
        changes.push(change);
      }
      prev = d; last = meta.mediaTime;
      if (!looped) video.requestVideoFrameCallback(frame); // once round is enough
    };
    video.requestVideoFrameCallback(frame);
  }
  function drop(key, a) {
    answers.set(key, '');
    [...shown].forEach((img) => { if (img.motionKey === key) clear(img); });
    send('motionCoverStill', 0, JSON.stringify(a));
  }

  function attach(img, url, a) {
    if (img.motion && img.motion.dataset.url === url) return;
    clear(img);
    const video = document.createElement('video');
    // Apple's videos allow it, and the frames can then be compared (above). If one ever doesn't, it plays
    // without (see the error below).
    if (img.motionPlain !== url) video.crossOrigin = 'anonymous';
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.disablePictureInPicture = true;
    video.preload = 'auto';
    video.setAttribute('aria-hidden', 'true');
    video.dataset.url = url;
    video.started = false;
    mirror(img, video);
    video.addEventListener('playing', () => {
      if (video.started || img.motion !== video) return;
      video.started = true;
      img.classList.add('motionunder');
      mirror(img, video);
    });
    video.addEventListener('error', () => {
      if (img.motion !== video) return;
      if (video.crossOrigin) { img.motionPlain = url; clear(img); attach(img, url, a); return; }
      clear(img);
      send('motionCoverFailed', 0, JSON.stringify(a));
      // A video that didn't load once (the network, Apple's server) is tried once more after a while,
      // found anew; a second failure leaves the still until telnes starts again. (Remembered as none at
      // once, a cover that had played stayed away for the rest of the day, 2026-12-05.)
      const key = keyOf(a);
      if (failedOnce.has(key)) { answers.set(key, ''); return; }
      failedOnce.add(key);
      answers.delete(key);
      setTimeout(() => { if (img.isConnected && img.motionWant === key && !img.motion) show(img, img.motionAsk); }, AGAIN_MS);
    });
    video.watch = new MutationObserver(() => mirror(img, video));
    video.watch.observe(img, { attributes: true, attributeFilter: ['class', 'hidden'] });
    img.motion = video;
    shown.add(img);
    img.after(video);
    video.src = url;
    check(video, img, a);
    seen.observe(video);
    seen.observe(img);
  }

  /** Shows this album's animated cover over the picture, if it has one; null takes it away. */
  function show(img, a) {
    const key = a && a.artist && a.album ? keyOf(a) : '';
    img.motionWant = key;
    img.motionAsk = a;
    pictures.add(img);
    if (!key || !on) { clear(img); return; }
    if (img.motion && img.motionKey === key) return;
    // The next song of the same album keeps the video while it's asked (the same, mostly: no restart).
    if (!img.motionKey || albumPart(img.motionKey) !== albumPart(key)) clear(img);
    ask(a, (url) => {
      if (img.motionWant !== key || !on) return;
      if (!url) { clear(img); return; }
      img.motionKey = key;
      attach(img, url, a);
    });
  }

  document.addEventListener('visibilitychange', playAll);
  calm.addEventListener('change', playAll);

  return {
    show, answer, flickerAt,
    /** Has the song's album an animated cover: true / false, or null when Apple couldn't be asked. */
    has(a) {
      return new Promise((resolve) => {
        const t = setTimeout(() => resolve(null), 20000);
        ask(a, (url, unknown) => { clearTimeout(t); resolve(unknown ? null : !!url); });
      });
    },
    setOn(v) {
      on = !!v;
      if (!on) [...shown].forEach(clear);
      else pictures.forEach((img) => img.isConnected && show(img, img.motionAsk));
    },
    setLight(v) { light = !!v; playAll(); },
  };
})();
