'use strict';

// "Customize Home" (Settings > Appearance): the covers at the top, which rows there are and in what order, beside a
// small Home that follows each change at once. The first part only decides (tests/homecustom.test.cjs).
const HomeCustomModel = (() => {
  // The new full order: the rows in the list as they stand now, and those that aren't in it (a playlist that's
  // gone while offline, Spotify switched off) still after the row they followed. `all` is the order before.
  function mergeOrder(all, shown) {
    const order = [...shown];
    all.forEach((k, i) => { if (!shown.includes(k)) order.splice(i ? order.indexOf(all[i - 1]) + 1 : 0, 0, k); });
    return order;
  }

  // Row `key` moved to place `to` (kept inside the list).
  function move(keys, key, to) {
    const rest = keys.filter((k) => k !== key);
    rest.splice(Math.max(0, Math.min(rest.length, to)), 0, key);
    return rest;
  }

  // Whether everything is as it comes: the same rows on, none added, the same order.
  function asItComes(choice, usual, builtin) {
    const on = (c) => [...builtin, 'topAll'].filter((k) => c[k]).join();
    const added = [...choice.playlists, ...choice.spPlaylists, ...choice.shelves];
    const plain = builtin.filter((k) => choice[k]), first = choice.order.filter((k) => plain.includes(k));
    const order = [...first, ...plain.filter((k) => !first.includes(k))];
    return on(choice) === on(usual) && !added.length && order.join() === plain.join();
  }

  // How the small Home is drawn: as wide as the real one, made smaller to fit. On a very wide window it would get too
  // small to make out, so it's drawn as if the window were narrower. Where there's little height it's made smaller
  // still, so more than half a cover is seen.
  const LEAST_SCALE = .42, GOOD_HEIGHT = 520;
  function fit(room, home, tall = Infinity) {
    const width = Math.round(Math.max(320, Math.min(home, room / LEAST_SCALE)));
    return { width, scale: Math.min(1, room / width, Math.max(LEAST_SCALE, tall / GOOD_HEIGHT)) };
  }

  // What stands under each part: where its songs come from, as things are chosen now. (homecustom.test.cjs goes
  // through every choice, and checks that each line has its Croatian one.)
  // o: { covers, any (that choice has songs to show), mix, again (telnes has a row of "Listen again"), newSongs, stats (being kept), topAll, spotify }
  function notes(o) {
    const still = 'Listening stats are off, so new plays don\'t change it.', own = o.covers === 'own';
    const covers = {
      next: () => 'The songs that play next. When none do, songs you played lately.',
      picks: () => (o.any ? 'Songs from your Home on YouTube Music, and favourites you haven\'t heard in a while.' : 'YouTube Music has nothing here yet. Until then, the songs that play next.'),
      own: () => (!o.stats ? 'Needs listening stats, which are off in Settings. Until then, the songs that play next.'
        : !o.any ? 'Needs a few more songs you\'ve played. Until then, the songs that play next.'
          : o.newSongs ? 'Learns from what you play and skip, and adds new songs from YouTube Music.'
            : 'Learns from what you play and skip. That stays on this PC.'),
    };
    return {
      covers: (covers[o.covers] || covers.next)(),
      mix: { now: 'Mostly songs you play now, with some you haven\'t heard in a while.', old: 'Mostly songs you haven\'t heard in a while, with some you play now.' }[o.mix] || 'Songs you play now, and songs you haven\'t heard in a while.',
      newSongs: (o.newSongs ? 'Once a day, telnes asks YouTube Music for artists similar to a few you play.' : 'Off: only songs you know. When on, telnes asks YouTube Music once a day for artists similar to a few you play.') + ' It isn\'t told your account, but it sees those artists\' names.',
      topAll: o.topAll ? 'On: everything you\'ve played in telnes counts.' : 'Off: only the last 30 days count.',
      rows: {
        listenAgain: !own ? 'Songs you know, chosen by YouTube Music.'
          : !o.stats ? 'Chosen by YouTube Music, as listening stats are off.'
            : !o.again ? 'Chosen by YouTube Music until telnes knows more songs you play.'
              : 'Chosen by telnes from what you play, in the mix set above.',
        recent: o.stats ? 'What you played last in telnes.' : still,
        topSongs: !o.stats ? still : o.topAll ? 'The songs you\'ve played most of all.' : 'The songs you played most in the last 30 days.',
        topArtists: !o.stats ? still : o.topAll ? 'The artists you\'ve played most of all.' : 'The artists you played most in the last 30 days.',
        forgotten: o.stats ? 'Played often, but not in the last three weeks.' : still,
        myLists: o.spotify ? 'Yours, mixed ones and those from Spotify.' : 'Yours and mixed ones.',
        liked: 'The songs you liked on YouTube Music.',
      },
    };
  }

  return { mergeOrder, move, asItComes, fit, notes };
})();
if (typeof module !== 'undefined') module.exports = HomeCustomModel;

