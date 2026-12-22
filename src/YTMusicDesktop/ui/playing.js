'use strict';

// The three other Playing screens. They are today's screen rearranged by playing.css: the same
// buttons, the same state, the same greying-out rules. This file adds only what they show besides,
// and the choice in Settings. With "Simple" (today's screen) nothing here changes anything.
const PlayingScreen = (() => {
  const LOOKS = { simple: 'Simple', cards: 'Two cards', cover: 'Big cover', shelf: 'Shelf' };
  const view = $('view-playing'), npl = view.querySelector('.npl'), npinfo = view.querySelector('.npinfo');
  let look = LOOKS[stored('playingScreen', 'simple')] ? stored('playingScreen', 'simple') : 'simple';
  let last = null, dj = 0, around = { prev: [], next: [], note: '' };
  const drawn = {}; // (what each added part shows now, so nothing is redrawn without a change)
  const changed = (part, value) => { const v = JSON.stringify(value); if (drawn[part] === v) return false; drawn[part] = v; return true; };

  const added = (tag, cls, text) => make(tag, cls ? cls + ' npx' : 'npx', text);
  const button = (cls, text, run) => { const b = make('button', cls, text); b.type = 'button'; if (run) b.addEventListener('click', run); return b; };
  const iconButton = (id, icon, label, run) => {
    const b = button('ib npx', null, run);
    b.id = id;
    b.title = label;
    b.setAttribute('aria-label', label);
    b.append(svgIcon(icon, 'ic'));
    return b;
  };

  // The heart's group, with a button for the rest of what can be done with the song.
  const acts = make('span', 'npacts'), like = $('like'), download = $('npDownload'), mini = npinfo.querySelector('[data-mini]');
  const sleep = npinfo.querySelector('.sleepbtn'); // (sleeptimer.js)
  const more = iconButton('npMore', 'more', 'More', () => {
    if (more.getAttribute('aria-disabled') === 'true') return;
    const r = more.getBoundingClientRect();
    openCurrentMenu(r.left, r.bottom);
  });
  like.before(acts);
  acts.append(like, more, download, ...(sleep ? [sleep] : []), mini);

  // Where the song comes from.
  const head = added('div');
  head.id = 'npHead';
  const dot = make('span', 'npsrc'), fromWords = make('span', 'npfromwords'), fromName = make('b', 'npfromname'), place = make('span', 'npat');
  fromName.dataset.notr = '';
  head.append(dot, fromWords, fromName, place);
  npl.prepend(head);

  // The next song (Two cards), with the mini player beside the volume.
  const up = added('div');
  up.id = 'npUp';
  const upSong = button('npupsong', null, () => view.querySelector('.npcontrols [data-cmd="next"]').click());
  const upArt = make('img', 'npupart'), upText = make('span', 'npuptext'), upTitle = make('b', 'npuptitle');
  upArt.alt = '';
  upTitle.dataset.notr = '';
  upText.append(make('small', '', 'Next'), upTitle);
  upSong.append(upArt, upText);
  const upNote = make('span', 'npupnote'), upWords = make('small'), upSay = make('b', 'npupsay');
  const radio = button('textbtn', 'Start radio from it', () => {
    const id = currentItem().id;
    if (id) send('play', 0, JSON.stringify({ watchEndpoint: { videoId: id, playlistId: 'RDAMVM' + id, params: 'wAEB' } }));
  });
  upNote.append(upWords, upSay, radio);
  up.append(upSong, upNote);
  const miniAgain = iconButton('npMini', 'mini', 'Mini player', () => mini.click());
  npl.append(up, miniAgain);

  // How often the song has been played (your own plays, stats.js).
  const plays = added('span');
  plays.id = 'npPlays';
  plays.hidden = true;
  view.querySelector('.flags').append(plays);

  // The songs before and after, beside the cover (Shelf); the bar under it; the shade over the big cover.
  const shelf = added('div'), dock = added('div'), veil = added('div');
  shelf.id = 'npShelf';
  dock.id = 'npDock';
  veil.id = 'npVeil';
  npl.append(dock);
  view.prepend(shelf, veil);

  // Nothing playing: something to carry on with.
  const nothing = added('div');
  nothing.id = 'npNothing';
  const wall = make('div', 'npwall');
  const carryOn = make('p', '', 'Pick up where you left off.');
  nothing.append(make('h2', '', 'Nothing playing'), carryOn, wall);
  view.append(nothing);

  // No lyrics: the visualizer is up by itself, with the way to add them under it.
  const noWords = added('div');
  noWords.id = 'npNoLyrics';
  const noWordsSays = make('span'), addWords = button('btn', 'Add or write the lyrics', () => $('tabl').click());
  noWords.append(noWordsSays, addWords);
  $('visPane').append(noWords);

  // ---------- what the added parts show ----------
  function cover(img, art) {
    img.removeAttribute('src');
    if (safeArt(art)) setCover(img, art, 544);
    img.classList.toggle('noart', !safeArt(art));
  }

  function drawHead(s) {
    const spotify = s.source === 'spotify';
    const name = s.title && !resuming ? playingFrom(s) : '';
    const mix = typeof Mixes !== 'undefined' ? Mixes.running : null;
    const at = mix ? `${mix.at + 1} of ${mix.count}` : '';
    const source = dj ? 'Spotify’s DJ' : spotify ? 'Spotify' : 'YouTube Music';
    if (!changed('head', [name, at, source])) return;
    dot.classList.toggle('spotify', spotify);
    dot.title = source;
    setText(fromWords, name ? 'Playing from' : source);
    fromName.textContent = name;
    place.textContent = at;
  }

  function drawUp(s) {
    const t = around.next[0];
    const canRadio = around.note === 'end' && s.source !== 'spotify' && !offline && !!currentItem().id;
    if (!changed('up', [t && t.title, t && t.artist, t && t.art, around.note, canRadio])) return;
    upSong.hidden = !t;
    upNote.hidden = !!t || !around.note;
    up.classList.toggle('blank', !t && !around.note); // (the volume takes the room)
    if (t) {
      cover(upArt, t.art);
      upArt.classList.toggle('spotifyart', t.src === 'sp');
      upTitle.textContent = [t.title, t.artist].filter(Boolean).map(latinName).join(' · ');
      upSong.title = upTitle.textContent;
      return;
    }
    setText(upWords, around.note === 'dj' ? 'Up next' : 'Nothing after this song');
    upSay.hidden = around.note !== 'dj';
    setText(upSay, 'The DJ picks as it goes');
    radio.hidden = !canRadio;
  }

  // (Spotify's covers aren't to be covered or dimmed, so its songs get no neighbours on the shelf,
  // in a mixed playlist too. The shelf stops there, rather than show a later song as the next one.)
  function drawShelf(s) {
    const mix = typeof Mixes !== 'undefined' && !!Mixes.running;
    const shown = (list) => { const at = list.findIndex((t) => t.src === 'sp'); return list.slice(0, at < 0 ? 2 : Math.min(at, 2)); };
    const sides = s.source === 'spotify' || !s.title ? [] : [
      ...shown(around.prev).map((t, i) => [-(i + 1), t]),
      ...shown(around.next).map((t, i) => [i + 1, t]),
    ];
    if (!changed('shelf', [mix, sides.map(([d, t]) => [d, t.id, t.title, t.art, t.index])])) return;
    const old = new Map([...shelf.children].map((e) => [e.dataset.key, e])), kept = new Set();
    sides.forEach(([d, t]) => {
      const key = String(t.id || t.title);
      // (The same song can be on both sides, as with a repeating queue: each place gets its own.)
      let disc = old.get(key);
      if (!disc || kept.has(disc)) {
        disc = button('npdisc');
        disc.dataset.key = key;
        const img = make('img');
        img.alt = '';
        disc.append(img);
        cover(img, t.art);
        disc.addEventListener('click', () => disc.run && disc.run());
        shelf.append(disc);
      }
      kept.add(disc);
      disc.dataset.at = d;
      // The queue can jump to any song; a mixed playlist only goes on.
      disc.run = d === 1 ? () => view.querySelector('.npcontrols [data-cmd="next"]').click() : !mix ? () => send('jump', t.index, t.id) : null;
      disc.tabIndex = disc.run ? 0 : -1;
      disc.title = latinName(t.title || '');
      disc.setAttribute('aria-label', disc.title);
    });
    [...shelf.children].forEach((e) => { if (!kept.has(e)) e.remove(); });
  }

  function drawPlays(s) {
    if (!changed('plays', [s.id, s.title, Stats.on])) return;
    const n = Stats.on && s.title ? Stats.counter()({ ids: [s.id], title: s.title, artist: s.artist || '' }) : 0;
    plays.hidden = !n;
    setText(plays, n ? `Played ${n}×` : '');
  }

  function drawNothing() {
    const lists = homeRecent.slice(0, 3);
    if (!changed('nothing', lists.map((i) => [i.title, i.art]))) return;
    setText(carryOn, lists.length ? 'Pick up where you left off.' : 'Pick a song to start');
    wall.replaceChildren(...lists.map((item) => {
      const b = button('nplist', null, () => playList(item));
      const img = make('img'), name = make('span', '', item.title);
      img.alt = '';
      name.dataset.notr = '';
      setItemCover(img, item, 544);
      b.append(img, name);
      return b;
    }));
  }

  function drawNoWords() {
    const api = lyricsApi();
    const kind = api && api.engine.key ? api.engine.model.kind : '';
    const which = kind === 'none' || kind === 'instrumental' ? kind : '';
    if (!changed('words', which)) return;
    noWords.hidden = !which;
    setText(noWordsSays, which === 'instrumental' ? 'This song has no words to show' : 'No lyrics for this song');
    addWords.hidden = which !== 'none';
  }

  // ---------- the colour of the cover ----------
  let artOf = null, colours = null;
  async function sample(art) {
    if (art === artOf) return;
    artOf = art;
    const pixels = art ? await Theme.coverPixels(art) : null;
    if (artOf !== art) return;
    const [top] = pixels ? Theme.coverHues(pixels) : [];
    const sat = top ? Math.round(Math.max(68, Math.min(92, top.sat))) : 0;
    colours = top ? { accent: `hsl(${top.hue} ${sat}% 70%)`, tone: `hsl(${top.hue} ${Math.round(sat * .6)}% 22%)` } : null;
    paint();
  }

  // The accent goes on this screen only (and its lyrics): the rest of the app keeps the theme's.
  let painted = '';
  function paint() {
    const full = document.body.classList.contains('biglyrics');
    const on = look !== 'simple' && !full && colours;
    for (const [name, value] of [['--accent', on && colours.accent], ['--tone', on && colours.tone]]) {
      if (value) view.style.setProperty(name, value); else view.style.removeProperty(name);
    }
    const want = on ? colours.accent : document.documentElement.style.getPropertyValue('--accent');
    const doc = lyricsFrame.contentDocument;
    if (want && doc && doc.documentElement && doc.documentElement.style.getPropertyValue('--fill') !== want) doc.documentElement.style.setProperty('--fill', want);
    if (painted !== want) { painted = want; SeekBar.refresh(); }
  }

  // ---------- following the song ----------
  function draw() {
    const s = last;
    if (!s || look === 'simple') return;
    const mix = typeof Mixes !== 'undefined' ? Mixes.running : null;
    around = UpNext.around({
      title: s.title, id: s.id, spotify: s.source === 'spotify', dj: !!dj, resuming, repeat: s.repeat,
      atEnd: view.querySelector('.npcontrols [data-cmd="next"]').getAttribute('aria-disabled') === 'true',
      mix, queue: queueNow, auto: autoNow,
    });
    drawHead(s);
    drawUp(s);
    drawShelf(s);
    drawNoWords();
    drawPlays(s);
    if (!s.title) drawNothing();
    sample(state.art || '');
    paint();
  }

  function onState(s, djNow) {
    last = s;
    dj = djNow;
    // (How Spotify's covers are treated: shown whole, unblurred, nothing on them.)
    document.body.dataset.cover = s.source === 'spotify' ? 'plain' : '';
    draw();
  }

  // ---------- choosing ----------
  function choose(key) {
    look = key;
    store('playingScreen', key);
    document.body.dataset.playing = key;
    Object.keys(drawn).forEach((k) => delete drawn[k]);
    artOf = null;
    mark();
    if (key === 'simple') paint(); else draw();
    // The lyrics and the visualizer have new sizes.
    setTimeout(() => {
      if (lyricsFrame.contentWindow) lyricsFrame.contentWindow.dispatchEvent(new Event('resize'));
      Vis.refresh();
      SeekBar.refresh();
    }, 60);
  }

  const row = make('div', 'setrow block'), text = make('span', 'settext'), name = make('span', 'setname', 'Playing screen'), group = make('div', 'playpick');
  name.id = 'playingPickName';
  group.id = 'playingPick';
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-labelledby', name.id);
  text.append(name);
  row.append(text, group);
  $('themeGrid').closest('.setrow').after(row);
  const tiles = Object.entries(LOOKS).map(([key, label]) => {
    const tile = button('playtile', null, () => choose(key));
    tile.dataset.playingPick = key;
    tile.setAttribute('role', 'radio');
    const picture = make('span', 'playview pv-' + key);
    picture.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 5; i++) picture.append(make('i'));
    tile.append(picture, make('span', '', label));
    group.append(tile);
    return tile;
  });
  function mark() {
    tiles.forEach((t) => {
      const on = t.dataset.playingPick === look;
      t.setAttribute('aria-checked', String(on));
      t.tabIndex = on ? 0 : -1;
    });
  }
  // Arrow keys go from one to the next, choosing it, as in any group where only one can be on.
  group.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    e.stopPropagation(); // (left and right would otherwise also move through the song)
    const keys = Object.keys(LOOKS), next = (keys.indexOf(look) + step + keys.length) % keys.length;
    choose(keys[next]);
    tiles[next].focus();
  });

  document.body.dataset.playing = look;
  mark();
  // Full screen and a change of theme both colour things again: put this screen's colour back.
  const again = () => { if (look !== 'simple') paint(); };
  new MutationObserver(again).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  new MutationObserver(again).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
  // (The queue can arrive between two reports of the song.)
  if (window.chrome && window.chrome.webview) window.chrome.webview.addEventListener('message', (e) => { if (e.data && e.data.type === 'queue') setTimeout(draw, 0); });

  return { onState, choose };
})();
