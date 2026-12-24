'use strict';

// The year on one picture (1080 by 1440), drawn here for wrapped.js to show and to save. Covers are drawn whole and
// with nothing over them. One that can't be read back (a video's still) would make the picture impossible to save,
// so a square with dots stands there instead.
const WrappedPoster = (() => {
  const W = 1080, H = 1440, SIDE = 72, WIDE = W - 2 * SIDE;
  const FONT = 'Manrope, "Segoe UI", sans-serif';

  const picture = (url) => new Promise((resolve) => {
    if (!url) { resolve(null); return; }
    const img = new Image(), late = setTimeout(() => resolve(null), 8000);
    img.crossOrigin = 'anonymous';
    img.onload = () => { clearTimeout(late); resolve(img); };
    img.onerror = () => { clearTimeout(late); resolve(null); };
    img.src = url;
  });
  const sized = (url, px) => safeArt(url).replace(/=w\d+-h\d+/, `=w${px}-h${px}`).replace(/=s\d+/, `=s${px}`)
    .replace(/^(https:\/\/i\.scdn\.co\/image\/ab67616d0000)(?:4851|11eb)(?=[0-9a-f]{24}$)/, (_, a) => a + '1e02');

  async function draw(canvas, y, { num, time, date, title, artistPic }) {
    canvas.width = W; canvas.height = H;
    const g = canvas.getContext('2d'), look = getComputedStyle(document.documentElement);
    const accent = look.getPropertyValue('--accent').trim() || '#ffd23f', ink = look.getPropertyValue('--ink').trim() || '#111';
    const top = y.songs.slice(0, 5), artists = y.artists.slice(0, 5), tr = I18N.tr;
    const [cover, logo, ...faces] = await Promise.all([picture(sized(top[0].art, 544)), picture('logo.png'), ...artists.map((a) => picture(artistPic(a) && sized(artistPic(a), 240))),
      ...[600, 700, 800].map((w) => document.fonts.load(`${w} 30px Manrope`).catch(() => {}))]);

    const dot = (x, y0, r) => { g.beginPath(); g.arc(x, y0, r, 0, Math.PI * 2); g.fill(); };
    // One line of words, cut with "…" where it would run out of its place. Gives back its width.
    function words(s, x, y0, size, weight, most = WIDE, align = 'left', soft = false) {
      g.font = `${weight} ${size}px ${FONT}`;
      g.textAlign = align;
      g.globalAlpha = soft ? 0.72 : 1;
      let t = String(s);
      if (g.measureText(t).width > most) {
        const letters = [...t];
        while (letters.length && g.measureText(letters.join('').trimEnd() + '…').width > most) letters.pop();
        t = letters.join('').trimEnd() + '…';
      }
      g.fillText(t, x, y0);
      g.globalAlpha = 1;
      return g.measureText(t).width;
    }

    g.fillStyle = accent;
    g.fillRect(0, 0, W, H);
    g.fillStyle = ink;

    WrappedDots.letters('Encore', { x: SIDE, y: 72, w: WIDE, h: 230 }, 900).forEach((s) => dot(s.x, s.y, s.r));
    words(String(y.year), SIDE - 6, 446, 132, 800);
    words(`${date(y.from)} – ${date(y.to)}`, W - SIDE, 444, 26, 700, 420, 'right', true);

    // The numbers, in as many columns as there are.
    const labelled = (n, said) => [n, tr(said).replace(n, '').trim()];
    const facts = [[time(y.secs), tr(y.secs >= 36000 ? 'of music' : 'listened')], labelled(num(y.songCount), WrappedSay.nSongs(y.songCount, num(y.songCount))), labelled(num(y.artistCount), WrappedSay.nArtists(y.artistCount, num(y.artistCount))),
      ...(y.streak ? [labelled(num(y.streak.length), WrappedSay.streak(num(y.streak.length)))] : [])];
    const share = [1.7, 1, 1, 1].slice(0, facts.length), all = share.reduce((a, b) => a + b, 0);
    let fx = SIDE;
    facts.forEach(([value, label], i) => {
      const room = WIDE * share[i] / all;
      let size = 52;
      const said = tr(value);
      for (g.font = `800 ${size}px ${FONT}`; size > 30 && g.measureText(said).width > room - 16; g.font = `800 ${size}px ${FONT}`) size -= 2;
      words(said, fx, 572, size, 800, room - 12);
      words(label, fx, 608, 25, 600, room - 12, 'left', true);
      fx += room;
    });

    // The top song's cover, and the five songs beside it.
    const art = 340, ay = 660;
    if (cover) {
      const k = Math.min(art / cover.naturalWidth, art / cover.naturalHeight), w = cover.naturalWidth * k, h = cover.naturalHeight * k;
      g.imageSmoothingQuality = 'high';
      g.drawImage(cover, SIDE + (art - w) / 2, ay + (art - h) / 2, w, h);
    } else {
      g.fillRect(SIDE, ay, art, art);
      g.fillStyle = accent;
      for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) dot(SIDE + (c + 0.5) * art / 9, ay + (r + 0.5) * art / 9, 3 + (r + c) * 0.75);
      g.fillStyle = ink;
    }
    const sx = SIDE + art + 40, sw = W - SIDE - sx, each = art / top.length;
    top.forEach((s, i) => {
      const mid = ay + each * (i + 0.5);
      words(String(i + 1), sx, mid + 9, 28, 800, 40);
      words(title(s), sx + 44, mid - 4, 28, 800, sw - 44);
      words(s.artist, sx + 44, mid + 26, 22, 600, sw - 44, 'left', true);
    });

    // The artists: their own pictures in circles, or the first letter.
    const col = WIDE / Math.max(artists.length, 1), r = 66, cy = 1118;
    artists.forEach((a, i) => {
      const x = SIDE + col * (i + 0.5), face = faces[i];
      dot(x, cy, r);
      if (face) {
        g.save();
        g.beginPath(); g.arc(x, cy, r - 5, 0, Math.PI * 2); g.clip();
        const sq = Math.min(face.naturalWidth, face.naturalHeight);
        g.drawImage(face, (face.naturalWidth - sq) / 2, (face.naturalHeight - sq) / 2, sq, sq, x - r + 5, cy - r + 5, 2 * r - 10, 2 * r - 10);
        g.restore();
      } else {
        g.fillStyle = accent;
        words([...a.name][0].toUpperCase(), x, cy + 19, 54, 800, 100, 'center');
        g.fillStyle = ink;
      }
      // (A longer name is written a little smaller before it's cut.)
      let size = 23;
      for (g.font = `700 ${size}px ${FONT}`; size > 18 && g.measureText(a.name).width > col - 14; g.font = `700 ${size}px ${FONT}`) size--;
      words(a.name, x, cy + r + 36, size, 700, col - 14, 'center');
    });

    // The year as a line of dots, and whose picture this is.
    const long = y.days.length > 92, spots = [];
    for (let i = 0; i < y.days.length; i += long ? 7 : 1) spots.push({ value: y.days.slice(i, i + (long ? 7 : 1)).reduce((s, d) => s + d.secs, 0) });
    WrappedDots.line(spots, { x: SIDE, y: 1254, w: WIDE, h: 40 }).forEach((s) => dot(s.x, s.y, s.r));
    if (logo) { const lh = 62, lw = logo.naturalWidth * lh / logo.naturalHeight; g.drawImage(logo, SIDE - 6, 1334, lw, lh); }
    if (y.split) words(tr('YouTube Music and Spotify together'), W - SIDE, 1376, 24, 600, 620, 'right', true);
    return canvas;
  }
  return { draw };
})();
