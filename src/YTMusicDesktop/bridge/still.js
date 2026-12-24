// Endless animations on a player page (loading spinners, shimmering placeholders, moving bars) stand still
// while the page is out of sight. Off the window's edge a page still counts as visible, so one spinner had it
// drawn at the screen's full rate for as long as telnes ran (YouTube Music's, 180 times a second, 2026-12-24).
// Both player pages get this, joined in front of their bridge (MainWindow.xaml.cs, which says when the page
// is shown). Animations that end are left alone: a page can wait for their end.
const telnesStill = (doc) => {
  // (Kept from before the page's own scripts: YouTube Music puts replacements of its own in their place, and an
  // animation's clock then isn't the page's `timeline` any more.)
  const timeline = doc.timeline, all = doc.getAnimations;
  const inside = typeof Element === 'function' ? Element.prototype.getAnimations : null;
  let resting = false; // (until the app says so, the page is as it always was)
  const held = new WeakSet();
  const endless = (a) => {
    if (a.playState !== 'running' || !a.animationName || a.timeline !== timeline || !a.effect) return false; // (CSS animations only, and none that follow scrolling)
    return a.effect.getTiming().iterations === Infinity;
  };
  const hold = (list) => list.forEach((a) => { if (endless(a)) { a.pause(); held.add(a); } });
  doc.addEventListener('animationstart', (e) => {
    if (resting && e.target && e.target.getAnimations) hold((inside || e.target.getAnimations).call(e.target, { subtree: true }));
  }, true);
  return {
    shown(on) {
      resting = !on;
      if (resting) { hold(all.call(doc)); return; }
      all.call(doc).forEach((a) => { if (held.delete(a) && a.playState === 'paused') a.play(); });
    },
  };
};
if (typeof module === 'object' && module && module.exports) module.exports = telnesStill;
