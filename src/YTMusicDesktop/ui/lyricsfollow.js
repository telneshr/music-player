'use strict';

// "Back to current line": a button over the lyrics while they wait where someone scrolled to. The lyrics go back to
// the song by themselves a few seconds after the last scroll; this does the same at once.
// The lyrics view (lyrics\src\view.ts) already says when it waits, with the class "browsing" on its page, so when the
// button shows is up to lyricsfollow.css alone. Both are part of that page: the wheel, the keys, the language and the
// screens the lyrics are hidden on then work for the button as for everything else there.
const LyricsFollow = (() => {
  // Two arrows closing in on a line, drawn like the lyrics' other icons.
  const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16M12 2.5v5.5M9.2 5.6 12 8.4l2.8-2.8M12 21.5V16M9.2 18.4l2.8-2.8 2.8 2.8"/></svg>';

  function setUp(doc, api) {
    const stage = doc.querySelector('.lyrics-root > .stage');
    if (!stage) return;
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'lfollow';
    button.innerHTML = ICON + '<span>Back to current line</span>';
    // (A click doesn't keep the keyboard here, so Space stays play and pause. Tab still reaches it.)
    button.addEventListener('mousedown', (e) => e.preventDefault());
    button.addEventListener('click', () => api.view.stopFree());
    // (Only once its styles are there: they are what hides it. Right after the lines, so the first Tab reaches it.)
    const styles = doc.createElement('link');
    styles.rel = 'stylesheet';
    styles.href = '../lyricsfollow.css';
    styles.addEventListener('load', () => stage.after(button));
    doc.head.append(styles);
  }

  return { setUp };
})();
