'use strict';

// The equalizer in Settings. The sound itself is shaped in the YouTube page (player-bridge.js); this
// part keeps the setting, draws the curve and tells the page what to do. Off, the page's sound skips
// the equalizer entirely.
const Eq = (() => {
  // An octave apart, so they sit evenly from left to right. The page uses the same bands and filters.
  const HZ = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const MAX_DB = 12, Q = 1.1;
  const FLAT = HZ.map(() => 0);
  // Each: its name in the list, the ten levels, the part of the list it's under, and a line about it.
  // (Levels are in half decibels, like the sliders, so a preset is recognised when the sliders match it.)
  const LIKED = 'Most liked', TONE = 'Tone', MUSIC = 'By kind of music', WHERE = 'By how you listen';
  const PRESETS = [
    ['flat', 'Flat', FLAT, '', 'No change: the music as it was made.'],
    // Harman's listening tests (Sean Olive and others): from a flat sound, most listeners turned the
    // bass up by 4 to 7 dB and the treble down a little. About two in three like that balance best.
    ['liked', 'Listeners\u2019 favourite', [4.5, 4.5, 3, 1, 0, 0, 0, -0.5, -1, -1.5], LIKED, 'A gentle bass lift and slightly softer treble. In listening tests, about two in three people liked a balance like this best.'],
    // In the same tests about one in four, more of them older listeners, preferred 2 to 3 dB less bass.
    ['likedlight', 'Listeners\u2019 favourite, less bass', [2, 2, 1, 0, 0, 0, 0, 0, 0, 0], LIKED, 'The same idea with less bass, which about one in four people in those tests preferred.'],
    // Passed around since 2004 as the iTunes setting called "Perfect".
    ['perfect', 'Perfect', [3, 6, 9, 7, 6, 5, 7, 9, 11, 8], LIKED, 'The best-known setting passed around online, first made for iTunes. Big bass and bright treble: exciting, not accurate.'],
    ['bass', 'More bass', [6, 5.5, 4.5, 3, 1, 0, 0, 0, 0, 0], TONE, 'Fuller low notes: bass guitars, kick drums.'],
    ['lessbass', 'Less bass', [-6, -5, -3.5, -2, -0.5, 0, 0, 0, 0, 0], TONE, 'For boomy headphones, speakers or rooms.'],
    ['treble', 'More treble', [0, 0, 0, 0, 0, 0.5, 2, 3.5, 5, 6], TONE, 'Brighter: more cymbals, more air.'],
    ['lesstreble', 'Less treble', [0, 0, 0, 0, 0, -0.5, -2, -3.5, -5, -6], TONE, 'Softer, for sound that is sharp or tiring.'],
    ['vocals', 'Clearer vocals', [-2, -2, -1, 0.5, 2.5, 3, 3, 2, 0.5, 0], TONE, 'Brings voices forward and holds the bass back.'],
    ['warm', 'Warm', [2.5, 3, 3, 2, 1, 0, -0.5, -1.5, -2, -2.5], TONE, 'Fuller and smoother, with the top turned down.'],
    ['pop', 'Pop', [-1, -0.5, 0, 2, 3.5, 3.5, 2, 0, -0.5, -1], MUSIC, 'The middle forward, where the voice and the hooks are.'],
    ['rock', 'Rock', [4.5, 3.5, 2.5, 1, -0.5, -1, 0.5, 2.5, 3.5, 4], MUSIC, 'Punchy drums and bright guitars.'],
    ['hiphop', 'Hip-hop', [5, 4.5, 2, 2.5, -1, -1, 1, 0, 2, 3], MUSIC, 'Deep bass with clear voices over it.'],
    ['electronic', 'Electronic', [4.5, 4, 1.5, 0, -2, 1.5, 1, 1.5, 3.5, 4.5], MUSIC, 'Deep lows and a crisp top.'],
    ['rnb', 'R&B', [2.5, 6, 5, 1.5, -2, -1.5, 2, 2.5, 3, 3.5], MUSIC, 'Round, heavy bass and smooth voices.'],
    ['jazz', 'Jazz', [3.5, 3, 1.5, 2, -1.5, -1.5, 0, 1.5, 3, 3.5], MUSIC, 'A warm double bass, with air around the cymbals.'],
    ['classical', 'Classical', [4, 3.5, 3, 2, -1, -1, 0, 2, 3, 3.5], MUSIC, 'A wide, open sound for an orchestra.'],
    ['acoustic', 'Acoustic', [4, 4, 3, 1, 1.5, 1.5, 3, 3.5, 3, 2], MUSIC, 'Body and sparkle for guitars and voices.'],
    ['spoken', 'Spoken word', [-3.5, -1.5, 0, 0.5, 3, 4, 4.5, 4, 2.5, 0], MUSIC, 'For podcasts and audiobooks: every word clear.'],
    ['quiet', 'Quiet listening', [5, 4, 2, 0, -1, -1, 0, 1.5, 3.5, 4.5], WHERE, 'At low volume the ear loses bass and treble first. This puts them back.'],
    ['small', 'Small speakers', [-4, -2, 1, 2.5, 2, 1, 1.5, 2.5, 2, 0], WHERE, 'For laptop and phone speakers, which can\u2019t play deep bass anyway.'],
  ];

  const saved = stored('eq', null);
  let on = !!(saved && saved.on);
  let gains = saved && Array.isArray(saved.gains) && saved.gains.length === HZ.length
    && saved.gains.every((g) => Number.isFinite(g) && Math.abs(g) <= MAX_DB) ? saved.gains.slice() : FLAT.slice();
  let available = true, sentAt = 0;

  const wanted = () => (on ? gains.join(',') : '');
  const save = () => store('eq', { on, gains });

  // ---------- what the filters do together, worked out the same way the page does ----------
  let ctx = null;
  const POINTS = 120;
  const freqs = new Float32Array(POINTS);
  // From half a band below the first to half a band above the last, so each band's slider sits over its pitch.
  for (let i = 0; i < POINTS; i++) freqs[i] = HZ[0] * Math.pow(2, -0.5 + 10 * i / (POINTS - 1));

  function response() {
    const total = new Float32Array(POINTS), mag = new Float32Array(POINTS), phase = new Float32Array(POINTS);
    try {
      ctx = ctx || new OfflineAudioContext(1, 1, 48000);
      HZ.forEach((hz, i) => {
        const f = ctx.createBiquadFilter();
        f.type = i === 0 ? 'lowshelf' : i === HZ.length - 1 ? 'highshelf' : 'peaking';
        f.frequency.value = hz; f.Q.value = Q; f.gain.value = gains[i];
        f.getFrequencyResponse(freqs, mag, phase);
        for (let k = 0; k < POINTS; k++) total[k] += 20 * Math.log10(mag[k]);
      });
    } catch { /* no curve, the sliders still work */ }
    return total;
  }

  // ---------- the controls ----------
  const preset = $('eqPreset'), bands = $('eqBands');
  PRESETS.forEach(([id, label, , part]) => {
    let group = part && Array.from(preset.children).find((g) => g.label === part);
    if (part && !group) { group = document.createElement('optgroup'); group.label = part; preset.append(group); }
    (group || preset).append(new Option(label, id));
  });
  preset.append(new Option('Custom', 'custom'));

  const label = (hz) => (hz >= 1000 ? hz / 1000 + 'k' : String(hz));
  const db = (g) => (g > 0 ? '+' : g < 0 ? '−' : '') + Math.abs(g).toFixed(Math.abs(g) % 1 ? 1 : 0);

  const sliders = HZ.map((hz, i) => {
    const col = make('div', 'eqband');
    const value = make('span', 'eqval');
    const input = make('input', 'eqslider');
    Object.assign(input, { type: 'range', min: -MAX_DB, max: MAX_DB, step: 0.5, value: gains[i] });
    input.setAttribute('aria-label', label(hz) + ' Hz');
    input.addEventListener('input', () => {
      gains[i] = Number(input.value);
      changed();
    });
    // Double-click puts one band back to 0.
    input.addEventListener('dblclick', () => { gains[i] = 0; input.value = 0; changed(); });
    const track = make('div', 'eqtrack');
    track.append(input);
    col.append(value, track, make('span', 'eqhz', label(hz)));
    bands.append(col);
    return { input, value };
  });

  function draw() {
    const now = PRESETS.find(([, , g]) => g.every((x, i) => x === gains[i]));
    preset.value = now ? now[0] : 'custom';
    $('eqAbout').textContent = now ? now[4] : 'Your own setting, made with the sliders.';
    sliders.forEach((s, i) => {
      s.input.value = gains[i];
      s.value.textContent = db(gains[i]);
      s.input.setAttribute('aria-valuetext', db(gains[i]) + ' dB');
    });
    const total = response();
    const y = (v) => 80 - Math.max(-MAX_DB * 1.2, Math.min(MAX_DB * 1.2, v)) / MAX_DB * 80;
    const line = Array.from(total, (v, k) => `${k ? 'L' : 'M'}${(k / (POINTS - 1) * 600).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
    $('eqLine').setAttribute('d', line);
    $('eqFill').setAttribute('d', `${line} L600 80 L0 80 Z`);
    const peak = Math.max(0, ...total);
    $('eqPre').textContent = on && peak >= 0.05
      ? `Turned down by ${peak.toFixed(1)} dB so the boosts don't distort.`
      : '';
    $('eqBlock').classList.toggle('off', !on);
    $('eqOn').checked = on;
    $('eqReset').disabled = gains.every((g) => g === 0);
  }

  function push() {
    if (!available) return;
    sentAt = Date.now();
    send('eq', 0, wanted());
  }

  function changed() {
    // Moving a slider turns the equalizer on: that's clearly what's wanted.
    on = true;
    save();
    draw();
    push();
  }

  $('eqOn').addEventListener('change', () => { on = $('eqOn').checked; save(); draw(); push(); });
  preset.addEventListener('change', () => {
    const p = PRESETS.find(([id]) => id === preset.value);
    if (!p) return;
    gains = p[2].slice();
    changed();
  });
  $('eqReset').addEventListener('click', () => { gains = FLAT.slice(); changed(); });

  // The page reports what it's doing with each update. After it reloads, it has forgotten, so it's told again.
  function check(current) {
    if (!available || current === undefined || current === wanted() || Date.now() - sentAt < 1500) return;
    push();
  }

  // The page found earlier that taking over the sound silenced it, and won't do it again.
  function unavailable() {
    if (!available) return;
    available = false;
    $('eqOn').disabled = true;
    preset.disabled = true;
    sliders.forEach((s) => { s.input.disabled = true; });
    $('eqReset').disabled = true;
    $('eqBlock').classList.add('off');
    $('eqNote').textContent = "The equalizer can't work right now: the last time telnes changed the sound, the sound went silent, so telnes leaves it alone.";
  }

  draw();
  return { check, unavailable };
})();
