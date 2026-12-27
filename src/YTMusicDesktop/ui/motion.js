/* The app's movement that needs more than a style: screens, lists and covers arriving, rows changing places.
   Everything is short and follows something that just happened (a click, a new song, a picture landing);
   nothing moves by itself, nothing bounces, and nothing has to be waited for: what a click does is done at
   once, and only how it looks catches up. Only "transform" (translate, scale) and "opacity" are moved.
   The same few durations and the curve are in motion.css.
   One gate for all of it (`calm`): Settings > Appearance > Animations, Windows' own "Animation effects",
   lighter drawing during a game, and telnes hidden or minimized. The lyrics, the visualizers, the seek bar
   and the animated covers have their own. */
const Motion = (() => {
  const wish = matchMedia('(prefers-reduced-motion: reduce)');
  const EASE = 'cubic-bezier(.22, .8, .24, 1)';
  const QUICK = 140, SOFT = 200, PAGE = 240, COVER = 320; // ms: a small answer; menus and rows; a screen; a cover
  const RISE = [{ opacity: 0, translate: '0 8px' }, { opacity: 1, translate: '0 0' }];
  const ROW_RISE = [{ opacity: 0, translate: '0 6px' }, { opacity: 1, translate: '0 0' }];
  const FADE = [{ opacity: 0 }, { opacity: 1 }];
  const MOST_RISING = 10, ROW_DELAY = 16; // per list: the rest are below the fold anyway
  const FURTHEST = 170; // px: a row that moves further than about three rows fades in where it belongs

  // ---------- the gate ----------
  let on = true, light = false;
  const running = new Set();
  const off = () => wish.matches || !on || light;
  const calm = { get matches() { return off() || document.hidden; } }; // (asked like a media query, always as it is now)
  function gate() {
    const root = document.documentElement, back = root.classList.contains('nomotion') && !off();
    root.classList.toggle('nomotion', off()); // (motion.css: the style sheets' own movement)
    // (On again, as after a game: what came in long ago would come in once more, the whole window first.)
    if (back) document.getAnimations().forEach((a) => { if (a.animationName && a.effect.getComputedTiming().iterations !== Infinity) a.finish(); });
    if (calm.matches) { [...running].forEach((a) => a.end()); stopCovers(); stopFlight?.(); }
  }
  wish.addEventListener('change', gate);
  document.addEventListener('visibilitychange', gate);

  // `after` runs once, when the movement is over, was cut short, or didn't happen at all.
  // (Something with a Spotify cover in it moves, but isn't faded: those covers are never dimmed. Whole screens
  // are the one exception, `screen` and `connect`.)
  function play(el, frames, options, after, whole) {
    if (el && !whole && !calm.matches && holdsSpotifys(el)) frames = withoutFade(frames);
    if (!el || calm.matches || !frames) { if (after) after(); return null; }
    const a = el.animate(frames, { easing: EASE, ...options });
    const done = () => { if (running.delete(a) && after) after(); };
    running.add(a);
    a.onfinish = a.oncancel = done;
    a.end = () => { done(); a.cancel(); };
    return a;
  }
  const isSpotifys = (src) => typeof CrateModel !== 'undefined' && CrateModel.spotifyArt(src); // (the one place that knows: crate.js)
  const holdsSpotifys = (el) => [...el.getElementsByTagName('img')].some((img) => !img.hidden && isSpotifys(img.src));
  function withoutFade(frames) {
    const left = frames.map(({ opacity, ...rest }) => rest);
    return left.some((f) => Object.keys(f).some((k) => k !== 'offset')) ? left : null;
  }
  const fade = (el, duration = SOFT) => play(el, FADE, { duration, easing: 'ease' });
  // The whole window, drawn again after going full screen or back (a whole screen: see `play`).
  const wake = (el) => play(el, FADE, { duration: PAGE, easing: 'ease' }, null, true);
  // The same place with something else in it (a filter, another period): not from nothing, or the page would blink.
  const refresh = (el) => play(el, [{ opacity: .4 }, { opacity: 1 }], { duration: SOFT, easing: 'ease' });

  // ---------- screens ----------
  const LATE = 700; // ms: how long a cover that landed waits for the page's own picture
  let stopFlight, entrance, landingOn, landed = false;
  function enter(a) { entrance = a; }
  function screen(el) {
    stopFlight?.();
    stopCovers();
    entrance?.end();
    enter(play(el, RISE, { duration: PAGE }, null, true));
  }
  // The same screen with something else on it: no cover lands there any more.
  const settle = () => { stopFlight?.(); };
  const arriving = () => !!entrance && running.has(entrance);

  // In sight, with nothing over its middle.
  function inSight(img) {
    const r = img && img.getBoundingClientRect();
    return !!r && r.width > 0 && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === img;
  }

  // Capture before the old screen disappears. Skip clipped cards and unloaded art.
  function snapshot(img) {
    if (calm.matches || !img?.naturalWidth || !inSight(img)) return;
    return { rect: img.getBoundingClientRect(), src: img.currentSrc, item: img.coverItem, bar: !!img.closest('.rail') };
  }

  // The cover on what was just pressed, wherever that was: a tile, a row, the left bar, the button beside a cover.
  // Only while that press is being answered, and whoever asks checks that it's the picture they open.
  let pressed = null;
  document.addEventListener('click', (e) => { pressed = e.target; setTimeout(() => { pressed = null; }); }, true);
  function pressedCover() {
    for (let el = pressed, up = 0; el && el.querySelector && up < 5; el = el.parentElement, up++) {
      const img = el.matches('img') ? el : el.querySelector('img');
      if (img) return snapshot(img);
    }
  }
  // The same picture (`from.same`) on the screen that's back: the one nearest to where it was pressed.
  function findCover(root, from) {
    const near = from.rect, far = (img) => { const r = img.getBoundingClientRect(); return Math.hypot(r.x - near.x, r.y - near.y); };
    return [...root.querySelectorAll('img')].filter((img) => from.same(img) && inSight(img)).sort((a, b) => far(a) - far(b))[0];
  }

  // A copy of a cover, over the page and out of the mouse's way.
  function copyOf(src, target, r, zIndex) {
    const copy = new Image(), look = getComputedStyle(target);
    copy.alt = '';
    copy.src = src;
    Object.assign(copy.style, {
      position: 'fixed', pointerEvents: 'none', zIndex, objectFit: look.objectFit, // (a Spotify cover stays whole)
      left: r.x + 'px', top: r.y + 'px', width: r.width + 'px', height: r.height + 'px',
      borderRadius: look.borderRadius, transformOrigin: 'top left',
    });
    return copy;
  }

  function connect(from, target) {
    stopFlight?.(); // (one at a time: the page can change again while a cover is on its way to it)
    if (!from || !target || calm.matches || !target.offsetWidth) return;
    // Keep the destination stationary while the rest of the screen fades in. (The left bar stands still anyway.)
    const view = target.closest('.view');
    if (view) {
      entrance?.end();
      enter(play(view, FADE, { duration: PAGE, easing: 'ease' }, null, true));
    }
    const r = target.getBoundingClientRect(), start = from.rect;
    if (document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) !== target) return;
    const copy = copyOf(from.src, target, r, '100');
    document.body.append(copy);
    // (The page's own cover shows only when the copy has landed on it: these two go by the clock, not by the curve.)
    landingOn = target;
    const landing = { duration: COVER, easing: 'linear' };
    const revealArt = play(target, [{ opacity: 0 }, { opacity: 0, offset: .8 }, { opacity: 1, offset: .86 }, { opacity: 1 }], landing);
    const flight = play(copy, [
      { transform: `translate(${start.x - r.x}px, ${start.y - r.y}px) scale(${start.width / r.width}, ${start.height / r.height})` },
      { transform: 'none' }
    ], { duration: COVER }, () => { if (stopFlight === stop) land(); });
    let gone = null, late = 0;
    const stop = () => {
      stopFlight = landingOn = null;
      landed = false;
      clearTimeout(late);
      [flight, revealArt, gone].forEach((a) => a?.end());
      copy.remove();
    };
    // (The larger picture may still be on its way: the small one stands in for it, not for long.)
    const leave = () => { if (stopFlight === stop && !gone) gone = play(copy, [{ opacity: 1 }, { opacity: 0 }], { duration: 60, easing: 'linear' }, stop); };
    const land = () => {
      if (calm.matches) { stop(); return; }
      if (target.complete) { leave(); return; }
      landed = true; // (the page scrolled, or anything else shown: it goes at once)
      target.addEventListener('load', leave, { once: true });
      late = setTimeout(leave, LATE);
    };
    stopFlight = stop;
  }

  // ---------- the left bar ----------
  // What marks the page shown glides from the button it was on to the new one. `lit` is asked before the change.
  // (A copy glides, over the whole bar: the bar's list of playlists would cut it off at its edge.)
  const GLIDE = 220;
  let mark = null;
  function lit() {
    if (calm.matches) return null;
    if (mark) return { el: mark.of, rect: mark.getBoundingClientRect() };
    const el = document.querySelector('.rail > .nav.on, .raillist.on');
    return el && inBar(el) ? { el, rect: ring(el) } : null;
  }
  // (The playlists' ring stands 4 px outside the cover.)
  const isList = (el) => el.matches('.raillist');
  function ring(el) {
    const r = el.getBoundingClientRect(), by = isList(el) ? 4 : 0;
    return { x: r.x - by, y: r.y - by, width: r.width + 2 * by, height: r.height + 2 * by };
  }
  function inBar(el) {
    const r = el.getBoundingClientRect(), box = el.parentElement.getBoundingClientRect(), y = r.y + r.height / 2;
    return r.width > 0 && y > box.top && y < box.bottom;
  }
  function glide(from) {
    const el = document.querySelector('.rail > .nav.on, .raillist.on');
    if (!el || calm.matches || !inBar(el)) { mark?.end(); return; }
    if (from && from.el === el) return;
    mark?.end();
    const own = (frames, duration) => play(el, frames, { duration, easing: 'linear', pseudoElement: '::after' }, null, true);
    if (!from) { own([{ opacity: 0 }, { opacity: 1 }], SOFT); return; }
    const rail = el.closest('.rail'), at = rail.getBoundingClientRect(), r = ring(el), was = from.rect;
    const copy = document.createElement('span');
    copy.className = 'navmark' + (isList(el) ? ' ring' : '');
    Object.assign(copy.style, { inset: 'auto', left: r.x - at.x + 'px', top: r.y - at.y + 'px', width: r.width + 'px', height: r.height + 'px', transformOrigin: 'top left' });
    copy.of = el;
    rail.append(copy);
    mark = copy;
    const hidden = own([{ opacity: 0 }, { opacity: 0 }], GLIDE);
    // (Between a button and a playlist its look changes too: there it comes up on the way.)
    const a = play(copy, [{ transform: `translate(${was.x - r.x}px, ${was.y - r.y}px) scale(${was.width / r.width}, ${was.height / r.height})`, opacity: isList(from.el) === isList(el) ? 1 : 0 }, { opacity: 1, offset: .5 }, { transform: 'none', opacity: 1 }], { duration: GLIDE }, () => {
      copy.remove();
      if (mark === copy) mark = null;
      hidden?.end();
    });
    copy.end = () => a?.end();
  }

  // ---------- lists ----------
  // A list that just arrived comes in one row after another. (Not while its screen is still coming in: one
  // movement at a time.)
  function reveal(root) {
    if (calm.matches || arriving()) return;
    const LISTS = '.cards, .grid, .rows, .tilegrid, .tracks, .sqrow, .sqgrid';
    const lists = [...root.querySelectorAll(LISTS)];
    if (root.matches(LISTS)) lists.push(root);
    lists.forEach((list) => {
      for (let i = 0, row = list.firstElementChild; row && i < MOST_RISING; i++, row = row.nextElementSibling) {
        play(row, ROW_RISE, { duration: SOFT, delay: i * ROW_DELAY, fill: 'backwards' });
      }
    });
  }

  // The rows in the window, and a few beyond that may slide into it, found by halving: a list can have thousands.
  function rowsInSight(all) {
    const rows = [...all].filter((row) => !row.hidden);
    let a = 0, b = rows.length;
    while (a < b) { const mid = (a + b) >> 1; if (rows[mid].getBoundingClientRect().bottom <= -FURTHEST) a = mid + 1; else b = mid; }
    const found = [];
    for (; a < rows.length; a++) {
      const r = rows[a].getBoundingClientRect();
      if (r.top >= innerHeight + FURTHEST) break;
      if (r.height) found.push([rows[a], r.top]);
    }
    return found;
  }
  // `change` changes a list's rows; those in sight then go from where they were drawn to where they belong,
  // and new ones fade in. `rowsOf` gives the rows from top to bottom. A row that's made again is known by its
  // `moveKey`. Changed again in the middle of a movement, a row goes on from where it's seen.
  const moves = new WeakMap(); // row -> its movement
  function list(rowsOf, change, held) {
    const first = calm.matches ? null : rowsOf()[0];
    if (!first || !first.checkVisibility({ visibilityProperty: true })) { change(); return; }
    const was = new Map(), before = rowsInSight(rowsOf());
    before.forEach(([row, top]) => {
      const key = row.moveKey ?? row;
      if (was.has(key)) was.get(key).push(top); else was.set(key, [top]); // (the same song twice)
    });
    // (A row still on its way: where it's seen is noted, so from here on it counts where it stands.)
    before.forEach(([row]) => { moves.get(row)?.end(); });
    change();
    const now = rowsInSight(rowsOf()).map(([row, top]) => {
      const tops = was.get(row.moveKey ?? row);
      return { row, by: tops && tops.length ? tops.shift() - top : null };
    });
    const other = !now.some((x) => x.by != null); // (another list altogether: all of it fades in)
    now.forEach(({ row, by }) => {
      if (row === held) play(row, [{ opacity: .5 }, { opacity: 1 }], { duration: SOFT, easing: 'ease' });
      else if (by == null || Math.abs(by) > FURTHEST) fade(row, other ? SOFT : PAGE);
      else if (Math.abs(by) >= 1) { const a = play(row, [{ translate: `0 ${by}px` }, { translate: '0 0' }], { duration: SOFT }); if (a) moves.set(row, a); }
    });
  }
  // A row that's taken out slides away to the side while the others close the gap (`list`). Asked before it goes;
  // what this gives is called when it has gone. (It's a picture of the row: the row itself is out of the list
  // at once. To the left, as to the right it could make the list scroll sideways.)
  function leaving(row) {
    const home = !calm.matches && row.offsetParent, r = home && row.getBoundingClientRect();
    if (!home || !r.height || r.bottom <= 0 || r.top >= innerHeight) return () => {};
    const copy = row.cloneNode(true);
    return () => {
      if (calm.matches || !home.isConnected) return;
      const at = home.getBoundingClientRect();
      copy.inert = true;
      copy.setAttribute('aria-hidden', 'true');
      copy.classList.add('rowleaving');
      Object.assign(copy.style, { position: 'absolute', margin: '0', left: r.left - at.left - home.clientLeft + home.scrollLeft + 'px', top: r.top - at.top - home.clientTop + home.scrollTop + 'px', width: r.width + 'px', height: r.height + 'px' });
      home.append(copy);
      play(copy, [{ opacity: 1, translate: '0 0' }, { opacity: 0, offset: .7 }, { opacity: 0, translate: '-48px 0' }], { duration: SOFT }, () => copy.remove());
    };
  }

  // A row being dragged through its list: the others make room for it, and it waits in the gap itself, so what's
  // seen is what letting go will give. Only how they're drawn moves, so where the mouse is in the list doesn't
  // change under it. (The time and curve: .makingroom in motion.css.) `first`: how many rows at the top stay put.
  function drag(row, first = 0) {
    const box = row.parentElement, rows = [...box.children], from = rows.indexOf(row);
    const tops = rows.map((r) => r.offsetTop), high = rows.map((r) => r.offsetHeight), others = rows.filter((r) => r !== row);
    let to = from;
    const shift = (r, by) => { r.style.translate = by ? `0 ${by}px` : ''; };
    function show(next) {
      if (next === to) return;
      for (let i = Math.min(to, next); i < Math.max(to, next); i++) shift(others[i], i < from ? (i >= next ? high[from] : 0) : (i < next ? -high[from] : 0));
      to = next;
      shift(row, to > from ? tops[to] + high[to] - high[from] - tops[from] : tops[to] - tops[from]);
    }
    box.classList.add('makingroom');
    return {
      get to() { return to; }, others,
      // `y`: where the dragged row's top would be, in the window.
      over(y) {
        const at = y - box.getBoundingClientRect().top + box.offsetTop; // (offsetTop: from the same edge as `tops`)
        let k = 0, top = tops[0];
        while (k < others.length && at > top + others[k].offsetHeight / 2 - 1) top += high[k < from ? k : k + 1], k++;
        show(Math.max(first, k));
      },
      home() { show(from); },
      /** Before the `k`-th of the others, wherever the mouse is. */
      put(k) { show(k); },
      // Let go. `keep`: it stays where it is now; otherwise all go back.
      done(rowsOf, keep) {
        const before = others[to];
        list(rowsOf, () => {
          box.classList.remove('makingroom');
          rows.forEach((r) => { if (r.style.translate) r.style.translate = ''; });
          if (keep && to !== from) box.insertBefore(row, before || null);
        }, row);
      },
    };
  }

  // ---------- the playing song ----------
  // Only where they can be seen. (Moving them on a screen that isn't showing could draw them through the one in front.)
  const shown = (e) => !e.closest('.view.off, .pane.off');
  const COVER_WAIT = 400, SKIP = 380; // (SKIP: the next song's cover on its way into the main place)
  const coverCopies = new Set();
  function stopCovers() { [...coverCopies].forEach((a) => a.end()); }
  document.addEventListener('scroll', () => { if (coverCopies.size) stopCovers(); if (landed) stopFlight?.(); }, { capture: true, passive: true });
  // Its cover: the old one fades away over the new one. `set` puts the new one there. A Spotify cover is never
  // faded, dimmed or covered (`plain`), so there it's there at once. (Home's big cover moves with the covers
  // beside it: crate.js.)
  // `from`: where that cover stood until now, on the Next card or beside the main one. It goes from there to the main
  // place. Skipping quickly doesn't line these up: one that comes while another is on its way only fades.
  let skipped = -Infinity;
  function cover(imgs, set, plain, from) {
    const quick = performance.now() - skipped < SKIP;
    stopCovers();
    const place = from && !quick && !calm.matches && imgs.find((img) => img.matches('.npart') && img.offsetWidth && shown(img));
    if (from) skipped = performance.now();
    // (Nothing goes over a Spotify cover. There the main cover itself comes from the card, and nothing else is moved.)
    if (place && (plain || isSpotifys(place.src))) {
      set();
      imgs.forEach((img) => { img.heldPlain = !!plain; });
      const r = place.getBoundingClientRect(), a = play(place, [{ transform: `translate(${from.rect.x + from.rect.width / 2 - r.x - r.width / 2}px, ${from.rect.y + from.rect.height / 2 - r.y - r.height / 2}px) scale(${from.rect.width / r.width})`, offset: 0 }], { duration: SKIP }, () => coverCopies.delete(a));
      if (a) coverCopies.add(a);
      return;
    }
    const copies = plain || calm.matches ? [] : imgs.filter((img) => !img.hidden && img.complete && img.naturalWidth && !isSpotifys(img.src) && !img.heldPlain && !img.matches('.heroart') && shown(img) && inSight(img))
      .map((img) => { const copy = copyOf(img.currentSrc, img, img.getBoundingClientRect(), '2'); copy.of = img; return copy; });
    set();
    imgs.forEach((img) => { img.heldPlain = !!plain; });
    const old = place && copies.find((copy) => copy.of === place), olds = copies.filter((copy) => copy !== old);
    if (old) flyIn(from, place, old); // (without the old one to go over, as under a moving cover, it's just there)
    if (!olds.length) return;
    // (It waits for the new picture, or what's under it would still be the old one. A slow one isn't waited for long.)
    let a = [];
    const held = { end() { coverCopies.delete(held); olds.forEach((copy) => copy.remove()); a.forEach((x) => x?.end()); } };
    coverCopies.add(held);
    document.body.append(...olds);
    const go = () => { if (coverCopies.has(held) && !a.length) a = olds.map((copy) => play(copy, [{ opacity: 1 }, { opacity: 0 }], { duration: COVER, easing: 'ease' }, () => held.end())); };
    imgs[0].decode().then(go, go);
    setTimeout(go, COVER_WAIT);
  }
  // The next song's cover grows from its card into the main place, over the old one, which goes when it's covered.
  function flyIn(from, place, old) {
    const r = place.getBoundingClientRect(), s = from.rect, copy = copyOf(from.src, place, r, '3');
    let late = 0;
    const flying = { end() { if (!coverCopies.delete(flying)) return; clearTimeout(late); a?.end(); copy.remove(); old.remove(); } };
    coverCopies.add(flying);
    document.body.append(old, copy);
    const a = play(copy, [{ transform: `translate(${s.x - r.x}px, ${s.y - r.y}px) scale(${s.width / r.width}, ${s.height / r.height})` }, { transform: 'none' }], { duration: SKIP }, () => {
      if (!coverCopies.has(flying)) return;
      // (It stays till the picture under it is there: the same one, only larger.)
      if (place.complete || calm.matches) { flying.end(); return; }
      place.addEventListener('load', flying.end, { once: true });
      late = setTimeout(flying.end, LATE);
    });
  }
  function song() {
    document.querySelectorAll('[data-title], [data-artist]').forEach((e) => { if (shown(e)) play(e, [{ opacity: 0, translate: '0 4px' }, { opacity: 1, translate: '0 0' }], { duration: SOFT }); });
  }

  // A button whose picture just changed: it settles into place.
  const pop = (el) => shown(el) && play(el, [{ scale: .8, opacity: .5 }, { scale: 1, opacity: 1 }], { duration: SOFT });
  // Repeat, switched: a small turn. (Shuffle settles, as `pop`.)
  const turn = (el) => shown(el) && play(el, [{ rotate: '-50deg' }, { rotate: '0deg' }], { duration: PAGE });
  // Where a seek bar was let go: one small ring that goes. (seekbar.js; it takes the bar's colour.)
  function ripple(canvas, x, colour) {
    if (calm.matches) return;
    const ring = document.createElement('span');
    ring.className = 'seekring';
    ring.style.left = x + 'px';
    ring.style.background = colour;
    canvas.parentElement.append(ring);
    play(ring, [{ opacity: .4, scale: .4 }, { opacity: 0, scale: 1 }], { duration: PAGE }, () => ring.remove());
  }
  // Something that just came on screen by itself: a bar, a figure.
  const rise = (el, delay = 0) => play(el, ROW_RISE, { duration: SOFT, delay, fill: 'backwards' });

  // The room's colour: the new cover fades in over the old one instead of replacing it at once.
  // (pre: the picture is already blurred, so the style sheet's blur is left off it.)
  function room(img, src, pre = false) {
    const asked = img.asked; // (what the room was asked to show: src may be its blurred picture)
    const had = img.classList.contains('on') && img.getAttribute('src');
    document.querySelectorAll('.ambientold').forEach((e) => e.remove());
    if (calm.matches || !had) { img.classList.toggle('pre', pre); img.src = src; return; }
    const old = img.cloneNode();
    old.removeAttribute('id');
    old.classList.add('ambientold');
    img.before(old);
    const next = new Image();
    next.src = src;
    const show = () => {
      if (img.asked !== asked) { old.remove(); return; }
      img.classList.toggle('pre', pre);
      img.src = src;
      play(img, FADE, { duration: 400, easing: 'ease' }, () => old.remove());
    };
    next.decode().then(show, show);
  }

  // Pictures in lists fade in the first time they land, so a list doesn't fill in with hard pops.
  // (Only the first time: a list that's redrawn shouldn't blink. Spotify's covers are never dimmed.)
  const PICTURES = '.cardart, .thumb, .headart, .artistart, .topart, .raillist img';
  const seen = new Set();
  document.addEventListener('load', (e) => {
    const img = e.target;
    if (img.tagName !== 'IMG' || img.hasAttribute('data-art') || !img.matches(PICTURES) || seen.has(img.src)) return;
    if (seen.size > 4000) seen.clear();
    seen.add(img.src);
    if (!isSpotifys(img.src) && img !== landingOn) fade(img); // (a cover flying there shows it when it lands)
  }, true);

  gate();
  return {
    calm, get off() { return off(); }, screen, settle, inSight, snapshot, pressedCover, findCover, connect, list, leaving, drag, fade, wake, refresh, reveal, cover, song, lit, glide, pop, turn, ripple, rise, room,
    setOn(v) { on = !!v; gate(); },
    setLight(v) { light = !!v; gate(); },
  };
})();
