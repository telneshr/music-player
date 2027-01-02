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

  // A Spotify song says so with Spotify's mark, first in the row of labels under its name. (After the name
  // it wasn't level with it, and beside one on two lines it stood far off to the right.)
  const serviceMark = make('span', 'npmark npx');
  serviceMark.title = 'Spotify';
  serviceMark.append(svgIcon('spotify'));
  npl.querySelector('.flags').prepend(serviceMark);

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

  // The songs before and after, beside the cover (Shelf); the bar under it.
  const shelf = added('div'), dock = added('div');
  shelf.id = 'npShelf';
  dock.id = 'npDock';
  npl.append(dock);
  view.prepend(shelf);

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
  const fromSpotify = (t) => t.src === 'sp' || !!t.spotify; // (a mixed playlist's song, or one of Spotify's queue)
  function cover(img, art) {
    img.removeAttribute('src');
    if (safeArt(art)) setCover(img, art, 544, videoOfStill(safeArt(art)));
    img.classList.toggle('noart', !safeArt(art));
  }

  // Where the covers of the songs beside this one stand: on the Next card, or left and right of the main one (Shelf).
  // Kept for a moment after they change, as the list can move on just before the song does.
  const PLACES_MS = 1500;
  let places = [];
  const placesNow = () => [upArt, ...shelf.querySelectorAll('[data-at="1"] img, [data-at="-1"] img')].map((img) => Motion.snapshot(img)).filter(Boolean);
  function notePlaces() {
    const now = performance.now();
    places = [...placesNow().map((x) => ({ ...x, at: now })), ...places.filter((x) => now - x.at < PLACES_MS)];
  }
  const placeOf = (art) => [...placesNow(), ...places.filter((x) => performance.now() - x.at < PLACES_MS)].find((x) => samePicture(x.src, art));

  function drawUp(s) {
    const t = around.next[0];
    const canRadio = around.note === 'end' && s.source !== 'spotify' && !offline && !!currentItem().id;
    if (!changed('up', [t && t.title, t && t.artist, t && t.art, around.note, canRadio])) return;
    notePlaces();
    if (t) Motion.fade(upSong);
    upSong.hidden = !t;
    upNote.hidden = !!t || !around.note;
    up.classList.toggle('blank', !t && !around.note); // (the volume takes the room)
    if (t) {
      cover(upArt, t.art);
      upArt.classList.toggle('spotifyart', fromSpotify(t));
      upTitle.textContent = [ArtistNames.song(t.title, t.artist), ArtistNames.once(t.artist)].filter(Boolean).map(latinName).join(' · ');
      upSong.title = upTitle.textContent;
      return;
    }
    setText(upWords, around.note === 'dj' ? 'Up next' : 'Nothing after this song');
    upSay.hidden = around.note !== 'dj';
    setText(upSay, 'The DJ picks as it goes');
    radio.hidden = !canRadio;
  }

  // Playing one of the others. (Spotify can't go straight back to a song, so there those are only shown.)
  function jumpTo(t, d, mix) {
    if (mix) {
      const at = d > 0 ? mix.at + d : mix.songs.slice(0, mix.at).findLastIndex((e) => UpNext.same(e, t));
      return at >= 0 ? () => Mixes.jumpTo(at) : null;
    }
    const row = d > 0 ? t : queueNow.find((q) => !fromSpotify(q) && !fromSpotify(t) && q.id === t.id);
    return row && row.index !== undefined ? () => send('jump', row.index, row.id) : null;
  }

  // (Spotify's covers aren't to be cropped or dimmed: playing.css shows them whole and at full strength.)
  function drawShelf(s) {
    const mix = typeof Mixes !== 'undefined' ? Mixes.running : null;
    const sides = !s.title ? [] : [
      ...around.prev.slice(0, 2).map((t, i) => [-(i + 1), t]),
      ...around.next.slice(0, 2).map((t, i) => [i + 1, t]),
    ];
    if (!changed('shelf', [!!mix && mix.at, sides.map(([d, t]) => [d, t.id, t.title, t.art, t.index])])) return;
    notePlaces();
    const old = new Map([...shelf.children].map((e) => [e.dataset.key, e])), kept = new Set();
    sides.forEach(([d, t]) => {
      const key = fromSpotify(t) ? 'sp:' + t.title : String(t.id || t.title); // (Spotify's ids are places in its list)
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
      disc.classList.toggle('sp', fromSpotify(t));
      disc.run = d === 1 ? () => view.querySelector('.npcontrols [data-cmd="next"]').click() : jumpTo(t, d, mix);
      disc.tabIndex = disc.run ? 0 : -1;
      disc.title = songName(t.title, t.artist);
      disc.setAttribute('aria-label', disc.title);
    });
    [...shelf.children].forEach((e) => { if (!kept.has(e)) e.remove(); });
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
    colours = top ? { accent: `hsl(${top.hue} ${sat}% 70%)`, tone: Theme.coverTone(pixels) } : null;
    paint();
  }

  // The accent goes on this screen only (not on its lyrics: Theme.wordColour): the rest of the app keeps the theme's.
  let painted = '';
  function paint() {
    const full = document.body.classList.contains('biglyrics');
    const on = look !== 'simple' && !full && colours;
    for (const [name, value] of [['--accent', on && colours.accent], ['--tone', on && colours.tone]]) {
      if (value) view.style.setProperty(name, value); else view.style.removeProperty(name);
    }
    const want = on ? colours.accent : document.documentElement.style.getPropertyValue('--accent');
    if (painted !== want) { painted = want; SeekBar.refresh(); }
  }

  // ---------- following the song ----------
  // What was heard before the song playing, since this list started (also while another look is chosen).
  let heard = [], playingNow = null, listNow = [], mixNow = null;
  // (The last few are kept for the next start, with the song they came before: the shelf's left side stood empty then.)
  let keptBefore = stored('heardBefore', null), keptFor = '';
  function follow(s) {
    if (!s.title) return;
    const mix = typeof Mixes !== 'undefined' && Mixes.running ? Mixes.running.songs : null;
    const now = { id: s.id, title: s.title, artist: s.artist, art: state.art || '', src: s.source === 'spotify' ? 'sp' : 'yt' };
    if (playingNow && !UpNext.same(playingNow, now)) {
      heard = UpNext.trail(heard, playingNow, now, mix || mixNow ? mix === mixNow || [{ title: '' }] : listNow);
      listNow = [];
    }
    playingNow = now;
    mixNow = mix;
    if (keptBefore) {
      const back = UpNext.trailKept(keptBefore, now);
      if (back.length && !heard.length) heard = back;
      if (back.length || s.playing) keptBefore = null;
    }
    if (s.playing && keptFor !== now.id + now.title) {
      keptFor = now.id + now.title;
      store('heardBefore', { of: { id: now.id, title: now.title }, songs: Stats.on ? heard.slice(0, 3) : [] });
    }
    // (Only a list that has this song as its current one: the next list can arrive before its song does.)
    const at = queueNow.find((t) => t.selected);
    if (at && UpNext.same(at, now)) listNow = queueNow.concat(autoNow.items || []);
  }

  function draw() {
    const s = last;
    if (!s || look === 'simple') return;
    const mix = typeof Mixes !== 'undefined' ? Mixes.running : null;
    around = UpNext.around({
      title: s.title, id: s.id, spotify: s.source === 'spotify', dj: !!dj, resuming, repeat: s.repeat,
      atEnd: view.querySelector('.npcontrols [data-cmd="next"]').getAttribute('aria-disabled') === 'true',
      mix, queue: queueNow, auto: autoNow, trail: heard,
    });
    drawUp(s);
    drawShelf(s);
    drawNoWords();
    if (!s.title) drawNothing();
    sample(state.art || '');
    paint();
  }

  function onState(s, djNow) {
    follow(s);
    last = s;
    dj = djNow;
    // (How Spotify's covers are treated: shown whole, unblurred, nothing on them.)
    // (Also one waiting to carry on after a restart: its look changed when play was pressed, 2026-12-23.)
    const spotify = s.source === 'spotify' || (resuming && !!lastSong && lastSong.source === 'spotify');
    document.body.dataset.cover = spotify && !SpotifyCovers.free ? 'plain' : '';
    draw();
  }
  // The choice about Spotify's covers changed (Settings).
  function recolour() {
    Object.keys(drawn).forEach((k) => delete drawn[k]);
    if (last) onState(last, dj);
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
    resized();
  }
  // The lyrics and the visualizer have new sizes.
  function resized() {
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

  return { onState, choose, recolour, placeOf };
})();
