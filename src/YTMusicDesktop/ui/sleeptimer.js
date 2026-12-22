'use strict';

// The sleep timer's button and panel. The app keeps the time and the player pages do the pausing
// (SleepTimer.cs, bridge/sleeper.js): this only asks and shows.
(() => {
  const PRESETS = [15, 30, 45, 60];
  let timer = { mode: 'off', at: 0 }, ticking = 0;

  // A crescent, from Google's Material Symbols (Apache License 2.0).
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'symbol');
  icon.id = 'i-sleep';
  icon.setAttribute('viewBox', '0 -960 960 960');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M484-80q-84 0-157.5-32t-128-86.5Q144-253 112-326.5T80-484q0-146 93-257.5T410-880q-18 99 11 193.5T521-521q71 71 165.5 100T880-410q-26 144-138 237T484-80Zm0-80q88 0 163-44t118-121q-86-8-163-43.5T464-465q-61-61-97-138t-43-163q-77 43-120.5 118.5T160-484q0 135 94.5 229.5T484-160Z');
  icon.append(path);
  document.querySelector('svg.sprite').append(icon);

  const pop = make('div', 'sleeppop');
  pop.id = 'sleepPop';
  pop.setAttribute('popover', 'auto'); // (Escape and a click outside close it)
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-labelledby', 'sleepHead');

  const button = (cls, label, onClick) => {
    const b = make('button', cls, label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  };
  const ask = (what, minutes = 0) => send('sleep', minutes, what);

  const head = make('h2', 'sleephead', 'Sleep timer');
  head.id = 'sleepHead';
  const left = make('p', 'sleepleft');
  const add = make('div', 'sleepbtns');
  add.append(...[5, 15].map((m) => button('chip', `+${m} min`, () => ask('add', m))));
  const stop = button('textbtn sleepstop', 'Turn off', () => { ask('off'); pop.hidePopover(); });
  const running = make('div', 'sleeprun');
  running.append(left, add, stop);

  const choices = make('div', 'sleepchoices');
  choices.append(
    ...PRESETS.map((m) => button('chip', `${m} min`, () => { ask('time', m); pop.hidePopover(); })),
    button('chip sleepsong', 'End of this song', () => { ask('song'); pop.hidePopover(); }),
  );

  const custom = make('form', 'sleepcustom');
  const minutes = make('input', 'text');
  minutes.type = 'number';
  minutes.min = '1';
  minutes.max = '600';
  minutes.step = '1';
  minutes.required = true;
  minutes.placeholder = 'Minutes';
  minutes.setAttribute('aria-label', 'Your own time, in minutes');
  const go = make('button', 'btn', 'Start timer');
  go.type = 'submit';
  custom.append(minutes, go);
  custom.addEventListener('submit', (e) => {
    e.preventDefault();
    const m = Number(minutes.value);
    if (!(m >= 1 && m <= 600)) return;
    ask('time', m);
    pop.hidePopover();
  });

  pop.append(head, running, choices, custom);
  document.body.append(pop);

  // The button: by the heart in the bar at the bottom, on the Playing screen (the bar's right side isn't
  // there in a narrow window), and in full screen.
  const buttons = [
    (b) => document.querySelector('.barside [data-add]').before(b),
    (b) => document.querySelector('.npinfo [data-mini]').before(b),
    (b) => document.querySelector('.bigside').append(b),
  ].map((put) => {
    // (A click outside closes the panel by itself, before the click arrives: whether it was this
    // button's panel is noted as the button goes down, so pressing it again closes it.)
    let wasOpen = false;
    const b = button('ib sleepbtn', undefined, () => {
      const close = wasOpen;
      wasOpen = false;
      if (close) pop.hidePopover(); else open(b);
    });
    b.addEventListener('pointerdown', () => { wasOpen = anchor === b && pop.matches(':popover-open'); });
    const time = make('span', 'sleeptime');
    b.append(svgIcon('sleep'), time);
    put(b);
    return b;
  });

  let anchor = null;
  function open(b) {
    if (pop.matches(':popover-open')) { pop.hidePopover(); if (anchor === b) return; } // (from the keyboard)
    anchor = b;
    show();
    pop.showPopover();
    place();
  }
  // Above the button, or below when there's no room above.
  function place() {
    const r = anchor.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    pop.style.left = Math.max(12, Math.min(r.right - w, innerWidth - w - 12)) + 'px';
    pop.style.top = (r.top - h - 10 >= 12 ? r.top - h - 10 : Math.min(r.bottom + 10, innerHeight - h - 12)) + 'px';
  }
  window.addEventListener('resize', () => { if (pop.matches(':popover-open')) place(); });

  const clock = (secs) => {
    const s = Math.max(0, Math.ceil(secs)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(s % 60).padStart(2, '0');
  };

  function show() {
    const { mode, at } = timer;
    const time = mode === 'time' ? clock((at - Date.now()) / 1000) : '';
    const label = mode === 'time' ? `Sleep timer: pauses in ${time}` : mode === 'song' ? 'Sleep timer: pauses when this song ends' : 'Sleep timer';
    buttons.forEach((b) => {
      b.classList.toggle('on', mode !== 'off');
      setText(b.querySelector('.sleeptime'), mode === 'time' ? time : mode === 'song' ? 'Song end' : '');
      // (Not every second: a tooltip that changes under the pointer flickers.)
      const tip = mode === 'time' ? 'Sleep timer is on' : label;
      if (b.tipInEnglish !== tip) { b.title = tip; b.tipInEnglish = tip; }
      b.setAttribute('aria-label', label);
    });
    running.hidden = mode === 'off';
    add.hidden = mode !== 'time';
    setText(left, mode === 'time' ? `Pauses in ${time}` : 'Pauses when this song ends');
  }

  window.chrome.webview.addEventListener('message', (e) => {
    const m = e.data;
    if (!m || m.type !== 'sleep') return;
    const was = timer.mode;
    timer = { mode: m.mode === 'time' || m.mode === 'song' ? m.mode : 'off', at: Number(m.at) || 0 };
    clearInterval(ticking);
    if (timer.mode === 'time') ticking = setInterval(show, 500);
    show();
    if (pop.matches(':popover-open') && was !== timer.mode) place();
  });
  show();
})();
