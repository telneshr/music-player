// The volume on a player page. telnes keeps one volume (0-100, MainWindow.xaml.cs) and both player pages
// get this, joined in front of their bridge, so a song sounds as loud from one as from the other:
// - The sound itself is set here, on the element that plays, the same on both pages. Left to the pages, the
//   same number was far quieter on Spotify's (its curve is cubic, YouTube's is straight), each new song
//   could bring back the page's own volume, and YouTube turned loud songs down (Shape of You by 6 dB),
//   which Spotify's page doesn't. It's the straight one, as telnes' slider always was: with the cubic one
//   20 could barely be heard (2026-12-23).
// - The page's own slider shows the same number, and moving it moves telnes' volume too.
//
// io: now() ms; setGain(0-1): how loud the element plays; page(): the page's own slider, 0-100 (null: not
// there, or it's about another device); setPage(v); moved(v): the person moved the page's slider;
// settle: ms until the page's slider is sure to show what it was set to; byHand() (optional): whether a
// change of the page's slider can be the person's.
const telnesVolume = (io) => {
  const PUSH_MS = 250, TRIES = 5, NEAR = 1;
  let level = null; // telnes' volume (null: not told yet)
  let fade = 1; // the sleep timer's part
  let pushedAt = -Infinity, tries = 0, fresh = false; // fresh: changed since the page's slider was last set
  let synced = false; // the page's slider has settled on `level`, so another number there is a change

  const gain = (v) => Math.min(100, Math.max(0, v)) / 100;
  const apply = () => { if (level != null) io.setGain(gain(level) * fade); };
  const near = (at) => Math.abs(at - level) <= NEAR;
  function push() {
    const at = io.page();
    if (at == null) return;
    fresh = false;
    if (near(at)) return;
    pushedAt = io.now();
    tries++;
    io.setPage(level);
  }

  return {
    set(v) {
      if (!Number.isFinite(v)) return;
      v = Math.min(100, Math.max(0, v));
      if (v !== level) { level = v; synced = false; tries = 0; fresh = true; }
      apply();
      if (fresh && io.now() - pushedAt >= PUSH_MS) push();
    },
    // How much of the volume is heard, 0-1.
    fade(part) { fade = Math.min(1, Math.max(0, part)); apply(); },
    apply,
    tick() {
      apply();
      if (level == null) return;
      const at = io.page(), waited = io.now() - pushedAt;
      if (at == null) { synced = false; tries = 0; return; }
      if (fresh) { if (waited >= PUSH_MS) push(); return; }
      if (near(at)) { if (waited >= io.settle) synced = true; return; }
      if (synced && (!io.byHand || io.byHand())) {
        level = Math.round(at);
        apply();
        io.moved(level);
        return;
      }
      if (synced) { synced = false; tries = 0; }
      if (waited >= io.settle && tries < TRIES) push();
    },
    get level() { return level; },
    // What levels measured in the sound are multiplied by, so the visualizers move the same at any volume.
    get evenOut() { const g = level == null ? 0 : gain(level); return g > 0 ? 0.5 / g : 1; },
  };
};
// The volume YouTube Music's page kept from before telnes had one of its own (1.2.0 and older): the text it keeps under
// "yt-player-volume", { data: '{"volume":20,"muted":false}' }. Null when it has none (a new PC), or it's silent there.
telnesVolume.before = (kept) => {
  try { const v = JSON.parse(JSON.parse(kept).data).volume; return Number.isFinite(v) && v > 0 && v <= 100 ? v : null; } catch { return null; }
};
if (typeof module === 'object' && module && module.exports) module.exports = telnesVolume;
