'use strict';

// Which of the player's controls can work right now, and why not when one can't. Each bridge says what its
// page can do (state.page); the rest is what telnes knows itself (a mixed playlist, a song waiting to
// continue, no internet). Anything not known counts as working: a control is only dimmed on a clear sign.
// A dimmed control stays where it is, so nothing moves.
const Controls = (() => {
  const NAMES = ['shuffle', 'prev', 'next', 'repeat', 'heart', 'seek', 'download', 'more'];
  const OTHERWISE = 'Not available right now';

  // s: the state as shown. ctx: { resuming, mix: { at, count } | null, offline, dj, shuffleAsked,
  // downloadId (the song on YouTube Music), downloadState, looking (for that song) }.
  // Returns, for each control, '' (it works) or why it can't.
  function check(s, ctx) {
    const why = Object.fromEntries(NAMES.map((n) => [n, '']));
    if (!s.title) {
      NAMES.forEach((n) => { why[n] = 'Nothing playing'; });
      return why;
    }
    // (A song waiting to continue: what the page says is about its own queue, not that song.)
    const page = (!ctx.resuming && s.page) || {};
    const off = new Set(page.off);
    const ad = !!page.ad;

    // Shuffle and repeat that are on stay usable, so they can always be turned off.
    // (A mixed playlist has a shuffle of its own: the page's says nothing about it.)
    const shuffled = ctx.mix ? !!ctx.mix.shuffled : !!s.shuffle || !!ctx.shuffleAsked;
    const repeating = s.repeat === 'ONE' || s.repeat === 'ALL';
    if (ctx.dj) why.shuffle = why.repeat = 'Spotify’s DJ picks the songs';
    else {
      if (!shuffled) {
        if (ctx.resuming) why.shuffle = 'Press play first';
        else if (ctx.mix) why.shuffle = (ctx.mix.size ?? ctx.mix.count) < 3 ? 'Nothing to shuffle' : '';
        else if (off.has('shuffle')) why.shuffle = OTHERWISE;
        // (With one other song or none there's no order to change.)
        else if (page.items > 0 && page.items < 3 && !page.endless) why.shuffle = 'Nothing to shuffle';
      }
      if (!repeating) {
        if (ctx.mix) why.repeat = 'Mixed playlists keep their own order';
        else if (off.has('repeat')) why.repeat = OTHERWISE;
      }
    }

    if (ctx.mix) {
      // (A mixed playlist's own next and previous: the page's don't matter.)
      if (ctx.mix.at >= ctx.mix.count - 1) why.next = 'No next song';
    } else {
      if (off.has('prev')) why.prev = OTHERWISE;
      if (off.has('next')) why.next = OTHERWISE;
      // (Only when the page says this queue ends here: on a radio, or with Autoplay on, more comes.)
      else if (page.stops && page.at >= 0 && page.at >= page.items - 1 && s.repeat !== 'ALL') why.next = 'No next song';
    }
    if (ad) why.seek = 'Not during an advert';
    else if (!(s.dur > 0) || off.has('seek')) why.seek = OTHERWISE;

    if (!s.id) why.heart = OTHERWISE;

    const have = ctx.downloadState === 'done' || ctx.downloadState === 'busy' || ctx.downloadState === 'paused';
    if (!ctx.downloadId) why.download = why.more = s.source !== 'spotify' ? OTHERWISE : ctx.looking ? 'Looking for it on YouTube Music…' : 'Not on YouTube Music';
    else if (ctx.offline && !have) why.download = 'You’re offline';
    return why;
  }

  // A page says for a moment that it can't while a song loads: a control is only dimmed once two reports
  // in a row say so, and comes back at once. memory: {} the first time.
  function settle(why, memory) {
    const out = {};
    NAMES.forEach((n) => {
      const before = memory[n] || { seen: false, shown: '' };
      out[n] = why[n] && (before.seen || before.shown) ? why[n] : '';
      memory[n] = { seen: !!why[n], shown: out[n] };
    });
    return out;
  }

  // ---------- on screen ----------
  const BUTTONS = {
    shuffle: '[data-shuffle]', prev: '[data-cmd="prev"]', next: '[data-cmd="next"]', repeat: '[data-repeat]',
    heart: '#like, [data-add]', download: '#npDownload', more: '#npMore',
  };
  const memory = {};
  let now = {};

  // (The reason shows as the button's tooltip; what it said before comes back with it. The tooltip may have
  // been translated by then, so both spellings count as already set.)
  function dim(el, reason) {
    const said = window.I18N ? window.I18N.tr(reason) : reason;
    if (!el.hasAttribute('aria-disabled')) {
      el.setAttribute('aria-disabled', 'true');
      el.dataset.was = el.getAttribute('title') || '';
    }
    if (el.title !== reason && el.title !== said) el.title = reason;
  }
  function undim(el) {
    if (!el.hasAttribute('aria-disabled')) return false;
    el.removeAttribute('aria-disabled');
    if (el.dataset.was) el.title = el.dataset.was; else el.removeAttribute('title');
    delete el.dataset.was;
    return true;
  }

  // Called on every report of the song's state. back(name): a control that works again.
  function update(s, ctx, back) {
    now = settle(check(s, ctx), memory);
    Object.entries(BUTTONS).forEach(([name, selector]) => {
      let returned = false;
      document.querySelectorAll(selector).forEach((el) => {
        if (now[name]) dim(el, now[name]);
        else returned = undim(el) || returned;
      });
      if (returned && back) back(name);
    });
    document.querySelectorAll('input[data-seek]').forEach((el) => { el.disabled = !!now.seek; });
  }

  // Why the control can't work right now, or '' (the keys and clicks ask before doing anything).
  const why = (name) => now[name] || '';

  return { check, settle, update, why };
})();
if (typeof module !== 'undefined') module.exports = Controls;
