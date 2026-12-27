'use strict';

// Something picked up with the mouse and carried: a small card with its cover follows the mouse, and whoever it's
// carried over shows the place it would go. (The browser's own dragging puts Windows' "Copy" label under the mouse
// and can't be drawn on, 2026-12-27.) Used by Up next (app.js) and songs from Search (songdrag.js).
const Drag = (() => {
  const START_PX = 6, EDGE_PX = 56, SCROLL_PX = 12;
  let now = null; // { el, what, x0, y0, x, y, card }
  let letGo = false; // (the button is still down after a cancelled one)

  // The button let go isn't a click on what was carried, or on what's under it.
  function noClick() {
    const swallow = (e) => { e.preventDefault(); e.stopPropagation(); };
    window.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', swallow, true), 0);
  }

  function cardOf({ title, sub, art, id }) {
    const card = make('div', 'dragcard'), img = make('img', 'thumb small'), txt = make('span', 'txt');
    img.alt = '';
    setItemCover(img, { art, id: id || '' }, 140);
    txt.append(make('span', 't1', title), make('span', 't2', sub || ''));
    card.append(img, txt);
    card.dataset.notr = '';
    return card;
  }
  function begin() {
    if (!now.el.isConnected) { now = null; return false; } // (its list was drawn again since the press)
    now.card = cardOf(now.what.card);
    document.body.append(now.card);
    document.body.classList.add('carrying');
    now.what.begin(now);
    now.frame = requestAnimationFrame(scroll);
    return true;
  }
  const under = () => document.elementFromPoint(now.x, now.y);
  function follow() {
    now.card.style.translate = `${Math.min(now.x + 14, innerWidth - now.card.offsetWidth - 8)}px ${Math.min(now.y + 14, innerHeight - now.card.offsetHeight - 8)}px`;
    now.what.over(under(), now.y);
  }
  // Near the top or bottom of the list, the list moves along.
  function scroll() {
    if (!now) return;
    now.frame = requestAnimationFrame(scroll);
    const box = now.what.scroller, at = under();
    if (!at || !box.contains(at)) return;
    const r = box.getBoundingClientRect(), up = r.top + EDGE_PX - now.y, down = now.y - (r.bottom - EDGE_PX), was = box.scrollTop;
    if (up > 0) box.scrollTop -= SCROLL_PX * Math.min(1, up / EDGE_PX);
    else if (down > 0) box.scrollTop += SCROLL_PX * Math.min(1, down / EDGE_PX);
    if (box.scrollTop !== was) now.what.over(at, now.y);
  }
  function finish(dropped) {
    if (!now) return;
    const { card, what, frame } = now, at = card && dropped ? under() : null;
    now = null;
    if (!card) return;
    cancelAnimationFrame(frame);
    card.remove();
    document.body.classList.remove('carrying');
    if (dropped) { what.drop(at); noClick(); }
    else letGo = true; // (cancelled with the button still down)
    what.end();
  }
  window.addEventListener('pointermove', (e) => {
    if (!now) return;
    if (!(e.buttons & 1)) { finish(false); return; }
    now.x = e.clientX;
    now.y = e.clientY;
    if (!now.card && (Math.hypot(now.x - now.x0, now.y - now.y0) < START_PX || !begin())) return;
    follow();
  }, true);
  window.addEventListener('pointerdown', () => { letGo = false; }, true);
  window.addEventListener('pointerup', (e) => { if (letGo) { letGo = false; noClick(); } else if (now && e.button === 0) { now.x = e.clientX; now.y = e.clientY; finish(true); } }, true);
  window.addEventListener('pointercancel', () => finish(false), true);
  window.addEventListener('blur', () => finish(false));
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !now || !now.card) return;
    e.preventDefault();
    e.stopPropagation();
    finish(false);
  }, true);

  /** Lets `el` be picked up. `what`: { card: { title, sub, art, id }, scroller, begin, over(element, y), drop(element), end }. */
  function from(el, what) {
    el.addEventListener('dragstart', (e) => e.preventDefault()); // (its picture would start the browser's own)
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.pointerType === 'touch' || e.target.closest('.ib')) return;
      now = { el, what, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, card: null };
    });
    return el;
  }
  return { from };
})();
