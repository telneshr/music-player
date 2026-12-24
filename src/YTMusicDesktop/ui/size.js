'use strict';

// How large telnes is drawn: the choice in Settings > Appearance, and Ctrl with +, - and 0. The app
// itself draws the page larger (UiZoom.cs), so sizes in here stay as they are; it says back how large each choice
// would be in this window: { choice, now, sizes: { smaller, normal, auto, larger, largest } }.
const Size = (() => {
  const ORDER = ['smaller', 'normal', 'auto', 'larger', 'largest'];
  const NAMES = { auto: 'Automatic', smaller: 'Smaller', normal: 'Normal', larger: 'Larger', largest: 'Largest' };
  const SAME = .005;

  /** The next choice up (1) or down (-1) that looks different here, or '' at the end. (In a window of ordinary size
   *  Normal and Automatic look the same: then it's Automatic, which follows when the window grows.) */
  function beside(state, by) {
    const other = ORDER.filter((c) => (state.sizes[c] - state.now) * by > SAME).sort((a, b) => (state.sizes[a] - state.sizes[b]) * by);
    if (!other.length) return '';
    const like = other.filter((c) => Math.abs(state.sizes[c] - state.sizes[other[0]]) <= SAME);
    return like.includes('auto') ? 'auto' : like[0];
  }

  /** Which way a key pressed with Ctrl goes: 1, -1, 0 (back to Automatic), or null for another key. */
  const wayOf = (key) => (key === '+' || key === '=' ? 1 : key === '-' || key === '−' ? -1 : key === '0' ? 0 : null);

  const percent = (n) => Math.round(n * 100) + '%';

  if (typeof module !== 'undefined') { module.exports = { beside, wayOf, percent, ORDER, NAMES }; return module.exports; }

  let state = { choice: 'auto', now: 1, sizes: { smaller: .85, normal: 1, auto: 1, larger: 1.2, largest: 1.5 } };
  const kept = stored('uiSize', 'auto');
  const known = Object.hasOwn(NAMES, kept) ? kept : 'auto';

  function show() {
    $('uiSize').value = state.choice;
    $('uiSizeNow').textContent = `Now ${percent(state.now)}.`;
  }

  function choose(choice) {
    store('uiSize', choice);
    state.choice = choice;
    show();
    send('setSize', 0, choice);
  }

  /** The app's word on it, after every change and whenever the window's size changes it. */
  function take(m) {
    const { choice, now, sizes } = m;
    state = { choice, now, sizes };
    show();
  }

  /** A key pressed with Ctrl: true when it was one of these. */
  function key(e) {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return false;
    const by = wayOf(e.key);
    if (by === null) return false;
    const to = by ? beside(state, by) : 'auto';
    if (to) choose(to);
    toast(to ? `Size: ${NAMES[to]}, ${percent(state.sizes[to])}` : by > 0 ? 'Already the largest size for this window' : 'Already the smallest size');
    return true;
  }

  $('uiSize').addEventListener('change', () => choose($('uiSize').value));
  state.choice = known;
  show();

  // Drawn larger, a picture on the page has more points, but the page's own size may stay the same (a window made twice
  // as large): whatever is placed or drawn by the window's size is told all the same.
  (function watch() {
    matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener('change', () => { watch(); dispatchEvent(new Event('resize')); }, { once: true });
  })();

  // (choose, state and NAMES are for other screens that offer the setting, such as the first-start setup.)
  return { take, key, choose, NAMES, get state() { return state; }, start: () => send('setSize', 0, known) };
})();
