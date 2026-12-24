'use strict';

// "Encore 2026": the year in music as pages to click through, from telnes' own listening numbers, YouTube Music and
// Spotify together. The counting is in wrappedcount.js, the dots behind the pages in wrappeddots.js. Opened from
// the Stats page, and in December and January from a line on Home that can be turned off. Nothing leaves the PC,
// and nothing here writes to the stats. The idea it's drawn from: the concert is over, the lights go down, and there's
// one more round. The lit pages are the accent colour, the dark ones the room, and the last one has a single light.
const Wrapped = (() => {
  const Say = WrappedSay, SPOTIFY = /^https:\/\/[^/]*(\.scdn\.co|\.spotifycdn\.com)\//;
  const LINE_DAYS = 92; // a line of dots has one for each day up to here, and one for each week after

  // ---------- words, numbers and dates, as the language has them ----------
  const locale = () => (I18N.lang === 'hr' ? 'hr-HR' : 'en-GB');
  const num = (n) => Math.round(n).toLocaleString(locale());
  const noon = (day) => new Date(day + 'T12:00:00');
  // (A day stays beside its month, and an hour beside its minutes, where a line ends.)
  const dateText = (day, long = false) => new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'long', ...(long ? { weekday: 'long' } : {}) }).format(noon(day)).replace(/(\d\.?) /, '$1\u00a0');
  // (2024 began on a Monday.)
  const weekdayName = (i, width) => { const n = new Intl.DateTimeFormat(locale(), { weekday: width }).format(new Date(2024, 0, 1 + i, 12)); return n[0].toUpperCase() + n.slice(1); };
  const time = (secs) => { const t = Stats.timeText(secs); return /\d/.test(t) ? t.replace(/ /g, '\u00a0') : t; };
  // The time of a whole year is said in hours; a short one to the minute.
  const longTime = (secs) => (secs >= 36000 ? Say.hours(Math.round(secs / 3600), num(secs / 3600)) : time(secs));
  const titleOf = (song) => ArtistNames.song(song.title, song.artist);

  // ---------- pieces of a page ----------
  const text = (tag, cls, words) => make(tag, cls, words);
  const name = (tag, cls, words) => { const e = make(tag, cls, words); e.dataset.notr = ''; e.title = words; return e; }; // (a song or an artist: never translated)
  const box = (cls, ...inside) => { const e = make('div', cls); e.append(...inside.filter(Boolean)); return e; };
  function cover(song, size) {
    const img = make('img', 'wrcover' + (SPOTIFY.test(song.art) ? ' sp' : ''));
    img.alt = '';
    img.draggable = false;
    img.src = NO_COVER;
    setCover(img, song.art, size, isSpotifyId(song.id) ? '' : song.id);
    return img;
  }
  const songLine = (song, i, under) => box('wrsong', make('span', 'wrrank', String(i)), cover(song, 120), box('wrsongtext', name('span', 'wrt1', titleOf(song)), name('span', 'wrt2', song.artist)), text('span', 'wrcount', under));

  // Days for a line of dots: one each, or a week together in a long year.
  function units(days, value, label) {
    if (days.length <= LINE_DAYS) return { weeks: false, items: days.map((d) => ({ value: value(d), label: value(d) ? `${dateText(d.day)}: ${label(value(d))}` : '' })) };
    const items = [];
    for (let i = 0; i < days.length; i += 7) {
      const week = days.slice(i, i + 7), sum = week.reduce((s, d) => s + value(d), 0);
      items.push({ value: sum, label: sum ? `${dateText(week[0].day)} – ${dateText(week[week.length - 1].day)}: ${label(sum)}` : '' });
    }
    return { weeks: true, items };
  }
  // The line itself: a place for the dots, and the first and last day under it.
  function strip(days, value, label) {
    const u = units(days, value, label), art = make('div', 'wrline');
    const ends = box('wrends', name('span', '', dateText(days[0].day)), text('span', 'wrkey', u.weeks ? Say.weekDots : Say.dayDots), name('span', '', dateText(days[days.length - 1].day)));
    return { art, foot: box('wrstrip', art, ends), dots: (at) => WrappedDots.line(u.items, at(art)) };
  }

  // ---------- the pages: each gives { room, node, dots(at) }; begin leaves out those without numbers ----------
  // room: 'dark' or 'accent'. dots: where the dots go, `at` being an element's place on the screen.
  const PAGES = {
    intro(y) {
      const art = make('div', 'wrart'), both = !!y.split;
      const go = make('button', 'btn wrgo', 'Show me');
      go.type = 'button';
      go.addEventListener('click', next);
      const years = made.years.length > 1 ? box('wryears', ...made.years.map((x) => {
        const b = make('button', 'chip' + (x === y.year ? ' on' : ''), String(x));
        b.type = 'button';
        b.setAttribute('aria-pressed', String(x === y.year));
        b.addEventListener('click', () => { if (x !== y.year) begin(x); });
        return b;
      })) : null;
      // ("Encore" is written in dots above it.)
      const title = name('h2', 'wrh wryear', String(y.year));
      title.title = '';
      title.setAttribute('aria-label', Say.name(y.year));
      const node = box('wrpage wrintro', art, box('wrtext', title, text('p', 'wrlead', Say.meaning), text('p', 'wrp', Say.range(dateText(y.from), dateText(y.to))), both ? text('p', 'wrp', Say.services(true)) : null, box('wracts', go, years)));
      return { room: 'accent', node, dots: (at) => WrappedDots.letters('Encore', at(art)) };
    },

    time(y) {
      const items = y.days.map((d) => ({ value: d.secs, weekday: WrappedCount.weekday(d.day), mark: d === y.biggest, label: d.secs ? `${dateText(d.day, true)}: ${time(d.secs)}` : '' }));
      const wide = WrappedDots.weeksIn(items) > 14, art = make('div', 'wrart');
      const big = text('h2', 'wrh wrbig', longTime(y.secs));
      const biggest = box('wrlegend', make('span', 'wrdot'), text('span', '', Say.biggest(dateText(y.biggest.day, true), time(y.biggest.secs))));
      const node = box('wrpage wrtime' + (wide ? ' wide' : ''),
        box('wrtext', big, text('p', 'wrlead', Say.playsOfSongs(y.plays, num(y.plays), y.songCount, num(y.songCount))), y.musicDays > 1 ? text('p', 'wrp', Say.perDay(time(y.perMusicDay))) : null, y.musicDays > 1 ? biggest : null),
        box('wrside', art, box('wrends', name('span', '', dateText(y.from)), text('span', 'wrkey', Say.dayDots), name('span', '', dateText(y.to)))));
      return { room: 'dark', node, dots: (at) => WrappedDots.calendar(items, at(art)), shown: () => countUp(big, y.secs) };
    },

    songs(y) {
      const [top, ...rest] = y.songs.slice(0, 5), line = strip(y.days, (d) => (top.days.get(d.day) || { plays: 0 }).plays, (n) => Say.plays(n, num(n)));
      const onDays = [...top.days.values()].filter((d) => d.plays).length;
      const node = box('wrpage wrtop',
        cover(top, 544),
        box('wrtext', text('h2', 'wrsub', Say.topSong), name('p', 'wrh wrname', titleOf(top)), name('p', 'wrlead', top.artist), text('p', 'wrp', Say.playsAndTime(top.plays, num(top.plays), time(top.secs))), text('p', 'wrp', Say.daysOfSong(onDays, num(onDays))),
          box('wrlist', ...rest.map((s, i) => songLine(s, i + 2, Say.plays(s.plays, num(s.plays)))))),
        line.foot);
      return { room: 'dark', node, dots: line.dots };
    },

    artists(y) {
      const top = y.artists.slice(0, 5);
      const sizes = top.map((a) => Math.max(0.42, Math.sqrt(a.secs / top[0].secs)));
      const discs = top.map((a, i) => {
        const disc = make('div', 'wrdisc');
        disc.style.setProperty('--size', String(sizes[i]));
        disc.append(name('span', 'wrletter', [...a.name][0].toUpperCase()));
        showArtist(disc, a);
        return box('wrartist', box('wrdiscbox', disc), text('span', 'wrrank', String(i + 1)), name('span', 'wrt1', a.name), text('span', 'wrt2', time(a.secs)));
      });
      const node = box('wrpage wrartists', box('wrtext', text('h2', 'wrh', Say.topArtists), text('p', 'wrp', Say.artistsOf(num(y.artistCount)))), box('wrdiscs', ...discs));
      // (A column as wide as its circle's share: a narrow window then makes them all smaller alike.)
      node.querySelector('.wrdiscs').style.gridTemplateColumns = sizes.map((s) => `minmax(0, ${s}fr)`).join(' ');
      return { room: 'dark', node, artists: top, dots: (at) => discs.map((d) => { const r = at(d.querySelector('.wrdisc')); return { x: r.x + r.w / 2, y: r.y + r.h / 2, r: r.w / 2, tone: 'full' }; }) };
    },

    finds(y) {
      const f = y.finds;
      const [top, ...rest] = f.list, line = strip(f.days, (d) => d.count, (n) => Say.newSongs(n, num(n)));
      line.foot.querySelector('.wrkey').textContent = '';
      const node = box('wrpage wrtop wrfinds',
        cover(top, 544),
        box('wrtext', text('h2', 'wrh', Say.finds(f.songs, num(f.songs))), text('p', 'wrp', Say.findsText), f.artists ? text('p', 'wrp', Say.findsArtists(f.artists, num(f.artists))) : null,
          box('wrfind', text('p', 'wrsub', Say.find), name('p', 'wrt0', titleOf(top)), name('p', 'wrt2', top.artist), text('p', 'wrp', Say.since(dateText(top.firstPlay), top.plays, num(top.plays)))),
          box('wrlist', ...rest.slice(0, 2).map((s, i) => songLine(s, i + 2, Say.plays(s.plays, num(s.plays)))))),
        line.foot, f.warmUp ? text('p', 'wrsmall', Say.warmUp) : null);
      return { room: 'dark', node, dots: line.dots };
    },

    week(y) {
      const w = y.week;
      const top = w.best.average, spots = w.days.map(() => make('div', 'wrday7'));
      const node = box('wrpage wrweek', box('wrtext', text('h2', 'wrh', Say.weekday(weekdayName(w.best.weekday, 'long'))), text('p', 'wrlead', Say.weekdayText(time(w.best.average), weekdayName(w.least.weekday, 'long'), time(w.least.average)))),
        box('wrseven', ...w.days.map((d, i) => box('wrone' + (d === w.best ? ' best' : ''), spots[i], box('wrlabel', name('span', 'wrt1', weekdayName(d.weekday, 'short')), text('span', 'wrt2', time(d.average)))))));
      return { room: 'accent', node, dots: (at) => w.days.map((d, i) => { const r = at(spots[i]); return { x: r.x + r.w / 2, y: r.y + r.h / 2, r: Math.max(2, WrappedDots.sizeOf(d.average, top, 0.08) * Math.min(r.w, r.h) * 0.48), tone: 'full' }; }) };
    },

    streak(y) {
      const s = y.streak;
      const art = make('div', 'wrart');
      const node = box('wrpage wrstreak', box('wrtext', text('h2', 'wrh wrbig', s.every && s.length > 6 ? Say.everyDay : Say.streak(num(s.length))), text('p', 'wrlead', Say.streakText(dateText(s.from), dateText(s.to))), s.every ? null : text('p', 'wrp', Say.musicDays(num(s.musicDays), num(s.of)))), art);
      return { room: 'dark', node, dots: (at) => WrappedDots.rows(s.days.map((d) => ({ value: d.secs, label: `${dateText(d.day, true)}: ${time(d.secs)}` })), at(art)) };
    },

    split(y) {
      const s = y.split;
      // (Heard here only from a later day on: said, or the parts would seem to be of the whole time.)
      const late = [s.sp, s.yt].find((x) => WrappedCount.between(y.from, x.first) > 7);
      const yt = make('div', 'wrcluster'), sp = make('div', 'wrcluster');
      const logo = (id) => { const l = $(id).querySelector('svg').cloneNode(true); l.setAttribute('aria-hidden', 'true'); return l; };
      const half = (art, id, service, part) => box('wrhalf', art, name('p', 'wrh', (part.percent / 100).toLocaleString(locale(), { style: 'percent' })), box('wrservice', logo(id), name('span', 'wrt1', service)), text('p', 'wrt2', time(part.secs)));
      const node = box('wrpage wrsplit', box('wrtext', text('h2', 'wrh', Say.split), text('p', 'wrlead', Say.both(s.both, num(s.both))), text('p', 'wrp', Say.splitText), late ? text('p', 'wrp', Say.firstOn(late === s.sp ? 'Spotify' : 'YouTube Music', dateText(late.first))) : null),
        box('wrhalves', half(yt, 'openPage', 'YouTube Music', s.yt), half(sp, 'openSpotify', 'Spotify', s.sp)));
      return { room: 'dark', node, dots: (at) => {
        const a = at(yt), b = at(sp), more = Math.max(s.yt.percent, s.sp.percent), step = Math.min(a.w, a.h) / (2 * (0.565 * Math.sqrt(more) + 0.2));
        return [...WrappedDots.cluster(s.yt.percent, a.x + a.w / 2, a.y + a.h / 2, step, 'full'), ...WrappedDots.cluster(s.sp.percent, b.x + b.w / 2, b.y + b.h / 2, step, 'mark')];
      } };
    },

    surprise(y) {
      const s = y.surprise;
      const art = make('div', 'wrart');
      const song = s.song && box('wrsong wrthis', cover(s.song, 240), box('wrsongtext', name('span', 'wrt0', titleOf(s.song)), name('span', 'wrt2', s.song.artist)));
      const dot = (value) => ({ value });
      const kinds = {
        oneDay: () => ({ head: Say.oneDay(num(s.times)), body: Say.oneDayText(dateText(s.day, true)), dots: (r) => WrappedDots.rows(Array.from({ length: s.times }, () => dot(1)), r) }),
        cameBack: () => ({ head: Say.cameBack(num(s.gap)), body: Say.cameBackText(dateText(s.left), dateText(s.back)), dots: (r) => WrappedDots.rows([dot(1), ...Array.from({ length: s.gap }, () => dot(0.09)), dot(1)], r) }),
        steady: () => {
          const lit = new Set(s.lit);
          return { head: Say.steady(num(s.count)), body: Say.steadyText(num(y.musicDays)), dots: (r) => WrappedDots.calendar(y.days.map((d) => ({ value: lit.has(d.day) ? 1 : 0, weekday: WrappedCount.weekday(d.day), label: lit.has(d.day) ? `${dateText(d.day)}: ${Say.plays(s.song.days.get(d.day).plays, num(s.song.days.get(d.day).plays))}` : '' })), r) };
        },
        once: () => ({ head: Say.once(num(s.count)), body: Say.onceText(num(s.of)), dots: (r) => WrappedDots.rows(Array.from({ length: s.of }, (_, i) => dot(i < s.count ? 1 : 0.09)), r) }),
        oneArtist: () => ({ head: Say.oneArtist(num(s.percent)), body: Say.oneArtistText, dots: (r) => WrappedDots.rows(Array.from({ length: 100 }, (_, i) => dot(i < s.percent ? 1 : 0.09)), r) }),
      };
      const k = kinds[s.kind]();
      const node = box('wrpage wrsurprise', box('wrtext', text('h2', 'wrh', k.head), song || (s.artist ? name('p', 'wrt0', s.artist.name) : null), text('p', 'wrlead', k.body)), art);
      return { room: 'accent', node, dots: (at) => k.dots(at(art)) };
    },

    summary(y) {
      const canvas = make('canvas', 'wrposter');
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', Say.summary(y.year));
      const save = make('button', 'btn primary', 'Save picture');
      save.type = 'button';
      save.disabled = true;
      const ready = WrappedPoster.draw(canvas, y, { num, time: longTime, date: dateText, title: titleOf, artistPic });
      ready.then(() => { save.disabled = false; });
      save.addEventListener('click', () => {
        const picture = canvas.toDataURL('image/png');
        send('savePicture', 0, JSON.stringify({ name: Say.name(y.year), picture: picture.slice(picture.indexOf(',') + 1) }));
      });
      const node = box('wrpage wrsummary', canvas, box('wrtext', text('h2', 'wrh', Say.summary(y.year)), text('p', 'wrp', Say.summaryText), box('wracts', save)));
      return { room: 'dark', node, dots: () => [] };
    },

    // The room is dark but for one light, all the dots together, and the song of the year stands in it.
    encore(y) {
      const [song] = y.songs, light = box('wrlight', cover(song, 544));
      const play = make('button', 'btn primary', 'Play'), again = make('button', 'btn', 'Start again');
      play.type = again.type = 'button';
      play.prepend(svgIcon('play'));
      play.addEventListener('click', () => { close(); playSong(song); });
      again.addEventListener('click', () => show(0));
      const node = box('wrpage wrencore', light, box('wrtext', text('h2', 'wrh', Say.encore), text('p', 'wrsub', Say.encoreText), name('p', 'wrt0', titleOf(song)), name('p', 'wrt2', song.artist), box('wracts', play, again)));
      return { room: 'dark', node, dots: (at) => { const r = at(light); return [{ x: r.x + r.w / 2, y: r.y + r.h / 2, r: r.w / 2, tone: 'full' }]; } };
    },
  };
  const ORDER = ['intro', 'time', 'songs', 'artists', 'finds', 'week', 'streak', 'split', 'surprise', 'summary', 'encore'];

  // As a song clicked on the Stats page plays.
  function playSong(song) {
    if (isSpotifyId(song.id)) playSpotifyId({ id: song.id, artist: song.artist });
    else playItem({ id: song.id, title: song.title, subtitle: song.artist, art: song.art, endpoint: { watchEndpoint: { videoId: song.id } } });
  }

  // ---------- artists' own pictures, as on the Stats page ----------
  // (An album's cover isn't put in a circle: Spotify's have to stay whole. Without a picture the first letter stands there.)
  const artistPic = (a) => { const p = a.pic || (a.browseId && (artistPics()[a.browseId] || {}).art); return p ? safeArt(p) : ''; };
  function showArtist(disc, a) {
    const url = artistPic(a);
    if (!url || disc.querySelector('img')) return;
    const img = make('img', 'wrface');
    img.alt = '';
    img.draggable = false;
    img.addEventListener('load', () => disc.classList.add('has'));
    img.src = url.replace(/=w\d+-h\d+/, '=w400-h400').replace(/=s\d+/, '=s400');
    disc.append(img);
  }
  function askArtists(page) {
    if (testCopy || !page.artists || page.artists.every((a) => !a.browseId || artistPic(a))) return;
    fetchArtistPics(page.artists, { isConnected: false, children: [] })
      .then(() => page.node.querySelectorAll('.wrdisc').forEach((d, i) => showArtist(d, page.artists[i])), () => {});
  }

  // The hours run up to where they stand, once.
  function countUp(el, secs) {
    if (calm.matches || secs < 36000) return;
    const began = performance.now(), page = at;
    const step = (now) => {
      const t = Math.min(1, Math.max(0, now - began) / 1100); // (a frame's own time can be a little before `began`)
      if (page !== at || !win.open) { el.textContent = longTime(secs); return; }
      el.textContent = t < 1 ? Say.hours(0, num(secs / 3600 * (1 - (1 - t) ** 4))) : longTime(secs);
      if (t < 1) requestAnimationFrame(step);
    };
    step(began);
  }

  // ---------- the window ----------
  const calm = Motion.calm;
  const win = make('dialog', 'wr');
  win.id = 'wrapped';
  win.tabIndex = -1;
  win.setAttribute('aria-label', 'Encore');
  const canvas = make('canvas', 'wrcanvas'), stage = make('div', 'wrstage'), tip = make('div', 'wrtip');
  canvas.setAttribute('aria-hidden', 'true');
  stage.setAttribute('aria-live', 'polite');
  tip.hidden = true;
  const button = (cls, icon, label, run) => {
    const b = make('button', cls);
    b.type = 'button';
    b.append(svgIcon(icon));
    b.title = label;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', run);
    return b;
  };
  const closeB = make('button', 'btn wrclose', 'Close');
  closeB.type = 'button';
  closeB.prepend(svgIcon('close'));
  const fullB = button('ib round', 'fullscreen', 'Full screen', () => setFull(!full));
  const prevB = button('ib round wrprev', 'expand', 'Previous page', () => prev()), nextB = button('ib round wrnext', 'expand', 'Next page', () => next());
  const steps = make('div', 'wrsteps');
  win.append(canvas, stage, tip, box('wrbar', closeB, steps, box('wrnav', fullB, prevB, nextB)));
  document.body.append(win);
  const dots = WrappedDots.engine(canvas);

  let made = null, pages = [], at = 0, page = null, full = false, wheelAt = 0, source = null;

  function tonesOf(room) {
    const look = getComputedStyle(document.documentElement), c = (v, or) => dots.colour(look.getPropertyValue(v) || or);
    const accent = c('--accent', '#ffd23f'), bg = c('--bg', '#121212'), white = c('--text', '#f4f4f5'), ink = c('--ink', '#111');
    return room === 'accent' ? { room: accent, full: ink, track: dots.mix(accent, ink, 0.3), mark: ink }
      : { room: bg, full: accent, track: dots.mix(bg, white, 0.24), mark: white };
  }
  const placeOf = (el) => { const r = el.getBoundingClientRect(), b = win.getBoundingClientRect(); return { x: r.left - b.left, y: r.top - b.top, w: r.width, h: r.height }; };

  function show(i, still = false) {
    const to = Math.max(0, Math.min(pages.length - 1, i));
    const old = page;
    at = to;
    // (Made anew each time, so its entrance runs again.)
    page = PAGES[pages[at]](made);
    win.dataset.room = page.room;
    win.dataset.page = pages[at];
    stage.replaceChildren(page.node);
    tip.hidden = true;
    dots.go(page.dots(placeOf), tonesOf(page.room), { still: still || !old, dark: page.room === 'dark' });
    [...steps.children].forEach((b, k) => { b.classList.toggle('on', k === at); b.classList.toggle('past', k < at); if (k === at) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); });
    prevB.disabled = at === 0;
    nextB.disabled = at === pages.length - 1;
    if (document.activeElement === document.body || (document.activeElement && document.activeElement.disabled)) win.focus();
    askArtists(page);
    if (page.shown) page.shown();
  }
  function next() { if (at < pages.length - 1) show(at + 1); }
  function prev() { if (at > 0) show(at - 1); }

  function setFull(on) {
    if (on === full) return;
    full = on;
    send('fullscreen', on ? 1 : 0);
    setIcon(fullB.querySelector('svg'), on ? 'fullscreen-exit' : 'fullscreen');
    fullB.title = on ? 'Leave full screen' : 'Full screen';
    fullB.setAttribute('aria-label', fullB.title);
  }

  // Everything telnes counted, with which years have enough in them.
  const today = () => new Date().toLocaleDateString('sv');
  const NAMES = { nameOf: (s) => Stats.nameOf(s), same: (a, b) => Stats.sameAtHome(a, b), isSpotify: isSpotifyId, fold: foldName, once: ArtistNames.once };
  const countYear = (from, year) => WrappedCount.year({ ...from, year, names: NAMES });
  async function gather() {
    const from = { days: await Stats.everyDay(), songs: Stats.songs(), today: today() };
    return { from, years: WrappedCount.yearsOf(from.days).filter((y) => countYear(from, y).ready) };
  }

  function begin(year) {
    made = { ...countYear(source.from, year), years: source.years };
    pages = ORDER.filter((p) => (p === 'artists' ? made.artists.length >= 3 : ['finds', 'week', 'streak', 'split', 'surprise'].includes(p) ? made[p] : true));
    steps.replaceChildren(...pages.map((p, i) => {
      const b = make('button', 'wrstep');
      b.type = 'button';
      b.setAttribute('aria-label', `Page ${i + 1} of ${pages.length}`);
      b.addEventListener('click', () => show(i));
      return b;
    }));
    show(0);
  }

  /** Opens the year (the one to show now, or `year`). `given`: made-up numbers, to look at the pages with. */
  async function open(year, given) {
    if (win.open) return;
    source = given ? { from: given, years: WrappedCount.yearsOf(given.days).filter((y) => countYear(given, y).ready) } : await gather();
    if (win.open) return;
    const y = source.years.includes(year) ? year : source.years.includes(WrappedCount.yearFor(source.from.today)) ? WrappedCount.yearFor(source.from.today) : source.years[0];
    if (!y) { toast('There isn\'t enough to show yet. Play some more music first.'); return; }
    await document.fonts.load('800 100px Manrope', String(y)).catch(() => {});
    if (win.open) return; // (clicked twice)
    before = document.activeElement;
    document.body.classList.add('wropen');
    all('.app > :not(.topbar)').forEach((e) => { e.inert = true; });
    win.show();
    dots.fit();
    page = null;
    at = 0;
    win.focus();
    begin(y);
    send('log', 0, 'wrapped opened, pages ' + pages.length);
  }
  let before = null;
  function close() {
    if (!win.open) return;
    setFull(false);
    win.close();
    dots.stop();
    stage.replaceChildren();
    steps.replaceChildren();
    page = made = source = null;
    document.body.classList.remove('wropen');
    all('.app > :not(.topbar)').forEach((e) => { e.inert = false; });
    if (before && before.isConnected) before.focus({ preventScroll: true });
    before = null;
  }

  closeB.addEventListener('click', close);
  // A click on the page itself turns it: back on the left quarter, else on.
  stage.addEventListener('click', (e) => {
    if (e.target.closest('button') || String(getSelection())) return;
    if (e.clientX < win.clientWidth / 4) prev(); else next();
  });
  win.addEventListener('wheel', (e) => {
    const now = performance.now();
    if (now - wheelAt < 450 || Math.abs(e.deltaY) < 8) { if (Math.abs(e.deltaY) >= 8) wheelAt = Math.max(wheelAt, now - 300); return; }
    wheelAt = now;
    if (e.deltaY > 0) next(); else prev();
  }, { passive: true });
  stage.addEventListener('pointermove', (e) => {
    const b = win.getBoundingClientRect(), s = dots.moving ? null : dots.near(e.clientX - b.left, e.clientY - b.top);
    tip.hidden = !s;
    if (!s) return;
    tip.textContent = s.label;
    const half = tip.offsetWidth / 2 + 8;
    tip.style.left = Math.max(half, Math.min(b.width - half, s.x)) + 'px';
    tip.style.top = s.y - s.r - 8 + 'px';
  });
  stage.addEventListener('pointerleave', () => { tip.hidden = true; });
  // (telnes' own keys are quiet while a dialog is open: onKey.)
  window.addEventListener('keydown', (e) => {
    if (!win.open || e.ctrlKey || e.altKey || e.metaKey) return;
    const onButton = e.target.closest && e.target.closest('button');
    const run = { ArrowRight: next, PageDown: next, ArrowDown: next, ArrowLeft: prev, PageUp: prev, ArrowUp: prev, Backspace: prev, Home: () => show(0), End: () => show(pages.length - 1),
      Escape: close, f: () => setFull(!full), F: () => setFull(!full), F11: () => setFull(!full), ...(onButton ? {} : { ' ': next, Enter: next }) }[e.key];
    if (!run) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) run();
  }, true);
  let sized = 0;
  new ResizeObserver(() => {
    if (!win.open || !page) return;
    cancelAnimationFrame(sized);
    sized = requestAnimationFrame(() => { if (!win.open || !page) return; dots.fit(); dots.go(page.dots(placeOf), tonesOf(page.room), { still: true }); });
  }).observe(win, { box: 'device-pixel-content-box' }); // (also when telnes is drawn larger: size.js)

  window.chrome.webview.addEventListener('message', (e) => {
    const m = e.data;
    if (m && m.type === 'pictureSaved') toast(m.file ? `Picture saved as ${m.file}` : 'The picture couldn\'t be saved. Try another folder.');
  });

  // ---------- the ways in ----------
  const statsB = make('button', 'btn small wrfromstats');
  statsB.type = 'button';
  statsB.hidden = true;
  statsB.addEventListener('click', () => open());
  document.querySelector('#view-stats .statshead .pageh').after(statsB);

  // On Home, in December and January only: one quiet line. Its X turns it off, and so does the switch in Settings.
  const line = make('div', 'wrinvite'), lineB = make('button', 'wrinvitego'), lineX = button('ib', 'close', 'Don\'t show this on Home', () => {
    setOnHome(false);
    toast('It stays off Home now. You find it on the Stats page.');
  });
  lineB.type = 'button';
  const lineT = make('span', 'wrinvitename'), lineS = make('span', 'wrinvitesub', 'Your year in music, one more time.');
  lineB.append(make('span', 'wrinvitedots'), box('wrinvitetext', lineT, lineS));
  lineB.addEventListener('click', () => open());
  line.hidden = true;
  line.append(lineB, lineX);
  $('homeRows').before(line);

  const onHome = () => $('wrappedOnHome').checked;
  let has = 0; // the year there's enough of, 0 for none
  const inSeason = () => ['12', '01'].includes(today().slice(5, 7));
  function draw() {
    const shown = has && Stats.on;
    statsB.hidden = !shown;
    line.hidden = !(shown && inSeason() && has === WrappedCount.yearFor(today()) && onHome());
    if (!shown) return;
    statsB.textContent = lineT.textContent = Say.name(has);
  }
  function setOnHome(on) {
    $('wrappedOnHome').checked = on;
    store('wrappedOnHome', on);
    draw();
  }
  $('wrappedOnHome').checked = stored('wrappedOnHome', true);
  $('wrappedOnHome').addEventListener('change', () => setOnHome(onHome()));

  // Told by app.js when a screen shows. The counting takes a moment, so it waits until nothing else is going on.
  let looked = '';
  function shown(view) {
    if (view !== 'stats' && !(view === 'home' && inSeason() && onHome() && looked !== today())) return;
    looked = today();
    requestIdleCallback(async () => {
      if (!Stats.on) { draw(); return; }
      try {
        const { years } = await gather(), y = WrappedCount.yearFor(today());
        has = years.includes(y) ? y : years[0] || 0;
      } catch (e) { console.warn('wrapped: not counted', e); has = 0; }
      draw();
    }, { timeout: 4000 });
  }

  return { open, close, show, shown, next, prev, get pages() { return pages; }, get at() { return at; } };
})();
