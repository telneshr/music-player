'use strict';

// The equalizer in Settings. The sound itself is shaped in the YouTube page (player-bridge.js); this
// part keeps the setting, draws the curve and tells the page what to do. Off, the page's sound skips
// the equalizer entirely.
const Eq = (() => {
  // An octave apart, so they sit evenly from left to right. The page uses the same bands and filters.
  const HZ = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const MAX_DB = 12, Q = 1.1;
  const FLAT = HZ.map(() => 0);
  const PRESETS = [
    ['flat', 'Flat', FLAT],
    ['bass', 'More bass', [6, 5.5, 4.5, 3, 1, 0, 0, 0, 0, 0]],
    ['lessbass', 'Less bass', [-6, -5, -3.5, -2, -0.5, 0, 0, 0, 0, 0]],
    ['treble', 'More treble', [0, 0, 0, 0, 0, 0.5, 2, 3.5, 5, 6]],
    ['lesstreble', 'Less treble', [0, 0, 0, 0, 0, -0.5, -2, -3.5, -5, -6]],
    ['vocals', 'Clearer vocals', [-2, -2, -1, 0.5, 2.5, 3, 3, 2, 0.5, 0]],
    ['quiet', 'Quiet listening', [5, 4, 2, 0, -1, -1, 0, 1.5, 3.5, 4.5]],
    ['small', 'Small speakers', [-4, -2, 1, 2.5, 2, 1, 1.5, 2.5, 2, 0]],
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
  PRESETS.forEach(([id, label]) => preset.append(new Option(label, id)));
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
    const id = (PRESETS.find(([, , g]) => g.every((x, i) => x === gains[i])) || ['custom'])[0];
    preset.value = id;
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
