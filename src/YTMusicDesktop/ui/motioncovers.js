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

  const keyOf = (a) => a.artist + '\n' + a.album;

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
  function answer(m) {
    const key = m.artist + '\n' + m.album;
    const url = typeof m.url === 'string' && /^https:\/\/mvod\.itunes\.apple\.com\//.test(m.url) ? m.url : '';
    if (m.unknown) {
      setTimeout(() => pictures.forEach((img) => {
        if (img.isConnected && img.motionWant === key && !img.motion) show(img, img.motionAsk);
      }), AGAIN_MS);
    } else answers.set(key, url);
    (waiting.get(key) || []).forEach((then) => then(url));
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

  function attach(img, url, a) {
    if (img.motion && img.motion.dataset.url === url) return;
    clear(img);
    const video = document.createElement('video');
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
      clear(img);
      answers.set(keyOf(a), '');
      send('motionCoverFailed', 0, JSON.stringify(a));
    });
    video.watch = new MutationObserver(() => mirror(img, video));
    video.watch.observe(img, { attributes: true, attributeFilter: ['class', 'hidden'] });
    img.motion = video;
    shown.add(img);
    img.after(video);
    video.src = url;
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
    clear(img);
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
    show, answer,
    setOn(v) {
      on = !!v;
      if (!on) [...shown].forEach(clear);
      else pictures.forEach((img) => img.isConnected && show(img, img.motionAsk));
    },
    setLight(v) { light = !!v; playAll(); },
  };
})();
