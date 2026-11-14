/* The app's movement that needs more than a style: screens, lists and covers arriving. Everything is
   short and follows something that just happened (a click, a new song, a picture landing); nothing
   moves by itself. Windows' "Animation effects" being off turns all of it off. */
const Motion = (() => {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const EASE = 'cubic-bezier(.22, .8, .24, 1)';
  const play = (el, frames, options) => (calm.matches || !el ? null : el.animate(frames, { easing: EASE, ...options }));

  const RISE = [{ opacity: 0, translate: '0 12px' }, { opacity: 1, translate: '0 0' }];
  const FADE = [{ opacity: 0 }, { opacity: 1 }];
  const MOST_RISING = 12; // per list: the rest are below the fold anyway

  const screen = (el) => play(el, RISE, { duration: 280 });
  const fade = (el, duration = 240) => play(el, FADE, { duration, easing: 'ease' });

  // A list that just arrived comes in one row after another.
  function reveal(root) {
    if (calm.matches) return;
    const LISTS = '.cards, .grid, .rows, .tilegrid, .tracks';
    const lists = [...root.querySelectorAll(LISTS)];
    if (root.matches(LISTS)) lists.push(root);
    lists.forEach((list) => [...list.children].slice(0, MOST_RISING).forEach((row, i) => {
      play(row, RISE, { duration: 320, delay: i * 24, fill: 'backwards' });
    }));
  }

  // The playing song's cover and name, when the song changes: only where they can be seen. (Moving
  // them on a screen that isn't showing could draw them through the one in front.)
  const shown = (e) => !e.closest('.view.off, .pane.off');
  function cover(imgs) {
    imgs.filter(shown).forEach((img) => play(img, [{ opacity: .35, scale: .97 }, { opacity: 1, scale: 1 }], { duration: 460 }));
  }
  function song() {
    [...document.querySelectorAll('[data-title], [data-artist]')].filter(shown).forEach((e) => play(e, [{ opacity: 0, translate: '0 5px' }, { opacity: 1, translate: '0 0' }], { duration: 340 }));
  }

  // A small bounce on the button just pressed.
  const pop = (el) => play(el, [{ scale: 1 }, { scale: 1.24, offset: .4 }, { scale: 1 }], { duration: 320 });

  // The room's colour: the new cover fades in over the old one instead of replacing it at once.
  // (pre: the picture is already blurred, so the style sheet's blur is left off it.)
  function room(img, src, pre = false) {
    const asked = img.asked; // (what the room was asked to show: src may be its blurred picture)
    const had = img.classList.contains('on') && img.getAttribute('src');
    if (calm.matches || !had) { img.classList.toggle('pre', pre); img.src = src; return; }
    document.querySelectorAll('.ambientold').forEach((e) => e.remove());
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
      const a = play(img, FADE, { duration: 1000, easing: 'ease' });
      a.onfinish = a.oncancel = () => old.remove();
    };
    next.decode().then(show, show);
  }

  // Pictures in lists fade in the first time they land, so a list doesn't fill in with hard pops.
  // (Only the first time: a list that's redrawn shouldn't blink.)
  const PICTURES = '.cardart, .thumb, .headart, .artistart, .topart, .raillist img';
  const seen = new Set();
  document.addEventListener('load', (e) => {
    const img = e.target;
    if (img.tagName !== 'IMG' || img.hasAttribute('data-art') || !img.matches(PICTURES) || seen.has(img.src)) return;
    if (seen.size > 4000) seen.clear();
    seen.add(img.src);
    fade(img, 280);
  }, true);

  return { screen, fade, reveal, cover, song, pop, room };
})();
