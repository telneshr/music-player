'use strict';

// The counting behind "Encore", the year in music (wrapped.js shows it). Only sums up what stats.js wrote down: for each
// day and song the seconds heard and the plays. There is no hour of the day in it, and nothing from before telnes
// began to count, so every result says from which day to which day it goes. No page, no storage: see
// tests/wrapped.test.cjs.
const WrappedCount = (() => {
  // What a year needs before there's anything to show, and each page before it means something.
  const LEAST = { secs: 3600, songs: 5 };
  const WARM_UP = 14; // days: at first every song is new to telnes, so nothing is called new yet
  const DAY = 86400000;

  // Days are written "2026-11-02". Counted at noon in UTC, so a clock change never makes a day longer.
  const at = (day) => Date.parse(day + 'T12:00:00Z');
  const plus = (day, n) => new Date(at(day) + n * DAY).toISOString().slice(0, 10);
  const between = (a, b) => Math.round((at(b) - at(a)) / DAY);
  const weekday = (day) => (new Date(at(day)).getUTCDay() + 6) % 7; // Monday is 0
  const isDay = (day) => /^\d{4}-\d\d-\d\d$/.test(day);
  function span(from, to) {
    const list = [];
    for (let d = from; d <= to; d = plus(d, 1)) list.push(d);
    return list;
  }

  // Names with a comma of their own, which else would be two artists.
  const WHOLE = new Set(['tylerthecreator', 'earthwindfire', 'earthwindandfire', 'crosbystillsnash', 'crosbystillsnashyoung', 'bloodsweattears', 'emersonlakepalmer', 'peterpaulandmary', 'peterpaulmary']);

  /** One entry for each song, whichever service or upload it was heard on.
      `names`: how stats.js compares songs ({ nameOf, same, isSpotify, fold, once }). */
  function songsOf(days, songs, names) {
    const heard = new Map(); // id → { secs, plays, days }
    for (const day of Object.keys(days).filter(isDay).sort()) {
      for (const [id, entry] of Object.entries(days[day] || {})) {
        const secs = Number(entry && entry[0]) || 0, plays = Number(entry && entry[1]) || 0;
        if (!songs[id] || !songs[id].t || (!secs && !plays)) continue;
        const h = heard.get(id) || { id, song: songs[id], secs: 0, days: [] };
        h.secs += secs;
        h.days.push([day, secs, plays]);
        heard.set(id, h);
      }
    }
    // The most heard first, so a song's own entry stands for it and not a video of it heard once.
    const byCore = new Map(), all = [];
    for (const h of [...heard.values()].sort((a, b) => b.secs - a.secs || (a.id < b.id ? -1 : 1))) {
      const core = names.nameOf(h.song).core, list = byCore.get(core) || [];
      let one = core && list.find((x) => x.parts.some((p) => names.same(p.song, h.song)));
      if (!one) {
        one = { parts: [] };
        all.push(one);
        byCore.set(core, [...list, one]);
      }
      one.parts.push(h);
    }
    return all;
  }

  // The part whose name and cover are shown: with a real cover rather than a still of the video.
  const isStill = (song) => /^https:\/\/[^/]*ytimg\.com\//.test(song.art || '');
  const faceOf = (parts) => parts.find((p) => p.song.art && !isStill(p.song)) || parts.find((p) => p.song.art) || parts[0];

  // Everyone on a song. YouTube Music names them one by one; Spotify writes "One, Two".
  function artistsOf(parts, known, names) {
    const linked = parts.map((p) => (p.song.ar || []).filter((a) => a && a.name)).find((list) => list.length);
    if (linked) return linked.map((a) => ({ name: a.name, browseId: a.browseId || '' }));
    const text = names.once(faceOf(parts).song.a || '').trim();
    if (!text) return [];
    if (known.has(names.fold(text)) || WHOLE.has(names.fold(text))) return [{ name: text, browseId: '' }];
    const pieces = text.split(/\s*,\s+/).filter(Boolean), list = [];
    for (let i = 0; i < pieces.length; i++) {
      // "Tyler, The Creator" among others.
      const two = pieces[i + 1] && pieces[i] + ', ' + pieces[i + 1];
      if (two && (known.has(names.fold(two)) || WHOLE.has(names.fold(two)))) { list.push(two); i++; continue; }
      // "One & Two" are two artists only when both are known apart: "Macklemore & Ryan Lewis" is one name.
      const split = pieces[i].split(/\s+&\s+/);
      if (split.length > 1 && !known.has(names.fold(pieces[i])) && split.every((s) => known.has(names.fold(s)))) list.push(...split);
      else list.push(pieces[i]);
    }
    return list.map((name) => ({ name, browseId: '' }));
  }

  /** The years there are days of, the newest first. */
  const yearsOf = (days) => [...new Set(Object.keys(days).filter((d) => isDay(d) && Object.keys(days[d] || {}).length).map((d) => Number(d.slice(0, 4))))].sort((a, b) => b - a);

  /** The year to show on a day: in January that's the one that just ended. */
  const yearFor = (today) => Number(today.slice(0, 4)) - (today.slice(5, 7) === '01' ? 1 : 0);

  /** Everything the pages say about one year. A part that would mean too little is null. */
  function year({ days, songs, year: y, today, names }) {
    const all = Object.keys(days).filter((d) => isDay(d) && d <= today && Object.keys(days[d] || {}).length).sort();
    const first = all[0] || '';
    const from = first > `${y}-01-01` ? first : `${y}-01-01`, to = today < `${y}-12-31` ? today : `${y}-12-31`;
    const none = { year: y, ready: false, soFar: false, wholeYear: false, from: '', to: '', secs: 0, plays: 0, songs: [], artists: [], days: [], songCount: 0, artistCount: 0, musicDays: 0, perMusicDay: 0, biggest: null, finds: null, week: null, streak: null, split: null, surprise: null };
    if (!first || from > to) return none;

    const past = Object.fromEntries(all.filter((d) => d <= to).map((d) => [d, days[d]]));
    const inYear = (d) => d >= from;
    const grouped = songsOf(past, songs, names);
    const known = new Set(grouped.flatMap((g) => g.parts.flatMap((p) => (p.song.ar || []).map((a) => names.fold(a.name || '')))).filter(Boolean));

    const perDay = new Map(span(from, to).map((d) => [d, { day: d, secs: 0, plays: 0 }]));
    const service = { yt: { secs: 0, plays: 0, first: '' }, sp: { secs: 0, plays: 0, first: '' } };
    const list = [], artists = new Map();
    let both = 0;
    for (const g of grouped) {
      const face = faceOf(g.parts), mine = new Map(), on = new Set();
      let firstPlay = '';
      for (const p of g.parts) {
        const which = names.isSpotify(p.id) ? 'sp' : 'yt';
        for (const [d, secs, plays] of p.days) {
          if (plays && (!firstPlay || d < firstPlay)) firstPlay = d;
          if (!inYear(d)) continue;
          const m = mine.get(d) || { secs: 0, plays: 0 };
          m.secs += secs; m.plays += plays;
          mine.set(d, m);
          const total = perDay.get(d);
          total.secs += secs; total.plays += plays;
          service[which].secs += secs; service[which].plays += plays;
          if (plays) {
            on.add(which);
            if (!service[which].first || d < service[which].first) service[which].first = d;
          }
        }
      }
      const who = artistsOf(g.parts, known, names), seen = new Set();
      const secs = [...mine.values()].reduce((sum, m) => sum + m.secs, 0), plays = [...mine.values()].reduce((sum, m) => sum + m.plays, 0);
      for (const a of who) {
        const key = names.fold(a.name) || a.name;
        if (seen.has(key)) continue;
        seen.add(key);
        const e = artists.get(key) || { name: a.name, browseId: '', secs: 0, plays: 0, songs: 0, firstPlay: '' };
        e.browseId = e.browseId || a.browseId;
        e.secs += secs; e.plays += plays; e.songs += plays ? 1 : 0;
        if (firstPlay && (!e.firstPlay || firstPlay < e.firstPlay)) e.firstPlay = firstPlay;
        artists.set(key, e);
      }
      if (!secs && !plays) continue; // (heard in an earlier year only)
      if (on.size > 1) both++;
      list.push({
        id: face.id, title: face.song.t, artist: names.once(face.song.a || '') || who.map((a) => a.name).join(', '), art: face.song.art || '',
        secs, plays, firstPlay, days: mine,
      });
    }
    const played = list.filter((s) => s.plays > 0).sort((a, b) => b.plays - a.plays || b.secs - a.secs || (a.id < b.id ? -1 : 1));
    const topArtists = [...artists.values()].filter((a) => a.plays > 0).sort((a, b) => b.secs - a.secs || (a.name < b.name ? -1 : 1));
    const dayList = [...perDay.values()];
    const secs = dayList.reduce((sum, d) => sum + d.secs, 0), plays = dayList.reduce((sum, d) => sum + d.plays, 0);
    const out = {
      year: y, from, to, soFar: to < `${y}-12-31`, wholeYear: from === `${y}-01-01` && to === `${y}-12-31`,
      secs, plays, songs: played, artists: topArtists, songCount: played.length, artistCount: topArtists.length, days: dayList,
      ready: secs >= LEAST.secs && played.length >= LEAST.songs,
    };
    Object.assign(out, timeOf(out));
    return { ...out, finds: findsOf(out, first), week: weekOf(out, today), streak: streakOf(out), split: splitOf(service, both), surprise: surpriseOf(out) };
  }

  function timeOf({ days }) {
    const withMusic = days.filter((d) => d.plays > 0);
    const biggest = days.reduce((best, d) => (d.secs > (best ? best.secs : 0) ? d : best), null);
    return { musicDays: withMusic.length, perMusicDay: withMusic.length ? withMusic.reduce((s, d) => s + d.secs, 0) / withMusic.length : 0, biggest };
  }

  // Songs and artists played for the first time. telnes can't know what was heard before it began to count, so
  // its first two weeks are left out: by then the usual songs have come by.
  function findsOf({ songs, artists, from, to }, first) {
    const start = plus(first, WARM_UP) > from ? plus(first, WARM_UP) : from;
    const fresh = songs.filter((s) => s.firstPlay >= start);
    if (fresh.length < 5 || fresh[0].plays < 2) return null;
    const perDay = new Map(span(start, to).map((d) => [d, 0]));
    fresh.forEach((s) => perDay.set(s.firstPlay, perDay.get(s.firstPlay) + 1));
    return {
      start, warmUp: start !== from, songs: fresh.length, artists: artists.filter((a) => a.firstPlay >= start).length,
      list: fresh.slice(0, 5), days: [...perDay].map(([day, count]) => ({ day, count })),
    };
  }

  // The weekday with the most music, by the average of its days: a week more of one never makes it win.
  // Today isn't over yet, so it's left out. Needs every weekday twice.
  function weekOf({ days }, today) {
    const full = days.filter((d) => d.day !== today);
    if (full.length < 14) return null;
    const week = Array.from({ length: 7 }, (_, i) => ({ weekday: i, days: 0, secs: 0 }));
    full.forEach((d) => { const w = week[weekday(d.day)]; w.days++; w.secs += d.secs; });
    week.forEach((w) => { w.average = w.secs / w.days; });
    const ranked = [...week].sort((a, b) => b.average - a.average || a.weekday - b.weekday);
    if (!ranked[0].average) return null;
    return { days: week, best: ranked[0], least: ranked[6] };
  }

  // The most days in a row with at least one song played.
  function streakOf({ days, musicDays }) {
    let best = [], run = [];
    for (const d of days) {
      run = d.plays ? [...run, d] : [];
      if (run.length > best.length) best = run;
    }
    if (best.length < 3) return null;
    return { length: best.length, from: best[0].day, to: best[best.length - 1].day, days: best, musicDays, of: days.length, every: best.length === days.length };
  }

  // Each service's part of the time, in whole percent. A little is never rounded away to nothing.
  function splitOf({ yt, sp }, both) {
    if (yt.plays < 3 || sp.plays < 3) return null;
    const percent = Math.min(99, Math.max(1, Math.round(sp.secs / (sp.secs + yt.secs) * 100)));
    return { yt: { ...yt, percent: 100 - percent }, sp: { ...sp, percent }, both };
  }

  // One thing that is true and that nobody counts for themselves: the one that stands out most.
  function surpriseOf({ songs, artists, days, secs, musicDays }) {
    if (!songs.length) return null;
    const found = [];
    const offer = (kind, strength, more) => found.push({ kind, strength, ...more });

    let most = null;
    songs.forEach((s) => s.days.forEach((d, day) => { if (d.plays > (most ? most.times : 0)) most = { song: s, day, times: d.plays }; }));
    if (most.times >= 5) offer('oneDay', most.times / 7, most);

    let away = null;
    songs.filter((s) => s.plays >= 4).forEach((s) => {
      const on = [...s.days].filter(([, d]) => d.plays).map(([day]) => day).sort();
      for (let i = 1; i < on.length; i++) {
        const gap = between(on[i - 1], on[i]) - 1;
        const after = on.slice(i).reduce((sum, d) => sum + s.days.get(d).plays, 0);
        if (after >= 2 && gap > (away ? away.gap : 0)) away = { song: s, gap, left: on[i - 1], back: on[i], after };
      }
    });
    if (away && away.gap >= 21) offer('cameBack', away.gap / 45, away);

    const steady = songs.map((s) => ({ song: s, count: [...s.days.values()].filter((d) => d.plays).length })).sort((a, b) => b.count - a.count)[0];
    if (steady.count >= 7) offer('steady', steady.count / Math.max(20, musicDays * 0.45), { ...steady, lit: [...steady.song.days].filter(([, d]) => d.plays).map(([day]) => day) });

    const once = songs.filter((s) => s.plays === 1).length;
    if (songs.length >= 30 && once >= 10) offer('once', once / songs.length / 0.6, { count: once, of: songs.length });

    const share = artists.length >= 10 && secs ? Math.round(artists[0].secs / secs * 100) : 0;
    if (share >= 12) offer('oneArtist', share / 30, { artist: artists[0], percent: share });

    return found.sort((a, b) => b.strength - a.strength)[0] || null;
  }

  return { year, yearsOf, yearFor, songsOf, span, plus, between, weekday, WARM_UP, LEAST };
})();

