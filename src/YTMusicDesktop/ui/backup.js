'use strict';
// Settings › Backup: saving a backup, looking into one before restoring it, and the weekly copy telnes makes itself.
// What's in a backup and what a restore changes: backupmodel.js (its first lines also list everything telnes keeps).
// The files, and the restore itself: Backup.cs and restore.js.

// The words for what's in a backup, on their own for the tests. (A name and a number apart, so no language has to bend one to the other.)
const BackupWords = (() => {
  const rows = (list) => list.filter(([, n]) => n);
  /** What a backup holds, from its counts: [name, number or date]. */
  const holds = (c, day) => rows([
    ['Songs with lyrics timing', c.timings], ['Timing you marked as right', c.checked], ['Songs with lyrics you added', c.words], ['Songs you scored', c.scores],
    ['Songs with singers or music marked', c.marks], ['Translations of lyrics', c.translations], ['Mixed playlists', c.mixes], ['Playlist links with Spotify', c.links],
    ['Playlist covers', c.covers], ['Songs in your stats', c.songs], ['Stats since', c.since ? day(c.since) : ''], ['Settings', c.settings],
  ]);
  /** What a restore changes, from its plan. */
  const changes = (s) => rows([
    ['Lyrics and timings added', s.timings], ['Lyrics and timings replaced', s.renewed], ['Scores and notes', s.scores], ['Marks and choices for songs', s.marks],
    ['Translations of lyrics', s.translations], ['Mixed playlists added', s.mixes], ['Songs added to mixed playlists', s.mixSongs], ['Playlist links with Spotify', s.links],
    ['Playlist covers', s.covers], ['Days of stats', s.days], ['Settings', s.settings], ['Lyrics sent to LRCLIB', s.uploads], ['Taken away', s.gone],
  ]);
  const OPEN = {
    foreign: 'This isn’t a telnes backup. Choose a file whose name ends with “.telnes-backup”.',
    big: 'This isn’t a telnes backup. Choose a file whose name ends with “.telnes-backup”.',
    newer: 'This backup was made by a newer telnes. Update telnes, then try again.',
    damaged: 'This backup is damaged, or was never saved to the end. Try another one.',
    open: 'telnes couldn’t open this file. If it’s on a USB stick, check that it’s plugged in.',
  };
  const FAILED = {
    full: 'There isn’t enough room in telnes for everything in this backup. Everything is as it was.',
    write: 'telnes first saves a copy of how things are now, and that didn’t work. The disk may be full. Everything is as it was.',
    secret: 'telnes first saves a copy of how things are now, and that didn’t work. Everything is as it was.',
    inuse: 'A file telnes needs for this is in use by another program. Try again in a minute. Everything is as it was.',
    cut: 'telnes was closed in the middle of a restore, so it was undone. Everything is as it was before.',
    stuck: 'The restore failed, and not everything could be put back. Restore the newest copy called “Before a restore”, and choose “Go back to how it was”.',
    other: 'The restore didn’t work. Everything is as it was.',
  };
  const SAVE = {
    write: 'The backup couldn’t be saved there. Check that there’s room, or choose another folder.',
    secret: 'The backup wasn’t saved: it would have held one of your keys.',
  };
  const say = (list, why) => (Object.hasOwn(list, why) ? list[why] : list.other || list.damaged || list.write);
  return { holds, changes, OPEN, FAILED, SAVE, notOpened: (why) => say(OPEN, why), notRestored: (why) => say(FAILED, why), notSaved: (why) => say(SAVE, why) };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = BackupWords;

const Backup = typeof document === 'undefined' ? null : (() => {
  const PART = 512 * 1024; // characters in one message
  const FIRST = 60000, AGAIN = 6 * 3600000; // when to see whether a weekly copy is due
  const dlg = () => $('backupDialog');
  let state = null, asked = [], saving = '', autoFailed = false;
  let parts = [], opening = false, file = null, plans = null, how = 'add';

  const locale = () => (I18N.lang === 'hr' ? 'hr-HR' : undefined);
  const day = (d) => new Date(d).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' });
  const when = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : day(d) + ', ' + d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }); };
  const headOf = (c) => BackupModel.readHead(c.head);
  const copies = () => (state ? state.copies.map((c) => ({ name: c.name, head: headOf(c) })).sort((a, b) => (Date.parse(b.head && b.head.made) || 0) - (Date.parse(a.head && a.head.made) || 0)) : []);

  /** The copies there are and the app's own files, fresh from the app. */
  const ask = () => new Promise((resolve) => { asked.push(resolve); send('backupAsk'); });

  // ---------- saving ----------
  async function save(kind) {
    if (saving) return;
    saving = kind;
    show();
    let text = null;
    try {
      const { pc } = await ask();
      if (!pc) throw new Error('files not read');
      if (typeof Stats !== 'undefined') Stats.save();
      const { data } = BackupModel.collect(await BackupModel.stores().now(pc));
      const nothing = !BackupModel.weight(BackupModel.count(data));
      // (An empty telnes makes no copies of itself: they'd only push the good ones out.)
      if (!(kind === 'auto' && nothing)) text = await BackupModel.write(data, { version: appVersion, kind });
    } catch (e) { console.error(e); if (kind === 'hand') toast(BackupWords.notSaved('write')); else autoFailed = true; }
    if (text === null) { saving = ''; show(); return; }
    const n = Math.ceil(text.length / PART);
    for (let i = 0; i < n; i++) send('backupPart', i, text.slice(i * PART, (i + 1) * PART));
    send('backupSave', n, kind);
  }
  function saved(m) {
    saving = '';
    if (m.kind === 'auto') {
      autoFailed = !m.ok;
      if (m.ok) ask().then(() => { const old = BackupModel.toDrop(copies()); if (old.length) send('backupDrop', 0, JSON.stringify(old)); });
    } else if (m.ok) toast('Backup saved');
    else if (m.why !== 'cancelled') toast(BackupWords.notSaved(m.why));
    show();
  }
  async function weekly() {
    const { test } = await ask();
    if (!test && !testCopy && BackupModel.due(copies())) save('auto');
  }

  // ---------- Settings › Backup ----------
  function show() {
    $('backupSave').disabled = !!saving;
    const last = copies().find((c) => c.head && c.head.kind === 'auto');
    $('backupLast').textContent = autoFailed ? 'The last copy couldn’t be saved. The disk may be full.' : last ? 'Last copy: ' + when(last.head.made) : state ? 'No copy yet. The first one is made soon.' : '';
    $('backupLast').classList.toggle('errortext', autoFailed);
    if (dlg().open && step === 'pick') pick();
  }

  // ---------- the restore window ----------
  let step = '';
  const btn = (text, cls, run) => { const b = make('button', 'btn' + (cls ? ' ' + cls : ''), text); b.type = 'button'; b.addEventListener('click', run); return b; };
  function fill(name, title, body, buttons) {
    step = name;
    $('backupHead').textContent = title;
    $('backupBody').replaceChildren(...body);
    $('backupFoot').replaceChildren(...buttons);
    if (!dlg().open) dlg().showModal();
    const first = $('backupFoot').querySelector('.primary:not(:disabled)') || $('backupBody').querySelector('button:not(:disabled)') || $('backupFoot').querySelector('button');
    if (first && !dlg().contains(document.activeElement)) first.focus({ preventScroll: true });
  }
  const close = () => dlg().close();
  const cancel = (text = 'Cancel') => btn(text, '', close);
  const list = (rows) => { const dl = make('dl', 'bkrows'); rows.forEach(([name, n]) => dl.append(make('dt', '', name), make('dd', '', String(n)))); return dl; };

  const KIND = { auto: 'Weekly copy', before: 'Before a restore', hand: 'Backup' };
  const chooseFile = (cls) => btn('Choose a file…', cls, () => open(''));
  function pick() {
    const all = copies(), body = [make('p', 'bktext', 'Choose a backup. You see what’s in it before anything changes.')];
    if (all.length) {
      const ul = make('ul', 'bkcopies');
      all.forEach((c) => {
        const b = make('button', 'bkcopy'); b.type = 'button'; b.disabled = !c.head;
        b.append(make('span', 'bkname', c.head ? when(c.head.made) : c.name), make('span', 'bksub', c.head ? KIND[c.head.kind] || KIND.hand : 'Can’t be read'));
        b.addEventListener('click', () => open(c.name));
        const li = make('li'); li.append(b); ul.append(li);
      });
      body.push(make('h3', 'bkh', 'Kept on this PC'), ul);
    }
    fill('pick', 'Restore from a backup', body, [chooseFile(all.length ? '' : 'primary'), cancel()]);
  }
  function busy(title, text) {
    const wait = make('div', 'bkwait'); wait.setAttribute('role', 'status');
    wait.append(make('span', 'emptydots'), make('p', '', text));
    fill('busy', title, [wait], []);
  }
  const problem = (title, text, again) => { fill('problem', title, [make('p', 'bktext', text)], again ? [btn('Choose another', 'primary', begin), cancel('Close')] : [btn('Close', 'primary', close)]); };

  async function begin() {
    if (!$('plPill').hidden) { problem('Not right now', 'A playlist is still being copied or linked. Finish that first, then restore.'); return; }
    await ask();
    pick();
  }
  function open(name) {
    if (opening) return;
    opening = true; parts = [];
    send('backupOpen', 0, name);
  }
  async function opened(m) {
    opening = false;
    if (!m.ok && m.why === 'cancelled') return; // (the window stays as it was)
    if (!dlg().open) { send('backupClose'); return; }
    if (!m.ok) { problem('This file can’t be used', BackupWords.notOpened(m.why), true); return; }
    busy('Restore from a backup', 'Reading the backup…');
    try {
      const got = await BackupModel.read(parts.join(''));
      parts = [];
      if (got.ok && !m.pc) throw new Error('files not read');
      if (!got.ok) { send('backupClose'); problem('This file can’t be used', BackupWords.notOpened(got.why), true); return; }
      if (typeof Stats !== 'undefined') Stats.save();
      const now = await BackupModel.stores().now(m.pc);
      if (!dlg().open) { send('backupClose'); return; } // (closed while it was read)
      file = got; how = 'add';
      plans = Object.fromEntries(['add', 'back'].map((k) => { const p = BackupModel.plan(now, got, k); return [k, { said: p.said, fits: p.fits, changes: p.changes }]; }));
      look();
    } catch (e) { console.error(e); send('backupClose'); problem('Nothing was restored', BackupWords.notRestored('other')); }
  }

  const WAYS = [
    ['add', 'Add what’s missing', 'What you have here stays. The backup adds what’s missing, and lyrics timings that are newer or marked as right.'],
    ['back', 'Go back to how it was', 'Lyrics, playlists, stats and settings become what they were then. What you made since then goes.'],
  ];
  function look() {
    const p = plans[how], ways = make('div', 'bkways'), c = BackupModel.count(file.data);
    ways.setAttribute('role', 'radiogroup'); ways.setAttribute('aria-label', 'How to restore');
    WAYS.forEach(([k, name, desc]) => {
      const b = make('button', 'bkway'); b.type = 'button'; b.dataset.how = k; b.tabIndex = k === how ? 0 : -1;
      b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(k === how));
      b.append(make('span', 'bkname', name), make('span', 'bksub', desc));
      b.addEventListener('click', () => choose(k));
      ways.append(b);
    });
    ways.addEventListener('keydown', (e) => { if (/^Arrow/.test(e.key)) { e.preventDefault(); choose(how === 'add' ? 'back' : 'add'); } });
    const said = make('div', 'bksaid'); said.setAttribute('aria-live', 'polite');
    if (!p.fits) said.append(make('p', 'bktext errortext', 'There isn’t enough room in telnes for everything in this backup.'));
    else if (!p.changes) said.append(make('p', 'bktext', how === 'add' ? 'Everything in this backup is already here.' : 'Everything is already as it was in this backup.'));
    else {
      const rows = BackupWords.changes(p.said);
      said.append(make('h3', 'bkh', 'What changes'), rows.length ? list(rows) : make('p', 'bktext', 'Only small details.'));
    }
    if (p.fits && p.said.guarded) said.append(make('p', 'bknote', 'Songs whose timing you marked as right here stay as they are.'));
    if (p.fits && p.said.unpicked) said.append(make('p', 'bknote', 'Where you marked a timing as right in the backup, it shows instead of the lyrics you chose here.'));
    const notes = [make('p', 'bknote', 'telnes first saves a copy of how things are now, then its window reloads. The music keeps playing.')];
    if (typeof Mixes !== 'undefined' && Mixes.handOver()) notes.push(make('p', 'bknote', 'The mixed playlist that’s playing stops after this song.'));
    if (file.skipped) notes.unshift(make('p', 'bknote', 'Some of this backup can’t be read and is left out.'));
    const yes = btn('Restore', 'primary', () => { busy('Restore from a backup', 'Restoring…'); send('backupRestore', 0, how); });
    yes.disabled = !p.fits || !p.changes;
    const holds = make('details', 'bkholds'), sum = make('summary', '', 'What’s in this backup');
    holds.open = shownHolds; holds.addEventListener('toggle', () => { shownHolds = holds.open; });
    holds.append(sum, list(BackupWords.holds(c, day)));
    const at = make('p', 'bktext', 'Made on ' + when(file.head.made));
    fill('look', 'Restore this backup?', [at, holds, ways, said, ...notes], [yes, cancel()]);
  }
  let shownHolds = true;
  function choose(k) {
    how = k; look();
    const on = dlg().querySelector('.bkway[aria-checked=true]'); if (on) on.focus({ preventScroll: true });
  }

  function restored(m) {
    showView('settings');
    document.querySelector('[data-set-go="set-backup"]').click();
    if (m.ok) toast('Backup restored'); else problem(m.why === 'stuck' ? 'The restore failed' : 'Nothing was restored', BackupWords.notRestored(m.why));
  }

  function answer(m) {
    if (m.type === 'backupState') { state = m; show(); const w = asked; asked = []; w.forEach((f) => f(m)); }
    else if (m.type === 'backupSaved') saved(m);
    else if (m.type === 'backupText') { if (m.n === 0) parts = []; parts[m.n] = m.text; }
    else if (m.type === 'backupOpened') opened(m);
    else if (m.type === 'restored') restored(m);
  }

  $('backupSave').addEventListener('click', () => save('hand'));
  $('backupOpen').addEventListener('click', begin);
  dlg().addEventListener('cancel', (e) => { if (step === 'busy') e.preventDefault(); });
  dlg().addEventListener('close', () => { if (file || opening) send('backupClose'); file = plans = null; parts = []; step = ''; });
  setTimeout(weekly, FIRST);
  setInterval(weekly, AGAIN);
  $('langPick').addEventListener('change', show); // (the dates)
  return { answer };
})();
