// telnes in other languages. The interface is written in English; this swaps each English text on screen
// for its translation as it appears (text, and the title, aria-label, placeholder and alt attributes), so the
// rest of the code stays as it is. Translations live in lang-<code>*.js as
//   TELNES_LANG.<code>.exact['English text, exactly as one piece of text on screen'] = 'translation'
//   TELNES_LANG.<code>.patterns.push([/^English with (.+) inside$/, 'translation with $1 inside'])
// Songs, artists, playlists and lyrics are never touched: they sit in places marked as content (CONTENT).
// Switching back to English puts every original text back.
(() => {
  const ATTRS = ['title', 'aria-label', 'placeholder', 'alt', 'aria-valuetext', 'data-tip'];
  // Where names of songs, artists, albums and playlists, and lyrics, show: left as they are.
  const CONTENT = '[data-notr], [data-title], [data-artist], [data-album], .t1, .t2, .cardtitle, .cardsub, .np-title, .np-artist, .line, .lyric, .word, .words, .syl, .tw, .tl-words, .ladj-w, .expl-lines, input, textarea, [contenteditable], script, style';
  const originals = new WeakMap(); // text node -> its English
  const attrOriginals = new WeakMap(); // element -> { attribute: English }
  const docs = [];
  let lang = 'en';
  let applying = false;

  const table = () => (window.TELNES_LANG && window.TELNES_LANG[lang]) || null;

  /** The text in the language chosen (English as it is, or when there's no translation). */
  function tr(s) {
    if (lang === 'en' || typeof s !== 'string') return s;
    const t = table();
    if (!t) return s;
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
    const core = m[2];
    if (!core) return s;
    if (Object.prototype.hasOwnProperty.call(t.exact, core)) return m[1] + t.exact[core] + m[3];
    for (const [re, to] of t.patterns) {
      if (re.test(core)) return m[1] + core.replace(re, typeof to === 'function' ? to : (...g) => to.replace(/\$(\d)/g, (_, n) => tr(g[Number(n)] ?? ''))) + m[3];
    }
    return s;
  }

  // A place inside content that holds the app's own words (a count, a state) is marked data-tr: translated.
  const skip = (el) => {
    if (!el || !el.closest) return true;
    const c = el.closest(CONTENT);
    if (!c) return false;
    const t = el.closest('[data-tr]');
    return !(t && c.contains(t));
  };

  function doText(node) {
    // (In English a text never translated is right as it is: a list of thousands of rows is passed over quickly.)
    if (lang === 'en' && !originals.has(node)) return;
    const el = node.parentElement;
    if (skip(el)) return;
    let saved = originals.get(node); // { en, shown }
    // (Not what was put there last: the code wrote new English into it since, and that's its English now.)
    if (!saved || (node.nodeValue !== saved.en && node.nodeValue !== saved.shown)) { saved = { en: node.nodeValue, shown: node.nodeValue }; originals.set(node, saved); }
    const want = lang === 'en' ? saved.en : tr(saved.en);
    saved.shown = want;
    if (node.nodeValue !== want) node.nodeValue = want;
  }

  // A field's typed text is the user's, but its placeholder and label are the app's.
  const FIELD = 'input, textarea';

  function doAttrs(el) {
    if (lang === 'en' && !attrOriginals.has(el)) return;
    if (el.matches && el.matches(FIELD) ? skip(el.parentElement) : skip(el)) return;
    let saved = attrOriginals.get(el);
    for (const a of ATTRS) {
      if (!el.hasAttribute(a)) continue;
      const now = el.getAttribute(a);
      if (!saved) { saved = {}; attrOriginals.set(el, saved); }
      const s = saved[a];
      if (!s || (now !== s.en && now !== s.shown)) saved[a] = { en: now, shown: now };
      const want = lang === 'en' ? saved[a].en : tr(saved[a].en);
      saved[a].shown = want;
      if (now !== want) el.setAttribute(a, want);
    }
  }

  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) { doText(root); return; }
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    if (root.nodeType === 1) {
      if (root.matches(FIELD)) { doAttrs(root); return; }
      if (skip(root) && !root.querySelector('[data-tr]')) return;
      doAttrs(root);
    }
    const w = (root.ownerDocument || root).createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => {
        // (A field is visited for its attributes; the text inside a textarea is left alone by doText.)
        if (n.nodeType !== 1 || !n.matches(CONTENT) || n.matches('[data-tr]') || n.matches(FIELD)) return NodeFilter.FILTER_ACCEPT;
        return n.querySelector('[data-tr]') ? NodeFilter.FILTER_SKIP : NodeFilter.FILTER_REJECT;
      },
    });
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n.nodeType === 3) doText(n);
      else doAttrs(n);
    }
  }

  function run(records, observer) {
    if (applying) return;
    applying = true;
    try {
      for (const r of records) {
        if (r.type === 'childList') r.addedNodes.forEach(walk);
        else if (r.type === 'characterData') doText(r.target);
        else if (r.type === 'attributes') doAttrs(r.target);
      }
    } finally {
      observer.takeRecords();
      applying = false;
    }
  }

  /** Translates a document (the interface, or the lyrics view's) now and whenever it changes. */
  function watch(doc) {
    if (!doc || docs.some((d) => d.doc === doc)) return;
    const observer = new MutationObserver((records) => run(records, observer));
    observer.observe(doc.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    docs.push({ doc, observer });
    applying = true;
    try { walk(doc.documentElement); } finally { observer.takeRecords(); applying = false; }
  }

  /** Changes the language ('en', 'hr', ...): everything showing follows at once. */
  function setLang(code) {
    lang = code && code !== 'en' && window.TELNES_LANG && window.TELNES_LANG[code] ? code : 'en';
    document.documentElement.lang = lang;
    for (const d of docs) {
      try {
        d.doc.documentElement.lang = lang;
        applying = true;
        walk(d.doc.documentElement);
      } catch { /* (a document that went away) */ } finally { d.observer.takeRecords(); applying = false; }
    }
  }

  window.I18N = { tr, watch, setLang, get lang() { return lang; } };
})();
