'use strict';
// The review step of linking or copying a playlist (2026-12-24): what is ready, what needs a look, what wasn't found.
// PlReviewModel holds the rows and what the person chose, and turns that into steps for pllink.js (tests/plreview.test.cjs).
// PlReview draws it, and the first choice (with telnes, or with Tune My Music) and the progress view.
const PlReviewModel = (() => {
  const other = (side) => (side === 'yt' ? 'sp' : 'yt');
  /**
   * The rows of a plan (plsync.js), as the person starts with them:
   *   ready   { item, on }: sure ones to add; remove, many { item, on }: to take away (many: only when ticked).
   *   review  { side, song, options, about, pick, no }: maybe the same song. `options` are what was found, the likeliest
   *           first, each with `why` it isn't sure; `pick` is the one chosen, `no` says to skip it.
   *   missing the same, with nothing found. `side` is where the twin goes, `song` the one there is.
   *   both    how many songs are in both already; have, paired: ids on each side.
   */
  function build(plan) {
    const row = (side, song, options, more) => ({ side, song, options, pick: null, no: false, ...more });
    return {
      ready: plan.steps.filter((s) => s.op === 'add').map((item) => ({ item, on: true })),
      remove: plan.steps.filter((s) => s.op === 'remove').map((item) => ({ item, on: true })),
      many: plan.okay.filter((o) => o.why === 'manyRemoved').map((item) => ({ item, on: false })),
      review: plan.okay.filter((o) => o.why === 'unsure').map((o) => row(o.side, o.twinOf, [{ ...o.song, why: o.about }, ...(o.others || [])], { about: o.about, item: o })),
      missing: plan.lonely.map((l) => row(other(l.side), l.song, [], { about: '', item: null })),
      both: plan.pairs.length,
      have: plan.have,
      paired: { yt: new Set(plan.pairs.map(([y]) => y)), sp: new Set(plan.pairs.map(([, s]) => s)) },
    };
  }
  const rows = (m) => [...m.review, ...m.missing];
  /** Can this one be picked for this row? '' yes, 'there': it's another song's twin already, 'chosen': picked for another row. */
  function taken(m, row, id) {
    if (m.paired[row.side].has(id)) return 'there';
    if (m.ready.some((r) => r.on && r.item.side === row.side && r.item.song.id === id)) return 'chosen';
    return rows(m).some((r) => r !== row && r.side === row.side && r.pick && r.pick.id === id) ? 'chosen' : '';
  }
  /** What was chosen, as steps for pllink.js, and the ones the person said no to (not offered again by themselves). */
  function steps(m) {
    const chosen = [...m.ready, ...m.remove, ...m.many].filter((r) => r.on).map((r) => r.item);
    for (const r of rows(m)) {
      if (!r.pick) continue;
      // (Both are in their playlists already: only that they belong together is new.)
      if (m.have[r.side].has(r.pick.id)) chosen.push({ op: 'pair', side: 'yt', ...(r.side === 'yt' ? { song: r.pick, twinOf: r.song } : { song: r.song, twinOf: r.pick }), because: 'chosen' });
      else chosen.push({ op: 'add', side: r.side, song: r.pick, twinOf: r.song, because: 'chosen' });
    }
    return { chosen, declined: m.review.filter((r) => r.no && !r.pick).map((r) => r.item) };
  }
  /** For the line on top: how many are ready of how many there are, and how many still wait for a look. */
  function counts(m, failed = 0) {
    const picked = rows(m).filter((r) => r.pick).length;
    const open = m.review.filter((r) => !r.pick && !r.no).length, missing = m.missing.filter((r) => !r.pick).length;
    return { ready: m.ready.filter((r) => r.on).length + picked, total: m.ready.length + m.review.length + m.missing.length + failed, open, missing, both: m.both, failed };
  }
  return { build, taken, steps, counts, other };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = PlReviewModel;
else window.PlReview = (() => {
  const SIDE = { yt: 'YouTube Music', sp: 'Spotify' };
  const clock = (s) => { const t = Math.max(0, Math.round(s || 0)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
  // (Names of songs and artists are never translated: data-notr, see i18n.js.)
  const name = (tag, cls, text) => { const e = make(tag, cls, text); e.setAttribute('data-notr', ''); return e; };
  const songName = (s) => (s.artist ? s.title + ', ' + s.artist : s.title);
  const btn = (text, cls, run, label) => {
    const b = make('button', cls, text);
    b.type = 'button';
    if (label) b.setAttribute('aria-label', label);
    if (run) b.addEventListener('click', (e) => { if (b.getAttribute('aria-disabled') !== 'true') run(e); });
    return b;
  };

  // ---------- a song: its cover, its names, its service ----------
  // (Spotify's covers stay whole with nothing done to them, unless the person lets them go in Settings.)
  function cover(song, side, size) {
    const img = make('img', 'plr-art' + (side === 'sp' && !SpotifyCovers.free ? ' sp' : ''));
    img.alt = '';
    img.loading = 'lazy';
    img.src = NO_COVER;
    if (song.art) setCover(img, song.art, size);
    return img;
  }
  const NS = 'http://www.w3.org/2000/svg';
  const shape = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
  function mark(side) {
    const span = make('span', 'plr-mark ' + side);
    if (side === 'sp') span.append(svgIcon('spotify', 'ic'));
    else {
      const svg = shape('svg', { class: 'ytlogo', viewBox: '0 0 48 48', 'aria-hidden': 'true' });
      svg.append(shape('circle', { class: 'ytdisc', cx: 24, cy: 24, r: 24 }), shape('circle', { class: 'ytring', cx: 24, cy: 24, r: 12.5 }), shape('path', { class: 'ytplay', d: 'M20.5 17.5L31 24l-10.5 6.5z' }));
      span.append(svg);
    }
    return span;
  }
  /** Cover, title, artists; then the service (its mark, and its name with `where`) and the length. */
  function songBox(song, side, { size = 60, where = false } = {}) {
    const box = make('div', 'plr-song'), text = make('div', 'plr-text'), facts = make('div', 'plr-facts');
    const title = name('span', 'plr-title', song.title);
    title.title = song.title;
    const service = mark(side);
    if (where) service.append(make('span', '', SIDE[side]));
    else { service.setAttribute('role', 'img'); service.setAttribute('aria-label', SIDE[side]); }
    facts.append(service);
    if (song.dur) facts.append(make('span', 'plr-len', clock(song.dur)));
    if (song.video) facts.append(make('span', 'plr-tag', 'Video'));
    text.append(title, name('span', 'plr-by', song.artist || ''), facts);
    box.append(cover(song, side, size), text);
    return box;
  }

  /** Why telnes isn't sure that `found` is `song`. */
  function whyText(song, found) {
    if (found.why === 'length') {
      if (!found.dur || !song.dur) return 'Its length isn’t known, so it can’t be compared.';
      const d = Math.round(found.dur - song.dur);
      if (!d) return 'The length is a little different.';
      if (Math.abs(d) <= 10) return `It’s ${Math.abs(d)} seconds ${d > 0 ? 'longer' : 'shorter'}.`;
      return d > 0 ? `It’s ${clock(d)} longer: maybe the album version.` : `It’s ${clock(-d)} shorter: maybe the radio edit.`;
    }
    return {
      guest: 'One of them names another guest.',
      artist: 'By someone else, but it names the artist.',
      video: 'Found only as a video. Check that the channel is the artist’s.',
      take: 'Maybe another version of it.',
      name: 'The name is written differently.',
    }[found.why] || 'telnes isn’t sure it’s the same song.';
  }

  // ---------- the first choice: with telnes, or with Tune My Music ----------
  function howLongText(ms, count) {
    if (!(ms > 0)) return '';
    const about = PlCopy.leftText(ms).replace(/ left$/, '') || 'A few seconds';
    return count > 1 ? `${about} for these ${count} songs` : count === 1 ? about + ' for this song' : about;
  }
  function choose(body, { to, count, ms, ours, theirs }) {
    const root = make('div', 'plr plr-ways');
    root.setAttribute('aria-live', 'off');
    const way = (id, title, lines, extra, button) => {
      const card = make('section', 'plr-way');
      // (telnes' own logo beside a sign for "opens a website": Tune My Music's terms don't let others use its logo.)
      const sign = make(id === 'plrOurs' ? 'img' : 'span', 'plr-sign');
      if (id === 'plrOurs') { sign.src = 'icon.png'; sign.alt = ''; } else sign.append(svgIcon('open', 'ic'));
      const head = make('h3', 'plr-wayname', title);
      head.id = id;
      card.setAttribute('aria-labelledby', id);
      const line = make('div', 'plr-wayhead');
      line.append(sign, head);
      card.append(line, ...lines.map((t) => make('p', 'plr-waytext', t)));
      if (extra) card.append(make('p', 'plr-waytime', extra));
      card.append(button);
      return card;
    };
    const theirLines = ['Usually quicker for long lists, and free for up to 500 songs.', 'It’s another company’s website, and you sign in to both services there.'];
    root.append(
      way('plrOurs', 'With telnes', [to === 'yt' ? 'Everything stays in telnes, and you check the songs it isn’t sure about.' : 'Pick one of your Spotify playlists, and check the songs telnes isn’t sure about.', ...(ms > 0 ? [] : ['Long lists take longer this way.'])], howLongText(ms, count), btn('Use telnes', 'btn primary', ours)),
      way('plrTheirs', 'With Tune My Music', theirLines, count > 500 ? `This list has ${count} songs.` : '', btn('Use Tune My Music', 'btn', theirs)),
    );
    body.replaceChildren(root);
  }

  // ---------- before going to Tune My Music ----------
  let tmmTo = 'yt';
  const tmm = () => document.getElementById('tmmDialog');
  function askTuneMyMusic(to) {
    tmmTo = to;
    document.getElementById('tmmAfter').textContent = to === 'yt'
      ? 'When it’s done, open the new playlist in telnes and choose “Keep the same as a Spotify playlist” in its “…” menu. telnes then keeps the two the same for free, without Tune My Music, whenever you press “Check for changes”.'
      : 'When it’s done, choose “Use telnes” here and pick the new playlist. telnes then keeps the two the same for free, without Tune My Music, whenever you press “Check for changes”.';
    tmm().showModal();
  }
  if (tmm()) {
    document.getElementById('tmmNo').addEventListener('click', () => tmm().close());
    document.getElementById('tmmYes').addEventListener('click', () => { send('openTuneMyMusic', 0, tmmTo); tmm().close(); });
  }

  // ---------- a playlist with that name is there already ----------
  function sameName(body, { title, lists, name: free, taken, use, make: makeNew }) {
    const root = make('div', 'plr'), ways = make('div', 'plr-ways');
    root.setAttribute('aria-live', 'off');
    const intro = make('p', 'plr-intro', `You already have a playlist called “${title}” on YouTube Music.`);
    intro.dataset.tr = '';
    const card = (head, line) => { const c = make('section', 'plr-way'); c.append(make('h3', 'plr-wayname', head), make('p', 'plr-waytext', line)); ways.append(c); return c; };
    if (lists.length) {
      const c = card(lists.length === 1 ? 'Use that one' : 'Use one of those', 'telnes adds only the songs that are missing, and keeps the two the same.');
      lists.forEach((l, i) => {
        const row = make('div', 'plr-own'), n = l.count === 1 ? '1 song' : l.count + ' songs';
        row.append(make('span', 'plr-waytime', n), btn('Use this playlist', i ? 'btn' : 'btn primary', () => use(l), `Use this playlist: ${title}, ${n}`));
        c.append(row);
      });
    }
    const c = card('Make a new one', 'Give it another name, so you can tell them apart.');
    const form = make('form', 'plr-nameform'), input = make('input', 'text'), error = make('p', 'plr-nameerror'), go = make('button', lists.length ? 'btn' : 'btn primary', 'Make a new one');
    input.type = 'text';
    input.maxLength = 100;
    input.value = free;
    input.setAttribute('aria-label', 'Name of the new playlist');
    error.setAttribute('role', 'alert');
    go.type = 'submit';
    form.append(input, error, go);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = input.value.trim();
      error.textContent = !text ? 'Give it a name.' : taken(text) ? 'You have a playlist with that name too.' : '';
      if (error.textContent) input.focus(); else makeNew(text);
    });
    c.append(form);
    root.append(intro, ways);
    body.replaceChildren(root);
  }

  // ---------- while telnes works ----------
  /** The small button above the player while the window is hidden: `p`: { what, done, total }, or null for none. */
  function pill(p, open) {
    const b = document.getElementById('plPill');
    b.hidden = !p;
    if (!p) return;
    b.onclick = open;
    const [what, count, dots] = b.children, put = (el, text) => { if (el.plr !== text) { el.plr = text; el.textContent = text; } };
    put(what, p.what);
    put(count, p.total ? `${Math.min(p.done, p.total)} of ${p.total}` : '');
    dots.hidden = !p.total;
    const on = p.total ? p.done / p.total * dots.children.length : 0;
    [...dots.children].forEach((d, i) => d.classList.toggle('on', i < on));
  }

  // Two staggered rows of dots (the telnes halftone): the done part swells toward its front, the rest is small and grey.
  const STEP = 6, SIZES = 8;
  function drawBar(p) {
    const width = p.bar.clientWidth;
    if (!width) return;
    const count = Math.floor((width - 14) / (STEP / 2)), front = count * p.share;
    const d = Array.from({ length: SIZES }, () => '');
    let track = '';
    for (let i = 0; i < count; i++) {
      const at = `M${7 + i * (STEP / 2) + 1} ${i % 2 ? 15 : 9}h.01`;
      if (i < front) d[Math.min(SIZES - 1, Math.floor((i / front) ** 2 * SIZES))] += at;
      else track += at;
    }
    p.dots.forEach((path, i) => path.setAttribute('d', d[i]));
    p.track.setAttribute('d', track);
  }
  function progressView(body) {
    let p = body.plrProgress;
    if (p && p.root.parentNode === body) return p;
    const root = make('div', 'plr plr-progress');
    root.setAttribute('aria-live', 'off');
    const bar = make('div', 'plr-bar'), svg = shape('svg', { width: '100%', height: 24, 'aria-hidden': 'true' });
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-valuemin', '0');
    const track = shape('path', { class: 'plr-track' });
    const dots = Array.from({ length: SIZES }, (_, i) => shape('path', { class: 'plr-dot', 'stroke-width': (1.8 + i * (3.6 / (SIZES - 1))).toFixed(2) }));
    svg.append(track, ...dots);
    bar.append(svg);
    p = body.plrProgress = { root, bar, track, dots, share: 0, seen: {}, what: make('p', 'plr-what'), count: make('p', 'plr-count'), left: make('p', 'plr-eta'), note: make('p', 'plr-note'), sr: make('p', 'plr-sr') };
    p.sr.setAttribute('aria-live', 'polite');
    root.append(p.what, p.count, bar, p.left, p.note, p.sr);
    body.replaceChildren(root);
    new ResizeObserver(() => drawBar(p)).observe(bar);
    return p;
  }
  function progress(body, { what = '', done = 0, total = 0, ms = 0, note = '' }) {
    const p = progressView(body);
    // (Kept in English to compare: on screen it may be another language.)
    const put = (key, el, text) => { if (p.seen[key] !== text) { p.seen[key] = text; el.textContent = text; } };
    const fresh = p.seen.what !== what;
    put('what', p.what, what);
    put('count', p.count, total ? `${Math.min(done, total)} of ${total}` : '');
    put('left', p.left, PlCopy.leftText(ms));
    put('note', p.note, note);
    if (fresh) p.bar.setAttribute('aria-label', what);
    p.bar.setAttribute('aria-valuemax', String(total));
    p.bar.setAttribute('aria-valuenow', String(Math.min(done, total)));
    const share = total ? Math.min(1, done / total) : 0;
    if (share !== p.share || fresh) { p.share = share; drawBar(p); }
    // (Said aloud at the start and at each quarter, not at every song.)
    const quarter = Math.floor(share * 4);
    if (fresh) { p.quarter = quarter; p.sr.textContent = what; } else if (quarter > p.quarter) { p.quarter = quarter; p.sr.textContent = `${quarter * 25}% done`; }
  }

  // ---------- the review ----------
  let nextId = 1;
  function show(body, model, { isNew, failed = 0, guard, changed, search, again }) {
    const root = make('div', 'plr plr-review');
    root.setAttribute('aria-live', 'off');
    const result = make('h3', 'plr-result'), left = make('p', 'plr-left'), sr = make('p', 'plr-sr');
    sr.setAttribute('aria-live', 'polite');
    const say = (text) => { sr.textContent = ''; setTimeout(() => { sr.textContent = text; }, 30); };
    const checks = new Set(); // (what depends on the other rows' choices: run after each one)

    const head = () => {
      const c = PlReviewModel.counts(model, failed);
      const text = c.total ? `${c.ready} of ${c.total} are ready` : 'Nothing to add';
      const parts = [c.open ? `${c.open} ${c.open === 1 ? 'needs' : 'need'} a look` : '', c.missing ? `${c.missing} ${c.missing === 1 ? 'wasn’t' : 'weren’t'} found` : ''].filter(Boolean);
      const rest = parts.length ? parts.join(', ') + '.' : model.review.length || model.missing.length ? 'Nothing left to look at.' : '';
      if (result.plr !== text) { result.textContent = text; result.plr = text; }
      left.textContent = rest;
      left.hidden = !rest;
    };
    const refresh = () => { head(); for (const f of checks) f(); };
    const decided = () => { changed(); refresh(); say(result.plr); };

    const top = make('div', 'plr-top');
    top.append(result, left);
    if (!isNew && model.both) top.append(make('p', 'plr-calm', model.both === 1 ? '1 song is in both already.' : `${model.both} songs are in both already.`));
    if (isNew) top.append(make('p', 'plr-calm', 'Your Spotify playlist isn’t changed.'));
    if (failed) top.append(make('p', 'plr-calm', failed === 1 ? '1 song couldn’t be looked up this time; it will be next time.' : `${failed} songs couldn’t be looked up this time; they will be next time.`));
    root.append(top);

    const section = (title, line) => {
      const s = make('section', 'plr-section');
      s.append(make('h3', 'plr-h', title));
      if (line) s.append(make('p', 'plr-calm', line));
      root.append(s);
      return s;
    };

    // A "Use this" for one find: off while it goes with another song.
    function useButton(row, found, pick, text, label) {
      const wrap = make('span', 'plr-use'), why = make('span', 'plr-taken');
      const b = btn(text, 'btn small', () => pick(found), label);
      why.id = 'plrt' + nextId++;
      const check = () => {
        if (!wrap.isConnected && wrap.plr) { checks.delete(check); return; }
        wrap.plr = wrap.isConnected;
        const taken = PlReviewModel.taken(model, row, found.id);
        const line = taken === 'there' ? 'Already goes with another song' : taken ? 'Chosen for another song' : '';
        if (why.plr !== line) { why.textContent = line; why.plr = line; }
        why.hidden = !line;
        b.setAttribute('aria-disabled', String(!!line));
        if (line) b.setAttribute('aria-describedby', why.id); else b.removeAttribute('aria-describedby');
      };
      wrap.append(b, why);
      checks.add(check);
      check();
      return wrap;
    }

    // One find in a list: the song, why it isn't sure, and its button.
    function findRow(row, found, pick) {
      const li = make('li', 'plr-find'), main = make('div', 'plr-findmain');
      main.append(songBox(found, row.side));
      if (found.why) main.append(make('p', 'plr-why', found.why === 'video' ? 'Check that the channel is the artist’s.' : whyText(row.song, found)));
      li.append(main, useButton(row, found, pick, 'Use this', 'Use this: ' + songName(found)));
      return li;
    }

    // The person's own search for one song.
    function searchPanel(row, pick, close) {
      const panel = make('div', 'plr-search'), form = make('form', 'plr-searchform');
      const input = make('input', 'text');
      input.type = 'search';
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.value = (row.song.title + ' ' + String(row.song.artist || '').split(/\s*,\s*/)[0]).trim();
      input.placeholder = 'Song and artist';
      input.setAttribute('aria-label', 'Search for ' + songName(row.song));
      const go = make('button', 'btn small', 'Search');
      go.type = 'submit';
      const status = make('p', 'plr-status'), list = make('ul', 'plr-finds');
      status.hidden = true;
      let run = 0;
      const tell = (text) => { status.textContent = text; status.hidden = !text; if (text) say(text); };
      form.append(input, go);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text || go.getAttribute('aria-disabled') === 'true') return;
        const mine = ++run;
        go.setAttribute('aria-disabled', 'true');
        list.replaceChildren();
        tell('Searching…');
        let got = null;
        try { got = await search(row.side, text); } catch { got = null; }
        if (mine !== run) return;
        go.removeAttribute('aria-disabled');
        if (!got) { tell('That search didn’t go through. Try again in a moment.'); return; }
        if (!got.length) { tell('Nothing found. Try fewer words.'); return; }
        tell('');
        list.replaceChildren(...got.map((s) => findRow(row, s, pick)));
        say(got.length === 1 ? '1 result' : `${got.length} results`);
      });
      // (Escape closes the search, not the whole window.)
      panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
      panel.append(form, status, list);
      panel.input = input;
      return panel;
    }

    // A button that opens a panel under the row. The panel is built at its first opening and kept.
    function opener(cls, text, label, li, build) {
      let panel = null;
      const b = btn(text, cls, () => set(!panel || panel.hidden), label);
      if (cls.includes('plr-fold')) b.append(svgIcon('expand', 'ic'));
      b.setAttribute('aria-expanded', 'false');
      const set = (on) => {
        if (on && !panel) { panel = build(() => { set(false); b.focus(); }); li.append(panel); }
        panel.hidden = !on;
        b.setAttribute('aria-expanded', String(on));
        // (The search has a "Search" button of its own: this one says what it does now.)
        if (text === 'Search') { b.textContent = on ? 'Close search' : text; b.setAttribute('aria-label', (on ? 'Close search: ' : 'Search: ') + label.slice('Search: '.length)); }
        if (on && panel.input) { panel.input.focus(); panel.input.select(); }
        if (on) panel.scrollIntoView({ block: 'nearest' });
      };
      return b;
    }

    /** One song that waits for the person: in "Needs a look" (`look`) with what was found, else not found. */
    function songRow(row, look) {
      const li = make('li', look ? 'plr-row' : 'plr-row plr-missing');
      const pair = !!(row.item && row.item.op === 'pair');
      const here = PlReviewModel.other(row.side), who = songName(row.song);
      const set = (pick, no) => {
        row.pick = pick;
        row.no = no;
        draw();
        decided();
        const to = li.querySelector('[data-first]');
        if (to) to.focus();
      };
      const pick = (found) => set(found, false);
      const change = () => { const b = btn('Change', 'btn small', () => set(null, false), 'Change: ' + who); b.dataset.first = ''; return b; };
      function folded() {
        const done = make('div', 'plr-done'), text = make('div', 'plr-text');
        const song = row.pick || row.song;
        text.append(make('span', 'plr-state', row.pick ? (pair ? 'Same song' : 'Chosen') : pair ? 'Not the same' : 'Skipped'),
          name('span', 'plr-title', song.title), name('span', 'plr-by', song.artist || ''));
        done.append(cover(song, row.pick ? row.side : here, 60), text, change());
        if (row.pick) done.classList.add('on');
        return done;
      }
      function draw() {
        if (row.pick || row.no) {
          if (look) { li.replaceChildren(folded()); return; }
          const was = make('div', 'plr-line');
          was.append(songBox(row.song, here));
          li.replaceChildren(was, folded());
          return;
        }
        if (!look) {
          const line = make('div', 'plr-line');
          const open = opener('btn small', 'Search', 'Search: ' + who, li, (close) => searchPanel(row, pick, close));
          open.dataset.first = '';
          line.append(songBox(row.song, here), open);
          li.replaceChildren(line);
          return;
        }
        const found = row.options[0];
        const both = make('div', 'plr-pair');
        both.append(songBox(row.song, here, { size: 120, where: true }), songBox(found, row.side, { size: 120, where: true }));
        const acts = make('div', 'plr-acts');
        const use = useButton(row, found, pick, pair ? 'Same song' : 'Use this', (pair ? 'Same song: ' : 'Use this: ') + songName(found));
        const skip = btn(pair ? 'Not the same' : 'Skip', 'btn small', () => set(null, true), (pair ? 'Not the same: ' : 'Skip: ') + who);
        use.firstChild.dataset.first = '';
        acts.append(use, skip);
        if (!pair) {
          acts.append(make('span', 'spacer'));
          if (row.options.length > 1) {
            acts.append(opener('plr-quiet plr-fold', 'Other finds', 'Other finds: ' + who, li, () => {
              const list = make('ul', 'plr-finds');
              list.append(...row.options.slice(1).map((s) => findRow(row, s, pick)));
              return list;
            }));
          }
          acts.append(opener('plr-quiet', 'Search', 'Search: ' + who, li, (close) => searchPanel(row, pick, close)));
        }
        li.replaceChildren(both, make('p', 'plr-why', whyText(row.song, found)), acts);
      }
      draw();
      return li;
    }

    if (model.review.length) {
      const list = make('ul', 'plr-rows');
      list.append(...model.review.map((r) => songRow(r, true)));
      section('Needs a look').append(list);
    }
    if (model.missing.length) {
      const s = section('Not found', 'These stay where they are; nothing is taken away for that.');
      const list = make('ul', 'plr-list');
      list.append(...model.missing.map((r) => songRow(r, false)));
      s.append(list);
      if (again) s.append(btn('Look again for these', 'btn small plr-again', () => again()));
    }

    // A song with a tick: `check` can turn it off (it goes with another song now).
    function tickRow(entry, label, extra) {
      const li = make('li', 'plr-tickrow'), lab = make('label', 'plr-tick'), box = make('input', 'plr-check');
      const song = entry.item.song;
      box.type = 'checkbox';
      box.checked = entry.on;
      box.setAttribute('aria-label', label + songName(song));
      box.addEventListener('change', () => { entry.on = box.checked; changed(); refresh(); });
      lab.append(box, songBox(song, entry.item.side));
      if (extra) lab.append(extra);
      li.append(lab);
      return { li, box };
    }
    if (model.remove.length || model.many.length) {
      const s = section('To take away');
      // (Each side has its own guard: one can start ticked while the other doesn't.)
      for (const [rows, line] of [[model.remove, 'Untick a song to keep it.'],
        [model.many, `${guard} or more songs went from one side at once, or telnes isn’t sure they were taken away, so these start unticked. Tick the ones to take away on the other side too.`]]) {
        if (!rows.length) continue;
        const list = make('ul', 'plr-list');
        list.append(...rows.map((r) => tickRow(r, 'Take away: ', make('span', 'plr-from', 'From ' + SIDE[r.item.side])).li));
        s.append(make('p', 'plr-calm plr-group', line), list);
      }
    }

    if (model.ready.length) {
      const s = make('section', 'plr-section'), n = model.ready.length;
      let list = null;
      const words = () => `${list && !list.hidden ? 'Hide' : 'Show'} the ${n === 1 ? 'ready song' : n + ' ready songs'}`;
      const label = make('span', '', words());
      const toggle = btn('', 'plr-readybar plr-fold', () => {
        if (!list) {
          list = make('ul', 'plr-list plr-ready' + (isNew ? ' oneway' : ''));
          list.hidden = true;
          const made = model.ready.map((r) => {
            const off = make('span', 'plr-taken', 'Chosen for another song');
            const { li, box } = tickRow(r, 'Include: ', off);
            const check = () => {
              const held = [...model.review, ...model.missing].some((x) => x.side === r.item.side && x.pick && x.pick.id === r.item.song.id);
              box.disabled = held;
              off.hidden = !held;
              if (held && r.on) { r.on = box.checked = false; changed(); head(); }
            };
            checks.add(check);
            check();
            return li;
          });
          list.append(...made);
          s.append(list);
        }
        list.hidden = !list.hidden;
        label.textContent = words();
        toggle.setAttribute('aria-expanded', String(!list.hidden));
      });
      toggle.setAttribute('aria-expanded', 'false');
      toggle.append(label, svgIcon('expand', 'ic'));
      s.append(toggle);
      root.append(s);
    }

    root.append(sr);
    body.replaceChildren(root);
    body.scrollTop = 0;
    refresh();
  }

  return { choose, askTuneMyMusic, sameName, pill, progress, show };
})();
