'use strict';

// The small telnes beside the guided setup (welcome.js): one picture that goes along with the steps and shows each
// choice as it is now, read from the settings themselves. The cover and the song are made up. It plays while it's
// looked at: the words light up in the letter effect chosen; with Animations off, or telnes out of sight, it stands.
const WelcomeStage = (() => {
  const WORD = 460, PAUSE = 700, END = 1800; // ms: a word, between two lines, before it begins again
  // The song's in the other language, so there is something to translate.
  const SONGS = {
    en: ['Papirni brodovi', [['Papirni brodovi niz našu ulicu', 'Paper boats along our street'], ['plove dok kiša broji do deset', 'sailing while the rain counts to ten'], ['i nitko ne pita tko je prvi', 'and nobody asks who came first']]],
    hr: ['Paper Boats', [['Paper boats along our street', 'Papirni brodovi niz našu ulicu'], ['sailing while the rain counts to ten', 'plove dok kiša broji do deset'], ['and nobody asks who came first', 'i nitko ne pita tko je prvi']]],
  };
  const COVER_ACCENT = '#ff9f7d'; // (the colour telnes would take from this cover)
  const lang = () => (window.I18N && I18N.lang === 'hr' ? 'hr' : 'en');

  // A halftone sun over water, drawn here: rows of dots that shrink towards the edge of the disc and the horizon.
  function cover() {
    let dots = '';
    for (let y = 0; y < 15; y++) for (let x = 0; x < 15; x++) {
      const px = 6 + x * 6.3 + (y % 2) * 3.15, py = 6 + y * 6.3, up = py < 58;
      const d = Math.hypot(px - 50, py - 46), r = up ? Math.max(0, 3.3 - Math.max(0, d - 14) * .13) : Math.max(0, 2.3 - Math.abs(px - 50) * .045 - (py - 58) * .02);
      if (r > .35) dots += `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${r.toFixed(2)}" fill="${up ? '#ffd9a8' : '#ff9f7d'}" opacity="${up ? 1 : .75}"/>`;
    }
    return `<svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="wstSky" x1="0" y1="0" x2=".5" y2="1"><stop offset="0" stop-color="#5b2a86"/><stop offset=".55" stop-color="#d9486e"/><stop offset="1" stop-color="#2b1b4d"/></linearGradient></defs><rect width="100" height="100" fill="url(#wstSky)"/>${dots}</svg>`;
  }

  let el = null, lines = [], timer = null, began = 0, madeFor = '', total = 0;
  const span = (cls, text) => { const e = make('span', cls, text || ''); e.dataset.notr = ''; return e; };

  function build() {
    const [title, song] = SONGS[lang()];
    const win = make('div', 'wstwin'), rail = make('div', 'wstrail'), now = make('div', 'wstnow'), words = make('div', 'wstlyrics'), sheet = make('div', 'wstsong'), lists = make('div', 'wstlists'), desk = make('div', 'wstdesk');
    const icon = make('img', 'wsticon');
    icon.src = 'icon.png';
    icon.alt = '';
    rail.append(icon, make('i'), make('i'), make('i'));
    const art = make('div', 'wstart');
    art.innerHTML = cover();
    const bar = make('div', 'wstbar spbar');
    now.append(art, span('wsttitle', title), span('wstby', 'telnes'), bar, withKids(make('div', 'wstkeys'), svgIcon('prev'), withKids(make('b'), svgIcon('pause')), svgIcon('next')));
    lines = [];
    let t = 300;
    for (const [text, tr] of song) {
      const line = make('p', 'wstline'), said = span('wstwords');
      const l = { el: line, from: t, words: [] };
      for (const w of text.split(' ')) {
        const e = span('wstword');
        const letters = [...w].map((c) => span('', c));
        e.append(...letters);
        said.append(e, ' ');
        l.words.push({ letters, from: t, each: WORD / w.length });
        t += WORD;
      }
      l.to = t;
      t += PAUSE;
      line.append(said, span('wsttr', tr));
      sheet.append(line);
      lines.push(l);
    }
    total = t + END;
    words.append(sheet);
    for (let i = 0; i < 6; i++) {
      const tile = make('div', 'wsttile'), id = i % 2 ? 'spotify' : 'youtube';
      tile.dataset.of = id;
      const mark = document.querySelector(id === 'spotify' ? '#openSpotify .splogo' : '#openPage .ytlogo').cloneNode(true);
      mark.classList.add('wstmark');
      tile.append(withKids(make('div', 'wsttileart wa' + i), mark), make('i'), make('i'));
      lists.append(tile);
    }
    const dock = icon.cloneNode();
    desk.append(make('i'), make('i'), make('i'), withKids(make('span', 'wstclock'), span('wstarrow', '^'), dock, span('', new Date().toLocaleTimeString('hr', { hour: '2-digit', minute: '2-digit' }))));
    win.append(rail, now, words, lists);
    el.replaceChildren(win, desk);
    madeFor = lang();
    began = performance.now();
  }

  // The words as they stand at a moment of the song.
  function light(t) {
    let at = lines[0];
    for (const l of lines) {
      const on = t >= l.from && t < l.to + PAUSE;
      l.el.classList.toggle('now', on);
      if (t >= l.from) at = l;
      l.el.classList.toggle('past', t >= l.to + PAUSE);
      for (const w of l.words) w.letters.forEach((c, i) => c.classList.toggle('on', t >= w.from + (el.dataset.effect === 'off' ? 0 : i * w.each)));
    }
    // Where they don't all fit, the line being sung moves up, as in the big one.
    const sheet = at.el.parentNode, over = sheet.offsetHeight - sheet.parentNode.offsetHeight;
    // (It stops just under the place where the lines above fade out.)
    const up = at.el.offsetTop - lines[0].el.offsetTop;
    const to = over > 1 && up ? `0 ${Math.round(parseFloat(getComputedStyle(sheet).fontSize) - up)}px` : '';
    if (sheet.dataset.to !== to) { sheet.dataset.to = to; sheet.style.translate = to; sheet.parentNode.classList.toggle('up', to !== ''); }
  }
  function tick() { if (!Motion.calm.matches) light((performance.now() - began) % total); }

  function show(where, step, account) {
    el = where;
    if (!el.firstChild || madeFor !== lang()) build();
    el.dataset.step = step;
    el.classList.toggle('yt', !!account.signedIn);
    el.classList.toggle('sp', !!account.spotifySignedIn);
    update();
    if (!timer) timer = setInterval(tick, 50);
  }

  /** The choices as they are now. */
  function update() {
    if (!el || !el.isConnected) return;
    if (madeFor !== lang()) build();
    const follow = $('followCover').checked;
    if (follow) el.style.setProperty('--accent', COVER_ACCENT); else el.style.removeProperty('--accent');
    el.classList.toggle('lit', $('roomMode').value !== 'off');
    el.classList.toggle('tr', $('showTr').checked);
    el.dataset.effect = $('letterEffect').value;
    el.querySelector('.wstbar').innerHTML = seekPreview($('barStyle').value);
    if (Motion.calm.matches) light(lines[1].words[3].from); // (a line half sung)
  }

  function stop() { clearInterval(timer); timer = null; if (el) el.replaceChildren(); }

  return { show, update, stop };
})();
