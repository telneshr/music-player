'use strict';
// Writes a restore (or puts one back that was cut off) while nothing else of telnes' interface runs. The app opens
// this page for it, keeps the undo on the disk, and closes it again: see Backup.cs for the order of things, and
// backupmodel.js for what is changed.
(() => {
  const PART = 512 * 1024; // characters in one message
  const B = BackupModel;
  const post = (cmd, value, id) => window.chrome.webview.postMessage({ cmd, value, id });
  const sendText = (cmd, text, id) => {
    const n = Math.max(1, Math.ceil(text.length / PART));
    for (let i = 0; i < n; i++) post('restorePart', i, text.slice(i * PART, (i + 1) * PART));
    post(cmd, n, id);
  };
  const parts = [], heard = [];
  let waiting = null;
  // The app's next "on you go" (or not).
  const goOn = () => new Promise((resolve) => { if (heard.length) resolve(heard.shift()); else waiting = resolve; });
  const done = (r) => post('restoreDone', 0, JSON.stringify(r));

  async function restore({ how, test, pc, version }) {
    const file = await B.read(parts.join(''));
    if (!file.ok) return { ok: false, undone: true, why: file.why };
    const real = B.stores(), now = await real.now(pc || {});
    // (A test copy shares the real storages: it works on a copy in memory, and nothing real changes.)
    const env = test ? B.memory(now) : real;
    const plan = B.plan(now, file, how);
    if (!plan.fits) return { ok: false, undone: true, why: 'full' };
    if (!plan.changes) return { ok: true, undone: false, said: plan.said };
    // First the way back: a backup of everything as it is, and the undo of just what changes.
    sendText('restoreKeep', await B.write(B.collect(now).data, { version, kind: 'before' }));
    if (!(await goOn()).ok) return { ok: false, undone: true, why: '' };
    const undo = B.undoOf(plan, now);
    sendText('restoreUndo', JSON.stringify(undo), JSON.stringify(Object.fromEntries(Object.entries(plan.pc).map(([k, v]) => [k, JSON.stringify(v)]))));
    if (!(await goOn()).ok) return { ok: false, undone: true, why: '' };
    const r = await B.applyOrUndo(plan, undo, env);
    return { ok: r.ok, undone: !!r.undone, why: r.ok ? '' : r.name === 'QuotaExceededError' ? 'full' : 'storage', said: plan.said };
  }
  async function back({ test }) {
    const undo = JSON.parse(parts.join('')), real = B.stores();
    const env = test ? B.memory(await real.now()) : real;
    for (let i = 0; ; i++) {
      try { await B.apply({ local: undo.local || {}, days: undo.days || {}, pictures: undo.pictures || {} }, env); return { ok: true }; } catch (e) { if (i === 2) throw e; }
    }
  }

  const TEXT = { en: ['Restoring your backup…', 'Putting things back as they were…'], hr: ['Vraćam tvoju kopiju…', 'Vraćam sve kako je bilo…'] };
  let lang = 'en';
  try { lang = localStorage.getItem('lang') === 'hr' ? 'hr' : 'en'; } catch { /* (English) */ }
  document.documentElement.lang = lang;
  const say = (i) => { document.getElementById('what').textContent = TEXT[lang][i]; };

  window.chrome.webview.addEventListener('message', (e) => {
    const m = e.data;
    if (m.type === 'restoreText') parts[m.n] = m.text;
    else if (m.type === 'restoreOn') { if (waiting) { const w = waiting; waiting = null; w(m); } else heard.push(m); }
    else if (m.type === 'restoreGo') { say(0); restore(m).then(done, () => done({ ok: false, undone: true, why: 'storage' })); }
    else if (m.type === 'restoreBack') { say(1); back(m).then(done, () => done({ ok: false, undone: false, why: 'storage' })); }
  });
  post('restoreReady');
})();