const HomeCustom = typeof document === 'undefined' ? null : (() => {
  const M = HomeCustomModel;
  const dlg = $('homeDialog'), rows = $('hcRows'), more = $('hcMore'), view = $('hcView'), home = $('hcHome'), reset = $('hcReset');
  const NAMES = {
    listenAgain: 'Listen again',
    recent: 'Recently played',
    topSongs: 'Your top songs',
    myLists: 'Your playlists',
    forgotten: 'Not played lately',
    topArtists: 'Your top artists',
    liked: 'Liked songs',
  };
  const FEW = 6; // playlists to add shown at first
  let choice = null, changed = false, before = null, opened = new Set();

  // ---------- covers that are already here ----------
  // The small Home asks for nothing, pictures included: it shows those that have already been on screen (in any
  // size) or are kept with the downloads, and else the quiet panel telnes shows without a cover.
  const MOST_KNOWN = 3000;
  const known = new Map(); // the picture, whatever its size → the largest copy that has loaded
  function learn(img) {
    if (img.tagName !== 'IMG' || !/^https:/.test(img.src) || !img.naturalWidth) return;
    const key = SavedCovers.keyOf(img.src), had = known.get(key);
    if (!key || (had && had.size >= img.naturalWidth)) return;
    known.delete(key);
    known.set(key, { src: img.src, size: img.naturalWidth });
    if (known.size > MOST_KNOWN) known.delete(known.keys().next().value);
  }
  document.addEventListener('load', (e) => learn(e.target), true);
  function fromHere(img, big, small) {
    if (/^data:/.test(big)) { img.src = big; return; }
    const got = known.get(SavedCovers.keyOf(big)) || known.get(SavedCovers.keyOf(small));
    img.onerror = () => { img.onerror = null; img.src = NO_COVER; };
    if (got) img.src = got.src;
    else SavedCovers.find(big).then((saved) => { img.src = saved || NO_COVER; });
  }
  const quietly = (draw) => { setCover.gate = fromHere; try { return draw(); } finally { setCover.gate = null; } };

  // A copy of a part of the page that belongs to nothing: no ids, and its pictures go through the same check.
  // (Made in a document of its own, where pictures don't load.)
  const nowhere = document.implementation.createHTMLDocument('');
  function copy(node) {
    const c = nowhere.importNode(node, true), pictures = [];
    [c, ...c.querySelectorAll('*')].forEach((e) => {
      if (e.id) { e.dataset.was = e.id; e.removeAttribute('id'); }
      ['data-art', 'data-noart', 'data-title', 'data-artist', 'data-cover-id'].forEach((a) => e.removeAttribute(a));
      if (e.tagName === 'IMG' && e.getAttribute('src')) { pictures.push([e, e.getAttribute('src')]); e.removeAttribute('src'); }
    });
    document.adoptNode(c);
    pictures.forEach(([img, src]) => fromHere(img, src, src));
    return c;
  }

  // ---------- the rows, from what's already here ----------
  const WAIT = 'wait';
  const songsOf = (kept) => songsOfShelves(kept.shelves).filter((i) => i.id).map(entryOfItem);
  // A row as Home has it now: { title, cards }, or a copy of the real one, or WAIT (its songs aren't here yet), or
  // null (nothing to show, so Home leaves it out).
  function content(key) {
    if (['recent', 'topSongs', 'forgotten'].includes(key) || (key === 'listenAgain' && Crate.listenAgain().length)) { const r = statsRow(key, choice.topAll); return { title: r.title, cards: statsCards(key, r.songs) }; }
    if (key === 'topArtists') { const pics = artistPics(); return { title: topArtistsTitle(choice.topAll), cards: Stats.top(choice.topAll ? 0 : 30, HOME_ROW_ITEMS).artists.map((a) => artistEntry(a, pics)) }; }
    if (key === 'listenAgain') return { title: listenTitle(), cards: homeYt.loaded ? (homeShelves[0] ? songsFirst(homeShelves[0].items).map(entryOfItem) : []) : WAIT };
    const id = key.slice(3), kept = (name) => { const k = Lists.get(name); return k ? songsOf(k) : WAIT; };
    if (key === 'liked') return { title: 'Liked songs', cards: kept('liked') };
    if (key.startsWith('pl:')) { const p = railItems.find((i) => browseIdOf(i) === id && !isHidden(i)); return p && { title: p.title, notr: true, all: true, cards: kept('browse:' + id) }; }
    if (key.startsWith('sp:')) {
      const p = spotifyHomeLists().find((x) => x.id === id), had = (stored('homeSpotifyRows', {}) || {})[id];
      if (p && isSpotifyDj(id)) return { title: p.name, notr: true, cards: [spListEntry(p)] };
      return p && { title: p.name, notr: true, all: true, cards: had && Array.isArray(had.songs) ? had.songs.map(spSongEntry) : WAIT };
    }
    const s = homeShelves.slice(1).find((x) => x.title === id);
    return s && { title: s.title, notr: true, cards: s.items.map(entryOfItem) };
  }
  let size = { width: 968, scale: .5 };
  function drawRow(key) {
    if (key === 'myLists') return Crate.previewTiles(size.width);
    const c = content(key);
    if (!c) return null;
    if (c.cards === WAIT) {
      if (!lazyRows.has(key)) return skeletonRow(c.title, c.notr);
      const real = lazyRows.get(key); // (what Home got when it asked)
      return real && copy(real);
    }
    return homeRow(c.title, c.cards.slice(0, Math.ceil(size.width / 180) + 1), { notr: c.notr, seeAll: c.all ? () => {} : null });
  }

  // ---------- the small Home ----------
  const drawn = new Map(); // key → its row there (null: nothing to show)
  const keysNow = () => [...rows.children].map((r) => r.dataset.key);
  const isOn = (k) => (k in NAMES ? choice[k] : listOf(k).includes(k.slice(3)));
  const listOf = (k) => (k.startsWith('pl:') ? choice.playlists : k.startsWith('sp:') ? choice.spPlaylists : choice.shelves);
  let topNode = null;

  function drawTop() {
    const node = quietly(() => Crate.previewTop(copy, size.width, $('view-home').clientHeight));
    if (topNode) topNode.replaceWith(node); else home.prepend(node);
    topNode = node;
  }
  // The rows that are on, in the list's order; those that move slide to their new place.
  function arrange(move = true) {
    const nodes = keysNow().filter(isOn).map((k) => {
      if (!drawn.has(k)) drawn.set(k, quietly(() => drawRow(k)));
      return drawn.get(k);
    }).filter(Boolean);
    const was = new Map([...home.children].map((n) => [n, n.offsetTop]));
    [...home.children].forEach((n) => { if (n !== topNode && !nodes.includes(n)) n.remove(); });
    nodes.forEach((n, i) => { if (home.children[i + 1] !== n) home.insertBefore(n, home.children[i + 1] || null); });
    if (!move || calmMotion.matches) return;
    nodes.forEach((n) => {
      if (!was.has(n)) { Motion.fade(n); return; }
      const by = was.get(n) - n.offsetTop;
      if (by) n.animate([{ translate: `0 ${by}px` }, { translate: '0 0' }], { duration: 240, easing: 'cubic-bezier(.22, .8, .24, 1)' });
    });
  }
  // Brings the row just changed into view, with a ring around it for a moment.
  let ringed = null, ringTimer = 0;
  function point(node) {
    if (!node || !node.isConnected) return;
    const top = node.offsetTop * size.scale, bottom = top + node.offsetHeight * size.scale;
    if (top < view.scrollTop || bottom > view.scrollTop + view.clientHeight) view.scrollTo({ top: Math.max(0, top - 24), behavior: calmMotion.matches ? 'auto' : 'smooth' });
    if (ringed) ringed.classList.remove('hcring');
    clearTimeout(ringTimer);
    ringed = node;
    node.classList.add('hcring');
    ringTimer = setTimeout(() => node.classList.remove('hcring'), 1400);
  }
  function fitView() {
    const room = home.parentElement.clientWidth;
    if (!room) return false;
    const next = M.fit(room, $('homeWrap').clientWidth || 968, view.clientHeight), wider = next.width !== size.width;
    size = next;
    home.style.width = size.width + 'px';
    home.style.scale = String(size.scale);
    home.style.left = Math.max(0, (room - size.width * size.scale) / 2) + 'px';
    sizeView();
    return wider;
  }
  const sizeView = () => { home.parentElement.style.height = Math.ceil(home.offsetHeight * size.scale) + 'px'; };
  function drawAll() {
    fitView();
    drawn.clear();
    home.replaceChildren();
    topNode = null;
    drawTop();
    arrange(false);
  }
  new ResizeObserver(sizeView).observe(home);
  let fitting = 0;
  new ResizeObserver(() => {
    if (!dlg.open) return;
    cancelAnimationFrame(fitting);
    fitting = requestAnimationFrame(() => { if (dlg.open && fitView()) drawAll(); });
  }).observe(view);

  // ---------- the list of rows ----------
  const say = (text) => { $('hcSaid').textContent = text; };
  const nameOf = (k) => {
    if (k in NAMES) return { name: k === 'listenAgain' && !Crate.listenAgain().length ? listenTitle() : NAMES[k], note: notesNow().rows[k] };
    const id = k.slice(3), item = k.startsWith('pl:') ? railItems.find((i) => browseIdOf(i) === id && !isHidden(i)) : null;
    const sp = k.startsWith('sp:') ? spotifyHomeLists().find((x) => x.id === id) : null;
    return item ? { name: item.title, own: true } : sp ? { name: sp.name, own: true, note: 'Spotify' } : k.startsWith('yt:') ? { name: id, own: true } : null;
  };
  const notesNow = () => M.notes({
    covers: $('homeCovers').value, any: Crate.hasPicks(), again: Crate.listenAgain().length > 0, mix: $('ownMix').value, newSongs: $('newSongs').checked,
    stats: Stats.on, topAll: choice.topAll, spotify: $('spotifyOn').checked,
  });
  // Every row there is a place for, those not shown now included, in today's order.
  const everything = () => orderedKeys([...new Set([...choice.order, ...HOME_BUILTIN, ...homeKeys(choice)])], choice.order);

  function save() {
    store('homeRows', choice);
    changed = true;
    before = null;
    showReset();
  }
  function button(cls, icon, label, name) {
    const b = make('button', cls);
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label + ': ' + name);
    b.append(svgIcon(icon));
    return b;
  }

  function rowOf(key) {
    const { name, own, note } = nameOf(key);
    const el = make('div', 'hcrow');
    el.dataset.key = key;
    el.setAttribute('role', 'listitem');
    const grip = button('ib hcgrip', 'drag', 'Move', name);
    grip.setAttribute('aria-describedby', 'hcHow');
    const id = 'hcSw' + [...key].map((c) => c.codePointAt(0).toString(36)).join('');
    const text = make('label', 'settext'), n = make('span', 'setname', name), d = make('span', 'setdesc', note || '');
    text.htmlFor = id;
    if (own) { n.title = name; n.dataset.notr = ''; }
    text.append(n, d);
    const up = button('ib hcmv up', 'expand', 'Move up', name), down = button('ib hcmv down', 'expand', 'Move down', name);
    const sw = make('input', 'switch');
    sw.type = 'checkbox';
    sw.id = id;
    sw.checked = isOn(key);
    sw.addEventListener('change', () => turn(key, sw.checked));
    grip.addEventListener('pointerdown', (e) => startDrag(e, el));
    grip.addEventListener('keydown', (e) => {
      const at = keysNow().indexOf(key), to = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: rows.children.length - 1 }[e.key];
      if (to === undefined || drag) return;
      e.preventDefault();
      moveTo(el, to);
    });
    up.addEventListener('click', () => { moveTo(el, keysNow().indexOf(key) - 1); if (up.disabled) down.focus(); });
    down.addEventListener('click', () => { moveTo(el, keysNow().indexOf(key) + 1); if (down.disabled) up.focus(); });
    el.append(grip, text, up, down, sw);
    return el;
  }
  // The arrows that can't go further, and what stands under each part as things are now.
  function mark() {
    const all = [...rows.children], notes = notesNow();
    [['homeCoversNote', notes.covers], ['ownMixNote', notes.mix], ['newSongsNote', notes.newSongs], ['hcAllNote', notes.topAll]].forEach(([id, text]) => setText($(id), text));
    more.querySelectorAll('[data-note]').forEach((d) => setText(d, notes.rows[d.dataset.note]));
    all.forEach((el, i) => {
      const on = isOn(el.dataset.key), note = (nameOf(el.dataset.key) || {}).note || '';
      el.classList.toggle('off', !on);
      el.querySelector('.up').disabled = !i;
      el.querySelector('.down').disabled = i === all.length - 1;
      setText(el.querySelector('.setdesc'), on && drawn.has(el.dataset.key) && !drawn.get(el.dataset.key) ? 'Nothing to show there yet' : note);
    });
  }

  // Puts the rows as `keys` say, by moving the others around `el`, so the one being moved keeps the focus.
  function place(keys, el) {
    const at = keys.indexOf(el.dataset.key), nodes = new Map([...rows.children].map((r) => [r.dataset.key, r]));
    const was = new Map([...rows.children].map((r) => [r, r.offsetTop]));
    keys.slice(0, at).forEach((k) => { if (el.compareDocumentPosition(nodes.get(k)) & Node.DOCUMENT_POSITION_FOLLOWING) el.before(nodes.get(k)); });
    keys.slice(at + 1).reverse().forEach((k) => { if (el.compareDocumentPosition(nodes.get(k)) & Node.DOCUMENT_POSITION_PRECEDING) el.after(nodes.get(k)); });
    if (calmMotion.matches) return;
    was.forEach((top, r) => {
      const by = top - r.offsetTop;
      if (by && !(drag && r === el)) r.animate([{ translate: `0 ${by}px` }, { translate: '0 0' }], { duration: 160, easing: 'cubic-bezier(.22, .8, .24, 1)' });
    });
  }
  function moved(el) {
    const key = el.dataset.key, keys = keysNow();
    choice.order = M.mergeOrder(everything(), keys);
    save();
    arrange();
    mark();
    point(drawn.get(key));
    say(`${nameOf(key).name}: ${keys.indexOf(key) + 1} of ${keys.length}`);
  }
  function moveTo(el, to) {
    const keys = keysNow(), next = M.move(keys, el.dataset.key, to);
    if (next.join('\n') === keys.join('\n')) return;
    place(next, el);
    el.scrollIntoView({ block: 'nearest' });
    moved(el);
  }

  // ---------- dragging ----------
  let drag = null;
  function startDrag(e, el) {
    if (e.button || drag) return;
    e.preventDefault();
    el.querySelector('.hcgrip').focus({ focusVisible: false });
    drag = { el, id: e.pointerId, y: e.clientY, hold: e.clientY - el.getBoundingClientRect().top, from: keysNow(), frame: 0 };
    el.classList.add('held');
    dlg.classList.add('dragging');
    document.addEventListener('pointermove', dragMove);
    document.addEventListener('pointerup', dragUp);
    document.addEventListener('pointercancel', dragStop);
    addEventListener('blur', dragStop);
    document.addEventListener('keydown', dragKey, true);
    drag.frame = requestAnimationFrame(dragScroll);
  }
  function dragMove(e) {
    if (e.pointerId !== drag.id) return;
    drag.y = e.clientY;
    follow();
  }
  // The row follows the pointer, and the others make room once it's half way over one.
  function follow() {
    const { el } = drag, high = el.offsetHeight;
    const at = Math.max(0, Math.min(rows.scrollHeight - high, drag.y - drag.hold - rows.getBoundingClientRect().top));
    const others = [...rows.children].filter((r) => r !== el);
    // (Where each of the others would stand without this row.)
    let top = 0, to = 0;
    others.forEach((r, i) => { if (at > top + r.offsetHeight / 2 - 1) to = i + 1; top += r.offsetHeight; });
    const keys = keysNow(), next = M.move(keys, el.dataset.key, to);
    if (next.join('\n') !== keys.join('\n')) { place(next, el); arrange(); }
    el.style.translate = `0 ${at - el.offsetTop}px`;
  }
  // Near the top or bottom of the options they scroll along.
  function dragScroll() {
    if (!drag) return;
    const box = $('hcOpts'), r = box.getBoundingClientRect(), edge = 48;
    const by = drag.y < r.top + edge ? drag.y - r.top - edge : drag.y > r.bottom - edge ? drag.y - r.bottom + edge : 0;
    if (by) {
      const was = box.scrollTop;
      box.scrollTop += Math.max(-12, Math.min(12, by / 4));
      if (box.scrollTop !== was) follow();
    }
    drag.frame = requestAnimationFrame(dragScroll);
  }
  function dragDone(keep) {
    const { el, from, frame } = drag;
    cancelAnimationFrame(frame);
    document.removeEventListener('pointermove', dragMove);
    document.removeEventListener('pointerup', dragUp);
    document.removeEventListener('pointercancel', dragStop);
    removeEventListener('blur', dragStop);
    document.removeEventListener('keydown', dragKey, true);
    const left = el.style.translate;
    el.style.translate = '';
    el.classList.remove('held');
    dlg.classList.remove('dragging');
    drag = null;
    if (left && !calmMotion.matches) el.animate([{ translate: left }, { translate: '0 0' }], { duration: 160, easing: 'cubic-bezier(.22, .8, .24, 1)' });
    if (!keep) { place(from, el); arrange(); } else if (from.join('\n') !== keysNow().join('\n')) moved(el);
  }
  const dragUp = (e) => { if (e.pointerId === drag.id) dragDone(true); };
  const dragStop = () => dragDone(false);
  function dragKey(e) {
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') dragDone(false);
  }

  // ---------- on, off and added ----------
  function turn(key, on) {
    if (key in NAMES) choice[key] = on;
    else {
      const list = listOf(key), at = list.indexOf(key.slice(3));
      if (on && at < 0) list.push(key.slice(3)); else if (!on && at >= 0) list.splice(at, 1);
    }
    save();
    arrange();
    mark();
    if (on) point(drawn.get(key));
  }
  function add(key) {
    const el = rowOf(key);
    el.querySelector('.switch').checked = true;
    rows.append(el);
    choice.order = M.mergeOrder(everything(), keysNow());
    turn(key, true);
    drawMore();
    say(`Added: ${nameOf(key).name}`);
  }
  // What isn't in the list: rows of telnes that are off, playlists, and YouTube Music's own rows.
  function drawMore() {
    const listed = new Set(keysNow()), top = $('hcOpts').scrollTop;
    const groups = [
      ['From telnes', HOME_BUILTIN],
      ['Songs of a playlist', railItems.filter((i) => !isHidden(i)).map((i) => 'pl:' + browseIdOf(i))],
      ['Songs of a Spotify playlist', spotifyHomeLists().map((p) => 'sp:' + p.id)],
      ['From YouTube Music', homeShelves.slice(1).filter((s) => s.title).map((s) => 'yt:' + s.title)],
    ].map(([title, keys]) => [title, [...new Set(keys)].filter((k) => !listed.has(k))]).filter(([, keys]) => keys.length);
    const parts = groups.length ? [make('h3', 'hch', 'More rows')] : [];
    groups.forEach(([title, keys]) => {
      const panel = make('div', 'setpanel hclist');
      panel.dataset.part = title;
      const most = opened.has(title) || keys.length <= FEW + 1 ? keys.length : FEW;
      panel.append(...keys.slice(0, most).map((k) => {
        const { name, own } = nameOf(k), el = make('div', 'hcrow add'), text = make('span', 'settext'), n = make('span', 'setname', name);
        if (own) { n.dataset.notr = ''; n.title = name; }
        const d = make('span', 'setdesc', own ? '' : nameOf(k).note);
        if (!own) d.dataset.note = k;
        text.append(n, d);
        const b = make('button', 'btn small', 'Add');
        b.type = 'button';
        b.setAttribute('aria-label', 'Add: ' + name);
        // (The next one to add takes the focus, so several can be added one after the other.)
        b.addEventListener('click', () => {
          const i = [...more.querySelectorAll('.btn')].indexOf(b);
          add(k);
          const left = more.querySelectorAll('.btn');
          (left[Math.min(i, left.length - 1)] || rows.lastElementChild.querySelector('.switch')).focus({ preventScroll: true });
        });
        el.append(text, b);
        return el;
      }));
      parts.push(make('p', 'hcsub', title), panel);
      if (most < keys.length) {
        const all = make('button', 'textbtn', 'Show all');
        all.type = 'button';
        all.setAttribute('aria-label', 'Show all: ' + title);
        all.addEventListener('click', () => { opened.add(title); drawMore(); more.querySelectorAll(`[data-part="${title}"] .btn`)[most]?.focus(); });
        parts.push(all);
      }
    });
    more.replaceChildren(...parts);
    $('hcOpts').scrollTop = top;
  }

  function drawList() {
    const keys = orderedKeys(homeKeys(choice).filter(nameOf), choice.order);
    rows.replaceChildren(...keys.map(rowOf));
    $('hcAll').checked = choice.topAll;
    drawMore();
  }

  // ---------- back to defaults ----------
  const covers = () => ({ homeCovers: $('homeCovers').value, ownMix: $('ownMix').value, newSongs: $('newSongs').checked });
  const usualCovers = { homeCovers: 'next', ownMix: 'mix', newSongs: false };
  function setCovers(to) {
    // (Not through the switch's own listener: that one goes looking for new songs, or forgets today's.)
    $('newSongs').checked = to.newSongs;
    store('newSongs', to.newSongs);
    ['ownMix', 'homeCovers'].forEach((id) => {
      if ($(id).value === to[id]) return;
      $(id).value = to[id];
      $(id).dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  function showReset() {
    const now = covers();
    setText(reset, before ? 'Bring my choices back' : 'Back to defaults');
    reset.disabled = !before && Object.keys(now).every((k) => now[k] === usualCovers[k]) && M.asItComes(choice, usualChoice(), HOME_BUILTIN);
  }
  const usualChoice = () => homeChoice(null);
  reset.addEventListener('click', () => {
    const back = before, had = { choice, covers: covers() };
    setCovers(back ? back.covers : usualCovers);
    choice = back ? back.choice : usualChoice();
    save();
    if (!back) before = had;
    drawList();
    drawAll();
    mark();
    showReset();
    view.scrollTop = 0;
    say(back ? 'Your choices are back' : 'Home is back to its defaults');
  });

  // ---------- the covers at the top ----------
  function coversChanged() {
    if (!dlg.open) return;
    before = null;
    changed = true; // ("Listen again" goes by them too)
    showReset();
    drawn.delete('listenAgain');
    drawTop();
    arrange();
    mark();
    view.scrollTo({ top: 0, behavior: calmMotion.matches ? 'auto' : 'smooth' });
  }
  ['homeCovers', 'ownMix', 'newSongs'].forEach((id) => $(id).addEventListener('change', coversChanged));
  $('hcAll').addEventListener('change', () => {
    choice.topAll = $('hcAll').checked;
    ['topSongs', 'topArtists'].forEach((k) => drawn.delete(k));
    save();
    arrange();
    mark();
    point(drawn.get(isOn('topSongs') ? 'topSongs' : 'topArtists'));
  });

  // ---------- open and close ----------
  function open() {
    choice = homeChoice();
    before = null;
    opened = new Set();
    drawList();
    [...document.images].forEach(learn);
    // (A message would else be hidden behind the dialog.)
    dlg.append($('toast'));
    dlg.showModal();
    dlg.focus({ preventScroll: true });
    $('hcOpts').scrollTop = view.scrollTop = 0;
    drawAll();
    mark();
    showReset();
  }
  dlg.addEventListener('close', () => {
    if (dlg.open) return; // (this comes a moment late: it can be open again)
    if (drag) dragDone(false);
    document.body.append($('toast'));
    // (Once the window has faded away.)
    const empty = () => { if (!dlg.open) { drawn.clear(); home.replaceChildren(); topNode = null; } };
    if (Motion.calm.matches) empty(); else setTimeout(empty, 200);
    // (Only now: a row that was added asks for its songs when the real Home draws it.)
    if (changed) renderHomeRows();
    changed = false;
  });
  $('homeCustomize').addEventListener('click', open);
  $('homeDialogDone').addEventListener('click', () => dlg.close());
  // A click beside the window closes it too: only one that starts and ends there, so not the end of a drag, and not
  // the one that puts away an open list of choices.
  let besideFrom = false;
  function beside(e) {
    const r = dlg.getBoundingClientRect();
    return e.target === dlg && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
  }
  dlg.addEventListener('pointerdown', (e) => { besideFrom = !e.button && beside(e) && !dlg.querySelector(':popover-open'); }, true);
  dlg.addEventListener('click', (e) => {
    if (besideFrom && beside(e)) dlg.close();
    besideFrom = false;
  });

  return { refresh() { if (dlg.open) { mark(); drawTop(); } } };
})();