// Every sentence on the pages, in English. Names of songs and artists are never inside one: they stand in places of
// their own, which aren't translated. The Croatian is in lang-hr-wrapped.js, and the tests check that none is missing.
// `n`: a number as it's written ("1,204"); `day`, `time`: a date and a time as they're shown.
const WrappedSay = (() => {
  const s = (count, one, more) => (count === 1 ? one : more);
  return {
    // (The name in every language. What an encore is, is said once, on the first page.)
    name: (y) => `Encore ${y}`,
    meaning: 'The concert is over, and you get one more round: the songs that made your year.',
    range: (from, to) => (from === to ? `Counted by telnes on ${from}.` : `Counted by telnes from ${from} to ${to}.`),
    services: (both) => (both ? 'YouTube Music and Spotify together.' : ''),
    hours: (count, n) => s(count, '1 hour', `${n} hours`),
    playsOfSongs: (plays, p, songs, n) => `${p} ${s(plays, 'play', 'plays')} of ${n} ${s(songs, 'song', 'different songs')}.`,
    perDay: (time) => `On a day with music, that's about ${time}.`,
    biggest: (day, time) => `Your biggest day was ${day}, with ${time}.`,
    dayDots: 'Each dot is a day. The bigger it is, the more you played.',
    weekDots: 'Each dot is a week. The bigger it is, the more you played.',
    topSong: 'Your most played song',
    playsAndTime: (plays, p, time) => `${p} ${s(plays, 'play', 'plays')}, ${time}`,
    plays: (plays, p) => `${p} ${s(plays, 'play', 'plays')}`,
    daysOfSong: (count, n) => s(count, 'You played it on one day.', `You played it on ${n} different days.`),
    topArtists: 'Your top artists',
    artistsOf: (n) => `Out of ${n} artists, by the time you listened to them.`,
    finds: (count, n) => `${n} new ${s(count, 'song', 'songs')}`,
    findsText: 'Played in telnes for the first time.',
    findsArtists: (count, n) => (count ? s(count, 'One new artist is among them.', `${n} new artists are among them.`) : ''),
    warmUp: 'The first two weeks of counting are left out: every song was new then.',
    find: 'Your find of the year',
    since: (day, plays, p) => `First played on ${day}. ${p} ${s(plays, 'play', 'plays')} since.`,
    weekday: (day) => `${day} is your day`,
    weekdayText: (best, least, time) => `${best} of music on average. ${least} is the quietest, with ${time}.`,
    streak: (n) => `${n} days in a row`,
    everyDay: 'Every single day',
    streakText: (from, to) => `At least one song a day, from ${from} to ${to}.`,
    musicDays: (n, of) => `You played music on ${n} of ${of} days.`,
    split: 'Where it played',
    splitText: 'Each dot is one of every hundred minutes.',
    both: (count, n) => (count ? s(count, 'One song you played on both.', `${n} songs you played on both.`) : 'No song was played on both.'),
    firstOn: (service, day) => `The first song from ${service} was on ${day}.`,
    oneDay: (n) => `${n} times in one day`,
    oneDayText: (day) => `That's how often you played this on ${day}.`,
    cameBack: (n) => `Gone for ${n} days, then back`,
    cameBackText: (from, to) => `You played this on ${from}, and not again until ${to}.`,
    steady: (n) => `There on ${n} days`,
    steadyText: (n) => `No other song came back on so many of your ${n} days with music.`,
    once: (n) => `${n} songs, once each`,
    onceText: (n) => `Played one time and not again, out of ${n}.`,
    oneArtist: (n) => `${n} of every 100 minutes`,
    oneArtistText: 'That much of your music was by one artist.',
    summary: (y) => `Your ${y} on one page`,
    summaryText: 'Save it as a picture, to keep or to send to someone. telnes doesn\'t send it anywhere.',
    encore: 'One more round',
    encoreText: 'The song of your year.',
    nSongs: (count, n) => `${n} ${s(count, 'song', 'songs')}`,
    nArtists: (count, n) => `${n} ${s(count, 'artist', 'artists')}`,
    newSongs: (count, n) => `${n} new ${s(count, 'song', 'songs')}`,
  };
})();
if (typeof module !== 'undefined') module.exports = { ...WrappedCount, Say: WrappedSay };
