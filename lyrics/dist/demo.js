"use strict";
(() => {
  // src/lrclib.ts
  var LRCLIB_API = "https://lrclib.net/api";
  var LRCLIB_CLIENT = "telnes-ytmusic-desktop";
  var LRC_GAP = 200;
  var abortError = () => new DOMException("Aborted", "AbortError");
  function sleepFor(ms3, signal) {
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) {
        reject(abortError());
        return;
      }
      const stop = () => {
        clearTimeout(t);
        reject(abortError());
      };
      const t = setTimeout(() => {
        if (signal) signal.removeEventListener("abort", stop);
        resolve();
      }, Math.max(0, ms3));
      if (signal) signal.addEventListener("abort", stop, { once: true });
    });
  }
  function retryAfterSeconds(h, nowMs) {
    if (h == null || h.trim() === "") return NaN;
    const s = Number(h.trim());
    if (Number.isFinite(s)) return Math.max(0, s);
    const d = Date.parse(h);
    return Number.isFinite(d) ? Math.max(0, (d - nowMs) / 1e3) : NaN;
  }
  var Lrclib = class {
    fetchFn;
    now;
    sleep;
    base;
    gap;
    timeouts;
    chain = Promise.resolve();
    lastEnd = 0;
    /** No request starts before this time (ms, wall clock): set by Retry-After and failures. */
    pauseUntil = 0;
    // Answers are kept for the song being looked up: the lookup asks LRCLIB the same things several
    // times (the same search for word timing, alternatives, the fallback).
    memo = { signal: null, map: /* @__PURE__ */ new Map() };
    constructor(opts = {}) {
      this.fetchFn = opts.fetch || ((url, init) => globalThis.fetch(url, init));
      this.now = opts.now || (() => Date.now());
      this.sleep = opts.sleep || sleepFor;
      this.base = opts.base || LRCLIB_API;
      this.gap = opts.gapMs ?? LRC_GAP;
      this.timeouts = opts.timeouts || [9e3, 12e3];
    }
    /** GET /api/<path>; null for 404. Same question for the same lookup (signal): asked once. */
    get(path, params, signal) {
      if (this.memo.signal !== signal) this.memo = { signal, map: /* @__PURE__ */ new Map() };
      const key = path + "?" + Object.entries(params).filter(([, v]) => v !== void 0 && v !== null && v !== "").map(([k, v]) => k + "=" + String(v).toLowerCase().replace(/\s+/g, " ").trim()).sort().join("&");
      let p = this.memo.map.get(key);
      if (!p) {
        p = this.request(path, params, signal);
        this.memo.map.set(key, p);
        const memo = this.memo, pp = p;
        p.catch(() => {
          if (memo.map.get(key) === pp) memo.map.delete(key);
        });
      }
      return p.then((v) => Array.isArray(v) ? v.slice() : v);
    }
    /** GET /api/get/<id>: one upload, by its id; null when there's none. (In the same line as the others.) */
    byId(id, signal) {
      return this.request("get/" + Math.floor(id), {}, signal);
    }
    /** Runs one request after the previous one has finished, the gap, and any Retry-After pause. */
    queue(signal, run) {
      const p = this.chain.then(async () => {
        await this.sleep(Math.max(this.lastEnd + this.gap, this.pauseUntil) - this.now(), signal);
        try {
          return await run();
        } finally {
          this.lastEnd = this.now();
        }
      });
      this.chain = p.catch(() => {
      });
      return p;
    }
    async request(path, params, signal) {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(params)) if (v !== void 0 && v !== null && v !== "") qs.set(k, String(v));
      for (let attempt = 0; attempt < 2; attempt++) {
        const got = await this.queue(signal, async () => {
          const ctl = new AbortController();
          const onAbort = () => ctl.abort();
          signal.addEventListener("abort", onAbort);
          const timer = setTimeout(() => ctl.abort(), this.timeouts[attempt ? 1 : 0]);
          try {
            const res = await this.fetchFn(`${this.base}/${path}?${qs}`, { headers: { "Lrclib-Client": LRCLIB_CLIENT }, signal: ctl.signal });
            return { status: res.status, ok: res.ok, wait: retryAfterSeconds(res.headers.get("Retry-After"), this.now()), data: res.ok ? await res.json() : null };
          } catch (err) {
            if (!signal.aborted) this.pauseUntil = Math.max(this.pauseUntil, this.now() + (attempt ? 1e4 : 1500));
            if (attempt || signal.aborted) throw err;
            return null;
          } finally {
            clearTimeout(timer);
            signal.removeEventListener("abort", onAbort);
          }
        });
        if (!got) continue;
        if (got.status === 404) return null;
        if (got.status === 429 || got.status >= 500) {
          const sec2 = got.wait > 0 ? got.wait : got.status === 429 ? 30 : 1.5;
          this.pauseUntil = Math.max(this.pauseUntil, this.now() + sec2 * 1e3);
          if (got.status !== 429 && attempt === 0 && sec2 <= 5) continue;
          throw new LrclibError(got.status, sec2);
        }
        if (!got.ok) throw new LrclibError(got.status, 0);
        return got.data;
      }
      return null;
    }
  };
  var LrclibError = class extends Error {
    status;
    retryAfter;
    constructor(status, retryAfter) {
      super("LRCLIB HTTP " + status);
      this.status = status;
      this.retryAfter = retryAfter;
    }
  };

  // src/latin.ts
  var CYR = {
    а: "a",
    б: "b",
    в: "v",
    г: "g",
    д: "d",
    ђ: "đ",
    е: "e",
    ж: "ž",
    з: "z",
    и: "i",
    ј: "j",
    к: "k",
    л: "l",
    љ: "lj",
    м: "m",
    н: "n",
    њ: "nj",
    о: "o",
    п: "p",
    р: "r",
    с: "s",
    т: "t",
    ћ: "ć",
    у: "u",
    ф: "f",
    х: "h",
    ц: "c",
    ч: "č",
    џ: "dž",
    ш: "š",
    ѓ: "ǵ",
    ќ: "ḱ",
    ѕ: "dz",
    ё: "jo",
    й: "j",
    щ: "šč",
    ъ: "",
    ы: "y",
    ь: "",
    э: "e",
    ю: "ju",
    я: "ja",
    є: "je",
    і: "i",
    ї: "ji",
    ґ: "g",
    ў: "ŭ"
  };
  var GRK2 = { "ου": "ou", "αυ": "av", "ευ": "ev", "ηυ": "iv", "γγ": "ng", "γκ": "gk", "γχ": "nch", "γξ": "nx" };
  var GRK = {
    α: "a",
    β: "v",
    γ: "g",
    δ: "d",
    ε: "e",
    ζ: "z",
    η: "i",
    θ: "th",
    ι: "i",
    κ: "k",
    λ: "l",
    μ: "m",
    ν: "n",
    ξ: "x",
    ο: "o",
    π: "p",
    ρ: "r",
    σ: "s",
    ς: "s",
    τ: "t",
    υ: "y",
    φ: "f",
    χ: "ch",
    ψ: "ps",
    ω: "o"
  };
  var GREEK = /[Ͱ-Ͽἀ-῿]/;
  var CYRILLIC = /[Ѐ-ӿ]/;
  var LOOKALIKE = {
    а: "a",
    е: "e",
    о: "o",
    р: "p",
    с: "c",
    у: "y",
    х: "x",
    ѕ: "s",
    і: "i",
    ј: "j",
    "ԁ": "d",
    һ: "h",
    "ԛ": "q",
    "ԝ": "w",
    А: "A",
    В: "B",
    Е: "E",
    К: "K",
    М: "M",
    Н: "H",
    О: "O",
    Р: "P",
    С: "C",
    Т: "T",
    Х: "X",
    У: "Y",
    Ѕ: "S",
    І: "I",
    Ј: "J",
    ο: "o",
    ν: "v",
    Α: "A",
    Β: "B",
    Ε: "E",
    Ζ: "Z",
    Η: "H",
    Ι: "I",
    Κ: "K",
    Μ: "M",
    Ν: "N",
    Ο: "O",
    Ρ: "P",
    Τ: "T",
    Υ: "Y",
    Χ: "X"
  };
  var LATIN_LETTER = /[A-Za-zÀ-ɏ]/;
  var isOther = (ch) => GREEK.test(ch) || CYRILLIC.test(ch);
  function fixLookalikes(text) {
    if (!text || !(GREEK.test(text) || CYRILLIC.test(text))) return text;
    return text.replace(/[\p{L}\p{M}]+/gu, (w) => {
      if (!LATIN_LETTER.test(w)) return w;
      let mixed = false;
      for (const ch of w) if (isOther(ch)) {
        if (!LOOKALIKE[ch]) return w;
        mixed = true;
      }
      return mixed ? [...w].map((ch) => LOOKALIKE[ch] ?? ch).join("") : w;
    });
  }
  function greekToLatin(s) {
    const plain3 = s.normalize("NFD").replace(/[̀-ͯ]/g, "");
    let out = "";
    for (let i = 0; i < plain3.length; i++) {
      const ch = plain3[i], lo = ch.toLowerCase();
      const pair = lo + (plain3[i + 1] || "").toLowerCase();
      let m, len = 1;
      if (GRK2[pair]) {
        m = GRK2[pair];
        len = 2;
      } else if (pair === "μπ" || pair === "ντ") {
        const start = i === 0 || !/[Ͱ-Ͽ]/.test(plain3[i - 1]);
        m = start ? pair === "μπ" ? "b" : "d" : pair === "μπ" ? "mp" : "nt";
        len = 2;
      } else m = GRK[lo];
      if (m === void 0) {
        out += ch;
        continue;
      }
      const cap = ch !== lo;
      const allCaps = cap && (plain3[i + len] || "") !== (plain3[i + len] || "").toLowerCase();
      out += !cap ? m : allCaps ? m.toUpperCase() : m[0].toUpperCase() + m.slice(1);
      i += len - 1;
    }
    return out;
  }
  function hasOtherLetters(text) {
    if (!text || !(GREEK.test(text) || CYRILLIC.test(text))) return false;
    return (fixLookalikes(text).match(/[\p{L}\p{M}]+/gu) || []).some((w) => [...w].filter(isOther).length >= 2);
  }
  function toLatin(text) {
    let s = fixLookalikes(String(text || ""));
    if (GREEK.test(s)) s = greekToLatin(s);
    if (!CYRILLIC.test(s)) return s;
    let out = "";
    for (let i = 0; i < s.length; i++) {
      const ch = s[i], lo = ch.toLowerCase(), m = CYR[lo];
      if (m === void 0) {
        out += ch;
        continue;
      }
      if (ch === lo || !m) {
        out += m;
        continue;
      }
      const near = (s[i + 1] || "") + (s[i - 1] || "");
      const allCaps = near && near === near.toUpperCase() && near !== near.toLowerCase();
      out += allCaps ? m.toUpperCase() : m[0].toUpperCase() + m.slice(1);
    }
    return out;
  }

  // src/text.ts
  var HEADING = /^\s*(\[+[^\]]*\]+|\(?\s*[x×]\s*\d+\s*\)?|\(?\s*(ref|refren|refrain|pripjev|pripev|chorus|pre-?chorus|post-?chorus|verse|strofa|kitica|bridge|intro|outro|hook|interlude|instrumental)\s*\.?\s*\d*\s*[:.]?\s*\)?\s*(\(?\s*[x×]\s*\d+\s*\)?)?)\s*$/i;
  var UNSUNG = /^\(?\s*[x×]\s*\d+\s*\)?$|^(ref|refren|refrain|pripjev|pripev|chorus)\s*[.:]$/i;
  var REPEAT_MARK = /^\(?\s*[x×]\s*\d+\s*\)?$/i;
  var LEAD_LABEL = /^(ref|refren|refrain|pripjev|pripev|chorus)\s*[.:]$/i;
  function sungPart(text) {
    const txt = cleanText(text);
    if (!txt || /^\[/.test(txt)) return text;
    if (HEADING.test(txt)) return null;
    const ws = txt.split(" ");
    let a = 0, b = ws.length;
    if (b - a > 1 && REPEAT_MARK.test(ws[b - 1]) && ws.slice(a, b - 1).some((w) => new RegExp("\\p{L}", "u").test(w))) b--;
    if (b - a > 1 && LEAD_LABEL.test(ws[a])) a++;
    return a === 0 && b === ws.length ? text : ws.slice(a, b).join(" ");
  }
  function cleanText(s) {
    return String(s ?? "").replace(/\s+/g, " ").trim();
  }
  function norm(s) {
    return String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/&/g, "and").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  }
  var NOISE = /\s*[\(\[\{][^\)\]\}]*\b(official|video|audio|lyrics?|visuali[sz]er|music\s*video|mv|hd|hq|4k|remaster(ed)?|explicit|clean|color\s*coded|full\s*album|topic|live\s*performance|performance\s*video)\b[^\)\]\}]*[\)\]\}]/gi;
  var FEAT = /\s*[\(\[]\s*(feat\.?|ft\.?|featuring|with)\s+[^\)\]]*[\)\]]/gi;
  var MESSY = /[\(\[\|]|\s[-–—]\s|official|lyric|video|vevo|topic|remaster|\bhd\b|\bmv\b/i;
  var NAME_LABEL = new RegExp("^(\\p{Lu}[\\p{L}'’.-]*(?:\\s+(?:\\p{Lu}[\\p{L}'’.-]*|i|and|&|x)){0,2})\\s*:(?:\\s+(.*))?$", "u");
  function writtenSpeakers(texts) {
    const found = /* @__PURE__ */ new Set(), labels = /* @__PURE__ */ new Set();
    for (const t of texts) {
      const txt = cleanText(t), m = txt.match(NAME_LABEL);
      if (!m || HEADING.test(txt) || LEAD_LABEL.test(m[1] + ":") || SECTION.test(m[1])) continue;
      labels.add(norm(m[1]));
      for (const w of norm(m[1]).split(" ")) if (w.length >= 2 && !["i", "and", "x"].includes(w)) found.add(w);
    }
    return labels.size >= 2 ? [...found] : [];
  }
  var SECTION_WORD = "(?:verse|chorus|hook|bridge|intro|outro|refren|refrain|strofa|pre-?chorus|post-?chorus|coro|estribillo|interlude|drop|break)";
  var SECTION = new RegExp(
    `^(?:[\\[\\(]\\s*${SECTION_WORD}(?:\\b|(?=\\d))[^\\]\\)]*[\\]\\)]\\s*:?|${SECTION_WORD}\\s*\\d*\\s*\\(?(?:[x×]\\s*\\d+)?\\)?\\s*(?::.*)?)$`,
    "i"
  );
  var SAME_SONG = /\b(remaster|radio|single|original|album\s+version|mono|stereo|clean|explicit)/i;
  var DASH_VERSION = /\s+[-–—]\s+([^-–—()[\]]*\b(remix|mix|edit|version|versi[oó]n|live|acoustic|unplugged|instrumental|karaoke|sped up|slowed|rework|bootleg|vip|extended|club|dub|demo)\b[^-–—()[\]]*)$/i;
  function dashVersion(t) {
    const s = String(t || "");
    return SAME_SONG.test(s.match(DASH_VERSION)?.[1] || "") ? s : s.replace(DASH_VERSION, " ($1)");
  }
  function core(s) {
    return norm(dashVersion(s).replace(/\s*[\(\[\{][^\)\]\}]*[\)\]\}]/g, " "));
  }
  function tokens(s) {
    return new Set(s.split(" ").filter(Boolean));
  }
  var FILLER = /* @__PURE__ */ new Set(["the", "a", "an", "of", "from", "to", "in", "on", "for", "and", "main", "song"]);
  function jaccard(a, b) {
    const A = tokens(a), B = tokens(b);
    if (!A.size || !B.size) return 0;
    let n = 0;
    for (const x of A) if (B.has(x)) n++;
    return n / (A.size + B.size - n);
  }
  function jaccardCore(a, b) {
    const f = (s) => s.split(" ").filter((w) => w && !FILLER.has(w)).join(" ");
    return jaccard(f(a), f(b));
  }
  function searchTitle(t) {
    t = dashVersion(t);
    return t.replace(/\s*[\(\[][^\)\]]*[\)\]]/g, "").trim() || t;
  }
  function versionTag(t) {
    const s = dashVersion(t).replace(NOISE, " ").replace(FEAT, " ");
    return norm((s.match(/[\(\[\{][^\)\]\}]*[\)\]\}]/g) || []).join(" "));
  }
  function taggedTitle(t) {
    return dashVersion(t).replace(NOISE, "").replace(FEAT, "").replace(/\s*\|.*$/, "").replace(/\s+/g, " ").trim();
  }
  function tagMatch(want, title) {
    const Q = tokens(versionTag(want));
    if (!Q.size) return 0;
    const R = tokens(versionTag(title));
    return [...Q].every((w) => R.has(w)) ? 1 : R.size ? -2 : -1;
  }
  var VARIANT = /\b(remix|mix|edit|version|versi[oó]n|live|acoustic|unplugged|instrumental|karaoke|sped|slowed|rework|bootleg|vip|cover|remaster(ed)?|demo|extended|club|dub)\b/gi;
  function variantOf(title) {
    const extra = String(title || "").match(/[\(\[][^\)\]]*[\)\]]|\s[-–—]\s.*$/g) || [];
    const words4 = extra.join(" ").replace(NOISE, " ").match(VARIANT) || [];
    return [...new Set(words4.map((w) => w.toLowerCase().replace(/ed$/, "").replace("versión", "version")))].sort().join(" ");
  }
  function lineLike(a, b) {
    a = norm(a).replace(/ /g, "");
    b = norm(b).replace(/ /g, "");
    if (a === b) return 1;
    if (a.length < 2 || b.length < 2) return 0;
    const m = /* @__PURE__ */ new Map();
    for (let i = 0; i < a.length - 1; i++) {
      const g = a.slice(i, i + 2);
      m.set(g, (m.get(g) || 0) + 1);
    }
    let n = 0;
    for (let i = 0; i < b.length - 1; i++) {
      const g = b.slice(i, i + 2), c = m.get(g);
      if (c) {
        n++;
        m.set(g, c - 1);
      }
    }
    return 2 * n / (a.length + b.length - 2);
  }
  function sameLine(line, tr2) {
    const a = norm(line).split(" ").filter(Boolean), b = norm(tr2).split(" ").filter(Boolean);
    if (!b.length) return true;
    if (!a.length) return false;
    const left = a.slice();
    let shared = 0;
    for (const w of b) {
      const i = left.findIndex((x) => x === w || spelledLike(x, w));
      if (i >= 0) {
        shared++;
        left.splice(i, 1);
      }
    }
    return shared >= b.length * 0.85 && shared >= a.length * 0.6;
  }
  function spelledLike(x, y) {
    const n = Math.min(x.length, y.length);
    if (n < 3 || x[0] !== y[0] || Math.abs(x.length - y.length) > 2) return false;
    return editDistance(x, y) <= (n >= 5 ? 2 : 1);
  }
  function editDistance(x, y) {
    let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
    for (let i = 1; i <= x.length; i++) {
      const cur = [i];
      for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[y.length];
  }
  function lowerBound(arr, x) {
    let lo = 0, hi = arr.length;
    while (lo < hi) {
      const m = lo + hi >> 1;
      if (arr[m] < x) lo = m + 1;
      else hi = m;
    }
    return lo;
  }
  var NOT_ENGLISH = /[äöüåøæßčćžšđłńśźżőűğışñõãœ\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Devanagari}]/iu;
  function plainlyNotIn(lang, line, names = "") {
    if (norm(lang).split(" ")[0] !== "english") return false;
    const words4 = (s) => fixLookalikes(s).toLowerCase().split(/[^\p{L}\p{M}]+/u).filter(Boolean);
    const skip = new Set(words4(names));
    return words4(line).some((w) => !skip.has(w) && NOT_ENGLISH.test(w));
  }
  var ENGLISH_SMALL = /(?:^| )(?:the|you|your|and|my|are|with|that|this|what|have|of|it|we|not|when|will|from|i m|don t|can t)(?= |$)/;
  function translatedToEnglish(lines) {
    const L2 = lines.filter((l) => l.tr && !sameLine(l.text, l.tr));
    if (L2.length < 4) return false;
    const share = (f) => L2.filter((l) => ENGLISH_SMALL.test(norm(f(l)))).length / L2.length;
    const tr2 = share((l) => l.tr);
    return tr2 >= 0.4 && share((l) => l.text) < tr2 / 2;
  }

  // src/hangul.ts
  var L = ["g", "kk", "n", "d", "tt", "r", "m", "b", "pp", "s", "ss", "", "j", "jj", "ch", "k", "t", "p", "h"];
  var V = ["a", "ae", "ya", "yae", "eo", "e", "yeo", "ye", "o", "wa", "wae", "oe", "yo", "u", "wo", "we", "wi", "yu", "eu", "ui", "i"];
  var T = [
    ["", ""],
    ["", "g"],
    ["", "kk"],
    ["g", "s"],
    ["", "n"],
    ["n", "j"],
    ["n", "h"],
    ["", "d"],
    ["", "r"],
    ["l", "g"],
    ["l", "m"],
    ["l", "b"],
    ["l", "s"],
    ["l", "t"],
    ["l", "p"],
    ["l", "h"],
    ["", "m"],
    ["", "b"],
    ["b", "s"],
    ["", "s"],
    ["", "ss"],
    ["ng", ""],
    ["", "j"],
    ["", "ch"],
    ["", "k"],
    ["", "t"],
    ["", "p"],
    ["", "h"]
  ];
  var END = ["", "k", "k", "k", "n", "n", "n", "t", "l", "k", "m", "l", "l", "l", "p", "l", "m", "p", "p", "t", "t", "ng", "t", "t", "k", "t", "p", "t"];
  var NASAL = { k: "ng", t: "n", p: "m" };
  var BREATHED = { g: "k", d: "t", b: "p", j: "ch" };
  var SAID = [
    [/꽃잎/g, "꼰닙"],
    [/나뭇잎/g, "나문닙"],
    [/풀잎/g, "풀립"],
    [/한여름/g, "한녀름"],
    [/첫여름/g, "천녀름"],
    [/서울역/g, "서울력"],
    [/깻잎/g, "깬닙"],
    [/밟([고는지다])/g, "밥$1"]
  ];
  var HANGUL = /[가-힣]/;
  function readHangul(word) {
    for (const [re, as] of SAID) word = word.replace(re, as);
    const s = [...word].map((c) => {
      const n = c.charCodeAt(0) - 44032;
      return { l: L[Math.floor(n / 588)], v: V[Math.floor(n / 28) % 21], t: n % 28, end: "" };
    });
    s.forEach((a, i) => {
      a.end = END[a.t];
      const b = s[i + 1];
      if (!b || !a.t) return;
      const [stays, moves] = T[a.t], h = moves === "h";
      if (b.l === "" && a.t !== 21) {
        const i1 = b.v === "i" || b.v === "yeo";
        a.end = h && stays === "n" ? "" : h && stays === "l" ? "" : stays === "g" ? "k" : stays === "b" ? "p" : stays;
        b.l = h ? stays === "n" ? "n" : stays === "l" ? "r" : "" : i1 && moves === "d" ? "j" : i1 && moves === "t" ? "ch" : moves;
      } else if (h && BREATHED[b.l]) {
        a.end = stays;
        b.l = BREATHED[b.l];
      } else if (h && b.l === "s") a.end = stays;
      else if (h && b.l === "n") {
        a.end = stays === "l" ? "l" : "n";
        if (stays === "l") b.l = "l";
      } else if (b.l === "h" && NASAL[a.end]) {
        const said = a.end === "k" ? "k" : a.end === "p" ? "p" : moves === "j" || moves === "ch" || moves === "d" && b.v === "i" ? "ch" : "t";
        a.end = moves && stays === "l" ? "l" : "";
        b.l = said;
      } else if (b.l === "h" && a.t === 5) {
        a.end = "n";
        b.l = "ch";
      } else if (NASAL[a.end] && (b.l === "n" || b.l === "m")) a.end = NASAL[a.end];
      else if (NASAL[a.end] && b.l === "r") {
        a.end = NASAL[a.end];
        b.l = "n";
      } else if ((a.end === "m" || a.end === "ng") && b.l === "r") b.l = "n";
      else if (a.end === "n" && b.l === "r") {
        a.end = "l";
        b.l = "l";
      } else if (a.end === "l" && (b.l === "n" || b.l === "r")) b.l = "l";
      else if (a.t === 9 && b.l === "g") a.end = "l";
    });
    return s.map((a) => a.l + a.v + a.end);
  }

  // src/kana.ts
  var ROWS = {
    あ: "a",
    い: "i",
    う: "u",
    え: "e",
    お: "o",
    か: "ka",
    き: "ki",
    く: "ku",
    け: "ke",
    こ: "ko",
    が: "ga",
    ぎ: "gi",
    ぐ: "gu",
    げ: "ge",
    ご: "go",
    さ: "sa",
    し: "shi",
    す: "su",
    せ: "se",
    そ: "so",
    ざ: "za",
    じ: "ji",
    ず: "zu",
    ぜ: "ze",
    ぞ: "zo",
    た: "ta",
    ち: "chi",
    つ: "tsu",
    て: "te",
    と: "to",
    だ: "da",
    ぢ: "ji",
    づ: "zu",
    で: "de",
    ど: "do",
    な: "na",
    に: "ni",
    ぬ: "nu",
    ね: "ne",
    の: "no",
    は: "ha",
    ひ: "hi",
    ふ: "fu",
    へ: "he",
    ほ: "ho",
    ば: "ba",
    び: "bi",
    ぶ: "bu",
    べ: "be",
    ぼ: "bo",
    ぱ: "pa",
    ぴ: "pi",
    ぷ: "pu",
    ぺ: "pe",
    ぽ: "po",
    ま: "ma",
    み: "mi",
    む: "mu",
    め: "me",
    も: "mo",
    や: "ya",
    ゆ: "yu",
    よ: "yo",
    ら: "ra",
    り: "ri",
    る: "ru",
    れ: "re",
    ろ: "ro",
    わ: "wa",
    ゐ: "i",
    ゑ: "e",
    を: "o",
    ん: "n",
    ゔ: "vu",
    ぁ: "a",
    ぃ: "i",
    ぅ: "u",
    ぇ: "e",
    ぉ: "o",
    ゃ: "ya",
    ゅ: "yu",
    ょ: "yo",
    ゎ: "wa",
    "ゕ": "ka",
    "ゖ": "ke"
  };
  var SMALL = /[ぁぃぅぇぉゃゅょゎ]/;
  var PARTICLES = { は: "wa", へ: "e", には: "niwa", では: "dewa", とは: "towa" };
  var WHOLE = { こんにちは: "konnichiwa", こんばんは: "konbanwa" };
  var ENDINGS = /^(?:た|て|ちゃう?|ちゃった|じゃう|ます|まし|ました|ませ|ません|ない|なかっ|なく|なきゃ|たい|たく|たら|たり|れる|られる|せる|させる|れ|られ|せ|ば|した|う|よう|ん|さ|く|き|い|かっ)$/;
  var KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
  var plain = (s) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 96));
  function readKana(text) {
    const s = plain(text), out = [];
    let at = 0, double = false;
    for (let i = 0; i < s.length; ) {
      if (s[i] === "っ") {
        double = true;
        i++;
        continue;
      }
      let n = 1, r;
      if (s[i] === "ー") r = (out[out.length - 1]?.latin || "").match(/[aeiou](?=[^aeiou]*$)/)?.[0] || "";
      else {
        r = ROWS[s[i]] ?? s[i];
        if (s[i + 1] && SMALL.test(s[i + 1]) && !SMALL.test(s[i])) {
          const small = ROWS[s[i + 1]], y = small[0] === "y";
          const stem = r.slice(0, -1);
          if (y && /i$/.test(r) && r.length > 1) {
            r = /^(?:sh|ch|j)$/.test(stem) ? stem + small.slice(1) : stem + small;
            n = 2;
          } else if (y) {
            r = stem + small;
            n = 2;
          } else if (s[i] === "う") {
            r = "w" + small;
            n = 2;
          } else if (r.length > 1 && r.slice(-1) !== small) {
            r = (s[i] === "く" ? "kw" : s[i] === "ぐ" ? "gw" : stem) + small;
            n = 2;
          }
        }
        if (s[i] === "ん" && s[i + 1] && /^[aiueoy]/.test(ROWS[s[i + 1]] || "")) r = "n'";
      }
      if (double) {
        if (/^[bcdfghjkmpqrstvwz]/.test(r)) r = (r.startsWith("ch") ? "t" : r[0]) + r;
        double = false;
      }
      i += n;
      out.push({ text: text.slice(at, i), latin: r });
      at = i;
    }
    if (at < text.length) {
      if (out.length) out[out.length - 1].text += text.slice(at);
      else out.push({ text: text.slice(at), latin: "" });
    }
    return out;
  }
  function readKanaWord(word, first = false) {
    const said = WHOLE[word] || !first && PARTICLES[word];
    if (!said) return readKana(word);
    const parts = readKana(word), last = parts[parts.length - 1];
    last.latin = last.text === "は" ? "wa" : "e";
    return parts;
  }
  var words;
  function kanaWords(run) {
    if (words === void 0) {
      try {
        words = new Intl.Segmenter("ja", { granularity: "word" });
      } catch {
        words = null;
      }
    }
    if (!words) return [run];
    const out = [];
    for (const { segment } of words.segment(run)) {
      const last = out[out.length - 1];
      if (last && (/[っッ]$/.test(last) || segment === "で" && /ない$/.test(last) || ENDINGS.test(segment) || /^[ーっッぁぃぅぇぉゃゅょァィゥェォャュョ]/.test(segment))) out[out.length - 1] += segment;
      else out.push(segment);
    }
    return out;
  }

  // src/estimate.ts
  function syllables(w, lang = "") {
    const s = w.toLowerCase();
    const cjk = s.match(/[぀-ヿ㐀-鿿가-힯]/g);
    if (cjk) return cjk.length;
    if (lang === "en") return sylEn(s);
    if (lang === "fr") return sylFr(s);
    if (lang === "sc") return sylSlavic(s);
    const v = s.match(/[aeiouyàáâãäåæăèéêëěìíîïòóôõöøœùúûüůýÿąęıőűаеёиоуыэюяіїєαεηιουωάέήίόύώϊϋΐΰ]+/g);
    if (v) return v.length;
    const letters = (s.match(new RegExp("\\p{L}", "gu")) || []).length;
    return Math.max(1, Math.round(letters / 2.5));
  }
  function sylEn(s) {
    let w = s.replace(/[^a-z]/g, "");
    if (w.length <= 3) return 1;
    w = w.replace(/(?:[^laeiouy]es|[^laeiouy]ed|[^laeiouy]e)$/, "").replace(/^y/, "");
    return Math.max(1, (w.match(/[aeiouy]{1,2}/g) || []).length);
  }
  function sylFr(s) {
    const w = s.replace(/[^a-zàâäæçéèêëîïôœùûüÿ]/g, "");
    if (!w) return 1;
    const w2 = w.length > 3 ? w.replace(/(?<=[^aeiouyàâäéèêëîïôœùûü])(es|e|ent)$/, "") : w;
    return Math.max(1, (w2.match(/[aeiouyàâäæéèêëîïôœùûüÿ]+/g) || []).length);
  }
  function sylSlavic(s) {
    const w = s.replace(/[^a-zčćžšđа-яёђјљњћџіїєґ]/g, "");
    if (!w) return 1;
    let n = (w.match(/[aeiouаеёиоуыэюяіїє]/g) || []).length;
    n += (w.match(/(?:(?<=[^aeiouаеёиоуыэюяіїє])|^)[rр](?=[^aeiouаеёиоуыэюяіїєrр])/g) || []).length;
    return Math.max(1, n);
  }
  var LANG_WORDS = {
    en: "the and you i me my your it to a in of is that i'm don't we all be on this what so can just know oh baby when now like never no with for are it's can't got get go want love yeah up down let's gonna wanna",
    de: "ich und die der das du nicht ist ein eine mich mir dich dir wir es zu auf mit sich auch wie was so noch nur bin hab kein keine wenn aber sie er im den dem von für alles immer nie mein dein",
    fr: "je tu il elle le la les et un une des de du que qui pas ne mon ma mes ton ta tes est c'est moi toi nous vous dans pour sur avec plus comme mais j'ai oui suis",
    es: "el la los las y que de en un una mi tu te me no es por con para lo se yo como más pero quiero si ya muy todo eres estoy del al",
    nl: "ik je jij de het een en niet is dat van op mijn zijn we wij maar met voor ook als nog wat er dan mij me naar",
    sc: "je i da ne se mi ti sam si sa na u za od to me te ja moj moja tvoj tvoja sve kad kao ali što šta nije bez samo mene tebe još ovo sad ni bi će"
  };
  var LANG_SETS = Object.fromEntries(Object.entries(LANG_WORDS).map(([k, v]) => [k, new Set(v.split(" "))]));
  var LANG_MARKS = { sc: /[čćžšđ]|[а-яёђјљњћџ]/g, de: /[äöüß]/g, fr: /[éèêàçùûœ]/g, es: /[ñ¿¡áíóú]/g, nl: /\bij|ij\b/g };
  function lyricsLang(lines) {
    const text = lines.map((l) => l.text || "").join(" ").toLowerCase().replace(/[’`]/g, "'");
    const words4 = text.match(/[\p{L}\p{N}_']+/gu) || [];
    if (!words4.length) return "";
    const score2 = {};
    for (const [k, set] of Object.entries(LANG_SETS)) {
      let n = 0;
      for (const x of words4) if (set.has(x)) n++;
      score2[k] = n;
    }
    for (const [k, rx] of Object.entries(LANG_MARKS)) score2[k] += 3 * (text.match(rx) || []).length;
    const best = Object.keys(score2).reduce((a, b) => score2[b] > score2[a] ? b : a);
    return score2[best] >= Math.max(3, 0.08 * words4.length) ? best : "";
  }
  var PAUSE_AFTER = /[,;:…!?.–—]["'’”)\]]*\s*$/;
  var EST = {
    base: 0.25,
    basePause: 0.1,
    lastSpan: 0,
    pauseMin: 0.35,
    pauseFrac: 1,
    pauseMax: 0.8,
    holdLastFrac: 0.45,
    holdLastMax: 0.7,
    holdCommaFrac: 0.3,
    holdCommaMax: 0.25,
    dense: 3,
    rateQ: 0.25,
    rateMul: 0.98,
    stretch: 0,
    alpha: 1,
    fFirst: 0.85,
    fLast: 1,
    fShort: 0.8,
    fLastRoomy: 1.15,
    pauseTotal: 1.6,
    fElong: 1.6,
    fInterj: 1.6,
    fElongMax: 4,
    pauseRel: 0.35,
    gapRatio: 2.5,
    pauseRelGap: 0.15,
    localW: 3,
    localQ: 0.5,
    localMax: 3,
    localMin: 1.8
  };
  function backgroundFlags(parts) {
    let depth = 0;
    const lead = leadingParens(parts);
    return parts.map((p, i) => {
      const w = p.trim();
      if (w.startsWith("(")) depth++;
      const inBg = depth > 0 && i >= lead;
      if (/\)[,.!?;:…"'’]*$/.test(w)) depth = Math.max(0, depth - 1);
      return inBg;
    });
  }
  function leadingParens(parts) {
    if (!parts.length || !parts[0].trim().startsWith("(")) return 0;
    let depth = 0;
    for (let i = 0; i < parts.length; i++) {
      const w = parts[i].trim();
      if (w.startsWith("(")) depth++;
      if (/\)[,.!?;:…"'’]*$/.test(w)) depth = Math.max(0, depth - 1);
      if (depth === 0) return i + 1;
    }
    return parts.length;
  }
  function mostlyMain(bg) {
    const n = bg.filter(Boolean).length;
    return n > 0 && n < bg.length / 2;
  }
  function estimateWords(text, t, end, rate = 0.26, lang = "") {
    const parts = text.match(/\S+\s*/g);
    if (!parts || !parts.length) return null;
    const bg = backgroundFlags(parts);
    if (!mostlyMain(bg)) return estimateSung(parts, t, end, rate, lang);
    const main = estimateSung(parts.filter((_, i) => !bg[i]), t, end, rate, lang);
    if (!main) return null;
    const mainEnd = main[main.length - 1].end, span = Math.max(0.3, mainEnd - t);
    const out = [];
    let k = 0;
    for (let i = 0; i < parts.length; ) {
      if (!bg[i]) {
        out.push(main[k++]);
        i++;
        continue;
      }
      let j = i;
      while (j < parts.length && bg[j]) j++;
      const seg = parts.slice(i, j), syl = seg.map((p) => Math.max(0.5, syllables(p, lang)));
      const prev = k > 0 ? main[k - 1] : null, last = j >= parts.length;
      let a, b;
      if (!prev) {
        a = t;
        b = t + Math.min(span, Math.max(0.6, syl.reduce((x, y) => x + y, 0) * rate));
      } else if (last) {
        a = Math.min(t + span * 0.5, mainEnd - 0.4);
        b = mainEnd;
      } else {
        a = prev.end;
        b = Math.min(mainEnd, a + Math.max(0.5, syl.reduce((x, y) => x + y, 0) * rate));
      }
      if (b - a < 0.3) b = a + 0.3;
      const tot = syl.reduce((x, y) => x + y, 0);
      let at = a;
      seg.forEach((p, q4) => {
        const d = (b - a) * syl[q4] / tot;
        out.push({ t: at, end: at + d, text: p, bg: true });
        at += d;
      });
      i = j;
    }
    const over = Math.max(...out.map((w) => w.end));
    if (over > end && end > t) {
      const f = (end - t) / (over - t);
      for (const w of out) {
        w.t = t + (w.t - t) * f;
        w.end = t + (w.end - t) * f;
      }
    }
    return out;
  }
  var INTERJ = /^\W*(o+h+|o{2,}|a+h+|ye+a+h*|whoa|woah|e+h|ay+|ai+|m{2,}|hm+)\W*$/i;
  function drawnOut(p) {
    let f = INTERJ.test(p) ? EST.fInterj : 1;
    for (const m of p.toLowerCase().matchAll(new RegExp("(\\p{L})\\1{2,}", "gu"))) f *= 1 + EST.fElong * (m[0].length - 2);
    return Math.min(EST.fElongMax, f);
  }
  function estimateSung(parts, t, end, rate, lang) {
    const breaks = parts.map((p, i) => i < parts.length - 1 && PAUSE_AFTER.test(p));
    const nb = breaks.filter(Boolean).length;
    const raw0 = parts.map((p) => syllables(p, lang));
    const raw = raw0.map((n, i) => n * drawnOut(parts[i]));
    const rawTotal = raw.reduce((a, b) => a + b, 0);
    const avail = end - t - 0.15;
    const dense = rawTotal / Math.max(0.5, avail) >= EST.dense;
    const roomy = avail > rawTotal * rate + EST.base + 0.6;
    const wt = raw.map((n, i) => {
      let x = Math.max(0.5, n) ** EST.alpha;
      if (raw0[i] === 1 && parts[i].replace(/[^\p{L}\p{N}_]/gu, "").length <= 3 && !INTERJ.test(parts[i])) x *= EST.fShort;
      if (i === 0) x *= EST.fFirst;
      if (i === parts.length - 1) x *= EST.fLast * (roomy ? EST.fLastRoomy : 1);
      else if (breaks[i] && !dense) x *= EST.fLast;
      return x;
    });
    const total = wt.reduce((a, b) => a + b, 0);
    const speech = Math.max(0.6, rawTotal * rate + EST.base + EST.lastSpan * rate);
    const need = rawTotal * rate;
    const spare = Math.min(avail - Math.max(0.6, need + EST.basePause), (avail > EST.gapRatio * need ? EST.pauseRelGap : EST.pauseRel) * need);
    const pause = nb && !dense && spare > EST.pauseMin ? Math.min(EST.pauseMax, spare * EST.pauseFrac / nb, EST.pauseTotal / nb) : 0;
    const room = avail - pause * nb;
    const sing = Math.max(0.3, Math.min(room, speech + EST.stretch * Math.max(0, room - speech)));
    const left = Math.max(0, room - sing);
    const holdLast = dense ? 0 : Math.min(EST.holdLastMax, left * EST.holdLastFrac);
    const leftComma = avail > EST.gapRatio * need ? Math.min(left - holdLast, EST.pauseRelGap * need) : left - holdLast;
    const holdComma = dense || !nb ? 0 : Math.min(EST.holdCommaMax, leftComma * EST.holdCommaFrac / nb);
    let at = t;
    const out = parts.map((p, i) => {
      let d = sing * wt[i] / total;
      if (i === parts.length - 1) d += holdLast;
      else if (breaks[i]) d += holdComma;
      const w = { t: at, end: at + d, text: p };
      at += d + (breaks[i] ? pause : 0);
      return w;
    });
    const last = out[out.length - 1].end;
    if (last > end && end > t) {
      const f = (end - t) / (last - t);
      for (const w of out) {
        w.t = t + (w.t - t) * f;
        w.end = t + (w.end - t) * f;
      }
    }
    return out;
  }
  function songRate(lines, lang = lyricsLang(lines)) {
    const r = [];
    for (let i = 0; i + 1 < lines.length; i++) {
      const l = lines[i], n = lines[i + 1];
      if (!l.text || !n.text) continue;
      const syl = (l.text.match(/\S+/g) || []).reduce((a, w) => a + syllables(w, lang), 0);
      const dt = n.t - l.t;
      if (syl >= 4 && dt > 0.4 && dt < 12) r.push(dt / syl);
    }
    if (r.length < 6) return 0.26;
    r.sort((a, b) => a - b);
    return Math.min(0.45, Math.max(0.13, r[Math.floor(r.length * EST.rateQ)] * EST.rateMul));
  }

  // src/readings.ts
  var HAN = /[\p{Script=Han}々〆]/u;
  var JAPANESE = /[\p{Script=Han}々〆\p{Script=Hiragana}\p{Script=Katakana}ー]/u;
  var SIGNS = {
    "、": ",",
    "，": ",",
    "。": ".",
    "．": ".",
    "！": "!",
    "？": "?",
    "：": ":",
    "；": ";",
    "（": "(",
    "）": ")",
    "「": "“",
    "」": "”",
    "『": "“",
    "』": "”",
    "《": "“",
    "》": "”",
    "〈": "“",
    "〉": "”",
    "【": "[",
    "】": "]",
    "［": "[",
    "］": "]",
    "・": " ",
    "～": "~",
    "〜": "~",
    "…": "…",
    "　": " "
  };
  var OPENING = /[\p{Ps}\p{Pi}]/u;
  var LETTER = /[\p{L}\p{N}]/u;
  var isEastern = (text) => !!text && (HANGUL.test(text) || JAPANESE.test(text));
  function hanLanguage(texts) {
    let kana = 0, han = 0;
    for (const t of texts) if (t) {
      if (KANA.test(t)) kana++;
      else if (HAN.test(t)) han++;
    }
    return !kana && !han ? "" : kana >= Math.max(1, (kana + han) * 0.15) ? "ja" : "zh";
  }
  function readLine(text, han, wants, readers = {}) {
    if (!isEastern(text)) return null;
    if (KANA.test(text)) han = "ja";
    const out = [];
    let changed = false;
    const add = (from, to, latin, same = false) => {
      out.push({ from, to, latin, ...same ? { same } : {} });
      if (!same) changed = true;
    };
    const spaced = (at) => at > 0 && !/\s/.test(text[at - 1]);
    for (let i = 0; i < text.length; ) {
      let j = i + 1;
      const c = text[i];
      if (HANGUL.test(c)) {
        while (j < text.length && HANGUL.test(text[j])) j++;
        if (!wants("ko")) {
          add(i, j, text.slice(i, j), true);
          i = j;
          continue;
        }
        readHangul(text.slice(i, j)).forEach((r, k) => add(i + k, i + k + 1, r));
        i = j;
        continue;
      }
      if (JAPANESE.test(c) && (han || !HAN.test(c))) {
        while (j < text.length && JAPANESE.test(text[j])) j++;
        const run = text.slice(i, j);
        if (!wants(han)) {
          add(i, j, run, true);
          i = j;
          continue;
        }
        if (han === "zh") {
          const r = readers.zh ? readers.zh(run) : null;
          if (!r || r.length !== [...run].length) return null;
          let at = i;
          [...run].forEach((ch, k) => {
            add(at, at + ch.length, (k || spaced(i) ? " " : "") + r[k]);
            at += ch.length;
          });
        } else {
          const read = readers.ja ? readers.ja(run) : null;
          if (read && read.map((w) => w.text).join("") !== run) return null;
          if (!read && HAN.test(run)) return null;
          let at = i;
          (read ? read.map((w) => [w]) : kanaWords(run).map((w, k) => readKanaWord(w, i === 0 && k === 0))).forEach((word, k) => word.forEach((p, q4) => {
            add(at, at + p.text.length, (!q4 && (k || spaced(i)) ? " " : "") + p.latin);
            at += p.text.length;
          }));
        }
        i = j;
        continue;
      }
      if (HAN.test(c)) return null;
      if (LETTER.test(c)) {
        while (j < text.length && !/\s/.test(text[j]) && !JAPANESE.test(text[j]) && !HANGUL.test(text[j]) && !SIGNS[text[j]]) j++;
        add(i, j, (i > 0 && isEastern(text[i - 1]) ? " " : "") + text.slice(i, j), true);
        i = j;
        continue;
      }
      const sign = SIGNS[c] ?? c;
      add(i, j, sign !== c && /[,.!?:;)”\]]/.test(sign) ? sign + " " : sign !== c && /[(“[]/.test(sign) ? " " + sign : sign, true);
      i = j;
    }
    if (!changed) return null;
    let end = " ";
    out.forEach((p, k) => {
      p.latin = p.latin.replace(/\s+/g, " ");
      if (p.latin.startsWith(" ") && (end === " " || OPENING.test(end))) p.latin = p.latin.slice(1);
      if (/^ ?[,.!?:;)”\]]/.test(p.latin) && end === " " && k) {
        const b = out[k - 1];
        if (b.latin.endsWith(" ")) b.latin = b.latin.slice(0, -1);
      }
      if (p.latin) end = p.latin[p.latin.length - 1];
    });
    const last = out[out.length - 1];
    last.latin = last.latin.trimEnd();
    return out;
  }
  var latinOf = (pieces) => pieces.map((p) => p.latin).join("").replace(/\s+/g, " ").trim();
  function sentPieces(text, sent) {
    const chars = [];
    for (let i = 0; i < text.length; i++) if (!/\s/.test(text[i])) chars.push(i);
    if (!chars.length || !sent.length || sent[sent.length - 1][0] !== chars.length) return null;
    const at = (n) => n >= chars.length ? text.length : chars[n];
    if (sent.length > 1) return sent.map(([to, latin2], k) => ({ from: at(k ? sent[k - 1][0] : 0), to: at(to), latin: latin2 }));
    const latin = sent[0][1], parts = latin.match(/\S+\s*/g) || [];
    const words4 = [...text.matchAll(/\S+/g)].map((m) => [m.index, m.index + m[0].length]);
    const units = [...text.matchAll(/[\p{Script=Han}々]|[^\s\p{Script=Han}々\p{P}\p{S}][^\s\p{Script=Han}々]*/gu)].map((m) => [m.index, m.index + m[0].length]);
    const fit = [words4, units].find((u) => u.length === parts.length);
    if (!fit) return [{ from: 0, to: text.length, latin }];
    return fit.map(([from], k) => ({ from: k ? from : 0, to: fit[k + 1] ? fit[k + 1][0] : text.length, latin: parts[k] }));
  }
  var weightOf = (latin) => LETTER.test(latin) ? Math.max(1, syllables(latin.normalize("NFD").replace(new RegExp("\\p{M}", "gu"), ""))) : 0;
  function latinWords(words4, pieces) {
    const text = words4.map((w) => w.text).join("");
    const load2 = new Float64Array(text.length + 1);
    for (const p of pieces) for (let i = p.from; i < Math.min(p.to, text.length); i++) load2[i + 1] = weightOf(p.latin) / Math.max(1, p.to - p.from);
    for (let i = 1; i <= text.length; i++) load2[i] += load2[i - 1];
    let n = 0;
    const spans = words4.map((w) => {
      const from = n;
      n += w.text.length;
      return { w, from, to: n, a: load2[from], b: load2[n] };
    });
    const sung = spans.filter((s) => s.b > s.a), E = 1e-6;
    const timeIn = (s, x) => {
      const end = s.w.end ?? s.w.t;
      return s.w.t + (end - s.w.t) * Math.min(1, Math.max(0, (x - s.a) / (s.b - s.a)));
    };
    const out = [];
    let before = "";
    const put = (latin, x0, x1) => {
      if (!latin) return;
      if (!LETTER.test(latin) || !sung.length) {
        if (out.length && !OPENING.test(latin)) out[out.length - 1].text += latin;
        else before += latin;
        return;
      }
      const first = sung.find((s) => s.b > x0 + E) || sung[sung.length - 1], last = sung.filter((s) => s.a < x1 - E).pop() || first;
      const t = timeIn(first, x0), { bg, bgTimed } = first.w;
      out.push({ t, end: Math.max(t, timeIn(last, x1)), text: before + latin, ...bg ? { bg } : {}, ...bgTimed ? { bgTimed } : {} });
      before = "";
    };
    for (const p of pieces) {
      const own = p.latin.trim(), a = load2[Math.min(p.from, n)], b = load2[Math.min(p.to, n)];
      const cuts = p.same && text.slice(p.from, p.to) === own ? spans.filter((s) => s.from > p.from && s.from < p.to).map((s) => s.from) : [];
      if (cuts.length) {
        const at = [p.from, ...cuts, p.to], lead = p.latin.indexOf(own);
        at.slice(1).forEach((to, k) => put((k ? "" : p.latin.slice(0, lead)) + own.slice(at[k] - p.from, to - p.from) + (to === p.to ? p.latin.slice(lead + own.length) : ""), load2[at[k]], load2[to]));
        continue;
      }
      const parts = p.latin.match(/\s*\S+\s*/g) || [p.latin], w = parts.map(weightOf), all = w.reduce((x2, y) => x2 + y, 0) || 1;
      let x = 0;
      parts.forEach((part, k) => {
        put(part, a + (b - a) * x / all, a + (b - a) * (x + w[k]) / all);
        x += w[k];
      });
    }
    out.forEach((w, i) => {
      if (/^\s/.test(w.text)) {
        w.text = w.text.trimStart();
        if (i && !/\s$/.test(out[i - 1].text)) out[i - 1].text += " ";
      }
    });
    if (before && out.length) out[out.length - 1].text += before;
    return out;
  }
  function lettersIn(text, wants) {
    if (CYRILLIC.test(text) && !wants("cyrillic") || GREEK.test(text) && !wants("greek")) return text;
    return toLatin(text);
  }
  var lettersChange = (text, wants) => hasOtherLetters(text) && lettersIn(text, wants) !== text;
  var asName = (latin) => latin.replace(new RegExp("(^|[\\s(“[])(\\p{Ll})", "gu"), (_, a, b) => a + b.toUpperCase());
  var readingKey = (text) => norm(text);

  // src/record.ts
  function hasSynced(r) {
    return !!(r && (r.syncedLyrics || r.lyricsfile && /start_ms/.test(r.lyricsfile)));
  }
  function hasAny(r) {
    return !!(r && (hasSynced(r) || r.plainLyrics || r.instrumental));
  }
  function hasWordTiming(r) {
    if (r && typeof r.hasWordSync === "boolean") return r.hasWordSync && !!r.lyricsfile;
    return !!(r && r.lyricsfile && /\bwords:[ \t]*(\r?\n[ \t]*-|\[[ \t]*\{)/.test(r.lyricsfile));
  }
  function lyricsText(r) {
    return norm((r.plainLyrics || r.syncedLyrics || r.lyricsfile || "").slice(0, 2e4));
  }
  var wordSets = /* @__PURE__ */ new WeakMap();
  function lyricWords(x) {
    let w = wordSets.get(x);
    if (!w) {
      w = new Set(norm(String(x.syncedLyrics || x.plainLyrics || "").replace(/\[[^\]]*\]/g, " ")).split(" ").filter(Boolean));
      wordSets.set(x, w);
    }
    return w;
  }
  function otherRecording(a, b) {
    if (!a || !b || versionTag(a.trackName) === versionTag(b.trackName)) return false;
    const A = lyricWords(a), B = lyricWords(b);
    if (A.size < 10 || B.size < 10) return false;
    let n = 0;
    for (const w of A) if (B.has(w)) n++;
    return n / (A.size + B.size - n) < 0.3;
  }

  // node_modules/js-yaml/dist/js-yaml.mjs
  var NOT_RESOLVED = /* @__PURE__ */ Symbol("NOT_RESOLVED");
  function defineScalarTag(tagName, options) {
    return {
      tagName,
      nodeKind: "scalar",
      implicit: options.implicit ?? false,
      matchByTagPrefix: options.matchByTagPrefix ?? false,
      implicitFirstChars: options.implicitFirstChars ?? null,
      resolve: options.resolve,
      identify: options.identify,
      represent: options.represent ?? ((data) => String(data)),
      representTagName: options.representTagName ?? (() => tagName)
    };
  }
  function defineSequenceTag(tagName, options) {
    const carrierIsResult = options.finalize === void 0;
    return {
      tagName,
      nodeKind: "sequence",
      implicit: false,
      matchByTagPrefix: options.matchByTagPrefix ?? false,
      create: options.create,
      addItem: options.addItem,
      finalize: options.finalize ?? ((carrier) => carrier),
      carrierIsResult,
      identify: options.identify,
      represent: options.represent ?? ((data) => data),
      representTagName: options.representTagName ?? (() => tagName)
    };
  }
  function defineMappingTag(tagName, options) {
    const carrierIsResult = options.finalize === void 0;
    return {
      tagName,
      nodeKind: "mapping",
      implicit: false,
      matchByTagPrefix: options.matchByTagPrefix ?? false,
      create: options.create,
      addPair: options.addPair,
      has: options.has,
      keys: options.keys,
      get: options.get,
      finalize: options.finalize ?? ((carrier) => carrier),
      carrierIsResult,
      identify: options.identify,
      represent: options.represent ?? ((data) => data),
      representTagName: options.representTagName ?? (() => tagName)
    };
  }
  var strTag = defineScalarTag("tag:yaml.org,2002:str", {
    resolve: (source) => source,
    identify: (data) => typeof data === "string"
  });
  var NULL_VALUES$1 = [
    "",
    "~",
    "null",
    "Null",
    "NULL"
  ];
  var nullCoreTag = defineScalarTag("tag:yaml.org,2002:null", {
    implicit: true,
    implicitFirstChars: [
      "",
      "~",
      "n",
      "N"
    ],
    resolve: (source) => {
      if (NULL_VALUES$1.indexOf(source) !== -1) return null;
      return NOT_RESOLVED;
    },
    identify: (object) => object === null,
    represent: () => "null"
  });
  var nullJsonTag = defineScalarTag("tag:yaml.org,2002:null", {
    implicit: true,
    implicitFirstChars: ["n"],
    resolve: (source, isExplicit) => {
      if (source === "null" || isExplicit && source === "") return null;
      return NOT_RESOLVED;
    },
    identify: (object) => object === null,
    represent: () => "null"
  });
  var NULL_VALUES = [
    "",
    "~",
    "null",
    "Null",
    "NULL"
  ];
  var nullYaml11Tag = defineScalarTag("tag:yaml.org,2002:null", {
    implicit: true,
    implicitFirstChars: [
      "",
      "~",
      "n",
      "N"
    ],
    resolve: (source) => {
      if (NULL_VALUES.indexOf(source) !== -1) return null;
      return NOT_RESOLVED;
    },
    identify: (object) => object === null,
    represent: () => "null"
  });
  var TRUE_VALUES$2 = [
    "true",
    "True",
    "TRUE"
  ];
  var FALSE_VALUES$2 = [
    "false",
    "False",
    "FALSE"
  ];
  var boolCoreTag = defineScalarTag("tag:yaml.org,2002:bool", {
    implicit: true,
    implicitFirstChars: [
      "t",
      "T",
      "f",
      "F"
    ],
    resolve: (source) => {
      if (TRUE_VALUES$2.indexOf(source) !== -1) return true;
      if (FALSE_VALUES$2.indexOf(source) !== -1) return false;
      return NOT_RESOLVED;
    },
    identify: (object) => Object.prototype.toString.call(object) === "[object Boolean]",
    represent: (object) => object ? "true" : "false"
  });
  var TRUE_VALUES$1 = ["true"];
  var FALSE_VALUES$1 = ["false"];
  var boolJsonTag = defineScalarTag("tag:yaml.org,2002:bool", {
    implicit: true,
    implicitFirstChars: ["t", "f"],
    resolve: (source) => {
      if (TRUE_VALUES$1.indexOf(source) !== -1) return true;
      if (FALSE_VALUES$1.indexOf(source) !== -1) return false;
      return NOT_RESOLVED;
    },
    identify: (object) => Object.prototype.toString.call(object) === "[object Boolean]",
    represent: (object) => object ? "true" : "false"
  });
  var TRUE_VALUES = [
    "true",
    "True",
    "TRUE",
    "y",
    "Y",
    "yes",
    "Yes",
    "YES",
    "on",
    "On",
    "ON"
  ];
  var FALSE_VALUES = [
    "false",
    "False",
    "FALSE",
    "n",
    "N",
    "no",
    "No",
    "NO",
    "off",
    "Off",
    "OFF"
  ];
  var boolYaml11Tag = defineScalarTag("tag:yaml.org,2002:bool", {
    implicit: true,
    implicitFirstChars: [
      "y",
      "Y",
      "n",
      "N",
      "t",
      "T",
      "f",
      "F",
      "o",
      "O"
    ],
    resolve: (source) => {
      if (TRUE_VALUES.indexOf(source) !== -1) return true;
      if (FALSE_VALUES.indexOf(source) !== -1) return false;
      return NOT_RESOLVED;
    },
    identify: (object) => Object.prototype.toString.call(object) === "[object Boolean]",
    represent: (object) => object ? "true" : "false"
  });
  var YAML_INTEGER_IMPLICIT_PATTERN$1 = /* @__PURE__ */ new RegExp("^(?:0o[0-7]+|0x[0-9a-fA-F]+|[-+]?[0-9]+)$");
  var YAML_INTEGER_EXPLICIT_PATTERN$1 = /* @__PURE__ */ new RegExp("^(?:[-+]?0b[0-1]+|[-+]?0o[0-7]+|[-+]?0x[0-9a-fA-F]+|[-+]?[0-9]+)$");
  function parseYamlInteger$2(source) {
    let value = source;
    let sign = 1;
    if (value[0] === "-" || value[0] === "+") {
      if (value[0] === "-") sign = -1;
      value = value.slice(1);
    }
    if (value.startsWith("0b")) return sign * parseInt(value.slice(2), 2);
    if (value.startsWith("0o")) return sign * parseInt(value.slice(2), 8);
    if (value.startsWith("0x")) return sign * parseInt(value.slice(2), 16);
    return sign * parseInt(value, 10);
  }
  function resolveYamlInteger$2(source, isExplicit) {
    if (isExplicit) {
      if (!YAML_INTEGER_EXPLICIT_PATTERN$1.test(source)) return NOT_RESOLVED;
    } else if (!YAML_INTEGER_IMPLICIT_PATTERN$1.test(source)) return NOT_RESOLVED;
    const result = parseYamlInteger$2(source);
    return Number.isFinite(result) ? result : NOT_RESOLVED;
  }
  var intCoreTag = defineScalarTag("tag:yaml.org,2002:int", {
    implicit: true,
    implicitFirstChars: [
      "-",
      "+",
      ..."0123456789"
    ],
    resolve: resolveYamlInteger$2,
    identify: (object) => Number.isInteger(object) && !Object.is(object, -0) && object.toString(10).indexOf("e") < 0,
    represent: (object) => object.toString(10)
  });
  var YAML_INTEGER_IMPLICIT_PATTERN = /* @__PURE__ */ new RegExp("^-?(?:0|[1-9][0-9]*)$");
  var YAML_INTEGER_EXPLICIT_PATTERN = /* @__PURE__ */ new RegExp("^(?:[-+]?0b[0-1]+|[-+]?0o[0-7]+|[-+]?0x[0-9a-fA-F]+|[-+]?[0-9]+)$");
  function parseYamlInteger$1(source) {
    let value = source;
    let sign = 1;
    if (value[0] === "-" || value[0] === "+") {
      if (value[0] === "-") sign = -1;
      value = value.slice(1);
    }
    if (value.startsWith("0b")) return sign * parseInt(value.slice(2), 2);
    if (value.startsWith("0o")) return sign * parseInt(value.slice(2), 8);
    if (value.startsWith("0x")) return sign * parseInt(value.slice(2), 16);
    return sign * parseInt(value, 10);
  }
  function resolveYamlInteger$1(source, isExplicit) {
    if (isExplicit) {
      if (!YAML_INTEGER_EXPLICIT_PATTERN.test(source)) return NOT_RESOLVED;
    } else if (!YAML_INTEGER_IMPLICIT_PATTERN.test(source)) return NOT_RESOLVED;
    const result = parseYamlInteger$1(source);
    return Number.isFinite(result) ? result : NOT_RESOLVED;
  }
  var intJsonTag = defineScalarTag("tag:yaml.org,2002:int", {
    implicit: true,
    implicitFirstChars: ["-", ..."0123456789"],
    resolve: resolveYamlInteger$1,
    identify: (object) => Number.isInteger(object) && !Object.is(object, -0) && object.toString(10).indexOf("e") < 0,
    represent: (object) => object.toString(10)
  });
  var YAML_INTEGER_PATTERN = /* @__PURE__ */ new RegExp("^(?:[-+]?0b[0-1_]+|[-+]?0[0-7_]+|[-+]?0x[0-9a-fA-F_]+|[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+|[-+]?(?:0|[1-9][0-9_]*))$");
  function parseYamlInteger(source) {
    let value = source.replace(/_/g, "");
    let sign = 1;
    if (value[0] === "-" || value[0] === "+") {
      if (value[0] === "-") sign = -1;
      value = value.slice(1);
    }
    if (value.startsWith("0b")) return sign * parseInt(value.slice(2), 2);
    if (value.startsWith("0x")) return sign * parseInt(value.slice(2), 16);
    if (value.includes(":")) {
      let result = 0;
      for (const part of value.split(":")) result = result * 60 + Number(part);
      return sign * result;
    }
    if (value !== "0" && value[0] === "0") return sign * parseInt(value, 8);
    return sign * parseInt(value, 10);
  }
  function resolveYamlInteger(source) {
    if (!YAML_INTEGER_PATTERN.test(source)) return NOT_RESOLVED;
    const result = parseYamlInteger(source);
    return Number.isFinite(result) ? result : NOT_RESOLVED;
  }
  var intYaml11Tag = defineScalarTag("tag:yaml.org,2002:int", {
    implicit: true,
    implicitFirstChars: [
      "-",
      "+",
      ..."0123456789"
    ],
    resolve: resolveYamlInteger,
    identify: (object) => Number.isInteger(object) && !Object.is(object, -0) && object.toString(10).indexOf("e") < 0,
    represent: (object) => object.toString(10)
  });
  var YAML_FLOAT_PATTERN$1 = /* @__PURE__ */ new RegExp("^(?:[-+]?[0-9]+(?:\\.[0-9]*)?(?:[eE][-+]?[0-9]+)?|[-+]?\\.[0-9]+(?:[eE][-+]?[0-9]+)?|[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN))$");
  var YAML_FLOAT_SPECIAL_PATTERN$1 = /* @__PURE__ */ new RegExp("^(?:[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN))$");
  function resolveYamlFloat$2(source) {
    if (!YAML_FLOAT_PATTERN$1.test(source)) return NOT_RESOLVED;
    let value = source.toLowerCase();
    const sign = value[0] === "-" ? -1 : 1;
    if ("+-".includes(value[0])) value = value.slice(1);
    if (value === ".inf") return sign === 1 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
    if (value === ".nan") return NaN;
    const result = sign * parseFloat(value);
    if (Number.isFinite(result) || YAML_FLOAT_SPECIAL_PATTERN$1.test(source)) return result;
    return NOT_RESOLVED;
  }
  function representYamlFloat$2(object) {
    if (isNaN(object)) return ".nan";
    if (object === Number.POSITIVE_INFINITY) return ".inf";
    if (object === Number.NEGATIVE_INFINITY) return "-.inf";
    if (Object.is(object, -0)) return "-0.0";
    const result = object.toString(10);
    return /^[-+]?[0-9]+e/.test(result) ? result.replace("e", ".e") : result;
  }
  var floatCoreTag = defineScalarTag("tag:yaml.org,2002:float", {
    implicit: true,
    implicitFirstChars: [
      "-",
      "+",
      ".",
      ..."0123456789"
    ],
    resolve: resolveYamlFloat$2,
    identify: (object) => typeof object === "number" && (!Number.isInteger(object) || Object.is(object, -0) || object.toString(10).indexOf("e") >= 0),
    represent: representYamlFloat$2
  });
  var YAML_FLOAT_IMPLICIT_PATTERN = /* @__PURE__ */ new RegExp("^-?(?:0|[1-9][0-9]*)(?:\\.[0-9]*)?(?:[eE][-+]?[0-9]+)?$");
  var YAML_FLOAT_EXPLICIT_PATTERN = /* @__PURE__ */ new RegExp("^(?:[-+]?[0-9]+(?:\\.[0-9]*)?(?:[eE][-+]?[0-9]+)?|[-+]?\\.[0-9]+(?:[eE][-+]?[0-9]+)?|[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN))$");
  function resolveYamlFloat$1(source, isExplicit) {
    if (isExplicit) {
      if (!YAML_FLOAT_EXPLICIT_PATTERN.test(source)) return NOT_RESOLVED;
      let value = source.toLowerCase();
      const sign = value[0] === "-" ? -1 : 1;
      if ("+-".includes(value[0])) value = value.slice(1);
      if (value === ".inf") return sign === 1 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
      if (value === ".nan") return NaN;
      const result2 = sign * parseFloat(value);
      return Number.isFinite(result2) ? result2 : NOT_RESOLVED;
    }
    if (!YAML_FLOAT_IMPLICIT_PATTERN.test(source)) return NOT_RESOLVED;
    const result = Number(source);
    if (Number.isFinite(result)) return result;
    return NOT_RESOLVED;
  }
  function representYamlFloat$1(object) {
    if (isNaN(object)) return ".nan";
    if (object === Number.POSITIVE_INFINITY) return ".inf";
    if (object === Number.NEGATIVE_INFINITY) return "-.inf";
    if (Object.is(object, -0)) return "-0.0";
    const result = object.toString(10);
    return /^[-+]?[0-9]+e/.test(result) ? result.replace("e", ".e") : result;
  }
  var floatJsonTag = defineScalarTag("tag:yaml.org,2002:float", {
    implicit: true,
    implicitFirstChars: ["-", ..."0123456789"],
    resolve: resolveYamlFloat$1,
    identify: (object) => typeof object === "number" && (!Number.isInteger(object) || Object.is(object, -0) || object.toString(10).indexOf("e") >= 0),
    represent: representYamlFloat$1
  });
  var YAML_FLOAT_PATTERN = /* @__PURE__ */ new RegExp("^(?:[-+]?(?:(?:[0-9][0-9_]*)?\\.[0-9_]*)(?:[eE][-+][0-9]+)?|[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\\.[0-9_]*|[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN))$");
  var YAML_FLOAT_SPECIAL_PATTERN = /* @__PURE__ */ new RegExp("^(?:[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN))$");
  function resolveYamlFloat(source) {
    if (!YAML_FLOAT_PATTERN.test(source)) return NOT_RESOLVED;
    let value = source.toLowerCase().replace(/_/g, "");
    const sign = value[0] === "-" ? -1 : 1;
    if ("+-".includes(value[0])) value = value.slice(1);
    if (value === ".inf") return sign === 1 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
    if (value === ".nan") return NaN;
    let result = 0;
    if (value.includes(":")) {
      for (const part of value.split(":")) result = result * 60 + Number(part);
      result *= sign;
    } else result = sign * parseFloat(value);
    if (Number.isFinite(result) || YAML_FLOAT_SPECIAL_PATTERN.test(source)) return result;
    return NOT_RESOLVED;
  }
  function representYamlFloat(object) {
    if (isNaN(object)) return ".nan";
    if (object === Number.POSITIVE_INFINITY) return ".inf";
    if (object === Number.NEGATIVE_INFINITY) return "-.inf";
    if (Object.is(object, -0)) return "-0.0";
    const result = object.toString(10);
    return /^[-+]?[0-9]+e/.test(result) ? result.replace("e", ".e") : result;
  }
  var floatYaml11Tag = defineScalarTag("tag:yaml.org,2002:float", {
    implicit: true,
    implicitFirstChars: [
      "-",
      "+",
      ".",
      ..."0123456789"
    ],
    resolve: resolveYamlFloat,
    identify: (object) => typeof object === "number" && (!Number.isInteger(object) || Object.is(object, -0) || object.toString(10).indexOf("e") >= 0),
    represent: representYamlFloat
  });
  var mergeTag = defineScalarTag("tag:yaml.org,2002:merge", {
    implicit: true,
    implicitFirstChars: ["<"],
    resolve: (source, isExplicit) => {
      if (source === "<<" || isExplicit && source === "") return "<<";
      return NOT_RESOLVED;
    },
    identify: () => false
  });
  var BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;
  function resolveYamlBinary(source) {
    const input = source.replace(/\s/g, "");
    if (input.length % 4 !== 0 || !BASE64_PATTERN.test(input)) return NOT_RESOLVED;
    const binary = atob(input);
    const result = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) result[index] = binary.charCodeAt(index);
    return result;
  }
  function representYamlBinary(object) {
    let binary = "";
    for (let index = 0; index < object.length; index++) binary += String.fromCharCode(object[index]);
    return btoa(binary);
  }
  var binaryTag = defineScalarTag("tag:yaml.org,2002:binary", {
    resolve: resolveYamlBinary,
    identify: (object) => Object.prototype.toString.call(object) === "[object Uint8Array]",
    represent: representYamlBinary
  });
  var YAML_DATE_REGEXP = /* @__PURE__ */ new RegExp("^([0-9][0-9][0-9][0-9])-([0-9][0-9])-([0-9][0-9])$");
  var YAML_TIMESTAMP_REGEXP = /* @__PURE__ */ new RegExp("^([0-9][0-9][0-9][0-9])-([0-9][0-9]?)-([0-9][0-9]?)(?:[Tt]|[ \\t]+)([0-9][0-9]?):([0-9][0-9]):([0-9][0-9])(?:\\.([0-9]*))?(?:[ \\t]*(Z|([-+])([0-9][0-9]?)(?::([0-9][0-9]))?))?$");
  function makeUtcDate(year, month, day, hour = 0, minute = 0, second = 0, fraction = 0) {
    const date = new Date(Date.UTC(year, month, day, hour, minute, second, fraction));
    date.setUTCFullYear(year, month, day);
    return date;
  }
  function resolveYamlTimestamp(source) {
    let match = YAML_DATE_REGEXP.exec(source);
    if (match === null) match = YAML_TIMESTAMP_REGEXP.exec(source);
    if (match === null) return NOT_RESOLVED;
    const year = +match[1];
    const month = +match[2] - 1;
    const day = +match[3];
    if (!match[4]) {
      const date2 = makeUtcDate(year, month, day);
      if (date2.getUTCFullYear() !== year || date2.getUTCMonth() !== month || date2.getUTCDate() !== day) return NOT_RESOLVED;
      return date2;
    }
    const hour = +match[4];
    const minute = +match[5];
    const second = +match[6];
    let fraction = 0;
    if (hour > 23 || minute > 59 || second > 59) return NOT_RESOLVED;
    if (match[7]) {
      let value = match[7].slice(0, 3);
      while (value.length < 3) value += "0";
      fraction = +value;
    }
    const date = makeUtcDate(year, month, day, hour, minute, second, fraction);
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day) return NOT_RESOLVED;
    if (match[9]) {
      const offsetHour = +match[10];
      const offsetMinute = +(match[11] || 0);
      if (offsetHour > 23 || offsetMinute > 59) return NOT_RESOLVED;
      const offset = (offsetHour * 60 + offsetMinute) * 6e4;
      date.setTime(date.getTime() - (match[9] === "-" ? -offset : offset));
    }
    return date;
  }
  var timestampTag = defineScalarTag("tag:yaml.org,2002:timestamp", {
    implicit: true,
    implicitFirstChars: [..."0123456789"],
    resolve: resolveYamlTimestamp,
    identify: (object) => object instanceof Date,
    represent: (object) => object.toISOString()
  });
  var seqTag = defineSequenceTag("tag:yaml.org,2002:seq", {
    create: () => [],
    addItem: (container, item) => {
      container.push(item);
    },
    identify: Array.isArray
  });
  function isPlainObject(data) {
    if (data === null || typeof data !== "object" || Array.isArray(data)) return false;
    const prototype = Object.getPrototypeOf(data);
    return prototype === null || prototype === Object.prototype;
  }
  function pick(object, keys) {
    const result = {};
    for (const key of keys) if (object[key] !== void 0) result[key] = object[key];
    return result;
  }
  var omapTag = defineSequenceTag("tag:yaml.org,2002:omap", {
    create: () => ({
      list: [],
      seen: /* @__PURE__ */ new Set()
    }),
    addItem: (carrier, item) => {
      let key;
      if (item instanceof Map) {
        if (item.size !== 1) return "cannot resolve an ordered map item";
        key = item.keys().next().value;
      } else if (isPlainObject(item)) {
        const itemKeys = Object.keys(item);
        if (itemKeys.length !== 1) return "cannot resolve an ordered map item";
        key = itemKeys[0];
      } else return "cannot resolve an ordered map item";
      if (carrier.seen.has(key)) return "duplicate key in ordered map";
      carrier.seen.add(key);
      carrier.list.push(item);
      return "";
    },
    finalize: (carrier) => carrier.list,
    identify: () => false
  });
  var pairsTag = defineSequenceTag("tag:yaml.org,2002:pairs", {
    create: () => [],
    addItem: (container, item) => {
      if (item instanceof Map) {
        if (item.size !== 1) return "cannot resolve a pairs item";
        container.push(item.entries().next().value);
        return "";
      }
      if (Object.prototype.toString.call(item) !== "[object Object]") return "cannot resolve a pairs item";
      const object = item;
      const keys = Object.keys(object);
      if (keys.length !== 1) return "cannot resolve a pairs item";
      container.push([keys[0], object[keys[0]]]);
      return "";
    },
    identify: () => false
  });
  var mapTag = defineMappingTag("tag:yaml.org,2002:map", {
    create: () => ({}),
    identify: isPlainObject,
    represent: (o) => {
      const map = /* @__PURE__ */ new Map();
      for (const key of Object.keys(o)) map.set(key, o[key]);
      return map;
    },
    addPair: (container, key, value) => {
      if (key !== null && typeof key === "object") return "object-based map does not support complex keys";
      const normalizedKey = String(key);
      if (normalizedKey === "__proto__") Object.defineProperty(container, normalizedKey, {
        value,
        enumerable: true,
        configurable: true,
        writable: true
      });
      else container[normalizedKey] = value;
      return "";
    },
    has: (container, key) => {
      if (key !== null && typeof key === "object") return false;
      return Object.prototype.hasOwnProperty.call(container, String(key));
    },
    keys: (container) => Object.keys(container),
    get: (container, key) => {
      const normalizedKey = String(key);
      if (!Object.prototype.hasOwnProperty.call(container, normalizedKey)) return null;
      return container[normalizedKey];
    }
  });
  var setTag = defineMappingTag("tag:yaml.org,2002:set", {
    create: () => /* @__PURE__ */ new Set(),
    identify: (data) => data instanceof Set,
    represent: (data) => {
      const map = /* @__PURE__ */ new Map();
      for (const key of data) map.set(key, null);
      return map;
    },
    addPair: (container, key, value) => {
      if (value !== null) return "cannot resolve a set item";
      container.add(key);
      return "";
    },
    has: (container, key) => container.has(key),
    keys: (container) => container.keys(),
    get: () => null
  });
  function createTagDefinitionMap() {
    return {
      scalar: /* @__PURE__ */ Object.create(null),
      sequence: /* @__PURE__ */ Object.create(null),
      mapping: /* @__PURE__ */ Object.create(null)
    };
  }
  function createTagDefinitionListMap() {
    return {
      scalar: [],
      sequence: [],
      mapping: []
    };
  }
  function compileTags(tags) {
    const result = [];
    for (const tag of tags) {
      let index = result.length;
      for (let previousIndex = 0; previousIndex < result.length; previousIndex++) {
        const previous = result[previousIndex];
        if (previous.nodeKind === tag.nodeKind && previous.tagName === tag.tagName && previous.matchByTagPrefix === tag.matchByTagPrefix) {
          index = previousIndex;
          break;
        }
      }
      result[index] = tag;
    }
    return result;
  }
  var Schema = class Schema2 {
    tags;
    /** @internal */
    implicitScalarTags;
    /**
    * Dispatch implicit scalar resolvers by `source.charAt(0)`. Each bucket holds
    * the resolvers that may match that key, in schema order; a key absent from
    * the map uses
    * {@link Schema.implicitScalarAnyFirstChar}
    * (resolvers that declared no first-char constraint, so they apply to any
    * first character).
    */
    implicitScalarByFirstChar;
    implicitScalarAnyFirstChar;
    /**
    * The default scalar tag (`!!str`), resolved once so the composer's fallback
    * for unresolved plain scalars avoids a keyed lookup per scalar.
    *
    * @internal
    */
    defaultScalarTag;
    /**
    * The default container tags (`!!seq` / `!!map`), used by the dumper: when a
    * value is identified by its default tag, the tag is implicit and not
    * printed. Undefined if the schema does not define them (then such values
    * can't be dumped).
    *
    * @internal
    */
    defaultSequenceTag;
    /** @internal */
    defaultMappingTag;
    exact;
    prefix;
    constructor(tags) {
      const compiledTags = compileTags(tags);
      const implicitScalarTags = [];
      const exact = createTagDefinitionMap();
      const prefix = createTagDefinitionListMap();
      for (const tag of compiledTags) {
        if (tag.nodeKind === "scalar" && tag.implicit) {
          if (tag.matchByTagPrefix) throw new Error("Implicit scalar tags cannot match by tag prefix");
          implicitScalarTags.push(tag);
        }
        switch (tag.nodeKind) {
          case "scalar":
            if (tag.matchByTagPrefix) prefix.scalar.push(tag);
            else exact.scalar[tag.tagName] = tag;
            break;
          case "sequence":
            if (tag.matchByTagPrefix) prefix.sequence.push(tag);
            else exact.sequence[tag.tagName] = tag;
            break;
          case "mapping":
            if (tag.matchByTagPrefix) prefix.mapping.push(tag);
            else exact.mapping[tag.tagName] = tag;
        }
      }
      const implicitScalarAnyFirstChar = implicitScalarTags.filter((tag) => tag.implicitFirstChars === null);
      const keys = /* @__PURE__ */ new Set();
      for (const tag of implicitScalarTags) if (tag.implicitFirstChars !== null) for (const key of tag.implicitFirstChars) keys.add(key);
      const implicitScalarByFirstChar = /* @__PURE__ */ new Map();
      for (const key of keys) implicitScalarByFirstChar.set(key, implicitScalarTags.filter((tag) => tag.implicitFirstChars === null || tag.implicitFirstChars.indexOf(key) !== -1));
      const defaultScalarTag = exact.scalar["tag:yaml.org,2002:str"];
      if (!defaultScalarTag) throw new Error("schema does not define the default scalar tag (tag:yaml.org,2002:str)");
      this.tags = compiledTags;
      this.implicitScalarTags = implicitScalarTags;
      this.implicitScalarByFirstChar = implicitScalarByFirstChar;
      this.implicitScalarAnyFirstChar = implicitScalarAnyFirstChar;
      this.defaultScalarTag = defaultScalarTag;
      this.defaultSequenceTag = exact.sequence["tag:yaml.org,2002:seq"];
      this.defaultMappingTag = exact.mapping["tag:yaml.org,2002:map"];
      this.exact = exact;
      this.prefix = prefix;
    }
    /** @internal */
    lookupScalarTag(tagName) {
      const exactTag = this.exact.scalar[tagName];
      if (exactTag) return exactTag;
      for (const tag of this.prefix.scalar) if (tagName.startsWith(tag.tagName)) return tag;
    }
    /** @internal */
    lookupSequenceTag(tagName) {
      const exactTag = this.exact.sequence[tagName];
      if (exactTag) return exactTag;
      for (const tag of this.prefix.sequence) if (tagName.startsWith(tag.tagName)) return tag;
    }
    /** @internal */
    lookupMappingTag(tagName) {
      const exactTag = this.exact.mapping[tagName];
      if (exactTag) return exactTag;
      for (const tag of this.prefix.mapping) if (tagName.startsWith(tag.tagName)) return tag;
    }
    /** @internal */
    resolveImplicitScalarTag(source) {
      const candidates2 = this.implicitScalarByFirstChar.get(source.charAt(0)) ?? this.implicitScalarAnyFirstChar;
      for (const tag2 of candidates2) {
        const value = tag2.resolve(source, false, tag2.tagName);
        if (value !== NOT_RESOLVED) return {
          value,
          tag: tag2
        };
      }
      const tag = this.defaultScalarTag;
      return {
        value: tag.resolve(source, false, tag.tagName),
        tag
      };
    }
    /**
    * Creates a new schema with the specified tags added. If a tag already
    * exists, it is replaced by the specified tag.
    *
    * @example
    *
    * ```javascript
    * import { CORE_SCHEMA, mergeTag, realMapTag } from 'js-yaml'
    *
    * const schema = CORE_SCHEMA.withTags(mergeTag, realMapTag)
    * ```
    */
    withTags(...tags) {
      let flatTags = [];
      for (const tag of tags) flatTags = flatTags.concat(tag);
      return new Schema2([...this.tags, ...flatTags]);
    }
  };
  var FAILSAFE_SCHEMA = new Schema([
    strTag,
    seqTag,
    mapTag
  ]);
  var JSON_SCHEMA = new Schema([
    ...FAILSAFE_SCHEMA.tags,
    nullJsonTag,
    boolJsonTag,
    intJsonTag,
    floatJsonTag
  ]);
  var CORE_SCHEMA = new Schema([
    ...FAILSAFE_SCHEMA.tags,
    nullCoreTag,
    boolCoreTag,
    intCoreTag,
    floatCoreTag
  ]);
  var YAML11_SCHEMA = new Schema([
    ...FAILSAFE_SCHEMA.tags,
    nullYaml11Tag,
    boolYaml11Tag,
    intYaml11Tag,
    floatYaml11Tag,
    timestampTag,
    mergeTag,
    binaryTag,
    omapTag,
    pairsTag,
    setTag
  ]);
  var DUMP_SCHEMA = YAML11_SCHEMA.withTags({
    ...intYaml11Tag,
    resolve: (source, isExplicit, tagName) => {
      const result = intYaml11Tag.resolve(source, isExplicit, tagName);
      return result === NOT_RESOLVED ? intCoreTag.resolve(source, isExplicit, tagName) : result;
    }
  }, {
    ...floatYaml11Tag,
    resolve: (source, isExplicit, tagName) => {
      const result = floatYaml11Tag.resolve(source, isExplicit, tagName);
      return result === NOT_RESOLVED ? floatCoreTag.resolve(source, isExplicit, tagName) : result;
    }
  });
  var realMapTag = defineMappingTag("tag:yaml.org,2002:map", {
    create: () => /* @__PURE__ */ new Map(),
    addPair: (container, key, value) => {
      container.set(key, value);
      return "";
    },
    has: (container, key) => container.has(key),
    keys: (container) => container.keys(),
    get: (container, key) => container.get(key),
    identify: (data) => data instanceof Map || isPlainObject(data),
    represent: (data) => {
      if (data instanceof Map) return data;
      const map = /* @__PURE__ */ new Map();
      const obj = data;
      for (const key of Object.keys(obj)) map.set(key, obj[key]);
      return map;
    }
  });
  function normalizeKey(key) {
    if (Array.isArray(key)) {
      const array = Array.prototype.slice.call(key);
      for (let index = 0; index < array.length; index++) {
        if (Array.isArray(array[index])) return null;
        if (typeof array[index] === "object" && Object.prototype.toString.call(array[index]) === "[object Object]") array[index] = "[object Object]";
      }
      return String(array);
    }
    if (typeof key === "object" && Object.prototype.toString.call(key) === "[object Object]") return "[object Object]";
    return String(key);
  }
  var legacyMapTag = defineMappingTag("tag:yaml.org,2002:map", {
    create: () => ({}),
    identify: isPlainObject,
    represent: (o) => {
      const map = /* @__PURE__ */ new Map();
      for (const key of Object.keys(o)) map.set(key, o[key]);
      return map;
    },
    addPair: (container, key, value) => {
      const normalizedKey = normalizeKey(key);
      if (normalizedKey === null) return "nested arrays are not supported inside keys";
      if (normalizedKey === "__proto__") Object.defineProperty(container, normalizedKey, {
        value,
        enumerable: true,
        configurable: true,
        writable: true
      });
      else container[normalizedKey] = value;
      return "";
    },
    has: (container, key) => {
      const normalizedKey = normalizeKey(key);
      return normalizedKey !== null && Object.prototype.hasOwnProperty.call(container, normalizedKey);
    },
    keys: (container) => Object.keys(container),
    get: (container, key) => {
      const normalizedKey = String(key);
      if (!Object.prototype.hasOwnProperty.call(container, normalizedKey)) return null;
      return container[normalizedKey];
    }
  });
  var DEFAULT_SNIPPET_OPTIONS = {
    maxLength: 79,
    indent: 1,
    linesBefore: 3,
    linesAfter: 2
  };
  function getLine(buffer, lineStart, lineEnd, position, maxLineLength) {
    let head = "";
    let tail = "";
    const maxHalfLength = Math.floor(maxLineLength / 2) - 1;
    if (position - lineStart > maxHalfLength) {
      head = " ... ";
      lineStart = position - maxHalfLength + head.length;
    }
    if (lineEnd - position > maxHalfLength) {
      tail = " ...";
      lineEnd = position + maxHalfLength - tail.length;
    }
    return {
      str: head + buffer.slice(lineStart, lineEnd).replace(/\t/g, "→") + tail,
      pos: position - lineStart + head.length
    };
  }
  function padStart(string, max) {
    return " ".repeat(Math.max(max - string.length, 0)) + string;
  }
  function makeSnippet(mark, options) {
    if (!mark.buffer) return null;
    const opts = {
      ...DEFAULT_SNIPPET_OPTIONS,
      ...options
    };
    const re = /\r?\n|\r|\0/g;
    const lineStarts = [0];
    const lineEnds = [];
    let match;
    let foundLineNo = -1;
    while (match = re.exec(mark.buffer)) {
      lineEnds.push(match.index);
      lineStarts.push(match.index + match[0].length);
      if (mark.position <= match.index && foundLineNo < 0) foundLineNo = lineStarts.length - 2;
    }
    if (foundLineNo < 0) foundLineNo = lineStarts.length - 1;
    let result = "";
    const lineNoLength = Math.min(mark.line + opts.linesAfter, lineEnds.length).toString().length;
    const maxLineLength = opts.maxLength - (opts.indent + lineNoLength + 3);
    for (let i = 1; i <= opts.linesBefore; i++) {
      if (foundLineNo - i < 0) break;
      const line2 = getLine(mark.buffer, lineStarts[foundLineNo - i], lineEnds[foundLineNo - i], mark.position - (lineStarts[foundLineNo] - lineStarts[foundLineNo - i]), maxLineLength);
      result = `${" ".repeat(opts.indent)}${padStart((mark.line - i + 1).toString(), lineNoLength)} | ${line2.str}
${result}`;
    }
    const line = getLine(mark.buffer, lineStarts[foundLineNo], lineEnds[foundLineNo], mark.position, maxLineLength);
    result += `${" ".repeat(opts.indent)}${padStart((mark.line + 1).toString(), lineNoLength)} | ${line.str}
`;
    result += `${"-".repeat(opts.indent + lineNoLength + 3 + line.pos)}^
`;
    for (let i = 1; i <= opts.linesAfter; i++) {
      if (foundLineNo + i >= lineEnds.length) break;
      const line2 = getLine(mark.buffer, lineStarts[foundLineNo + i], lineEnds[foundLineNo + i], mark.position - (lineStarts[foundLineNo] - lineStarts[foundLineNo + i]), maxLineLength);
      result += `${" ".repeat(opts.indent)}${padStart((mark.line + i + 1).toString(), lineNoLength)} | ${line2.str}
`;
    }
    return result.replace(/\n$/, "");
  }
  function formatError(exception, compact) {
    let where = "";
    if (!exception.mark) return exception.reason;
    if (exception.mark.name) where += `in "${exception.mark.name}" `;
    where += `(${exception.mark.line + 1}:${exception.mark.column + 1})`;
    if (!compact && exception.mark.snippet) where += `

${exception.mark.snippet}`;
    return `${exception.reason} ${where}`;
  }
  var YAMLException = class YAMLException2 extends Error {
    reason;
    mark;
    /**
    * Optional `mark` contains source snippet data. Usually, use
    * {@link YAMLException.throwAt} instead of passing it directly.
    */
    constructor(reason, mark) {
      super();
      this.name = "YAMLException";
      this.reason = reason;
      this.mark = mark;
      this.message = formatError(this, false);
      if (Error.captureStackTrace) Error.captureStackTrace(this, this.constructor);
    }
    /**
    * Returns the formatted error, omitting the source snippet in compact mode.
    */
    toString(compact) {
      return `${this.name}: ${formatError(this, compact)}`;
    }
    /**
    * Builds a YAMLException with a source snippet and throws it. `source` is
    * the raw input text; `position` is an offset into it.
    */
    static throwAt(source, position, message, filename = "") {
      let line = 0;
      let lineStart = 0;
      for (let index = 0; index < position; index++) {
        const ch = source.charCodeAt(index);
        if (ch === 10) {
          line++;
          lineStart = index + 1;
        } else if (ch === 13) {
          line++;
          if (source.charCodeAt(index + 1) === 10) index++;
          lineStart = index + 1;
        }
      }
      const mark = {
        name: filename,
        buffer: source,
        position,
        line,
        column: position - lineStart
      };
      mark.snippet = makeSnippet(mark);
      throw new YAMLException2(message, mark);
    }
  };
  var EVENT_ID = {
    DOCUMENT: 1,
    SEQUENCE: 2,
    MAPPING: 3,
    SCALAR: 4,
    ALIAS: 5,
    POP: 6
  };
  var SCALAR_STYLE = {
    PLAIN: 1,
    SINGLE_QUOTED: 2,
    DOUBLE_QUOTED: 3,
    LITERAL_BLOCK: 4,
    FOLDED_BLOCK: 5
  };
  var COLLECTION_STYLE = {
    BLOCK: 1,
    FLOW: 2
  };
  var CHOMPING_MODE = {
    CLIP: 1,
    STRIP: 2,
    KEEP: 3
  };
  var NO_RANGE$3 = -1;
  function simpleEscapeSequence(c) {
    switch (c) {
      case 48:
        return "\0";
      case 97:
        return "\x07";
      case 98:
        return "\b";
      case 116:
        return "	";
      case 9:
        return "	";
      case 110:
        return "\n";
      case 118:
        return "\v";
      case 102:
        return "\f";
      case 114:
        return "\r";
      case 101:
        return "\x1B";
      case 32:
        return " ";
      case 34:
        return '"';
      case 47:
        return "/";
      case 92:
        return "\\";
      case 78:
        return "";
      case 95:
        return " ";
      case 76:
        return "\u2028";
      case 80:
        return "\u2029";
      default:
        return "";
    }
  }
  var simpleEscapeCheck = new Array(256);
  var simpleEscapeMap = new Array(256);
  for (let i = 0; i < 256; i++) {
    simpleEscapeCheck[i] = simpleEscapeSequence(i) ? 1 : 0;
    simpleEscapeMap[i] = simpleEscapeSequence(i);
  }
  function charFromCodepoint(c) {
    if (c <= 65535) return String.fromCharCode(c);
    return String.fromCharCode((c - 65536 >> 10) + 55296, (c - 65536 & 1023) + 56320);
  }
  function fromHexCode$1(c) {
    if (c >= 48 && c <= 57) return c - 48;
    return (c | 32) - 97 + 10;
  }
  function escapedHexLen$1(c) {
    if (c === 120) return 2;
    if (c === 117) return 4;
    return 8;
  }
  function skipFoldedBreaks(input, position, end) {
    let breaks = 0;
    while (position < end) {
      const ch = input.charCodeAt(position);
      if (ch === 10) {
        breaks++;
        position++;
      } else if (ch === 13) {
        breaks++;
        position++;
        if (input.charCodeAt(position) === 10) position++;
      } else if (ch === 32 || ch === 9) position++;
      else break;
    }
    return {
      position,
      breaks
    };
  }
  function foldedBreaks(count) {
    if (count === 1) return " ";
    return "\n".repeat(count - 1);
  }
  function getPlainValue(input, start, end) {
    let result = "";
    let position = start;
    let captureStart = start;
    let captureEnd = start;
    while (position < end) {
      const ch = input.charCodeAt(position);
      if (ch === 10 || ch === 13) {
        result += input.slice(captureStart, captureEnd);
        const fold = skipFoldedBreaks(input, position, end);
        result += foldedBreaks(fold.breaks);
        position = captureStart = captureEnd = fold.position;
      } else {
        position++;
        if (ch !== 32 && ch !== 9) captureEnd = position;
      }
    }
    return result + input.slice(captureStart, captureEnd);
  }
  function getSingleQuotedValue(input, start, end) {
    let result = "";
    let position = start;
    let captureStart = start;
    let captureEnd = start;
    while (position < end) {
      const ch = input.charCodeAt(position);
      if (ch === 39) {
        result += input.slice(captureStart, position) + "'";
        position += 2;
        captureStart = captureEnd = position;
      } else if (ch === 10 || ch === 13) {
        result += input.slice(captureStart, captureEnd);
        const fold = skipFoldedBreaks(input, position, end);
        result += foldedBreaks(fold.breaks);
        position = captureStart = captureEnd = fold.position;
      } else {
        position++;
        if (ch !== 32 && ch !== 9) captureEnd = position;
      }
    }
    return result + input.slice(captureStart, end);
  }
  function getDoubleQuotedValue(input, start, end) {
    let result = "";
    let position = start;
    let captureStart = start;
    let captureEnd = start;
    while (position < end) {
      const ch = input.charCodeAt(position);
      if (ch === 92) {
        result += input.slice(captureStart, position);
        position++;
        const escaped = input.charCodeAt(position);
        if (escaped === 10 || escaped === 13) position = skipFoldedBreaks(input, position, end).position;
        else if (escaped < 256 && simpleEscapeCheck[escaped]) {
          result += simpleEscapeMap[escaped];
          position++;
        } else {
          let hexLength = escapedHexLen$1(escaped);
          let hexResult = 0;
          for (; hexLength > 0; hexLength--) {
            position++;
            const digit = fromHexCode$1(input.charCodeAt(position));
            hexResult = (hexResult << 4) + digit;
          }
          result += charFromCodepoint(hexResult);
          position++;
        }
        captureStart = captureEnd = position;
      } else if (ch === 10 || ch === 13) {
        result += input.slice(captureStart, captureEnd);
        const fold = skipFoldedBreaks(input, position, end);
        result += foldedBreaks(fold.breaks);
        position = captureStart = captureEnd = fold.position;
      } else {
        position++;
        if (ch !== 32 && ch !== 9) captureEnd = position;
      }
    }
    return result + input.slice(captureStart, end);
  }
  function getBlockValue(input, start, end, indent, chomping, folded) {
    const textIndent = indent < 0 ? 0 : indent;
    const region = input.slice(start, end).replace(/\r\n?/g, "\n");
    const lines = region === "" ? [] : (region.endsWith("\n") ? region.slice(0, -1) : region).split("\n");
    let result = "";
    let didReadContent = false;
    let emptyLines = 0;
    let atMoreIndented = false;
    for (const line of lines) {
      let column = 0;
      while (column < textIndent && line.charCodeAt(column) === 32) column++;
      if (indent < 0 || column >= line.length) {
        emptyLines++;
        continue;
      }
      const content = line.slice(textIndent);
      const first = content.charCodeAt(0);
      if (folded) {
        if (first === 32 || first === 9) {
          atMoreIndented = true;
          result += "\n".repeat(didReadContent ? 1 + emptyLines : emptyLines);
        } else if (atMoreIndented) {
          atMoreIndented = false;
          result += "\n".repeat(emptyLines + 1);
        } else if (emptyLines === 0) {
          if (didReadContent) result += " ";
        } else result += "\n".repeat(emptyLines);
      } else result += "\n".repeat(didReadContent ? 1 + emptyLines : emptyLines);
      result += content;
      didReadContent = true;
      emptyLines = 0;
    }
    if (chomping === CHOMPING_MODE.KEEP) result += "\n".repeat(didReadContent ? 1 + emptyLines : emptyLines);
    else if (chomping !== CHOMPING_MODE.STRIP) {
      if (didReadContent) result += "\n";
    }
    return result;
  }
  function getScalarValue(input, scalar) {
    if (scalar.valueStart === NO_RANGE$3) return "";
    const { valueStart, valueEnd } = scalar;
    if (scalar.fast) return input.slice(valueStart, valueEnd);
    switch (scalar.style) {
      case SCALAR_STYLE.SINGLE_QUOTED:
        return getSingleQuotedValue(input, valueStart, valueEnd);
      case SCALAR_STYLE.DOUBLE_QUOTED:
        return getDoubleQuotedValue(input, valueStart, valueEnd);
      case SCALAR_STYLE.LITERAL_BLOCK:
        return getBlockValue(input, valueStart, valueEnd, scalar.indent, scalar.chomping, false);
      case SCALAR_STYLE.FOLDED_BLOCK:
        return getBlockValue(input, valueStart, valueEnd, scalar.indent, scalar.chomping, true);
      default:
        return getPlainValue(input, valueStart, valueEnd);
    }
  }
  var DEFAULT_TAG_HANDLERS = Object.assign(/* @__PURE__ */ Object.create(null), {
    "!": "!",
    "!!": "tag:yaml.org,2002:"
  });
  var TAG_SUFFIX_CHARS = "-#;/?:@&=+$_.~*'()";
  var TAG_URI_CHARS = TAG_SUFFIX_CHARS + "!,[]";
  function tagPercentDecode(source) {
    let result = "";
    let index = 0;
    while (index < source.length) {
      if (source.charCodeAt(index) !== 37) {
        result += source[index++];
        continue;
      }
      let ch = parseInt(source.slice(index + 1, index + 3), 16);
      index += 3;
      if (ch >= 192) {
        let remaining = ch < 224 ? 1 : ch < 240 ? 2 : 3;
        ch &= (1 << 6 - remaining) - 1;
        while (remaining-- > 0) {
          ch = ch << 6 | parseInt(source.slice(index + 1, index + 3), 16) & 63;
          index += 3;
        }
      }
      if (ch < 65536) result += String.fromCharCode(ch);
      else {
        ch -= 65536;
        result += String.fromCharCode(55296 | ch >> 10, 56320 | ch & 1023);
      }
    }
    return result;
  }
  function tagNameFull(rawTag, tagHandlers) {
    if (rawTag.startsWith("!<") && rawTag.endsWith(">")) return tagPercentDecode(rawTag.slice(2, -1));
    const handleEnd = rawTag.indexOf("!", 1);
    const handle = handleEnd === -1 ? "!" : rawTag.slice(0, handleEnd + 1);
    return tagPercentDecode(tagHandlers?.[handle] ?? DEFAULT_TAG_HANDLERS[handle] ?? handle) + tagPercentDecode(rawTag.slice(handle.length));
  }
  var NO_RANGE$2 = -1;
  var MERGE_TAG_NAME = "tag:yaml.org,2002:merge";
  var DEFAULT_CONSTRUCTOR_OPTIONS = {
    filename: "",
    schema: CORE_SCHEMA,
    json: false,
    maxTotalMergeKeys: 1e4,
    maxAliases: -1
  };
  function eventPosition$1(event) {
    if ("tagStart" in event && event.tagStart !== NO_RANGE$2) return event.tagStart;
    if ("anchorStart" in event && event.anchorStart !== NO_RANGE$2) return event.anchorStart;
    if ("valueStart" in event && event.valueStart !== NO_RANGE$2) return event.valueStart;
    if ("start" in event) return event.start;
    return 0;
  }
  function throwError$1(state, message) {
    YAMLException.throwAt(state.source, state.position, message, state.filename);
  }
  function finalizeCollection(state, position, tag, carrier) {
    try {
      return tag.finalize(carrier);
    } catch (error) {
      if (error instanceof YAMLException) throw error;
      YAMLException.throwAt(state.source, position, error instanceof Error ? error.message : String(error), state.filename);
    }
  }
  function constructScalar(state, event) {
    const source = getScalarValue(state.source, event);
    const rawTag = event.tagStart === NO_RANGE$2 ? "" : state.source.slice(event.tagStart, event.tagEnd);
    const strTag2 = state.schema.defaultScalarTag;
    if (rawTag !== "") {
      if (rawTag === "!") return {
        value: source,
        tag: strTag2
      };
      const tagName = tagNameFull(rawTag, state.tagHandlers);
      const scalarTag = state.schema.lookupScalarTag(tagName);
      if (scalarTag) {
        const result = scalarTag.resolve(source, true, tagName);
        if (result === NOT_RESOLVED) throwError$1(state, `cannot resolve a node with !<${tagName}> explicit tag`);
        return {
          value: result,
          tag: scalarTag
        };
      }
      const collectionTagDef = state.schema.lookupMappingTag(tagName) ?? state.schema.lookupSequenceTag(tagName);
      if (collectionTagDef) {
        if (source !== "") throwError$1(state, `cannot resolve a node with !<${tagName}> explicit tag`);
        const carrier = collectionTagDef.create(tagName);
        return {
          value: collectionTagDef.carrierIsResult ? carrier : finalizeCollection(state, state.position, collectionTagDef, carrier),
          tag: collectionTagDef
        };
      }
      throwError$1(state, `unknown scalar tag !<${tagName}>`);
    }
    if (event.style === SCALAR_STYLE.PLAIN) return state.schema.resolveImplicitScalarTag(source);
    return {
      value: strTag2.resolve(source, false, strTag2.tagName),
      tag: strTag2
    };
  }
  function collectionTagName(state, event, defaultTagName) {
    const rawTag = event.tagStart === NO_RANGE$2 ? "" : state.source.slice(event.tagStart, event.tagEnd);
    return rawTag === "" || rawTag === "!" ? defaultTagName : tagNameFull(rawTag, state.tagHandlers);
  }
  function isMappingTag(tag) {
    return tag.nodeKind === "mapping";
  }
  function chargeMergeWork(state) {
    state.totalMergeKeys++;
    if (state.maxTotalMergeKeys !== -1 && state.totalMergeKeys > state.maxTotalMergeKeys) throwError$1(state, `merge keys exceeded maxTotalMergeKeys (${state.maxTotalMergeKeys})`);
  }
  function mergeKeys(state, frame, source, sourceTag) {
    chargeMergeWork(state);
    for (const sourceKey of sourceTag.keys(source)) {
      chargeMergeWork(state);
      if (frame.tag.has(frame.value, sourceKey)) continue;
      const err = frame.tag.addPair(frame.value, sourceKey, sourceTag.get(source, sourceKey));
      if (err) throwError$1(state, err);
      frame.overridable ??= /* @__PURE__ */ new Set();
      frame.overridable.add(sourceKey);
    }
  }
  function mergeSource(state, frame, source, sourceTag) {
    state.position = frame.keyPosition;
    if (isMappingTag(sourceTag)) mergeKeys(state, frame, source, sourceTag);
    else if (sourceTag.nodeKind === "sequence" && Array.isArray(source)) {
      if (source.length > 100) throwError$1(state, "abnormal merge sequence size");
      for (const element of source) {
        const elementTag = state.nodeTags.get(element);
        if (!elementTag) throwError$1(state, "cannot merge mappings; the provided source object is unacceptable");
        mergeKeys(state, frame, element, elementTag);
      }
    } else throwError$1(state, "cannot merge mappings; the provided source object is unacceptable");
  }
  function addMappingValue(state, frame, key, value, tag) {
    state.position = frame.keyPosition;
    if (frame.keyIsMerge) {
      mergeSource(state, frame, value, tag);
      return;
    }
    if (!state.json && frame.tag.has(frame.value, key) && !frame.overridable?.has(key)) throwError$1(state, "duplicated mapping key");
    const err = frame.tag.addPair(frame.value, key, value);
    if (err) throwError$1(state, err);
    frame.overridable?.delete(key);
  }
  function addValue(state, value, tag) {
    const frame = state.frames[state.frames.length - 1];
    if (frame.kind === "document") {
      frame.value = value;
      frame.hasValue = true;
    } else if (frame.kind === "sequence") {
      if (isMappingTag(tag)) state.nodeTags.set(value, tag);
      const err = frame.tag.addItem(frame.value, value, frame.index++);
      if (err) throwError$1(state, err);
    } else if (frame.hasKey) {
      const key = frame.key;
      frame.key = void 0;
      frame.hasKey = false;
      addMappingValue(state, frame, key, value, tag);
    } else {
      frame.key = value;
      frame.keyPosition = state.position;
      frame.hasKey = true;
      frame.keyIsMerge = tag.tagName === MERGE_TAG_NAME;
    }
  }
  function storeAnchor(state, event, value, tag, isValueFinal) {
    if (event.anchorStart !== NO_RANGE$2) {
      const anchor = {
        value,
        tag,
        isValueFinal
      };
      state.anchors.set(state.source.slice(event.anchorStart, event.anchorEnd), anchor);
      return anchor;
    }
    return null;
  }
  function constructFromEvents(events, options) {
    const state = {
      ...DEFAULT_CONSTRUCTOR_OPTIONS,
      ...options,
      events,
      documents: [],
      eventIndex: 0,
      position: 0,
      frames: [],
      anchors: /* @__PURE__ */ new Map(),
      nodeTags: /* @__PURE__ */ new Map(),
      tagHandlers: /* @__PURE__ */ Object.create(null),
      totalMergeKeys: 0,
      aliasCount: 0
    };
    while (state.eventIndex < state.events.length) {
      const event = state.events[state.eventIndex++];
      state.position = eventPosition$1(event);
      switch (event.type) {
        case EVENT_ID.DOCUMENT:
          state.anchors = /* @__PURE__ */ new Map();
          state.nodeTags = /* @__PURE__ */ new Map();
          state.aliasCount = 0;
          state.tagHandlers = /* @__PURE__ */ Object.create(null);
          for (const directive of event.directives) if (directive.kind === "tag") state.tagHandlers[directive.handle] = directive.prefix;
          state.frames.push({
            kind: "document",
            position: state.position,
            value: void 0,
            hasValue: false
          });
          break;
        case EVENT_ID.SCALAR: {
          const { value, tag } = constructScalar(state, event);
          storeAnchor(state, event, value, tag, true);
          addValue(state, value, tag);
          break;
        }
        case EVENT_ID.SEQUENCE: {
          const tagName = collectionTagName(state, event, "tag:yaml.org,2002:seq");
          const tag = state.schema.lookupSequenceTag(tagName);
          if (!tag) throwError$1(state, `unknown sequence tag !<${tagName}>`);
          const value = tag.create(tagName);
          const anchor = storeAnchor(state, event, value, tag, tag.carrierIsResult);
          state.frames.push({
            kind: "sequence",
            position: state.position,
            value,
            tag,
            anchor,
            index: 0
          });
          break;
        }
        case EVENT_ID.MAPPING: {
          const tagName = collectionTagName(state, event, "tag:yaml.org,2002:map");
          const tag = state.schema.lookupMappingTag(tagName);
          if (!tag) throwError$1(state, `unknown mapping tag !<${tagName}>`);
          const value = tag.create(tagName);
          const anchor = storeAnchor(state, event, value, tag, tag.carrierIsResult);
          state.frames.push({
            kind: "mapping",
            position: state.position,
            value,
            tag,
            anchor,
            key: void 0,
            keyPosition: state.position,
            hasKey: false,
            keyIsMerge: false,
            overridable: null
          });
          break;
        }
        case EVENT_ID.ALIAS: {
          if (state.maxAliases !== -1 && ++state.aliasCount > state.maxAliases) throwError$1(state, `aliases exceeded maxAliases (${state.maxAliases})`);
          const name = state.source.slice(event.anchorStart, event.anchorEnd);
          const anchor = state.anchors.get(name);
          if (!anchor) throwError$1(state, `unidentified alias "${name}"`);
          if (!anchor.isValueFinal) throwError$1(state, `recursive alias "${name}" is not supported for tag ${anchor.tag.tagName} because it uses finalize()`);
          addValue(state, anchor.value, anchor.tag);
          break;
        }
        case EVENT_ID.POP: {
          const frame = state.frames.pop();
          if (frame.kind === "mapping" && frame.hasKey) {
            state.position = frame.keyPosition;
            throwError$1(state, "incomplete mapping pair in event stream");
          }
          if (frame.kind === "document") state.documents.push(frame.value);
          else {
            const value = frame.tag.carrierIsResult ? frame.value : finalizeCollection(state, frame.position, frame.tag, frame.value);
            if (frame.anchor) {
              frame.anchor.value = value;
              frame.anchor.isValueFinal = true;
            }
            addValue(state, value, frame.tag);
          }
          break;
        }
      }
    }
    return state.documents;
  }
  var NO_RANGE$1 = -1;
  var HAS_OWN = Object.prototype.hasOwnProperty;
  var CONTEXT_FLOW_IN = 1;
  var CONTEXT_FLOW_OUT = 2;
  var CONTEXT_BLOCK_IN = 3;
  var CONTEXT_BLOCK_OUT = 4;
  var PATTERN_NON_PRINTABLE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x84\x86-\x9F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF]/;
  var PATTERN_FLOW_INDICATORS = /[,\[\]{}]/;
  var PATTERN_TAG_HANDLE = /^(?:!|!!|![0-9A-Za-z-]+!)$/;
  var NS_URI_CHAR = String.raw`(?:%[0-9A-Fa-f]{2}|[0-9A-Za-z\-#;/?:@&=+$,_.!~*'()\[\]])`;
  var NS_TAG_CHAR = String.raw`(?:%[0-9A-Fa-f]{2}|[0-9A-Za-z\-#;/?:@&=+$.~*'()_])`;
  var PATTERN_TAG_URI = new RegExp(`^(?:${NS_URI_CHAR})*$`);
  var PATTERN_TAG_SUFFIX = new RegExp(`^(?:${NS_TAG_CHAR})+$`);
  var PATTERN_TAG_PREFIX = new RegExp(`^(?:!(?:${NS_URI_CHAR})*|${NS_TAG_CHAR}(?:${NS_URI_CHAR})*)$`);
  var DEFAULT_PARSER_OPTIONS = {
    filename: "",
    maxDepth: 100
  };
  function addDocumentEvent(state, explicitStart, explicitEnd) {
    state.events.push({
      type: EVENT_ID.DOCUMENT,
      explicitStart,
      explicitEnd,
      directives: state.directives
    });
  }
  function addSequenceEvent(state, start, anchorStart, anchorEnd, tagStart, tagEnd, style) {
    state.events.push({
      type: EVENT_ID.SEQUENCE,
      start,
      anchorStart,
      anchorEnd,
      tagStart,
      tagEnd,
      style
    });
  }
  function addMappingEvent(state, start, anchorStart, anchorEnd, tagStart, tagEnd, style) {
    state.events.push({
      type: EVENT_ID.MAPPING,
      start,
      anchorStart,
      anchorEnd,
      tagStart,
      tagEnd,
      style
    });
  }
  function insertFlowPairMappingEvent(state, snapshot) {
    state.events.splice(snapshot.eventsLength, 0, {
      type: EVENT_ID.MAPPING,
      start: snapshot.position,
      anchorStart: NO_RANGE$1,
      anchorEnd: NO_RANGE$1,
      tagStart: NO_RANGE$1,
      tagEnd: NO_RANGE$1,
      style: COLLECTION_STYLE.FLOW
    });
  }
  function addScalarEvent(state, valueStart, valueEnd, anchorStart, anchorEnd, tagStart, tagEnd, style, chomping = CHOMPING_MODE.CLIP, indent = -1, fast = false) {
    state.events.push({
      type: EVENT_ID.SCALAR,
      valueStart,
      valueEnd,
      anchorStart,
      anchorEnd,
      tagStart,
      tagEnd,
      style,
      chomping,
      indent,
      fast
    });
  }
  function addAliasEvent(state, anchorStart, anchorEnd) {
    state.events.push({
      type: EVENT_ID.ALIAS,
      anchorStart,
      anchorEnd
    });
  }
  function addPopEvent(state) {
    state.events.push({ type: EVENT_ID.POP });
  }
  function addEmptyScalarEvent(state) {
    addScalarEvent(state, NO_RANGE$1, NO_RANGE$1, NO_RANGE$1, NO_RANGE$1, NO_RANGE$1, NO_RANGE$1, SCALAR_STYLE.PLAIN);
  }
  function emptyProperties() {
    return {
      anchorStart: NO_RANGE$1,
      anchorEnd: NO_RANGE$1,
      tagStart: NO_RANGE$1,
      tagEnd: NO_RANGE$1
    };
  }
  function snapshotState(state) {
    return {
      position: state.position,
      line: state.line,
      lineStart: state.lineStart,
      lineIndent: state.lineIndent,
      firstTabInLine: state.firstTabInLine,
      eventsLength: state.events.length
    };
  }
  function restoreState(state, snapshot) {
    state.position = snapshot.position;
    state.line = snapshot.line;
    state.lineStart = snapshot.lineStart;
    state.lineIndent = snapshot.lineIndent;
    state.firstTabInLine = snapshot.firstTabInLine;
    state.events.length = snapshot.eventsLength;
  }
  function throwError(state, message) {
    YAMLException.throwAt(state.input.slice(0, state.length), state.position, message, state.filename);
  }
  function isEol(c) {
    return c === 10 || c === 13;
  }
  function isWhiteSpace(c) {
    return c === 9 || c === 32;
  }
  function isWsOrEol(c) {
    return isWhiteSpace(c) || isEol(c);
  }
  function isWsOrEolOrEnd(c) {
    return c === 0 || isWsOrEol(c);
  }
  function isFlowIndicator(c) {
    return c === 44 || c === 91 || c === 93 || c === 123 || c === 125;
  }
  function fromDecimalCode(c) {
    return c >= 48 && c <= 57 ? c - 48 : -1;
  }
  function fromHexCode(c) {
    if (c >= 48 && c <= 57) return c - 48;
    const lc = c | 32;
    if (lc >= 97 && lc <= 102) return lc - 97 + 10;
    return -1;
  }
  function escapedHexLen(c) {
    if (c === 120) return 2;
    if (c === 117) return 4;
    if (c === 85) return 8;
    return 0;
  }
  function isSimpleEscape(c) {
    return c === 48 || c === 97 || c === 98 || c === 116 || c === 9 || c === 110 || c === 118 || c === 102 || c === 114 || c === 101 || c === 32 || c === 34 || c === 47 || c === 92 || c === 78 || c === 95 || c === 76 || c === 80;
  }
  function consumeLineBreak(state) {
    if (state.input.charCodeAt(state.position) === 10) state.position++;
    else {
      state.position++;
      if (state.input.charCodeAt(state.position) === 10) state.position++;
    }
    state.line++;
    state.lineStart = state.position;
    state.lineIndent = 0;
    state.firstTabInLine = -1;
  }
  function skipSeparationSpace(state, allowComments) {
    let lineBreaks = 0;
    let ch = state.input.charCodeAt(state.position);
    let hasSeparation = state.position === state.lineStart || isWsOrEol(state.input.charCodeAt(state.position - 1));
    while (ch !== 0) {
      while (isWhiteSpace(ch)) {
        hasSeparation = true;
        if (ch === 9 && state.firstTabInLine === -1) state.firstTabInLine = state.position;
        ch = state.input.charCodeAt(++state.position);
      }
      if (allowComments && hasSeparation && ch === 35) do
        ch = state.input.charCodeAt(++state.position);
      while (!isEol(ch) && ch !== 0);
      if (!isEol(ch)) break;
      consumeLineBreak(state);
      lineBreaks++;
      hasSeparation = true;
      ch = state.input.charCodeAt(state.position);
      while (ch === 32) {
        state.lineIndent++;
        ch = state.input.charCodeAt(++state.position);
      }
    }
    return lineBreaks;
  }
  function testDocumentSeparator(state, position = state.position) {
    const ch = state.input.charCodeAt(position);
    if ((ch === 45 || ch === 46) && ch === state.input.charCodeAt(position + 1) && ch === state.input.charCodeAt(position + 2)) {
      const following = state.input.charCodeAt(position + 3);
      return following === 0 || isWsOrEol(following);
    }
    return false;
  }
  function skipByteOrderMark(state) {
    if (state.position === state.lineStart && state.input.charCodeAt(state.position) === 65279) {
      state.position++;
      state.lineStart = state.position;
    }
  }
  function testDocumentBoundary(state) {
    if (state.position !== state.lineStart) return false;
    if (testDocumentSeparator(state)) return true;
    if (state.input.charCodeAt(state.position) !== 65279) return false;
    const snapshot = snapshotState(state);
    skipByteOrderMark(state);
    skipSeparationSpace(state, true);
    const ch = state.input.charCodeAt(state.position);
    const result = state.position === state.lineStart && (ch === 37 || ch === 45 && testDocumentSeparator(state));
    restoreState(state, snapshot);
    return result;
  }
  function skipUntilLineEnd(state) {
    let ch = state.input.charCodeAt(state.position);
    while (ch !== 0 && !isEol(ch)) ch = state.input.charCodeAt(++state.position);
  }
  function checkPrintable(state, start, end) {
    const match = PATTERN_NON_PRINTABLE.exec(state.input.slice(start, end));
    if (match !== null) {
      state.position = start + match.index + match[0].length - 1;
      throwError(state, "the stream contains non-printable characters");
    }
  }
  function readTagProperty(state, props, inFlow) {
    if (state.input.charCodeAt(state.position) !== 33) return false;
    if (props.tagStart !== NO_RANGE$1) throwError(state, "duplication of a tag property");
    const start = state.position;
    let isVerbatim = false;
    let isNamed = false;
    let tagHandle = "!";
    let ch = state.input.charCodeAt(++state.position);
    if (ch === 60) {
      isVerbatim = true;
      ch = state.input.charCodeAt(++state.position);
    } else if (ch === 33) {
      isNamed = true;
      tagHandle = "!!";
      ch = state.input.charCodeAt(++state.position);
    }
    let suffixStart = state.position;
    let tagName;
    if (isVerbatim) {
      while (ch !== 0 && ch !== 62) ch = state.input.charCodeAt(++state.position);
      if (ch !== 62) throwError(state, "unexpected end of the stream within a verbatim tag");
      tagName = state.input.slice(suffixStart, state.position);
      state.position++;
    } else {
      while (ch !== 0 && !isWsOrEol(ch) && !(inFlow && isFlowIndicator(ch))) {
        if (ch === 33) {
          if (!isNamed) {
            tagHandle = state.input.slice(suffixStart - 1, state.position + 1);
            if (!PATTERN_TAG_HANDLE.test(tagHandle)) throwError(state, "named tag handle cannot contain such characters");
            isNamed = true;
            suffixStart = state.position + 1;
          } else throwError(state, "tag suffix cannot contain exclamation marks");
        }
        ch = state.input.charCodeAt(++state.position);
      }
      tagName = state.input.slice(suffixStart, state.position);
      if (PATTERN_FLOW_INDICATORS.test(tagName)) throwError(state, "tag suffix cannot contain flow indicator characters");
    }
    if (tagName && !(isVerbatim ? PATTERN_TAG_URI.test(tagName) : PATTERN_TAG_SUFFIX.test(tagName))) throwError(state, `tag name cannot contain such characters: ${tagName}`);
    if (!isVerbatim && tagHandle !== "!" && tagHandle !== "!!" && !HAS_OWN.call(state.tagHandlers, tagHandle)) throwError(state, `undeclared tag handle "${tagHandle}"`);
    props.tagStart = start;
    props.tagEnd = state.position;
    return true;
  }
  function readAnchorProperty(state, props) {
    if (state.input.charCodeAt(state.position) !== 38) return false;
    if (props.anchorStart !== NO_RANGE$1) throwError(state, "duplication of an anchor property");
    state.position++;
    const start = state.position;
    while (state.input.charCodeAt(state.position) !== 0 && !isWsOrEol(state.input.charCodeAt(state.position)) && !isFlowIndicator(state.input.charCodeAt(state.position))) state.position++;
    if (state.position === start) throwError(state, "name of an anchor node must contain at least one character");
    props.anchorStart = start;
    props.anchorEnd = state.position;
    return true;
  }
  function readAlias(state, props) {
    if (state.input.charCodeAt(state.position) !== 42) return false;
    if (props.anchorStart !== NO_RANGE$1 || props.tagStart !== NO_RANGE$1) throwError(state, "alias node should not have any properties");
    state.position++;
    const start = state.position;
    while (state.input.charCodeAt(state.position) !== 0 && !isWsOrEol(state.input.charCodeAt(state.position)) && !isFlowIndicator(state.input.charCodeAt(state.position))) state.position++;
    if (state.position === start) throwError(state, "name of an alias node must contain at least one character");
    addAliasEvent(state, start, state.position);
    return true;
  }
  function readFlowScalarBreak(state, nodeIndent) {
    skipSeparationSpace(state, false);
    if (state.lineIndent < nodeIndent) throwError(state, "deficient indentation");
  }
  function readSingleQuotedScalar(state, nodeIndent, props) {
    if (state.input.charCodeAt(state.position) !== 39) return false;
    state.position++;
    const start = state.position;
    let simple = true;
    while (state.input.charCodeAt(state.position) !== 0) {
      const ch = state.input.charCodeAt(state.position);
      if (ch === 39) {
        if (state.input.charCodeAt(state.position + 1) === 39) {
          simple = false;
          state.position += 2;
          continue;
        }
        const end = state.position;
        state.position++;
        addScalarEvent(state, start, end, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, SCALAR_STYLE.SINGLE_QUOTED, CHOMPING_MODE.CLIP, -1, simple);
        return true;
      }
      if (isEol(ch)) {
        simple = false;
        readFlowScalarBreak(state, nodeIndent);
      } else if (state.position === state.lineStart && testDocumentSeparator(state)) throwError(state, "unexpected end of the document within a single quoted scalar");
      else if (ch !== 9 && ch < 32) throwError(state, "expected valid JSON character");
      else state.position++;
    }
    throwError(state, "unexpected end of the stream within a single quoted scalar");
  }
  function readDoubleQuotedScalar(state, nodeIndent, props) {
    if (state.input.charCodeAt(state.position) !== 34) return false;
    state.position++;
    const start = state.position;
    let simple = true;
    while (state.input.charCodeAt(state.position) !== 0) {
      const ch = state.input.charCodeAt(state.position);
      if (ch === 34) {
        const end = state.position;
        state.position++;
        addScalarEvent(state, start, end, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, SCALAR_STYLE.DOUBLE_QUOTED, CHOMPING_MODE.CLIP, -1, simple);
        return true;
      }
      if (ch === 92) {
        simple = false;
        const escaped = state.input.charCodeAt(++state.position);
        if (isEol(escaped)) readFlowScalarBreak(state, nodeIndent);
        else if (isSimpleEscape(escaped)) state.position++;
        else {
          let hexLength = escapedHexLen(escaped);
          if (hexLength === 0) throwError(state, "unknown escape sequence");
          while (hexLength-- > 0) {
            state.position++;
            if (fromHexCode(state.input.charCodeAt(state.position)) < 0) throwError(state, "expected hexadecimal character");
          }
          state.position++;
        }
      } else if (isEol(ch)) {
        simple = false;
        readFlowScalarBreak(state, nodeIndent);
      } else if (state.position === state.lineStart && testDocumentSeparator(state)) throwError(state, "unexpected end of the document within a double quoted scalar");
      else if (ch !== 9 && ch < 32) throwError(state, "expected valid JSON character");
      else state.position++;
    }
    throwError(state, "unexpected end of the stream within a double quoted scalar");
  }
  function readBlockScalar(state, parentIndent, props) {
    const ch = state.input.charCodeAt(state.position);
    let chomping = CHOMPING_MODE.CLIP;
    let indent = -1;
    let detectedIndent = false;
    if (ch !== 124 && ch !== 62) return false;
    const style = ch === 124 ? SCALAR_STYLE.LITERAL_BLOCK : SCALAR_STYLE.FOLDED_BLOCK;
    state.position++;
    while (state.input.charCodeAt(state.position) !== 0) {
      const current = state.input.charCodeAt(state.position);
      const digit = fromDecimalCode(current);
      if (current === 43 || current === 45) {
        if (chomping !== CHOMPING_MODE.CLIP) throwError(state, "repeat of a chomping mode identifier");
        chomping = current === 43 ? CHOMPING_MODE.KEEP : CHOMPING_MODE.STRIP;
        state.position++;
      } else if (digit >= 0) {
        if (digit === 0) throwError(state, "bad explicit indentation width of a block scalar; it cannot be less than one");
        if (detectedIndent) throwError(state, "repeat of an indentation width identifier");
        indent = parentIndent + digit - 1;
        detectedIndent = true;
        state.position++;
      } else break;
    }
    let hadWhitespace = false;
    while (isWhiteSpace(state.input.charCodeAt(state.position))) {
      hadWhitespace = true;
      state.position++;
    }
    if (hadWhitespace && state.input.charCodeAt(state.position) === 35) skipUntilLineEnd(state);
    if (isEol(state.input.charCodeAt(state.position))) consumeLineBreak(state);
    else if (state.input.charCodeAt(state.position) !== 0) throwError(state, "a line break is expected");
    let contentIndent = detectedIndent ? indent : -1;
    let maxLeadingIndent = 0;
    const valueStart = state.position;
    let valueEnd = state.position;
    while (state.input.charCodeAt(state.position) !== 0) {
      const linePosition = state.position;
      let column = 0;
      while (state.input.charCodeAt(linePosition + column) === 32) column++;
      const first = state.input.charCodeAt(linePosition + column);
      if (first === 0) {
        if (contentIndent >= 0) {
          if (column > contentIndent) valueEnd = linePosition + column;
        } else if (column > 0) valueEnd = linePosition + column;
        break;
      }
      if (testDocumentBoundary(state)) break;
      if (!detectedIndent && contentIndent === -1 && isEol(first)) maxLeadingIndent = Math.max(maxLeadingIndent, column);
      if (!detectedIndent && contentIndent === -1 && !isEol(first)) {
        if (first === 9 && column < parentIndent) {
          state.position = linePosition + column;
          throwError(state, "tab characters must not be used in indentation");
        }
        if (column >= parentIndent && column < maxLeadingIndent) {
          state.position = linePosition + column;
          throwError(state, "bad indentation of a mapping entry");
        }
      }
      if (contentIndent === -1 && first !== 0 && !isEol(first) && column < parentIndent) {
        state.lineIndent = column;
        state.position = linePosition + column;
        break;
      }
      if (!detectedIndent && first !== 0 && !isEol(first) && contentIndent === -1) contentIndent = column;
      const requiredIndent = contentIndent === -1 ? parentIndent + 1 : contentIndent;
      if (first !== 0 && !isEol(first) && column < requiredIndent) {
        state.lineIndent = column;
        state.position = linePosition + column;
        break;
      }
      skipUntilLineEnd(state);
      valueEnd = state.position;
      if (isEol(state.input.charCodeAt(state.position))) {
        consumeLineBreak(state);
        valueEnd = state.position;
      }
    }
    checkPrintable(state, valueStart, valueEnd);
    addScalarEvent(state, valueStart, valueEnd, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, style, chomping, contentIndent);
    return true;
  }
  function canStartPlainScalar(state, nodeContext) {
    const ch = state.input.charCodeAt(state.position);
    const inFlow = nodeContext === CONTEXT_FLOW_IN;
    if (ch === 0 || isWsOrEol(ch) || ch === 35 || ch === 38 || ch === 42 || ch === 33 || ch === 124 || ch === 62 || ch === 39 || ch === 34 || ch === 37 || ch === 64 || ch === 96 || isFlowIndicator(ch)) return false;
    if (ch === 63 || ch === 45) {
      const following = state.input.charCodeAt(state.position + 1);
      if (isWsOrEolOrEnd(following) || inFlow && isFlowIndicator(following)) return false;
    }
    return true;
  }
  function readPlainScalar(state, nodeIndent, nodeContext, props) {
    if (!canStartPlainScalar(state, nodeContext)) return false;
    const start = state.position;
    let end = state.position;
    let ch = state.input.charCodeAt(state.position);
    const inFlow = nodeContext === CONTEXT_FLOW_IN;
    let multiline = false;
    while (ch !== 0) {
      if (testDocumentBoundary(state)) break;
      if (ch === 58) {
        const following = state.input.charCodeAt(state.position + 1);
        if (isWsOrEolOrEnd(following) || inFlow && isFlowIndicator(following)) break;
      } else if (ch === 35) {
        if (isWsOrEol(state.input.charCodeAt(state.position - 1))) break;
      } else if (inFlow && isFlowIndicator(ch)) break;
      else if (isEol(ch)) {
        const savedPosition = state.position;
        const savedLine = state.line;
        const savedLineStart = state.lineStart;
        const savedLineIndent = state.lineIndent;
        skipSeparationSpace(state, false);
        if (state.lineIndent >= nodeIndent) {
          multiline = true;
          ch = state.input.charCodeAt(state.position);
          continue;
        }
        state.position = savedPosition;
        state.line = savedLine;
        state.lineStart = savedLineStart;
        state.lineIndent = savedLineIndent;
        break;
      }
      if (!isWhiteSpace(ch)) end = state.position + 1;
      ch = state.input.charCodeAt(++state.position);
    }
    if (end === start) return false;
    checkPrintable(state, start, end);
    addScalarEvent(state, start, end, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, SCALAR_STYLE.PLAIN, CHOMPING_MODE.CLIP, -1, !multiline);
    return true;
  }
  function skipFlowSeparationSpace(state, nodeIndent) {
    const startLine = state.line;
    skipSeparationSpace(state, true);
    if (state.line > startLine && state.lineIndent < nodeIndent || state.firstTabInLine !== -1 && state.lineIndent < nodeIndent) throwError(state, "deficient indentation");
  }
  function readFlowCollection(state, nodeIndent, props) {
    const ch = state.input.charCodeAt(state.position);
    const isMapping = ch === 123;
    const start = state.position;
    let readNext = true;
    if (ch !== 91 && ch !== 123) return false;
    const terminator = isMapping ? 125 : 93;
    if (isMapping) addMappingEvent(state, start, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, COLLECTION_STYLE.FLOW);
    else addSequenceEvent(state, start, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, COLLECTION_STYLE.FLOW);
    state.position++;
    while (state.input.charCodeAt(state.position) !== 0) {
      skipFlowSeparationSpace(state, nodeIndent);
      let ch2 = state.input.charCodeAt(state.position);
      if (ch2 === terminator) {
        state.position++;
        addPopEvent(state);
        return true;
      } else if (!readNext) throwError(state, "missed comma between flow collection entries");
      else if (ch2 === 44) throwError(state, "expected the node content, but found ','");
      let isPair = false;
      let isExplicitPair = false;
      if (ch2 === 63 && isWsOrEol(state.input.charCodeAt(state.position + 1))) {
        isPair = isExplicitPair = true;
        state.position += 1;
        skipFlowSeparationSpace(state, nodeIndent);
      }
      const entryLine = state.line;
      const entryStart = snapshotState(state);
      const keyWasRead = parseNode(state, nodeIndent, CONTEXT_FLOW_IN, false, true);
      skipFlowSeparationSpace(state, nodeIndent);
      ch2 = state.input.charCodeAt(state.position);
      if ((isMapping || isExplicitPair || state.line === entryLine) && ch2 === 58) {
        isPair = true;
        state.position++;
        skipFlowSeparationSpace(state, nodeIndent);
        if (!isMapping) {
          insertFlowPairMappingEvent(state, entryStart);
          if (!keyWasRead) addEmptyScalarEvent(state);
        } else if (!keyWasRead) addEmptyScalarEvent(state);
        if (!parseNode(state, nodeIndent, CONTEXT_FLOW_IN, false, true)) addEmptyScalarEvent(state);
        skipFlowSeparationSpace(state, nodeIndent);
        if (!isMapping) addPopEvent(state);
      } else if (isMapping && isPair) {
        if (!keyWasRead) addEmptyScalarEvent(state);
        addEmptyScalarEvent(state);
      } else if (isMapping) addEmptyScalarEvent(state);
      else if (isPair) {
        insertFlowPairMappingEvent(state, entryStart);
        if (!keyWasRead) addEmptyScalarEvent(state);
        addEmptyScalarEvent(state);
        addPopEvent(state);
      }
      ch2 = state.input.charCodeAt(state.position);
      if (ch2 === 44) {
        readNext = true;
        state.position++;
      } else readNext = false;
    }
    throwError(state, "unexpected end of the stream within a flow collection");
  }
  function readBlockSequence(state, nodeIndent, props) {
    if (state.firstTabInLine !== -1 || state.input.charCodeAt(state.position) !== 45 || !isWsOrEolOrEnd(state.input.charCodeAt(state.position + 1))) return false;
    addSequenceEvent(state, state.position, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, COLLECTION_STYLE.BLOCK);
    while (state.input.charCodeAt(state.position) === 45 && isWsOrEolOrEnd(state.input.charCodeAt(state.position + 1))) {
      if (state.firstTabInLine !== -1) {
        state.position = state.firstTabInLine;
        throwError(state, "tab characters must not be used in indentation");
      }
      const entryLine = state.line;
      state.position++;
      const hadBreak = skipSeparationSpace(state, true) > 0;
      if (state.firstTabInLine !== -1 && state.input.charCodeAt(state.position) === 45 && isWsOrEolOrEnd(state.input.charCodeAt(state.position + 1))) throwError(state, "bad indentation of a sequence entry");
      if (hadBreak && state.lineIndent <= nodeIndent) addEmptyScalarEvent(state);
      else parseNode(state, nodeIndent, CONTEXT_BLOCK_IN, false, true);
      skipSeparationSpace(state, true);
      if (state.lineIndent < nodeIndent || state.position >= state.length) break;
      if (state.lineIndent > nodeIndent) throwError(state, "bad indentation of a sequence entry");
      if (state.line === entryLine && state.input.charCodeAt(state.position) === 45 && isWsOrEolOrEnd(state.input.charCodeAt(state.position + 1))) throwError(state, "bad indentation of a sequence entry");
    }
    addPopEvent(state);
    return true;
  }
  function readBlockMapping(state, nodeIndent, flowIndent, props) {
    let atExplicitKey = false;
    let detected = false;
    let mappingOpened = false;
    let pendingExplicitKey = false;
    if (state.firstTabInLine !== -1) return false;
    let ch = state.input.charCodeAt(state.position);
    while (ch !== 0) {
      if (!atExplicitKey && state.firstTabInLine !== -1) {
        state.position = state.firstTabInLine;
        throwError(state, "tab characters must not be used in indentation");
      }
      const following = state.input.charCodeAt(state.position + 1);
      const entryLine = state.line;
      if ((ch === 63 || ch === 58) && isWsOrEolOrEnd(following)) {
        if (!mappingOpened) {
          addMappingEvent(state, state.position, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, COLLECTION_STYLE.BLOCK);
          mappingOpened = true;
        }
        if (ch === 63) {
          if (atExplicitKey) addEmptyScalarEvent(state);
          detected = true;
          atExplicitKey = true;
        } else if (atExplicitKey) atExplicitKey = false;
        else {
          addEmptyScalarEvent(state);
          detected = true;
          atExplicitKey = false;
        }
        state.position += 1;
        pendingExplicitKey = true;
      } else {
        if (atExplicitKey) {
          addEmptyScalarEvent(state);
          atExplicitKey = false;
        }
        const beforeKey = snapshotState(state);
        if (!parseNode(state, flowIndent, CONTEXT_FLOW_OUT, false, true)) break;
        if (state.line === entryLine) {
          ch = state.input.charCodeAt(state.position);
          while (isWhiteSpace(ch)) ch = state.input.charCodeAt(++state.position);
          if (ch === 58) {
            ch = state.input.charCodeAt(++state.position);
            if (!isWsOrEolOrEnd(ch)) throwError(state, "a whitespace character is expected after the key-value separator within a block mapping");
            if (!mappingOpened) {
              state.events.splice(beforeKey.eventsLength, 0, {
                type: EVENT_ID.MAPPING,
                start: beforeKey.position,
                anchorStart: props.anchorStart,
                anchorEnd: props.anchorEnd,
                tagStart: props.tagStart,
                tagEnd: props.tagEnd,
                style: COLLECTION_STYLE.BLOCK
              });
              mappingOpened = true;
            }
            detected = true;
            atExplicitKey = false;
            pendingExplicitKey = false;
          } else if (detected) throwError(state, "expected ':' after a mapping key");
          else {
            if (props.anchorStart !== NO_RANGE$1 || props.tagStart !== NO_RANGE$1) {
              restoreState(state, beforeKey);
              return false;
            }
            return true;
          }
        } else if (detected) throwError(state, "can not read a block mapping entry; a multiline key may not be an implicit key");
        else {
          if (props.anchorStart !== NO_RANGE$1 || props.tagStart !== NO_RANGE$1) {
            restoreState(state, beforeKey);
            return false;
          }
          return true;
        }
      }
      if (parseNode(state, nodeIndent, CONTEXT_BLOCK_OUT, true, pendingExplicitKey)) pendingExplicitKey = false;
      if (!atExplicitKey) {
        if (pendingExplicitKey) {
          addEmptyScalarEvent(state);
          pendingExplicitKey = false;
        }
      }
      skipSeparationSpace(state, true);
      ch = state.input.charCodeAt(state.position);
      if ((state.line === entryLine || state.lineIndent > nodeIndent) && ch !== 0) throwError(state, "bad indentation of a mapping entry");
      else if (state.lineIndent < nodeIndent) break;
    }
    if (!detected) return false;
    if (atExplicitKey) addEmptyScalarEvent(state);
    if (mappingOpened) addPopEvent(state);
    return true;
  }
  function parseNode(state, parentIndent, nodeContext, allowToSeek, allowCompact, allowPropertyMapping = true) {
    if (state.depth >= state.maxDepth) throwError(state, `nesting exceeded maxDepth (${state.maxDepth})`);
    state.depth++;
    let indentStatus = 1;
    let atNewLine = false;
    let hasContent = false;
    let propertyStart = null;
    const props = emptyProperties();
    let allowBlockScalars = nodeContext === CONTEXT_BLOCK_OUT || nodeContext === CONTEXT_BLOCK_IN;
    let allowBlockCollections = allowBlockScalars;
    const allowBlockStyles = allowBlockScalars;
    if (allowToSeek && skipSeparationSpace(state, true)) {
      atNewLine = true;
      if (state.lineIndent > parentIndent) indentStatus = 1;
      else if (state.lineIndent === parentIndent) indentStatus = 0;
      else indentStatus = -1;
    }
    if (indentStatus === 1) while (true) {
      const ch = state.input.charCodeAt(state.position);
      const propertyState = snapshotState(state);
      if (atNewLine && indentStatus !== 1 && (ch === 33 || ch === 38)) break;
      if (atNewLine && allowBlockStyles && (props.tagStart !== NO_RANGE$1 || props.anchorStart !== NO_RANGE$1) && (ch === 33 || ch === 38)) {
        const fallbackState = snapshotState(state);
        const flowIndent = parentIndent + 1;
        if (readBlockMapping(state, state.position - state.lineStart, flowIndent, props) && state.events[fallbackState.eventsLength]?.type === EVENT_ID.MAPPING) {
          state.depth--;
          return true;
        }
        restoreState(state, fallbackState);
      }
      if (atNewLine && (ch === 33 && props.tagStart !== NO_RANGE$1 || ch === 38 && props.anchorStart !== NO_RANGE$1)) break;
      if (!readTagProperty(state, props, nodeContext === CONTEXT_FLOW_IN) && !readAnchorProperty(state, props)) break;
      if (propertyStart === null) propertyStart = propertyState;
      if (skipSeparationSpace(state, true)) {
        atNewLine = true;
        allowBlockCollections = allowBlockStyles;
        if (state.lineIndent > parentIndent) indentStatus = 1;
        else if (state.lineIndent === parentIndent) indentStatus = 0;
        else indentStatus = -1;
      } else allowBlockCollections = false;
    }
    if (allowBlockCollections) allowBlockCollections = atNewLine || allowCompact;
    if (indentStatus === 1 || nodeContext === CONTEXT_BLOCK_OUT) {
      const flowIndent = nodeContext === CONTEXT_FLOW_IN || nodeContext === CONTEXT_FLOW_OUT ? parentIndent : parentIndent + 1;
      const blockIndent = state.position - state.lineStart;
      if (indentStatus === 1) {
        if (allowBlockCollections && (readBlockSequence(state, blockIndent, props) || readBlockMapping(state, blockIndent, flowIndent, props)) || readFlowCollection(state, flowIndent, props)) hasContent = true;
        else {
          const ch = state.input.charCodeAt(state.position);
          if (propertyStart !== null && allowPropertyMapping && allowBlockStyles && !allowBlockCollections && ch !== 124 && ch !== 62) {
            const fallbackState = snapshotState(state);
            const propertyIndent = propertyStart.position - propertyStart.lineStart;
            restoreState(state, propertyStart);
            if (readBlockMapping(state, propertyIndent, flowIndent, emptyProperties()) && state.events[fallbackState.eventsLength]?.type === EVENT_ID.MAPPING) hasContent = true;
            else restoreState(state, fallbackState);
          }
          if (!hasContent && (allowBlockScalars && readBlockScalar(state, flowIndent, props) || readSingleQuotedScalar(state, flowIndent, props) || readDoubleQuotedScalar(state, flowIndent, props) || readAlias(state, props) || readPlainScalar(state, flowIndent, nodeContext, props))) hasContent = true;
        }
      } else if (indentStatus === 0) hasContent = allowBlockCollections && readBlockSequence(state, blockIndent, props);
    }
    allowBlockScalars = allowBlockScalars && !hasContent;
    if (!hasContent && (props.anchorStart !== NO_RANGE$1 || props.tagStart !== NO_RANGE$1 || allowBlockScalars)) {
      addScalarEvent(state, NO_RANGE$1, NO_RANGE$1, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, SCALAR_STYLE.PLAIN);
      hasContent = true;
    }
    state.depth--;
    return hasContent || props.anchorStart !== NO_RANGE$1 || props.tagStart !== NO_RANGE$1;
  }
  function readDirective(state) {
    if (state.lineIndent > 0 || state.input.charCodeAt(state.position) !== 37) return false;
    state.position++;
    const nameStart = state.position;
    while (state.input.charCodeAt(state.position) !== 0 && !isWsOrEol(state.input.charCodeAt(state.position))) state.position++;
    const name = state.input.slice(nameStart, state.position);
    const args = [];
    if (name.length === 0) throwError(state, "directive name must not be less than one character in length");
    while (state.input.charCodeAt(state.position) !== 0 && !isEol(state.input.charCodeAt(state.position))) {
      while (isWhiteSpace(state.input.charCodeAt(state.position))) state.position++;
      if (state.input.charCodeAt(state.position) === 35 || isEol(state.input.charCodeAt(state.position)) || state.input.charCodeAt(state.position) === 0) break;
      const start = state.position;
      while (state.input.charCodeAt(state.position) !== 0 && !isWsOrEol(state.input.charCodeAt(state.position))) state.position++;
      args.push(state.input.slice(start, state.position));
    }
    if (isEol(state.input.charCodeAt(state.position))) consumeLineBreak(state);
    if (name === "YAML") {
      if (state.directives.some((directive) => directive.kind === "yaml")) throwError(state, "duplication of %YAML directive");
      if (args.length !== 1) throwError(state, "YAML directive accepts exactly one argument");
      const match = /^([0-9]+)\.([0-9]+)$/.exec(args[0]);
      if (match === null) throwError(state, "ill-formed argument of the YAML directive");
      if (parseInt(match[1], 10) !== 1) throwError(state, "unacceptable YAML version of the document");
      state.directives.push({
        kind: "yaml",
        version: args[0]
      });
    } else if (name === "TAG") {
      if (args.length !== 2) throwError(state, "TAG directive accepts exactly two arguments");
      const [handle, prefix] = args;
      if (!PATTERN_TAG_HANDLE.test(handle)) throwError(state, "ill-formed tag handle (first argument) of the TAG directive");
      if (HAS_OWN.call(state.tagHandlers, handle)) throwError(state, `there is a previously declared suffix for "${handle}" tag handle`);
      if (!PATTERN_TAG_PREFIX.test(prefix)) throwError(state, "ill-formed tag prefix (second argument) of the TAG directive");
      state.tagHandlers[handle] = prefix;
      state.directives.push({
        kind: "tag",
        handle,
        prefix
      });
    }
    return true;
  }
  function readDocument(state) {
    state.directives = [];
    state.tagHandlers = /* @__PURE__ */ Object.create(null);
    let hasDirectives = false;
    skipSeparationSpace(state, true);
    while (readDirective(state)) {
      hasDirectives = true;
      skipSeparationSpace(state, true);
    }
    let explicitStart = false;
    let explicitEnd = false;
    let allowCompact = true;
    if (state.lineIndent === 0 && state.input.charCodeAt(state.position) === 45 && state.input.charCodeAt(state.position + 1) === 45 && state.input.charCodeAt(state.position + 2) === 45 && isWsOrEolOrEnd(state.input.charCodeAt(state.position + 3))) {
      explicitStart = true;
      const markerLine = state.line;
      state.position += 3;
      skipSeparationSpace(state, true);
      allowCompact = state.line > markerLine;
    } else if (hasDirectives) throwError(state, "directives end mark is expected");
    const documentEventIndex = state.events.length;
    if (!explicitStart && state.position === state.lineStart && state.input.charCodeAt(state.position) === 46 && testDocumentSeparator(state)) {
      state.position += 3;
      skipSeparationSpace(state, true);
      return;
    }
    addDocumentEvent(state, explicitStart, false);
    if (!parseNode(state, state.lineIndent - 1, CONTEXT_BLOCK_OUT, false, allowCompact, allowCompact)) addEmptyScalarEvent(state);
    skipSeparationSpace(state, true);
    if (state.position === state.lineStart && testDocumentSeparator(state)) {
      explicitEnd = state.input.charCodeAt(state.position) === 46;
      if (explicitEnd) {
        const markerLine = state.line;
        state.position += 3;
        skipSeparationSpace(state, true);
        if (state.line === markerLine && state.position < state.length) throwError(state, "end of the stream or a document separator is expected");
      }
    }
    const documentEvent = state.events[documentEventIndex];
    if (documentEvent?.type === EVENT_ID.DOCUMENT) documentEvent.explicitEnd = explicitEnd;
    addPopEvent(state);
    if (!explicitEnd && state.position < state.length && !testDocumentBoundary(state)) throwError(state, "end of the stream or a document separator is expected");
  }
  function parseEvents(input, options) {
    const length = input.length;
    const state = {
      ...DEFAULT_PARSER_OPTIONS,
      ...options,
      input: `${input}\0`,
      length,
      position: 0,
      line: 0,
      lineStart: 0,
      lineIndent: 0,
      firstTabInLine: -1,
      depth: 0,
      directives: [],
      tagHandlers: /* @__PURE__ */ Object.create(null),
      events: []
    };
    const nullpos = input.indexOf("\0");
    if (nullpos !== -1) YAMLException.throwAt(input, nullpos, "null byte is not allowed in input", state.filename);
    while (state.position < state.length) {
      skipByteOrderMark(state);
      skipSeparationSpace(state, true);
      if (state.position >= state.length) break;
      const documentStart = state.position;
      readDocument(state);
      if (state.position === documentStart)
        throwError(state, "can not read a document");
    }
    return state.events;
  }
  var DEFAULT_LOAD_OPTIONS = {
    ...DEFAULT_PARSER_OPTIONS,
    ...DEFAULT_CONSTRUCTOR_OPTIONS
  };
  function loadDocuments(input, options = {}) {
    const opts = {
      ...DEFAULT_LOAD_OPTIONS,
      ...options
    };
    const source = String(input);
    const PARSER_OPT_KEYS = Object.keys(DEFAULT_PARSER_OPTIONS);
    const CONSTRUCTOR_OPT_KEYS = Object.keys(DEFAULT_CONSTRUCTOR_OPTIONS);
    return constructFromEvents(parseEvents(source, pick(opts, PARSER_OPT_KEYS)), {
      ...pick(opts, CONSTRUCTOR_OPT_KEYS),
      source
    });
  }
  function load(input, options) {
    const documents = loadDocuments(input, options);
    if (documents.length === 0) throw new YAMLException("expected a document, but the input is empty");
    if (documents.length === 1) return documents[0];
    throw new YAMLException("expected a single document in the stream, but found more");
  }
  function hasBit(mask, bit) {
    return (mask & 1 << bit) !== 0;
  }
  var DEFAULT_SCALAR_STYLE_RULES = {
    applyQuoteFlowKeysOption,
    doubleQuoteForInvisibles,
    doubleQuoteWhitespaceOnly,
    applyForceQuotesOption,
    tryLongOrMultilineAsBlock,
    quoteInvalidPlain,
    fallbackToDoubleQuoted
  };
  function _preferredQuotedStyle(layout) {
    if (layout.presenterOptions.quoteStyle === "single" && hasBit(layout.allowedStylesMask, SCALAR_STYLE.SINGLE_QUOTED)) return SCALAR_STYLE.SINGLE_QUOTED;
    return SCALAR_STYLE.DOUBLE_QUOTED;
  }
  function applyQuoteFlowKeysOption(layout) {
    if (!layout.presenterOptions.quoteFlowKeys) return;
    if (!layout.isKey || !layout.flowOnly || layout.style !== SCALAR_STYLE.PLAIN) return;
    layout.style = SCALAR_STYLE.DOUBLE_QUOTED;
  }
  function doubleQuoteForInvisibles(layout) {
    if (layout.style === SCALAR_STYLE.PLAIN && /[\t\x7F-\xA0\u2028\u2029\uFEFF\uFFFE\uFFFF]/.test(layout.node.value)) layout.style = SCALAR_STYLE.DOUBLE_QUOTED;
  }
  function doubleQuoteWhitespaceOnly(layout) {
    if (layout.style === SCALAR_STYLE.PLAIN && /^\s+$/.test(layout.node.value)) layout.style = SCALAR_STYLE.DOUBLE_QUOTED;
  }
  function applyForceQuotesOption(layout) {
    if (!layout.presenterOptions.forceQuotes) return;
    if (layout.isKey || layout.style !== SCALAR_STYLE.PLAIN) return;
    if (layout.node.tag !== layout.presenterOptions.schema.defaultScalarTag.tagName) return;
    layout.style = layout.node.value.includes("\n") ? SCALAR_STYLE.DOUBLE_QUOTED : _preferredQuotedStyle(layout);
  }
  function tryLongOrMultilineAsBlock(layout) {
    if (layout.style !== SCALAR_STYLE.PLAIN || layout.isKey) return;
    const value = layout.node.value;
    const multiline = value.indexOf("\n") !== -1;
    if (!hasBit(layout.allowedStylesMask, SCALAR_STYLE.LITERAL_BLOCK)) {
      if (multiline) layout.style = SCALAR_STYLE.DOUBLE_QUOTED;
      return;
    }
    const w = layout.presenterOptions.lineWidth;
    if (w === -1) {
      if (multiline) layout.style = SCALAR_STYLE.LITERAL_BLOCK;
      return;
    }
    const availableWidth = Math.max(Math.min(w, 40), w - layout.shiftOfContent);
    let position = 0;
    let shouldFold = false;
    while (position <= value.length) {
      let lineEnd = value.length;
      const nextLineBreak = value.indexOf("\n", position);
      if (nextLineBreak !== -1) lineEnd = nextLineBreak;
      const line = value.slice(position, lineEnd);
      if (line.length > availableWidth && line[0] !== " " && / [^ \t]/.test(line)) shouldFold = true;
      if (nextLineBreak === -1) break;
      position = nextLineBreak + 1;
    }
    if (shouldFold) layout.style = SCALAR_STYLE.FOLDED_BLOCK;
    else if (multiline) layout.style = SCALAR_STYLE.LITERAL_BLOCK;
  }
  function quoteInvalidPlain(layout) {
    if (layout.style === SCALAR_STYLE.PLAIN && !hasBit(layout.allowedStylesMask, SCALAR_STYLE.PLAIN)) layout.style = _preferredQuotedStyle(layout);
  }
  function fallbackToDoubleQuoted(layout) {
    if (!hasBit(layout.allowedStylesMask, layout.style)) layout.style = SCALAR_STYLE.DOUBLE_QUOTED;
  }
  var SRC_C_PRINTABLE = "[\\x09\\x0A\\x0D\\x20-\\x7E\\x85\\xA0-\\uD7FF\\uE000-\\uFFFD\\u{10000}-\\u{10FFFF}]";
  var SRC_B_CHAR = "[\\n\\r]";
  var SRC_C_BYTE_ORDER_MARK = "\\uFEFF";
  var SRC_S_WHITE = "[ \\t]";
  var SRC_NB_CHAR = `(?:(?!(?:${SRC_B_CHAR}|${SRC_C_BYTE_ORDER_MARK}))${SRC_C_PRINTABLE})`;
  var SRC_NS_CHAR = `(?:(?!${SRC_S_WHITE})${SRC_NB_CHAR})`;
  var SRC_NB_JSON = "[\\x09\\x20-\\uD7FF\\uE000-\\uFFFF\\u{10000}-\\u{10FFFF}]";
  var SRC_C_INDICATOR = "[-?:,\\[\\]{}#&*!|>'\"%@`]";
  var SRC_C_FLOW_INDICATOR = "[,\\[\\]{}]";
  var SRC_NS_PLAIN_SAFE_FLOW_OUT = SRC_NS_CHAR;
  var SRC_NS_PLAIN_SAFE_FLOW_IN = `(?:(?!${SRC_C_FLOW_INDICATOR})${SRC_NS_CHAR})`;
  var SRC_NS_PLAIN_FIRST_FLOW_OUT = `(?:(?:(?!${SRC_C_INDICATOR})${SRC_NS_CHAR})|[?:-](?=${SRC_NS_PLAIN_SAFE_FLOW_OUT}))`;
  var SRC_NS_PLAIN_FIRST_FLOW_IN = `(?:(?:(?!${SRC_C_INDICATOR})${SRC_NS_CHAR})|[?:-](?=${SRC_NS_PLAIN_SAFE_FLOW_IN}))`;
  var SRC_NS_PLAIN_CHAR_FLOW_OUT = `(?:(?:(?![:#])${SRC_NS_PLAIN_SAFE_FLOW_OUT})|:(?=${SRC_NS_PLAIN_SAFE_FLOW_OUT}))#*`;
  var SRC_NS_PLAIN_CHAR_FLOW_IN = `(?:(?:(?![:#])${SRC_NS_PLAIN_SAFE_FLOW_IN})|:(?=${SRC_NS_PLAIN_SAFE_FLOW_IN}))#*`;
  var SRC_NB_NS_PLAIN_IN_LINE_FLOW_OUT = `(?:${SRC_S_WHITE}*${SRC_NS_PLAIN_CHAR_FLOW_OUT})*`;
  var SRC_NB_NS_PLAIN_IN_LINE_FLOW_IN = `(?:${SRC_S_WHITE}*${SRC_NS_PLAIN_CHAR_FLOW_IN})*`;
  var SRC_NS_PLAIN_ONE_LINE_FLOW_OUT = `${SRC_NS_PLAIN_FIRST_FLOW_OUT}#*${SRC_NB_NS_PLAIN_IN_LINE_FLOW_OUT}`;
  var SRC_NS_PLAIN_ONE_LINE_FLOW_IN = `${SRC_NS_PLAIN_FIRST_FLOW_IN}#*${SRC_NB_NS_PLAIN_IN_LINE_FLOW_IN}`;
  var SRC_NS_PLAIN_ONE_LINE_BLOCK_KEY = SRC_NS_PLAIN_ONE_LINE_FLOW_OUT;
  var SRC_NS_PLAIN_ONE_LINE_FLOW_KEY = SRC_NS_PLAIN_ONE_LINE_FLOW_IN;
  var SRC_S_NS_PLAIN_NEXT_LINE_FLOW_OUT = `\\n+${SRC_NS_PLAIN_CHAR_FLOW_OUT}${SRC_NB_NS_PLAIN_IN_LINE_FLOW_OUT}`;
  var SRC_S_NS_PLAIN_NEXT_LINE_FLOW_IN = `\\n+${SRC_NS_PLAIN_CHAR_FLOW_IN}${SRC_NB_NS_PLAIN_IN_LINE_FLOW_IN}`;
  var SRC_NS_PLAIN_MULTI_LINE_FLOW_OUT = `${SRC_NS_PLAIN_ONE_LINE_FLOW_OUT}(?:${SRC_S_NS_PLAIN_NEXT_LINE_FLOW_OUT})*`;
  var SRC_NS_PLAIN_MULTI_LINE_FLOW_IN = `${SRC_NS_PLAIN_ONE_LINE_FLOW_IN}(?:${SRC_S_NS_PLAIN_NEXT_LINE_FLOW_IN})*`;
  var NS_PLAIN_FLOW_OUT = new RegExp(`^(?:${SRC_NS_PLAIN_MULTI_LINE_FLOW_OUT})$`, "u");
  var NS_PLAIN_FLOW_IN = new RegExp(`^(?:${SRC_NS_PLAIN_MULTI_LINE_FLOW_IN})$`, "u");
  var NS_PLAIN_BLOCK_KEY = new RegExp(`^(?:${SRC_NS_PLAIN_ONE_LINE_BLOCK_KEY})$`, "u");
  var NS_PLAIN_FLOW_KEY = new RegExp(`^(?:${SRC_NS_PLAIN_ONE_LINE_FLOW_KEY})$`, "u");
  var NB_SINGLE_ONE_LINE = new RegExp(`^(?:${SRC_NB_JSON})*$`, "u");
  var NB_SINGLE_MULTI_LINE = new RegExp(`^(?:${SRC_NB_JSON}|\\n)*$`, "u");
  var BLOCK_SCALAR_CONTENT = new RegExp(`^(?:${SRC_NB_CHAR}|\\n)*$`, "u");
  var DEFAULT_PRESENTER_OPTIONS = {
    indent: 2,
    seqNoIndent: false,
    seqInlineFirst: true,
    lineWidth: 80,
    flowBracketPadding: false,
    flowSkipCommaSpace: false,
    flowSkipColonSpace: false,
    quoteFlowKeys: false,
    quoteStyle: "single",
    forceQuotes: false,
    scalarStyleRules: Object.keys(DEFAULT_SCALAR_STYLE_RULES).map((name) => Reflect.get(DEFAULT_SCALAR_STYLE_RULES, name)),
    tagBeforeAnchor: false
  };
  var DEFAULT_DUMP_OPTIONS = {
    ...DEFAULT_PRESENTER_OPTIONS,
    schema: DUMP_SCHEMA,
    skipInvalid: false,
    noRefs: false,
    flowLevel: -1,
    sortKeys: false,
    transform: () => {
    }
  };
  var EVENT_DOCUMENT = EVENT_ID.DOCUMENT;
  var EVENT_SEQUENCE = EVENT_ID.SEQUENCE;
  var EVENT_MAPPING = EVENT_ID.MAPPING;
  var EVENT_SCALAR = EVENT_ID.SCALAR;
  var EVENT_ALIAS = EVENT_ID.ALIAS;
  var EVENT_POP = EVENT_ID.POP;
  var SCALAR_STYLE_PLAIN = SCALAR_STYLE.PLAIN;
  var SCALAR_STYLE_SINGLE_QUOTED = SCALAR_STYLE.SINGLE_QUOTED;
  var SCALAR_STYLE_DOUBLE_QUOTED = SCALAR_STYLE.DOUBLE_QUOTED;
  var SCALAR_STYLE_LITERAL_BLOCK = SCALAR_STYLE.LITERAL_BLOCK;
  var SCALAR_STYLE_FOLDED_BLOCK = SCALAR_STYLE.FOLDED_BLOCK;
  var COLLECTION_STYLE_BLOCK = COLLECTION_STYLE.BLOCK;
  var COLLECTION_STYLE_FLOW = COLLECTION_STYLE.FLOW;
  var CHOMPING_CLIP = CHOMPING_MODE.CLIP;
  var CHOMPING_STRIP = CHOMPING_MODE.STRIP;
  var CHOMPING_KEEP = CHOMPING_MODE.KEEP;

  // src/parse.ts
  function parseLRC(src) {
    let offset = 0;
    const out = [];
    const tsRe = /\[(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
    for (const raw of String(src).split(/\r?\n/)) {
      const off = raw.match(/^\[offset:\s*([+-]?\d+)\s*\]/i);
      if (off) {
        offset = parseInt(off[1], 10) / 1e3;
        continue;
      }
      const stamps = [];
      let m, last = 0;
      tsRe.lastIndex = 0;
      while ((m = tsRe.exec(raw)) && m.index === last) {
        const frac = m[3] ? parseInt(m[3].padEnd(3, "0"), 10) / 1e3 : 0;
        stamps.push(parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + frac);
        last = tsRe.lastIndex;
      }
      if (!stamps.length) continue;
      let body = raw.slice(last);
      let words4 = null;
      const wRe = /<(\d+):(\d{1,2})(?:[.:](\d{1,3}))?>([^<]*)/g;
      if (/<\d+:\d{1,2}/.test(body)) {
        words4 = [];
        let wm;
        while (wm = wRe.exec(body)) {
          const frac = wm[3] ? parseInt(wm[3].padEnd(3, "0"), 10) / 1e3 : 0;
          const t = parseInt(wm[1], 10) * 60 + parseInt(wm[2], 10) + frac;
          if (wm[4] !== "") words4.push({ t, text: wm[4] });
        }
        const ws = words4.map((w) => ({ t: w.t, end: null, text: w.text }));
        bgWords(ws);
        words4 = ws.map((w) => ({ t: w.t, ...w.end != null ? { end: w.end } : {}, text: w.text }));
        body = words4.map((w) => w.text).join("");
        if (!words4.length) words4 = null;
      } else body = bgMarks(body);
      for (const t of stamps) out.push({ t: t - offset, text: cleanText(body), words: stamps.length === 1 ? words4 : null });
    }
    out.sort((a, b) => a.t - b.t);
    return out;
  }
  var isObj = (x) => !!x && typeof x === "object" && !Array.isArray(x);
  function bgMarks(text) {
    return text.replace(/\s*\[bg:\s*([^\]]*)\]/gi, (_m, inner) => {
      const t = inner.trim();
      return t ? " " + (/^\(.*\)$/.test(t) ? t : "(" + t + ")") : "";
    });
  }
  function bgWords(ws) {
    let open = -1;
    for (let i = 0; i < ws.length; i++) {
      const w = ws[i];
      if (open < 0 && /\[bg:/i.test(w.text)) {
        open = i;
        w.text = w.text.replace(/\[bg:\s*/i, "");
      }
      if (open < 0 || !/\]\s*$/.test(w.text)) continue;
      w.text = w.text.replace(/\]\s*$/, "");
      const span = ws.slice(open, i + 1).filter((x) => /\S/.test(x.text));
      if (span.length && !/^\s*\(/.test(span[0].text)) {
        span[0].text = span[0].text.replace(/^(\s*)/, "$1(");
        const last = span[span.length - 1];
        last.text = last.text.replace(/(\s*)$/, ")$1");
      }
      open = -1;
    }
    for (let i = ws.length - 1; i >= 0; i--) {
      if (/\S/.test(ws[i].text)) continue;
      const prev = ws[i - 1];
      if (prev) {
        if (ws[i].text && !/\s$/.test(prev.text)) prev.text += " ";
        if (prev.end == null && ws[i].t != null && !ws[i].text) prev.end = ws[i].t;
      }
      ws.splice(i, 1);
    }
  }
  var sylOf = (x, offset) => Array.isArray(x) && x.length > 0 && x.every((p) => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === "number" && Number.isFinite(n))) ? { syl: x.map(([at, t]) => [at, t / 1e3 - offset]) } : {};
  function parseLyricsfile(yamlText) {
    const doc = /^\s*\{/.test(yamlText) ? JSON.parse(yamlText) : load(yamlText, { schema: CORE_SCHEMA });
    if (!isObj(doc)) return null;
    const meta = isObj(doc.metadata) ? doc.metadata : {};
    if (meta.instrumental) return { instrumental: true, lines: [], plain: null };
    const offset = (Number(meta.offset_ms) || 0) / 1e3;
    const lines = Array.isArray(doc.lines) ? doc.lines : [];
    const out = [];
    for (const ln of lines) {
      if (!isObj(ln) || typeof ln.start_ms !== "number") continue;
      const t = ln.start_ms / 1e3 - offset;
      const end = typeof ln.end_ms === "number" ? ln.end_ms / 1e3 - offset : null;
      let words4 = null;
      const lw = Array.isArray(ln.words) ? ln.words.filter((w) => isObj(w) && w.text != null) : [];
      const timed2 = lw.filter((w) => typeof w.start_ms === "number").length;
      if (lw.length && timed2 >= Math.ceil(lw.length / 2)) {
        const ws = lw.map((w) => ({
          t: typeof w.start_ms === "number" ? w.start_ms / 1e3 - offset : null,
          end: typeof w.end_ms === "number" ? w.end_ms / 1e3 - offset : null,
          text: String(w.text),
          ...sylOf(w.syl, offset)
        }));
        bgWords(ws);
        for (let i = 0; i < ws.length; i++) {
          if (ws[i].t != null) continue;
          let j = i;
          while (j < ws.length && ws[j].t == null) j++;
          const a = i > 0 ? ws[i - 1].end ?? ws[i - 1].t : t;
          const b = j < ws.length ? ws[j].t : end ?? a + 0.4 * (j - i + 1);
          for (let k = i; k < j; k++) ws[k].t = a + (b - a) * (k - i + 1) / (j - i + 1);
          i = j - 1;
        }
        words4 = ws;
      }
      const text = words4 ? cleanText(words4.map((w) => w.text).join("")) : cleanText(bgMarks(String(ln.text ?? "")));
      out.push({ t, end, text, words: words4, ...typeof ln.agent === "string" && /^v\d{1,4}$/.test(ln.agent) ? { agent: ln.agent } : {} });
    }
    out.sort((a, b) => a.t - b.t);
    const plain3 = typeof doc.plain === "string" ? doc.plain : null;
    return { lines: out, plain: plain3 };
  }
  var PAIR_PAREN = /^\((.+)\)\s*[\/|]\s*\((.+)\)$/;
  var PAIR_PLAIN = /^(.+?)\s+[\/|]\s+(.+)$/;
  var PAIR_CARET = /^(.+?)\s*\^\s*(.+)$/;
  function splitTranslations(lines, timed2) {
    let out = lines.slice();
    if (timed2) {
      const wordTimed = (l) => !!(l && l.words && l.words.some((w) => w.text.trim()));
      const merged = [];
      for (let i = 0; i < out.length; i++) {
        const a = out[i], b = out[i + 1];
        if (b && a.text && b.text && !wordTimed(b) && Math.abs(b.t - a.t) < 0.02 && norm(a.text) !== norm(b.text)) {
          merged.push({ ...a, tr: b.text });
          i++;
        } else merged.push(a);
      }
      out = merged;
    }
    const text = out.filter((l) => l.text && !l.tr);
    if (text.length < 4) return out;
    for (const re of [PAIR_PAREN, PAIR_PLAIN, PAIR_CARET]) {
      const hits = text.filter((l) => re.test(l.text)).length;
      if (hits / text.length < 0.6) continue;
      return out.map((l) => {
        const m = l.text && !l.tr && l.text.match(re);
        if (!m) return l;
        return { ...l, text: cleanText(m[1]), tr: cleanText(m[2]), words: null };
      });
    }
    return out;
  }
  function borrowedTr(lines, r) {
    if (!r || !r.trs || lines.some((l) => l.tr)) return lines;
    const trs = r.trs;
    return lines.map((l) => l.text && trs[norm(l.text)] ? { ...l, tr: trs[norm(l.text)] } : l);
  }

  // src/timing.ts
  var timedCache = /* @__PURE__ */ new WeakMap();
  function timedLines(r) {
    const hit = timedCache.get(r);
    if (hit && hit.moves === r.moves) return hit.lines;
    let lines = [];
    try {
      if (r.lyricsfile) {
        const lf = parseLyricsfile(r.lyricsfile);
        if (lf && lf.lines) lines = lf.lines;
      }
      if (!lines.length && r.syncedLyrics) lines = parseLRC(r.syncedLyrics);
    } catch {
      lines = [];
    }
    lines = applyMoves(lines, r.moves).filter((l) => l.text);
    timedCache.set(r, { moves: r.moves, lines });
    return lines;
  }
  function lineTimes(r) {
    return timedLines(r).map((l) => l.t);
  }
  function applyMoves(lines, moves) {
    if (!moves || !moves.length) return lines;
    const out = lines.map((l) => ({ ...l }));
    for (const [from, to] of moves) {
      const l = out.find((x) => x.text && Math.abs(x.t - from) < 0.01);
      if (!l) continue;
      const d = to - from;
      l.t += d;
      if (l.end != null) l.end += d;
      if (l.words) l.words = l.words.map((w) => ({ ...w, t: w.t + d, end: w.end != null ? w.end + d : w.end, ...w.syl ? { syl: w.syl.map(([at, t]) => [at, t + d]) } : {} }));
    }
    return out.sort((a, b) => a.t - b.t);
  }
  function lineKey(l) {
    if (l._k) return l._k;
    const s = norm(l.text).replace(/ /g, ""), g = /* @__PURE__ */ new Map();
    for (let i = 0; i < s.length - 1; i++) {
      const b = s.slice(i, i + 2);
      g.set(b, (g.get(b) || 0) + 1);
    }
    return l._k = { s, g, n: Math.max(0, s.length - 1) };
  }
  function sameLine2(a, b) {
    const A = lineKey(a), B = lineKey(b);
    if (A.s === B.s) return true;
    if (A.n < 2 || B.n < 2 || Math.abs(A.n - B.n) > 0.25 * Math.max(A.n, B.n)) return false;
    let c = 0;
    for (const [k, v] of A.g) {
      const w = B.g.get(k);
      if (w) c += Math.min(v, w);
    }
    return 2 * c / (A.n + B.n) >= 0.8;
  }
  function pairLines(P, O) {
    const n = P.length, m = O.length, W = m + 1, dp = new Uint16Array((n + 1) * W);
    const eq = new Uint8Array(n * m);
    const at = /* @__PURE__ */ new Map();
    for (let k = 0; k < m; k++) {
      const key = lineKey(O[k]).s;
      (at.get(key) || at.set(key, []).get(key)).push(k);
    }
    const rowHit = new Uint8Array(n), colHit = new Uint8Array(m);
    for (let i = 0; i < n; i++) for (const k of at.get(lineKey(P[i]).s) || []) {
      eq[i * m + k] = 1;
      rowHit[i] = 1;
      colHit[k] = 1;
    }
    for (let i = 0; i < n; i++) {
      if (rowHit[i]) continue;
      const mid = Math.round(i * m / n), lo = Math.max(0, mid - 12), hi = Math.min(m, mid + 13);
      for (let k = lo; k < hi; k++) if (!colHit[k] && sameLine2(P[i], O[k])) eq[i * m + k] = 1;
    }
    for (let i = n - 1; i >= 0; i--) for (let k = m - 1; k >= 0; k--) {
      const c = i * W + k;
      dp[c] = Math.max(dp[c + W], dp[c + 1], eq[i * m + k] ? dp[c + W + 1] + 1 : 0);
    }
    const pairs = [];
    for (let i = 0, k = 0; i < n && k < m; ) {
      const c = i * W + k;
      if (eq[i * m + k] && dp[c] === dp[c + W + 1] + 1) {
        pairs.push([i, k]);
        i++;
        k++;
      } else if (dp[c + W] >= dp[c + 1]) i++;
      else k++;
    }
    return pairs;
  }
  var offsetCache = /* @__PURE__ */ new WeakMap();
  function textOffset(a, b) {
    let row = offsetCache.get(a);
    if (!row) offsetCache.set(a, row = /* @__PURE__ */ new WeakMap());
    const hit = row.get(b);
    if (hit && hit.moves === b.moves) return hit.o;
    const o = textOffsetNow(a, b);
    row.set(b, { o, moves: b.moves });
    return o;
  }
  function textOffsetNow(a, b) {
    const P = timedLines(a), O = timedLines(b);
    if (P.length < 4 || O.length < 4) return null;
    const pairs = pairLines(P, O);
    if (pairs.length < Math.max(4, Math.min(P.length, O.length) * 0.5)) return null;
    const d = pairs.map(([i, k]) => O[k].t - P[i].t).sort((x, y) => x - y);
    const med = d[d.length >> 1];
    const dev = d.map((x) => Math.abs(x - med)).sort((x, y) => x - y);
    return { med, mad: dev[dev.length >> 1], n: pairs.length, bad: dev.filter((x) => x > 1).length / dev.length };
  }
  function otherEnds(a, b) {
    const A = timedLines(a).map((l) => l.text).filter((x) => norm(x)), B = timedLines(b).map((l) => l.text).filter((x) => norm(x));
    if (A.length < 8 || B.length < 8) return false;
    const missing = (xs, ys) => xs.filter((x) => ys.some((y) => lineLike(x, y) >= 0.8)).length < 2;
    return missing(A.slice(-4), B) && missing(B.slice(-4), A) || missing(A.slice(0, 4), B) && missing(B.slice(0, 4), A);
  }
  var asLineTimed = (x) => x.syncedLyrics ? { ...x, lyricsfile: null, hasWordSync: false } : x;
  function closeTiming(a, b) {
    const o = textOffset(a, b);
    return !!o && Math.abs(o.med) <= 0.6 && o.mad <= 0.35 && o.bad <= 0.1;
  }
  function isWordSplit(x) {
    if (!manyShortLines(x)) return false;
    const L2 = timedLines(x);
    const gaps = L2.slice(1).map((l, i) => l.t - L2[i].t).filter((g) => g > 0).sort((a, b) => a - b);
    return gaps.length > 0 && gaps[gaps.length >> 1] <= 1.2;
  }
  function manyShortLines(x) {
    const L2 = timedLines(x);
    if (L2.length < 30) return false;
    const n = L2.map((l) => l.text.split(/\s+/).filter(Boolean).length);
    return n.filter((k) => k === 1).length >= Math.max(15, L2.length * 0.3) && n.reduce((a, b) => a + b, 0) / L2.length <= 3.5;
  }
  var wordKey = (w) => norm(w).replace(/ /g, "");
  function borrowWordTimes(r, fine, asIs = true) {
    const P = timedLines(r), F = timedLines(fine);
    const pw = [], fw = [];
    P.forEach((l, li) => l.text.split(/\s+/).filter(Boolean).forEach((w, wi) => pw.push({ k: wordKey(w), li, wi })));
    F.forEach((l) => l.text.split(/\s+/).filter(Boolean).forEach((w, wi) => fw.push({ k: wordKey(w), t: wi === 0 ? l.t : null })));
    const n = pw.length, m = fw.length;
    if (n < 20 || m < 20 || n * m > 6e5) return null;
    const W = m + 1, dp = new Uint16Array((n + 1) * W);
    for (let i = n - 1; i >= 0; i--) for (let k = m - 1; k >= 0; k--) {
      const c = i * W + k;
      dp[c] = pw[i].k && pw[i].k === fw[k].k ? dp[c + W + 1] + 1 : Math.max(dp[c + W], dp[c + 1]);
    }
    const out = [], starts = [];
    let paired = 0;
    for (let i = 0, k = 0; i < n && k < m; ) {
      const c = i * W + k;
      if (pw[i].k && pw[i].k === fw[k].k && dp[c] === dp[c + W + 1] + 1) {
        paired++;
        const ft = fw[k].t;
        if (ft != null) {
          out.push([pw[i].li, pw[i].wi, Math.round(ft * 100) / 100]);
          if (pw[i].wi === 0) starts.push(ft - P[pw[i].li].t);
        }
        i++;
        k++;
      } else if (dp[c + W] >= dp[c + 1]) i++;
      else k++;
    }
    if (paired < n * 0.6 || starts.length < 5) return null;
    starts.sort((a, b) => a - b);
    const q4 = (f) => starts[Math.min(starts.length - 1, Math.floor(starts.length * f))];
    if (Math.abs(q4(0.5)) > 0.6 || q4(0.9) - q4(0.1) > 1.2) return null;
    const sh = asIs ? 0 : q4(0.5);
    return out.filter(([, wi]) => asIs || wi > 0).map(([li, wi, t]) => [li, wi, Math.round((t - sh) * 100) / 100]).filter(([li, wi, t]) => (wi > 0 ? t > P[li].t + 0.1 : t >= P[li].t - 0.6) && (li + 1 >= P.length || t < P[li + 1].t - 0.05));
  }
  function applyAnchors(lines, anchors, rate = 0.26, lang = lyricsLang(lines)) {
    if (!anchors || !anchors.length) return lines;
    const byLine = /* @__PURE__ */ new Map();
    for (const [li, wi, t] of anchors) {
      if (!byLine.has(li)) byLine.set(li, /* @__PURE__ */ new Map());
      byLine.get(li).set(wi, t);
    }
    let k = -1;
    return lines.map((l, i) => {
      if (!l.text) return l;
      k++;
      const A = byLine.get(k);
      if (!A || l.words) return l;
      const all = l.text.match(/\S+\s*/g) || [];
      if (!all.length) return l;
      const next = lines.slice(i + 1).find((x) => x.t > l.t);
      const bg = backgroundFlags(all), mixed = mostlyMain(bg);
      const mi = all.map((_, wi) => wi).filter((wi) => !mixed || !bg[wi]);
      const parts = mi.map((wi) => all[wi]);
      const T2 = mi.map((wi) => A.has(wi) ? A.get(wi) : null);
      const t0 = T2[0] != null && Math.abs(T2[0] - l.t) <= 1 ? T2[0] : l.t;
      T2[0] = t0;
      const syl = parts.map((p) => syllables(p, lang));
      for (let a = 0; a < T2.length; ) {
        let b = a + 1;
        while (b < T2.length && T2[b] == null) b++;
        const ta = T2[a];
        const tb = b < T2.length ? T2[b] : Math.min(next ? next.t - 0.1 : Infinity, ta + syl.slice(a, b).reduce((x, y) => x + y, 0) * rate + 0.3);
        const total = syl.slice(a, b).reduce((x, y) => x + y, 0) || 1;
        const step = tb - ta > total * rate * 1.6 + 0.3 ? rate : (tb - ta) / total;
        let at = ta;
        for (let j = a; j < b; j++) {
          T2[j] = at;
          at += step * syl[j];
        }
        a = b;
      }
      const TT = T2;
      for (let j = 1; j < TT.length; j++) if (!(TT[j] > TT[j - 1])) TT[j] = TT[j - 1] + 0.05;
      if (!mixed) return { ...l, t: t0, borrowed: parts.map((p, j) => ({ t: TT[j], text: p })) };
      const main = mi.map((wi, j) => ({ t: TT[j], text: all[wi] }));
      const lastEnd2 = TT[TT.length - 1] + syl[syl.length - 1] * rate + 0.2, lineEnd = next ? next.t - 0.05 : lastEnd2 + 2;
      const out = [];
      let mk = 0;
      for (let wi = 0; wi < all.length; ) {
        if (!bg[wi]) {
          out.push(main[mk++]);
          wi++;
          continue;
        }
        let wj = wi;
        while (wj < all.length && bg[wj]) wj++;
        const seg = all.slice(wi, wj), ss = seg.map((p) => Math.max(0.5, syllables(p, lang)));
        const prev = mk > 0 ? main[mk - 1] : null, last = wj >= all.length;
        let a = A.has(wi) ? A.get(wi) : null;
        const from = a != null;
        if (a == null) a = !prev ? t0 : last ? Math.min(t0 + (lastEnd2 - t0) * 0.5, lastEnd2 - 0.4) : prev.t + syllables(prev.text, lang) * rate;
        let at = Math.max(t0, a);
        seg.forEach((p, q4) => {
          const d = ss[q4] * rate;
          out.push({ t: at, end: Math.min(lineEnd, at + Math.max(0.15, d)), text: p, bg: true, from });
          at += d;
        });
        wi = wj;
      }
      return { ...l, t: t0, borrowed: out };
    });
  }
  var FIT_LINE = 3;
  function lrcOf(texts, times) {
    return texts.map((x, i) => {
      const t = Math.max(0, times[i]), m = Math.floor(t / 60);
      return "[" + String(m).padStart(2, "0") + ":" + (t - m * 60).toFixed(2).padStart(5, "0") + "]" + x;
    }).join("\n");
  }
  function fitRecord(src, other, texts, base, a, b, cands, D) {
    return {
      id: src.id,
      trackName: src.trackName,
      artistName: src.artistName,
      duration: D,
      instrumental: false,
      syncedLyrics: lrcOf(texts, base.map((t) => t * a + b)),
      plainLyrics: null,
      lyricsfile: null,
      fit: { from: other.id, a: +a.toFixed(4), b: +b.toFixed(2), cands }
    };
  }
  function fillTimes(n, known) {
    const T2 = new Array(n).fill(0);
    for (const [i, t] of known) T2[i] = t;
    const idx = known.map(([i]) => i);
    for (let i = idx[0] - 1; i >= 0; i--) T2[i] = T2[i + 1] - FIT_LINE;
    for (let i = idx[idx.length - 1] + 1; i < n; i++) T2[i] = T2[i - 1] + FIT_LINE;
    for (let q4 = 0; q4 + 1 < idx.length; q4++) {
      const a = idx[q4], b = idx[q4 + 1];
      for (let i = a + 1; i < b; i++) T2[i] = T2[a] + (T2[b] - T2[a]) * (i - a) / (b - a);
    }
    return T2;
  }
  function fitOtherVersion(textRec, pool, D) {
    const texts = String(textRec.plainLyrics || "").split(/\r?\n/).map(cleanText).filter((x) => x && !SECTION.test(x));
    if (texts.length < 4 || !(D > 0)) return null;
    const P = texts.map((text) => ({ text }));
    let best = null;
    for (const other2 of pool) {
      const O2 = timedLines(other2);
      if (O2.length < 4) continue;
      const pairs2 = pairLines(P, O2);
      if (pairs2.length < texts.length * 0.6) continue;
      if (best && pairs2.length < best.pairs.length) continue;
      const T3 = lineTimes(other2), votes = pool.filter((x) => x !== other2 && copyOf(T3, lineTimes(x))).length;
      if (best && pairs2.length === best.pairs.length && votes <= best.votes) continue;
      best = { other: other2, O: O2, pairs: pairs2, votes };
    }
    if (!best) return null;
    const { other, O, pairs } = best;
    const base = fillTimes(texts.length, pairs.map(([i, k2]) => [i, O[k2].t]));
    const first = base[0], last = base[base.length - 1], tEnd = O[O.length - 1].t;
    const T2 = lineTimes(other);
    const lens = pool.filter((x) => (x.duration || 0) > tEnd + 1 && (x === other || timingsAgree(T2, lineTimes(x)))).map((x) => x.duration).sort((a, b) => a - b);
    const Do = lens.length ? lens[lens.length >> 1] : tEnd + 6;
    const cands = [];
    const add = (a, b) => {
      if (first * a + b < -0.5 || last * a + b > D - 1) return;
      if (cands.some(([a1, b1]) => Math.abs(a1 - a) < 0.01 && Math.abs(b1 - b) < 0.5)) return;
      cands.push([+a.toFixed(4), +b.toFixed(2)]);
    };
    const oSpan = tEnd - O[0].t, whole = oSpan > 0 && O[pairs[pairs.length - 1][1]].t - O[pairs[0][1]].t >= 0.85 * oSpan;
    const k = D / Do, pace = whole && k >= 0.6 && k <= 1.6;
    if (whole && Math.abs(D - Do) <= 25) {
      add(1, D - Do);
      add(1, 0);
      if (pace) add(k, 0);
    } else if (whole) {
      if (pace) add(k, 0);
      add(1, 0);
      add(1, D - Do);
    } else {
      add(1, 0);
      add(1, O[0].t - first);
      add(1, D - 6 - last);
    }
    if (!cands.length) return null;
    return fitRecord(textRec, other, texts, base, cands[0][0], cands[0][1], cands, D);
  }
  function lineConsensus(r, others) {
    if (!r || !hasSynced(r) || others.length < 2) return r;
    const P = timedLines({ ...r, moves: null });
    if (P.length < 4) return r;
    const votes = P.map(() => []);
    for (const o of others) {
      const O = timedLines(o);
      if (O.length < 4) continue;
      const pairs = pairLines(P, O);
      if (pairs.length < Math.max(4, P.length * 0.5)) continue;
      const d = pairs.map(([i, k]) => O[k].t - P[i].t).sort((a, b) => a - b);
      const sh = d[d.length >> 1];
      for (const [i, k] of pairs) votes[i].push(O[k].t - sh);
    }
    const agreed = votes.map((v) => {
      v.sort((a, b) => a - b);
      if (v.length < 2 || v[v.length - 1] - v[0] > 1.5) return null;
      return v.length % 2 ? v[v.length >> 1] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
    });
    const spread = votes.map((v) => v.length ? v[v.length - 1] - v[0] : 99);
    const off = (i) => agreed[i] != null && (Math.abs(P[i].t - agreed[i]) >= 3 || Math.abs(P[i].t - agreed[i]) >= 1.2 && spread[i] <= 0.6);
    const fine = (i) => i < 0 || i >= P.length || agreed[i] != null && Math.abs(P[i].t - agreed[i]) < 1;
    const moves = [];
    const T2 = P.map((l) => l.t);
    for (let i = 0; i < P.length; i++) {
      if (!off(i)) continue;
      let j = i;
      while (j + 1 < P.length && off(j + 1)) j++;
      if (j - i < 2 && fine(i - 1) && fine(j + 1)) {
        for (let k = i; k <= j; k++) {
          const at = agreed[k];
          if (at < 0 || k > 0 && at <= T2[k - 1] + 0.3 || k + 1 < T2.length && at >= T2[k + 1] - 0.3) continue;
          moves.push([P[k].t, Math.round(at * 100) / 100]);
          T2[k] = at;
        }
      }
      i = j;
    }
    if (!moves.length || moves.length > Math.max(3, P.length * 0.2)) return r;
    return { ...r, moves };
  }
  function timingEnd(r) {
    const T2 = lineTimes(r);
    return T2.length ? T2[T2.length - 1] + (r.shift || 0) : 0;
  }
  function overruns(r, dur) {
    const d = dur > 0 ? dur : r && r.duration || 0;
    return !!(r && d > 0 && hasSynced(r) && timingEnd(r) > d + 2);
  }
  function copyOf(A, B) {
    if (A.length < 4 || B.length < 4) return false;
    for (const s of [0, -0.05, 0.05, -0.1, 0.1]) {
      let hit = 0;
      for (const a of A) {
        const x = a + s, i = lowerBound(B, x);
        if (Math.min(i < B.length ? B[i] - x : 99, i > 0 ? x - B[i - 1] : 99) < 0.06) hit++;
      }
      if (hit > A.length * 0.7) return true;
    }
    return false;
  }
  function timingsAgree(A, B) {
    if (A.length < 4 || B.length < 4) return false;
    const one = (P, Q) => {
      let best = { med: Infinity, bad: 1 };
      for (let s = -1.5; s <= 1.5001; s += 0.1) {
        const miss = P.map((a) => {
          const x2 = a + s;
          const i = lowerBound(Q, x2);
          return Math.min(i < Q.length ? Math.abs(Q[i] - x2) : 99, i > 0 ? Math.abs(Q[i - 1] - x2) : 99);
        }).sort((p, q4) => p - q4);
        const med = miss[miss.length >> 1];
        if (med < best.med) best = { med, bad: miss.filter((m) => m > 1.5).length / miss.length };
      }
      return best;
    };
    const x = one(A, B), y = one(B, A);
    return Math.max(x.med, y.med) < 0.4 && Math.max(x.bad, y.bad) < 0.1;
  }
  function translationsFrom(x, p) {
    return matchTranslations(translatedLines(x), timedLines(p));
  }
  function translatedLines(x) {
    const sh = x.shift || 0;
    return borrowedTr(splitTranslations(timedLines(x), true), x).filter((l) => l.tr).map((l) => sh ? { ...l, t: l.t + sh } : l);
  }
  function matchTranslations(X, lines) {
    if (X.length < 4) return null;
    const P = lines.filter((l) => norm(l.text));
    const trs = {};
    let n = 0;
    for (const l of P) {
      const m = X.find((y) => Math.abs(y.t - l.t) <= 2 && lineLike(y.text, l.text) >= 0.8);
      if (m) {
        if (m.tr) trs[norm(l.text)] = m.tr;
        n++;
      }
    }
    if (n < P.length * 0.6) return null;
    for (const l of P) {
      if (trs[norm(l.text)]) continue;
      const m = X.find((y) => Math.abs(y.t - l.t) <= 0.7 && lineLike(y.text, l.text) >= 0.6);
      if (m && m.tr) trs[norm(l.text)] = m.tr;
    }
    return trs;
  }

  // src/match.ts
  var VIDEO_TAIL = /\s+[-–—]\s+(?:official\b|(?:music|lyrics?)\s*video\b|video\s*(?:oficial|ufficiale|officiel)\b|(?:official\s*)?audio\b|lyrics?\b|visuali[sz]er\b).*$/i;
  function candidates(title, artist) {
    const list = [];
    const add = (t, a) => {
      t = cleanText(t);
      a = cleanText(a);
      if (!t) return;
      if (!list.some((c) => norm(c.t) === norm(t) && norm(c.a) === norm(a))) list.push({ t, a });
    };
    const a0 = cleanText(artist).replace(/\s*-\s*topic$/i, "").replace(/vevo$/i, "").trim();
    add(title, artist);
    const t1 = dashVersion(title).replace(NOISE, "").replace(/\s*\|.*$/, "").trim();
    add(t1, a0);
    const t2 = t1.replace(FEAT, "").replace(/\s+[-–]\s+.*(remaster|version|edit|mix|live).*$/i, "").trim();
    add(t2, a0);
    const firstArtist = a0.split(/\s*(?:,|&|\s+x\s+|\bfeat\.?|\bft\.?|\bfeaturing\b|\band\b)\s*/i)[0];
    add(t2, firstArtist);
    const t3 = t2.replace(VIDEO_TAIL, "").trim();
    add(t3, a0);
    const dash = t3.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    if (dash) {
      add(dash[2], dash[1]);
      add(dash[2].replace(FEAT, ""), dash[1].split(/\s*(?:,|&|feat\.?|ft\.?)\s*/i)[0]);
    }
    return list;
  }
  function scoreResult(r, c, duration) {
    if (!hasAny(r)) return -Infinity;
    const tq = core(c.t) || norm(c.t), tr2 = core(r.trackName) || norm(r.trackName);
    const named = !!c.a && inBrackets(c.t, r.trackName);
    let s;
    if (tq === tr2 || norm(c.t) === norm(r.trackName)) s = 60;
    else if (named) s = 54;
    else {
      const j = Math.max(jaccard(tq, tr2), jaccardCore(tq, tr2));
      if (j < 0.6) return -Infinity;
      s = 60 * j - 10;
    }
    if (norm(r.trackName) !== norm(c.t) && /\b(version|versi[oó]n|live|remix|mix|edit|acoustic|instrumental|karaoke|cover|translation|traduc|sped|slowed)\b/i.test(r.trackName || "") && !/\b(version|versi[oó]n|live|remix|mix|edit|acoustic|instrumental|karaoke|cover|sped|slowed)\b/i.test(c.t)) s -= 25;
    if (c.a) {
      const aq = norm(c.a), ar = norm(r.artistName);
      if (aq === ar) s += 35;
      else if (ar.includes(aq) || aq.includes(ar) || jaccard(aq, ar) >= 0.5) s += 20;
      else return -Infinity;
    }
    if (!named) s += [-12, -4, 0, 8][tagMatch(c.t, r.trackName) + 2];
    if (hasSynced(r)) s += 30;
    else if (r.instrumental) s += 5;
    if (hasWordTiming(r)) s += 1;
    const sung = named ? norm(r.trackName) : tq;
    if (!r.instrumental && sung.length >= 3) {
      const lt = lyricsText(r);
      if (lt.includes(sung)) s += 15;
      else if ([...tokens(sung)].every((w) => w.length < 3 || lt.includes(w))) s += 8;
      else s -= 10;
    }
    if (duration > 0 && r.duration) {
      const d = Math.abs(r.duration - duration);
      s += d <= 2 ? 15 - 2 * Math.floor(d) : d <= 5 ? 5 : d <= 15 ? -15 : -45;
    }
    if (overruns(r, duration)) s -= 60;
    return s;
  }
  function inBrackets(asked, trackName) {
    const want = norm(trackName);
    if (want.length < 2) return false;
    return [...String(asked || "").matchAll(/[\(\[]([^\(\)\[\]]+)[\)\]]/g)].some((m) => norm(m[1]) === want && !variantOf(`x (${m[1]})`) && !m[0].match(NOISE) && !m[0].match(FEAT));
  }
  var FROM_CREDIT = /(?:\s[-–—]\s+|[(\[]\s*)from\s+((?:["“'‘]|(?=[^)\]]*\b(?:series|soundtrack|motion picture|film|movie)\b))[^)\]]*)/i;
  var GUEST_IN_TITLE = /[(\[]\s*(?:feat\.?|ft\.?|featuring|with)\s+([^)\]]+)|\s(?:feat\.|ft\.|featuring)\s+([^()[\]]+)/gi;
  var guestsIn = (title) => [...title.matchAll(GUEST_IN_TITLE)].map((m) => m[1] || m[2]);
  function extraGuest(title, artist, trackName, artistName) {
    const from = FROM_CREDIT.exec(title);
    if (!from) return false;
    const artists = String(artist).split(/\s*(?:,|;|&|\/|•|\bfeat\.?|\bft\.?)\s*/i).map(norm).filter(Boolean);
    if (artists.length < 2) return false;
    const known = new Set(norm([artist, ...guestsIn(title), from[1], "music topic and x feat ft featuring with"].join(" ")).split(" "));
    return norm([artistName || "", ...guestsIn(String(trackName || ""))].join(" ")).split(" ").some((w) => !!w && !known.has(w));
  }
  function pick2(results, c, duration) {
    if (!Array.isArray(results)) return null;
    let best = null, bestScore = -Infinity;
    for (const r of results) {
      const s = scoreResult(r, c, duration);
      if (s > bestScore) {
        bestScore = s;
        best = r;
      }
    }
    return bestScore >= 60 ? best : null;
  }

  // src/unison.ts
  var UNISON_API = "https://unison.betterlyrics.org";
  var RECHECK_MS = 60 * 60 * 1e3;
  var TIMEOUT_MS = 6e3;
  var SYLLABLE_SHARE = 0.1;
  function seconds(s) {
    const t = (s || "").trim();
    if (!t) return null;
    const unit = t.match(/^(\d+(?:\.\d+)?)(ms|s|m|h)$/);
    if (unit) return Number(unit[1]) * { ms: 1e-3, s: 1, m: 60, h: 3600 }[unit[2]];
    const parts = t.split(":").map(Number);
    return parts.length <= 3 && parts.every(Number.isFinite) ? parts.reduce((a, x) => a * 60 + x, 0) : null;
  }
  var attr = (tag, name) => tag.match(new RegExp("\\s" + name + `=(?:"([^"]*)"|'([^']*)')`))?.slice(1).find((x) => x != null);
  var ENTITY = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  var decode = (s) => s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (m, d, h, n) => {
    if (d || h) {
      const c = parseInt(d || h, d ? 10 : 16);
      return c > 0 && c <= 1114111 ? String.fromCodePoint(c) : "";
    }
    return ENTITY[n.toLowerCase()] ?? m;
  });
  var lineKeyOf = (tag) => tag.match(/\s[\w-]+:key=["']([^"']+)["']/)?.[1];
  function parseTTML(src, lineOnly = false) {
    const at = src.search(/<body[\s>]/i);
    const out = [];
    const notPerson = /* @__PURE__ */ new Set();
    for (const tag of src.slice(0, Math.max(0, at)).match(/<ttm:agent\b[^>]*>/gi) || []) {
      const id = attr(tag, "xml:id"), type = (attr(tag, "type") || "").toLowerCase();
      if (id && (type === "group" || type === "other")) notPerson.add(id);
    }
    let line = null;
    let open = [];
    let spaceNext = false, bgOpen = false;
    const re = /<(\/?)([\w:.-]+)((?:"[^"]*"|'[^']*'|[^'">])*?)(\/?)>|([^<]+)/g;
    re.lastIndex = Math.max(0, at);
    for (let m; m = re.exec(src); ) {
      if (m[5] != null) {
        if (!line) continue;
        const top = open[open.length - 1];
        if (top && top.skip) continue;
        const text = decode(m[5]).replace(/\s+/g, " ");
        const last = line.pieces[line.pieces.length - 1];
        if (!text.trim()) {
          if (last && !/\s$/.test(last.text)) last.text += " ";
          continue;
        }
        if (spaceNext && last && !/\s$/.test(last.text)) last.text += " ";
        spaceNext = false;
        const inBg = !!top && top.bg;
        line.pieces.push({ t: top ? top.t : null, end: top ? top.end : null, text: inBg && bgOpen && !text.startsWith("(") ? "(" + text : text });
        if (inBg && bgOpen) {
          for (const s of open) if (s.roleBg) s.opened = !text.startsWith("(");
          bgOpen = false;
        }
        continue;
      }
      const closing = m[1] === "/", name = m[2].toLowerCase(), selfClosed = m[4] === "/";
      if (name === "p") {
        if (!closing) {
          const t = seconds(attr(m[0], "begin"));
          const said = attr(m[0], "ttm:agent");
          const agent = said && notPerson.has(said) && Number(said.slice(1)) < 1e3 ? "v1000" : said;
          const key = lineKeyOf(m[0]);
          line = t == null ? null : { t, end: seconds(attr(m[0], "end")), pieces: [], ...key ? { key } : {}, ...agent && /^v\d{1,4}$/.test(agent) ? { agent } : {} };
          open = [];
          spaceNext = false;
          bgOpen = false;
          if (selfClosed) line = null;
        } else if (line) {
          const text = cleanText(line.pieces.map((p) => p.text).join(""));
          const timed2 = line.pieces.filter((p) => p.t != null);
          const words4 = !lineOnly && timed2.length && !(line.pieces.length === 1 && /\s/.test(line.pieces[0].text.trim())) ? line.pieces.map((p) => ({ t: p.t, end: p.end, text: p.text })) : null;
          if (text) out.push({ t: line.t, end: line.end, text, words: words4, ...line.agent ? { agent: line.agent } : {}, ...line.key ? { key: line.key } : {} });
          line = null;
        }
        continue;
      }
      if (name !== "span" || !line) continue;
      if (closing) {
        const s = open.pop();
        if (s && s.roleBg) {
          if (s.opened) {
            const last = line.pieces[line.pieces.length - 1];
            if (last) last.text = last.text.replace(/(\s*)$/, ")$1");
          }
          spaceNext = true;
          bgOpen = false;
        }
        continue;
      }
      if (selfClosed) continue;
      const parent = open[open.length - 1];
      const role = attr(m[0], "ttm:role") || "";
      const roleBg = role === "x-bg";
      const span = {
        t: seconds(attr(m[0], "begin")) ?? (parent ? parent.t : null),
        end: seconds(attr(m[0], "end")) ?? (parent ? parent.end : null),
        bg: roleBg || !!(parent && parent.bg),
        skip: !!(parent && parent.skip) || !!role && !roleBg,
        // translations and romanisations
        roleBg,
        opened: false
      };
      if (roleBg && !span.skip) {
        spaceNext = true;
        bgOpen = true;
      }
      open.push(span);
    }
    return out.sort((a, b) => a.t - b.t);
  }
  function translationsInTTML(src, lines) {
    const at = src.search(/<body[\s>]/i), head = src.slice(0, Math.max(0, at));
    const textOf = new Map(lines.filter((l) => l.key).map((l) => [l.key, norm(l.text)]));
    const all = {};
    for (const [, tag, inner] of head.matchAll(/<translation(\s[^>]*[^>/])>([\s\S]*?)<\/translation>/gi)) {
      const lang = attr(tag, "xml:lang");
      if (!lang) continue;
      const t = {};
      for (const [, key, text] of inner.matchAll(/<text\s[^>]*?for=["']([^"']+)["'][^>]*>([\s\S]*?)<\/text>/gi)) {
        const line = textOf.get(key), tr2 = cleanText(decode(text.replace(/<[^>]*>/g, " ")));
        if (line && tr2 && !t[line]) t[line] = tr2;
      }
      if (Object.keys(t).length) all[lang] = { ...t, ...all[lang] };
    }
    return Object.keys(all).length ? all : null;
  }
  function readingsInTTML(src, lines) {
    if (!lines.some((l) => isEastern(l.text))) return null;
    const at = Math.max(0, src.search(/<body[\s>]/i)), head = src.slice(0, at);
    const out = {};
    const size = (s) => s.replace(/\s+/g, "").length;
    const plain3 = (s) => cleanText(decode(s.replace(/<[^>]*>/g, "")));
    const keep = (text, sent) => {
      const all = sent.map(([, latin]) => latin).join(""), k = readingKey(text);
      if (k && !out[k] && isEastern(text) && new RegExp("\\p{Script=Latin}", "u").test(all) && !isEastern(all)) out[k] = sent;
    };
    const byKey = new Map(lines.filter((l) => l.key).map((l) => [l.key, l]));
    for (const [, tag, inner] of head.matchAll(/<transliteration(\s[^>]*)?>([\s\S]*?)<\/transliteration>/gi)) {
      if (!/-Latn/i.test(attr(tag || "", "xml:lang") || "-Latn")) continue;
      for (const [, key, text] of inner.matchAll(/<text\s[^>]*?for=["']([^"']+)["'][^>]*>([\s\S]*?)<\/text>/gi)) {
        const line = byKey.get(key);
        if (!line) continue;
        const timed2 = [...text.matchAll(/<span\s[^>]*?begin=[^>]*>([^<]*)<\/span>(\s*)/gi)].map((m) => decode(m[1] + (m[2] ? " " : "")).replace(/\s+/g, " "));
        const words4 = line.words || [];
        if (timed2.length > 1 && timed2.length === words4.length) {
          let to = 0;
          keep(line.text, timed2.map((latin, i) => [to += size(words4[i].text), latin]));
        } else keep(line.text, [[size(line.text), plain3(text.replace(/<\/span>\s+/gi, "</span> "))]]);
      }
    }
    for (const [p] of src.slice(at).matchAll(/<p[\s>][\s\S]*?<\/p>/gi)) {
      const said = [...p.matchAll(/<span\s[^>]*?ttm:role=["']x-(roman|bg)["'][^>]*>/gi)];
      if (!said.some((m) => m[1].toLowerCase() === "roman")) continue;
      const line = parseTTML("<body>" + p + "</body>")[0];
      if (!line) continue;
      const bg = said.find((m) => m[1].toLowerCase() === "bg")?.index ?? Infinity, main = [], back = [];
      for (const m of said) if (m[1].toLowerCase() === "roman") (m.index > bg && /<span\b/i.test(p.slice(bg + 1, m.index)) && depthAt(p, bg, m.index) > 0 ? back : main).push(plain3(p.slice(m.index).match(/^<span[^>]*>([\s\S]*?)<\/span>/i)?.[1] || ""));
      const latin = [main[0], back[0] && "(" + back[0].replace(/^\(|\)$/g, "") + ")"].filter(Boolean).join(" ");
      if (main[0] || bg === Infinity) keep(line.text, [[size(line.text), latin]]);
    }
    return Object.keys(out).length ? out : null;
  }
  var depthAt = (s, from, to) => (s.slice(from, to).match(/<span\b[^>]*[^/]>/gi) || []).length - (s.slice(from, to).match(/<\/span>/gi) || []).length;
  var ms = (s) => s == null ? void 0 : Math.round(s * 1e3);
  function toLyricsfile(lines) {
    return JSON.stringify({
      version: "1.0",
      metadata: {},
      lines: lines.map((l) => ({
        text: l.text,
        start_ms: ms(l.t),
        end_ms: ms(l.end),
        ...l.agent ? { agent: l.agent } : {},
        ...l.words ? { words: l.words.map((w) => ({ text: w.text, start_ms: ms(w.t), end_ms: ms(w.end), ...w.syl ? { syl: w.syl.map(([at, t]) => [at, ms(t)]) } : {} })) } : {}
      }))
    });
  }
  function timingOf(lines) {
    let pieces = 0, joined = 0;
    for (const l of lines) (l.words || []).forEach((w, i, a) => {
      pieces++;
      if (i < a.length - 1 && !/\s$/.test(w.text) && !/^\s/.test(a[i + 1].text)) joined++;
    });
    return !pieces ? "line" : joined / pieces >= SYLLABLE_SHARE ? "syllable" : "word";
  }
  function recordOf(d) {
    if (!d || d.hidden || typeof d.lyrics !== "string" || !d.lyrics.trim() || Number(d.score) < 0) return null;
    const lineOnly = d.syncType === "linesync";
    const credit = {
      id: Number(d.id) || 0,
      video: String(d.videoId || ""),
      name: String(d.submitter && d.submitter.displayName || "").slice(0, 60),
      key: String(d.submitter && d.submitter.keyId || ""),
      confidence: String(d.confidence || "low"),
      timing: "plain"
    };
    const base = {
      id: "unison:" + credit.id,
      trackName: String(d.song || ""),
      artistName: String(d.artist || ""),
      albumName: d.album ? String(d.album) : void 0,
      duration: Number(d.duration) > 0 ? Number(d.duration) : void 0,
      instrumental: false,
      syncedLyrics: null,
      plainLyrics: null,
      lyricsfile: null,
      unison: credit
    };
    if (d.format === "plain") return { ...base, plainLyrics: d.lyrics };
    const lines = d.format === "ttml" ? parseTTML(d.lyrics, lineOnly) : parseLRC(d.lyrics).map((l) => lineOnly ? { ...l, words: null } : l);
    if (!lines.some((l) => l.text)) return null;
    credit.timing = timingOf(lines);
    const singers = new Set(lines.map((l) => l.agent).filter((a) => a && Number(a.slice(1)) < 1e3));
    credit.detailed = credit.timing === "syllable" || singers.size > 1 || /ttm:role=["']x-bg/.test(d.lyrics);
    const sentReads = d.format === "ttml" ? readingsInTTML(d.lyrics, lines) : null;
    return { ...base, lyricsfile: toLyricsfile(lines), hasWordSync: credit.timing !== "line", ...sentReads ? { sentReads } : {} };
  }
  var uni = (r) => !!r.unison && !r.unison.api;
  var api = (r) => !!r.unison && !!r.unison.api && !r.unison.lrcred && r.unison.amll == null;
  var red = (r) => !!r.unison && !!r.unison.lrcred;
  var amll = (r) => !!r.unison && r.unison.amll != null;
  var vetted = (r) => r.unison.confidence !== "low";
  var LYRICS_PRIORITY = [
    ["Unison: timed by word or syllable", (r) => uni(r) && hasWordTiming(r) && vetted(r)],
    ["Unison: few votes so far, but timed by syllable, or marking the singers or background vocals", (r) => uni(r) && hasWordTiming(r) && !!r.unison.detailed],
    ["Better Lyrics: timed by word or syllable", (r) => api(r) && hasWordTiming(r)],
    ["lrc.red: timed by word or syllable", (r) => red(r) && hasWordTiming(r)],
    // (Checked against NetEase's recording, not this video's, so below the sources that look for this one.)
    ["AMLL TTML DB: timed by word or syllable", (r) => amll(r) && hasWordTiming(r)],
    ["LRCLIB: timed by word", (r) => !r.unison && hasWordTiming(r) && !r.fit],
    ["Unison: timed by word or syllable, few votes so far", (r) => uni(r) && hasWordTiming(r)],
    ["Unison: timed by line", (r) => uni(r) && hasSynced(r) && vetted(r)],
    ["Better Lyrics: timed by line", (r) => api(r) && hasSynced(r)],
    ["lrc.red: timed by line", (r) => red(r) && hasSynced(r)],
    ["AMLL TTML DB: timed by line", (r) => amll(r) && hasSynced(r)],
    ["LRCLIB: timed by line", (r) => !r.unison && hasSynced(r) && !r.fit],
    ["Unison: timed by line, few votes so far", (r) => uni(r) && hasSynced(r)],
    ["LRCLIB: another version’s timing, fitted to this one", (r) => !r.unison && hasSynced(r)],
    ["LRCLIB: not timed, or instrumental", (r) => !r.unison && hasAny(r)],
    ["Unison: not timed", (r) => uni(r) && hasAny(r)]
  ];
  var FIRST_API = LYRICS_PRIORITY.findIndex(([name]) => name.startsWith("Better Lyrics"));
  var FIRST_LRCRED = LYRICS_PRIORITY.findIndex(([name]) => name.startsWith("lrc.red"));
  var FIRST_AMLL = LYRICS_PRIORITY.findIndex(([name]) => name.startsWith("AMLL"));
  var FIRST_LRCLIB = LYRICS_PRIORITY.findIndex(([name]) => name.startsWith("LRCLIB"));
  var placeOf = (r) => r ? LYRICS_PRIORITY.findIndex(([, fits2]) => fits2(r)) : -1;
  function rankOf(r) {
    const i = placeOf(r);
    return i < 0 ? Infinity : r.unison?.guest ? i + LYRICS_PRIORITY.length : i;
  }
  function markGuest(r, m) {
    return r && r.unison && extraGuest(m.title, m.artist, r.trackName, r.artistName) ? { ...r, unison: { ...r.unison, guest: true } } : r;
  }
  function sameText(a, b) {
    const words4 = (r) => {
      let text = String(r.syncedLyrics || r.plainLyrics || "").replace(/\[[^\]]*\]/g, " ");
      if (!text && r.lyricsfile) try {
        text = (parseLyricsfile(r.lyricsfile)?.lines || []).map((l) => l.text).join(" ");
      } catch {
      }
      return new Set(norm(text).split(" ").filter(Boolean));
    };
    const A = words4(a), B = words4(b);
    let n = 0;
    for (const w of A) if (B.has(w)) n++;
    return n > 0 && n / (A.size + B.size - n) >= 0.75;
  }
  function chooseLyrics(u, l, duration) {
    const usable = (r) => r && !(r.unison && overruns(r, duration)) ? r : null;
    const a = usable(u), b = usable(l);
    if (a && b && !a.unison?.guest !== !b.unison?.guest && sameText(a, b)) return placeOf(a) < placeOf(b) ? a : b;
    return rankOf(a) < rankOf(b) ? a : b;
  }
  var unisonPage = (c) => "song/" + encodeURIComponent(c.video) + (c.id ? "?variantId=" + c.id : "");
  var unisonCurator = (c) => "curator/" + encodeURIComponent(c.key);
  function nameToAsk(m) {
    const lead = cleanText(m.artist).replace(/\s*-\s*topic$/i, "").replace(/vevo$/i, "").trim().split(/\s*(?:,|&|\bfeat\.?|\bft\.?|\bfeaturing\b)\s*/i)[0];
    const all = candidates(m.title, m.artist).filter((c) => c.a);
    const given = norm(cleanText(m.artist).replace(/\s*-\s*topic$/i, "").replace(/vevo$/i, "").trim());
    return all.filter((c) => norm(c.a) === norm(lead)).pop() || all.filter((c) => norm(c.a) === given).pop() || all[0] || null;
  }
  function lengthKnown(media, signal, waitMs, now) {
    return new Promise((resolve) => {
      const t0 = now();
      const tick = () => {
        if (signal.aborted || media.duration > 0 || now() - t0 >= waitMs) {
          resolve();
          return;
        }
        setTimeout(tick, 50).unref?.();
      };
      tick();
    });
  }
  var Unison = class {
    store;
    fetchFn;
    now;
    base;
    durationWaitMs;
    pauseUntil = 0;
    keyOf(m) {
      return "unison3|" + (m.videoId || norm(m.artist) + "|" + norm(m.title));
    }
    /** Forgets what was saved for this song, so it's asked anew (the "Search again" button). */
    forget(m) {
      this.store.remove(this.keyOf(m));
    }
    constructor(store, o = {}) {
      this.store = store;
      this.fetchFn = o.fetch || ((url, init) => globalThis.fetch(url, init));
      this.now = o.now || (() => Date.now());
      this.base = o.base || UNISON_API;
      this.durationWaitMs = o.durationWaitMs ?? 2500;
    }
    /** Unison's lyrics for this song, or null. Never fails: without Unison, LRCLIB's answer stands. */
    async find(media, signal) {
      if (!media.title) return null;
      const m = { ...media }, key = this.keyOf(m);
      const saved = this.store.get(key);
      if (saved && saved.r) {
        if (this.now() - saved.at > RECHECK_MS) void this.look(m, media, key, saved, new AbortController().signal).catch(() => null);
        return saved.r;
      }
      return this.look(m, media, key, null, signal).catch(() => null);
    }
    async look(m, live2, key, saved, signal) {
      if (m.videoId) {
        const a2 = await this.get({ v: m.videoId }, saved && saved.by === "video" ? saved.etag : "", signal);
        const r2 = this.keep(a2, "video", key, saved, null);
        if (r2) return r2;
      }
      if (!(live2.duration > 0)) await lengthKnown(live2, signal, this.durationWaitMs, this.now);
      const duration = live2.duration > 0 ? Math.round(live2.duration) : 0;
      const c = duration ? nameToAsk(m) : null;
      if (!c) return saved ? saved.r : null;
      const a = await this.get({ song: c.t, artist: c.a, duration }, saved && saved.by === "name" ? saved.etag : "", signal);
      const r = this.keep(a, "name", key, saved, (x) => scoreResult(x, c, 0) >= 60 && variantOf(x.trackName) === variantOf(c.t));
      if (!r && saved) this.store.remove(key);
      return r;
    }
    keep(a, by, key, saved, ok) {
      if (!a) return null;
      if ("same" in a) {
        if (!saved) return null;
        this.store.set(key, { ...saved, at: this.now() });
        return saved.r;
      }
      const r = recordOf(a.data);
      if (!r || ok && !ok(r)) return null;
      this.store.set(key, { at: this.now(), etag: a.etag, by, r });
      return r;
    }
    async get(params, etag, signal) {
      if (this.now() < this.pauseUntil) throw new Error("Unison: waiting");
      const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
      const ctl = new AbortController(), stop = () => ctl.abort();
      signal.addEventListener("abort", stop, { once: true });
      const timer = setTimeout(stop, TIMEOUT_MS);
      try {
        const res = await this.fetchFn(`${this.base}/lyrics?${qs}`, { headers: etag ? { "If-None-Match": etag } : {}, signal: ctl.signal });
        if (res.status === 304) return { same: true };
        if (res.status === 404) return null;
        if (res.status === 429) {
          const wait = Number(res.headers.get("Retry-After"));
          this.pauseUntil = this.now() + (wait > 0 ? wait : 60) * 1e3;
        }
        if (!res.ok) throw new Error("Unison HTTP " + res.status);
        const body = await res.json();
        return body && body.success && body.data ? { data: body.data, etag: res.headers.get("ETag") || "" } : null;
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
      }
    }
  };

  // src/betterlyrics.ts
  var BETTER_LYRICS_API = "https://api.betterlyrics.org";
  var DAY_MS = 24 * 60 * 60 * 1e3;
  var KEEP_MS = 30 * DAY_MS;
  var MISS_MS = DAY_MS;
  var TIMEOUT_MS2 = 6e3;
  function apiRecordOf(ttml, media) {
    const lines = parseTTML(ttml);
    if (!lines.some((l) => l.text)) return null;
    const timing = timingOf(lines), sentTrs = translationsInTTML(ttml, lines), sentReads = readingsInTTML(ttml, lines);
    const credit = { id: 0, video: "", name: "", key: "", confidence: "high", timing, api: true };
    return {
      id: "betterlyrics:" + (media.videoId || norm(media.artist) + "|" + norm(media.title)),
      trackName: media.title,
      artistName: media.artist,
      albumName: media.album || void 0,
      duration: media.duration > 0 ? media.duration : void 0,
      instrumental: false,
      syncedLyrics: null,
      plainLyrics: null,
      lyricsfile: toLyricsfile(lines),
      hasWordSync: timing !== "line",
      unison: credit,
      ...sentTrs ? { sentTrs } : {},
      ...sentReads ? { sentReads } : {}
    };
  }
  var LOOK_VERSION = 3;
  var BetterLyricsApi = class {
    store;
    fetchFn;
    now;
    base;
    durationWaitMs;
    pauseUntil = 0;
    constructor(store, o = {}) {
      this.store = store;
      this.fetchFn = o.fetch || ((url, init) => globalThis.fetch(url, init));
      this.now = o.now || (() => Date.now());
      this.base = o.base || BETTER_LYRICS_API;
      this.durationWaitMs = o.durationWaitMs ?? 2500;
    }
    keyOf(m) {
      return "betterapi|" + (m.videoId || norm(m.artist) + "|" + norm(m.title));
    }
    /** Forgets what was saved for this song, so it's asked anew (the "Search again" button). */
    forget(m) {
      this.store.remove(this.keyOf(m));
    }
    /** Set by the host: how to ask, when something other than this page has to. */
    useFetch(fetch) {
      this.fetchFn = fetch;
    }
    /** Its lyrics for this song, or null. Never fails: without it, the other sources' answers stand. */
    async find(media, signal) {
      if (!media.title || !media.artist) return null;
      const m = { ...media }, key = this.keyOf(m);
      const saved = this.store.get(key);
      if (saved && (saved.r || saved.v === LOOK_VERSION) && this.now() - saved.at < (saved.r ? KEEP_MS : MISS_MS)) return saved.r;
      try {
        return await this.look(m, media, key, signal, saved);
      } catch {
        return saved ? saved.r : null;
      }
    }
    /** The translations sent with this song's lyrics. For lyrics saved before those were read it's asked once more,
     *  and only the translations are taken: the lyrics and their timing stay as they are. */
    async translations(media, signal) {
      const m = { ...media }, key = this.keyOf(m), saved = this.store.get(key);
      if (!saved || !saved.r) return null;
      if (saved.tr) return saved.r.sentTrs || null;
      try {
        const r = await this.answer(m, media, signal);
        if (r === void 0 || signal.aborted) return null;
        const sentTrs = r && r.sentTrs || void 0;
        this.store.set(key, { ...saved, r: { ...saved.r, ...sentTrs ? { sentTrs } : {} }, tr: true });
        return sentTrs || null;
      } catch {
        return null;
      }
    }
    /** The same, as far as they're saved. */
    savedTranslations(media) {
      return this.store.get(this.keyOf(media))?.r?.sentTrs || null;
    }
    /** The readings in Latin letters sent with this song's lyrics. For Chinese, Japanese and Korean lyrics saved before
     *  those were read it's asked once more, and only the readings are taken, as with the translations. */
    async readings(media, signal) {
      const m = { ...media }, key = this.keyOf(m), saved = this.store.get(key);
      if (!saved || !saved.r) return null;
      if (saved.rd || saved.r.sentReads || !isEastern(saved.r.lyricsfile)) return saved.r.sentReads || null;
      try {
        const r = await this.answer(m, media, signal);
        if (r === void 0 || signal.aborted) return null;
        const sentReads = r && r.sentReads || void 0, now = this.store.get(key) || saved;
        this.store.set(key, { ...now, r: { ...saved.r, ...now.r, ...sentReads ? { sentReads } : {} }, rd: true });
        return sentReads || null;
      } catch {
        return null;
      }
    }
    async look(m, live2, key, signal, saved) {
      const r = await this.answer(m, live2, signal);
      if (r === void 0) return saved ? saved.r : null;
      this.store.set(key, { at: this.now(), r, v: LOOK_VERSION, tr: true, rd: true });
      return r;
    }
    // (undefined: it couldn't be asked now.)
    async answer(m, live2, signal) {
      if (this.now() < this.pauseUntil) return void 0;
      if (!(live2.duration > 0)) await lengthKnown(live2, signal, this.durationWaitMs, this.now);
      const duration = live2.duration > 0 ? Math.round(live2.duration) : 0;
      const c = duration && !signal.aborted ? nameToAsk(m) : null;
      if (!c) return void 0;
      const params = { s: c.t, a: c.a, d: String(duration) };
      const more = () => !r && !signal.aborted && this.now() >= this.pauseUntil;
      let r = await this.ask(m.album ? { ...params, al: m.album } : params, m, duration, signal);
      if (more() && m.album) r = await this.ask(params, m, duration, signal);
      if (more() && norm(m.album) !== norm(c.t)) r = await this.ask({ ...params, al: c.t }, m, duration, signal);
      return r;
    }
    async ask(params, m, duration, signal) {
      const ctl = new AbortController(), stop = () => ctl.abort();
      signal.addEventListener("abort", stop, { once: true });
      const timer = setTimeout(stop, TIMEOUT_MS2);
      try {
        const res = await this.fetchFn(`${this.base}/getLyrics?${new URLSearchParams(params)}`, { signal: ctl.signal });
        if (res.status === 429) {
          const wait = Number(res.headers.get("Retry-After"));
          this.pauseUntil = this.now() + (wait > 0 ? wait : 60) * 1e3;
        }
        const missing = res.status === 401 || res.status === 403 || res.status === 404;
        if (!res.ok && !missing) throw new Error("Better Lyrics HTTP " + res.status);
        const body = missing ? null : await res.json();
        return body && typeof body.ttml === "string" ? apiRecordOf(body.ttml, { ...m, duration }) : null;
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
      }
    }
  };

  // src/lrcred.ts
  var LRC_RED = "https://lrc.red";
  var DAY_MS2 = 24 * 60 * 60 * 1e3;
  var KEEP_MS2 = 30 * DAY_MS2;
  var MISS_MS2 = DAY_MS2;
  var TIMEOUT_MS3 = 6e3;
  var MATCH_MIN = 90;
  var LENGTH_OFF_S = 3;
  var isIsrc = (s) => typeof s === "string" && /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(s);
  function pickHit(hits, media, duration) {
    const c = nameToAsk({ title: media.title, artist: media.artist, album: "", duration });
    if (!c || !(duration > 0)) return null;
    let best = null, bestScore = -Infinity, bestExtra = true;
    for (const h of hits) {
      if (!h || !isIsrc(h.isrc) || typeof h.title !== "string" || typeof h.artist !== "string") continue;
      const len = Number(h.duration);
      if (!(len > 0) || Math.abs(len - duration) > LENGTH_OFF_S) continue;
      const s = scoreResult({ trackName: h.title, artistName: h.artist, duration: len, plainLyrics: h.title }, c, duration) - Math.abs(len - duration);
      const extra = extraGuest(media.title, media.artist, h.title, h.artist);
      if (s >= MATCH_MIN && (extra === bestExtra ? s > bestScore : !extra)) {
        best = h;
        bestScore = s;
        bestExtra = extra;
      }
    }
    return best;
  }
  function lrcRedRecordOf(ttml, hit) {
    const lines = parseTTML(ttml);
    if (!lines.some((l) => l.text)) return null;
    const timing = timingOf(lines), sentTrs = translationsInTTML(ttml, lines), sentReads = readingsInTTML(ttml, lines);
    const credit = { id: 0, video: "", name: "", key: "", confidence: "high", timing, api: true, lrcred: hit.isrc };
    const len = Number(hit.duration);
    return {
      id: "lrcred:" + hit.isrc,
      trackName: typeof hit.title === "string" ? hit.title : void 0,
      artistName: typeof hit.artist === "string" ? hit.artist : void 0,
      albumName: typeof hit.album === "string" ? hit.album : void 0,
      duration: len > 0 ? Math.round(len * 100) / 100 : void 0,
      instrumental: false,
      syncedLyrics: null,
      plainLyrics: null,
      lyricsfile: toLyricsfile(lines),
      hasWordSync: timing !== "line",
      unison: credit,
      ...sentTrs ? { sentTrs } : {},
      ...sentReads ? { sentReads } : {}
    };
  }
  var LOOK_VERSION2 = 1;
  var LrcRed = class {
    store;
    fetchFn;
    now;
    base;
    durationWaitMs;
    pauseUntil = 0;
    constructor(store, o = {}) {
      this.store = store;
      this.fetchFn = o.fetch || ((url, init) => globalThis.fetch(url, init));
      this.now = o.now || (() => Date.now());
      this.base = o.base || LRC_RED;
      this.durationWaitMs = o.durationWaitMs ?? 2500;
    }
    keyOf(m) {
      return "lrcred|" + (m.videoId || norm(m.artist) + "|" + norm(m.title));
    }
    /** Forgets what was saved for this song, so it's asked anew (the "Search again" button). */
    forget(m) {
      this.store.remove(this.keyOf(m));
    }
    /** Set by the host: it asks, so it can name the app as lrc.red's terms ask. */
    useFetch(fetch) {
      this.fetchFn = fetch;
    }
    /** Its lyrics for this song, or null. Never fails: without it, the other sources' answers stand. */
    async find(media, signal) {
      return markGuest(await this.found(media, signal), media);
    }
    async found(media, signal) {
      if (!media.title || !media.artist) return null;
      const m = { ...media }, key = this.keyOf(m);
      const saved = this.store.get(key);
      const stale = !!saved && !!saved.r && saved.v !== LOOK_VERSION2 && extraGuest(media.title, media.artist, saved.r.trackName, saved.r.artistName);
      if (saved && !stale && this.now() - saved.at < (saved.r ? KEEP_MS2 : MISS_MS2)) return saved.r;
      try {
        if (this.now() < this.pauseUntil) return saved ? saved.r : null;
        if (!(media.duration > 0)) await lengthKnown(media, signal, this.durationWaitMs, this.now);
        const duration = media.duration > 0 ? media.duration : 0;
        const c = duration && !signal.aborted ? nameToAsk(m) : null;
        if (!c) return saved ? saved.r : null;
        const found = await this.ask(`/search.json?q=${encodeURIComponent(c.t + " " + c.a)}`, signal, "json");
        const hit = found && Array.isArray(found.hits) ? pickHit(found.hits, m, duration) : null;
        let r = null;
        if (hit && !signal.aborted) {
          const ttml = await this.ask(`/s/${hit.isrc}.ttml`, signal, "text");
          r = typeof ttml === "string" ? lrcRedRecordOf(ttml, hit) : null;
        }
        if (signal.aborted) return saved ? saved.r : null;
        this.store.set(key, { at: this.now(), r, v: LOOK_VERSION2, tr: true, rd: true });
        return r;
      } catch {
        return saved ? saved.r : null;
      }
    }
    /** The translations in this song's file. For lyrics saved before those were read the file is read once more,
     *  and only the translations are taken: the lyrics and their timing stay as they are. */
    async translations(media, signal) {
      const key = this.keyOf(media), saved = this.store.get(key), isrc = saved?.r?.unison?.lrcred;
      if (!saved || !saved.r) return null;
      if (saved.tr || !isIsrc(isrc)) return saved.r.sentTrs || null;
      if (this.now() < this.pauseUntil) return null;
      try {
        const ttml = await this.ask(`/s/${isrc}.ttml`, signal, "text");
        if (signal.aborted) return null;
        const sentTrs = typeof ttml === "string" && lrcRedRecordOf(ttml, { isrc })?.sentTrs || void 0;
        this.store.set(key, { ...saved, r: { ...saved.r, ...sentTrs ? { sentTrs } : {} }, tr: true });
        return sentTrs || null;
      } catch {
        return null;
      }
    }
    /** The readings in Latin letters sent with this song's lyrics. For Chinese, Japanese and Korean lyrics saved before
     *  those were read it's asked once more, and only the readings are taken, as with the translations. */
    async readings(media, signal) {
      const key = this.keyOf(media), saved = this.store.get(key), isrc = saved?.r?.unison?.lrcred;
      if (!saved || !saved.r) return null;
      if (saved.rd || saved.r.sentReads || !isIsrc(isrc) || !isEastern(saved.r.lyricsfile)) return saved.r.sentReads || null;
      if (this.now() < this.pauseUntil) return null;
      try {
        const ttml = await this.ask(`/s/${isrc}.ttml`, signal, "text");
        if (signal.aborted) return null;
        const sentReads = typeof ttml === "string" && lrcRedRecordOf(ttml, { isrc })?.sentReads || void 0, now = this.store.get(key) || saved;
        this.store.set(key, { ...now, r: { ...saved.r, ...now.r, ...sentReads ? { sentReads } : {} }, rd: true });
        return sentReads || null;
      } catch {
        return null;
      }
    }
    /** The translations again, as far as they're saved. */
    savedTranslations(media) {
      return this.store.get(this.keyOf(media))?.r?.sentTrs || null;
    }
    // The answer, or null when lrc.red hasn't got it. Throws when it couldn't be asked.
    async ask(path, signal, as) {
      const ctl = new AbortController(), stop = () => ctl.abort();
      signal.addEventListener("abort", stop, { once: true });
      const timer = setTimeout(stop, TIMEOUT_MS3);
      try {
        const res = await this.fetchFn(this.base + path, { signal: ctl.signal });
        if (res.status === 429) {
          const wait = Number(res.headers.get("Retry-After"));
          this.pauseUntil = this.now() + (wait > 0 ? wait : 60) * 1e3;
        }
        if (res.status === 404) return null;
        if (!res.ok) throw new Error("lrc.red HTTP " + res.status);
        return as === "json" ? await res.json() : await res.text();
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
      }
    }
  };

  // src/amll.ts
  var AMLL_DB = "https://raw.githubusercontent.com/amll-dev/amll-ttml-db/refs/heads/main/";
  var INDEX_PATH = "metadata/raw-lyrics-index.jsonl";
  var DAY_MS3 = 24 * 60 * 60 * 1e3;
  var REFRESH_MS = DAY_MS3;
  var RETRY_MS = 60 * 1e3;
  var KEEP_MS3 = 30 * DAY_MS3;
  var MISS_MS3 = DAY_MS3;
  var INDEX_TIMEOUT_MS = 2e4;
  var FILE_TIMEOUT_MS = 6e3;
  var MATCH_MIN2 = 90;
  var TRY_MAX = 2;
  var EARLY_SHARE = 0.6;
  var FOLDERS = [["ncm", "ncmMusicId", "ncm-lyrics"], ["am", "appleMusicId", "am-lyrics"], ["spotify", "spotifyId", "spotify-lyrics"], ["qq", "qqMusicId", "qq-lyrics"]];
  var ID = /^[A-Za-z0-9]{1,40}$/;
  var RAW_FILE = /^[A-Za-z0-9_-]{1,80}\.ttml$/;
  var isGithubLogin = (s) => typeof s === "string" && /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(s);
  var strings = (v) => (Array.isArray(v) ? v : [v]).filter((x) => typeof x === "string" && !!x.trim()).map((x) => x.trim().slice(0, 300));
  function readIndex(text) {
    const songs = /* @__PURE__ */ new Map();
    for (const row of text.split("\n")) {
      if (!row.trim()) continue;
      let j;
      try {
        j = JSON.parse(row);
      } catch {
        continue;
      }
      if (!j || !Array.isArray(j.metadata)) continue;
      const meta = /* @__PURE__ */ new Map();
      for (const kv of j.metadata) if (Array.isArray(kv) && typeof kv[0] === "string") meta.set(kv[0], strings(kv[1]));
      const names = meta.get("musicName") || [], artists = meta.get("artists") || [];
      if (!names.length || !artists.length) continue;
      const ids = {};
      for (const [p, key] of FOLDERS) {
        const id = (meta.get(key) || []).find((x) => ID.test(x));
        if (id) ids[p] = id;
      }
      const raw = typeof j.rawLyricFile === "string" && RAW_FILE.test(j.rawLyricFile) ? j.rawLyricFile : "";
      if (!raw && !Object.keys(ids).length) continue;
      const login = (meta.get("ttmlAuthorGithubLogin") || [])[0];
      const song = { names, artists, ids, raw, by: isGithubLogin(login) ? login : "", n: { artists: artists.map(norm).filter(Boolean) } };
      const same = FOLDERS.map(([p]) => ids[p] && p + ":" + ids[p]).find(Boolean) || "raw:" + raw;
      songs.delete(same);
      songs.set(same, song);
    }
    return [...songs.values()];
  }
  function filesOf(s) {
    const out = [];
    for (const [p, , folder] of FOLDERS) if (s.ids[p]) out.push(folder + "/" + s.ids[p] + ".ttml");
    if (s.raw) out.push("raw-lyrics/" + s.raw);
    return out;
  }
  function findSongs(list, c) {
    const aq = norm(c.a), version = variantOf(c.t);
    if (!aq) return [];
    const scored = [];
    list.forEach((s, i) => {
      const arts = s.n && s.n.artists || s.artists.map(norm);
      if (!arts.some((a) => a === aq || a.includes(aq) || aq.includes(a)) && !norm(s.artists.join(" ")).includes(aq)) return;
      let best = -Infinity;
      for (const name of s.names) {
        if (variantOf(name) !== version) continue;
        for (const artist of [...s.artists, s.artists.join(", ")]) {
          best = Math.max(best, scoreResult({ trackName: name, artistName: artist, plainLyrics: name }, c, 0));
        }
      }
      if (best >= MATCH_MIN2) scored.push([best, i, s]);
    });
    return scored.sort((a, b) => b[0] - a[0] || b[1] - a[1]).slice(0, TRY_MAX).map((x) => x[2]);
  }
  var lastEnd = (lines) => lines.reduce((m, l) => Math.max(m, l.end ?? l.t, ...(l.words || []).map((w) => w.end ?? w.t)), 0);
  function amllRecordOf(ttml, song, file) {
    const lines = parseTTML(ttml);
    if (!lines.some((l) => l.text)) return null;
    const timing = timingOf(lines), sentReads = readingsInTTML(ttml, lines);
    const credit = { id: 0, video: "", name: "", key: "", confidence: "high", timing, api: true, amll: song.by };
    return {
      id: "amll:" + file,
      trackName: song.names[0],
      artistName: song.artists.join(", "),
      instrumental: false,
      syncedLyrics: null,
      plainLyrics: null,
      lyricsfile: toLyricsfile(lines),
      hasWordSync: timing !== "line",
      unison: credit,
      ...sentReads ? { sentReads } : {}
    };
  }
  function fitsLength(ttml, duration) {
    const end = lastEnd(parseTTML(ttml, true));
    return duration > 0 && end > 0 && end <= duration + 2 && end >= duration * EARLY_SHARE;
  }
  var Amll = class {
    store;
    fetchFn;
    now;
    base;
    durationWaitMs;
    list = null;
    listAt = 0;
    failedAt = -Infinity;
    reading = null;
    pauseUntil = 0;
    open = /* @__PURE__ */ new Map();
    constructor(store, o = {}) {
      this.store = store;
      this.fetchFn = o.fetch || ((url, init) => globalThis.fetch(url, init));
      this.now = o.now || (() => Date.now());
      this.base = o.base || AMLL_DB;
      this.durationWaitMs = o.durationWaitMs ?? 2500;
    }
    keyOf(m) {
      return "amll|" + (m.videoId || norm(m.artist) + "|" + norm(m.title));
    }
    /** Forgets what was saved for this song, so it's looked for anew (the "Search again" button). */
    forget(m) {
      this.store.remove(this.keyOf(m));
    }
    /** Why this song's last answer was "none" without having looked properly: its length wasn't known yet
     *  ('length'), or the list or its file couldn't be read ('again'). Null: that answer stands. */
    unanswered(m) {
      return this.open.get(this.keyOf(m)) || null;
    }
    /** Starts reading the list of songs, so the first song needn't wait for it. */
    warm() {
      void this.songs().catch(() => null);
    }
    // The list (an older one while a newer is read), or null when it couldn't be read.
    songs() {
      const now = this.now();
      if (this.list && now - this.listAt < REFRESH_MS) return Promise.resolve(this.list);
      if (!this.reading && now - this.failedAt >= RETRY_MS && now >= this.pauseUntil) {
        this.reading = this.readList().then(
          (list) => {
            this.list = list;
            this.listAt = this.now();
          },
          () => {
            this.failedAt = this.now();
          }
        ).finally(() => {
          this.reading = null;
        });
      }
      if (this.list) return Promise.resolve(this.list);
      return this.reading ? this.reading.then(() => this.list) : Promise.resolve(null);
    }
    async readList() {
      const text = await this.get(INDEX_PATH, new AbortController().signal, INDEX_TIMEOUT_MS);
      if (text == null) throw new Error("AMLL: no list");
      const list = readIndex(text);
      if (!list.length) throw new Error("AMLL: empty list");
      return list;
    }
    /** Its lyrics for this song, or null. Never fails: without it, the other sources' answers stand. */
    async find(media, signal) {
      return markGuest(await this.found(media, signal), media);
    }
    async found(media, signal) {
      if (!media.title || !media.artist) return null;
      const m = { ...media }, key = this.keyOf(m);
      const saved = this.store.get(key);
      this.open.delete(key);
      if (saved && this.now() - saved.at < (saved.r ? KEEP_MS3 : MISS_MS3)) return saved.r;
      const notYet = (why) => {
        if (!saved || !saved.r) this.open.set(key, why);
        return saved ? saved.r : null;
      };
      try {
        const list = await this.songs();
        if (!list) return notYet("again");
        const c = nameToAsk(m);
        const found = c ? findSongs(list, c) : [];
        if (!found.length || signal.aborted) return saved ? saved.r : null;
        if (!(media.duration > 0)) await lengthKnown(media, signal, this.durationWaitMs, this.now);
        const duration = media.duration > 0 ? media.duration : 0;
        if (signal.aborted) return saved ? saved.r : null;
        if (!duration) return notYet("length");
        let r = null;
        for (const song of found) {
          for (const file of filesOf(song)) {
            if (signal.aborted) return saved ? saved.r : null;
            if (this.now() < this.pauseUntil) return notYet("again");
            const ttml = await this.get(file, signal, FILE_TIMEOUT_MS);
            if (ttml == null) continue;
            if (fitsLength(ttml, duration)) r = amllRecordOf(ttml, song, file);
            break;
          }
          if (r) break;
        }
        if (signal.aborted) return saved ? saved.r : null;
        this.store.set(key, { at: this.now(), r, rd: true });
        return r;
      } catch {
        return signal.aborted ? saved ? saved.r : null : notYet("again");
      }
    }
    /** The readings in Latin letters sent with this song's lyrics. For Chinese, Japanese and Korean lyrics saved before
     *  those were read it's asked once more, and only the readings are taken, as with the translations. */
    async readings(media, signal) {
      const key = this.keyOf(media), saved = this.store.get(key), r = saved?.r;
      if (!saved || !r) return null;
      if (saved.rd || r.sentReads || !isEastern(r.lyricsfile)) return r.sentReads || null;
      if (this.now() < this.pauseUntil) return null;
      try {
        const ttml = await this.get(String(r.id).replace(/^amll:/, ""), signal, FILE_TIMEOUT_MS);
        if (signal.aborted) return null;
        const sentReads = ttml && readingsInTTML(ttml, parseTTML(ttml)) || void 0;
        this.store.set(key, { ...saved, r: { ...r, ...sentReads ? { sentReads } : {} }, rd: true });
        return sentReads || null;
      } catch {
        return null;
      }
    }
    // The file's text, or null when there's no such file. Throws when it couldn't be read.
    async get(path, signal, timeoutMs) {
      const ctl = new AbortController(), stop = () => ctl.abort();
      signal.addEventListener("abort", stop, { once: true });
      const timer = setTimeout(stop, timeoutMs);
      try {
        const res = await this.fetchFn(this.base + path, { signal: ctl.signal });
        if (res.status === 429) {
          const wait = Number(res.headers.get("Retry-After"));
          this.pauseUntil = this.now() + (wait > 0 ? wait : 60) * 1e3;
        }
        if (res.status === 404) return null;
        if (!res.ok) throw new Error("AMLL HTTP " + res.status);
        return await res.text();
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
      }
    }
  };

  // src/owntiming.ts
  var TIMING_FIRST_LINE = "telnes timing 2";
  var OLD_FIRST_LINE = "telnes timing 1";
  var HOLD_MAX_S = 4;
  var STEP_S = 0.3;
  function linesOf(r) {
    let src = [];
    if (r.syncedLyrics) {
      src = r.syncedLyrics.split(/\r?\n/).filter((l) => !/^\s*\[[a-z#]+:[^\]]*\]\s*$/i.test(l)).map((l) => {
        const m = l.match(/^\s*\[(\d+):(\d+(?:[.:]\d+)?)\]/);
        const t = m ? Number(m[1]) * 60 + Number(m[2].replace(":", ".")) : null;
        return { text: l.replace(/^(\s*\[\d+:\d+(?:[.:]\d+)?\])+/, "").replace(/<\d+:\d+(?:[.:]\d+)?>/g, ""), t: Number.isFinite(t) ? t : null };
      });
    } else if (r.plainLyrics) src = r.plainLyrics.split(/\r?\n/).map((text) => ({ text, t: null }));
    else if (r.lyricsfile) {
      try {
        const lf = parseLyricsfile(r.lyricsfile);
        src = lf ? lf.lines.map((l) => ({ text: l.text, t: null })) : [];
      } catch {
        src = [];
      }
    }
    return src.map((l) => ({ text: l.text.replace(/\s+/g, " ").trim(), t: l.t })).filter((l) => l.text);
  }
  var textLines = (r) => linesOf(r).map((l) => l.text);
  var textLineTimes = (r) => linesOf(r).map((l) => l.t);
  var wordsOf = (line) => line.match(/\S+\s*/g) || [];
  function textCheck(lines) {
    let h = 2166136261;
    for (const ch of lines.join("\n").normalize("NFC")) {
      h ^= ch.codePointAt(0);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h.toString(16).padStart(8, "0");
  }
  var sec = (t) => (Math.round(t * 100) / 100).toFixed(2);
  var oneLine = (s) => s.replace(/[\r\n]+/g, " ").trim();
  var timed = (l) => !!l && l.some((w) => w.t != null);
  function formatTiming(f) {
    const out = [
      TIMING_FIRST_LINE,
      "song: " + oneLine(f.song),
      "artist: " + oneLine(f.artist),
      "length: " + sec(f.length),
      "text: lrclib " + f.lrclib,
      "check: " + f.check,
      ...f.made === "ai" ? ["made: ai"] : [],
      ...f.made === "ai" && f.hand && f.hand.length ? ["hand: " + [...new Set(f.hand)].sort((a, b) => a - b).map((i) => i + 1).join(" ")] : []
    ];
    f.lines.forEach((l, i) => out.push(`L${i + 1} ` + (timed(l) ? l.map((w) => w.t == null ? "~" : sec(w.t) + (w.end != null ? "-" + sec(w.end) : "")).join(" ") : "-")));
    f.lines.forEach((l, i) => {
      const s = (l || []).flatMap((w, j) => w.t != null && w.syl && w.syl.length ? [`${j + 1}:${w.syl.map(([at, t]) => at + "=" + sec(t)).join(",")}`] : []);
      if (s.length) out.push(`S${i + 1} ` + s.join(" "));
    });
    return out.join("\n") + "\n";
  }
  var withoutSyllables = (file) => file.replace(/^S\d+ .*(?:\r?\n|$)/gm, "");
  var num = (s) => /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
  function parseTiming(text) {
    const rows = String(text || "").split(/\r?\n/).map((r) => r.trim()).filter(Boolean);
    const old = rows[0] === OLD_FIRST_LINE;
    if (rows[0] !== TIMING_FIRST_LINE && !old) return null;
    const head = {};
    const lines = [], syls = [];
    for (const row of rows.slice(1)) {
      const s = row.match(/^S(\d+)\s+(.*)$/);
      if (s) {
        syls.push([Number(s[1]) - 1, s[2]]);
        continue;
      }
      const m = row.match(/^L(\d+)\s+(.*)$/);
      if (!m) {
        const h = row.match(/^(\w+):\s*(.*)$/);
        if (h) head[h[1]] = h[2];
        continue;
      }
      if (Number(m[1]) !== lines.length + 1) return null;
      if (m[2] === "-") {
        lines.push(null);
        continue;
      }
      let words4;
      if (old) {
        const [a, b] = m[2].split("|");
        const starts = a.trim().split(/\s+/).map(num);
        const end = b != null && b.trim() ? num(b.trim()) : null;
        if (end != null && !Number.isFinite(end)) return null;
        words4 = starts.map((t, j) => ({ t, end: j + 1 < starts.length ? starts[j + 1] : end }));
      } else {
        words4 = m[2].split(/\s+/).map((p) => {
          if (p === "~") return { t: null, end: null };
          const [a, b] = p.split("-");
          return { t: num(a), end: b != null ? num(b) : null };
        });
      }
      if (!words4.length || words4.some((w) => w.t != null && !Number.isFinite(w.t) || w.end != null && !(Number.isFinite(w.end) && w.t != null && w.end > w.t))) return null;
      lines.push(words4);
    }
    for (const [i, row] of syls) for (const part of row.split(/\s+/)) {
      const m = part.match(/^(\d+):((?:\d+=\d+(?:\.\d+)?)(?:,\d+=\d+(?:\.\d+)?)*)$/), w = m ? lines[i]?.[Number(m[1]) - 1] : null;
      if (!m || !w || w.t == null) continue;
      const syl = m[2].split(",").map((p) => {
        const [at, t] = p.split("=");
        return [Number(at), Number(t)];
      });
      if (syl.every(([at, t], k) => at > (k ? syl[k - 1][0] : 0) && t > (k ? syl[k - 1][1] : w.t))) w.syl = syl;
    }
    const id = Number((head.text || "").match(/^lrclib (\d{1,12})$/)?.[1]);
    if (!(id > 0) || !/^[0-9a-f]{8}$/.test(head.check || "") || !lines.length) return null;
    const hand = head.made === "ai" && head.hand ? head.hand.split(/\s+/).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= lines.length).map((n) => n - 1) : [];
    return { song: head.song || "", artist: head.artist || "", length: Number(head.length) || 0, lrclib: id, check: head.check, ...head.made === "ai" ? { made: "ai" } : {}, ...hand.length ? { hand } : {}, lines };
  }
  function fillLine(ws, lineStart, nextStart) {
    const known = ws.map((w, j) => w.t != null ? j : -1).filter((j) => j >= 0);
    if (!known.length) return null;
    const t = ws.map((w) => w.t == null ? NaN : w.t);
    const k0 = known[0];
    if (k0 > 0) {
      const from = lineStart != null && lineStart < t[k0] - 0.05 * k0 ? lineStart : t[k0] - STEP_S * k0;
      for (let j = 0; j < k0; j++) t[j] = Math.max(0, from + (t[k0] - from) * j / k0);
    }
    for (let a = 0; a < known.length - 1; a++) {
      const i = known[a], k = known[a + 1];
      for (let j = i + 1; j < k; j++) t[j] = t[i] + (t[k] - t[i]) * (j - i) / (k - i);
    }
    const kl = known[known.length - 1], n = ws.length;
    const lastEnd2 = ws[n - 1].end;
    const limit = Math.min(nextStart != null ? nextStart : Infinity, t[kl] + HOLD_MAX_S);
    if (kl < n - 1) {
      const to = lastEnd2 != null && lastEnd2 > t[kl] ? lastEnd2 : Number.isFinite(limit) && limit > t[kl] + 0.2 * (n - kl) ? limit : t[kl] + STEP_S * (n - kl);
      for (let j = kl + 1; j < n; j++) t[j] = t[kl] + (to - t[kl]) * (j - kl) / (n - kl);
    }
    return t.map((s, j) => {
      const mark = ws[j].end;
      let next = Number.isFinite(limit) ? limit : s + HOLD_MAX_S;
      for (let k = j + 1; k < n; k++) if (t[k] > s) {
        next = t[k];
        break;
      }
      const end = mark != null && mark > s ? mark : next;
      return { t: s, end: Math.max(end, s + 0.1) };
    });
  }
  function applyTiming(r, f) {
    const text = textLines(r), times = textLineTimes(r);
    if (text.length !== f.lines.length) return null;
    const sameText2 = textCheck(text) === f.check;
    if (!sameText2 && text.some((l, i) => f.lines[i] && wordsOf(l).length !== f.lines[i].length)) return null;
    const startOf = (i) => {
      const l = f.lines[i];
      const w = l && l.find((x) => x.t != null);
      return w ? w.t : times[i];
    };
    const nextOf = (i) => {
      for (let k = i + 1; k < text.length; k++) {
        const s = startOf(k);
        if (s != null) return s;
      }
      return null;
    };
    const out = [];
    let anyWords = false;
    const guess = text.map((_, i) => startOf(i) ?? null);
    for (let a = 0; a < text.length; a++) {
      if (guess[a] != null) continue;
      let b = a;
      while (b + 1 < text.length && guess[b + 1] == null) b++;
      const n = b - a + 1, prevLine = a > 0 ? f.lines[a - 1] : null;
      const prevEnd = prevLine ? prevLine.reduce((m, w) => Math.max(m, w.end ?? w.t ?? -1), -1) : -1;
      const next = b + 1 < text.length ? guess[b + 1] : null;
      let from = a > 0 ? Math.max(guess[a - 1] + 0.5, prevEnd) : next != null ? Math.max(0, next - 2 * n) : 0;
      const to = next != null ? next : from + 2 * n;
      if (from > to) from = to;
      for (let i = a; i <= b; i++) guess[i] = Math.round((from + (to - from) * (i - a) / n) * 100) / 100;
      a = b;
    }
    text.forEach((l, i) => {
      const lt = f.lines[i], ws = wordsOf(l);
      const filled = timed(lt) && lt.length === ws.length ? fillLine(lt, times[i], nextOf(i)) : null;
      if (!filled) {
        const t = times[i] ?? guess[i];
        if (t != null) out.push({ t, text: l, words: null });
        return;
      }
      anyWords = true;
      const words4 = ws.map((w, j) => ({ t: filled[j].t, end: filled[j].end, text: w, ...sameText2 && lt[j].syl ? { syl: lt[j].syl } : {} }));
      words4[words4.length - 1].text = words4[words4.length - 1].text.trimEnd();
      out.push({ t: words4[0].t, end: words4[words4.length - 1].end, text: l, words: words4 });
    });
    if (!anyWords) return null;
    out.sort((a, b) => a.t - b.t);
    return {
      id: "mine:" + f.lrclib,
      trackName: r.trackName,
      artistName: r.artistName,
      albumName: r.albumName,
      duration: r.duration,
      instrumental: false,
      syncedLyrics: null,
      plainLyrics: null,
      lyricsfile: toLyricsfile(out),
      hasWordSync: true,
      mine: f.lrclib
    };
  }

  // src/telnesde.ts
  var TELNES_DE = "https://telnes.de";
  var READ_KEY = "5ykdNBnFk2jttPqpBfqD5WoDJ-GGN76w";
  var TIMEOUT_MS4 = 1e4;
  async function sharedTiming(fetchFn, base, signal) {
    const id = Number(base.id);
    if (!(id > 0)) return "none";
    const ctl = new AbortController();
    const stop = () => ctl.abort();
    const t = setTimeout(stop, TIMEOUT_MS4);
    if (signal) signal.addEventListener("abort", stop, { once: true });
    let text;
    try {
      const res = await fetchFn(`${TELNES_DE}/api/timing/${id}`, { headers: { "X-Telnes-Key": READ_KEY }, signal: ctl.signal });
      if (res.status === 404) return "none";
      if (!res.ok) return "failed";
      text = await res.text();
    } catch {
      return "failed";
    } finally {
      clearTimeout(t);
      if (signal) signal.removeEventListener("abort", stop);
    }
    return checkShared(base, text);
  }
  async function sharedUpload(fetchFn, title, artist, signal) {
    const want = candidates(title, artist).map((c) => norm(c.t));
    const q4 = want.filter(Boolean).sort((a, b) => a.length - b.length)[0];
    if (!q4) return null;
    const ctl = new AbortController();
    const stop = () => ctl.abort();
    const t = setTimeout(stop, TIMEOUT_MS4);
    if (signal) signal.addEventListener("abort", stop, { once: true });
    try {
      const res = await fetchFn(`${TELNES_DE}/api/search?q=${encodeURIComponent(q4)}`, { signal: ctl.signal });
      const list = res.ok ? await res.json() : null;
      if (!Array.isArray(list)) return "failed";
      const hit = list.find((x) => x && x.timed === true && Number(x.lrclib) > 0 && sameSong(title, artist, String(x.title || ""), String(x.artists || "")));
      return hit ? Number(hit.lrclib) : null;
    } catch {
      return "failed";
    } finally {
      clearTimeout(t);
      if (signal) signal.removeEventListener("abort", stop);
    }
  }
  var plain2 = (s) => norm(s).replace(/đ|dj/g, "d");
  var artistsOf = (s) => s.split(/\s*(?:,|;|&|\/|•|\s+x\s+|\bfeat\.?|\bft\.?|\bfeaturing\b|\band\b)\s*/i).map((a) => plain2(a.replace(/\s*-\s*topic$/i, ""))).filter(Boolean);
  var OTHER_VERSION = /\b(remix|live|acoustic|instrumental|karaoke|cover|sped|slowed|nightcore|extended)\b/g;
  var versionOf = (s) => [...new Set(norm(s).match(OTHER_VERSION) || [])].sort().join(" ");
  function sameSong(title, artist, title2, artist2) {
    if (versionOf(title) !== versionOf(title2)) return false;
    const mine = candidates(title, artist), theirs = candidates(title2, artist2);
    const names = (list) => new Set(list.map((c) => plain2(c.t)).filter(Boolean));
    const people = (list) => new Set(list.flatMap((c) => artistsOf(c.a)));
    const a = names(mine), b = names(theirs), p = people(mine), q4 = people(theirs);
    return [...a].some((x) => b.has(x)) && [...p].some((x) => q4.has(x));
  }
  function readSpeakers(song) {
    if (!song || typeof song !== "object") return null;
    const s = song;
    const lrclib = Number(s.lrclib);
    if (!(lrclib > 0) || !Array.isArray(s.speakers)) return null;
    const list = s.speakers.filter((x) => !!x && typeof x === "object" && Number.isInteger(x.line) && x.line >= 0 && typeof x.who === "string").map((x) => ({ line: x.line, who: x.who.slice(0, 40) }));
    return { lrclib, list };
  }
  async function siteSong(fetchFn, key, lrclib, signal) {
    const ask = async (q4) => {
      const ctl = new AbortController();
      const stop = () => ctl.abort();
      const t = setTimeout(stop, TIMEOUT_MS4);
      if (signal) signal.addEventListener("abort", stop, { once: true });
      try {
        const res = await fetchFn(`${TELNES_DE}/api/song?${q4}`, { headers: { "X-Telnes-Key": READ_KEY }, signal: ctl.signal });
        return res.ok ? await res.json() : res.status === 404 ? null : "failed";
      } catch {
        return "failed";
      } finally {
        clearTimeout(t);
        if (signal) signal.removeEventListener("abort", stop);
      }
    };
    let song = await ask("key=" + encodeURIComponent(key));
    if (song === "failed") return song;
    if (!readReview(song) && lrclib > 0) {
      const other = await ask("lrclib=" + lrclib);
      if (other && (other !== "failed" || !song)) song = other;
    }
    return song;
  }
  var SHIFT_ENTRY = /^(?:\d{1,12}|(?:lrcred|betterlyrics|unison|amll):[\p{L}\p{N}\p{M}_.| -]{1,160})$/u;
  var SHIFT_MAX_MS = 3e4;
  function readShift(song) {
    if (!song || typeof song !== "object") return null;
    const x = song.shift;
    if (!x || typeof x !== "object" || typeof x.entry !== "string" || !SHIFT_ENTRY.test(x.entry)) return null;
    const ms3 = Number(x.ms);
    if (!Number.isInteger(ms3) || ms3 === 0 || Math.abs(ms3) > SHIFT_MAX_MS) return null;
    return { entry: x.entry, ms: ms3 };
  }
  function readReview(song) {
    if (!song || typeof song !== "object") return null;
    const s = song;
    const r = s.review;
    if (!r || typeof r !== "object" || typeof s.source !== "string" || !s.source) return null;
    const score2 = r.score == null ? 0 : Number(r.score);
    if (!Number.isInteger(score2) || score2 < 0 || score2 > 10) return null;
    const notes = (Array.isArray(r.notes) ? r.notes : []).filter((x) => typeof x === "string" && !!x.trim()).slice(0, 20);
    return { source: s.source, score: score2, notes, explicit: typeof r.explicit === "boolean" ? r.explicit : null };
  }
  function checkShared(base, text) {
    const f = parseTiming(text);
    if (!f) return "failed";
    const lines = textLines(base);
    if (f.lrclib !== Number(base.id) || f.check !== textCheck(lines) || f.lines.length !== lines.length) return "mismatch";
    return { f };
  }

  // src/units.ts
  var HAN_KANA = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
  var WORDS_JOINED = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
  var JOINS_BEFORE = /[ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶㇰ-ㇿーｰ\p{M}]/u;
  var OPENS = /[\p{Ps}\p{Pi}]/u;
  var SPOKEN = /[\p{L}\p{N}]/u;
  var unspaced = (text) => HAN_KANA.test(text) || WORDS_JOINED.test(text);
  var HEARABLE = /[\p{L}\p{M}]/u;
  var segmenters = /* @__PURE__ */ new Map();
  function wordsIn(run) {
    const lang = new RegExp("\\p{Script=Lao}", "u").test(run) ? "lo" : new RegExp("\\p{Script=Khmer}", "u").test(run) ? "km" : new RegExp("\\p{Script=Myanmar}", "u").test(run) ? "my" : "th";
    if (!segmenters.has(lang)) {
      try {
        segmenters.set(lang, new Intl.Segmenter(lang, { granularity: "word" }));
      } catch {
        segmenters.set(lang, null);
      }
    }
    const s = segmenters.get(lang);
    return s ? [...s.segment(run)].map((x) => x.segment) : [run];
  }
  function unitsOf(word) {
    if (!unspaced(word)) return [word];
    const parts = [];
    let joined = "";
    const flush = () => {
      if (joined) for (const text of wordsIn(joined)) parts.push({ text, kind: "one" });
      joined = "";
    };
    for (const c of word) {
      const last = parts[parts.length - 1];
      if (WORDS_JOINED.test(c) || joined && new RegExp("\\p{M}", "u").test(c)) {
        joined += c;
        continue;
      }
      flush();
      if (last && last.kind !== "sign" && JOINS_BEFORE.test(c)) {
        last.text += c;
        continue;
      }
      if (HAN_KANA.test(c)) parts.push({ text: c, kind: "one" });
      else if (SPOKEN.test(c) || last && last.kind === "run" && /['’\-]/.test(c)) {
        if (last && last.kind === "run") last.text += c;
        else parts.push({ text: c, kind: "run" });
      } else parts.push({ text: c, kind: "sign" });
    }
    flush();
    const out = [];
    let before = "";
    parts.forEach((p, i) => {
      if (p.kind !== "sign") {
        out.push(before + p.text);
        before = "";
        return;
      }
      if (parts.slice(i + 1).some((x) => x.kind !== "sign") && (!out.length || before || OPENS.test(p.text))) before += p.text;
      else if (out.length) out[out.length - 1] += p.text;
      else before += p.text;
    });
    if (before) {
      if (out.length) out[out.length - 1] += before;
      else out.push(before);
    }
    return out;
  }
  function unitStarts(units) {
    let at = 0;
    return units.map((u) => {
      const from = at;
      at += u.length;
      return from;
    });
  }

  // src/syllable.ts
  var WORD_MIN_S = 0.5;
  var PIECE_MIN_S = 0.1;
  var SAME_START_S = 0.021;
  var VOWEL = /[aeiouyàáâãäåæăèéêëěìíîïòóôõöőøœùúûüůűýÿąęįıūēāīō]/;
  var VOWEL_SC = /[aeiouáéíóúàèìòùâêîôûȁȅȉȍȕāēīōū]/;
  var LETTER2 = new RegExp("\\p{L}", "u");
  var HANGUL2 = /[가-힣]/;
  var PAIR = /^(?:[bcdfgkptvgh][lr]|[cspt]h|wh|qu|tw)$/;
  var PAIR_SC = /^(?:[bcčćdđfghkpstvzžš][lrvj]|[sšzž][bcčdgkmnpt]|lj|nj|dž|mn)$/;
  var SILENT_INSIDE = /e(?=(?:things?|times?|one|body|where|how|ly|ness|ment|less|ful)$)/;
  function syllableStarts(w, lang = "") {
    const s = w.toLowerCase(), n = s.length;
    if (n !== w.length) return [];
    if (HANGUL2.test(s)) return [...s].flatMap((c, i) => i > 0 && HANGUL2.test(c) && LETTER2.test(s.slice(0, i)) ? [i] : []);
    const slavic = lang === "sc", vowel = slavic ? VOWEL_SC : VOWEL;
    const isV = (i) => vowel.test(s[i]) && !(s[i] === "y" && LETTER2.test(s[i + 1] || "") && VOWEL.test(s[i + 1])) && !(s[i] === "u" && s[i - 1] === "q");
    let last = n;
    while (last > 0 && !LETTER2.test(s[last - 1])) last--;
    const core2 = s.slice(0, last), silent = /* @__PURE__ */ new Set();
    if (lang === "en") {
      const m = core2.match(/[^aeiouyl](?:e|es|ed)$/);
      if (m && !/(?:[td]ed|(?:s|z|x|ch|sh|c|g)es)$/.test(core2)) silent.add(m.index + 1);
      if (/[aeiouy]l(?:e|es|ed)$/.test(core2)) silent.add(core2.lastIndexOf("e"));
      const inside = core2.match(SILENT_INSIDE);
      if (inside && inside.index > 1 && !isV(inside.index - 1)) silent.add(inside.index);
    } else if (lang === "fr") {
      const m = core2.match(/[^aeiouyàâäéèêëîïôœùûü](?:e|es|ent)$/);
      if (m) silent.add(m.index + 1);
    }
    const hearts = [];
    for (let i = 0; i < last; i++) {
      if (silent.has(i)) continue;
      if (isV(i)) {
        const p = hearts[hearts.length - 1];
        if (!slavic && p && p.to === i - 1) p.to = i;
        else hearts.push({ from: i, to: i });
      } else if (slavic && s[i] === "r" && LETTER2.test(s[i + 1] || "") && !isV(i + 1) && s[i + 1] !== "j" && (i === 0 || LETTER2.test(s[i - 1]) && !isV(i - 1))) hearts.push({ from: i, to: i });
    }
    const pair = slavic ? PAIR_SC : PAIR, out = [];
    for (let k = 1; k < hearts.length; k++) {
      const a = hearts[k - 1].to + 1, b = hearts[k].from;
      for (let i = a; i < b; i++) if (!LETTER2.test(s[i]) && !/['’]/.test(s[i])) return [];
      let cut = b > a ? b - 1 : b;
      if (cut - 1 >= a && pair.test(s.slice(cut - 1, cut + 1))) cut--;
      if (slavic && cut - 1 >= a && /^[sšzž][ptk][rlvj]$/.test(s.slice(cut - 1, cut + 2))) cut--;
      if (/['’]/.test(s[cut])) cut++;
      out.push(cut);
    }
    return out;
  }
  function syllablesHeard(word, t, end, letters, lang) {
    if (!Array.isArray(letters) || end == null || end - t < WORD_MIN_S) return void 0;
    const text = word.trim(), latin = toLatin(text).normalize("NFC");
    if (letters.length !== latin.length) return void 0;
    const first = letters.find((x) => x != null);
    if (first == null || Math.abs(first - t) > SAME_START_S) return void 0;
    const cuts = syllableStarts(latin, lang);
    if (!cuts.length) return void 0;
    const out = [];
    for (const c of cuts) {
      const at = letters[c];
      if (at == null) return void 0;
      let i = c;
      if (hasOtherLetters(text) || latin !== text) {
        i = 1;
        while (i < text.length && toLatin(text.slice(0, i)).normalize("NFC").length < c) i++;
        if (toLatin(text.slice(0, i)).normalize("NFC") !== latin.slice(0, c)) return void 0;
      }
      out.push([i, at]);
    }
    return fits(text, t, end, out) ? out : void 0;
  }
  function fits(text, t, end, syl) {
    let at = 0, before = t;
    for (const [i, x] of syl) {
      if (!Number.isInteger(i) || i <= at || i >= text.length || !Number.isFinite(x) || x - before < PIECE_MIN_S - 1e-6) return false;
      at = i;
      before = x;
    }
    return end - before >= PIECE_MIN_S - 1e-6;
  }
  function inSyllables(ws, onlyUnspaced = false) {
    if (!ws.some((w) => w.syl)) return ws;
    return ws.flatMap((w) => {
      if (onlyUnspaced && !unspaced(w.text)) return [w];
      const text = w.text.trim(), lead = w.text.length - w.text.trimStart().length;
      if (!w.syl || !w.syl.length || w.end == null || !fits(text, w.t, w.end, w.syl)) return [w];
      const { syl, ...whole } = w, from = [0, ...syl.map(([i]) => lead + i)], ts = [w.t, ...syl.map(([, x]) => x)];
      return from.map((a, k) => ({ ...whole, text: w.text.slice(a, from[k + 1]), t: ts[k], end: k + 1 < ts.length ? ts[k + 1] : w.end }));
    });
  }

  // src/cache.ts
  var MemoryStorage = class {
    m = /* @__PURE__ */ new Map();
    get length() {
      return this.m.size;
    }
    key(i) {
      return [...this.m.keys()][i] ?? null;
    }
    getItem(k) {
      return this.m.has(k) ? this.m.get(k) : null;
    }
    setItem(k, v) {
      this.m.set(k, String(v));
    }
    removeItem(k) {
      this.m.delete(k);
    }
  };
  var CACHE_PREFIX = "yl1:";
  var KEEP_SONGS = 300;
  var SONG_DATA = /^(ai):/;
  var KEPT = /^([a-z0-9]+:|pick\|)/;
  var Store = class {
    storage;
    constructor(storage) {
      this.storage = storage || defaultStorage();
    }
    get(k) {
      try {
        const v = this.storage.getItem(CACHE_PREFIX + k);
        return v ? JSON.parse(v) : null;
      } catch {
        return null;
      }
    }
    set(k, v) {
      try {
        this.storage.setItem(CACHE_PREFIX + k, JSON.stringify(v));
      } catch {
        try {
          this.prune(0.6);
          this.storage.setItem(CACHE_PREFIX + k, JSON.stringify(v));
        } catch {
        }
      }
    }
    remove(k) {
      try {
        this.storage.removeItem(CACHE_PREFIX + k);
      } catch {
      }
    }
    keys() {
      const out = [];
      for (let i = 0; i < this.storage.length; i++) {
        const k = this.storage.key(i);
        if (k != null) out.push(k);
      }
      return out;
    }
    /** Forget all but the most recently played songs (fraction: keep that share instead). */
    prune(fraction = 0) {
      const songs = [], extra = [];
      for (const k of this.keys()) {
        if (!k.startsWith(CACHE_PREFIX)) continue;
        const rest = k.slice(CACHE_PREFIX.length);
        if (SONG_DATA.test(rest)) {
          extra.push(k);
          continue;
        }
        if (KEPT.test(rest)) continue;
        let at = 0;
        try {
          at = JSON.parse(this.storage.getItem(k) || "null").at || 0;
        } catch {
        }
        songs.push([at, k]);
      }
      songs.sort((a, b) => a[0] - b[0]);
      const keep = fraction ? Math.floor(songs.length * fraction) : KEEP_SONGS;
      const drop = songs.slice(0, Math.max(0, songs.length - keep));
      drop.forEach(([, k]) => this.storage.removeItem(k));
      if (extra.length > keep * 3) extra.slice(0, extra.length - keep * 3).forEach((k) => this.storage.removeItem(k));
      return drop.length;
    }
  };
  function defaultStorage() {
    try {
      const ls = globalThis.localStorage;
      if (ls) {
        const k = CACHE_PREFIX + "__probe";
        ls.setItem(k, "1");
        ls.removeItem(k);
        return ls;
      }
    } catch {
    }
    return new MemoryStorage();
  }

  // src/gemini.ts
  var AI_MODELS = ["gemini-flash-lite-latest", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-flash-latest"];
  var AI_BIG_MODELS = ["gemini-3.6-flash", "gemini-flash-latest", "gemini-pro-latest"];
  var TR_MODELS = ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-flash-lite-latest", "gemini-3.6-flash", "gemini-flash-latest"];
  var TR_AGAIN_MODELS = ["gemini-3.5-flash-lite", ...AI_BIG_MODELS];
  var EXPLAIN_MODELS = ["gemini-flash-latest", "gemini-3.6-flash", "gemini-3.5-flash", "gemini-flash-lite-latest", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
  var ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models/";
  var MISTRAL_ENDPOINT = "https://api.mistral.ai/v1/chat/completions";
  var MISTRAL_SMALL_FIRST = ["mistral-small-latest", "mistral-medium-latest"];
  var MISTRAL_BIG_FIRST = ["mistral-medium-latest", "mistral-small-latest"];
  var DEEPSEEK_ENDPOINT = "https://api.deepseek.com/chat/completions";
  var aiTitle = (model) => /^gemini/.test(model || "") ? "Gemini" : /^mistral/.test(model || "") ? "Mistral" : /^deepseek/.test(model || "") ? "DeepSeek" : "";
  var DEEPSEEK_MODELS = ["deepseek-flash", "deepseek-v4-pro"];
  var CHAT_KEY_REST_MS = 10 * 60 * 1e3;
  var CHAT_PAY_REST_MS = 60 * 60 * 1e3;
  var NAME_LIMIT_MS = 15e3;
  var TRANSLATE_LIMIT_MS = 45e3;
  var EXPLAIN_LIMIT_MS = 2e4;
  var BUSY_REST_MS = 30 * 60 * 1e3;
  var DAY_LIMIT_REST_MS = 60 * 60 * 1e3;
  var MINUTE_LIMIT_REST_MS = 60 * 1e3;
  var AI_NAMES = ["gemini", "deepseek", "mistral"];
  var CHAT_TITLES = { mistral: "Mistral", deepseek: "DeepSeek" };
  function toJsonSchema(s) {
    if (!s || typeof s !== "object") return s;
    if (Array.isArray(s)) return s.map(toJsonSchema);
    const out = {};
    for (const [k, v] of Object.entries(s)) {
      if (k === "propertyOrdering" || k === "nullable") continue;
      if (k === "type" && typeof v === "string") out.type = v.toLowerCase();
      else if (k === "properties" && v && typeof v === "object") out.properties = Object.fromEntries(Object.entries(v).map(([n, x]) => [n, toJsonSchema(x)]));
      else if (k === "items") out.items = toJsonSchema(v);
      else out[k] = v;
    }
    if (s.nullable && typeof out.type === "string") out.type = [out.type, "null"];
    return out;
  }
  var Gemini = class {
    key = "";
    chat = { mistral: { key: "", restUntil: 0, problem: "" }, deepseek: { key: "", restUntil: 0, problem: "" } };
    /** Who is asked first, if there's a key for it; the others answer when it can't. */
    first = "gemini";
    model = null;
    cooldownUntil = 0;
    problem = "";
    fetchFn;
    now;
    store;
    busyUntil = /* @__PURE__ */ new Map();
    modelLimitMs;
    constructor(store, opts = {}) {
      this.store = store;
      this.modelLimitMs = opts.modelLimitMs;
      this.fetchFn = opts.fetch || ((url, init) => globalThis.fetch(url, init));
      this.now = opts.now || (() => Date.now());
    }
    /** Sets (or with '' / null, clears) the key. Kept in memory only. */
    setKey(key) {
      const k = String(key || "").trim();
      if (k === this.key) return;
      this.key = k;
      this.cooldownUntil = 0;
      this.model = null;
      this.problem = "";
    }
    /** Mistral's or DeepSeek's key, the same way. */
    setChatKey(who, key) {
      const k = String(key || "").trim();
      if (k !== this.chat[who].key) this.chat[who] = { key: k, restUntil: 0, problem: "" };
    }
    get enabled() {
      return AI_NAMES.some((n) => this.has(n));
    }
    has(who) {
      return !!(who === "gemini" ? this.key : this.chat[who].key);
    }
    // Whichever key comes first answers; when it can't (no key, rejected, busy, out of credit), the other.
    // `fuller`: Mistral answers with its bigger model first (unless said, when Gemini's Lite models don't go first).
    async call(body, models, limitMs, signal, fuller = !/lite/.test(models[0] || "")) {
      if (!this.enabled) return { problem: "No Gemini key" };
      const order = [this.first, ...AI_NAMES.filter((n) => n !== this.first)];
      let first = null;
      for (const p of order) {
        if (!this.has(p)) continue;
        const r = p === "gemini" ? await this.callGemini(body, models, limitMs, signal) : await this.callChat(p, body, fuller, limitMs, signal);
        if (!r.problem) {
          this.problem = "";
          return r;
        }
        first ??= r;
      }
      return { problem: this.problem = first && first.problem || "No answer" };
    }
    // Mistral and DeepSeek are asked the same way, a chat with one message. (A key changed meanwhile has a new `me`.)
    async callChat(who, body, fuller, limitMs, signal) {
      const me = this.chat[who], name = CHAT_TITLES[who], deep = who === "deepseek";
      if (this.now() < me.restUntil) return { problem: me.problem || `${name} is resting` };
      const g = body && body.generationConfig || {};
      let text = (body && body.contents || []).flatMap((c) => c.parts || []).map((p) => p.text || "").join("\n");
      let schema = g.responseSchema ? toJsonSchema(g.responseSchema) : null;
      const wrapped = !!schema && schema.type !== "object";
      if (wrapped) schema = { type: "object", properties: { items: schema }, required: ["items"] };
      const list = deep ? DEEPSEEK_MODELS : fuller ? MISTRAL_BIG_FIRST : MISTRAL_SMALL_FIRST;
      if (deep) text += "\n\nAnswer with one JSON object only" + (schema ? ", in the shape this JSON Schema gives:\n" + JSON.stringify(schema) : ".");
      let limited = false, busy = false;
      for (const m of list) {
        const ctl = new AbortController();
        let tooSlow = false;
        const timer = setTimeout(() => {
          tooSlow = true;
          ctl.abort();
        }, this.modelLimitMs ?? limitMs);
        const passOn = () => ctl.abort();
        signal?.addEventListener("abort", passOn);
        try {
          const res = await this.fetchFn(deep ? DEEPSEEK_ENDPOINT : MISTRAL_ENDPOINT, {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: "Bearer " + me.key },
            body: JSON.stringify({
              model: m,
              messages: [{ role: "user", content: text }],
              temperature: typeof g.temperature === "number" ? g.temperature : 0.2,
              max_tokens: Math.min(Number(g.maxOutputTokens) || 4096, 32768),
              ...deep ? { thinking: { type: "disabled" } } : {},
              response_format: schema && !deep ? { type: "json_schema", json_schema: { name: "answer", schema, strict: false } } : { type: "json_object" }
            }),
            signal: ctl.signal
          });
          if (res.status === 401 || res.status === 403) {
            me.restUntil = this.now() + CHAT_KEY_REST_MS;
            return { problem: me.problem = `${name} key rejected` };
          }
          if (res.status === 402) {
            me.restUntil = this.now() + CHAT_PAY_REST_MS;
            return { problem: me.problem = deep ? "DeepSeek needs credit" : "Mistral needs credit (its free plan has no API use from 2027)" };
          }
          if (res.status === 429) {
            limited = true;
            continue;
          }
          if (res.status >= 500) {
            busy = true;
            continue;
          }
          if (!res.ok) continue;
          let j;
          try {
            j = await res.json();
          } catch (e) {
            if (tooSlow || signal && signal.aborted) throw e;
            return { problem: `${name} answer unreadable` };
          }
          try {
            const c = j.choices?.[0]?.message?.content;
            const said = typeof c === "string" ? c : Array.isArray(c) ? c.filter((x) => x && x.type === "text").map((x) => x.text || "").join("") : "";
            const data = JSON.parse(said);
            me.problem = "";
            return { data: wrapped ? data.items : data, model: m };
          } catch {
            return { problem: `${name} answer unreadable` };
          }
        } catch (e) {
          if (signal && signal.aborted) throw e;
          if (!tooSlow) return { problem: me.problem = `${name} unreachable` };
          busy = true;
        } finally {
          clearTimeout(timer);
          signal?.removeEventListener("abort", passOn);
        }
      }
      if (limited) {
        me.restUntil = this.now() + 6e4;
        return { problem: me.problem = `${name} rate limit, try again in a minute` };
      }
      return { problem: me.problem = busy ? `${name} is overloaded, try again in a moment` : `No ${name} model available` };
    }
    // An overloaded model can take over a minute just to say so, so each gets a time limit, and one
    // that was just overloaded goes to the back of the line for a while.
    async callGemini(body, models, limitMs, signal) {
      if (!this.key) return { problem: "No Gemini key" };
      if (this.now() < this.cooldownUntil) return { problem: this.problem || "Gemini is resting" };
      let limited = false, busy = false, forToday = true;
      const resting = (m) => (this.busyUntil.get(m) || 0) > this.now();
      for (const m of [...models.filter((x) => !resting(x)), ...models.filter(resting)]) {
        const ctl = new AbortController();
        let tooSlow = false;
        const timer = setTimeout(() => {
          tooSlow = true;
          ctl.abort();
        }, this.modelLimitMs ?? limitMs);
        const passOn = () => ctl.abort();
        signal?.addEventListener("abort", passOn);
        try {
          const res = await this.fetchFn(ENDPOINT + encodeURIComponent(m) + ":generateContent", {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": this.key },
            body: JSON.stringify(body),
            signal: ctl.signal
          });
          if (res.status === 429) {
            limited = true;
            const txt = await res.text().catch(() => "");
            const day = /per ?day/i.test(txt);
            if (!day) forToday = false;
            this.busyUntil.set(m, this.now() + (day ? DAY_LIMIT_REST_MS : MINUTE_LIMIT_REST_MS));
            continue;
          }
          if (res.status === 401 || res.status === 403) {
            this.cooldownUntil = this.now() + 6e5;
            return { problem: this.problem = "Gemini key rejected" };
          }
          if (res.status === 503) {
            busy = true;
            this.busyUntil.set(m, this.now() + BUSY_REST_MS);
            continue;
          }
          if (!res.ok) {
            const txt = await res.text().catch(() => "");
            if (/API[_ ]?KEY/i.test(txt)) {
              this.cooldownUntil = this.now() + 6e5;
              return { problem: this.problem = "Gemini key rejected" };
            }
            continue;
          }
          let j;
          try {
            j = await res.json();
          } catch (e) {
            if (tooSlow || signal && signal.aborted) throw e;
            return { problem: "Gemini answer unreadable" };
          }
          try {
            const text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
            const data = JSON.parse(text);
            this.problem = "";
            return { data, model: m };
          } catch {
            return { problem: "Gemini answer unreadable" };
          }
        } catch (e) {
          if (signal && signal.aborted) throw e;
          if (!tooSlow) return { problem: this.problem = "Gemini unreachable" };
          busy = true;
          this.busyUntil.set(m, this.now() + BUSY_REST_MS);
        } finally {
          clearTimeout(timer);
          signal?.removeEventListener("abort", passOn);
        }
      }
      if (limited) {
        this.cooldownUntil = this.now() + 6e4;
        return { problem: this.problem = forToday && !busy ? "Gemini has no free requests left today, try again tomorrow" : "Gemini rate limit, try again in a minute" };
      }
      return { problem: this.problem = busy ? "Gemini is overloaded, try again in a moment" : "No Gemini model available" };
    }
    /** Titles like "Artist - Song (Official Video)": up to 3 likely songs, best first. */
    async identify(meta, signal) {
      if (!this.enabled) return [];
      const ck = "ai:" + norm(meta.artist) + "|" + norm(meta.title);
      const cached = this.store.get(ck);
      if (cached && Array.isArray(cached.list)) return cached.list;
      const prompt = `A desktop media player reports this "now playing" info. It may come from YouTube or a browser, so the title and artist can be messy (channel names, "Official Video", "Artist - Title" in the title, etc.).
Title: ${meta.title}
Artist: ${meta.artist || "(none)"}
Album: ${meta.album || "(none)"}

Identify the song. Return up to 3 likely matches, best first, as the official song title and the primary performing artist as they would appear on Spotify. Keep the title in the language the info is in; do not translate it. Leave out "Official Video", "Lyrics", "Remastered", years and featured artists. If this clearly is not a song (podcast, video, stream), return an empty list.`;
      const out = await this.call({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 256,
          responseMimeType: "application/json",
          responseSchema: { type: "ARRAY", items: { type: "OBJECT", properties: { title: { type: "STRING" }, artist: { type: "STRING" } }, required: ["title", "artist"] } }
        }
      }, this.model ? [this.model] : AI_MODELS, NAME_LIMIT_MS, signal);
      if (out.model && aiTitle(out.model) === "Gemini") this.model = out.model;
      if (!Array.isArray(out.data)) return [];
      const list = out.data.filter((x) => !!x && typeof x.title === "string" && x.title.trim()).slice(0, 3).map((x) => ({ t: cleanText(x.title), a: cleanText(x.artist || ""), ai: true }));
      this.store.set(ck, { list, at: this.now() });
      return list;
    }
    /** Translates the lines that aren't in `lang` already. `sung` is the whole song as it's sung, repeats
        and all, so the model can follow it; `whole` is every line there is to translate.
        Returns { line: translation } (only real translations), the language Gemini says the lines are
        in, or a problem. Lines are numbered so that a skipped one can't shift the rest onto wrong lines.
        Before any line, the model has to say what the song is about and what its tricky phrases mean:
        an answer is written from start to finish, so the translations then follow from that. */
    async translate(lines, lang, song, whole = lines, sung = whole) {
      const ask = (list, models, again = false) => this.call({
        contents: [{ role: "user", parts: [{ text: `Translate the lyrics of the song "${song.title}" by ${song.artist || "unknown artist"} into ${lang}, the way a careful human translator would for someone following along.
The whole song comes first, in the order it is sung. Read all of it before translating anything, and use what you know about this song and artist.
Answer in this order.
"language": the language or languages the song is in.
"about": two or three sentences in ${lang} on what the song is about: who is speaking, to whom, what is going on between them, and the tone (angry, teasing, sad, ironic).
"meanings": the words and phrases a word-for-word translation would get wrong, each with what it means in this song: slang, idioms, wordplay, double meanings, and ordinary words whose sense depends on the situation (a word that can be a quarrel or a payment, a period or a rule). Look for them line by line, and leave out plain contractions and spellings. At most twelve, the ones that matter most.
"lines": one entry for every number n, with the language that line is in, then otherWords, then its translation.
Every translation has to fit "about" and "meanings": a word with several senses takes the one that fits the situation, and what a line says is what the speaker means by it there. A sentence can run across several lines: translate it as one sentence and give each line its part. Translate what a line means rather than word for word, in natural ${lang}, so slang, idioms and wordplay become what they really mean. Translate what is said, not a comment on it: slang for a thing becomes the ${lang} word or slang for that same thing. Stay faithful: don't add, soften or censor anything, and don't shorten a line if that loses meaning. Lines can be in different languages (a verse in one, a chorus or a single line in another).
otherWords lists the words of that one line that are not ${lang}, judged word by word and not by the lines around it. Any variety or spelling of ${lang} (such as British or American English), slang, contractions and informal spellings are ${lang}, so they aren't listed, and neither are names or sounds like "oh oh". A line that is mostly names still has its other words listed and translated. If otherWords is empty the translation is an empty string: never reword a line that is in ${lang}, even in a verse in another language. Don't skip, merge or move lines.
` + (again ? `These lines came back without a translation before. Translate each one unless it really is already in ${lang}; a line in ${lang} stays an empty string, even if it's spelled another way.
` : "") + `
The whole song, as it is sung:
${JSON.stringify(sung)}

The lines to translate:
` + JSON.stringify(list.map((text, i) => ({ n: i + 1, text }))) }] }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 32768,
          responseMimeType: "application/json",
          responseSchema: { type: "OBJECT", properties: { language: { type: "STRING" }, about: { type: "STRING" }, meanings: { type: "ARRAY", items: { type: "STRING" } }, lines: { type: "ARRAY", items: { type: "OBJECT", properties: { n: { type: "INTEGER" }, language: { type: "STRING" }, otherWords: { type: "ARRAY", items: { type: "STRING" } }, translation: { type: "STRING" } }, required: ["n", "language", "otherWords", "translation"], propertyOrdering: ["n", "language", "otherWords", "translation"] } } }, required: ["language", "about", "meanings", "lines"], propertyOrdering: ["language", "about", "meanings", "lines"] }
        }
      }, models, TRANSLATE_LIMIT_MS, void 0, true);
      const want = norm(lang).split(" ")[0];
      const inLang = (name) => {
        const parts = String(name || "").split(/,|\/|&|\band\b|\bor\b/i).map((p) => norm(p).split(" ")[0]).filter(Boolean);
        return parts.length > 0 && parts.every((p) => p === want);
      };
      const foreign = (l) => plainlyNotIn(lang, l, `${song.title} ${song.artist}`);
      const build = (list, data) => {
        const m = { t: {}, language: String(data && data.language || ""), already: /* @__PURE__ */ new Set() };
        for (const e of data && Array.isArray(data.lines) ? data.lines : []) {
          const l = e && list[Number(e.n) - 1];
          if (!l) continue;
          const other = Array.isArray(e.otherWords) ? e.otherWords.filter((w) => norm(w) && norm(l).includes(norm(w))) : null;
          const x = cleanText(e.translation || "");
          if (inLang(e.language) || other && !other.length) {
            if (foreign(l) && x && !sameLine(l, x)) m.t[l] = x;
            else if (!foreign(l)) m.already.add(l);
            continue;
          }
          if (x && !sameLine(l, x)) m.t[l] = x;
        }
        return m;
      };
      const sameLang = (m) => norm(m.language).split(" ").includes(want);
      const out = await ask(lines, TR_MODELS);
      if (!out.data) return { problem: out.problem || "Translation failed" };
      let map = build(lines, out.data), by = aiTitle(out.model);
      if (!sameLang(map) && Object.keys(map.t).length < lines.length * 0.3) {
        const out2 = await ask(lines, TR_AGAIN_MODELS.filter((m) => m !== out.model));
        if (out2.data) {
          const m2 = build(lines, out2.data);
          if (Object.keys(m2.t).length > Object.keys(map.t).length) {
            map = m2;
            by = aiTitle(out2.model);
          }
        }
      }
      const left = lines.filter((l) => !map.t[l] && !map.already.has(l) && new RegExp("\\p{L}", "u").test(l));
      if (left.length && Object.keys(map.t).length) {
        const out3 = await ask(left, TR_MODELS, true);
        if (out3.data) {
          const m3 = build(left, out3.data);
          Object.assign(map.t, m3.t);
          m3.already.forEach((l) => map.already.add(l));
        }
      }
      const stubborn = lines.filter((l) => !map.t[l] && foreign(l));
      if (stubborn.length && Object.keys(map.t).length) {
        const out4 = await ask(stubborn, AI_BIG_MODELS, true);
        if (out4.data) Object.assign(map.t, build(stubborn, out4.data).t);
      }
      const wordsOf2 = (l) => norm(l).split(" ").filter(Boolean);
      const known = new Set([...map.already].flatMap(wordsOf2));
      for (const l of Object.keys(map.t)) {
        const w = wordsOf2(l);
        if (w.length && !foreign(l) && w.filter((x) => known.has(x)).length >= w.length * 0.8) delete map.t[l];
      }
      return { t: map.t, language: map.language, by };
    }
    /** Reads notes on an AI's word timing: lines to time again and what's wrong with each, who sings
     *  which lines, and what it understood. rows: the lines as shown, numbered from 1 ("(music)" between
     *  parts); notes: each with the lines it's about. The answer is as Gemini gives it (checked by the caller). */
    async readNotes(rows, notes, song) {
      const out = await this.call({
        contents: [{ role: "user", parts: [{ text: `Someone is fixing the word-by-word timing of the song "${song.title}" by ${song.artist || "unknown artist"}. An AI lined the words up with the recording; they marked lines it timed wrong and wrote notes. Read the notes and decide two things.

1. fixes: which lines to time again, and what's wrong with each, as any of "early" (it lights up before it's sung), "late" (it lights up after the singing starts), "long" (it sticks on a word, then rushes the rest), "fast" (the words light up quicker than they're sung). Start from the marks they gave and keep them unless a note says otherwise; add what the notes ask for. Only lines the AI timed can be timed again. Notes only about who sings need no fixes.
When a note is about one word of a line rather than the line (say, a word in its middle starts too early), give that word in "word", exactly as written in the line, and its place among the line's words in "pos" (from 1): the fix is then about that word only ("early": that word lights up before it's sung). Don't also mark the line itself "early" or "late" for it: the line's start stays. Leave "word" empty for fixes about the whole line.
A note about several words of one line gives one fix for each of those words (the same line number can come several times), each with what's wrong with that word: say "x goes too fast, y is stuck" gives x "fast" and y "long". Words repeated quickly ("na, na, na goes too fast") give one fix for each of those words, "fast". Never fold two problems of a line into one fix about the whole line.
Words in brackets in a line are a second voice (backing vocals, an echo), sung over the line's other words or after them. When a note is about them ("the brackets start earlier", "the backing vocals come in sooner"), set "brackets" true on the fix (with "word" and "pos" of one bracketed word when it's about one group of them, else leave "word" empty for all of the line's brackets): the fix is then about those words only, never about the line's other words or its start. There "late" means they light up after they're sung (they should start earlier), "early" before. Don't mark the line itself for it: a note only about the brackets gives fixes with "brackets" true and nothing else for that line.
"early" and "late" are only about where something starts. Something that ends too early, ends too soon, is too short or goes by too fast should last longer: that's "fast", never "early" or "late" ("the brackets end too early" is brackets "fast" only). Something that lasts too long, ends too late or stays lit too long should be shorter: that's "long", never "early" or "late" ("the bracket is too long" is brackets "long" only).
When a note says when something starts ("it starts at 2:08", "the brackets come in at 1:50"), give that time in "at" as minutes:seconds (2:08, or 2:08.5), on the fix it's about (a line, a word, or brackets).
Names in front of a line ("Ana: ...") aren't sung and are already left out of the timing, so a line that started early because of its name is already right: don't mark it "early" for that.
2. speakers: who sings which lines, only where the notes say so. The first singer goes on the left, the others on the right, lines with no confirmed singer in the middle. A singer's part usually goes on until the next (music) break or the next singer. Give each part as its first and last line numbers and the name; an empty name for lines no one in particular sings. Leave out lines the notes say nothing about: they stay as they are.
Then summary: one short plain sentence, in the language of the notes, on what you understood and will do.

The lines as shown (number, start, [who sings it, where known], words):
${rows.join("\n")}

Their notes:
${notes.join("\n")}` }] }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 8192,
          responseMimeType: "application/json",
          responseSchema: { type: "OBJECT", properties: {
            fixes: { type: "ARRAY", items: { type: "OBJECT", properties: { line: { type: "INTEGER" }, word: { type: "STRING" }, pos: { type: "INTEGER" }, brackets: { type: "BOOLEAN" }, fix: { type: "ARRAY", items: { type: "STRING", enum: ["early", "late", "long", "fast"] } }, at: { type: "STRING" } }, required: ["line", "fix"], propertyOrdering: ["line", "word", "pos", "brackets", "fix", "at"] } },
            speakers: { type: "ARRAY", items: { type: "OBJECT", properties: { from: { type: "INTEGER" }, to: { type: "INTEGER" }, name: { type: "STRING" } }, required: ["from", "to", "name"], propertyOrdering: ["from", "to", "name"] } },
            summary: { type: "STRING" }
          }, required: ["fixes", "speakers", "summary"], propertyOrdering: ["fixes", "speakers", "summary"] }
        }
      }, EXPLAIN_MODELS, EXPLAIN_LIMIT_MS);
      return out.data && typeof out.data === "object" ? { data: out.data } : { problem: out.problem || "Gemini answer unreadable" };
    }
    /** What these lines mean, for someone following along, with the whole song for context. */
    async explain(lines, whole, lang, song) {
      const out = await this.call({
        contents: [{ role: "user", parts: [{ text: `Explain to someone following along what ${lines.length > 1 ? "these lines" : "this line"} from the song "${song.title}" by ${song.artist || "unknown artist"} mean${lines.length > 1 ? "" : "s"}. Cover what actually needs explaining: slang, idioms, wordplay, cultural references, who is speaking and to whom, and how it fits the rest of the song. Don't just repeat a translation.
Write in ${lang}, in plain sentences with no lists or formatting: a short paragraph, longer only if there's really more to say. Be honest and direct about the subject, whatever it is. If you aren't sure about something, say so instead of inventing an answer.

The whole song, for context:
${JSON.stringify(whole)}

Explain:
${JSON.stringify(lines)}` }] }],
        generationConfig: {
          temperature: 0.3,
          maxOutputTokens: 8192,
          responseMimeType: "application/json",
          responseSchema: { type: "OBJECT", properties: { explanation: { type: "STRING" } }, required: ["explanation"] }
        }
      }, EXPLAIN_MODELS, EXPLAIN_LIMIT_MS);
      if (!out.data) return { problem: out.problem || "Could not get an explanation" };
      const text = String(out.data.explanation || "").trim();
      return text ? { text } : { problem: "Gemini had no explanation for this" };
    }
  };
  function trFor(text, map, like) {
    if (!map || !map.t) return "";
    if (map.t[text]) return map.t[text];
    let best = "", bs = 0.9;
    for (const k in map.t) {
      const sc = like(k, text);
      if (sc > bs) {
        bs = sc;
        best = map.t[k];
      }
    }
    return best;
  }

  // src/lookup.ts
  var ALT_VERSION = 2;
  var MISS_TTL = 6 * 3600 * 1e3;
  var MISS_VERSION = 2;
  var SPLIT_VERSION = 1;
  var WORD_VERSION = 1;
  var WORD_LENGTH_VERSION = 1;
  var GUEST_VERSION = 1;
  var WEEK = 7 * 864e5;
  function lengthNoWorse(x, base, ref) {
    if (!(ref > 0) || !x.duration) return true;
    const off = (y) => y.duration ? Math.abs(y.duration - ref) : 0;
    return off(x) <= off(base) + 0.5 || x.duration < ref - 3;
  }
  var cacheKeyOf = (artist, title) => norm(artist) + "|" + norm(title);
  function lyricsfileNeeded(r) {
    if (!r.lyricsfile) return false;
    if (hasWordTiming(r)) return true;
    if (!r.syncedLyrics) return /start_ms/.test(r.lyricsfile);
    const st = [...r.lyricsfile.matchAll(/^\s*-?\s*start_ms:\s*(\d+)/gm)].map((m) => +m[1]);
    const en = [...r.lyricsfile.matchAll(/^\s*end_ms:\s*(\d+)/gm)].map((m) => +m[1]);
    if (!en.length) return false;
    for (let i = 0; i + 1 < st.length && i < en.length; i++) if (st[i + 1] - en[i] > 300) return true;
    return false;
  }
  function sameWords(a, b) {
    const A = lyricWords(a), B = lyricWords(b);
    let n = 0;
    for (const w of A) if (B.has(w)) n++;
    return A.size + B.size > n && n / (A.size + B.size - n) >= 0.75;
  }
  function slimOf(r) {
    const s = {
      id: r.id,
      trackName: r.trackName,
      artistName: r.artistName,
      duration: r.duration,
      instrumental: !!r.instrumental,
      lyricsfile: lyricsfileNeeded(r) ? r.lyricsfile : null,
      syncedLyrics: r.syncedLyrics || null,
      // Plain text is only needed when there's no timing.
      plainLyrics: hasSynced(r) ? null : r.plainLyrics || null
    };
    if (r.fit) s.fit = r.fit;
    if (r.shift) s.shift = r.shift;
    if (r.trs) s.trs = r.trs;
    if (typeof r.hasWordSync === "boolean") s.hasWordSync = r.hasWordSync;
    if (r.fam) s.fam = 1;
    if (r.votes) s.votes = r.votes;
    if (r.moves && r.moves.length) s.moves = r.moves;
    if (r.bulk) s.bulk = true;
    if (r.anchors && r.anchors.length) {
      s.anchors = r.anchors;
      s.anchorsFrom = r.anchorsFrom;
    }
    if (r.full) s.full = r.full;
    if (r.picked) s.picked = true;
    return s;
  }
  var abortError2 = () => new DOMException("Aborted", "AbortError");
  var Finder = class {
    api;
    store;
    gemini;
    media;
    now;
    durationWaitMs;
    constructor(d) {
      this.api = d.lrclib;
      this.store = d.store;
      this.gemini = d.gemini || null;
      this.media = d.media;
      this.now = d.now || (() => Date.now());
      this.durationWaitMs = d.durationWaitMs ?? 2500;
    }
    save(key, r, alts) {
      const slim = slimOf(r);
      if (alts && alts.length) slim.alts = alts.map(slimOf);
      slim.altv = ALT_VERSION;
      this.store.set(key, { hit: true, at: this.now(), r: slim, durFor: this.media.duration > 0 ? Math.round(this.media.duration) : 0, ws: SPLIT_VERSION, wv: WORD_VERSION, wl: WORD_LENGTH_VERSION, gv: GUEST_VERSION });
      return slim;
    }
    hasExtraGuest(x) {
      return extraGuest(this.media.title, this.media.artist, x.trackName, x.artistName);
    }
    // Is this upload's length clearly different from the song playing (when we know it)?
    lengthOff(d) {
      return this.media.duration > 0 && (d || 0) > 0 && Math.abs(d - this.media.duration) > 3;
    }
    // Resolve once cond() is true, or after ms at the latest. Throws if the lookup was cancelled.
    waitFor(cond, ms3, signal) {
      return new Promise((resolve, reject) => {
        const t0 = Date.now();
        const tick = () => {
          if (signal.aborted) {
            reject(abortError2());
            return;
          }
          if (cond() || Date.now() - t0 >= ms3) {
            resolve();
            return;
          }
          setTimeout(tick, 30);
        };
        tick();
      });
    }
    /** The best record for this song (or null: nothing on LRCLIB). Throws when LRCLIB can't be asked. */
    async lookup(meta, signal) {
      const media = this.media, store = this.store;
      const cacheKey = cacheKeyOf(meta.artist, meta.title);
      const useAI = !!(this.gemini && this.gemini.enabled);
      const cached = store.get(cacheKey);
      const again = async (onFail) => {
        store.remove(cacheKey);
        let r2 = null;
        try {
          r2 = await this.lookup(meta, signal);
        } catch (e) {
          if (signal.aborted) throw e;
          return onFail(e);
        }
        return r2 || onFail(null);
      };
      if (cached && cached.hit && cached.r && !cached.r.picked && cached.gv !== GUEST_VERSION && extraGuest(meta.title, meta.artist, cached.r.trackName, cached.r.artistName)) {
        const old = cached.r;
        return again(() => {
          store.set(cacheKey, { ...cached, gv: GUEST_VERSION });
          return old;
        });
      }
      if (cached && cached.hit && cached.r && hasSynced(cached.r) && cached.r.altv !== ALT_VERSION) {
        const old = cached.r;
        return again(() => {
          store.set(cacheKey, { ...cached, r: { ...old, altv: ALT_VERSION } });
          return old;
        });
      }
      if (cached && cached.hit && cached.r && hasSynced(cached.r) && !cached.r.fit && !(cached.r.alts && cached.r.alts.length) && cached.ws !== SPLIT_VERSION && manyShortLines(cached.r)) {
        const old = cached.r;
        return again(() => {
          store.set(cacheKey, { ...cached, ws: SPLIT_VERSION });
          return old;
        });
      }
      if (cached && cached.hit && cached.r && hasSynced(cached.r) && !hasWordTiming(cached.r) && !cached.r.fit && !cached.r.picked && cached.wv !== WORD_VERSION) {
        const old = cached.r;
        return again(() => {
          store.set(cacheKey, { ...cached, wv: WORD_VERSION });
          return old;
        });
      }
      if (cached && cached.hit && cached.r && hasWordTiming(cached.r) && !cached.r.picked && cached.wl !== WORD_LENGTH_VERSION && (cached.durFor || 0) > 0 && (cached.r.duration || 0) > 0 && Math.abs(cached.r.duration - cached.durFor) > 1) {
        const old = cached.r;
        return again(() => {
          store.set(cacheKey, { ...cached, wl: WORD_LENGTH_VERSION });
          return old;
        });
      }
      if (cached && cached.hit && cached.r && !cached.r.instrumental && (!hasSynced(cached.r) || cached.r.fit) && ((cached.r.altv || 0) !== ALT_VERSION || this.now() - (cached.at || 0) > WEEK)) {
        const old = cached.r;
        return again(() => {
          store.set(cacheKey, { ...cached, at: this.now(), r: { ...old, altv: ALT_VERSION } });
          return old;
        });
      }
      if (cached && cached.hit && cached.r && hasSynced(cached.r) && (this.lengthOff(cached.r.duration) || overruns(cached.r, media.duration)) && !(cached.durFor && Math.abs(cached.durFor - media.duration) <= 2)) {
        const old = cached.r;
        store.remove(cacheKey);
        let r2 = null;
        try {
          r2 = await this.lookup(meta, signal);
        } catch (e) {
          store.set(cacheKey, cached);
          throw e;
        }
        if (r2) return r2;
        store.set(cacheKey, { ...cached, durFor: Math.round(media.duration) });
        return old;
      }
      if (cached && cached.hit && this.now() - (cached.at || 0) > WEEK) store.set(cacheKey, { ...cached, at: this.now() });
      if (cached && (cached.hit || this.now() - cached.at < MISS_TTL && cached.mv === MISS_VERSION && (cached.ai || !useAI))) return cached.hit ? cached.r || null : null;
      const api2 = (path, params) => this.api.get(path, params, signal);
      const pre = candidates(meta.title, meta.artist)[0];
      let lengths = null;
      if (pre && pre.a && !(useAI && (MESSY.test(meta.title) || MESSY.test(meta.artist)))) {
        api2("search", { track_name: searchTitle(pre.t), artist_name: pre.a }).catch(() => null).then((list) => {
          const c = { t: searchTitle(pre.t), a: pre.a };
          lengths = (Array.isArray(list) ? list : []).filter((x) => x && hasSynced(x) && (x.duration || 0) > 0 && scoreResult(x, c, 0) >= 60 && variantOf(x.trackName) === variantOf(pre.t)).map((x) => x.duration);
        });
      }
      const oneLength = () => !!lengths && lengths.length > 0 && Math.max(...lengths) - Math.min(...lengths) <= 3;
      if (!(media.duration > 0)) await this.waitFor(() => media.duration > 0 || oneLength(), this.durationWaitMs, signal);
      const dur = media.duration > 0 ? Math.round(media.duration) : void 0;
      let fallback = null, otherVersion = null;
      const seen = /* @__PURE__ */ new Map();
      const look = (list) => {
        if (Array.isArray(list)) {
          for (const x of list) if (x && x.id != null) seen.set(x.id, x);
        }
        return list;
      };
      const durOk = (r2) => !(media.duration > 0 && r2 && (r2.duration || 0) > 0) || Math.abs(r2.duration - media.duration) <= 3;
      const accept = (r2) => {
        if (r2 && hasSynced(r2)) {
          if (!overruns(r2, media.duration)) return r2;
          if (!otherVersion) otherVersion = r2;
          return null;
        }
        if (r2 && hasAny(r2) && !fallback) fallback = r2;
        return null;
      };
      const tried = /* @__PURE__ */ new Set();
      const upgrade = async (r2, c) => {
        if (!r2 || hasWordTiming(r2)) return r2;
        const ref = media.duration || r2.duration || 0;
        const lengthFits = (x) => !(ref && x.duration && Math.abs(x.duration - ref) > 3);
        const sameTiming = (x) => closeTiming(r2, asLineTimed(x)) && !overruns(x, media.duration);
        const clean = !this.hasExtraGuest(r2);
        const fits2 = (x) => hasWordTiming(x) && !otherRecording(r2, x) && !(clean && this.hasExtraGuest(x) && !sameWords(r2, x)) && lengthNoWorse(x, r2, ref) && (lengthFits(x) ? scoreResult(x, c, ref) >= 60 : sameTiming(x) && scoreResult(x, c, 0) >= 60);
        try {
          const s = await api2("search", { track_name: searchTitle(r2.trackName || c.t), artist_name: r2.artistName || c.a });
          const better = Array.isArray(s) ? s.filter(fits2) : [];
          if (better.length) return pick2(better, c, ref);
          const exact = await api2("get", { track_name: r2.trackName || c.t, artist_name: r2.artistName || c.a, duration: dur });
          if (exact && fits2(exact)) return exact;
        } catch (e) {
          if (signal.aborted) throw e;
        }
        return r2;
      };
      const tryCand = async (c, first, last) => {
        const k = norm(c.t) + "|" + norm(c.a);
        if (tried.has(k)) return null;
        tried.add(k);
        if (c.a) {
          const list = look(await api2("search", { track_name: searchTitle(c.t), artist_name: c.a }));
          let p = pick2(list, c, media.duration);
          const tt = taggedTitle(c.t);
          if (tagMatch(c.t, p ? p.trackName : "") < 0 && norm(tt) !== norm(searchTitle(c.t))) {
            const more = look(await api2("search", { track_name: tt, artist_name: c.a }).catch((e) => {
              if (signal.aborted) throw e;
              return null;
            }));
            if (Array.isArray(more)) p = pick2([...Array.isArray(list) ? list : [], ...more], c, media.duration);
          }
          if (p && hasSynced(p) && (media.duration > 0 ? Math.abs((p.duration || 0) - media.duration) <= 2 && !overruns(p, media.duration) : oneLength())) return upgrade(p, c);
          const r2 = await api2("get", { track_name: c.t, artist_name: c.a, album_name: first ? meta.album : void 0, duration: dur });
          if (accept(r2)) return upgrade(r2, c);
          if (dur) {
            const r22 = await api2("get", { track_name: c.t, artist_name: c.a });
            if (hasSynced(r22)) {
              if (durOk(r22) && !overruns(r22, media.duration)) return upgrade(r22, c);
              if (!otherVersion) otherVersion = r22;
            } else accept(r22);
          }
          if (accept(p)) return p;
        }
        if (last || !c.a) {
          const p = pick2(look(await api2("search", { q: (c.a ? c.a + " " : "") + c.t })), c, media.duration);
          if (accept(p)) return p;
        }
        const bare = norm(c.t).split(" ").filter((w) => w && !FILLER.has(w)).join(" ");
        if (c.a && bare && bare !== norm(c.t) && bare.split(" ").length >= 2) {
          const p = pick2(look(await api2("search", { q: c.a + " " + bare })), c, media.duration);
          if (accept(p)) return p;
        }
        return null;
      };
      const run = async (list) => {
        for (let i = 0; i < list.length; i++) {
          const r2 = await tryCand(list[i], i === 0 && !list[i].ai, i === list.length - 1);
          if (r2) return r2;
        }
        return null;
      };
      const finish = async (r2) => {
        let alts = [];
        if (hasSynced(r2) && !r2.fit) {
          try {
            const f = await this.findAlternatives(r2, signal);
            r2 = f.primary;
            alts = f.alts;
          } catch (e) {
            if (signal.aborted) throw e;
          }
        }
        const slim = this.save(cacheKey, r2, alts);
        if (hasSynced(r2) && !r2.fam && !r2.fit) {
          const c = store.get(cacheKey);
          if (c && c.r) {
            c.r.altv = 0;
            store.set(cacheKey, c);
          }
        }
        return slim;
      };
      const messy = MESSY.test(meta.title) || MESSY.test(meta.artist);
      let aiDone = false;
      if (useAI && messy) {
        const ai = await this.gemini.identify(meta, signal);
        aiDone = true;
        const r2 = await run(ai);
        if (r2) return finish(r2);
      }
      let r = await run(candidates(meta.title, meta.artist));
      if (r) return finish(r);
      if (useAI && !aiDone) {
        r = await run(await this.gemini.identify(meta, signal));
        if (r) return finish(r);
      }
      let fitted = null, unsure = false;
      const fb = fallback;
      if (fb && fb.trackName && media.duration > 0) {
        const c = { t: fb.trackName, a: fb.artistName || "" };
        try {
          look(await api2("search", { track_name: searchTitle(c.t), artist_name: c.a }));
        } catch (e) {
          if (signal.aborted) throw e;
          unsure = true;
        }
        const ov = otherVersion;
        if (ov && !seen.has(ov.id)) seen.set(ov.id, ov);
        const pool = [...seen.values()].filter((x) => hasSynced(x) && !x.instrumental && scoreResult(x, c, 0) >= 60 && variantOf(x.trackName) === variantOf(c.t) && !isWordSplit(x));
        fitted = fitOtherVersion(fb, pool, media.duration);
      }
      if (fitted) return finish(fitted);
      if (fb) {
        const slim = this.save(cacheKey, fb);
        if (unsure) {
          const c = store.get(cacheKey);
          if (c && c.r) {
            c.r.altv = 0;
            store.set(cacheKey, c);
          }
        }
        return slim;
      }
      if (media.duration > 0) {
        const ov = otherVersion;
        if (ov && !seen.has(ov.id)) seen.set(ov.id, ov);
        const o = otherVersionFrom([...seen.values()], candidates(meta.title, meta.artist)[0], media.duration);
        if (o) otherVersion = o;
      }
      if (otherVersion) return finish(otherVersion);
      store.set(cacheKey, { hit: false, at: this.now(), ai: useAI && !this.gemini.problem, mv: MISS_VERSION });
      return null;
    }
    /* ---------- differently-timed entries of the same song ---------- */
    async findAlternatives(r, signal) {
      const media = this.media;
      const api2 = (path, params) => this.api.get(path, params, signal);
      const ref = media.duration || r.duration || 0;
      const freeText = api2("search", { q: (r.artistName ? r.artistName + " " : "") + searchTitle(r.trackName || "") }).catch((e) => {
        if (signal.aborted) throw e;
        return null;
      });
      const res0 = await api2("search", { track_name: searchTitle(r.trackName || ""), artist_name: r.artistName });
      const more = await freeText;
      if (!Array.isArray(res0)) return { primary: r, alts: [] };
      let res = res0;
      if (Array.isArray(more)) {
        for (const x of more) if (!res.some((y) => y.id === x.id)) res.push(x);
      }
      if (versionTag(r.trackName) && res.filter((x) => x.id !== r.id && tagMatch(r.trackName, x.trackName) > 0).length < 2) {
        let tagged = null;
        try {
          tagged = await api2("search", { track_name: taggedTitle(r.trackName), artist_name: r.artistName });
        } catch (e) {
          if (signal.aborted) throw e;
        }
        if (Array.isArray(tagged)) {
          for (const x of tagged) if (!res.some((y) => y.id === x.id)) res.push(x);
        }
      }
      if (!this.hasExtraGuest(r)) {
        const theirs = res.filter((x) => this.hasExtraGuest(x) && !sameWords(x, r));
        if (theirs.length) res = res.filter((x) => sameWords(x, r) || !theirs.some((y) => y === x || sameWords(x, y)));
      }
      const c = { t: r.trackName || "", a: r.artistName || "" };
      const want = media.title || r.trackName, named = tagMatch(want, r.trackName) > 0;
      const otherVersion = (x) => {
        if (!named) return false;
        const m = tagMatch(want, String(x.trackName || "").replace(/^.+?\s+[-–—]\s+/, ""));
        return m === -2 || m === -1 && otherEnds(r, x);
      };
      const songPart = (x) => {
        const dm = String(x.trackName || "").match(/^(.+?)\s+[-–—]\s+(.+)$/);
        return dm && norm(dm[1]) === norm(r.artistName) ? { ...x, trackName: dm[2].replace(NOISE, "").trim() || dm[2] } : x;
      };
      const fine = [];
      const same = res.filter((x) => {
        if (!hasSynced(x) || r.id && x.id === r.id) return false;
        if (otherRecording(r, x)) return false;
        if (otherVersion(x)) return false;
        if (isWordSplit(x)) {
          fine.push(x);
          return false;
        }
        if (ref && x.duration && Math.abs(x.duration - ref) > 3) return false;
        if (overruns(x, ref)) return false;
        const xs = songPart(x);
        return scoreResult(xs, c, ref) >= 60 && variantOf(xs.trackName) === variantOf(r.trackName);
      });
      const all = [r, ...same];
      const words4 = all.map((x) => new Set(norm(String(x.syncedLyrics || x.plainLyrics || "").replace(/\[[^\]]*\]/g, " ")).split(" ").filter(Boolean)));
      const agree = (i, j) => {
        const A = words4[i], B = words4[j];
        if (!A.size || !B.size) return false;
        let n = 0;
        for (const w of A) if (B.has(w)) n++;
        return n / (A.size + B.size - n) >= 0.75;
      };
      const votes = all.map((_, i) => all.reduce((n, __, j) => n + (i !== j && agree(i, j) ? 1 : 0), 0));
      let primary = r;
      let best = 0;
      for (let i = 1; i < all.length; i++) if (votes[i] > votes[best]) best = i;
      if (best > 0 && votes[best] >= 2 && votes[0] < votes[best] && !agree(0, best)) {
        primary = all[best];
        same.splice(best - 1, 1, r);
      }
      const pT = lineTimes(primary);
      const fams = [];
      const close = (y) => ref && y.duration ? Math.abs(y.duration - ref) : 9;
      let own = 0, ownBulk = false;
      for (const x of same) {
        if (x === r && primary !== r) continue;
        if (ref && x.duration && Math.abs(x.duration - ref) > 3) continue;
        const xs = songPart(x);
        if (scoreResult(xs, c, ref) < 60) continue;
        if (variantOf(xs.trackName) !== variantOf(r.trackName) || variantOf(xs.trackName) !== variantOf(media.title || r.trackName)) continue;
        const T2 = lineTimes(x);
        if (T2.length < 4) continue;
        const alike = (A) => copyOf(A, T2);
        if (alike(pT)) {
          own++;
          continue;
        }
        const fam = fams.find((g) => alike(g.T));
        if (fam) {
          fam.n++;
          if (close(x) < close(fam.x) - 0.5) fam.x = x;
        } else fams.push({ x, T: T2, n: 1 });
      }
      if (ref) {
        const far = res.filter((x) => hasSynced(x) && x.duration && Math.abs(x.duration - ref) > 10 && variantOf(x.trackName) === variantOf(r.trackName)).map(lineTimes);
        const bulk = (T2) => {
          let n = 0;
          for (const F of far) if (copyOf(T2, F) && ++n >= 2) return true;
          return false;
        };
        for (const g of fams) if (bulk(g.T)) {
          g.n = 1;
          g.bulk = true;
        }
        if (bulk(pT)) {
          own = 0;
          ownBulk = true;
        }
      }
      fams.sort((a, b) => b.n - a.n);
      let support = own + 1, primaryBulk = ownBulk;
      if (fams.length && (overruns(primary, ref) || fams[0].n >= 2 && fams[0].n >= own + 3)) {
        const top = fams.shift();
        if (!overruns(primary, ref)) fams.unshift({ x: primary, n: own + 1, bulk: ownBulk });
        primary = top.x;
        support = top.n;
        primaryBulk = !!top.bulk;
      }
      const G = [{ x: primary, n: support, bulk: primaryBulk }, ...fams];
      const root = G.map((_, i) => i);
      const find = (i) => root[i] === i ? i : root[i] = find(root[i]);
      for (let i = 0; i < G.length; i++) for (let j = i + 1; j < G.length; j++) {
        if (find(i) === find(j)) continue;
        const o = textOffset(G[i].x, G[j].x);
        if (o && Math.abs(o.med) <= 2 && o.mad <= 1) root[find(j)] = find(i);
      }
      const size = (i) => G.filter((_, j) => find(j) === find(i)).length;
      const allBulk = (i) => G.every((g, j) => find(j) !== find(i) || g.bulk);
      const switchTo = (k) => {
        primary = G[k].x;
        support = G[k].n;
        primaryBulk = !!G[k].bulk;
        fams.length = 0;
        G.forEach((g, i) => {
          if (i !== k) fams.push(g);
        });
        fams.sort((a, b) => b.n - a.n);
      };
      let bestI = 0;
      for (let i = 1; i < G.length; i++) if (size(i) > size(bestI)) bestI = i;
      if (find(bestI) !== find(0) && (size(bestI) >= size(0) + 2 || allBulk(0) && size(bestI) >= 2 && size(bestI) > size(0))) {
        const members = G.map((_, i) => i).filter((i) => find(i) === find(bestI)).sort((a, b) => G[b].n - G[a].n || close(G[a].x) - close(G[b].x));
        switchTo(members[0]);
      }
      const weight = (g) => g.bulk ? 1 : g.n;
      const wordsOf2 = G.map((g) => timedLines(g.x).reduce((a, l) => a + l.text.split(/\s+/).filter(Boolean).length, 0));
      const dist = (i, j) => {
        const o = textOffset(G[i].x, G[j].x);
        return o ? Math.abs(o.med) + 0.5 * o.mad + 3 * o.bad + 3 * Math.max(0, 1 - wordsOf2[i] / (wordsOf2[j] || 1)) : 2;
      };
      const costIn = (members) => (i) => {
        let sum = 0, w = 0;
        for (const j of members) {
          w += weight(G[j]);
          if (j !== i) sum += weight(G[j]) * dist(i, j);
        }
        return w ? sum / w : 0;
      };
      if (primaryBulk) {
        const p0 = G.findIndex((g) => g.x === primary);
        const ownI = G.map((_, i) => i).filter((i) => find(i) === find(p0) && !G[i].bulk);
        const tight = (i, j) => {
          const o = textOffset(G[i].x, G[j].x);
          return !!o && Math.abs(o.med) <= 0.3 && o.mad <= 0.25 && o.bad <= 0.05;
        };
        const backed = (i) => G[i].n + ownI.filter((j) => j !== i && tight(i, j)).reduce((n, j) => n + G[j].n, 0);
        const cost = costIn(G.map((_, i) => i).filter((i) => find(i) === find(p0)));
        const k = ownI.filter((i) => backed(i) >= 2).sort((a, b) => cost(a) - cost(b))[0];
        if (k !== void 0) switchTo(k);
      }
      {
        const ci = G.findIndex((g) => g.x === primary);
        const members = G.map((_, i) => i).filter((i) => find(i) === find(ci));
        if (members.length >= 3) {
          const cost = costIn(members);
          const bestM = members.filter((i) => !G[i].bulk).sort((x, y) => cost(x) - cost(y) || G[y].n - G[x].n)[0];
          if (bestM !== void 0 && bestM !== ci && cost(ci) - cost(bestM) > (G[ci].bulk ? 0 : 0.08)) switchTo(bestM);
        }
      }
      const backing = (g) => {
        const i = G.indexOf(g);
        return g.n + (i >= 0 ? size(i) - 1 : 0);
      };
      support = backing(G.find((g) => g.x === primary) || { x: primary, n: support });
      const count = (t) => String(t || "").split(/\r?\n/).filter((l) => l.trim()).length;
      let full = null, fullN = Math.max(count(primary.plainLyrics), lineTimes(primary).length) + 4;
      for (const x of res) {
        if (!x.plainLyrics || x.instrumental || count(x.plainLyrics) < fullN) continue;
        if (ref && x.duration && Math.abs(x.duration - ref) > 3) continue;
        if (variantOf(x.trackName) !== variantOf(r.trackName) || scoreResult({ ...x, syncedLyrics: null, lyricsfile: null }, c, ref) < 60) continue;
        full = x.plainLyrics;
        fullN = count(full);
      }
      primary = { ...primary, fam: 1, votes: support };
      if (full) primary.full = full;
      let alts = fams.slice(0, 5).map((g) => ({ ...g.x, votes: backing(g), bulk: !!g.bulk || void 0 }));
      const reps = [primary, ...fams.map((g) => g.x)];
      const p1 = primary;
      primary = lineConsensus(primary, reps.filter((x) => x !== p1));
      alts = alts.map((a) => lineConsensus(a, reps.filter((x) => x.id !== a.id)));
      if (!hasWordTiming(primary)) {
        const pp = primary;
        const agrees = (a) => hasWordTiming(a) && lengthNoWorse(a, pp, ref) && (closeTiming(pp, a) || closeTiming(pp, asLineTimed(a)));
        const w = alts.find(agrees) || res.find((a) => a.id !== pp.id && !otherRecording(pp, a) && !otherVersion(a) && !overruns(a, ref) && variantOf(a.trackName) === variantOf(r.trackName) && scoreResult(songPart(a), c, 0) >= 60 && agrees(a));
        if (w) {
          const o = textOffset(w, primary) || textOffset(asLineTimed(w), primary);
          const sh = o && ((primary.votes || 1) > (w.votes || 1) || w.bulk) && Math.abs(o.med) >= 0.1 ? Math.round(o.med * 100) / 100 : 0;
          const old = { ...primary };
          delete old.fam;
          delete old.full;
          alts = [old, ...alts.filter((a) => a !== w)];
          primary = { ...w, fam: 1, votes: Math.max(primary.votes || 1, w.votes || 1), bulk: void 0 };
          if (sh) primary.shift = (w.shift || 0) + sh;
          if (full) primary.full = full;
        }
      }
      const near = (f) => !(ref && f.duration && Math.abs(f.duration - ref) > 3) && variantOf(f.trackName) === variantOf(r.trackName);
      if (!splitTranslations(timedLines(primary), true).some((l) => l.tr)) {
        for (const x of res) {
          if (x === primary || x.id === primary.id || !hasSynced(x) || !near(x) || otherVersion(x)) continue;
          const trs = translationsFrom(x, primary);
          if (trs) {
            primary = { ...primary, trs };
            break;
          }
        }
      }
      if (!hasWordTiming(primary) && !isWordSplit(primary)) {
        for (const f of fine) {
          if (!near(f)) continue;
          const anchors = borrowWordTimes(primary, f, true);
          if (anchors && anchors.length) {
            primary = { ...primary, anchors, anchorsFrom: f.id };
            break;
          }
        }
        if (!primary.anchors) {
          const pn = lineTimes(primary).length, seenT = [lineTimes(primary)], got = /* @__PURE__ */ new Map();
          const bgLines = timedLines(primary).some((l) => /\S\s*\(/.test(l.text));
          for (const f of res) {
            if (!hasSynced(f) || f.id === primary.id || !near(f) || fine.includes(f)) continue;
            const T2 = lineTimes(f);
            if (T2.length < pn + (bgLines ? 1 : 3) && T2.length < pn * 1.1) continue;
            if (seenT.some((S) => S.length === T2.length && copyOf(T2, S))) continue;
            seenT.push(T2);
            for (const [li, wi, t] of borrowWordTimes(primary, f, false) || []) {
              const key = li + ":" + wi;
              if (!got.has(key)) got.set(key, []);
              got.get(key).push(t);
            }
            if (seenT.length > 3) break;
          }
          const anchors = [...got].map(([key, ts]) => {
            const [li, wi] = key.split(":").map(Number);
            ts.sort((a, b) => a - b);
            return [li, wi, ts[ts.length >> 1]];
          }).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
          if (anchors.length) primary = { ...primary, anchors, anchorsFrom: "lines" };
        }
      }
      return { primary, alts };
    }
  };
  function otherVersionFrom(list, c, D) {
    if (!c || !c.a || !(D > 0)) return null;
    const pool = list.filter((x) => hasSynced(x) && !x.instrumental && (x.duration || 0) > 0 && scoreResult(x, c, 0) >= 60 && variantOf(x.trackName) === variantOf(c.t) && !isWordSplit(x));
    let best = null, bv = -1;
    for (const x of pool) {
      const T3 = lineTimes(x), v = pool.filter((y) => y !== x && copyOf(T3, lineTimes(y))).length;
      if (T3.length >= 4 && v > bv) {
        bv = v;
        best = x;
      }
    }
    if (!best || timingEnd(best) <= D - 1) return best;
    const bestR = best;
    const L2 = timedLines(bestR), T2 = L2.map((l) => l.t), tEnd = T2[T2.length - 1];
    const lens = pool.filter((x) => x.duration > tEnd + 1 && (x === bestR || timingsAgree(T2, lineTimes(x)))).map((x) => x.duration).sort((a, b2) => a - b2);
    if (!lens.length) return bestR;
    const Do = lens[lens.length >> 1], k = D / Do, b = D - Do;
    if (Math.abs(b) <= 25 && T2[0] + b >= -0.5 && tEnd + b <= D - 1) return { ...bestR, duration: Do, shift: Math.round(b * 10) / 10 };
    if (k < 0.6 || k > 1.6 || tEnd * k > D - 1) return bestR;
    return fitRecord(bestR, bestR, L2.map((l) => l.text), T2, k, 0, [[+k.toFixed(4), 0]], D);
  }

  // src/join.ts
  var PAIRS_MIN = 4;
  var EVEN_S = 0.4;
  var NEAR = 9;
  var SAME_S = 0.15;
  var REACH_S = 8;
  var OWN_SHARE = 0.34;
  var STRAY = 0.2;
  var SOON_S = 0.3;
  var EDGE_S = 1.5;
  function moved(lines, sh) {
    const edge = (t) => Math.max(t, -sh);
    const held = sh >= 0 ? lines : lines.map((l) => l.t >= -sh || l.t + sh < -EDGE_S ? l : { ...l, t: -sh, ...l.words ? { words: l.words.map((w) => ({ ...w, t: edge(w.t), ...w.end != null ? { end: edge(w.end) } : {} })) } : {} });
    return shiftLines(held, sh);
  }
  var words2 = (l) => norm(l.text).split(" ").filter(Boolean);
  var middle = (xs) => {
    const s = [...xs].sort((a, b) => a - b);
    return s[s.length >> 1];
  };
  var evenly = (xs) => {
    const m = middle(xs);
    return { m, even: middle(xs.map((x) => Math.abs(x - m))) <= EVEN_S };
  };
  var Joint = class {
    a;
    b;
    A;
    B;
    // Lines both have: their numbers, and how much later the second has it.
    pairs;
    even;
    // For each of the first's lines, where its words are in the second.
    found;
    end;
    constructor(a, b) {
      this.a = a;
      this.b = b;
      this.A = a.lines;
      this.B = b.lines;
      const sung = (ls) => ls.map((l, i) => ({ l, i })).filter(({ l }) => l.text && !l.fill);
      const P = sung(this.A), O = sung(this.B);
      this.pairs = P.length && O.length ? pairLines(P.map((x) => x.l), O.map((x) => x.l)).map(([p, o]) => ({ i: P[p].i, k: O[o].i, d: O[o].l.t - P[p].l.t })) : [];
      const all = this.pairs.length >= PAIRS_MIN ? evenly(this.pairs.map((x) => x.d)) : null;
      this.even = all && all.even ? all.m : null;
      this.found = this.wordsFound();
      this.end = this.after();
    }
    /** How much later the second source has the lines around its line k, or null when that can't be told. */
    apart(k) {
      if (this.even != null) return this.even;
      if (this.pairs.length < PAIRS_MIN) return null;
      const near = evenly([...this.pairs].sort((x, y) => Math.abs(x.k - k) - Math.abs(y.k - k)).slice(0, NEAR).map((x) => x.d));
      return near.even ? near.m : null;
    }
    wordsFound() {
      const list = (ls) => ls.flatMap((l, line) => words2(l).map((w, i, all) => ({ w, line, t: l.t, first: !i, last: i === all.length - 1 })));
      const P = list(this.A), O = list(this.B), n = P.length, m = O.length, out = this.A.map(() => []);
      if (!n || !m || n * m > 4e6) return out;
      const off = this.even ?? (this.pairs.length ? middle(this.pairs.map((x) => x.d)) : 0);
      const same = (i, k) => P[i].w === O[k].w && Math.abs(O[k].t - off - P[i].t) <= REACH_S;
      const W = m + 1, dp = new Uint16Array((n + 1) * W);
      for (let i = n - 1; i >= 0; i--) for (let k = m - 1; k >= 0; k--) {
        const c = i * W + k;
        dp[c] = Math.max(dp[c + W], dp[c + 1], same(i, k) ? dp[c + W + 1] + 1 : 0);
      }
      for (let i = 0, k = 0; i < n && k < m; ) {
        const c = i * W + k;
        if (same(i, k) && dp[c] === dp[c + W + 1] + 1) {
          out[P[i].line].push({ k: O[k].line, from: P[i].first, to: P[i].last, starts: O[k].first, ends: O[k].last });
          i++;
          k++;
        } else if (dp[c + W] >= dp[c + 1]) i++;
        else k++;
      }
      return out;
    }
    // Where a line's words are in the second source: before its line k, from there on, or not there (null).
    sideOf(i, k) {
      const hits = this.found[i], n = words2(this.A[i]).length;
      if (!hits.length || hits.length < n * OWN_SHARE) return null;
      const early = hits.filter((x) => x.k < k), late = hits.filter((x) => x.k >= k), before = early.length, after = late.length;
      const across = !!before && !!after && (Math.min(before, after) > hits.length * STRAY || (before < after ? early[0].from && early[before - 1].ends : late[0].starts && late[after - 1].to));
      return { before, after, first: Math.min(...hits.map((x) => x.k)), across };
    }
    /** The first source's lyrics up to line k of the second's, which go on from there. */
    at(k) {
      let cut = Math.max(0, Math.min(this.B.length, k, this.end.from));
      for (let again = true; again; ) {
        again = false;
        for (let i = 0; i < this.A.length; i++) {
          const s = this.sideOf(i, cut);
          if (!s || !s.across) continue;
          cut = s.first;
          again = true;
        }
      }
      while (cut < this.B.length && !this.B[cut].text) cut++;
      const d = this.apart(cut), fits2 = d != null, gap = d != null && Math.abs(d) >= SAME_S ? Math.round(d * 100) / 100 : 0;
      const keepA = !!this.a.moved !== !!this.b.moved ? !!this.a.moved : this.a.rank < this.b.rank;
      const shiftA = gap && !keepA ? gap : 0, shiftB = gap && keepA ? -gap : 0;
      const until = this.B[cut] ? this.B[cut].t - (d ?? 0) : Infinity;
      const first = this.A.flatMap((l, i) => {
        const s = l.text ? this.sideOf(i, cut) : null;
        return (s ? s.before >= s.after : l.t < until - (l.text ? SOON_S : 0)) ? moved([l], shiftA).map((x) => ({ l: x, i })) : [];
      });
      const any = first.some((x) => x.l.text), a = any ? first.map((x) => x.l) : [], from = any ? first.map((x) => x.i) : [], b = moved(this.B.slice(cut), shiftB);
      const pause = cut > 0 && !this.B[cut - 1].text ? shiftLines([this.B[cut - 1]], shiftB)[0] : null, last = a[a.length - 1];
      if (pause && last && last.text && last.end == null && b.length && pause.t > (last.words?.[last.words.length - 1]?.t ?? last.t) + 1 && pause.t < b[0].t) {
        a.push(pause);
        from.push(-1);
      }
      return { a: this.sameSingers(tidyEnd(a, b[0])), b: this.named(a, b), from, cut, at: b.length ? b[0].t : 0, shiftA, shiftB, fits: fits2 };
    }
    /** The line of the second source to switch at, for the switch to come at line i of the first (as it was given). */
    lineFor(i) {
      const hits = this.found[i].map((x) => x.k), s = this.sideOf(i, 0);
      if (s) {
        const m = middle(hits);
        return Math.min(...hits.filter((x) => Math.abs(x - m) <= 2));
      }
      const from = this.A[i].t + (this.even ?? this.apart(this.B.length >> 1) ?? 0) - SOON_S;
      const k = this.B.findIndex((l) => l.text && l.t >= from);
      return k < 0 ? this.B.length : k;
    }
    /** Lines the first source has before anything of the second. */
    before() {
      return this.at(0).a.filter((l) => l.text && !l.fill).length;
    }
    /** Lines the second source has after everything of the first, and the first of them. */
    after() {
      const all = this.found.flat(), lastA = [...this.A].reverse().find((l) => l.text);
      const end = lastA ? Math.max(lastA.t, lastA.words?.[lastA.words.length - 1]?.t ?? 0) + (this.apart(this.B.length) ?? 0) + SOON_S : 0;
      let from = all.length ? Math.max(...all.map((x) => x.k)) + 1 : 0;
      while (from < this.B.length && (!this.B[from].text || this.B[from].t <= end)) from++;
      return { lines: this.B.slice(from).filter((l) => l.text && !l.fill).length, from };
    }
    // "v1" can be one singer in one source and the other singer in the other: the lines both have tell.
    sameSingers(a) {
      const seen = /* @__PURE__ */ new Map();
      for (const { i, k } of this.pairs) {
        const x = this.A[i].agent, y = this.B[k].agent;
        if (!x || !y) continue;
        const m = seen.get(x) || /* @__PURE__ */ new Map();
        m.set(y, (m.get(y) || 0) + 1);
        seen.set(x, m);
      }
      const to = /* @__PURE__ */ new Map();
      for (const [x, m] of seen) {
        const [best, n] = [...m].sort((p, q4) => q4[1] - p[1])[0], all = [...m.values()].reduce((s, v) => s + v, 0);
        if (n >= 2 && n / all >= 0.7) to.set(x, best);
      }
      if (new Set(to.values()).size < to.size) return a;
      return a.map((l) => l.agent && to.has(l.agent) && to.get(l.agent) !== l.agent ? { ...l, agent: to.get(l.agent) } : l);
    }
    // The second source's first line says who sings it, when its name stood above a line left out.
    named(a, b) {
      const l = b[0], last = [...a].reverse().find((x) => x.text);
      return l && l.speaker && !l.who && norm(l.speaker) !== norm(last && last.speaker) ? [{ ...l, who: l.speaker }, ...b.slice(1)] : b;
    }
  };
  function tidyEnd(a, next) {
    if (!next) return a;
    return a.map((l) => {
      if (!l.text || l.t >= next.t || (l.words || []).some((w) => w.t >= next.t)) return l;
      const cap = (t) => t != null && t > next.t ? next.t : t;
      return { ...l, end: cap(l.end), ...l.words ? { words: l.words.map((w) => w.end != null && w.end > next.t ? { ...w, end: next.t } : w) } : {} };
    });
  }
  function suggestJoin(sides, shown, now) {
    if (sides.length < 2) return null;
    const s = sides.find((x) => x.key === shown) || sides[0], others = sides.filter((x, i) => x.source !== s.source && sides.findIndex((y) => y.source === x.source) === i);
    if (!others.length) others.push(...sides.filter((x) => x !== s).slice(0, 1));
    const ideas = (o2, x) => {
      const start = new Joint(o2, x), end = new Joint(x, o2), tail = end.after();
      return [
        ...start.at(0).fits ? [{ a: o2.key, b: x.key, cut: 0, why: "start", lines: start.before() }] : [],
        ...end.at(tail.from).fits ? [{ a: x.key, b: o2.key, cut: tail.from, why: "end", lines: tail.lines }] : []
      ].filter((i) => i.lines > 0);
    };
    const most = (list) => list.reduce((m, i) => !m || i.lines > m.lines ? i : m, null);
    const found = most(others.flatMap((o2) => ideas(o2, s))) || most(others.flatMap((o2) => ideas(s, o2)));
    if (found) return found;
    const o = others[0], texts = o.lines.flatMap((l, i) => l.text ? [i] : []);
    const next = texts.findIndex((i) => o.lines[i].t >= now);
    return { a: s.key, b: o.key, cut: texts[Math.max(Math.min(1, texts.length - 1), next < 0 ? texts.length - 1 : next)] ?? 0, why: null, lines: 0 };
  }
  var partOf = (s, lines, shift) => ({
    source: s.source,
    id: s.r.id,
    timing: lines.every((l) => !l.text || l.words?.length) ? "word" : "line",
    ...s.r.unison ? { credit: s.r.unison } : {},
    lines: lines.length,
    ...shift ? { shift } : {},
    ...lines.some((l) => l.tr) || s.r.sentTrs ? { tr: true } : {}
  });
  var extrasOf = (l) => ({
    ...l.tr ? { tr: l.tr } : {},
    ...l.who ? { who: l.who } : {},
    ...l.sc != null ? { sc: l.sc } : {},
    ...l.speaker ? { speaker: l.speaker } : {},
    ...l.fill ? { fill: true } : {},
    ...l.borrowed ? { borrowed: l.borrowed } : {}
  });
  function joinedRecord(a, b, j, song) {
    if (!j.a.some((l) => l.text) || !j.b.some((l) => l.text)) return null;
    const lines = [...j.a, ...j.b].map((l, i) => ({ l, i })).sort((x, y) => Math.round(x.l.t * 1e3) - Math.round(y.l.t * 1e3) || x.i - y.i).map((x) => x.l);
    const names = [...new Set(lines.filter((l) => l.sc != null && l.sc >= 0 && l.speaker).map((l) => norm(l.speaker)))];
    const more = {};
    lines.forEach((l, i) => {
      const x = extrasOf(l.sc != null && l.sc >= 0 && l.speaker ? { ...l, sc: names.indexOf(norm(l.speaker)) % 4 } : l);
      if (Object.keys(x).length) more[i] = x;
    });
    const sentTrs = {};
    for (const t of [b.r.sentTrs, a.r.sentTrs]) for (const [lang, by] of Object.entries(t || {})) sentTrs[lang] = { ...sentTrs[lang], ...by };
    return {
      id: "joined:" + a.key + "+" + b.key,
      trackName: song.title,
      artistName: song.artist,
      duration: song.duration || a.r.duration || b.r.duration,
      instrumental: false,
      syncedLyrics: null,
      plainLyrics: null,
      lyricsfile: toLyricsfile(lines),
      hasWordSync: lines.some((l) => l.words && l.words.length),
      ...Object.keys(sentTrs).length ? { sentTrs } : {},
      ...a.r.sentReads || b.r.sentReads ? { sentReads: { ...b.r.sentReads, ...a.r.sentReads } } : {},
      joined: { at: Math.round(j.at * 100) / 100, cut: j.cut, a: a.key, b: b.key, parts: [partOf(a, j.a, j.shiftA), partOf(b, j.b, j.shiftB)], more }
    };
  }
  var joinedLines = (lines, r) => lines.map((l, i) => r.joined && r.joined.more[i] ? { ...l, ...r.joined.more[i] } : l);
  var joinedName = (r) => r.joined ? r.joined.parts.map((p) => p.source).join(" + ") : "";

  // src/lyrics.ts
  var MUSIC_END = "$end";
  var MUSIC_AFTER_MIN = 1.5;
  var MUSIC_END_MIN = 2;
  var GAP_MIN = 5;
  var LABEL_JOIN = /* @__PURE__ */ new Set(["i", "and", "und", "y", "e", "et", "x", "feat", "ft", "featuring", "with", "sa", "all", "both", "svi", "oba", "oboje", "zajedno"]);
  var BREAK_MARK = /^[\s.…·•*~♪♫♩♬-]+$/u;
  function dropMarks(lines) {
    const out = [];
    for (const l of lines) {
      if (l.text && BREAK_MARK.test(l.text) && /[.…♪♫♩♬]/u.test(l.text)) {
        out.push({ t: l.t, text: "" });
        continue;
      }
      const text = sungPart(l.text || "");
      if (text == null) continue;
      if (text === l.text) {
        out.push(l);
        continue;
      }
      let words4 = l.words;
      if (words4 && words4.length > 1) {
        words4 = words4.slice();
        const last = words4[words4.length - 1];
        if (REPEAT_MARK.test(last.text.trim()) && words4.slice(0, -1).some((w) => new RegExp("\\p{L}", "u").test(w.text))) {
          words4.pop();
          const prev = words4[words4.length - 1], to = last.end ?? null;
          if (to != null && to > prev.t) words4[words4.length - 1] = { ...prev, end: Math.max(prev.end ?? 0, to) };
        }
        if (words4.length > 1 && LEAD_LABEL.test(words4[0].text.trim())) words4.shift();
      }
      out.push({ ...l, text, words: words4 });
    }
    return out;
  }
  function singerLabels(lines, r, media) {
    const names = /* @__PURE__ */ new Set();
    const feat = String(media.title || "").match(/\b(?:feat\.?|ft\.?|featuring|with)\s+([^\)\]]+)/i);
    const playerArtist = norm(media.artist || "");
    const upArtist = r && r.artistName && (!playerArtist || norm(r.artistName).split(" ").some((t) => t.length >= 3 && playerArtist.split(" ").includes(t))) ? r.artistName : "";
    for (const src of [media.artist, upArtist, feat && feat[1]]) {
      for (const t of norm(src || "").split(" ")) if (t.length >= 2 && !LABEL_JOIN.has(t)) names.add(t);
    }
    if (!(r && r.unison)) for (const n of writtenSpeakers(lines.map((l) => l.text || ""))) names.add(n);
    if (!names.size) return lines;
    const isLabel = (txt) => {
      const bare = txt.replace(/^[\[\(]|[\]\)]:?$|:$/g, "");
      if (/[!?…]\s*$|\.\.\s*$/.test(bare)) return false;
      const t = norm(bare);
      if (!t) return false;
      const toks = t.split(" ");
      if (toks.length > 6 || !toks.some((x) => names.has(x)) || !toks.every((x) => names.has(x) || LABEL_JOIN.has(x))) return false;
      const named = toks.filter((x) => names.has(x));
      return new Set(named).size === named.length;
    };
    const whoIn = (label) => [...new Set(norm(label).split(" ").filter((x) => names.has(x)))].sort().join(" ");
    const labels = /* @__PURE__ */ new Set();
    for (const l of lines) {
      const txt = (l.text || "").trim();
      if (!txt) continue;
      if (SECTION.test(txt)) {
        const named = txt.match(/:\s*([^\]\)]+)[\]\)]?$/);
        if (named && isLabel(named[1])) labels.add(whoIn(named[1]));
        continue;
      }
      const lead = txt.match(/^([^:]{2,40}):\s+(.+)$/);
      if (isLabel(txt)) labels.add(whoIn(txt));
      else if (lead && isLabel(lead[1])) labels.add(whoIn(lead[1]));
    }
    const bareNames = labels.size >= 2 && !(r && r.unison);
    const MARKED = /^[\[\(]|[\]\)]:?$|:$/;
    const labelLine = (l, txt) => isLabel(txt) && (MARKED.test(txt) || bareNames && !(l.words && l.words.length));
    const order = [];
    const colourOf = (label) => {
      const who2 = [...new Set(norm(label).split(" ").filter((x) => names.has(x)))];
      if (who2.length !== 1) return who2.length ? -1 : null;
      let i = order.indexOf(who2[0]);
      if (i < 0) {
        order.push(who2[0]);
        i = order.length - 1;
      }
      return i % 4;
    };
    const out = [];
    let who = "", sc = null, speaker = "";
    const one = (label) => colourOf(label) != null && colourOf(label) >= 0 ? label.trim() : "";
    for (const l of lines) {
      const txt = (l.text || "").trim();
      if (!txt) {
        speaker = "";
        sc = null;
        out.push(l);
        continue;
      }
      if (SECTION.test(txt)) {
        const named = txt.match(/:\s*([^\]\)]+)[\]\)]?$/);
        if (named && isLabel(named[1])) {
          who = named[1].trim();
          sc = colourOf(who);
          speaker = one(who);
        } else {
          sc = null;
          speaker = "";
        }
        continue;
      }
      if (labelLine(l, txt)) {
        who = txt.replace(/^[\[\(]\s*|\s*[\]\)]:?$|\s*:$/g, "");
        sc = colourOf(who);
        speaker = one(who);
        continue;
      }
      const m = txt.match(/^([^:]{2,40}):\s+(.+)$/);
      if (m && isLabel(m[1])) {
        const k = m[1].trim().split(/\s+/).length;
        const words4 = l.words && l.words.length > k ? l.words.slice(k) : null;
        sc = colourOf(m[1]);
        speaker = one(m[1]);
        out.push({ ...l, t: words4 ? words4[0].t : l.t, text: cleanText(m[2]), words: words4, who: m[1].trim(), sc, speaker });
        who = "";
        continue;
      }
      const sp = speaker ? { speaker } : {};
      if (who) {
        out.push({ ...l, who, sc, ...sp });
        who = "";
        continue;
      }
      out.push(sc != null ? { ...l, sc, ...sp } : speaker ? { ...l, ...sp } : l);
    }
    if (new Set(out.filter((l) => l.sc != null && l.sc >= 0).map((l) => l.sc)).size < 2) return out.map((l) => l.sc != null ? { ...l, sc: null } : l);
    return out;
  }
  var sylCount = (text, lang) => (text.match(/\S+/g) || []).reduce((a, w) => a + syllables(w, lang), 0);
  var HOLD_MIN = 0.1;
  var HOLD_MAX = 15;
  var onRight = (l) => {
    const n = Number((l.agent || "").slice(1));
    return n >= 2 && n < 1e3;
  };
  var inMiddle = (agent) => !agent || Number(agent.slice(1)) >= 1e3;
  function sidesOf(lines) {
    const solo = lines.filter((l) => l.text && !inMiddle(l.agent));
    const byAgent = lines.some((l) => l.handSide) || solo.some(onRight) && !solo.every(onRight);
    const order = [...new Set(lines.filter((l) => l.text && l.speaker && !l.agent).map((l) => norm(l.speaker)))];
    const byName = order.length >= 2;
    if (!byAgent && !byName) return () => void 0;
    return (l) => l.agent ? byAgent && !inMiddle(l.agent) ? onRight(l) ? "right" : "left" : void 0 : byName && l.speaker ? norm(l.speaker) === order[0] ? "left" : "right" : void 0;
  }
  function buildItems(lines, duration, music) {
    const items = [];
    const mKeys = music && Object.keys(music).length ? speakerKeys(lines) : null;
    const mKey = /* @__PURE__ */ new Map();
    if (mKeys) lines.forEach((l, i) => {
      if (mKeys[i]) mKey.set(l, mKeys[i]);
    });
    const lastText = mKeys ? [...lines].reverse().find((l) => l.text) : void 0;
    const sideOf = sidesOf(lines);
    const lang = lyricsLang(lines);
    const rate = songRate(lines.filter((l) => l.text !== ""), lang);
    const src = lines.filter((l, i) => !(l.text === "" && lines[i + 1] && lines[i + 1].t - l.t < 2.5));
    const lineRate = /* @__PURE__ */ new Map();
    if (EST.localW > 0) {
      const tl = src.filter((l) => l.text);
      const per = tl.map((l, i) => {
        const n = tl[i + 1];
        if (!n) return null;
        const syl = sylCount(l.text, lang), dt = n.t - l.t;
        return syl >= 4 && dt > 0.4 && dt < 12 ? dt / syl : null;
      });
      tl.forEach((l, i) => {
        const near = per.slice(Math.max(0, i - EST.localW), i + EST.localW + 1).filter((x) => x != null).sort((a, b) => a - b);
        if (near.length < 3) return;
        const loc = near[Math.floor((near.length - 1) * EST.localQ)] * EST.rateMul;
        if (loc > EST.localMin * rate) lineRate.set(l, Math.min(EST.localMax * rate, Math.min(0.6, loc)));
      });
    }
    const spans = /* @__PURE__ */ new Map();
    src.forEach((l, i) => {
      if (!l.text || l.end != null || !src[i + 1]) return;
      const k = norm(l.text);
      if (k.includes(" ")) (spans.get(k) || spans.set(k, []).get(k)).push(src[i + 1].t - l.t);
    });
    const repeatSpan = (l) => {
      const s = spans.get(norm(l.text));
      if (!s || s.length < 2) return Infinity;
      const [a, b] = [...s].sort((x, y) => x - y);
      return a >= 0.6 * b ? a : b;
    };
    for (let i = 0; i < src.length; i++) {
      const l = src[i];
      const next = src[i + 1];
      const nextT = next ? next.t : duration > l.t ? duration : l.t + 6;
      if (l.text === "") {
        if (nextT - l.t >= GAP_MIN - 1) items.push({ t: l.t, end: nextT, gap: true });
        continue;
      }
      let end = l.end != null && l.end > l.t ? Math.min(l.end, nextT) : nextT;
      let openGap = false;
      if (l.end == null && (!next || next.text !== "")) {
        const syl = sylCount(l.text, lang);
        const lastWord = l.words && l.words.length ? l.words[l.words.length - 1].t + 1.5 : 0;
        const sungEnd = Math.max(l.t + Math.max(2.5, syl * rate * 1.5 + 0.8), lastWord);
        if (nextT - sungEnd >= GAP_MIN + 1) {
          end = sungEnd;
          openGap = true;
        }
      }
      const ownEnd = Math.max(l.end ?? 0, ...(l.words || []).map((w) => w.end ?? 0));
      const until = next && next.text !== "" && ownEnd - nextT >= HOLD_MIN ? Math.min(ownEnd, nextT + HOLD_MAX) : void 0;
      const sungTo = until ?? end;
      let words4 = null;
      if (l.words && l.words.length) {
        const lw = l.words;
        words4 = lw.map((w, j) => {
          const nw = lw[j + 1];
          let we = w.end != null && w.end > w.t ? w.end : nw ? nw.t : sungTo;
          if (!nw && we - w.t > 2.5) we = w.t + Math.min(2.5, Math.max(0.4, sungTo - w.t));
          return { t: w.t, end: Math.max(we, w.t + 0.05), text: w.text, ...w.syl ? { syl: w.syl } : {} };
        });
        const ws2 = words4;
        backgroundFlags(ws2.map((w) => w.text)).forEach((b, j) => {
          if (b) ws2[j].bgTimed = true;
        });
      }
      const span = l.end == null ? repeatSpan(l) : Infinity;
      const est = words4 || l.fill ? null : l.borrowed && l.borrowed.length === (l.text.match(/\S+\s*/g) || []).length ? l.borrowed.map((w, j, a) => {
        if (w.bg) return { t: w.t, end: Math.max(w.t + 0.1, Math.min(sungTo, w.end)), text: w.text, bg: true };
        const nx = a.slice(j + 1).find((x) => !x.bg);
        return { t: w.t, end: nx ? nx.t : Math.min(sungTo, w.t + Math.max(0.4, syllables(w.text, lang) * rate + 0.3)), text: w.text };
      }) : estimateWords(l.text, l.t, span < end - l.t - 0.3 ? l.t + span : sungTo, lineRate.get(l) || rate, lang);
      const ws = words4 || est, lp = ws ? leadingParens(ws.map((w) => w.text)) : 0;
      if (ws && lp && lp < ws.length) {
        for (let j = 0; j < lp; j++) if (!ws[j].bg) ws[j].bgTimed = true;
      }
      items.push({ t: l.t, end, until, side: sideOf(l), speaker: l.speaker || "", text: l.text, tr: l.tr || "", who: l.who || "", sc: l.sc ?? null, fill: !!l.fill, words: words4, est });
      let gapped = false;
      if (l.end != null && next && next.t - l.end >= GAP_MIN && next.text !== "") {
        items.push({ t: l.end, end: next.t, gap: true });
        gapped = true;
      } else if (openGap) {
        items.push({ t: end, end: nextT, gap: true });
        gapped = true;
      }
      if (!gapped && music && mKey.has(l)) {
        const isLast = l === lastText;
        if (isLast ? music[MUSIC_END] : music[mKey.get(l)]) {
          const nt = isLast ? null : src.slice(i + 1).find((x) => x.text);
          const to = isLast ? duration : nt ? nt.t : 0;
          const from = words4 && words4.length ? Math.max(...words4.map((w) => w.end)) : l.end != null ? l.end : est && est.length ? Math.max(...est.map((w) => w.end)) : l.t + Math.max(2.5, sylCount(l.text, lang) * rate * 1.5 + 0.8);
          const nextGap = src[i + 1] && src[i + 1].text === "" && nextT - src[i + 1].t >= GAP_MIN - 1;
          if (!nextGap && to - from >= (isLast ? MUSIC_END_MIN : MUSIC_AFTER_MIN) && from > l.t) {
            const it = items[items.length - 1];
            if (it.end > from) it.end = from;
            items.push({ t: from, end: to, gap: true });
          }
        }
      }
    }
    if (items.length && items[0].t >= 4) items.unshift({ t: 0.6, end: items[0].t, gap: true });
    return items;
  }
  var HOLE_MIN = 12;
  function fillHoles(lines, full) {
    if (!full) return lines;
    const P = String(full).split(/\r?\n/).map((x) => sungPart(cleanText(x)) || "").filter((x) => x && !SECTION.test(x) && !/^[\[\(].*[\]\)]$/.test(x));
    const S = lines.map((_, i) => i).filter((i) => lines[i].text);
    const n = S.length, m = P.length;
    if (!n || m < n + 3 || n * m > 9e4) return lines;
    const same = (i, j) => lineLike(lines[S[i]].text, P[j]) >= 0.8;
    const W = m + 1, dp = new Uint16Array((n + 1) * W);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
      const k = i * W + j;
      dp[k] = Math.max(dp[k + W], dp[k + 1], same(i, j) ? dp[k + W + 1] + 1 : 0);
    }
    const pairs = [];
    for (let i = 0, j = 0; i < n && j < m; ) {
      const k = i * W + j;
      if (same(i, j) && dp[k] === dp[k + W + 1] + 1) {
        pairs.push([i, j]);
        i++;
        j++;
      } else if (dp[k + W] >= dp[k + 1]) i++;
      else j++;
    }
    const lang = lyricsLang(lines);
    const rate = songRate(lines.filter((l) => l.text), lang);
    const span = (text) => {
      for (let q4 = 0; q4 + 1 < n; q4++) {
        const a = lines[S[q4]], b = lines[S[q4 + 1]];
        if (lineLike(a.text, text) >= 0.8 && b.t - a.t > 0.5 && b.t - a.t < 8) return b.t - a.t;
      }
      return Math.max(1.2, sylCount(text, lang) * rate * 1.35 + 0.5);
    };
    const out = lines.map((l) => ({ ...l }));
    const adds = [];
    for (let q4 = 0; q4 + 1 < pairs.length; q4++) {
      const [ia, ja] = pairs[q4], [ib, jb] = pairs[q4 + 1];
      if (ib !== ia + 1 || jb - ja < 3) continue;
      const missing = P.slice(ja + 1, jb);
      const A = out[S[ia]], B = out[S[ib]], C = ib + 1 < n ? out[S[ib + 1]] : null;
      const need = missing.reduce((a, t) => a + span(t), 0);
      let from, to;
      if (B.t - A.t >= HOLE_MIN && B.t - A.t >= need * 0.5) {
        from = A.t + span(A.text);
        to = B.t;
      } else if (C && B.t - A.t < 8 && C.t - B.t >= HOLE_MIN + span(B.text)) {
        from = B.t;
        B.t = C.t - span(B.text);
        B.end = null;
        B.words = null;
        to = B.t;
      } else continue;
      if (to - from < 2) continue;
      const f = Math.min(1.35, (to - from) / need);
      let at = from;
      missing.forEach((text, k) => {
        adds.push({ t: at, end: null, text, words: null, fill: true, who: k === 0 ? "Not timed on LRCLIB" : "" });
        at += span(text) * f;
      });
    }
    if (!adds.length) return lines;
    return out.concat(adds).sort((x, y) => x.t - y.t);
  }
  function shiftLines(lines, sh) {
    if (!sh) return lines;
    const mv = (ws) => ws ? ws.map((w) => ({ ...w, t: w.t + sh, end: w.end != null ? w.end + sh : w.end, ...w.syl ? { syl: w.syl.map(([at, t]) => [at, t + sh]) } : {} })) : ws;
    return lines.map((l) => ({ ...l, t: l.t + sh, end: l.end != null ? l.end + sh : l.end, words: mv(l.words), borrowed: mv(l.borrowed) })).filter((l) => l.t >= 0);
  }
  function withAnchors(lines, r) {
    if (!r || !r.anchors || !r.anchors.length) return lines;
    const lang = lyricsLang(lines);
    return applyAnchors(lines, r.anchors, songRate(lines.filter((l) => l.text), lang), lang);
  }
  function emptyModel() {
    return { kind: "none", items: [], plain: [], hasWords: false, source: "", matchDuration: 0, trackId: 0, shift: 0, timingEnd: 0, fit: false };
  }
  function speakerKeys(lines) {
    const seen = /* @__PURE__ */ new Map();
    return lines.map((l) => {
      const k = norm(l.text || "");
      if (!k) return "";
      const n = (seen.get(k) || 0) + 1;
      seen.set(k, n);
      return k + "#" + n;
    });
  }
  var PLACE = /^v\d{1,4}$/;
  function setSpeakers(lines, set) {
    if (!set || !Object.keys(set).length) return lines;
    const keys = speakerKeys(lines), own = (i) => !!keys[i] && Object.prototype.hasOwnProperty.call(set, keys[i]);
    const out = lines.map((l, i) => {
      if (!own(i)) return l;
      const v = set[keys[i]];
      return PLACE.test(v) ? { ...l, agent: v, handSide: true, speaker: "" } : { ...l, speaker: v };
    });
    const order = [...new Set(out.filter((l) => l.text && l.speaker).map((l) => norm(l.speaker)))];
    const placed = new Set(out.filter((l) => l.text && l.handSide && !inMiddle(l.agent)).map((l) => l.agent));
    let prev = "";
    return out.map((l, i) => {
      if (!l.text) {
        prev = "";
        return l;
      }
      if (l.handSide) {
        prev = "";
        return l.fill ? l : { ...l, who: "", sc: placed.size >= 2 && !inMiddle(l.agent) ? (Number(l.agent.slice(1)) - 1) % 4 : null };
      }
      const s = l.speaker ? norm(l.speaker) : "";
      const first = !!s && s !== prev;
      prev = s;
      if (l.fill) return l;
      if (!s) return l.sc === -1 && !own(i) ? l : { ...l, who: "", sc: null };
      return { ...l, who: first ? l.speaker : "", sc: order.length >= 2 ? order.indexOf(s) % 4 : null };
    });
  }
  var asShown = (lines, r, media) => fillHoles(borrowedTr(splitTranslations(singerLabels(dropMarks(shiftLines(lines, r.shift || 0)), r, media), true), r), r.full);
  function shownLines(r, media) {
    let lines = [];
    try {
      lines = r.lyricsfile && parseLyricsfile(r.lyricsfile)?.lines || [];
    } catch {
    }
    if (!lines.length && r.syncedLyrics) lines = parseLRC(r.syncedLyrics);
    return asShown(withAnchors(applyMoves(lines, r.moves), r), r, media);
  }
  function buildLyrics(r, media, speakers, music) {
    const lyr = emptyModel();
    lyr.matchDuration = r && r.duration ? r.duration : 0;
    lyr.trackId = r && r.id ? r.id : 0;
    lyr.shift = r && r.shift ? r.shift : 0;
    lyr.timingEnd = r && hasSynced(r) ? timingEnd(r) : 0;
    lyr.fit = !!(r && r.fit);
    if (r && r.unison) lyr.credit = r.unison;
    if (r && r.mine) lyr.mine = r.mine;
    if (!r) return lyr;
    if (r.instrumental) {
      lyr.kind = "instrumental";
      return lyr;
    }
    const dur = media.duration || r.duration || 0;
    const prep = (lines) => buildItems(setSpeakers(r.joined ? shiftLines(joinedLines(lines, r), r.shift || 0) : asShown(lines, r, media), speakers), dur, music);
    let lfPlain = null;
    if (r.lyricsfile) {
      try {
        const lf = parseLyricsfile(r.lyricsfile);
        if (lf && lf.instrumental) {
          lyr.kind = "instrumental";
          return lyr;
        }
        if (lf && !lf.lines.length && lf.plain) lfPlain = lf.plain;
        if (lf && lf.lines.length) {
          lyr.items = prep(withAnchors(applyMoves(lf.lines, r.moves), r));
          lyr.hasWords = lyr.items.some((x) => x.words);
          lyr.kind = "synced";
          lyr.source = "lyricsfile";
          return lyr;
        }
      } catch (e) {
        console.warn("Lyricsfile parse failed, falling back to LRC", e);
      }
    }
    if (r.syncedLyrics) {
      const lines = withAnchors(applyMoves(parseLRC(r.syncedLyrics), r.moves), r);
      if (lines.length) {
        lyr.items = prep(lines);
        lyr.hasWords = lyr.items.some((x) => x.words);
        lyr.kind = "synced";
        lyr.source = "lrc";
        return lyr;
      }
    }
    const plain3 = r.plainLyrics || lfPlain;
    if (plain3) {
      lyr.plain = splitTranslations(String(plain3).split(/\r?\n/).flatMap((t) => {
        const s = sungPart(cleanText(t));
        return s == null ? [] : [{ text: s }];
      }), false);
      lyr.kind = "plain";
      return lyr;
    }
    return lyr;
  }

  // src/clock.ts
  var MAX_LEAD = 0.5;
  var MAX_SLEW = 0.15;
  var SNAP_ERR = 1.2;
  var SEEK_JUMP = 2.5;
  var DRIFT = 2e-3;
  var EXACT_SPAN = 0.05;
  var WHOLE_SPAN = 1.08;
  var PlaybackClock = class {
    playing = false;
    has = false;
    intCount = 0;
    quantized = false;
    L = 0;
    U = 0;
    refT = 0;
    // lower / upper bound for the position at refT
    reanchor = false;
    // after a pause: the next report starts fresh
    contra = 0;
    // reports in a row that contradict the lower bound (a small rewind)
    c = 0;
    cT = 0;
    // displayed clock
    /** When it returns true, the clock may jump straight to the estimate (nothing visible would jump). */
    snapOK = () => true;
    elapsed(fromT, now) {
      return this.playing ? (now - fromT) / 1e3 : 0;
    }
    advance(now) {
      const el3 = this.elapsed(this.refT, now);
      if (el3) {
        this.L += el3 * (1 - DRIFT);
        this.U += el3 * (1 + DRIFT);
      }
      this.refT = now;
    }
    target(now) {
      if (!this.has) return 0;
      const el3 = this.elapsed(this.refT, now);
      const L2 = this.L + el3 * (1 - DRIFT), U = this.U + el3 * (1 + DRIFT);
      return Math.max(0, L2 + Math.min(MAX_LEAD, Math.max(0, (U - L2) / 2)));
    }
    /** A new song: start from its beginning (or the given position). */
    reset(position = 0, now) {
      this.has = false;
      this.intCount = 0;
      this.quantized = false;
      this.contra = 0;
      this.reanchor = false;
      this.observeAt(position, now);
      this.intCount = 0;
      this.c = this.target(now);
      this.cT = now;
    }
    /** Playing / paused. */
    setPlaying(p, now) {
      if (p === this.playing) return;
      this.advance(now);
      this.position(now);
      this.playing = p;
      this.cT = now;
      if (p) this.reanchor = true;
    }
    /** A position report P (seconds) as the player gave it, read `age` seconds before `now`. */
    observeAt(P, now, age = 0) {
      if (!Number.isFinite(P)) return;
      const isInt = Math.abs(P - Math.round(P)) < 1e-6;
      P = Math.max(0, P + (this.playing ? Math.max(0, age) : 0));
      this.intCount = isInt ? this.intCount + 1 : 0;
      if (!isInt) this.quantized = false;
      else if (this.intCount >= 3) this.quantized = true;
      this.advance(now);
      const ub = P + (this.quantized ? WHOLE_SPAN : EXACT_SPAN);
      const fresh = () => {
        this.L = P;
        this.U = ub;
        this.reanchor = false;
        this.contra = 0;
      };
      if (!this.has) {
        this.has = true;
        fresh();
        return;
      }
      if (this.reanchor || Math.abs(P - this.L) > SEEK_JUMP || ub < this.L - 0.3) {
        fresh();
        return;
      }
      if (ub < this.L + 0.02) {
        if (++this.contra >= 2) {
          fresh();
          return;
        }
      } else this.contra = 0;
      if (P > this.L) this.L = P;
      if (ub < this.U) this.U = ub;
      if (this.U < this.L + 0.03) this.U = this.L + 0.03;
    }
    /** Song position in seconds, as shown: smooth while playing. */
    position(now) {
      const target = this.target(now);
      if (!this.playing) {
        this.c = target;
        this.cT = now;
        return target;
      }
      const dt = Math.max(0, (now - this.cT) / 1e3);
      this.cT = now;
      let c = this.c + dt;
      const err = target - c;
      if (Math.abs(err) > SNAP_ERR || Math.abs(err) > 0.02 && this.snapOK(c)) c = target;
      else if (Math.abs(err) > 5e-3) c += Math.max(-MAX_SLEW * dt, Math.min(MAX_SLEW * dt, err * 2.5 * dt));
      this.c = c;
      return c;
    }
  };

  // src/picker.ts
  var WINDOW = 50;
  function refit(r, a2, b2) {
    const f = r.fit, L2 = parseLRC(r.syncedLyrics || "").filter((l) => l.text);
    return { ...r, alts: void 0, picked: void 0, syncedLyrics: lrcOf(L2.map((l) => l.text), L2.map((l) => (l.t - f.b) / f.a * a2 + b2)), fit: { ...f, a: a2, b: b2 } };
  }
  function score(times, ts, os, pre) {
    const n = ts.length, T0 = ts[0] + 1.5, T1 = ts[n - 1] - 1;
    const use = [];
    for (let i = 0; i < times.length; i++) {
      const t = times[i];
      if (t < T0 + 0.5 || t > T1 - 0.5) continue;
      const gap = i ? t - times[i - 1] : 3;
      use.push([t, 0.4 + Math.min(1, Math.max(0, gap - 1.5) / 1.5)]);
    }
    if (use.length < 4) return null;
    const meanIn = (a, b) => {
      const i = lowerBound(ts, a), j = lowerBound(ts, b);
      return j > i ? (pre[j] - pre[i]) / (j - i) : 0;
    };
    const peakIn = (a, b) => {
      let m = 0;
      for (let i = lowerBound(ts, a); i < n && ts[i] <= b; i++) if (os[i] > m) m = os[i];
      return m;
    };
    let best = 0;
    for (let d = -0.2; d <= 0.2001; d += 0.05) {
      let sc = 0, W = 0;
      for (const [t, w] of use) {
        const x = t + d;
        sc += w * peakIn(x - 0.04, x + 0.09) / (meanIn(x - 1.2, x + 1.2) + 1e-6);
        W += w;
      }
      best = Math.max(best, sc / W);
    }
    return best;
  }
  var VersionPicker = class {
    list = null;
    cur = 0;
    key = "";
    lastEval = 0;
    wins = [];
    since = 0;
    ts = [];
    os = [];
    slow = 0;
    /** What happened last, for the test log. Never holds lyrics. */
    note = "";
    d;
    constructor(deps) {
      this.d = deps;
    }
    /** Is there more than one timing to choose between, so audio levels are worth sending? */
    get wanted() {
      return !!this.list;
    }
    stop() {
      this.list = null;
      this.ts = [];
      this.os = [];
      this.slow = 0;
      this.wins = [];
    }
    /** The song's lyrics were chosen: collect the timings to compare. */
    start(r, key) {
      this.stop();
      this.key = key;
      this.cur = 0;
      this.since = this.d.perfNow();
      this.note = "";
      if (!r || r.picked || !timedLines(r).length) return;
      const D = this.d.media.duration, dur = r.duration || 0;
      const list = [r, ...r.alts || []].map((x) => ({ r: x, times: lineTimes(x).map((t) => t + (x.shift || 0)) }));
      const diff = D > 0 && dur > 0 ? Math.round((D - dur) * 10) / 10 : 0;
      if (!r.fit && !r.shift && Math.abs(diff) > 3 && Math.abs(diff) <= 25 && !list.some((v) => (v.r.duration || 0) > 0 && Math.abs((v.r.duration || 0) - D) <= 3)) {
        list.push({ r: { ...r, alts: void 0, shift: diff }, times: lineTimes(r).map((t) => t + diff) });
      }
      const k = D > 0 && dur > 0 ? D / Math.max(dur, timingEnd(r) + 3) : 1;
      if (!r.fit && !r.shift && Math.abs(diff) > 25 && k >= 0.7 && k <= 1.4 && !this.d.store.get("nofit:" + key)) {
        const L2 = timedLines(r), v = { ...fitRecord(r, r, L2.map((l) => l.text), L2.map((l) => l.t), k, 0, null, D), votes: r.votes };
        if (L2.length && L2[L2.length - 1].t * k <= D - 1) list.push({ r: v, times: lineTimes(v) });
      }
      if (r.fit && r.fit.cands) {
        for (const [a, b] of r.fit.cands) {
          if (Math.abs(a - r.fit.a) < 5e-3 && Math.abs(b - r.fit.b) < 0.3) continue;
          const v = refit(r, a, b);
          list.push({ r: v, times: lineTimes(v) });
        }
      }
      if (list.length > 1) {
        this.list = list;
        this.note = "comparing " + list.length + " timings";
      }
    }
    /** Vocal-range loudness readings at song positions t (seconds). */
    push(times, levels) {
      if (!this.list) return;
      for (let i = 0; i < times.length; i++) {
        const e = levels[i];
        if (!(e > 0)) continue;
        const o = Math.max(0, e - this.slow);
        this.slow += (e - this.slow) * 0.06;
        const t = times[i];
        if (this.ts.length && t < this.ts[this.ts.length - 1] - 0.5) {
          this.ts = [];
          this.os = [];
        }
        this.ts.push(t);
        this.os.push(o);
      }
      if (this.ts.length > 4e3 || this.ts.length && this.ts[0] < this.ts[this.ts.length - 1] - WINDOW) {
        const last = this.ts[this.ts.length - 1];
        let k = 0;
        while (k < this.ts.length && this.ts[k] < last - WINDOW) k++;
        this.ts.splice(0, k);
        this.os.splice(0, k);
      }
      this.tick();
    }
    tick() {
      const list = this.list, now = this.d.perfNow();
      if (!list) return;
      if (now - this.since > 15e4) {
        this.list = null;
        this.note = "no clear answer, keeping the first timing";
        return;
      }
      if (now - this.lastEval < 5e3) return;
      this.lastEval = now;
      const ts = this.ts, os = this.os, n = ts.length;
      if (n < 300 || ts[n - 1] - ts[0] < 20) return;
      const pre = new Float64Array(n + 1);
      for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + os[i];
      const scores = list.map((v) => score(v.times, ts, os, pre));
      if (scores.some((x) => x === null)) return;
      const vals = scores;
      const order = vals.map((x, i) => [x, i]).sort((a, b) => b[0] - a[0]);
      this.note = "scores " + vals.map((x) => x.toFixed(2)).join(" / ");
      const clear = order[0][0] >= order[1][0] * 1.2 && (order[0][1] === this.cur || order[0][0] >= vals[this.cur] * 1.3);
      this.wins.push(clear ? order[0][1] : -1);
      if (this.wins.length > 5) this.wins.shift();
      const same = (k) => this.wins.length >= k && this.wins.slice(-k).every((w) => w >= 0 && w === this.wins[this.wins.length - 1]);
      if (!same(3)) return;
      let win = this.wins[this.wins.length - 1];
      const vc = list[this.cur].r.votes || 1, vw = list[win].r.votes || 1;
      if (win !== this.cur && vc >= vw + 2) {
        this.list = null;
        this.note = "kept: more uploads agree";
        return;
      }
      if (win !== this.cur && list[win].r.bulk && !list[this.cur].r.bulk) {
        this.list = null;
        this.note = "kept: the other timing is a bulk copy";
        return;
      }
      if (win !== this.cur && vc > vw && !(same(5) && order[0][1] === win && order[0][0] >= vals[this.cur] * 1.5)) return;
      let chosen = list[win].r, others = list.filter((_, i) => i !== win).map((v) => v.r);
      if (!hasWordTiming(chosen) && !chosen.fit) {
        const k = list.findIndex((v, i) => i !== win && hasWordTiming(v.r) && !v.r.fit && closeTiming(v.r, chosen));
        if (k >= 0) {
          const w = list[k].r, o = textOffset(w, chosen);
          const sh = Math.round(((chosen.shift || 0) + (o ? o.med : 0)) * 100) / 100;
          others = list.filter((_, i) => i !== k).map((v) => v.r);
          chosen = { ...w, shift: Math.abs(sh) >= 0.05 ? sh : void 0 };
          if (k === this.cur && Math.abs((chosen.shift || 0) - (w.shift || 0)) < 0.05) {
            win = k;
            chosen = w;
          } else win = -1;
        }
      }
      this.note = win === this.cur ? "kept the first timing" : "switched timing";
      if (win !== this.cur) this.d.apply(chosen);
      const saved = slimOf(chosen);
      saved.alts = others.map(slimOf);
      saved.picked = true;
      saved.altv = ALT_VERSION;
      const D = this.d.media.duration;
      this.d.store.set(this.key, { hit: true, at: this.d.now(), r: saved, durFor: D > 0 ? Math.round(D) : 0, ws: SPLIT_VERSION, wv: WORD_VERSION });
      this.list = null;
    }
  };

  // src/engine.ts
  var FIXES = ["early", "late", "long", "fast", "again"];
  var letterKey = (w) => w.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  function wordNamed(words4, word, pos) {
    const k = typeof word === "string" ? letterKey(word) : "";
    if (!words4 || !k) return -1;
    const p = Math.round(Number(pos)) - 1;
    if (p >= 0 && p < words4.length && letterKey(words4[p].text) === k) return p;
    return words4.findIndex((w) => letterKey(w.text) === k);
  }
  function sameWordIn(shown, at, words4) {
    const key = (w) => letterKey(toLatin(w));
    const k = key(shown[at] || "");
    if (!k) return -1;
    let n = 0;
    for (let j = 0; j < at; j++) if (key(shown[j]) === k) n++;
    for (let j = 0; j < words4.length; j++) if (key(words4[j]) === k && n-- === 0) return j;
    return -1;
  }
  var LINE_LEAD = 0.15;
  var RETRY_AFTER = [10, 30, 60, 120];
  var TR_VERSION = 7;
  var OLDEST_TR = 6;
  var PREPARE_AFTER_S = 15;
  var TRANSLATE_AHEAD_S = 60;
  var EXPLAIN_LIMIT_MS2 = 9e4;
  var LENT_WAIT_MS = 4e3;
  var LENDERS = ["LRCLIB", "Better Lyrics", "lrc.red"];
  var NOTES_LIMIT_MS = 6e4;
  var useful = (text, tr2) => text && tr2 && !sameLine(text, tr2) ? tr2 : "";
  var textItemsOf = (m) => m.kind === "plain" ? m.plain : m.items.filter((it) => !it.gap);
  var trackKey = (artist, title) => (artist + "|" + title).toLowerCase();
  var keyOf = (track, artist, title) => track && typeof track.key === "string" && track.key.includes("|") ? track.key.toLowerCase() : trackKey(artist, title);
  var shortHash = (text) => {
    let h = 5381;
    for (let i = 0; i < text.length; i++) h = h * 33 + text.charCodeAt(i) >>> 0;
    return h.toString(36);
  };
  var joinedRow = (row) => {
    const lead = row.match(/^(?:\s*\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\])*/)[0], rest = row.slice(lead.length);
    const clean = rest.replace(/\s*\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]\s*/g, " ");
    return clean === rest ? row : lead + clean.trim();
  };
  var LRC_TIME = /^\s*\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/;
  var lrcTime = (t) => {
    const c = Math.max(0, Math.round(t * 100));
    return `[${String(Math.floor(c / 6e3)).padStart(2, "0")}:${String(Math.floor(c / 100) % 60).padStart(2, "0")}.${String(c % 100).padStart(2, "0")}]`;
  };
  function repeatsOf(words4) {
    if (words4.length < 2) return 1;
    const m = /^\(?\s*[x×]\s*(\d+)\s*\)?$/i.exec(words4[words4.length - 1].trim());
    const n = m ? Number(m[1]) : 1;
    return n >= 2 && n <= 8 && words4.slice(0, -1).some((w) => new RegExp("\\p{L}", "u").test(w)) ? n : 1;
  }
  var wordEnds = (e, n) => Array.isArray(e) ? Array.from({ length: n }, (_, j) => typeof e[j] === "number" && Number.isFinite(e[j]) ? e[j] : null) : Array.from({ length: n }, (_, j) => j === n - 1 && typeof e === "number" && Number.isFinite(e) ? e : null);
  var withEnds = (st, en) => st.map((t, j) => {
    const e = en[j], next = st.slice(j + 1).find((x) => x != null);
    return { t, end: t != null && e != null && e > t && (next == null || e <= next) ? e : null };
  });
  var wordKey2 = (w) => w.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  var timeFor = (w, was, now) => w.syl && was.trim() !== now.trim() ? { t: w.t, end: w.end } : { ...w };
  var SUNG_PER_LETTER = 0.12;
  var REBROKEN_MAX = 4;
  var REBROKEN_LIKE = 0.7;
  function carryLines(oldLines, oldTimed, newLines) {
    const wordsIn2 = (ls, i) => wordsOf(ls[i]).map((text, at) => ({ key: wordKey2(text), line: i, at, text })).filter((w) => w.key);
    const olds = oldLines.map((_, i) => i).filter((i) => !HEADING.test(oldLines[i])), news = newLines.map((_, i) => i).filter((i) => !HEADING.test(newLines[i]));
    const ow = olds.map((i) => wordsIn2(oldLines, i)), nw = news.map((i) => wordsIn2(newLines, i));
    const out = newLines.map(() => ({ timed: null, from: -1, to: -1 }));
    const common = (n, o) => {
      const L2 = Array.from({ length: n.length + 1 }, () => new Array(o.length + 1).fill(0)), pairs = [];
      for (let a = n.length - 1; a >= 0; a--) for (let b = o.length - 1; b >= 0; b--)
        L2[a][b] = n[a].key === o[b].key ? L2[a + 1][b + 1] + 1 : Math.max(L2[a + 1][b], L2[a][b + 1]);
      for (let a = 0, b = 0; a < n.length && b < o.length; ) {
        if (n[a].key === o[b].key) pairs.push([n[a++], o[b++]]);
        else if (L2[a + 1][b] >= L2[a][b + 1]) a++;
        else b++;
      }
      return pairs;
    };
    const take = (pairs) => {
      for (const [n, o] of pairs) {
        const l = out[n.line], ot = oldTimed[o.line];
        if (l.from < 0) l.from = o.line;
        l.to = o.line;
        if (!ot || ot.length !== wordsOf(oldLines[o.line]).length || ot[o.at].t == null) continue;
        l.timed ??= wordsOf(newLines[n.line]).map(() => ({ t: null, end: null }));
        l.timed[n.at] = timeFor(ot[o.at], o.text, n.text);
      }
    };
    const rebroken = (i, j) => {
      const joined = (ws, from, n) => ws.slice(from, from + n).flat();
      const sizes = [];
      for (let n = 1; n <= REBROKEN_MAX && i + n <= nw.length; n++) for (let o = 1; o <= REBROKEN_MAX && j + o <= ow.length; o++) if (n + o > 2) sizes.push([n, o]);
      sizes.sort((x, y) => x[0] + x[1] - y[0] - y[1]);
      for (const [n, o] of sizes) {
        const a = joined(nw, i, n), b = joined(ow, j, o);
        if (a.length > 1 && a.length === b.length && a.every((w, k) => w.key === b[k].key)) return { n, o, pairs: a.map((w, k) => [w, b[k]]) };
      }
      const share = (a, b, pairs) => pairs.length / Math.max(1, a.length, b.length);
      let best = null, most = Math.max(REBROKEN_LIKE, share(nw[i], ow[j], common(nw[i], ow[j])) + 0.1);
      for (const [n, o] of sizes) {
        if (n > 1 && o > 1) continue;
        const a = joined(nw, i, n), b = joined(ow, j, o), pairs = common(a, b), like = share(a, b, pairs);
        const all = n > 1 ? new Set(pairs.map((x) => x[0].line)).size === n : new Set(pairs.map((x) => x[1].line)).size === o;
        if (all && like >= most) {
          best = { n, o, pairs };
          most = like + 0.01;
        }
      }
      return best;
    };
    const every = (ls, on) => on.flatMap((line) => wordsOf(ls[line]).map((t, at) => ({ key: t.trim(), line, at, text: t })));
    const was = every(oldLines, olds), now = every(newLines, news);
    if (was.length === now.length && was.every((w, k) => w.key === now[k].key)) {
      take(now.map((w, k) => [w, was[k]]));
      return out;
    }
    let p = 0;
    for (let i = 0; i < news.length; i++) {
      const l = newLines[news[i]];
      for (let j = p; j < Math.min(olds.length, p + 6); j++) {
        const o = oldLines[olds[j]], same = norm(o) === norm(l), cut = same ? null : rebroken(i, j);
        if (cut) {
          take(cut.pairs);
          i += cut.n - 1;
          p = j + cut.o;
          break;
        }
        if (!same && !(lineLike(o, l) >= 0.5)) continue;
        take(common(nw[i], ow[j]));
        p = j + 1;
        break;
      }
    }
    return out;
  }
  var timerLines = (s) => s.lines.map((_, i) => s.starts[i].some((t) => t != null) ? s.starts[i].map((t, j) => {
    const end = t != null ? s.ends[i][j] : null, o = s.was[i]?.[j];
    return { t, end, ...o && o.syl && o.t === t && o.end === end ? { syl: o.syl } : {} };
  }) : null);
  var PICK_BEFORE_S = 0.5;
  function bracketVoice(words4) {
    let depth = 0;
    const f = words4.map((p) => {
      const w = p.trim();
      if (w.startsWith("(")) depth++;
      const inside = depth > 0;
      if (/\)[,.!?;:…"'’]*$/.test(w)) depth = Math.max(0, depth - 1);
      return inside;
    });
    return f.every(Boolean) ? f.map(() => false) : f;
  }
  var PART_MIN_S = 0.1;
  function withParts(ws, parts, next) {
    if (!parts) return ws;
    return ws.map((w, j) => {
      const p = parts[j];
      if (w.t == null || !p || Math.abs(p.t - w.t) > 0.021) return w;
      const after = ws.slice(j + 1).find((x) => x.t != null)?.t ?? null;
      const last = p.syl[p.syl.length - 1][1];
      const end = w.end ?? after ?? Math.max(last + PART_MIN_S, Math.min(next ?? Infinity, last + PART_LAST_S));
      const syl = p.syl.filter(([, t]) => end - t >= PART_MIN_S - 1e-6);
      return syl.length ? { t: w.t, end: w.end ?? (after == null ? Math.round(end * 100) / 100 : null), syl } : w;
    });
  }
  var PART_LAST_S = 0.6;
  var partsKey = (ws) => JSON.stringify((ws || []).map((w) => w.syl || []));
  function partsMoved(was, now) {
    const old = JSON.parse(was);
    return (now || []).some((p, j) => (p ? p.syl : []).some(([at, t]) => {
      const o = old[j]?.find(([a]) => a === at);
      return !o || Math.abs(o[1] - t) >= 0.1;
    }));
  }
  function withSyllables(ws, words4, heard, next, lang) {
    if (!heard) return ws;
    return ws.map((w, j) => {
      if (w.t == null) return w;
      const syl = syllablesHeard(words4[j], w.t, w.end ?? ws.slice(j + 1).find((x) => x.t != null)?.t ?? next, heard[j], lang);
      return syl ? { ...w, syl } : w;
    });
  }
  function mergeAnswer(lines, starts, ends, old, oldAi, marked, keep, letters, parts) {
    const lang = lyricsLang(lines.map((text) => ({ text })));
    const onlyMarked = marked.size > 0 && !!old;
    const fresh = (i) => {
      const st = starts[i], words4 = wordsOf(lines[i]), n = words4.length;
      if (!st || st.length !== n || !st.some((t) => t != null)) return null;
      const next = starts.slice(i + 1).map((l) => (l || []).find((t) => t != null)).find((t) => t != null) ?? null;
      const ws = withParts(withSyllables(withEnds(st, wordEnds(ends ? ends[i] : null, n)), words4, letters?.[i], next, lang), parts?.[i], next);
      return ws.map((w, j) => {
        const o = old?.[i]?.length === n ? old[i][j] : null;
        return !w.syl && o && o.syl && o.t === w.t && o.end === w.end ? { ...w, syl: o.syl } : w;
      });
    };
    const pick4 = (i, near) => {
      if (old && keep(i)) return old[i];
      if (onlyMarked && !marked.has(i) && !near.has(i) && old[i]) return old[i];
      return fresh(i) ?? (old && (oldAi || !marked.has(i)) ? old[i] : null);
    };
    const voices = lines.map((l) => bracketVoice(wordsOf(l)));
    const inOrder = (ls) => {
      let last = -Infinity;
      for (let i = 0; i < ls.length; i++) for (let j = 0; j < (ls[i] || []).length; j++) {
        const w = ls[i][j];
        if (w.t == null || voices[i][j]) continue;
        if (w.t < last) return false;
        last = w.t;
      }
      return true;
    };
    let picked = lines.map((_, i) => pick4(i, /* @__PURE__ */ new Set()));
    if (onlyMarked && !inOrder(picked)) {
      const near = /* @__PURE__ */ new Set();
      for (const q4 of marked) for (let d = -2; d <= 2; d++) if (d) near.add(q4 + d);
      picked = lines.map((_, i) => pick4(i, near));
      if (!inOrder(picked)) picked = lines.map((_, i) => old && keep(i) ? old[i] : fresh(i) ?? (old ? old[i] : null));
    }
    return picked;
  }
  var clockOf = (t) => {
    const c = Math.max(0, Math.round(t * 100) / 100);
    return Math.floor(c / 60) + ":" + (c % 60).toFixed(2).padStart(5, "0");
  };
  var OFFER_MAX = 10;
  var lengthText = (s) => {
    const r = Math.round(s || 0);
    return s && s > 0 ? Math.floor(r / 60) + ":" + String(r % 60).padStart(2, "0") : "";
  };
  var choiceKeyOf = (r) => String(r.id) + (hasWordTiming(r) ? ":w" : hasSynced(r) ? ":l" : ":p");
  var SHARED_LENGTH_S = 3;
  var SHARED_AGAIN_MS = 5 * 6e4;
  var AMLL_AGAIN_MS = 65 * 1e3;
  var SITE_SOURCES = ["LRCLIB", "Better Lyrics", "Unison", "lrc.red", "AMLL TTML DB"];
  var sourceOf = (r) => r.joined ? joinedName(r) : r.yourWords ? "Your lyrics" : r.aiWritten ? "The AI’s words" : r.mine ? "Your timing" : !r.unison ? "LRCLIB" : r.unison.lrcred ? "lrc.red" : r.unison.amll != null ? "AMLL TTML DB" : r.unison.api ? "Better Lyrics" : "Unison";
  function timingTypeOf(r) {
    if (r.instrumental && !hasSynced(r) && !r.plainLyrics) return "instrumental";
    const t = r.unison ? r.unison.timing : hasWordTiming(r) ? "word" : hasSynced(r) ? "line" : "plain";
    return t === "syllable" ? "word" : t;
  }
  function timingText(r) {
    const t = r.unison ? r.unison.timing : hasWordTiming(r) ? "word" : hasSynced(r) ? "line" : "plain";
    if (r.joined && new Set(r.joined.parts.map((p) => p.timing)).size > 1) return "partly timed by word";
    if (r.fit) return "timing fitted from another version";
    if (t === "plain") return r.instrumental ? "instrumental" : "not timed";
    return "timed by " + t;
  }
  var emptyModel2 = (kind) => ({ kind, items: [], plain: [], hasWords: false, source: "", matchDuration: 0, trackId: 0, shift: 0, timingEnd: 0, fit: false });
  var UNISON_GRACE_MS = 1200;
  function otherSongsWords(r, others) {
    if (!r || r.unison || r.mine || r.yourWords || r.aiWritten) return false;
    const words4 = (x) => new Set(textLines(x).join(" ").toLowerCase().normalize("NFKD").replace(new RegExp("\\p{M}", "gu"), "").match(/[\p{L}\p{N}']+/gu) || []);
    const mine = words4(r);
    if (mine.size < 8) return false;
    const known = others.filter((o) => !!o && o !== r).map(words4).filter((w) => w.size >= 8);
    if (!known.length) return false;
    const share = (o) => {
      let n = 0;
      for (const w of mine) if (o.has(w)) n++;
      return n / (mine.size + o.size - n);
    };
    return known.every((o) => share(o) < 0.25);
  }
  var SEARCH_AGAIN_GAP_MS = 1e4;
  var videoIdOf = (track) => {
    const v = String(track && track.videoId || "");
    return /^[\w-]{6,20}$/.test(v) ? v : "";
  };
  var LyricsEngine = class _LyricsEngine {
    store;
    lrclib;
    gemini;
    unison;
    betterApi;
    lrcRed;
    amll;
    finder;
    /** Every lyrics found for the song playing, to choose from, as the sources answer (null: none yet). */
    choices = null;
    /** Some source hasn't answered yet (the choices may grow). */
    gathering = false;
    /** The lyrics shown are the ones the person picked for this song. */
    ownPick = false;
    offered = null;
    // The sources' answers last offered, to offer again when the person's own lyrics or timing change.
    lastOffer = null;
    // Songs the person asked the AI to write the words of over a source's lyrics: they show as their pick.
    writeOver = /* @__PURE__ */ new Set();
    clock = new PlaybackClock();
    picker;
    media = { title: "", artist: "", album: "", duration: 0 };
    /** Song key ('' when nothing plays). */
    key = "";
    model = emptyModel2(null);
    showing = null;
    // the record behind the model
    options = { translateTo: "English", showTranslations: true, offsetMs: 0, latinLetters: false, latinLook: "auto", latinOff: [], lineByLine: false, syllables: true, speakerColours: true, letterEffect: "off" };
    tr = { key: "", on: null };
    asking = /* @__PURE__ */ new Set();
    // songs whose translation the person is waiting for
    trFill = null;
    searchedAgainAt = -Infinity;
    ctl = null;
    timer = 0;
    recheckKey = "";
    lengthWaits = [];
    // (what to do once this song's length is known)
    asked = null;
    // Stays on from song to song once Translate is pressed, until Original is.
    trFollow = false;
    upcoming = null;
    upcomingMedia = { title: "", artist: "", album: "", duration: 0 };
    upcomingFinder;
    prep = null;
    preparedKey = "";
    trAhead = null;
    trAheadAsked = "";
    // The lines each has a translation for, whichever source's lyrics are shown (see lend), and their answers to come.
    lent = null;
    lentFrom = /* @__PURE__ */ new WeakMap();
    // whose translation is under lyrics that had none
    // Lyrics reported as wrong are hidden for the rest of that play.
    reportedKey = "";
    /** Set by the host: sends a report about an LRCLIB upload, and says whether LRCLIB took it. */
    reporter = null;
    now;
    perfNow;
    onChange;
    onNotice;
    debounceMs;
    fetchFn;
    constructor(o = {}) {
      this.fetchFn = o.fetch || ((url, init) => globalThis.fetch(url, init));
      this.now = o.now || (() => Date.now());
      this.perfNow = o.perfNow || (() => performance.now());
      this.onChange = o.onChange || (() => {
      });
      this.onNotice = o.onNotice || (() => {
      });
      this.debounceMs = o.debounceMs ?? 150;
      this.store = new Store(o.storage);
      this.lrclib = new Lrclib({ fetch: o.fetch, now: this.now, base: o.lrclibBase });
      this.gemini = new Gemini(this.store, { fetch: o.fetch, now: this.now });
      this.unison = new Unison(this.store, { fetch: o.fetch, now: this.now, durationWaitMs: o.durationWaitMs });
      this.betterApi = new BetterLyricsApi(this.store, { fetch: o.fetch, now: this.now, durationWaitMs: o.durationWaitMs });
      this.lrcRed = new LrcRed(this.store, { fetch: o.fetch, now: this.now, durationWaitMs: o.durationWaitMs });
      this.amll = new Amll(this.store, { fetch: o.fetch, now: this.now, durationWaitMs: o.durationWaitMs });
      this.finder = new Finder({ lrclib: this.lrclib, store: this.store, gemini: this.gemini, media: this.media, now: this.now, durationWaitMs: o.durationWaitMs });
      this.upcomingFinder = new Finder({ lrclib: this.lrclib, store: this.store, gemini: this.gemini, media: this.upcomingMedia, now: this.now, durationWaitMs: o.durationWaitMs });
      this.picker = new VersionPicker({
        store: this.store,
        media: this.media,
        perfNow: this.perfNow,
        now: this.now,
        apply: (r) => {
          this.showing = r;
          this.model = this.build(r);
          this.applyCachedTr();
          this.onChange("lyrics");
        }
      });
      this.clock.snapOK = (c) => this.snapOK(c);
      const prune = setTimeout(() => {
        try {
          this.store.prune(0);
        } catch {
        }
      }, 2e4);
      prune.unref?.();
    }
    /* ---------- host input ---------- */
    setTrack(track) {
      const title = cleanText(track && track.title);
      const artist = cleanText(track && track.artist);
      const album = cleanText(track && track.album);
      const duration = track && Number(track.duration) > 0 ? Number(track.duration) : 0;
      const videoId = videoIdOf(track);
      if (!title) {
        this.endTrack();
        return;
      }
      const key = keyOf(track, artist, title);
      if (key === this.key) {
        if (album) this.media.album = album;
        if (videoId) this.media.videoId = videoId;
        if (duration > 0 && Math.abs(duration - this.media.duration) > 0.5) {
          const had = this.media.duration > 0;
          this.media.duration = duration;
          if (!had) {
            this.durationKnown();
            for (const go of this.lengthWaits.splice(0)) go();
          }
          this.onChange("track");
        }
        return;
      }
      this.key = key;
      this.lengthWaits.length = 0;
      this.reportedKey = "";
      this.dropChoices();
      this.ownPick = false;
      this.stopTiming();
      this.picker.stop();
      Object.assign(this.media, { title, artist, album, duration, videoId });
      this.showing = null;
      this.clock.reset(0, this.perfNow());
      this.tr = { key: "", on: null };
      this.asked = { title, artist };
      this.recheckKey = "";
      this.model = emptyModel2("loading");
      this.onChange("track");
      this.onChange("lyrics");
      this.abort();
      const ctl = this.ctl = new AbortController();
      if (this.upcoming && this.upcoming.key === key) this.upcoming = null;
      if (this.prep && this.prep.key === key) {
        const lookup = () => {
          if (this.key === key && !ctl.signal.aborted) void this.runLookup({ title, artist, key, ctl, attempt: 0 });
        };
        void this.prep.done.then(lookup, lookup);
        return;
      }
      this.cancelPrep();
      const known = this.store.get(cacheKeyOf(artist, title));
      const instant = !!(known && known.hit && known.r && known.r.altv === ALT_VERSION) || !!this.ownPickFor(key);
      this.timer = setTimeout(() => this.runLookup({ title, artist, key, ctl, attempt: 0 }), instant ? 0 : this.debounceMs);
    }
    setPlayback(p) {
      if (!p || typeof p !== "object") return;
      const now = this.perfNow();
      const playing = !!p.playing;
      this.clock.setPlaying(playing, now);
      if (typeof p.position === "number" && Number.isFinite(p.position)) {
        const age = typeof p.at === "number" && Number.isFinite(p.at) ? Math.min(6e4, Math.max(0, this.now() - p.at)) : 0;
        this.clock.observeAt(p.position, now, age / 1e3);
      }
      this.prepareUpcoming();
    }
    /** The song after this one, as far as the queue says, or null. */
    setUpcoming(track) {
      const title = cleanText(track && track.title);
      const artist = cleanText(track && track.artist);
      const key = title ? keyOf(track, artist, title) : "";
      if (key === (this.upcoming ? this.upcoming.key : "")) return;
      if (this.prep && this.prep.key !== this.key) this.cancelPrep();
      this.upcoming = key && key !== this.key ? { key, title, artist, album: cleanText(track && track.album), duration: track && Number(track.duration) > 0 ? Number(track.duration) : 0, videoId: videoIdOf(track) } : null;
      this.prepareUpcoming();
    }
    cancelPrep() {
      if (this.prep) this.prep.ctl.abort();
      this.prep = null;
    }
    prepareUpcoming() {
      const next = this.upcoming;
      if (!next || !this.key || !this.clock.playing) return;
      if (this.model.kind === "loading" || this.model.kind === "error") return;
      if (this.preparedKey === next.key) {
        this.translateUpcoming(next);
        return;
      }
      if (this.prep || this.position() < PREPARE_AFTER_S) return;
      const ctl = new AbortController();
      Object.assign(this.upcomingMedia, { title: next.title, artist: next.artist, album: next.album, duration: next.duration, videoId: next.videoId });
      const job = { key: next.key, ctl, done: Promise.resolve() };
      const finished = () => {
        if (this.prep === job) this.prep = null;
        if (!ctl.signal.aborted) this.preparedKey = next.key;
      };
      this.prep = job;
      job.done = this.ownPickFor(next.key) ? Promise.resolve().then(finished) : Promise.all([
        this.upcomingFinder.lookup({ title: next.title, artist: next.artist, album: next.album }, ctl.signal),
        this.unison.find(this.upcomingMedia, ctl.signal),
        this.betterApi.find(this.upcomingMedia, ctl.signal),
        this.lrcRed.find(this.upcomingMedia, ctl.signal),
        this.amll.find(this.upcomingMedia, ctl.signal)
      ]).then(finished, finished);
    }
    translateUpcoming(next) {
      if (!this.trFollow || !this.gemini.enabled || this.trAheadAsked === next.key) return;
      if (!(this.media.duration > 0) || this.media.duration - this.position() > TRANSLATE_AHEAD_S) return;
      this.trAheadAsked = next.key;
      if ([this.betterApi, this.lrcRed].some((x) => this.sentInto(x.savedTranslations(this.upcomingMedia)))) return;
      const found = this.store.get(cacheKeyOf(next.artist, next.title));
      if (!found || !found.hit || !found.r) return;
      const items = textItemsOf(buildLyrics(found.r, this.upcomingMedia));
      const done = this.askTr(next.key, items, next, true).then(() => {
      }, () => {
      });
      this.trAhead = { key: next.key, done };
    }
    /** Vocal-range loudness readings at song positions (seconds), for the version picker. */
    pushAudio(times, levels) {
      if (this.model.kind !== "synced") return;
      const shift = this.options.offsetMs / 1e3;
      this.picker.push(shift ? times.map((t) => t + shift) : times, levels);
    }
    setGeminiKey(key) {
      this.gemini.setKey(key);
      this.onChange("translation");
    }
    /** Mistral's or DeepSeek's key (the same help as Gemini's). */
    setChatKey(who, key) {
      this.gemini.setChatKey(who, key);
      this.onChange("translation");
    }
    setOptions(o) {
      if (!o) return;
      const lang = this.options.translateTo;
      if (typeof o.translateTo === "string" && o.translateTo.trim()) this.options.translateTo = o.translateTo.trim();
      if (typeof o.showTranslations === "boolean") this.options.showTranslations = o.showTranslations;
      if (typeof o.offsetMs === "number" && Number.isFinite(o.offsetMs)) this.options.offsetMs = o.offsetMs;
      if (typeof o.latinLetters === "boolean") this.options.latinLetters = o.latinLetters;
      if (o.latinLook === "auto" || o.latinLook === "only" || o.latinLook === "under" || o.latinLook === "above") this.options.latinLook = o.latinLook;
      if (Array.isArray(o.latinOff)) this.options.latinOff = o.latinOff.filter((l) => typeof l === "string");
      if (typeof o.lineByLine === "boolean") this.options.lineByLine = o.lineByLine;
      if (typeof o.syllables === "boolean") this.options.syllables = o.syllables;
      if (typeof o.speakerColours === "boolean") this.options.speakerColours = o.speakerColours;
      if (o.letterEffect === "off" || o.letterEffect === "pop" || o.letterEffect === "trail") this.options.letterEffect = o.letterEffect;
      if (this.options.translateTo !== lang) this.newLanguage();
      this.onChange("translation");
    }
    /** Text as it's shown: Cyrillic and Greek in Latin letters when that's turned on. Only ever for showing, never
     *  for looking up lyrics. (Chinese, Japanese and Korean are read a whole line at a time: latinLine, shownName.) */
    shown(text) {
      return this.options.latinLetters ? lettersIn(String(text || ""), this.wantsLatin) : String(text || "");
    }
    /** A song's, artist's or album's name as it's shown: there the Latin letters always take the original's place. */
    shownName(text) {
      const s = String(text || "");
      if (!this.options.latinLetters || !isEastern(s)) return this.shown(s);
      const pieces = this.namePieces(s);
      return this.shown(pieces ? asName(latinOf(pieces)) : s);
    }
    /** What can read Chinese characters (see readings.ts). */
    readers = {};
    useReaders(r) {
      this.readers = { ...this.readers, ...r };
      this.readKept.clear();
      this.onChange("translation");
    }
    wantsLatin = (l) => !this.options.latinOff.includes(l);
    // Readings made by people that came with this song's lyrics, whichever source had them.
    sentReads = { key: "", by: {} };
    readKept = /* @__PURE__ */ new Map();
    readKeptFor = "";
    hanKept = null;
    // Which language this song's Chinese characters are in.
    hanLang() {
      if (this.hanKept?.model !== this.model) this.hanKept = { model: this.model, lang: hanLanguage(this.textItems().map((it) => it.text)) };
      return this.hanKept.lang || (hanLanguage([this.media.title, this.media.artist]) === "ja" ? "ja" : "");
    }
    gotReads(key, by) {
      if (!by || this.key !== key) return;
      this.sentReads = { key, by: this.sentReads.key === key ? { ...by, ...this.sentReads.by } : by };
      this.readKept.clear();
      if (this.options.latinLetters) this.onChange("translation");
      else this.onChange("track");
    }
    /** The pieces of a line's reading in Latin letters, or null when it has none. line: its whole text, when `text`
     *  is that text as its timed words have it. */
    linePieces(text, line = text) {
      if (!isEastern(text)) return null;
      const han = this.hanLang(), about = [this.key, han, this.options.latinOff.join()].join("|");
      if (this.readKeptFor !== about) {
        this.readKeptFor = about;
        this.readKept.clear();
      }
      const k = text + "\n" + line;
      let p = this.readKept.get(k);
      if (p === void 0) {
        const rk = readingKey(line), sent = this.showing?.sentReads?.[rk] || (this.sentReads.key === this.key ? this.sentReads.by[rk] : void 0);
        const lang = /[가-힣]/.test(text) ? "ko" : /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) ? "ja" : han || "zh";
        p = (sent && this.wantsLatin(lang) ? sentPieces(text, sent) : null) || readLine(text, han, this.wantsLatin, this.readers);
        this.readKept.set(k, p);
      }
      return p;
    }
    // (A name of another song, in the queue, says nothing of its language when it's in Chinese characters alone.)
    namePieces(name) {
      const m = this.media, own = [m.title, m.artist, m.album].some((x) => x && (x.includes(name) || name.includes(x)));
      return own ? this.linePieces(name) : readLine(name, "", this.wantsLatin, this.readers);
    }
    /** How a line looks with the Latin letters on, or null when they change nothing in it. pieces: for Chinese,
     *  Japanese and Korean, which part is for which characters (see latinWords). */
    latinLine(text, line = text) {
      if (!this.options.latinLetters || !text) return null;
      const pieces = this.linePieces(text, line || text), look = this.options.latinLook;
      if (!pieces && !lettersChange(text, this.wantsLatin)) return null;
      return { latin: pieces ? this.shown(latinOf(pieces)) : this.shown(text), pieces, look: look === "auto" ? pieces ? "under" : "only" : look };
    }
    /** Would the Latin letters button change anything for this song? */
    canLatinize() {
      const other = (s) => lettersChange(s, this.wantsLatin);
      return [this.media.title, this.media.artist].some((s) => other(s) || isEastern(s) && !!this.namePieces(s)) || this.textItems().some((it) => other(it.text) || other(it.tr) || other(it.aiTr) || !!it.text && !!this.linePieces(it.text));
    }
    toggleLatin() {
      this.options.latinLetters = !this.options.latinLetters;
      this.onChange("translation");
    }
    /* ---------- time ---------- */
    /** Song position (s) as shown. */
    position(now = this.perfNow()) {
      return this.clock.position(now);
    }
    /** Time used for the lyrics: song position + offset. */
    lyricTime(now = this.perfNow()) {
      return this.position(now) + this.options.offsetMs / 1e3;
    }
    /** Index of the line shown at lyric time t (lines move in LINE_LEAD early). */
    indexAt(t) {
      const it = this.model.items;
      let lo = 0, hi = it.length - 1, ans = -1;
      while (lo <= hi) {
        const mid = lo + hi >> 1;
        if (it[mid].t <= t) {
          ans = mid;
          lo = mid + 1;
        } else hi = mid - 1;
      }
      return ans;
    }
    // Can the clock jump straight to the estimate without it being visible?
    snapOK(c) {
      const m = this.model;
      if (m.kind !== "synced" || !m.items.length) return true;
      const idx = this.indexAt(c + this.options.offsetMs / 1e3 + LINE_LEAD);
      if (idx < 0) return true;
      const cur = m.items[idx];
      return !!(cur && cur.gap && cur.end - c > 1.2);
    }
    /* ---------- status ---------- */
    /** Lyrics timed for a longer version (their lines run past this song's end). */
    longerVersion() {
      const m = this.model;
      return m.kind === "synced" && !m.fit && !m.shift && this.media.duration > 0 && m.timingEnd > this.media.duration + 1;
    }
    statusText() {
      const m = this.model;
      switch (m.kind) {
        case "loading":
          return "Finding lyrics…";
        case "none":
          return this.reportedKey && this.reportedKey === this.key ? "Lyrics reported · hidden for this play" : "No lyrics on LRCLIB, Unison, Better Lyrics, lrc.red or AMLL" + (this.gemini.problem ? " · " + this.gemini.problem : "");
        case "instrumental":
          return "Instrumental";
        case "plain":
          return this.showing && this.showing.yourWords ? "Your lyrics · not timed yet" : "Unsynced lyrics";
        case "error":
          return "Waiting for LRCLIB…";
        case "synced":
          return this.aiWordsShown() ? "" : this.showing && this.showing.yourWords ? this.showing.hasWordSync ? "Your lyrics · words timed by AI" : "Your lyrics" : m.fit ? "Timing fitted from another version" : this.longerVersion() ? "Lyrics from a longer version" : this.media.duration > 0 && m.matchDuration > 0 && Math.abs(this.media.duration - m.matchDuration) > 3 ? m.shift ? "Lyrics from another version · moved to fit" : "Lyrics from another version · timing may differ" : "";
        default:
          return "";
      }
    }
    /* ---------- wrong lyrics ---------- */
    /** Can these lyrics be reported (to LRCLIB, or on Unison's page), or, when their timing was fitted here, be shown without it? */
    canReport() {
      const m = this.model;
      return !!this.key && (m.kind === "synced" || m.kind === "plain") && (!!m.credit && !m.credit.api || Number(m.trackId) > 0 && (!!this.reporter || m.fit));
    }
    /** Reports the lyrics as wrong to LRCLIB and hides them for the rest of this play. The saved copy
        goes too, so the next play looks the song up again, and shows the upload if it has been fixed. */
    async report() {
      const m = this.model, id = Number(m.trackId), asked = this.asked, song = this.key;
      if (!song || !asked || !(id > 0) || m.kind !== "synced" && m.kind !== "plain") return;
      this.abort();
      this.picker.stop();
      this.store.remove(cacheKeyOf(asked.artist, asked.title));
      this.store.remove(this.pickKey(song));
      this.ownPick = false;
      this.dropChoices();
      this.reportedKey = song;
      this.model = emptyModel2("none");
      this.onChange("lyrics");
      if (!this.reporter) return;
      this.onNotice("Reporting to LRCLIB…");
      const ok = await this.reporter(id).catch(() => false);
      if (this.key === song) this.onNotice(ok ? "Reported to LRCLIB. Thanks!" : "Couldn’t reach LRCLIB, so nothing was reported. The lyrics stay hidden for this play.");
    }
    /** Can "Search again" be pressed now? (Not while a search runs, and once in a while: each press asks
        every source again, and LRCLIB asks apps to go easy on it.) */
    canSearchAgain() {
      return !!this.key && !!this.asked && this.model.kind !== "loading" && this.now() - this.searchedAgainAt >= SEARCH_AGAIN_GAP_MS;
    }
    /** The "Search again" button: forgets what every source said about this song, and asks them all
        anew, so lyrics added or fixed since (or an answer that came too late) can show. */
    searchAgain() {
      const asked = this.asked, song = this.key;
      if (!asked || !this.canSearchAgain()) return;
      this.searchedAgainAt = this.now();
      this.abort();
      this.cancelPrep();
      this.picker.stop();
      this.store.remove(cacheKeyOf(asked.artist, asked.title));
      this.unison.forget(this.media);
      this.betterApi.forget(this.media);
      this.lrcRed.forget(this.media);
      this.amll.forget(this.media);
      this.dropChoices();
      this.showing = null;
      this.recheckKey = "";
      this.reportedKey = "";
      this.model = emptyModel2("loading");
      this.onChange("lyrics");
      const ctl = this.ctl = new AbortController();
      void this.runLookup({ ...asked, key: song, ctl, attempt: 0, offer: true });
    }
    /* ---------- choosing the lyrics ---------- */
    /* ---------- timing the words here ---------- */
    /** Tapping along, while it lasts. */
    timing = null;
    timingKey(song) {
      return "mytiming:" + song;
    }
    ownTimingFor(song) {
      const e = song ? this.store.get(this.timingKey(song)) : null;
      return e && e.r && e.r.mine ? e.r : null;
    }
    // The LRCLIB upload whose words can be timed: the one shown, then the one this song's timing here was made
    // on, then the one LRCLIB found for the song. (2026-12-11: the one found can be another upload than the
    // AI timed, as for another spelling of the artist, and then the hand timer opened with none of its times.)
    timingBase() {
      const lrclibOne = (r) => r && !r.unison && !r.mine && Number(r.id) > 0 && textLines(r).length ? r : null;
      const saved = this.asked ? this.store.get(cacheKeyOf(this.asked.artist, this.asked.title)) : null;
      const id = this.ownTimingUpload(), t = this.timedUpload;
      const timed2 = t && t.key === this.key && Number(t.r.id) === id ? t.r : null;
      const found = lrclibOne(saved && saved.r);
      return lrclibOne(this.showing) || timed2 || (found && (!id || Number(found.id) === id) ? found : null);
    }
    /** The upload fetched for the timing here, when the one found for the song is another (see timingBase). */
    timedUpload = null;
    // The LRCLIB upload this song's timing here was made on (0: none).
    ownTimingUpload() {
      const e = this.key ? this.store.get(this.timingKey(this.key)) : null;
      const f = e ? parseTiming(e.file) : null;
      return f && f.lrclib > 0 ? f.lrclib : 0;
    }
    /** Before timing by hand: fetches the upload this song's timing was made on, when the one at hand is another. */
    async fetchTimedUpload() {
      const key = this.key, id = this.ownTimingUpload();
      if (!key || !id || this.yoursToTime()) return;
      const b = this.timingBase();
      if (b && Number(b.id) === id) return;
      const r = await this.uploadById(id, new AbortController().signal);
      if (r && this.key === key) this.timedUpload = { key, r };
    }
    /** One LRCLIB upload by its id, or null (none, no words, or LRCLIB not answering). */
    async uploadById(id, signal) {
      let got;
      try {
        got = await this.lrclib.byId(id, signal);
      } catch {
        return null;
      }
      if (!got || typeof got !== "object") return null;
      const r = { id: Number(got.id) || id, trackName: got.trackName, artistName: got.artistName, albumName: got.albumName, duration: got.duration, instrumental: !!got.instrumental, plainLyrics: got.plainLyrics ?? null, syncedLyrics: got.syncedLyrics ?? null };
      return textLines(r).length ? r : null;
    }
    // The person's own lyrics shown: those are timed by hand (with what the AI timed of them), not LRCLIB's.
    yoursToTime() {
      const s = this.showing;
      return s && s.yourWords && this.key ? this.yourWordsFor(this.key) : null;
    }
    /** Can the words be timed here (LRCLIB has the song's text, or the person's own lyrics are shown)? */
    canTimeWords() {
      return !!this.key && !this.timing && (!!this.yoursToTime() || !!this.timingBase() || !!this.ownTimingUpload());
    }
    /** Opens timing by hand, with what was timed here before for this song. */
    startTiming() {
      const y = this.yoursToTime();
      const base = y ? this.yourRecord(y.text) : this.timingBase();
      if (!this.key || !base) return false;
      const lines = textLines(base), words4 = lines.map(wordsOf);
      if (!lines.length) return false;
      const starts = words4.map((w) => w.map(() => null)), ends = words4.map((w) => w.map(() => null));
      const e = y ? null : this.store.get(this.timingKey(this.key));
      const f = e ? parseTiming(e.file) : null;
      let from = null, handBefore = [];
      const was = words4.map(() => null);
      const fill = (ls) => ls.forEach((l, i) => {
        if (l && l.length === words4[i].length) {
          was[i] = l;
          l.forEach((w, j) => {
            starts[i][j] = w.t;
            ends[i][j] = w.end;
          });
        }
      });
      if (y) {
        if (y.timed && y.timed.length === lines.length) {
          from = "ai";
          handBefore = y.hand || [];
          fill(y.timed);
        }
      } else if (f && f.lrclib === Number(base.id) && f.lines.length === lines.length) {
        from = f.made === "ai" ? "ai" : "hand";
        handBefore = f.hand || [];
        fill(f.lines);
      }
      this.picker.stop();
      this.timing = { key: this.key, base, lines, lineTimes: textLineTimes(base), words: words4, starts, ends, marked: words4.map((w) => w.map(() => false)), was, from, ...y ? { yours: true } : {}, handBefore, touched: words4.map(() => false), line: -1, word: -1, changed: false };
      this.onChange("timing");
      return true;
    }
    stopTiming() {
      if (!this.timing) return;
      this.timing = null;
      this.onChange("timing");
    }
    // Where the song should go for a line: a little before its first timed word, or its own start.
    lineSeek(i) {
      const s = this.timing;
      const first = s.starts[i].find((t) => t != null);
      const at = first != null ? first : s.lineTimes[i];
      return at != null ? Math.max(0, at - PICK_BEFORE_S) : null;
    }
    /** Picks a line. Returns where to move the song (a little before the line), or null. */
    /** The hand timer's line for a line shown (model.items), or null: matched by its words, in order. */
    timingLineOf(item) {
      const s = this.timing, items = this.model.items;
      if (!s || !items[item]) return null;
      let p = 0, found = null;
      items.forEach((it, k) => {
        if (it.gap || !it.text || found != null || k > item) return;
        for (let q4 = p; q4 < Math.min(s.lines.length, p + 4); q4++) {
          const x = sungPart(s.lines[q4]);
          if (x != null && (norm(x) === norm(it.text) || lineLike(x, it.text) >= 0.6)) {
            p = q4 + 1;
            if (k === item) found = q4;
            return;
          }
        }
      });
      return found;
    }
    pickLine(i) {
      const s = this.timing;
      if (!s || i < 0 || i >= s.lines.length) return null;
      s.line = i;
      s.word = -1;
      this.onChange("timing");
      return this.lineSeek(i);
    }
    /** Picks a word (and its line). Returns where to move the song, or null to leave it: a little before
        the word when it's timed, the line's start when it's on another line, otherwise where it is. */
    pickWord(i, j) {
      const s = this.timing;
      if (!s || !s.words[i] || j < 0 || j >= s.words[i].length) return null;
      const otherLine = s.line !== i;
      s.line = i;
      s.word = j;
      this.onChange("timing");
      const own = s.starts[i][j];
      if (own != null) return Math.max(0, own - PICK_BEFORE_S);
      return otherLine ? this.lineSeek(i) : null;
    }
    // The timed words just before and after a word in its line, in reading order: their start, and where they
    // are. Words in brackets are a voice of their own, sung over the others: a word in brackets is kept in
    // order with the bracketed words of its line only, and the others with each other, the brackets left out.
    // (Words of other lines don't count: a line's words may go on after the next line starts, and the AI's
    // times for that line may be what's wrong.)
    aroundWord(i, j) {
      const s = this.timing;
      const voice = bracketVoice(s.words[i]);
      const bg = (_a, b) => voice[b];
      const mine = bg(i, j), lo = i, hi = i;
      let prev = null, next = null;
      for (let a = i; a >= lo && prev == null; a--) for (let b = a === i ? j - 1 : s.words[a].length - 1; b >= 0; b--) if (s.starts[a][b] != null && bg(a, b) === mine) {
        prev = { t: s.starts[a][b], i: a, j: b };
        break;
      }
      for (let a = i; a <= hi && next == null; a++) for (let b = a === i ? j + 1 : 0; b < s.words[a].length; b++) if (s.starts[a][b] != null && bg(a, b) === mine) {
        next = { t: s.starts[a][b], i: a, j: b };
        break;
      }
      return [prev, next];
    }
    // Where a time marked before came from, for the problems shown.
    whoseStart(i, j) {
      const s = this.timing;
      if (s.marked[i][j]) return "";
      return s.from === "ai" && !s.handBefore.includes(i) ? ", the AI’s time" : s.from ? ", marked before" : "";
    }
    /** The picked word starts here. Returns a problem to show, or ''. */
    markStart(at = this.position()) {
      const s = this.timing;
      if (!s || s.word < 0) return "Click a word first.";
      const i = s.line, j = s.word;
      const [prev, next] = this.aroundWord(i, j);
      if (prev != null && at < prev.t) return `That’s before “${s.words[prev.i][prev.j].trim()}” starts (${clockOf(prev.t)}${this.whoseStart(prev.i, prev.j)}). Click that word and move its start first.`;
      if (next != null && at > next.t) return `That’s after “${s.words[next.i][next.j].trim()}” starts (${clockOf(next.t)}${this.whoseStart(next.i, next.j)}). Click that word and move its start first.`;
      s.starts[i][j] = at;
      s.marked[i][j] = true;
      s.touched[i] = true;
      if (s.ends[i][j] != null && s.ends[i][j] <= at) s.ends[i][j] = null;
      if (prev != null && prev.i === i && s.ends[i][prev.j] != null && s.ends[i][prev.j] > at) s.ends[i][prev.j] = at;
      s.changed = true;
      const firstOf = (a) => {
        const ts = (s.starts[a] || []).filter((t) => t != null);
        return ts.length ? Math.min(...ts) : null;
      };
      let up = i - 1, down = i + 1;
      while (up >= 0 && firstOf(up) == null) up--;
      while (down < s.lines.length && firstOf(down) == null) down++;
      const mineFirst = firstOf(i), before = up >= 0 ? firstOf(up) : null, after = down < s.lines.length ? firstOf(down) : null;
      const whose = (a) => {
        const ts = s.starts[a];
        const b = ts.findIndex((t) => t != null && t === firstOf(a));
        return b >= 0 ? this.whoseStart(a, b) : "";
      };
      s.note = mineFirst == null ? "" : after != null && mineFirst > after ? `This line now starts after the next one does (${clockOf(after)}${whose(down)}). Move that line’s first word too, or the two show the other way round.` : before != null && mineFirst < before ? `This line now starts before the one above it (${clockOf(before)}${whose(up)}). Move that line’s first word too, or the two show the other way round.` : "";
      this.onChange("timing");
      return "";
    }
    /** What the last mark left to say (it was kept), once; '' for nothing. */
    takeTimingNote() {
      const s = this.timing, n = s && s.note ? s.note : "";
      if (s) s.note = "";
      return n;
    }
    /** The picked word ends here; then the next word is picked, to go on from here. Returns a problem to show, or ''.
        A line's last word may go on after the next line starts (a held note under the next line); a word
        within a line can't end after the next word of that line starts (of its voice: words in brackets may
        go on under the others, and the others under them). */
    markEnd(at = this.position()) {
      const s = this.timing;
      if (!s || s.word < 0) return "Click a word first.";
      const i = s.line, j = s.word, start = s.starts[i][j];
      if (start == null) return "Mark where the word starts first.";
      if (at <= start) return `That’s before this word starts (${clockOf(start)}${this.whoseStart(i, j)}). If it starts earlier, find where and press Start first.`;
      const [, next] = this.aroundWord(i, j);
      if (next != null && next.i === i && at > next.t) return `That’s after “${s.words[next.i][next.j].trim()}” starts (${clockOf(next.t)}${this.whoseStart(next.i, next.j)}). Click that word and move its start first.`;
      s.ends[i][j] = at;
      s.touched[i] = true;
      s.changed = true;
      if (j + 1 < s.words[i].length) s.word = j + 1;
      else if (i + 1 < s.lines.length) {
        s.line = i + 1;
        s.word = 0;
      }
      this.onChange("timing");
      return "";
    }
    /** Moves the picked word's start or end by `by` seconds (to fine-tune it once marked), keeping the word
        picked. Returns a problem to show, or ''. The same limits as marking it: a start stays between the
        words around it (of its voice) and before its own end; an end stays after its start and before the
        next word of the line. A word with no end of its own ends where the next word starts: that's moved. */
    nudgeWord(which, by) {
      const s = this.timing;
      if (!s || s.word < 0) return "Click a word first.";
      const i = s.line, j = s.word, st = s.starts[i][j];
      if (st == null) return "Mark where the word starts first.";
      const round = (t) => Math.round(t * 1e3) / 1e3;
      if (which === "start") {
        const to2 = round(Math.max(0, st + by)), en = s.ends[i][j];
        if (en != null && to2 > en - 0.05) return `That’s past where this word ends (${clockOf(en)}). Move its end first.`;
        return this.markStart(to2);
      }
      const [, next] = this.aroundWord(i, j);
      const sameLine3 = next != null && next.i === i ? next : null;
      const from = s.ends[i][j] ?? (sameLine3 ? sameLine3.t : null);
      if (from == null) return "Mark where the word ends first.";
      const to = round(from + by);
      if (to < st + 0.05) return `That’s before this word starts (${clockOf(st)}). Move its start first.`;
      if (sameLine3 != null && to > sameLine3.t) return `That’s after “${s.words[i][sameLine3.j].trim()}” starts (${clockOf(sameLine3.t)}${this.whoseStart(i, sameLine3.j)}). Click that word and move its start first.`;
      s.ends[i][j] = to;
      s.touched[i] = true;
      s.changed = true;
      this.onChange("timing");
      return "";
    }
    /** Picks the word before or after the picked one, across lines (skipping lines with no words). */
    stepWord(dir) {
      const s = this.timing;
      if (!s) return false;
      let i = s.line < 0 ? 0 : s.line, j = s.word + dir;
      if (s.line < 0 || s.word < 0) j = 0;
      while (i >= 0 && i < s.words.length && (j < 0 || j >= s.words[i].length)) {
        i += dir;
        if (i >= 0 && i < s.words.length) j = dir > 0 ? 0 : s.words[i].length - 1;
      }
      if (i < 0 || i >= s.words.length) return false;
      s.line = i;
      s.word = j;
      this.onChange("timing");
      return true;
    }
    /** Forgets the picked word's start and end. */
    clearWord() {
      const s = this.timing;
      if (!s || s.word < 0) return;
      s.starts[s.line][s.word] = null;
      s.ends[s.line][s.word] = null;
      s.marked[s.line][s.word] = false;
      s.touched[s.line] = true;
      s.changed = true;
      this.onChange("timing");
    }
    timingProgress() {
      const s = this.timing;
      if (!s) return { done: 0, total: 0 };
      let done = 0, total = 0;
      s.starts.forEach((l) => {
        total += l.length;
        done += l.filter((t) => t != null).length;
      });
      return { done, total };
    }
    /** Is there anything to keep (a word timed)? */
    canSaveTiming() {
      return this.timingProgress().done > 0;
    }
    /** Keeps the timing for this song and shows it: before any source's lyrics, from now on. Fixes to the
     *  AI's timing keep it the AI's, with the lines changed listed as fixed by hand: the AI leaves them as
     *  they are, unless they're marked as timed wrong. */
    saveTiming() {
      const s = this.timing;
      if (!s || !this.canSaveTiming() || s.key !== this.key) return false;
      const hand = [.../* @__PURE__ */ new Set([...s.handBefore, ...s.touched.flatMap((t, i) => t ? [i] : [])])].sort((a, b) => a - b);
      if (s.yours) return this.saveYourTiming(s, hand);
      const f = {
        song: this.media.title,
        artist: this.media.artist,
        length: this.media.duration || s.base.duration || 0,
        lrclib: Number(s.base.id),
        check: textCheck(s.lines),
        ...s.from === "ai" ? { made: "ai", hand } : {},
        lines: timerLines(s)
      };
      const r = applyTiming(s.base, f);
      if (!r) return false;
      this.store.set(this.timingKey(this.key), { at: this.now(), file: formatTiming(f), r });
      this.store.remove(this.pickKey(this.key));
      this.timing = null;
      this.ownPick = false;
      this.reoffer();
      this.picker.stop();
      this.showing = r;
      this.model = this.build(r);
      this.applyCachedTr();
      this.onChange("timing");
      this.onChange("lyrics");
      return true;
    }
    // Timed by hand, the person's own lyrics: kept with them (as the AI's timing of them is), the lines
    // changed listed as fixed by hand.
    saveYourTiming(s, hand) {
      const y = this.yourWordsFor(s.key);
      if (!y || textCheck(textLines(this.yourRecord(y.text))) !== textCheck(s.lines)) return false;
      const timed2 = timerLines(s);
      const f = { song: this.media.title, artist: this.media.artist, length: this.media.duration || s.base.duration || 0, lrclib: 0, check: textCheck(s.lines), made: "ai", lines: timed2 };
      const applied = applyTiming(s.base, f);
      if (!applied) return false;
      const r = { ...applied, id: "your-words", mine: void 0, yourWords: true };
      this.store.set(this.yourKey(s.key), { at: this.now(), text: y.text, timed: timed2, r, ...y.guess ? { guess: y.guess } : {}, ...hand.length ? { hand } : {} });
      this.timing = null;
      this.showing = r;
      this.model = this.build(r);
      this.applyCachedTr();
      this.onChange("timing");
      this.onChange("lyrics");
      return true;
    }
    /** The timing file for the words timed here for this song (no lyrics in it), to save somewhere. */
    ownTimingFile() {
      const e = this.key ? this.store.get(this.timingKey(this.key)) : null;
      if (!e || !parseTiming(e.file)) return null;
      return { name: [this.media.artist, this.media.title].filter(Boolean).join(" - ") || "timing", text: e.file };
    }
    /** What goes to telnes.de for this song (the app sends it; it waits there to be approved), for songs the
     *  person checked: a timing made here for an LRCLIB upload (by hand or by the AI) that they said is right
     *  goes as telnes-sync, times only; otherwise, lyrics they scored (t✓) send which source they came from.
     *  Null for anything else (and the person's own words never go: they aren't on LRCLIB). */
    telnesDeDraft() {
      const key = this.key, asked = this.asked, s = this.showing;
      if (!key || !asked || !s || this.model.kind !== "synced" && this.model.kind !== "instrumental") return null;
      const names = { key: cacheKeyOf(asked.artist, asked.title), title: this.media.title || asked.title, artists: this.media.artist || asked.artist, album: this.media.album || "", ...this.media.videoId ? { video: this.media.videoId } : {} };
      const e = s.mine ? this.store.get(this.timingKey(key)) : null, f = e ? parseTiming(e.file) : null;
      const r = this.review(), src = this.shownSource();
      const review = r && r.current ? { review: { score: r.score, notes: r.notes.slice(0, 20), explicit: r.explicit } } : {};
      if (e && f && f.lrclib > 0 && e.checked) {
        const nums = this.lineNumbers(), set = this.speakersFor(key) || {};
        const speakers = Object.entries(set).filter(([k]) => nums.has(k)).map(([k, who]) => ({ line: nums.get(k), who }));
        return JSON.stringify({ ...names, lrclib: f.lrclib, timing: withoutSyllables(e.file), source: "telnes-sync", timingType: "word", speakers, ...review });
      }
      if (r && r.current && src && SITE_SOURCES.includes(src)) return JSON.stringify({ ...names, source: src, timingType: timingTypeOf(s), ...review, ...this.shiftDraft() });
      return null;
    }
    /** The song shown as telnes.de keys it, and how its lyrics shown are timed (only for lyrics from a source
     *  the site knows, or a timing made here that the person checked): to fill in a fact the site lacks. */
    siteFacts() {
      const asked = this.asked, s = this.showing, key = this.key;
      if (!key || !asked || !s || this.model.kind !== "synced" && this.model.kind !== "instrumental") return null;
      const e = s.mine ? this.store.get(this.timingKey(key)) : null;
      if (s.mine) return e && e.checked ? { key: cacheKeyOf(asked.artist, asked.title), timingType: "word" } : null;
      const src = this.shownSource();
      return src && SITE_SOURCES.includes(src) ? { key: cacheKeyOf(asked.artist, asked.title), timingType: timingTypeOf(s) } : null;
    }
    // Songs whose timing telnes.de was asked for this session (once each; once more when LRCLIB's upload comes later).
    // No answer isn't "none there": then it's asked again, SHARED_AGAIN_MS later (the time from which it may be).
    sharedTried = /* @__PURE__ */ new Map();
    /** Quietly uses telnes.de's timing (approved there, so it shows as telnes sync) for a song with no timing
     *  or words of the person's own on this PC, and no source picked by them: on another PC, or after a new
     *  install, the songs timed here come back by themselves. Never replaces anything made or chosen here. */
    autoSharedTiming() {
      const key = this.key, s = this.showing;
      if (!key || !s || this.model.kind !== "synced" && this.model.kind !== "plain" || s.mine || s.yourWords || s.aiWritten) return;
      if (this.ownTimingMade(key) !== null || this.store.get(this.yourKey(key)) || this.store.get(this.pickKey(key)) || this.checkedSource(key) || this.timing) return;
      const tried = (k) => (this.sharedTried.get(k) ?? 0) > this.now();
      const base = this.timingBase(), byName = this.media.duration > 0 && !tried(key), byId = !!base && !tried(key + "|" + base.id);
      if (!byName && !byId) return;
      const until = (at) => {
        if (byName) this.sharedTried.set(key, at);
        if (base) this.sharedTried.set(key + "|" + base.id, at);
      };
      until(Infinity);
      const again = () => until(this.now() + SHARED_AGAIN_MS);
      this.getSharedTiming(byName, true).then((r) => {
        if (r === "failed") again();
      }, again);
    }
    /** Can a timing be fetched from telnes.de for LRCLIB's upload at hand (and there's no timing by hand)? */
    canGetSharedTiming() {
      return !!this.key && !this.timing && !!this.timingBase() && this.ownTimingMade(this.key) !== "hand";
    }
    /** Fetches telnes.de's timing for the LRCLIB upload, and keeps and shows it as this song's own timing,
     *  only if it was made for exactly the words LRCLIB has. With "byName", when there's none for the upload at
     *  hand (or none at hand): the one telnes.de has for this song, with the upload it was made on, if the song
     *  it was timed for is as long as this one. "quietly": nobody asked for it, so a t✓ mark also keeps it away. */
    async getSharedTiming(byName = false, quietly = false) {
      const key = this.key, { title, artist, duration } = this.media;
      let base = this.timingBase();
      if (!key || this.timing || this.ownTimingMade(key) === "hand" || !base && !byName) return "none";
      const made = this.ownTimingMade(key), picked = this.store.get(this.pickKey(key)), words4 = () => this.store.get(this.yourKey(key))?.at, given = words4();
      let got = base ? await sharedTiming(this.siteFetch, base) : "none";
      if (byName && (got === "none" || got === "mismatch") && this.key === key) {
        const id = await sharedUpload(this.siteFetch, title, artist);
        if (id === "failed") got = "failed";
        else if (id && !(base && Number(base.id) === id) && this.key === key) {
          const other = await this.uploadById(id, new AbortController().signal);
          const its = other ? await sharedTiming(this.siteFetch, other) : "none";
          if (!other || its === "failed") got = "failed";
          else if (typeof its !== "string" && its.f.length > 0 && duration > 0 && Math.abs(its.f.length - duration) <= SHARED_LENGTH_S) {
            base = other;
            got = its;
          }
        }
      }
      if (typeof got === "string" || !base) return typeof got === "string" ? got : "none";
      if (this.key !== key || this.timing) return "failed";
      if (this.ownTimingMade(key) !== made || !picked && this.store.get(this.pickKey(key)) || words4() !== given || quietly && (this.checkedSource(key) || this.showing?.aiWritten)) return "none";
      const r = applyTiming(base, got.f);
      if (!r) return "mismatch";
      this.store.set(this.timingKey(key), { at: this.now(), file: formatTiming(got.f), r, checked: true });
      this.timedUpload = { key, r: base };
      this.store.remove(this.pickKey(key));
      this.ownPick = false;
      this.reoffer();
      this.picker.stop();
      this.showing = r;
      this.model = this.build(r);
      this.applyCachedTr();
      this.onChange("lyrics");
      this.useSiteSpeakers();
      return "ok";
    }
    /* ---------- timing the words by AI, on this PC (the app's AiTiming) ---------- */
    /** Whether this song's own timing was made by hand or by the AI (null: there's none). */
    ownTimingMade(song) {
      const e = song ? this.store.get(this.timingKey(song)) : null;
      const f = e ? parseTiming(e.file) : null;
      return f ? f.made === "ai" ? "ai" : "hand" : null;
    }
    // What was asked of the AI, by song: the upload whose words it times (the answer can come after the song).
    aiAsked = /* @__PURE__ */ new Map();
    // Lines marked as timed wrong when the AI was asked again: each one's word times as they were shown
    // (by the AI's line); and, once it answered, how many of them it changed (see markResult).
    // (brackets: only the line's words in brackets were marked, these: the others are kept as they were.)
    aiMarks = /* @__PURE__ */ new Map();
    markResults = /* @__PURE__ */ new Map();
    // Songs whose last answer from the AI was the same timing as before (see aiSameAsBefore).
    aiSame = /* @__PURE__ */ new Set();
    // Shown: LRCLIB's lyrics, or the AI's timing (never a source timed by people). A timing by hand only
    // for lines marked as timed wrong (marking): the AI times those, and leaves the others as they are.
    aiMayTime(key, marking = false) {
      const s = this.showing, made = this.ownTimingMade(key);
      if (s && s.yourWords) return !!this.yourWordsFor(key);
      if (!s) return false;
      if (made === "hand") return marking && !!s.mine;
      return s.mine ? made === "ai" : !s.unison && Number(s.id) > 0;
    }
    /** Lines of the AI's timing shown that were fixed by hand (0: none, or not the AI's). */
    handFixedLines() {
      const e = this.key ? this.store.get(this.timingKey(this.key)) : null, f = e ? parseTiming(e.file) : null;
      return f && f.made === "ai" && f.hand ? f.hand.length : 0;
    }
    // The lyrics whose words the AI times: the person's own, if shown, else LRCLIB's.
    aiBase(key) {
      const s = this.showing;
      if (s && s.yourWords) {
        const y = this.yourWordsFor(key);
        return y ? this.yourRecord(y.text) : null;
      }
      return this.timingBase();
    }
    /** Can lines of the lyrics shown be marked as timed wrong, to be timed again: the AI timed them. */
    canMarkWrong() {
      const s = this.showing, key = this.key;
      if (!s || !key || this.model.kind !== "synced" || !this.aiCanTime(true)) return false;
      if (s.yourWords) {
        const y = this.yourWordsShown();
        return !!(y && y.timed);
      }
      return !!s.mine && this.ownTimingMade(key) != null;
    }
    /** For each line shown (model.items), which line of the lyrics the AI is asked to time it is (by
     *  aiRequest's lines): null for a gap, or where it can't be told. */
    aiLinesOfItems() {
      const base = this.key ? this.aiBase(this.key) : null, items = this.model.items;
      if (!base) return items.map(() => null);
      const ls = textLines(base);
      let p = 0;
      return items.map((it) => {
        if (it.gap || !it.text) return null;
        for (let q4 = p; q4 < Math.min(ls.length, p + 4); q4++) {
          const s = sungPart(ls[q4]);
          if (s != null && (norm(s) === norm(it.text) || lineLike(s, it.text) >= 0.6)) {
            p = q4 + 1;
            return q4;
          }
        }
        return null;
      });
    }
    /** Whether the AI may time the words shown (what aiRequest would ask for), without asking: only
     *  looks. (aiRequest notes what it asked for, to check the answer against: menus asking it only to
     *  offer the AI replaced that note, so when the lyrics shown changed while the AI listened, its answer
     *  was refused. Run Away, 2026-12-16: back on Spotify, no timing came.) */
    aiCanTime(marking = false) {
      return !!this.aiTimable(marking);
    }
    aiTimable(marking) {
      const key = this.key;
      if (!key || this.timing || !this.aiMayTime(key, marking)) return null;
      const base = this.aiBase(key);
      if (!base) return null;
      const all = toLatin(textLines(base).join(" ")).normalize("NFKD").toLowerCase().replace(/\s+/g, "");
      if (!all || (all.match(/[a-z]/g) || []).length < all.length * 0.6 && !this.aiHearsText(textLines(base).join(" "))) return null;
      return base;
    }
    // The characters the AI hears as they are, beside Latin letters: the app says, by the model picked in its
    // settings (MMS none, Omnilingual most of the world's scripts).
    aiHears = /* @__PURE__ */ new Set();
    setAiHears(chars) {
      this.aiHears = new Set(String(chars || ""));
    }
    // Most of a text in letters it hears, of any script (signs it doesn't know, like Arabic's vowel marks, don't count).
    aiHearsText(text) {
      if (!this.aiHears.size) return false;
      let all = 0, heard = 0;
      for (const c of toLatin(text).normalize("NFC").toLowerCase()) {
        if (/\s/.test(c)) continue;
        const known = this.aiHears.has(c) || new RegExp("\\p{Script=Latin}", "u").test(c);
        if (!known && new RegExp("\\p{M}", "u").test(c)) continue;
        all++;
        if (known) heard++;
      }
      return heard > 0 && heard >= all * 0.6;
    }
    // The parts a word goes to the AI in: more than one only where it's written without spaces, in characters the AI hears.
    aiUnits(word) {
      return this.aiHears.size && unspaced(word) && [...word].some((c) => HEARABLE.test(c) && this.aiHears.has(c)) ? unitsOf(word) : [word];
    }
    /** What the AI needs to time this song's words: LRCLIB's lines, each with when it starts (as shown, so
     *  in the song's own time; null for lyrics not timed by line: then the AI finds the lines itself, from
     *  the whole song), split into words as a timing numbers them. Null when it mustn't: only over
     *  LRCLIB's lyrics (its word timing is often rough) or a timing the AI made here; never over Unison,
     *  Better Lyrics, lrc.red or AMLL, nor over words timed by hand; and only for words in Latin letters
     *  (the model knows a to z), or in others it hears as they are (see setAiHears; a script written
     *  without spaces goes character by character, see units.ts).
     *  fixes: lines shown (model.items) the person marked as timed wrong, and what's wrong with each
     *  ("early", "late", "long", "fast"): they go with where they start now, to be timed differently.
     *  marking: asked for lines marked (a timing by hand may be, for those lines only). */
    aiRequest(fixes, marking = !!(fixes && fixes.length)) {
      const key = this.key, base = this.aiTimable(marking);
      if (!key || !base) return null;
      const lines = textLines(base), times = textLineTimes(base), sh = base.shift || 0;
      const reps = lines.map((l) => HEADING.test(l) ? 1 : repeatsOf(wordsOf(l)));
      const empty = base.syncedLyrics ? parseLRC(base.syncedLyrics).filter((l) => !(l.text || "").trim()).map((l) => l.t) : [];
      const stopOf = (i) => {
        const t = times[i];
        if (t == null) return void 0;
        const next = times.slice(i + 1).find((x) => x != null && x > t) ?? Infinity;
        const s = empty.find((e) => e > t + 0.5 && e < next);
        return s == null ? void 0 : Math.round((s + sh) * 100) / 100;
      };
      this.aiAsked.set(key, { base, song: this.media.title, artist: this.media.artist, length: this.media.duration || base.duration || 0, reps });
      const out = lines.map((l, i) => {
        if (HEADING.test(l)) return { t: times[i] != null ? Math.round((times[i] + sh) * 100) / 100 : null, words: [] };
        let words4 = wordsOf(l).map((w) => UNSUNG.test(w.trim()) ? "" : toLatin(w.trim()));
        if (reps[i] > 1) {
          const sung = words4.slice(0, -1);
          words4 = Array.from({ length: reps[i] }, () => sung).flat();
        }
        const stop = stopOf(i);
        return { t: times[i] != null ? Math.round((times[i] + sh) * 100) / 100 : null, words: words4, ...stop != null ? { stop } : {} };
      });
      const units = out.map((l) => {
        const u = l.words.map((w) => this.aiUnits(w));
        return u.some((x) => x.length > 1) ? u : null;
      });
      if (fixes && fixes.length) {
        const of = this.aiLinesOfItems(), marks = /* @__PURE__ */ new Map();
        this.aiMarks.set(key, marks);
        of.forEach((q4, i) => {
          const it = this.model.items[i];
          if (q4 == null || !it || !out[q4] || out[q4].at != null || !out[q4].words.length) return;
          if (times[q4] == null && !(it.words && it.words.length) && this.model.items.some((x) => x.words && x.words.length)) {
            for (let j = i - 1; j >= 0; j--) {
              const p = this.model.items[j];
              if (!p || p.gap || !p.text || !Number.isFinite(p.t) || !(p.words && p.words.length)) continue;
              const lw = p.words && p.words.length ? p.words[p.words.length - 1] : null;
              const end = p.end ?? (lw ? lw.end ?? lw.t + 0.3 : p.t + 1);
              if (Number.isFinite(end)) out[q4] = { ...out[q4], at: Math.round(end * 100) / 100, guess: true };
              return;
            }
          }
          const at = it.words && it.words.length ? it.words[0].t : it.t;
          if (Number.isFinite(at)) out[q4] = { ...out[q4], at: Math.round(at * 100) / 100 };
        });
        const per = /* @__PURE__ */ new Map();
        for (const f of fixes) {
          const q4 = of[f.item], it = this.model.items[f.item], fix = f.fix.filter((x) => FIXES.includes(x));
          if (q4 == null || !it || !fix.length || !out[q4].words.length) continue;
          const p = per.get(q4) ?? { it, line: /* @__PURE__ */ new Set(), words: [] };
          per.set(q4, p);
          const at = f.word != null && it.words && it.words[f.word] ? sameWordIn(it.words.map((w2) => w2.text), f.word, out[q4].words) : -1;
          if (at < 0) {
            fix.forEach((x) => p.line.add(x));
            if (f.start != null) p.start = f.start;
            continue;
          }
          if (units[q4] && units[q4][at].length > 1 && (at === out[q4].words.findIndex((w2) => /[\p{L}\p{N}]/u.test(w2)) || fix.some((x) => x !== "early" && x !== "late"))) {
            fix.forEach((x) => p.line.add(x));
            if (f.start != null && at === 0) p.start = f.start;
            continue;
          }
          const had = p.words.find((w2) => w2.at === at);
          if (had) {
            fix.forEach((x) => had.fix.add(x));
            if (f.start != null) had.start = f.start;
            continue;
          }
          const w = it.words[f.word], end = w.end ?? it.words[f.word + 1]?.t ?? it.end;
          p.words.push({ at, fix: new Set(fix), was: Math.round(w.t * 100) / 100, ...end != null && Number.isFinite(end) ? { end: Math.round(end * 100) / 100 } : {}, ...f.start != null ? { start: f.start } : {} });
        }
        for (const [q4, { it, line, words: words4, start }] of per) {
          const old = it.words && it.words.length ? it.words.map((w) => w.t) : [it.t];
          const lineWas = Math.round((it.words && it.words.length ? it.words[0].t : it.t) * 100) / 100;
          const marked = { words: words4.map(({ at, was, end }) => ({ at, was, ...end != null ? { end } : {} })), line: line.size > 0 };
          if (!words4.length) out[q4] = { ...out[q4], fix: [...line], was: lineWas, ...start != null ? { start } : {} };
          else if (words4.length === 1 && !line.size) out[q4] = { ...out[q4], fix: [...words4[0].fix], was: words4[0].was, ...words4[0].end != null ? { wasEnd: words4[0].end } : {}, word: words4[0].at, ...words4[0].start != null ? { start: words4[0].start } : {} };
          else {
            const all = /* @__PURE__ */ new Set([...line, ...words4.flatMap((w) => [...w.fix])]);
            out[q4] = {
              ...out[q4],
              fix: [...all],
              was: lineWas,
              lineFix: [...line],
              ...start != null ? { start } : {},
              wordFixes: words4.sort((a, b) => a.at - b.at).map((w) => ({ word: w.at, fix: [...w.fix], was: w.was, ...w.end != null ? { wasEnd: w.end } : {}, ...w.start != null ? { start: w.start } : {} }))
            };
          }
          if (line.size && it.words && it.words.length) {
            const texts = it.words.map((w) => w.text), n = out[q4].words.length;
            const s = Array(n).fill(null), e = Array(n).fill(null);
            it.words.forEach((w, f) => {
              const j = sameWordIn(texts, f, out[q4].words);
              if (j < 0 || s[j] != null || !Number.isFinite(w.t)) return;
              const end = w.end ?? it.words[f + 1]?.t ?? it.end;
              s[j] = Math.round(w.t * 100) / 100;
              if (end != null && Number.isFinite(end) && end > w.t) e[j] = Math.round(end * 100) / 100;
            });
            if (s.some((x) => x != null)) out[q4] = { ...out[q4], shown: s, shownEnd: e };
          }
          const bv = bracketVoice(out[q4].words);
          const bracketsOnly = words4.length > 0 && !line.size && words4.every((w) => bv[w.at]) && bv.some((b, j) => !b && !!out[q4].words[j]);
          marks.set(q4, { old, ...words4.length ? marked : {}, ...bracketsOnly ? { brackets: bv } : {}, ...units[q4] ? { parts: partsKey(it.words) } : {} });
        }
      }
      if (units.some(Boolean)) {
        const starts = units.map((u) => u ? u.map(unitStarts) : null);
        this.aiAsked.get(key).units = starts;
        units.forEach((u, q4) => {
          if (!u) return;
          const l = out[q4], first = u.map((_, j) => u.slice(0, j).reduce((n, x) => n + x.length, 0));
          const shownAs = l.shown ? this.partsShown(l.shown, l.shownEnd || [], starts[q4], this.model.items[this.aiLinesOfItems().indexOf(q4)]) : null;
          out[q4] = {
            ...l,
            words: u.flat(),
            ...l.word != null ? { word: first[l.word] } : {},
            ...l.wordFixes ? { wordFixes: l.wordFixes.map((w) => ({ ...w, word: first[w.word] })) } : {},
            ...shownAs || {}
          };
        });
      }
      return { key, lrclib: Number(base.id) || 0, length: this.media.duration || base.duration || 0, lines: out };
    }
    // Where a line's words were shown, for the parts of them the AI is asked for (null where not known).
    partsShown(shown, ends, starts, it) {
      const s = [], e = [];
      starts.forEach((ats, j) => {
        const syl = shown[j] == null || ats.length < 2 ? void 0 : it?.words?.find((w) => w.syl && Math.abs(w.t - shown[j]) < 0.011)?.syl;
        const from = ats.map((at, k) => k === 0 ? shown[j] : syl?.find(([c]) => c === at)?.[1] ?? null);
        from.forEach((t, k) => {
          s.push(t == null ? null : Math.round(t * 100) / 100);
          const next = from.slice(k + 1).find((x) => x != null) ?? ends[j] ?? null;
          e.push(t != null && next != null && next > t ? Math.round(next * 100) / 100 : null);
        });
      });
      return { shown: s, shownEnd: e };
    }
    // The AI's answer for words sent in parts (see units.ts), as the lyrics' words again: from where the first
    // part heard starts to where the last ends, with where the others start.
    foldParts(key, starts, ends, letters) {
      const units = this.aiAsked.get(key)?.units;
      if (!units) return { starts, ends, letters, parts: null };
      const parts = starts.map(() => null);
      const st = starts.slice(), en = ends ? ends.slice() : null, le = letters ? letters.slice() : letters;
      units.forEach((u, i) => {
        const s = starts[i], e = ends ? ends[i] : null;
        if (!u || !s) return;
        if (s.length !== u.reduce((n, x) => n + x.length, 0)) {
          st[i] = null;
          return;
        }
        const words4 = [], wordEnd = [], own = [], syls = [];
        let p = 0;
        for (const ats of u) {
          const t = s.slice(p, p + ats.length), first = t.findIndex((x) => x != null);
          let last = t.length - 1;
          while (last >= 0 && t[last] == null) last--;
          const t0 = first < 0 ? null : t[first];
          words4.push(t0);
          wordEnd.push(last >= 0 && Array.isArray(e) ? e[p + last] ?? null : null);
          own.push(ats.length === 1 && letters?.[i] ? letters[i][p] ?? null : null);
          const syl = [];
          let before = t0 ?? 0;
          for (let k = first + 1; first >= 0 && k <= last; k++) {
            const x = t[k];
            if (x == null || x - before < PART_MIN_S - 1e-6) continue;
            syl.push([ats[k], x]);
            before = x;
          }
          syls.push(t0 != null && syl.length ? { t: t0, syl } : null);
          p += ats.length;
        }
        st[i] = words4;
        if (en) en[i] = wordEnd;
        if (le) le[i] = own;
        parts[i] = syls;
      });
      const reps = this.aiAsked.get(key)?.reps;
      if (reps) reps.forEach((n, i) => {
        const p = parts[i];
        if (n > 1 && p) parts[i] = p.slice(0, p.length / n);
      });
      return { starts: st, ends: en, letters: le, parts };
    }
    // The AI's answer as the lyrics' lines have it: a line sent several times over (marked x4) gets its
    // words from the first time, and its mark starts with the second, lasting until the last ends: the
    // line stays lit while it's sung again.
    foldRepeats(key, starts, ends) {
      const reps = this.aiAsked.get(key)?.reps;
      if (!reps || !reps.some((r) => r > 1)) return { starts, ends };
      const st = starts.slice(), en = ends ? ends.slice() : null;
      reps.forEach((n, i) => {
        const s = starts[i];
        if (n <= 1 || !s || s.length % n) return;
        const k = s.length / n, e = en && Array.isArray(en[i]) && en[i].length === s.length ? en[i] : null;
        const later = s.slice(k).find((t) => t != null) ?? null;
        st[i] = [...s.slice(0, k), later];
        if (en) en[i] = e ? [...e.slice(0, k), later != null ? [...e].reverse().find((t) => t != null) ?? null : null] : null;
      });
      return { starts: st, ends: en };
    }
    // Songs whose AI timing the person deleted: the automatic timing leaves them (also after the app
    // started again) until the person asks the AI themself.
    aiOffKey(song) {
      return "aioff:" + song;
    }
    /** Should the automatic AI timing do this song: it may, and hasn't timed every line it can yet. */
    aiWanted() {
      const key = this.key, s = this.showing;
      if (!key || !s || !this.aiMayTime(key) || this.store.get(this.aiOffKey(key))) return false;
      const base = this.aiBase(key);
      if (!base) return false;
      if (s.yourWords) {
        const y = this.yourWordsFor(key), ls = textLines(base);
        return !!y && (!y.timed || y.timed.some((l, i) => !l && !HEADING.test(ls[i] || "")));
      }
      if (!s.mine) return true;
      const e = this.store.get(this.timingKey(key)), f = e ? parseTiming(e.file) : null;
      if (!f || f.lrclib !== Number(base.id)) return true;
      const times = textLineTimes(base);
      const lines = textLines(base);
      return f.lines.some((l, i) => !l && times[i] != null && !HEADING.test(lines[i] || ""));
    }
    /** letters: when each character was heard, for timing long words by syllable.
     *  Keeps what the AI timed: each word's start (null where it couldn't place it; a line null when it
     *  heard too little of it) and, per line, when its last word ends (where the voice stops), with what
     *  it timed before for lines it didn't hear this time. Shows it at once when that song is still on.
     *  False when nothing was kept. */
    saveAiTiming(key, starts0, ends0, letters) {
      const kept = this.keepAiTiming(key, starts0, ends0, letters);
      if (kept) this.store.remove(this.aiOffKey(key));
      return kept;
    }
    keepAiTiming(key, starts0, ends0, letters0) {
      const asked = this.aiAsked.get(key);
      const whole = this.foldParts(key, starts0, ends0, letters0), { letters, parts } = whole;
      const { starts, ends } = this.foldRepeats(key, whole.starts, whole.ends);
      const marks = this.aiMarks.get(key), marked = new Set(marks?.keys() ?? []);
      if (asked && asked.base.yourWords) {
        this.noteMarks(key, starts, ends, parts);
        return this.saveAiYourWords(key, asked.base, starts, ends, marked, letters, parts);
      }
      if (!asked || this.ownTimingMade(key) === "hand" && !marked.size) {
        this.noteMarks(key, starts, ends, parts);
        return false;
      }
      const { base } = asked, lines = textLines(base);
      if (starts.length !== lines.length) {
        this.noteMarks(key, starts, ends, parts);
        return false;
      }
      const e = this.store.get(this.timingKey(key)), before = e ? parseTiming(e.file) : null;
      const old = before && before.lrclib === Number(base.id) && before.lines.length === lines.length ? before : null;
      if (marks && old) for (const [q4, m] of marks) {
        const was = old.lines[q4], now = starts[q4];
        if (!m.brackets || !was || !now || was.length !== now.length || m.brackets.length !== now.length) continue;
        const e0 = ends ? ends[q4] : null;
        const ws = Array.isArray(e0) ? [...e0] : now.map((_, j) => j === now.length - 1 && typeof e0 === "number" ? e0 : null);
        for (let j = 0; j < now.length; j++) {
          if (m.brackets[j] || was[j].t == null) continue;
          now[j] = was[j].t;
          ws[j] = was[j].end;
        }
        if (ends) ends[q4] = ws;
      }
      this.noteMarks(key, starts, ends, parts);
      const hand = new Set(old ? old.made === "ai" ? old.hand || [] : old.lines.flatMap((l, i) => l ? [i] : []) : []);
      const keep = (i) => hand.has(i) && !marked.has(i);
      const picked = mergeAnswer(lines, starts, ends, old ? old.lines : null, !old || old.made === "ai", marked, keep, letters, parts);
      const f = {
        song: asked.song,
        artist: asked.artist,
        length: asked.length,
        lrclib: Number(base.id),
        check: textCheck(lines),
        made: "ai",
        hand: [...hand].filter(keep),
        lines: picked
      };
      const r = applyTiming(base, f);
      if (!r) return false;
      const file = formatTiming(f);
      this.noteSame(key, !!e && e.file === file);
      this.store.set(this.timingKey(key), { at: this.now(), file, r });
      if (key !== this.key) {
        this.store.remove(this.pickKey(key));
        return true;
      }
      if (this.timing || !this.aiMayTime(key)) return true;
      this.store.remove(this.pickKey(key));
      this.ownPick = false;
      this.reoffer();
      this.picker.stop();
      this.showing = r;
      this.model = this.build(r);
      this.markCurrent();
      this.applyCachedTr();
      this.onChange("lyrics");
      return true;
    }
    // How many of the lines marked as timed wrong the AI's new answer changed (a word moved 0.1 s or more;
    // a word marked: it starts or ends 0.1 s or more from where it did).
    noteMarks(key, starts, ends, parts) {
      const marks = this.aiMarks.get(key);
      if (!marks) return;
      this.aiMarks.delete(key);
      let changed = 0;
      for (const [q4, { old, words: words4, line, parts: was }] of marks) {
        const now = starts[q4];
        const lineMoved = !!now && (now.some((t, i) => t != null && (old[i] == null || Math.abs(t - old[i]) >= 0.1)) || was != null && partsMoved(was, parts?.[q4]));
        if (words4 && words4.length) {
          const e = ends ? ends[q4] : null;
          const moved2 = words4.some((word) => {
            const t = now ? now[word.at] : null;
            const end = Array.isArray(e) ? e[word.at] ?? (now ? now[word.at + 1] : null) : now && word.at === now.length - 1 ? e : now ? now[word.at + 1] : null;
            return t != null && Math.abs(t - word.was) >= 0.1 || end != null && word.end != null && Math.abs(end - word.end) >= 0.1;
          });
          if (moved2 || line && lineMoved) changed++;
          continue;
        }
        if (lineMoved) changed++;
      }
      this.markResults.set(key, { marked: marks.size, changed });
    }
    noteSame(key, same) {
      if (same) this.aiSame.add(key);
      else this.aiSame.delete(key);
    }
    /** Whether the AI's last answer for this song was the timing it had already (once): asked again with
     *  nothing marked, it hears the song the same way. */
    aiSameAsBefore(key) {
      const s = this.aiSame.has(key);
      this.aiSame.delete(key);
      return s;
    }
    // Its timing deleted: an answer the AI was still working on is dropped when it comes.
    forgetAiAsk(key) {
      this.aiAsked.delete(key);
      this.aiMarks.delete(key);
      this.aiSame.delete(key);
    }
    /** After the AI timed a song again with lines marked as timed wrong: how many it changed (once). */
    markResult(key) {
      const r = this.markResults.get(key) ?? null;
      this.markResults.delete(key);
      return r;
    }
    // ---------- words the AI writes down, for a song with no lyrics (a test) ----------
    writtenKey(song) {
      return "aiwords:" + song;
    }
    aiWrittenFor(song) {
      const e = song ? this.store.get(this.writtenKey(song)) : null;
      return e && e.r && e.r.aiWritten ? e : null;
    }
    /** What the AI needs to write this song's words down: only for a song no source has lyrics for (or
     *  whose words it wrote before: to write them again, with a hint). Null otherwise. */
    // Some of the song's lyrics (a source's, or the person's; never the AI's own), for the AI writing its
    // words to see: lines spread over the song, each once, about this many letters (the AI reads ~200 words).
    knownWords(max = 420) {
      const s = this.showing, o = this.lastOffer;
      const r = s && !s.aiWritten ? s : o && o.key === this.key && o.best && !o.best.aiWritten ? o.best : null;
      if (!r) return "";
      const seen = /* @__PURE__ */ new Set(), lines = [];
      for (const l of textLines(r)) {
        const t = sungPart(l);
        if (t == null || HEADING.test(t)) continue;
        const c = cleanText(t).trim(), k = norm(c);
        if (k && !seen.has(k)) {
          seen.add(k);
          lines.push(c);
        }
      }
      if (!lines.length) return "";
      const avg = lines.reduce((n, l) => n + l.length + 1, 0) / lines.length;
      const m = Math.max(1, Math.min(lines.length, Math.floor(max / avg)));
      const out = [];
      let len = 0;
      for (let j = 0; j < m; j++) {
        const l = lines[Math.floor(j * lines.length / m)];
        if (len + l.length + 1 > max) break;
        out.push(l);
        len += l.length + 1;
      }
      return out.join("\n");
    }
    aiWriteRequest(over = false) {
      const key = this.key, m = this.model;
      if (!key || this.timing) return null;
      const written = !!(this.showing && this.showing.aiWritten);
      const shown = over && !!this.asked && (m.kind === "synced" || m.kind === "plain");
      if (!(m.kind === "none" && !this.reportedKey) && !written && !shown) return null;
      const length = this.media.duration || 0;
      if (!(length > 20)) return null;
      const e = this.aiWrittenFor(key);
      return { key, length, hint: e ? e.hint : "", known: this.knownWords() };
    }
    /** The AI is asked to write the words over the lyrics shown: once written, they show as the person's pick. */
    writeOverShown() {
      if (this.key && this.model.kind !== "none") this.writeOver.add(this.key);
    }
    /** Keeps the words the AI wrote for a song, as its lyrics (only while no source has any), and shows
     *  them at once when that song is still on. False when there was nothing to keep. */
    saveAiWritten(key, lines, hint, language) {
      const ok = lines.filter((l) => l && typeof l.text === "string" && l.text.trim() && Number.isFinite(l.t)).sort((a, b) => a.t - b.t);
      if (!key || !ok.length) return false;
      const out = [];
      let anyWords = false;
      const lang = lyricsLang(ok);
      ok.forEach((l, i) => {
        const text = l.text.replace(/\s+/g, " ").trim(), ws = wordsOf(text), next = i + 1 < ok.length ? ok[i + 1].t : null;
        const st = l.starts && l.starts.length === ws.length && l.starts.some((t) => t != null) ? l.starts : null;
        if (st) {
          const timed2 = withEnds(st, wordEnds(l.ends, ws.length)), filled = fillLine(timed2, l.t, next);
          const syls = withSyllables(timed2, ws, l.letters, next, lang);
          if (filled) {
            anyWords = true;
            const words4 = ws.map((w, j) => ({ t: filled[j].t, end: filled[j].end, text: w, ...syls[j].syl ? { syl: syls[j].syl } : {} }));
            words4[words4.length - 1].text = words4[words4.length - 1].text.trimEnd();
            out.push({ t: words4[0].t, end: words4[words4.length - 1].end, text, words: words4 });
            return;
          }
        }
        out.push({ t: l.t, end: Math.max(l.end, l.t + 0.5), text, words: null });
      });
      const r = {
        id: "ai-words",
        trackName: this.media.title,
        artistName: this.media.artist,
        duration: this.media.duration || 0,
        instrumental: false,
        syncedLyrics: null,
        plainLyrics: null,
        lyricsfile: toLyricsfile(out),
        hasWordSync: anyWords,
        aiWritten: true
      };
      this.store.set(this.writtenKey(key), { at: this.now(), r, hint: String(hint || "").slice(0, 600), language: String(language || "") });
      const over = this.writeOver.delete(key);
      if (key !== this.key || this.timing) return true;
      if (over && !(this.model.kind === "none" || this.showing && this.showing.aiWritten)) {
        this.store.set(this.pickKey(key), { at: this.now(), r, k: choiceKeyOf(r) });
        this.ownPick = true;
        this.picker.stop();
        this.showing = r;
        this.model = this.build(r);
        this.reoffer();
        this.applyCachedTr();
        this.onChange("lyrics");
        return true;
      }
      if (!(this.model.kind === "none" || this.showing && this.showing.aiWritten)) return true;
      this.picker.stop();
      this.reoffer();
      this.showing = r;
      this.model = this.build(r);
      this.markCurrent();
      this.applyCachedTr();
      this.onChange("lyrics");
      return true;
    }
    /** Forgets the words the AI wrote for this song. */
    deleteAiWritten() {
      const asked = this.asked;
      if (!this.key || !asked) return;
      this.store.remove(this.writtenKey(this.key));
      this.abort();
      this.picker.stop();
      this.dropChoices();
      this.showing = null;
      this.model = emptyModel2("loading");
      this.onChange("lyrics");
      const ctl = this.ctl = new AbortController();
      void this.runLookup({ ...asked, key: this.key, ctl, attempt: 0 });
    }
    // ---------- lyrics the person gives, for a song with none ----------
    yourKey(song) {
      return "yourwords:" + song;
    }
    yourWordsFor(song) {
      const e = song ? this.store.get(this.yourKey(song)) : null;
      return e && typeof e.text === "string" && e.r && e.r.yourWords ? e : null;
    }
    // The lyrics as given (no timing by the AI): with times when most lines start with one, as in an .lrc file.
    yourRecord(text) {
      const lines = text.split("\n").filter((l) => l.trim());
      const synced = lines.length > 0 && lines.filter((l) => LRC_TIME.test(l)).length >= lines.length / 2;
      return {
        id: "your-words",
        trackName: this.media.title,
        artistName: this.media.artist,
        duration: this.media.duration || 0,
        instrumental: false,
        syncedLyrics: synced ? text : null,
        plainLyrics: synced ? null : text,
        yourWords: true
      };
    }
    /** Can the person give this song's lyrics: none shown, or any shown (a source's they'd rather put right,
     *  the AI's, or their own), once looked up and while not timing by hand. */
    canGiveWords() {
      const k = this.model.kind;
      return !!this.key && !!this.asked && !this.timing && (k === "none" || k === "synced" || k === "plain");
    }
    /** A source's lyrics are shown (not the person's, nor the AI's words). */
    showsSourceLyrics() {
      const s = this.showing;
      return !!s && !s.yourWords && !s.aiWritten && (this.model.kind === "synced" || this.model.kind === "plain");
    }
    /** The lyrics the person gave for this song, to change them ('' if none). */
    yourWordsText() {
      const e = this.yourWordsFor(this.key);
      return e ? e.text : "";
    }
    /** What the box to give lyrics starts with: theirs, given before; else the lyrics shown (a source's), to
     *  put right, with each line's time as in an .lrc file when they have them (so they stay timed). */
    yourWordsDraft() {
      const given = this.yourWordsText(), s = this.showing;
      if (given || !s || s.aiWritten) return given;
      const f = s.lyricsfile ? parseLyricsfile(s.lyricsfile) : null;
      const ls = f ? f.lines : s.syncedLyrics ? parseLRC(s.syncedLyrics) : null, sh = s.shift || 0;
      if (ls && ls.length) {
        return ls.filter((l) => l.t + sh >= 0).map((l) => (lrcTime(l.t + sh) + l.text.replace(/\s+/g, " ")).trimEnd()).join("\n");
      }
      return textLines(s).join("\n");
    }
    // The word timing made here (by the AI or by hand) of the lyrics shown, with their lines: of the person's lyrics, or of LRCLIB's.
    // (hand: its lines fixed by hand. checked: the person said it's right.)
    aiTimingShown(key) {
      const s = this.showing;
      if (!s) return null;
      if (s.yourWords) {
        const y = this.yourWordsFor(key);
        return y && y.timed ? { lines: textLines(this.yourRecord(y.text)), timed: y.timed, hand: y.hand || [], checked: !!y.checked } : null;
      }
      if (!s.mine) return null;
      const e = this.store.get(this.timingKey(key)), f = e ? parseTiming(e.file) : null, lines = e ? textLines(e.r) : [];
      return f && f.lines.length === lines.length ? { lines, timed: f.lines, hand: f.made === "ai" ? f.hand || [] : f.lines.flatMap((l, i) => l ? [i] : []), checked: !!e.checked } : null;
    }
    /** Keeps the lyrics the person gave for this song, and shows them: from then on over any source's (a
     *  source can still be chosen in "Choose lyrics"). Empty: forgets them. False when there's nothing to keep. */
    saveYourWords(text) {
      const key = this.key;
      if (!this.canGiveWords()) return false;
      let clean = String(text || "").replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, 2e4).split("\n").map(joinedRow).join("\n");
      if (!clean) {
        if (this.yourWordsFor(key)) this.deleteYourWords();
        return false;
      }
      const before = this.aiTimingShown(key);
      const guess = [...this.yourWordsFor(key)?.guess || []];
      if (!before) clean = this.withLineTimes(clean, [], guess);
      let r = this.yourRecord(clean), timed2 = null;
      const lines = textLines(r);
      if (!lines.length) return false;
      let hand = [], checked = false;
      if (before) {
        const kept = carryLines(before.lines, before.timed, lines), carried = kept.map((l) => l.timed);
        const f = { song: this.media.title, artist: this.media.artist, length: r.duration || 0, lrclib: 0, check: textCheck(lines), made: "ai", lines: carried };
        const applied = carried.some((l) => l) ? applyTiming(r, f) : null;
        if (applied) {
          r = { ...applied, id: "your-words", mine: void 0, yourWords: true };
          timed2 = carried;
          hand = kept.flatMap((l, i) => l.timed && before.hand.includes(l.from) ? [i] : []);
          const flat = (ls) => ls.join(" ").replace(/\s+/g, " ").trim(), times = (ls) => JSON.stringify(ls.flatMap((l) => l || []));
          checked = before.checked && flat(before.lines) === flat(lines) && times(before.timed) === times(carried);
          clean = this.withLineTimes(clean, carried, guess);
          this.carryLineSettings(key, before.lines, lines, kept);
        }
      }
      const rows = new Set(clean.split("\n")), guessed = guess.filter((x) => rows.has(x));
      this.store.set(this.yourKey(key), { at: this.now(), text: clean, timed: timed2, r, ...guessed.length ? { guess: guessed } : {}, ...hand.length ? { hand } : {}, ...checked ? { checked } : {} });
      this.store.remove(this.pickKey(key));
      this.ownPick = false;
      this.picker.stop();
      this.reoffer();
      this.showing = r;
      this.model = this.build(r);
      this.markCurrent();
      this.applyCachedTr();
      this.onChange("lyrics");
      return true;
    }
    // Lyrics with a time at each line's start: a line without one (the second half of a line cut in two) gets
    // its first word's, or, with no word timed, a guess by how long the lines are, up to the next one's time.
    // (Without a time it would be left out, and the AI wouldn't know where to look for it.)
    withLineTimes(text, timed2, guess) {
      if (!this.yourRecord(text).syncedLyrics) return text;
      const rows = text.split("\n"), isText = (row) => textLines({ ...this.yourRecord(row), syncedLyrics: row }).length > 0;
      let i = 0;
      const out = rows.map((row) => {
        if (!isText(row)) return row;
        const t = timed2[i++]?.find((w) => w.t != null)?.t;
        return t == null || LRC_TIME.test(row) ? row : lrcTime(t) + row.trimStart();
      });
      const at = (row) => parseLRC(row)[0]?.t ?? null, size = (row) => wordKey2(row.replace(LRC_TIME, "")).length;
      for (let a = 0; a < out.length; a++) {
        const from = LRC_TIME.test(out[a]) ? at(out[a]) : null;
        if (from == null || !isText(out[a])) continue;
        let b = a + 1;
        while (b < out.length && !LRC_TIME.test(out[b])) b++;
        const loose = [];
        for (let k = a + 1; k < b; k++) {
          if (!isText(out[k]) || HEADING.test(out[k])) break;
          loose.push(k);
        }
        if (!loose.length) continue;
        const all = size(out[a]) + loose.reduce((n, k) => n + size(out[k]), 0), next = b < out.length ? at(out[b]) : null;
        const span = Math.min(all * SUNG_PER_LETTER, next != null ? Math.max(0, next - from) : Infinity);
        let sung = size(out[a]);
        for (const k of loose) {
          const n = size(out[k]);
          out[k] = lrcTime(from + span * sung / Math.max(1, all)) + out[k].trimStart();
          guess.push(out[k]);
          sung += n;
        }
      }
      return out.join("\n");
    }
    // A line cut in two, or lines joined: what was set by hand for the line before (who sings it, the side of
    // its words in brackets, music after it) goes for what it became.
    carryLineSettings(key, before, lines, kept) {
      const old = speakerKeys(before.map((text) => ({ text }))), now = speakerKeys(lines.map((text) => ({ text })));
      const carry = (k, set, from) => {
        if (!set) return;
        const next = { ...set };
        kept.forEach((l, i) => {
          if (l.from < 0 || !now[i]) return;
          const j = from(l, i), v = j >= 0 && old[j] ? set[old[j]] : void 0;
          if (v != null) next[now[i]] = v;
          else delete next[now[i]];
        });
        if (JSON.stringify(next) !== JSON.stringify(set)) this.store.set(k, { at: this.now(), set: next });
      };
      carry(this.speakersKey(key), this.speakersFor(key), (l) => l.from);
      carry(this.bracketsKey(key), this.bracketSidesFor(key), (l) => l.from);
      carry(this.musicKey(key), this.musicFor(key), (l, i) => kept[i + 1]?.from === l.to ? -1 : l.to);
    }
    /** Forgets the lyrics the person gave for this song, and looks it up as usual. */
    deleteYourWords() {
      const asked = this.asked;
      if (!this.key || !asked) return;
      this.store.remove(this.yourKey(this.key));
      this.abort();
      this.picker.stop();
      this.dropChoices();
      this.showing = null;
      this.model = emptyModel2("loading");
      this.onChange("lyrics");
      const ctl = this.ctl = new AbortController();
      void this.runLookup({ ...asked, key: this.key, ctl, attempt: 0 });
    }
    /** What "Upload to LRCLIB" would send for the lyrics shown, or null: only the person's own (lyrics they
     *  gave here, or words timed here, by hand or by the AI, over LRCLIB's lyrics), never a source's or the
     *  words the AI wrote. A timing that misses some of LRCLIB's lines isn't offered: it would replace
     *  them with fewer. The person's own lyrics then go without the timing (as they gave them). */
    uploadDraft() {
      const s = this.showing, key = this.key, asked = this.asked;
      if (!key || !s || !asked || this.timing || s.aiWritten || !(s.yourWords || s.mine)) return null;
      const timedLines2 = (r) => {
        const f2 = r.lyricsfile ? parseLyricsfile(r.lyricsfile) : null;
        const ls = f2 ? f2.lines : r.syncedLyrics ? parseLRC(r.syncedLyrics) : [];
        return ls.filter((l) => l.text.trim()).length ? ls.filter((l) => l.text.trim()) : null;
      };
      const complete = (r, timed2) => {
        const ls = textLines(r), ts = textLineTimes(r);
        return !!timed2 && timed2.length === ls.length && ls.every((l, i) => HEADING.test(l) || ts[i] != null || timed2[i] && timed2[i].some((w) => w.t != null));
      };
      const kind = (ls) => !ls ? "none" : ls.some((l) => l.words && l.words.length) ? "word" : "line";
      if (s.yourWords) {
        const y = this.yourWordsFor(key);
        if (!y) return null;
        const given = this.yourRecord(y.text), guess = new Set(y.guess || []);
        const bare = guess.size ? this.yourRecord(y.text.split("\n").map((row) => guess.has(row) ? row.replace(LRC_TIME, "") : row).join("\n")) : given;
        const lines2 = complete(bare, y.timed) ? timedLines2(s) : guess.size ? null : timedLines2(given);
        return {
          trackName: asked.title,
          artistName: asked.artist,
          albumName: this.media.album || "",
          duration: this.media.duration || 0,
          plain: textLines(given).join("\n"),
          lines: lines2,
          timing: kind(lines2),
          update: false
        };
      }
      const base = this.timingBase(), lines = timedLines2(s);
      const own = this.store.get(this.timingKey(key)), f = own ? parseTiming(own.file) : null;
      if (!base || !lines || !f || !complete(base, f.lines)) return null;
      return {
        trackName: base.trackName || asked.title,
        artistName: base.artistName || asked.artist,
        albumName: base.albumName || this.media.album || "",
        duration: base.duration || this.media.duration || 0,
        plain: textLines(base).join("\n"),
        lines,
        timing: kind(lines),
        update: true
      };
    }
    /** The person's own lyrics are shown: whether the AI timed their words. Null: they aren't. */
    // ---------- a timing made on this PC, checked by the person ----------
    // Where the shown lyrics' own timing is kept, when it was made here (by hand or by the AI).
    localKey() {
      const s = this.showing, key = this.key;
      if (!key || !s || this.model.kind !== "synced") return null;
      if (s.yourWords) return s.hasWordSync ? this.yourKey(key) : null;
      if (s.aiWritten) return this.writtenKey(key);
      if (s.mine) return this.timingKey(key);
      return null;
    }
    /** The lyrics showing were timed on this PC (by hand or by the AI): whether the person said the timing
     *  is right. Null: they weren't (a source's timing, or not timed). A new timing starts unchecked. */
    localSync() {
      const k = this.localKey(), e = k ? this.store.get(k) : null;
      return e ? { checked: !!e.checked } : null;
    }
    /** Says the timing made here is right (or, with false, that it isn't checked after all). */
    checkLocalSync(yes) {
      const k = this.localKey(), e = k ? this.store.get(k) : null;
      if (!k || !e) return;
      this.store.set(k, { ...e, checked: yes });
      this.onChange("lyrics");
    }
    // ---------- the person's own score of the song's lyrics (t✓) ----------
    /** Where the shown lyrics came from, in words ("LRCLIB", "Your timing", ...). Null: nothing timed shows. */
    shownSource() {
      return this.key && this.showing ? sourceOf(this.showing) : null;
    }
    /** The person's score of this song's lyrics, if they gave one: the source they scored, one score out of
     *  10 (0: not scored), their notes (plain bullet points) and whether the song is explicit (null: not said).
     *  "current" says the same source still shows. A score kept in the old way (timing and words) is dropped. */
    review() {
      if (!this.key) return null;
      const k = "review:" + this.key;
      const r = this.store.get(k);
      if (!r) return null;
      if (r.v !== 2) {
        this.store.remove(k);
        return null;
      }
      const notes = (Array.isArray(r.notes) ? r.notes : []).filter((x) => typeof x === "string" && !!x.trim());
      return { v: 2, source: r.source, score: Number(r.score) || 0, notes, explicit: typeof r.explicit === "boolean" ? r.explicit : null, at: r.at, current: r.source === this.shownSource() };
    }
    /** Keeps the score, notes and explicit mark for the source showing now (null forgets them). The score is
     *  1-10, or 0 for not scored; notes are bullets (at most 50, each up to 300 letters). With none of
     *  them it is still a check. (It doesn't check a timing made here: that stays the person's own "The timing is right".) */
    setReview(r) {
      if (!this.key) return;
      const k = "review:" + this.key;
      if (!r) {
        this.store.remove(k);
        this.onChange("lyrics");
        return;
      }
      const source = this.shownSource();
      if (!source) return;
      const score2 = Number(r.score) > 0 ? Math.max(1, Math.min(10, Math.round(Number(r.score)))) : 0;
      const notes = (Array.isArray(r.notes) ? r.notes : []).map((x) => String(x ?? "").replace(/\s+/g, " ").trim().slice(0, 300)).filter(Boolean).slice(0, 50);
      const explicit = typeof r.explicit === "boolean" ? r.explicit : null;
      this.store.set(k, { v: 2, source, score: score2, notes, explicit, at: this.now() });
      this.onChange("lyrics");
    }
    // ---------- does telnes.de answer? ----------
    // From 12 to 24 December 2026 it refused every telnes, and nobody could tell: songs only looked unchecked.
    siteFails = 0;
    /** fetch, for what's asked of telnes.de: counts the requests in a row it didn't answer ("not there" is an answer). */
    siteFetch = async (url, init) => {
      const said = (ok) => {
        if (ok) this.siteFails = 0;
        else if (globalThis.navigator?.onLine !== false) this.siteFails++;
      };
      try {
        const res = await this.fetchFn(url, init);
        said(res.ok || res.status === 404);
        return res;
      } catch (e) {
        said(false);
        throw e;
      }
    };
    /** telnes.de doesn't answer telnes (two requests in a row: one alone can be the connection). */
    siteSilent() {
      return this.siteFails >= 2;
    }
    // ---------- scores from telnes.de: what people without developer mode see (they can't score) ----------
    siteReviews = /* @__PURE__ */ new Map();
    // Songs asked for: from when they may be asked again (never this session, or SHARED_AGAIN_MS after no answer).
    siteTried = /* @__PURE__ */ new Map();
    /** telnes.de's score for this song (after loadSiteReview), with "current": its lyrics are the ones showing. */
    siteReview() {
      const k = this.siteKey();
      const r = k ? this.siteReviews.get(k) : null;
      return r ? { ...r, current: r.source === this.shownSource() } : null;
    }
    /** Asks telnes.de for this song's score, once per song in a session (again later when it didn't answer);
     *  tells onChange('lyrics') when one comes. */
    loadSiteReview() {
      const k = this.siteKey();
      if (!k || (this.siteTried.get(k) ?? 0) > this.now()) return;
      this.siteTried.set(k, Infinity);
      const shown = this.showing;
      const id = shown && Number(shown.id) > 0 ? Number(shown.id) : 0;
      const song = this.key;
      const again = () => {
        this.siteTried.set(k, this.now() + SHARED_AGAIN_MS);
      };
      siteSong(this.siteFetch, k, id).then((answer) => {
        if (answer === "failed") {
          again();
          return;
        }
        const shift = readShift(answer);
        if (shift && song) {
          this.siteShifts.set(song, shift);
          if (this.key === song && this.showing && String(this.showing.id) === shift.entry && this.handShift().site) this.rebuildShown();
        }
        const sp = readSpeakers(answer);
        if (sp && song) {
          this.siteSpeakers.set(song, sp);
          this.useSiteSpeakers();
        }
        const r = readReview(answer);
        if (!r) return;
        this.siteReviews.set(k, r);
        if (this.siteKey() === k) this.onChange("lyrics");
      }).catch(again);
    }
    // ---------- who sings which line, from telnes.de ----------
    siteSpeakers = /* @__PURE__ */ new Map();
    /** Each line's key (see speakerKeys) to its number among the words LRCLIB has (textLines of the upload
     *  shown), lined up in order: the lyrics can show a line a little differently (a "Name:" label taken
     *  off), and headings or gaps come in between. What can't be lined up is left out. */
    lineNumbers() {
      const out = /* @__PURE__ */ new Map(), s = this.showing, m = this.model;
      if (!s || m.kind !== "synced") return out;
      const lines = textLines(s).map((t) => norm(t)), keys = speakerKeys(m.items.map((it) => ({ text: it.gap ? "" : it.text || "" })));
      let j = 0;
      for (const k of keys) {
        if (!k) continue;
        const text = k.slice(0, k.lastIndexOf("#"));
        for (let x = j; x < lines.length && x < j + 8; x++) {
          if (lines[x] === text || text && lines[x].endsWith(" " + text)) {
            out.set(k, x);
            j = x + 1;
            break;
          }
        }
      }
      return out;
    }
    /** telnes.de's speakers, used for this song when the timing shown is the site's upload's (telnes sync)
     *  and nothing was set here by hand (what came from the site before is replaced by what's there now). */
    useSiteSpeakers() {
      const key = this.key, sp = key ? this.siteSpeakers.get(key) : null;
      if (!key || !sp || this.model.kind !== "synced") return;
      const e = this.store.get(this.timingKey(key)), f = e ? parseTiming(e.file) : null;
      if (!e || !e.checked || !f || f.lrclib !== sp.lrclib || !(this.showing && this.showing.mine)) return;
      const had = this.store.get(this.speakersKey(key));
      if (had && had.set && Object.keys(had.set).length && !had.site) return;
      const byLine = /* @__PURE__ */ new Map();
      for (const [k, n] of this.lineNumbers()) byLine.set(n, k);
      const set = {};
      for (const { line, who } of sp.list) {
        const k = byLine.get(line);
        if (k) set[k] = who.replace(/\s+/g, " ").trim();
      }
      if (JSON.stringify(set) === JSON.stringify(had ? had.set : {})) return;
      if (Object.keys(set).length) this.store.set(this.speakersKey(key), { at: this.now(), set, site: true });
      else this.store.remove(this.speakersKey(key));
      this.model = this.build(this.showing);
      this.markCurrent();
      this.applyCachedTr();
      this.onChange("lyrics");
    }
    /** The song's name on telnes.de (as telnesDeDraft sends it). */
    siteKey() {
      return this.key && this.asked ? cacheKeyOf(this.asked.artist, this.asked.title) : null;
    }
    // ---------- tying the AI's timing of the person's own words to an LRCLIB upload ----------
    linkCheck = null;
    /** Can the timing of the person's own words be tied to an LRCLIB upload (they're shown, and timed)? */
    canLinkLrclib() {
      const y = this.key ? this.yourWordsFor(this.key) : null;
      return !!y && !!y.timed && !!(this.showing && this.showing.yourWords);
    }
    /** Fetches LRCLIB upload "id" and compares its lines with the person's timed words. "fits": the same
     *  number of lines, and the same number of words in each, so every word time has its word; "differ":
     *  the lines whose text isn't exactly the same (shown to the person before they link). Nothing changes yet. */
    async checkLrclibLink(id) {
      const key = this.key, y = key ? this.yourWordsFor(key) : null;
      this.linkCheck = null;
      if (!key || !y || !y.timed || !(id > 0)) return { ok: false, why: "none" };
      let got;
      try {
        got = await this.lrclib.byId(id, new AbortController().signal);
      } catch {
        return { ok: false, why: "failed" };
      }
      if (!got || typeof got !== "object") return { ok: false, why: "none" };
      if (this.key !== key) return { ok: false, why: "failed" };
      const r = { id: Number(got.id) || id, trackName: got.trackName, artistName: got.artistName, albumName: got.albumName, duration: got.duration, instrumental: !!got.instrumental, plainLyrics: got.plainLyrics ?? null, syncedLyrics: got.syncedLyrics ?? null };
      if (!r.syncedLyrics && !r.plainLyrics) return { ok: false, why: "plain" };
      const mine = textLines(this.yourRecord(y.text)), theirs = textLines(r);
      if (mine.length !== theirs.length) return { ok: false, why: "count", yours: mine.length, theirs: theirs.length };
      const bad = mine.findIndex((l, i) => wordsOf(l).length !== wordsOf(theirs[i]).length);
      if (bad >= 0) return { ok: false, why: "words", line: bad + 1 };
      const same = (a) => a.normalize("NFC").replace(/\s+/g, " ").trim();
      const differ = mine.map((l, i) => ({ line: i + 1, yours: l, theirs: theirs[i] })).filter((d) => same(d.yours) !== same(d.theirs));
      this.linkCheck = { key, id: Number(r.id), r };
      return { ok: true, name: String(r.trackName || ""), artist: String(r.artistName || ""), lines: theirs.length, differ };
    }
    /** Ties the timing to the upload checked last: it becomes this song's own timing for that upload's
     *  words (as made by the AI), and the person's own words are put away. Its score (if any) goes along. */
    linkLrclib() {
      const key = this.key, c = this.linkCheck, y = key ? this.yourWordsFor(key) : null;
      this.linkCheck = null;
      if (!key || !c || c.key !== key || !y || !y.timed) return false;
      const mine = textLines(this.yourRecord(y.text)).map(wordsOf), theirs = textLines(c.r).map(wordsOf);
      const lines = y.timed.map((l, i) => l && l.map((w, j) => timeFor(w, mine[i]?.[j] ?? "", theirs[i]?.[j] ?? "")));
      const f = { song: this.media.title, artist: this.media.artist, length: this.media.duration || c.r.duration || 0, lrclib: c.id, check: textCheck(textLines(c.r)), made: "ai", lines };
      const r = applyTiming(c.r, f);
      if (!r) return false;
      const review = this.store.get("review:" + key);
      this.store.set(this.timingKey(key), { at: this.now(), file: formatTiming(f), r, ...y.checked ? { checked: true } : {} });
      this.store.remove(this.pickKey(key));
      this.store.remove(this.yourKey(key));
      this.ownPick = false;
      this.reoffer();
      this.showing = r;
      this.model = this.build(r);
      this.applyCachedTr();
      if (review && review.source === "Your lyrics") this.store.set("review:" + key, { ...review, source: sourceOf(r) });
      this.onChange("lyrics");
      return true;
    }
    /** The words shown were written down by the AI. */
    aiWordsShown() {
      return !!this.showing && !!this.showing.aiWritten;
    }
    yourWordsShown() {
      const s = this.showing;
      return s && s.yourWords ? { timed: !!s.hasWordSync } : null;
    }
    /** Forgets the AI's timing of the person's lyrics; the lyrics stay, as they gave them. */
    deleteYourTiming() {
      const key = this.key, y = this.yourWordsFor(key);
      if (!y || !y.timed) return;
      this.forgetAiAsk(key);
      this.store.set(this.aiOffKey(key), { at: this.now() });
      const r = this.yourRecord(y.text);
      this.store.set(this.yourKey(key), { at: this.now(), text: y.text, timed: null, r, ...y.guess ? { guess: y.guess } : {} });
      if (!(this.showing && this.showing.yourWords) || this.timing) return;
      this.showing = r;
      this.model = this.build(r);
      this.markCurrent();
      this.applyCachedTr();
      this.onChange("lyrics");
    }
    // What the AI timed of the person's lyrics: kept with them, and shown when that song is still on.
    saveAiYourWords(key, base, starts, ends, marked, letters, parts) {
      const e = this.yourWordsFor(key), lines = textLines(base);
      if (!e || starts.length !== lines.length || textCheck(textLines(this.yourRecord(e.text))) !== textCheck(lines)) return false;
      const old = e.timed && e.timed.length === lines.length ? e.timed : null;
      const before = e.timed ? JSON.stringify(e.timed) : "";
      const hand = new Set(old ? e.hand || [] : []), keep = (i) => hand.has(i) && !marked.has(i);
      const timed2 = mergeAnswer(lines, starts, ends, old, true, marked, keep, letters, parts);
      const f = { song: this.media.title, artist: this.media.artist, length: base.duration || 0, lrclib: 0, check: textCheck(lines), made: "ai", lines: timed2 };
      const applied = applyTiming(base, f);
      if (!applied) return false;
      this.noteSame(key, before === JSON.stringify(timed2));
      const r = { ...applied, id: "your-words", mine: void 0, yourWords: true };
      const stillHand = [...hand].filter(keep);
      this.store.set(this.yourKey(key), { at: this.now(), text: e.text, timed: timed2, r, ...e.guess ? { guess: e.guess } : {}, ...stillHand.length ? { hand: stillHand } : {} });
      if (key !== this.key) {
        this.store.remove(this.pickKey(key));
        return true;
      }
      if (this.timing || !(this.showing && this.showing.yourWords)) return true;
      this.showing = r;
      this.model = this.build(r);
      this.markCurrent();
      this.applyCachedTr();
      this.onChange("lyrics");
      return true;
    }
    // ---------- who sings which lines, set by hand ----------
    // Kept for good per song, by line (see speakerKeys): a name, or '' for no one in particular. They
    // go over what the lyrics say, for any lyrics of the song shown.
    speakersKey(song) {
      return "speakers:" + song;
    }
    speakersFor(song) {
      const e = song ? this.store.get(this.speakersKey(song)) : null;
      return e && e.set && typeof e.set === "object" ? e.set : null;
    }
    build(r) {
      const sh = this.handShiftOf(r);
      const m = buildLyrics(r && sh ? { ...r, shift: (r.shift || 0) + sh } : r, this.media, this.speakersFor(this.key), this.musicFor(this.key));
      if (r && sh) m.shift = r.shift || 0;
      if (r && r.joined) this.sentWithJoined(r, m);
      this.lend(m);
      return m;
    }
    // The translations the two sources of joined lyrics sent with them, in the language asked for.
    sentWithJoined(r, m) {
      const all = Object.values(r.sentTrs || {}), into = this.sentInto(r.sentTrs) || {};
      for (const it of m.items) {
        const k = it.gap || !it.text ? "" : norm(it.text);
        if (k && (!it.tr || all.some((t) => t[k] === it.tr))) it.tr = into[k] || "";
      }
    }
    /** Puts a translation someone wrote under lyrics that have none, before the AI's: LRCLIB's entry's first ("Nân",
     *  Alis: Better Lyrics has the word timing, LRCLIB the English, 2026-12-27), then the ones Better Lyrics and
     *  lrc.red send with their lyrics (the user's choice over the AI's, 2026-12-28). LRCLIB's only into English, as
     *  nothing says which language an upload's second half is in. */
    lend(m) {
      const lent = this.lent;
      if (!lent || lent.key !== this.key || m.kind !== "synced") return false;
      const items = m.items.filter((it) => !it.gap && it.text), had = this.lentFrom.get(m);
      if (!had && items.some((it) => it.tr)) return false;
      for (const name of LENDERS) {
        if (name === had) return false;
        const lines = lent.lines[name]?.() || [];
        if (!lines.length || name === "LRCLIB" && norm(this.options.translateTo).split(" ")[0] !== "english") continue;
        const trs = matchTranslations(lines, items.map((it) => ({ t: it.t, text: it.text })));
        if (!trs || !Object.keys(trs).length) continue;
        for (const it of items) it.tr = trs[norm(it.text)] || "";
        this.lentFrom.set(m, name);
        return true;
      }
      return false;
    }
    // Another language to translate into: the translations in the one before go, and those there are in the new one come.
    newLanguage() {
      const lent = this.lentFrom.has(this.model);
      for (const it of this.textItems()) {
        delete it.aiTr;
        it.aiOver = false;
        if (lent) it.tr = "";
      }
      this.lentFrom.delete(this.model);
      if (!this.key) return;
      if (this.showing && this.showing.joined && this.model.kind === "synced") this.sentWithJoined(this.showing, this.model);
      this.lend(this.model);
      this.applyCachedTr();
      this.followTranslation();
    }
    // The translations sent with lyrics in the language asked for, or null.
    sentInto(all) {
      const want = norm(this.options.translateTo).split(" ")[0];
      for (const [lang, t] of Object.entries(all || {})) {
        try {
          if (norm(new Intl.DisplayNames(["en"], { type: "language" }).of(lang.split("-")[0])).split(" ")[0] === want) return t;
        } catch {
        }
      }
      return null;
    }
    // The answers of those that can have a translation, or a moment without them.
    async lentHeard() {
      if (!this.lent || this.lent.key !== this.key) return;
      let timer = 0;
      await Promise.race([this.lent.heard, new Promise((done) => {
        timer = setTimeout(done, LENT_WAIT_MS);
      })]);
      if (timer) clearTimeout(timer);
    }
    // ---------- a whole entry moved by hand (Fireball's lrc.red lines all came late, 2026-12-12) ----------
    // Kept per song, for one entry (its id): other entries of the song, and other songs, aren't moved.
    // telnes.de can hold one too (approved there); one set here goes before it, 0 included.
    handShiftKey(song) {
      return "hshift:" + song;
    }
    siteShifts = /* @__PURE__ */ new Map();
    static shiftable(r) {
      return !!r && r.id != null && r.id !== "" && !r.mine && !r.yourWords && !r.aiWritten;
    }
    handShiftMs(r) {
      if (!_LyricsEngine.shiftable(r) || !this.key) return { ms: 0, site: false };
      if (r.joined) {
        const j = this.joinedFor(this.key);
        return { ms: j && j.r.id === r.id && j.shift || 0, site: false };
      }
      const entry = String(r.id);
      const own = this.store.get(this.handShiftKey(this.key));
      if (own && own.entry === entry && Number.isFinite(own.ms)) return { ms: own.ms, site: false };
      const site = this.siteShifts.get(this.key);
      return site && site.entry === entry ? { ms: site.ms, site: true } : { ms: 0, site: false };
    }
    handShiftOf(r) {
      return this.handShiftMs(r).ms / 1e3;
    }
    /** Can the lyrics shown be moved as a whole (timed lyrics from a source, not a timing made here)? */
    canShift() {
      return this.model.kind === "synced" && _LyricsEngine.shiftable(this.showing);
    }
    /** How far the lyrics shown are moved (ms, later when more than 0), and whether telnes.de's move is the one used. */
    handShift() {
      return this.handShiftMs(this.showing);
    }
    /** Moves the lyrics shown by ms in all (null: back to none here, telnes.de's if it has one). */
    setHandShift(ms3) {
      const r = this.showing, key = this.key;
      if (!key || !this.canShift() || !r) return;
      const v = Math.max(-SHIFT_MAX_MS, Math.min(SHIFT_MAX_MS, Math.round((ms3 || 0) / 10) * 10));
      if (r.joined) {
        const j = this.joinedFor(key);
        if (!j) return;
        this.store.set(this.joinedKey(key), { ...j, shift: v });
      } else if (ms3 == null) this.store.remove(this.handShiftKey(key));
      else {
        this.store.set(this.handShiftKey(key), { at: this.now(), entry: String(r.id), ms: v });
      }
      this.rebuildShown();
    }
    rebuildShown() {
      this.model = this.build(this.showing);
      this.markCurrent();
      this.applyCachedTr();
      this.onChange("lyrics");
    }
    /** The move to send to telnes.de with the song: the one set here for the entry shown, if any. */
    shiftDraft() {
      const r = this.showing;
      if (!this.key || !_LyricsEngine.shiftable(r)) return {};
      const own = this.store.get(this.handShiftKey(this.key));
      return own && own.entry === String(r.id) && SHIFT_ENTRY.test(own.entry) ? { shift: { entry: own.entry, ms: own.ms } } : {};
    }
    /** The speakers named in this song's lyrics now, in order, and any set by hand before. */
    speakerNames() {
      const out = [], seen = /* @__PURE__ */ new Set();
      const add = (n) => {
        const k = norm(n);
        if (k && !seen.has(k)) {
          seen.add(k);
          out.push(n.trim());
        }
      };
      for (const it of this.model.items) if (it.speaker) add(it.speaker);
      for (const v of Object.values(this.speakersFor(this.key) || {})) if (v && !PLACE.test(v)) add(v);
      return out;
    }
    /** Where these lines (model.items) were put by hand (an agent, see setSpeakers), or undefined. */
    placesSet(items) {
      const set = this.speakersFor(this.key) || {}, m = this.model;
      const keys = speakerKeys(m.items.map((it) => ({ text: it.gap ? "" : it.text || "" })));
      return items.map((i) => {
        const v = keys[i] ? set[keys[i]] : void 0;
        return v != null && PLACE.test(v) ? v : void 0;
      });
    }
    /** Sets who sings these lines (model.items): a name, '' for no one in particular, or null for as the lyrics say. */
    setSpeaker(items, name) {
      return this.setSpeakers([{ items, name }]);
    }
    /** The same for several parts at once (later parts win). */
    setSpeakers(parts) {
      const key = this.key, m = this.model;
      if (!key || m.kind !== "synced" || !this.showing) return false;
      const keys = speakerKeys(m.items.map((it) => ({ text: it.gap ? "" : it.text || "" })));
      const set = { ...this.speakersFor(key) || {} };
      let any = false;
      for (const p of parts) {
        const who = p.name == null ? null : p.name.replace(/\s+/g, " ").trim().slice(0, 40);
        for (const i of p.items) {
          const k = keys[i];
          if (!k) continue;
          if (who == null) delete set[k];
          else set[k] = who;
          any = true;
        }
      }
      if (!any) return false;
      if (Object.keys(set).length) this.store.set(this.speakersKey(key), { at: this.now(), set });
      else this.store.remove(this.speakersKey(key));
      this.model = this.build(this.showing);
      this.markCurrent();
      this.applyCachedTr();
      this.onChange("lyrics");
      return true;
    }
    // ---------- music parts put by hand ----------
    // Where the lyrics show no instrumental break but the person does: after a line, or at the end of the
    // song. Kept for good per song, by line (see speakerKeys; MUSIC_END for the end), so it holds for
    // re-timed lyrics too.
    musicKey(song) {
      return "music:" + song;
    }
    musicFor(song) {
      const e = song ? this.store.get(this.musicKey(song)) : null;
      return e && e.set && typeof e.set === "object" ? e.set : null;
    }
    /** Whether a music part was put by hand after this line (model.items index), or (item: 'end') at the end of the song. */
    musicPartSet(item) {
      const set = this.musicFor(this.key);
      if (!set) return false;
      if (item === "end") return !!set[MUSIC_END];
      const k = speakerKeys(this.model.items.map((it) => ({ text: it.gap ? "" : it.text || "" })))[item];
      return !!k && !!set[k];
    }
    /** Puts a music part after this line (model.items index) or at the end of the song, or takes it away. */
    setMusicPart(item, on) {
      const key = this.key, m = this.model;
      if (!key || m.kind !== "synced" || !this.showing) return false;
      const k = item === "end" ? MUSIC_END : speakerKeys(m.items.map((it) => ({ text: it.gap ? "" : it.text || "" })))[item];
      if (!k) return false;
      const set = { ...this.musicFor(key) || {} };
      if (on) set[k] = true;
      else delete set[k];
      if (Object.keys(set).length) this.store.set(this.musicKey(key), { at: this.now(), set });
      else this.store.remove(this.musicKey(key));
      this.model = this.build(this.showing);
      this.markCurrent();
      this.applyCachedTr();
      this.onChange("lyrics");
      return true;
    }
    // ---------- where a line's words in brackets go, set by hand ----------
    // They show on their own row under the line's other words: as the line is (the default), or on the
    // left or the right. Kept for good per song, by line (see speakerKeys).
    bracketsKey(song) {
      return "brackets:" + song;
    }
    bracketSidesFor(song) {
      const e = song ? this.store.get(this.bracketsKey(song)) : null;
      return e && e.set && typeof e.set === "object" ? e.set : null;
    }
    /** Where these lines' (model.items) words in brackets were put: 'left', 'right', or undefined (as the line is). */
    bracketSides(items) {
      const set = this.bracketSidesFor(this.key) || {};
      const keys = speakerKeys(this.model.items.map((it) => ({ text: it.gap ? "" : it.text || "" })));
      return items.map((i) => {
        const v = keys[i] ? set[keys[i]] : void 0;
        return v === "left" || v === "right" ? v : void 0;
      });
    }
    /** Puts these lines' words in brackets on the left or the right under them, or (null) as the line is. */
    setBracketSide(items, side) {
      const key = this.key, m = this.model;
      if (!key || m.kind !== "synced") return false;
      const keys = speakerKeys(m.items.map((it) => ({ text: it.gap ? "" : it.text || "" })));
      const set = { ...this.bracketSidesFor(key) || {} };
      let any = false;
      for (const i of items) {
        const k = keys[i];
        if (!k) continue;
        if (side == null) delete set[k];
        else set[k] = side;
        any = true;
      }
      if (!any) return false;
      if (Object.keys(set).length) this.store.set(this.bracketsKey(key), { at: this.now(), set });
      else this.store.remove(this.bracketsKey(key));
      this.onChange("lyrics");
      return true;
    }
    /* ---------- adjusting a line's word timing by hand ---------- */
    // The timing made here that the lyrics shown have: over LRCLIB's lyrics (by the AI or by hand), or the
    // AI's of the person's own lyrics; with the lyrics it times.
    adjustSource() {
      const key = this.key, s = this.showing;
      if (!key || !s || this.timing || this.model.kind !== "synced") return null;
      if (s.yourWords) {
        const y = this.yourWordsFor(key);
        return y && y.timed ? { base: this.yourRecord(y.text), lines: y.timed, y } : null;
      }
      if (!s.mine) return null;
      const e = this.store.get(this.timingKey(key)), f = e ? parseTiming(e.file) : null, base = this.timingBase();
      if (!f || !base || f.lrclib !== Number(base.id) || f.lines.length !== textLines(base).length) return null;
      return { base, lines: f.lines, f };
    }
    /** A line shown (model.items) whose words were timed here: its words (as the lyrics have them) with
     *  when each starts and ends (null: not timed; an end null: it lasts until the next word), to adjust
     *  by hand. Null when it can't be. */
    lineTiming(item) {
      const src = this.adjustSource(), q4 = src ? this.aiLinesOfItems()[item] : null;
      if (!src || q4 == null) return null;
      const l = src.lines[q4], words4 = wordsOf(textLines(src.base)[q4] || "");
      if (!l || l.length !== words4.length || !l.some((w) => w.t != null)) return null;
      return { words: words4, t: l.map((w) => w.t), end: l.map((w) => w.end) };
    }
    /** Keeps new times for a line's words (as lineTiming gives them: starts in order, each end after its
     *  start) and shows them. The timing stays the AI's, if it was: timing again with AI redoes the line. */
    setLineTiming(item, t, end) {
      const key = this.key, src = this.adjustSource(), q4 = src ? this.aiLinesOfItems()[item] : null;
      if (!src || q4 == null) return false;
      const old = src.lines[q4];
      if (!old || t.length !== old.length || end.length !== old.length) return false;
      const r2 = (x) => x == null ? null : Math.round(x * 100) / 100;
      let last = -Infinity;
      for (let j = 0; j < t.length; j++) {
        const a = r2(t[j]), b = r2(end[j]);
        if (a == null) continue;
        if (!Number.isFinite(a) || a < 0 || a < last || b != null && !(b > a)) return false;
        last = a;
      }
      const lines = src.lines.slice();
      lines[q4] = t.map((a, j) => ({ t: r2(a), end: a == null ? null : r2(end[j]) }));
      let r;
      if (src.y) {
        const f = { song: this.media.title, artist: this.media.artist, length: src.base.duration || 0, lrclib: 0, check: textCheck(textLines(src.base)), made: "ai", lines };
        const applied = applyTiming(src.base, f);
        r = applied ? { ...applied, id: "your-words", mine: void 0, yourWords: true } : null;
        if (r) this.store.set(this.yourKey(key), { at: this.now(), text: src.y.text, timed: lines, r, ...src.y.guess ? { guess: src.y.guess } : {}, hand: [.../* @__PURE__ */ new Set([...src.y.hand || [], q4])] });
      } else {
        const f = { ...src.f, lines, ...src.f.made === "ai" ? { hand: [...src.f.hand || [], q4] } : {} };
        r = applyTiming(src.base, f);
        if (r) this.store.set(this.timingKey(key), { at: this.now(), file: formatTiming(f), r });
      }
      if (!r) return false;
      if (this.ownPick) this.store.remove(this.pickKey(key));
      this.ownPick = false;
      this.reoffer();
      this.showing = r;
      this.model = this.build(r);
      this.markCurrent();
      this.applyCachedTr();
      this.onChange("lyrics");
      return true;
    }
    /** Forgets the words timed here for this song, and looks it up as usual. */
    deleteOwnTiming() {
      const asked = this.asked;
      if (!this.key || !asked) return;
      if (this.ownTimingMade(this.key) === "ai") this.store.set(this.aiOffKey(this.key), { at: this.now() });
      this.store.remove(this.timingKey(this.key));
      this.forgetAiAsk(this.key);
      this.abort();
      this.picker.stop();
      this.dropChoices();
      this.showing = null;
      this.model = emptyModel2("loading");
      this.onChange("lyrics");
      const ctl = this.ctl = new AbortController();
      void this.runLookup({ ...asked, key: this.key, ctl, attempt: 0 });
    }
    pickKey(song) {
      return "pick|" + song;
    }
    ownPickFor(song) {
      const p = song ? this.store.get(this.pickKey(song)) : null;
      return p && p.r && typeof p.k === "string" ? p : null;
    }
    // ---------- two sources' lyrics combined by the person (see join.ts, joinmenu.ts) ----------
    // Kept on their own ("joined:…"), and picked for the song: the sources' lyrics, and any words or timing made
    // here, stay as they are. telnes.de isn't sent them: it knows one source for a song (see SITE_SOURCES).
    joinedKey(song) {
      return "joined:" + song;
    }
    joinedFor(song) {
      const e = song ? this.store.get(this.joinedKey(song)) : null;
      return e && e.r && e.r.joined && Array.isArray(e.r.joined.parts) ? e : null;
    }
    /** The combined lyrics kept for this song, or null. */
    joinedKept() {
      return this.joinedFor(this.key)?.r ?? null;
    }
    /** The combined lyrics, when they're the ones shown. */
    joinedShown() {
      return this.key && this.showing && this.showing.joined ? this.showing : null;
    }
    /** The sources' timed lyrics found for the song, best first, as each shows on its own: those that can be combined. */
    joinSides() {
      const o = this.offered;
      if (!o || o.key !== this.key) return [];
      return (this.choices || []).flatMap((c) => {
        const r = o.recs.get(c.key);
        if (!r || c.doubt || !SITE_SOURCES.includes(c.source) || !hasSynced(r)) return [];
        const sh = this.handShiftOf(r), lines = shownLines(sh ? { ...r, shift: (r.shift || 0) + sh } : r, this.media);
        if (lines.filter((l) => l.text).length < 2) return [];
        const sent = r.sentTrs || (c.source === "Better Lyrics" ? this.betterApi : c.source === "lrc.red" ? this.lrcRed : null)?.savedTranslations(this.media);
        return [{ key: c.key, source: c.source, detail: c.detail, r: sent ? { ...r, sentTrs: sent } : r, lines, rank: rankOf(r), ...sh ? { moved: true } : {} }];
      });
    }
    /** Can two sources be combined for this song (cheap: asked for the menus)? */
    canJoin() {
      const o = this.offered;
      return !!o && o.key === this.key && !this.timing && (this.choices || []).filter((c) => !c.doubt && SITE_SOURCES.includes(c.source) && hasSynced(o.recs.get(c.key))).length > 1;
    }
    /** Which of the lyrics found is shown (its key among the choices). */
    shownKey() {
      return this.showing ? choiceKeyOf(this.showing) : "";
    }
    /** Keeps these combined lyrics for the song, and shows them. */
    keepJoined(r) {
      const key = this.key, o = this.lastOffer;
      if (!key || !r.joined || !o || o.key !== key) return false;
      const pick4 = this.ownPickFor(key), before = pick4 ? pick4.r.joined ? this.joinedFor(key)?.before : pick4.k : void 0;
      const had = this.joinedFor(key), shift = had && had.r.id === r.id && had.shift || 0;
      this.store.set(this.joinedKey(key), { at: this.now(), r, ...before ? { before } : {}, ...shift ? { shift } : {} });
      this.offerChoices(o.best, o.answers);
      this.choose(choiceKeyOf(r));
      return true;
    }
    /** Forgets them. If they were shown, the song goes back to what the person had picked before, or to "Automatic". */
    deleteJoined() {
      const key = this.key, asked = this.asked, e = this.joinedFor(key), shown = !!this.joinedShown(), o = this.lastOffer;
      if (!key || !asked || !e) return;
      this.store.remove(this.joinedKey(key));
      if (this.ownPickFor(key)?.r.joined) this.store.remove(this.pickKey(key));
      if (!shown) {
        this.reoffer();
        return;
      }
      if (o && o.key === key && !this.gathering) {
        this.offerChoices(o.best, o.answers);
        const was = e.before && this.offered.recs.has(e.before) ? e.before : "auto";
        if (was !== "auto" || this.offered.auto) {
          this.choose(was);
          return;
        }
      }
      this.abort();
      this.picker.stop();
      this.dropChoices();
      this.ownPick = false;
      this.showing = null;
      this.model = emptyModel2("loading");
      this.onChange("lyrics");
      const ctl = this.ctl = new AbortController();
      void this.runLookup({ ...asked, key, ctl, attempt: 0 });
    }
    dropChoices() {
      const had = !!this.choices || this.gathering;
      this.choices = null;
      this.offered = null;
      this.gathering = false;
      this.lastOffer = null;
      if (had) this.onChange("choices");
    }
    // Every answer the sources gave, best first as LYRICS_PRIORITY ranks them, plus the line timing of
    // an upload timed by word (LRCLIB's word timing is sometimes off where its line timing isn't), and
    // LRCLIB's other uploads of the song. Labelled by source and timing only.
    offerChoices(best, answers) {
      const key = this.key;
      this.lastOffer = { key, best, answers };
      const y = this.yourWordsFor(key), mine = y ? null : this.ownTimingFor(key), w = this.aiWrittenFor(key);
      const auto = y && y.r || mine || best || w && w.r || null;
      const both = this.joinedFor(key);
      answers = [["Your lyrics", y ? y.r : null], ["Your timing", mine], ["The AI’s words", w ? w.r : null], ...both ? [[joinedName(both.r), both.r]] : [], ...answers];
      const recs = /* @__PURE__ */ new Map(), list = [];
      const curated = answers.filter(([s, r]) => s !== "LRCLIB" && !s.startsWith("Your") && !s.startsWith("The AI") && !r?.joined).map(([, r]) => r);
      const add = (r, source, extra = "") => {
        if (!r || !hasAny(r) || list.length >= OFFER_MAX) return;
        const key2 = choiceKeyOf(r);
        if (recs.has(key2)) return;
        const few = r.unison && !r.unison.api && r.unison.confidence === "low" ? "few votes so far" : "";
        const doubt = source === "LRCLIB" && otherSongsWords(r, curated);
        recs.set(key2, r);
        list.push({ key: key2, source, detail: [doubt ? "probably a different song" : "", timingText(r), extra, few].filter(Boolean).join(" · "), length: lengthText(r.duration), current: false, doubt });
      };
      const withLines = (r, source, extra = "") => {
        add(r, source, extra);
        if (r && hasWordTiming(r) && r.syncedLyrics) add(asLineTimed(r), source, extra || "same upload");
      };
      for (const [source, r] of answers) {
        if (source !== "LRCLIB") {
          add(r, source);
          continue;
        }
        withLines(r, source);
        for (const x of r && r.alts || []) withLines(x, source, "another upload");
      }
      const rank = (r) => r && (r.mine || r.yourWords) ? -1 : r && r.joined ? -0.5 : rankOf(r);
      list.sort((x, y2) => rank(recs.get(x.key)) - rank(recs.get(y2.key)) || 0);
      this.offered = { key: this.key, auto, recs };
      this.choices = list.length ? [{ key: "auto", source: "Automatic", detail: auto ? sourceOf(auto) + ", " + timingText(auto) : "none found", length: "", current: false }, ...list] : null;
      this.markCurrent();
    }
    // The person's own lyrics or timing changed: the same answers, offered again (once the lyrics shown are set).
    reoffer() {
      const key = this.key;
      queueMicrotask(() => {
        const o = this.lastOffer;
        if (!o || o.key !== key || this.key !== key) return;
        this.offerChoices(o.best, o.answers);
        this.onChange("choices");
      });
    }
    markCurrent() {
      if (!this.choices) return;
      const k = this.ownPick && this.showing ? choiceKeyOf(this.showing) : "auto";
      for (const c of this.choices) c.current = c.key === k;
    }
    /** Shows these lyrics (a key of choices), and keeps them for this song; "auto" goes back to the ranking. */
    choose(key) {
      const o = this.offered, asked = this.asked;
      if (!o || o.key !== this.key || !asked) return;
      const r = key === "auto" ? o.auto : o.recs.get(key);
      if (key !== "auto" && !r) return;
      this.picker.stop();
      if (key === "auto") {
        this.store.remove(this.pickKey(this.key));
        this.ownPick = false;
      } else {
        const { alts: _alts, picked: _picked, ...keep } = r;
        this.store.set(this.pickKey(this.key), { at: this.now(), r: keep, k: key });
        this.ownPick = true;
      }
      this.showing = r || null;
      this.model = this.build(r || null);
      if (!this.ownPick && this.model.kind === "synced" && r) this.picker.start(r, cacheKeyOf(asked.artist, asked.title));
      this.markCurrent();
      this.applyCachedTr();
      this.onChange("lyrics");
      this.onChange("choices");
    }
    /** Lyrics whose timing was fitted here from another version: shown as unsynced lines for this play instead. */
    unsync() {
      const m = this.model;
      if (m.kind !== "synced") return;
      const plain3 = m.items.filter((it) => !it.gap && it.text).map((it) => ({ text: it.text, tr: it.tr, aiTr: it.aiTr, aiOver: it.aiOver }));
      if (!plain3.length) return;
      this.picker.stop();
      this.model = { ...emptyModel2("plain"), plain: plain3, source: m.source, trackId: m.trackId, matchDuration: m.matchDuration };
      const lender = this.lentFrom.get(m);
      if (lender) this.lentFrom.set(this.model, lender);
      this.onChange("lyrics");
    }
    /* ---------- lookup ---------- */
    abort() {
      if (this.ctl) this.ctl.abort();
      if (this.timer) clearTimeout(this.timer);
      this.timer = 0;
    }
    endTrack() {
      this.abort();
      this.cancelPrep();
      this.picker.stop();
      this.dropChoices();
      this.ownPick = false;
      this.stopTiming();
      this.key = "";
      Object.assign(this.media, { title: "", artist: "", album: "", duration: 0 });
      this.model = emptyModel2(null);
      this.clock.setPlaying(false, this.perfNow());
      this.onChange("track");
      this.onChange("lyrics");
    }
    // The song's length arrived after its lyrics were chosen (found instantly from the cache, or the
    // host was slow to say). If they're from an upload of a different length, look once more:
    // with the length known, the right upload is usually there.
    durationKnown() {
      const m = this.model;
      if (!this.key || !this.asked || m.kind !== "synced" || this.recheckKey === this.key || this.ownPick || m.mine) return;
      if (!(this.media.duration > 0) || !this.finder.lengthOff(m.matchDuration) && !(m.timingEnd > this.media.duration + 2)) return;
      const c = this.store.get(cacheKeyOf(this.asked.artist, this.asked.title));
      if (c && c.durFor && Math.abs(c.durFor - this.media.duration) <= 2) return;
      this.recheckKey = this.key;
      this.abort();
      const ctl = this.ctl = new AbortController();
      void this.runLookup({ ...this.asked, key: this.key, ctl, attempt: 0, recheck: true });
    }
    // (offer: "Search again", which offers every answer to choose from once all have come.)
    async runLookup(job) {
      const { title, artist, key, ctl } = job;
      let failed = false;
      try {
        let own = job.recheck ? null : this.ownPickFor(key);
        if (own && (own.r.mine || own.r.yourWords || own.r.aiWritten)) {
          const now = own.r.mine ? this.ownTimingFor(key) : own.r.aiWritten ? this.aiWrittenFor(key)?.r ?? null : this.yourWordsFor(key)?.r ?? null;
          own = now ? { ...own, r: now } : null;
          if (!own) this.store.remove(this.pickKey(key));
        }
        if (own) {
          own.at = this.now();
          this.store.set(this.pickKey(key), own);
        }
        const yours = job.recheck || own ? null : this.yourWordsFor(key);
        const mine = job.recheck || yours ? null : this.ownTimingFor(key);
        const fixed = own ? own.r : yours ? yours.r : mine;
        if (fixed && !job.offer && !job.recheck) void this.allSources({ title, artist, key, ctl, only: true }).catch(() => null);
        const r = fixed && !job.offer ? fixed : await this.allSources({ title, artist, key, ctl });
        if (ctl.signal.aborted || this.key !== key) return;
        if (job.recheck && (!r || !hasSynced(r) || r.id === this.model.trackId && (r.shift || 0) === (this.model.shift || 0))) return;
        const none = !own && !yours && !job.offer && (!r || !textLines(r).length && !hasSynced(r));
        const written = none ? this.aiWrittenFor(key) : null;
        const shown = fixed || (written ? written.r : null) || r;
        this.ownPick = !!own;
        this.showing = shown;
        this.model = this.build(shown);
        this.markCurrent();
        if (shown && shown.mine) void this.fetchTimedUpload().then(() => {
          if (this.key === key) this.onChange("timing");
        });
        if (this.model.kind === "synced" && !fixed && !shown.mine && !shown.aiWritten && !shown.yourWords) this.picker.start(shown, cacheKeyOf(artist, title));
        else this.picker.stop();
      } catch (err) {
        if (ctl.signal.aborted || this.key !== key) return;
        console.warn("Lyrics lookup failed", err);
        if (job.recheck) return;
        failed = true;
        this.model = emptyModel2("error");
        const wait = Math.max(RETRY_AFTER[Math.min(job.attempt, RETRY_AFTER.length - 1)] * 1e3, this.lrclib.pauseUntil - this.now());
        job.attempt++;
        this.timer = setTimeout(() => {
          if (this.key === key && !ctl.signal.aborted) void this.runLookup(job);
        }, wait);
        this.timer.unref?.();
      }
      if (failed && job.attempt > 1) return;
      this.applyCachedTr();
      this.onChange("lyrics");
      this.followTranslation();
      if (!job.recheck && this.model.kind === "synced") this.durationKnown();
    }
    // The source the person marked t✓ for this song ("looked at, the best source chosen"), when it's one that can be asked.
    checkedSource(key) {
      const r = this.store.get("review:" + key);
      return r && r.v === 2 && SITE_SOURCES.includes(r.source) ? r.source : null;
    }
    // Every song is asked of Unison, the Better Lyrics API, lrc.red, AMLL and LRCLIB at the same time, and
    // LYRICS_PRIORITY says which is shown. An answer no source still to answer could beat shows at
    // once (LRCLIB's lookup still finishes, and is saved). Once LRCLIB has answered, the others get a
    // moment; if one takes longer, its lyrics replace those shown only if they rank higher.
    // A song marked t✓ shows the source it was marked for, whatever the ranking says, as long as that source has
    // it ("California Dreamin'", marked for AMLL, came up with Better Lyrics once the pick was gone, 2026-12-24).
    // Each answer goes into the lyrics to choose from as it comes (only: just that, for lyrics shown without asking).
    async allSources(job) {
      const { title, artist, key, ctl } = job, signal = ctl.signal;
      let u, a, d, h, l;
      let failed = false, failure = null;
      const fromUnison = this.unison.find(this.media, signal).then((r) => u = r);
      const fromApi = this.betterApi.find(this.media, signal).then((r) => a = r);
      const fromRed = this.lrcRed.find(this.media, signal).then((r) => d = r);
      const fromAmll = this.amll.find(this.media, signal).then((r) => h = r);
      const timedId = this.key === key ? this.ownTimingUpload() : 0;
      const fromLrclib = this.finder.lookup({ title, artist, album: this.media.album }, signal).catch((e) => {
        failed = true;
        failure = e;
        return null;
      }).then(async (r) => l = !r && !failed && timedId > 0 ? await this.uploadById(timedId, signal) : r);
      if (this.key === key) {
        const lent = { key, lines: {}, heard: Promise.resolve() };
        const has = (name, lines) => {
          if (signal.aborted || this.lent !== lent) return;
          lent.lines[name] = lines;
          if (this.lend(this.model)) this.onChange("translation");
        };
        const sent = (name, answer, from) => answer.then(async (r) => {
          const all2 = r && !signal.aborted ? r.sentTrs || await from.translations(this.media, signal) : null;
          if (r && all2) has(name, () => {
            const trs = this.sentInto(all2);
            return trs ? timedLines(r).map((x) => ({ ...x, tr: trs[norm(x.text)] || "" })) : [];
          });
        });
        lent.heard = Promise.allSettled([
          fromLrclib.then((r) => {
            const lines = r ? translatedLines(r) : [];
            if (translatedToEnglish(lines)) has("LRCLIB", () => lines);
          }),
          sent("Better Lyrics", fromApi, this.betterApi),
          sent("lrc.red", fromRed, this.lrcRed)
        ]);
        this.lent = lent;
        const reads = (answer, from) => void answer.then(async (r) => {
          if (r && !signal.aborted) this.gotReads(key, r.sentReads || await from.readings(this.media, signal));
        }).catch(() => null);
        reads(fromApi, this.betterApi);
        reads(fromRed, this.lrcRed);
        reads(fromAmll, this.amll);
        void fromUnison.then((r) => this.gotReads(key, r?.sentReads)).catch(() => null);
      }
      const dur = () => this.media.duration;
      const curated = () => chooseLyrics(chooseLyrics(chooseLyrics(u, a, dur()), d, dur()), h, dur());
      const marked = () => this.checkedSource(key);
      const liked = () => marked() && [u, a, d, h, l].find((r) => r && sourceOf(r) === marked() && !r.unison?.guest && chooseLyrics(r, null, dur()) && !(r === l && otherSongsWords(r, [u, a, d, h]))) || null;
      const best = () => {
        const b = liked() || chooseLyrics(curated(), l, dur());
        return b !== liked() && otherSongsWords(b, [u, a, d, h]) ? curated() || b : b;
      };
      const all = [fromUnison, fromApi, fromRed, fromAmll, fromLrclib];
      const offer = () => {
        if (signal.aborted || this.key !== key) return;
        this.offerChoices(best(), [["Unison", u], ["Better Lyrics", a], ["lrc.red", d], ["AMLL TTML DB", h], ["LRCLIB", l]]);
        this.onChange("choices");
      };
      this.gathering = true;
      this.onChange("choices");
      for (const heard of all) void heard.then(offer, () => {
      });
      void Promise.allSettled(all).then(() => {
        if (signal.aborted || this.key !== key) return;
        this.gathering = false;
        offer();
      });
      const replaceIfBetter = (late) => {
        if (signal.aborted || this.key !== key || this.ownPick || this.showing && (this.showing.mine || this.showing.yourWords || this.showing.aiWritten) || !late || job.only) return;
        if (late !== liked()) {
          if (this.showing && sourceOf(this.showing) === marked()) return;
          if (chooseLyrics(late, this.showing, dur()) !== late && !otherSongsWords(this.showing, [late])) return;
        }
        this.showing = late;
        this.picker.stop();
        this.model = this.build(late);
        this.applyCachedTr();
        this.onChange("lyrics");
      };
      void fromAmll.then((r) => {
        const why = r || signal.aborted ? null : this.amll.unanswered(this.media);
        const again = () => {
          if (signal.aborted || this.key !== key) return;
          void this.amll.find(this.media, signal).then((late) => {
            if (!late) return;
            h = late;
            offer();
            replaceIfBetter(late);
          });
        };
        if (why === "length") {
          if (this.media.duration > 0) again();
          else this.lengthWaits.push(again);
        } else if (why === "again") setTimeout(again, AMLL_AGAIN_MS).unref?.();
      });
      if (job.only) return null;
      await new Promise((resolve) => {
        let grace = 0;
        const check = () => {
          const couldBeat = Math.min(
            u === void 0 ? 0 : Infinity,
            a === void 0 ? FIRST_API : Infinity,
            d === void 0 ? FIRST_LRCRED : Infinity,
            h === void 0 ? FIRST_AMLL : Infinity,
            l === void 0 ? FIRST_LRCLIB : Infinity
          );
          const b = best(), heard = { Unison: u, "Better Lyrics": a, "lrc.red": d, "AMLL TTML DB": h, LRCLIB: l };
          const checked = marked(), toCome = !!checked && heard[checked] === void 0;
          if (liked() || !toCome && (couldBeat === Infinity || b && rankOf(b) < couldBeat)) {
            if (grace) clearTimeout(grace);
            resolve();
          } else if ((l !== void 0 || toCome && b) && !grace) grace = setTimeout(resolve, UNISON_GRACE_MS);
        };
        for (const heard of [fromUnison, fromApi, fromRed, fromAmll, fromLrclib]) void heard.then(check);
      });
      if (u === void 0) void fromUnison.then(replaceIfBetter);
      if (a === void 0) void fromApi.then(replaceIfBetter);
      if (d === void 0) void fromRed.then(replaceIfBetter);
      if (h === void 0) void fromAmll.then(replaceIfBetter);
      if (l === void 0 && marked() === "LRCLIB") void fromLrclib.then(replaceIfBetter);
      const chosen = best();
      if (failed && !chosen) throw failure;
      return chosen;
    }
    /* ---------- translations ---------- */
    textItems() {
      return textItemsOf(this.model);
    }
    hasBuiltinTr() {
      return this.textItems().some((it) => useful(it.text, it.tr));
    }
    hasAiTr() {
      return this.textItems().some((it) => useful(it.text, it.aiTr));
    }
    /** The translation to show under a line, if it has one worth showing. */
    trOf(it) {
      return it.aiOver ? useful(it.text, it.aiTr) : useful(it.text, it.tr) || useful(it.text, it.aiTr);
    }
    /** Are translations shown (when there are any)? */
    trShown() {
      if (this.tr.key === this.key && this.tr.on !== null) return this.tr.on;
      return this.trFollow || this.options.showTranslations;
    }
    get translating() {
      return this.asking.has(this.key);
    }
    /** Is there something to translate with (a translation in the lyrics or saved, or an AI key)? */
    canTranslate() {
      const k = this.model.kind;
      return (k === "synced" || k === "plain") && (this.hasBuiltinTr() || this.hasAiTr() || this.gemini.enabled || this.hasSavedTr());
    }
    hasSavedTr() {
      const map = this.savedTr();
      return !!map && Object.keys(map.t).length > 0;
    }
    /** Is a translation on screen now? */
    translationVisible() {
      return this.trShown() && (this.hasBuiltinTr() || this.hasAiTr());
    }
    // Where the translation someone wrote is from: lent to these lyrics, or in them.
    writtenBy() {
      return this.lentFrom.get(this.model) || (this.showing && this.showing.joined ? this.showing.joined.parts.filter((p) => p.tr).map((p) => p.source).join(" + ") : "") || (this.showing && !this.showing.mine ? sourceOf(this.showing) : "LRCLIB");
    }
    /** Whose translation is on screen: a source's name, the AI's, or both when the AI filled in lines (null: none is). */
    translationFrom() {
      if (!this.translationVisible()) return null;
      let source = "", ai = "";
      for (const it of this.textItems()) {
        const shown = this.trOf(it);
        if (!shown) continue;
        if (it.aiOver || !useful(it.text, it.tr)) ai = this.savedTr()?.by || "AI";
        else source = this.writtenBy();
        if (source && ai) break;
      }
      return source || ai ? { source, ai } : null;
    }
    trCacheKey(key = this.key) {
      return "tr:" + norm(this.options.translateTo || "English") + ":" + key;
    }
    // Translations saved by an earlier version (see TR_VERSION) are asked for again.
    savedTr(key = this.key) {
      const map = this.store.get(this.trCacheKey(key));
      return map && ((map.v || 0) >= OLDEST_TR || map.same) && map.t ? map : null;
    }
    // Translations fetched earlier for this song come back without asking Gemini again.
    applyCachedTr() {
      if (!this.key || this.hasAiTr() || !this.trShown()) return;
      const map = this.savedTr();
      if (!map) return;
      const { missing, olderMissed } = this.putSaved(map);
      if ((this.tr.key === this.key && this.tr.on || olderMissed) && missing > 0 && this.trFill !== this.model && this.gemini.enabled && !this.translating) {
        this.trFill = this.model;
        const song = this.key;
        void this.aiTranslate(true).then((ok) => {
          if (ok && this.key === song) this.onChange("translation");
        }, () => {
        });
      }
    }
    // Puts a saved translation on the lines shown: the ones with none in the lyrics, or every line once
    // the AI was asked again. Says how many of those it has nothing for.
    putSaved(map) {
      let found = 0, missing = 0, olderMissed = false;
      const lang = this.options.translateTo || "English", names = `${this.media.title} ${this.media.artist}`;
      const items = this.textItems();
      for (const it of items) {
        if (!it.text || !map.over && useful(it.text, it.tr)) continue;
        const x = trFor(it.text, map, lineLike);
        if (x) {
          it.aiTr = x;
          found++;
        } else {
          missing++;
          if ((map.v || 0) < 7 && !map.same && plainlyNotIn(lang, it.text, names)) olderMissed = true;
        }
      }
      for (const it of items) it.aiOver = !!map.over && found > 0;
      return { missing, olderMissed };
    }
    // Asks Gemini for the lines with no translation yet and saves the answer. `ahead`: for a song that
    // isn't playing yet, so nothing is said about it. `again`: every line anew, whatever is saved, and
    // the answer takes the saved one's place (nothing is touched when there's none).
    async askTr(key, items, song, quiet, ahead = true, again = false) {
      const lang = this.options.translateTo || "English";
      const ck = this.trCacheKey(key), saved = this.savedTr(key);
      const over = again || !!(saved && saved.over);
      const all = [...new Set(items.filter((it) => it.text && (over || !useful(it.text, it.tr))).map((it) => it.text))];
      if (!all.length) return null;
      if (!again && saved && saved.same) {
        if (!quiet) this.onNotice(`Already in ${lang}`);
        return null;
      }
      const lines = !again && saved ? all.filter((l) => !trFor(l, saved, lineLike)) : all;
      if (!lines.length) return saved;
      const out = await this.gemini.translate(lines, lang, song, all, items.filter((it) => it.text).map((it) => it.text));
      if ("problem" in out) {
        if (!ahead) this.onNotice(out.problem);
        return null;
      }
      if (!Object.keys(out.t).length) {
        const same = norm(out.language).split(" ").includes(norm(lang).split(" ")[0]);
        if (same && !saved) this.store.set(ck, { t: {}, at: this.now(), language: out.language, v: TR_VERSION, same: true });
        const older = again ? null : this.savedTr(key);
        if (older && (older.v || 0) < TR_VERSION) this.store.set(ck, { ...older, v: TR_VERSION });
        if (!quiet) this.onNotice(same ? `Already in ${lang}` : `Gemini couldn’t translate this ${out.language ? out.language + " " : ""}song`);
        return null;
      }
      const now = again ? null : this.savedTr(key);
      const by = now && Object.keys(now.t).length && now.by !== out.by ? "" : out.by;
      const merged = { t: { ...out.t, ...now ? now.t : {} }, at: this.now(), language: out.language, v: TR_VERSION, over: again || !!(now && now.over), by };
      this.store.set(ck, merged);
      return merged;
    }
    // The song's name as it is now: the answer may come after another song has started.
    songNames() {
      return { title: this.media.title, artist: this.media.artist };
    }
    async aiTranslate(quiet) {
      const song = this.key, lang = this.options.translateTo;
      const map = await this.askTr(song, this.textItems(), this.songNames(), quiet, false);
      if (this.key !== song) return false;
      if (this.options.translateTo !== lang) return this.hasBuiltinTr() || this.hasAiTr() || this.aiTranslate(quiet);
      if (!map) return false;
      this.putSaved(map);
      return this.hasAiTr();
    }
    // Translate stays on: a song with no translation yet gets one when its lyrics arrive. If it was
    // already being fetched ahead of time, that's waited for rather than asked twice.
    followTranslation() {
      if (!this.trFollow || !this.gemini.enabled || this.translating || !this.key) return;
      if (this.hasBuiltinTr() || this.hasAiTr() || !this.textItems().length) return;
      const song = this.key;
      this.tr = { key: song, on: true };
      this.asking.add(song);
      this.onChange("status");
      const ahead = this.trAhead && this.trAhead.key === song ? this.trAhead.done : Promise.resolve();
      void ahead.then(() => this.lentHeard()).then(() => this.key === song ? this.hasBuiltinTr() || this.aiTranslate(true) : false).catch(() => false).then((ok) => {
        this.asking.delete(song);
        if (this.key !== song) return;
        this.onChange(ok ? "translation" : "status");
      });
    }
    /** Show the translation (asking Gemini when there's none yet), or hide it. */
    async toggleTranslation() {
      if (this.translating || !this.key) return;
      const song = this.key;
      const showing = this.translationVisible();
      this.tr.key = song;
      if (showing) {
        this.tr.on = false;
        this.trFollow = false;
        this.onChange("translation");
        return;
      }
      const was = this.tr.on;
      this.tr.on = true;
      this.applyCachedTr();
      if (!this.hasBuiltinTr() && !this.hasAiTr()) {
        this.tr.on = was;
        if (!this.gemini.enabled) return;
        this.trFollow = true;
        this.asking.add(song);
        this.onChange("status");
        let ok = false;
        try {
          await this.lentHeard();
          ok = this.key === song && (this.hasBuiltinTr() || await this.aiTranslate(false));
        } catch (e) {
          console.warn("Translation failed", e);
          this.onNotice("Translation failed");
        }
        this.asking.delete(song);
        if (this.key !== song || !ok) {
          this.onChange("status");
          return;
        }
      }
      this.tr = { key: song, on: true };
      this.trFollow = true;
      this.onChange("translation");
    }
    /** "Translate again": asks the AI anew, and its answer takes the saved translation's place. Until it
     *  comes, and if none does, what's on screen stays. */
    async retranslate() {
      if (this.translating || !this.key) return;
      if (!this.gemini.enabled) {
        this.onNotice("Add an AI key in Settings to translate lyrics.");
        return;
      }
      const song = this.key, lang = this.options.translateTo;
      this.asking.add(song);
      this.onChange("status");
      let map = null;
      try {
        map = await this.askTr(song, this.textItems(), this.songNames(), false, false, true);
      } catch (e) {
        console.warn("Translation failed", e);
        this.onNotice("Translation failed");
      }
      this.asking.delete(song);
      if (this.key !== song || !map || this.options.translateTo !== lang) {
        this.onChange("status");
        return;
      }
      for (const it of this.textItems()) delete it.aiTr;
      this.putSaved(map);
      this.tr = { key: song, on: true };
      this.onChange("translation");
      this.onNotice("Translated again");
    }
    /** Back to the translation that came with the lyrics, after the AI was asked again. */
    useOwnTranslation() {
      if (!this.key || !this.hasBuiltinTr()) return;
      const map = this.savedTr();
      if (map) this.store.set(this.trCacheKey(), { ...map, over: false });
      for (const it of this.textItems()) it.aiOver = false;
      this.tr = { key: this.key, on: true };
      this.onChange("translation");
    }
    /** What the Translate button's menu offers now. Nothing while a translation is on its way. */
    trChoices() {
      if (!this.key || this.translating || !this.canTranslate()) return [];
      const list = [this.translationVisible() ? { id: "hide", label: "Show the original" } : { id: "show", label: "Show translation" }];
      const written = this.hasBuiltinTr(), over = this.textItems().some((it) => it.aiOver);
      if (written || this.hasAiTr() || this.savedTr()) list.push({ id: "again", label: written && !over ? "Translate with AI instead" : "Translate again" });
      if (written && over) list.push({ id: "own", label: "Use the translation from " + this.writtenBy() });
      return list;
    }
    chooseTr(id) {
      if (id === "again") void this.retranslate();
      else if (id === "own") this.useOwnTranslation();
      else if (id === "hide" === this.translationVisible()) void this.toggleTranslation();
    }
    /* ---------- notes on the AI's timing, read by Gemini ---------- */
    /** Gemini reads the person's notes on the AI's timing (each about some lines shown, by model.items, or
     *  the whole song when none), with the marks they gave: which lines to time again and for what (the
     *  marks it keeps and adds), who sings which lines, and what it understood. Nothing changes here. */
    async readTimingNotes(marks, notes) {
      const key = this.key, items = this.model.items;
      if (!key || this.model.kind !== "synced") return { problem: "No lyrics shown" };
      if (!this.gemini.enabled) return { problem: "No AI key" };
      const of = this.aiLinesOfItems(), markOf = new Map(marks.map((m) => [m.item, m.fix.filter((f) => FIXES.includes(f))]));
      const nums = [], numOf = /* @__PURE__ */ new Map(), rows = [];
      const clock = (t) => Math.floor(t / 60) + ":" + String(Math.floor(t % 60)).padStart(2, "0");
      items.forEach((it, i) => {
        if (it.gap || !it.text) {
          if (rows.length && rows[rows.length - 1] !== "(music)") rows.push("(music)");
          return;
        }
        nums.push(i);
        numOf.set(i, nums.length);
        const fx = markOf.get(i);
        rows.push(`${nums.length}. ${clock(it.t)} ${it.speaker ? "[" + it.speaker + "] " : ""}${it.text}${of[i] == null ? " (not timed by the AI)" : ""}${fx && fx.length ? " (marked: " + fx.join(", ") + ")" : ""}`);
      });
      const about = notes.filter((n) => n.text.trim()).map((n) => {
        const ls = n.items.map((i) => numOf.get(i)).filter((x) => x != null);
        return (ls.length ? "About line" + (ls.length > 1 ? "s " : " ") + ls.join(", ") : "About the whole song") + ": " + JSON.stringify(n.text.trim().slice(0, 400));
      });
      if (!about.length) return { problem: "No notes" };
      let timer = 0;
      const late = new Promise((resolve) => {
        timer = setTimeout(() => resolve({ problem: "The AI didn’t answer" }), NOTES_LIMIT_MS);
      });
      const out = await Promise.race([this.gemini.readNotes(rows, about, this.media), late]);
      if (timer) clearTimeout(timer);
      if ("problem" in out) return out;
      if (this.key !== key || this.model.items !== items) return { problem: "The lyrics changed meanwhile" };
      const d = out.data, item = (n) => {
        const k = Math.round(Number(n));
        return k >= 1 && k <= nums.length ? nums[k - 1] : -1;
      };
      const fixes = /* @__PURE__ */ new Map();
      const timeOf = (s) => {
        const m = String(s ?? "").trim().match(/^(\d{1,2}):([0-5]?\d(?:\.\d+)?)$/);
        const t = m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
        return Number.isFinite(t) ? Math.round(t * 100) / 100 : void 0;
      };
      const noteTimes = notes.some((n) => /\d:[0-5]\d/.test(n.text));
      const way = (fx, start, was) => fx.length || start == null || Math.abs(start - was) < 0.1 ? fx : [start < was ? "late" : "early"];
      const add = (i, w, fx, start) => {
        const k = i + ":" + w, had = fixes.get(k);
        fixes.set(k, { item: i, fix: [.../* @__PURE__ */ new Set([...had ? had.fix : [], ...fx])], ...w >= 0 ? { word: w } : {}, ...start != null ? { start } : had && had.start != null ? { start: had.start } : {} });
      };
      for (const [i, fx] of markOf) if (of[i] != null && fx.length) fixes.set(i + ":-1", { item: i, fix: [...fx] });
      const bracketLines = /* @__PURE__ */ new Set(), wholeLines = /* @__PURE__ */ new Set();
      for (const f of (Array.isArray(d.fixes) ? d.fixes : []).slice(0, 200)) {
        const i = item(f && f.line);
        if (i < 0 || of[i] == null) continue;
        const fx = [...new Set((Array.isArray(f.fix) ? f.fix : []).map(String).filter((x) => FIXES.includes(x)))];
        if (fx.includes("early") && fx.includes("late")) fx.splice(fx.indexOf("late"), 1);
        const start = noteTimes ? timeOf(f.at) : void 0, ws = items[i].words, w = wordNamed(ws, f.word, f.pos);
        if (f.brackets && ws && ws.length) {
          const br = bracketVoice(ws.map((x) => x.text)), groups = [];
          br.forEach((b, j) => {
            if (!b) return;
            if (j > 0 && br[j - 1] && !ws[j].text.trim().startsWith("(")) groups[groups.length - 1].push(j);
            else groups.push([j]);
          });
          const these = w >= 0 && br[w] ? groups.filter((g) => g.includes(w)) : groups;
          if (these.length) {
            for (const g of these) {
              const gx2 = way(fx, start, ws[g[0]].t);
              if (gx2.length) g.forEach((j, n) => add(i, j, gx2, n === 0 ? start : void 0));
            }
            bracketLines.add(i);
            continue;
          }
        }
        const gx = way(fx, start, w >= 0 && ws && ws[w] ? ws[w].t : items[i].t);
        if (!gx.length) continue;
        add(i, w, gx, start);
        if (w < 0) wholeLines.add(i);
      }
      for (const i of bracketLines) {
        if (!wholeLines.has(i)) continue;
        const own = markOf.get(i);
        if (own && own.length) fixes.set(i + ":-1", { item: i, fix: [...own] });
        else fixes.delete(i + ":-1");
      }
      for (const [k, f] of fixes) {
        if (f.word != null) continue;
        const wordsMoved = [...fixes.values()].some((g) => g.item === f.item && g.word != null && g.fix.some((x) => x === "early" || x === "late"));
        if (wordsMoved) f.fix = f.fix.filter((x) => x !== "early" && x !== "late");
        if (!f.fix.length) fixes.delete(k);
      }
      const speakers = [];
      for (const s of (Array.isArray(d.speakers) ? d.speakers : []).slice(0, 60)) {
        const a = item(s && s.from), b = item(s && (s.to ?? s.from));
        if (a < 0 || b < 0 || a > b) continue;
        speakers.push({ items: nums.filter((i) => i >= a && i <= b), name: String((s && s.name) ?? "").replace(/\s+/g, " ").trim().slice(0, 40) });
      }
      const summary = String(d.summary || "").replace(/\s+/g, " ").trim().slice(0, 300);
      const fixed = new Set([...fixes.values()].map((f) => f.item)), named = new Set(speakers.flatMap((s) => s.items));
      const unread = [...new Set(notes.flatMap((n) => n.items))].filter((i) => of[i] != null && !fixed.has(i) && !named.has(i)).sort((a, b) => a - b);
      return { fixes: [...fixes.values()].sort((x, y) => x.item - y.item || (x.word ?? -1) - (y.word ?? -1)), speakers, summary, unread };
    }
    /* ---------- explanations ---------- */
    /** Gemini on what these lines mean, in the language translations go into. Saved, so asking again is free. */
    async explain(lines) {
      const lang = this.options.translateTo || "English";
      const ck = "ex:" + norm(lang) + ":" + this.key + ":" + shortHash(lines.join("\n"));
      const saved = this.store.get(ck);
      if (saved && saved.text) return { text: saved.text };
      const whole = [...new Set(this.textItems().map((it) => it.text).filter(Boolean))];
      let timer = 0;
      const late = new Promise((resolve) => {
        timer = setTimeout(() => resolve({ problem: "The AI didn’t answer. Try again in a moment." }), EXPLAIN_LIMIT_MS2);
      });
      const out = await Promise.race([this.gemini.explain(lines, whole, lang, this.media), late]);
      if (timer) clearTimeout(timer);
      if ("text" in out) this.store.set(ck, { text: out.text, at: this.now() });
      return out;
    }
  };

  // src/joinmenu.ts
  var el = (tag, cls, text) => {
    const e = document.createElement(tag);
    e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  var button = (cls, text, run) => {
    const b = el("button", cls, text);
    b.type = "button";
    b.addEventListener("click", (ev) => {
      ev.stopPropagation();
      run();
    });
    return b;
  };
  var TICK = '<svg class="lj-tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  var DOWN = '<svg class="lj-down" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5"/></svg>';
  function drawJoinMenu(h) {
    const e = h.engine, sides = e.joinSides(), side = (key) => sides.find((s) => s.key === key);
    const kept = e.joinedKept()?.joined, again = !!(kept && side(kept.a) && side(kept.b));
    const hint = again ? { a: kept.a, b: kept.b, cut: kept.cut, why: null, lines: 0 } : suggestJoin(sides, e.shownKey(), e.lyricTime());
    if (!hint) return false;
    let a = side(hint.a), b = side(hint.b), joint = new Joint(a, b), now = joint.at(hint.cut), picked = again;
    let why = hint.why ? { side: hint.why, lines: hint.lines } : null;
    let open = null;
    const head = el("div", "lj-head"), title = el("div", "lmenu-title", "Combine two sources");
    head.append(title, el("div", "lj-note", "The song starts with one source’s lyrics and goes on with the other’s. Click the line where the second one should start."));
    const picks = el("div", "lj-picks"), said = el("div", "lj-said"), list = el("div", "lj-list"), foot = el("div", "lj-foot");
    said.setAttribute("role", "status");
    list.setAttribute("role", "group");
    list.setAttribute("aria-label", "The combined lyrics");
    const go = button("lj-go", "Combine", () => {
      const r = joinedRecord(a, b, now, { title: e.media.title, artist: e.media.artist, duration: e.media.duration });
      h.close();
      if (r && e.keepJoined(r)) h.toast("Combined. This song keeps these lyrics.", 3500);
      else h.toast("These two couldn’t be combined. Try again.", 4e3);
    });
    foot.append(go, button("lj-cancel", "Cancel", h.close));
    const empty = () => !now.a.some((l) => l.text) || !now.b.some((l) => l.text);
    const use = (x, y) => {
      const next = Math.max(-1, ...now.from) + 1;
      const next2 = x === b && y === a ? next : y === b ? now.cut : -1, wasA = a;
      a = x;
      b = y;
      joint = new Joint(a, b);
      if (picked) {
        now = joint.at(next2 >= 0 ? next2 : next < wasA.lines.length ? joint.lineFor(next) : b.lines.length);
        why = null;
      }
      if (picked && !empty()) return;
      const s = suggestJoin([a, b], a.key, now.at), fits2 = !!s && s.a === a.key && s.b === b.key;
      why = fits2 && s.why ? { side: s.why, lines: s.lines } : null;
      now = joint.at(fits2 ? s.cut : Math.max(0, b.lines.findIndex((l) => l.text && l.t >= now.at)));
    };
    const pick4 = (which, label) => {
      const s = which === "a" ? a : b, box = el("div", "lj-pick");
      const btn = button("lj-src", "", () => {
        open = open === which ? null : which;
        drawPicks();
        picks.querySelector(open ? '.lj-opt[aria-checked="true"]' : `[data-pick="${which}"]`)?.focus({ preventScroll: true });
      });
      btn.dataset.pick = which;
      btn.setAttribute("aria-expanded", String(open === which));
      btn.append(h.icon(s.source, "lj-ic"), el("b", "", s.source), el("i", "", s.detail));
      btn.insertAdjacentHTML("beforeend", DOWN);
      box.append(el("span", "lj-label", label), btn);
      if (open !== which) return [box];
      const opts = el("div", "lj-opts");
      opts.setAttribute("role", "group");
      opts.setAttribute("aria-label", label);
      for (const o of sides) {
        const x = button("lj-opt", "", () => {
          open = null;
          const other = which === "a" ? b : a;
          if (o !== s) {
            if (which === "a") use(o, o === other ? s : other);
            else use(o === other ? s : other, o);
            draw(true);
          } else drawPicks();
          picks.querySelector(`[data-pick="${which}"]`).focus({ preventScroll: true });
        });
        x.setAttribute("role", "menuitemradio");
        x.setAttribute("aria-checked", String(o === s));
        x.append(h.icon(o.source, "lj-ic"), el("b", "", o.source), el("i", "", o.detail));
        x.insertAdjacentHTML("beforeend", TICK);
        opts.append(x);
      }
      return [box, opts];
    };
    const drawPicks = () => picks.replaceChildren(...pick4("a", "Start with"), ...pick4("b", "Then use"));
    const row = (l, second, first, run) => {
      const x = button("lj-line" + (second ? " second" : ""), "", run);
      const text = el("span", "lj-text", e.shown(l.text));
      text.setAttribute("data-notr", "");
      x.append(el("span", "lj-time", lengthText(l.t) || "0:00"), text);
      if (first) x.setAttribute("aria-current", "true");
      return x;
    };
    const drawList = (middle2, from) => {
      const was = from && list.contains(from) ? from.offsetTop - list.scrollTop : null;
      const set = (k) => (ev) => {
        picked = true;
        why = null;
        now = joint.at(k);
        draw(false, ev);
      };
      const line = (l, second, first, k) => {
        const x = row(l, second, first, () => set(k())(x));
        return x;
      };
      const startsAt = el("div", "lj-switch", "From here");
      startsAt.append(h.icon(b.source, "lj-ic"), el("b", "", b.source));
      const firsts = now.a.flatMap((l, i) => l.text ? [line(l, false, false, () => joint.lineFor(now.from[i]))] : []);
      const off = b.lines.length - now.b.length, seconds2 = now.b.flatMap((l, k) => l.text ? [{ l, k: off + k }] : []);
      list.replaceChildren(...firsts, startsAt, ...seconds2.map((x, n) => line(x.l, true, !n, () => x.k)));
      const top = startsAt.nextElementSibling || startsAt;
      list.scrollTop = was != null ? top.offsetTop - was : middle2 ? startsAt.offsetTop - list.clientHeight * 0.4 : list.scrollTop;
      if (was != null) top.focus({ preventScroll: true });
    };
    const drawSaid = () => {
      const parts = [], moved2 = now.shiftA ? { s: a, by: now.shiftA } : { s: b, by: now.shiftB };
      if (why) parts.push(why.side === "start" ? `${a.source} has ${why.lines} ${why.lines === 1 ? "line" : "lines"} at the start that ${b.source} doesn’t have.` : `${b.source} has ${why.lines} ${why.lines === 1 ? "line" : "lines"} at the end that ${a.source} doesn’t have.`);
      if (!now.fits) parts.push("Their times couldn’t be compared, so listen to whether the change fits.");
      else if (Math.abs(moved2.by) >= 0.5) parts.push(`${moved2.s.source} is moved ${Math.abs(moved2.by).toFixed(1)} s ${moved2.by > 0 ? "later" : "earlier"} to fit the other.`);
      const none = !now.a.some((l) => l.text) ? b : !now.b.some((l) => l.text) ? a : null;
      if (none) parts.push(`Every line is from ${none.source} now. Pick another line.`);
      go.disabled = !!none;
      said.replaceChildren(...parts.map((p) => el("div", "", p)));
      said.hidden = !parts.length;
    };
    const draw = (middle2, from = null) => {
      drawPicks();
      drawSaid();
      drawList(middle2, from);
    };
    h.menu.replaceChildren(head, picks, said, list, foot);
    h.menu.hidden = false;
    draw(true);
    (list.querySelector("[aria-current]") || go).focus({ preventScroll: true });
    return true;
  }

  // src/held.ts
  var LONG_WORD_S = 1;
  var HELD_SHORT_S = 0.55;
  var HELD_SYLLABLE_S = 0.45;
  var SYLLABLE_GAP_S = 0.35;
  var isHeld = (d, syl) => d >= LONG_WORD_S || d >= HELD_SHORT_S && d / Math.max(1, syl) >= HELD_SYLLABLE_S;
  function heldWords(ws) {
    const out = ws.map(() => void 0);
    const ok = (w) => !w.bg && !w.bgTimed && w.end != null && w.end > w.t && w.text.trim() !== "";
    const own = (i) => {
      const w = ws[i];
      return ok(w) && isHeld(w.end - w.t, syllables(w.text));
    };
    for (let i = 0; i < ws.length; ) {
      let j = i;
      while (j + 1 < ws.length && !/\s$/.test(ws[j].text) && !/^\s/.test(ws[j + 1].text)) j++;
      let whole = j > i;
      for (let k = i; k <= j && whole; k++) {
        if (!ok(ws[k]) || k > i && (ws[k].t < ws[k - 1].t || ws[k].t - ws[k - 1].end > SYLLABLE_GAP_S)) whole = false;
      }
      if (whole) {
        const t = ws[i].t, end = ws[j].end;
        let any = isHeld(end - t, Math.max(j - i + 1, syllables(ws.slice(i, j + 1).map((w) => w.text).join(""))));
        for (let k = i; k <= j && !any; k++) any = own(k);
        if (any) {
          const h = { t, end, from: i, to: j };
          for (let k = i; k <= j; k++) out[k] = h;
        }
      } else {
        for (let k = i; k <= j; k++) if (own(k)) out[k] = { t: ws[k].t, end: ws[k].end, from: k, to: k };
      }
      i = j + 1;
    }
    return out;
  }

  // src/publish.ts
  var ms2 = (t) => Math.max(0, Math.round(t * 1e3));
  var q = (s) => JSON.stringify(s);
  function lrcOf2(lines) {
    const stamp = (t) => {
      const cs = Math.max(0, Math.round(t * 100)), m = Math.floor(cs / 6e3), s = Math.floor(cs % 6e3 / 100), c = cs % 100;
      return "[" + String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0") + "." + String(c).padStart(2, "0") + "]";
    };
    const out = lines.map((l) => stamp(l.t) + l.text.trim());
    const last = lines[lines.length - 1];
    if (last && last.end != null) out.push(stamp(last.end));
    return out.join("\n");
  }
  function lyricsfileOf(m, lines, plain3) {
    const out = ['version: "1.0"', "metadata:", "  title: " + q(m.title), "  artist: " + q(m.artist)];
    if (m.album) out.push("  album: " + q(m.album));
    if (m.duration > 0) out.push("  duration_ms: " + ms2(m.duration));
    out.push("lines:");
    for (const l of lines) {
      out.push("  - text: " + q(l.text.trim()));
      if (l.words && l.words.length) {
        out.push("    words:");
        for (const w of l.words) {
          out.push("      - text: " + q(w.text), "        start_ms: " + ms2(w.t));
          if (w.end != null) out.push("        end_ms: " + ms2(w.end));
        }
      }
      out.push("    start_ms: " + ms2(l.t));
      if (l.end != null) out.push("    end_ms: " + ms2(l.end));
    }
    out.push("plain: " + q(plain3));
    return out.join("\n") + "\n";
  }
  function uploadBody(d, names, timed2 = true) {
    const n = { trackName: names.trackName.trim(), artistName: names.artistName.trim(), albumName: names.albumName.trim() };
    const lines = timed2 && d.lines && d.lines.length ? d.lines : null;
    const body = { ...n, duration: Math.round(d.duration), plainLyrics: d.plain, syncedLyrics: lines ? lrcOf2(lines) : null };
    if (lines && d.timing === "word") body.lyricsfile = lyricsfileOf({ title: n.trackName, artist: n.artistName, album: n.albumName, duration: d.duration }, lines, d.plain);
    return body;
  }

  // src/view.ts
  var SINGER_COLOURS = ["hsla(40, 95%, 80%, 1)", "hsla(200, 95%, 80%, 1)", "hsla(155, 70%, 78%, 1)", "hsla(325, 85%, 84%, 1)"];
  var RETURN_AFTER_MS = 6e3;
  var SHIFT_HOLD_MS = 450;
  var SHIFT_REPEAT_MS = 130;
  var GAP_BARS = 6;
  var MOST_HELD = 4;
  var MOST_LETTERS = 16;
  var MOST_LETTERS_SPLIT = 24;
  var LETTERS_APART = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Common}]+$/u;
  var SCROLL_MS = 1e3;
  var SCROLL_EASE = "cubic-bezier(.3, .72, .2, 1)";
  var SCROLL_STAGGER_MS = 40;
  var BLUR_EM = 0.016;
  var MOST_BLUR_EM = 0.075;
  var SCROLL_LINES = 5;
  var GAP_LEAVES_S = 0.45;
  var BARS_LEAVE_S = 1.3;
  var SHORT_LINE_S = 8;
  var BARS_AFTER_S = 0.75;
  var BARS_ROUND_UNTIL = 0.22;
  var BARS_TURN = 0.4;
  var CIRCLE_GROW_PART = 0.32;
  var CIRCLE_EM = 0.17;
  var CIRCLE_BIG = 1.75;
  var CIRCLE_GONE = 0.25;
  var CIRCLES_GONE_S = 0.05;
  var JUMP_EM = 0.34;
  var JUMP_START = 0.14;
  var FALL_EM = 0.72;
  var BARS_FPS = 60;
  var BAR_UP_S = 0.02;
  var BAR_DOWN_S = 0.04;
  var BAR_LOW_EM = 0.2;
  var clockText = (t, fine = true) => {
    const c = Math.max(0, Math.round(t * (fine ? 100 : 1)) / (fine ? 100 : 1));
    return Math.floor(c / 60) + ":" + (fine ? (c % 60).toFixed(2).padStart(5, "0") : String(Math.floor(c % 60)).padStart(2, "0"));
  };
  var FIX_LABELS = [
    ["early", "Starts too early", "early", "It lights up before it’s sung"],
    ["late", "Starts too late", "late", "It lights up after the singing starts"],
    ["long", "A word stays lit too long", "stuck on a word", "It sticks on a word, then rushes the rest"],
    ["fast", "Words go too fast", "too fast", "They light up quicker than they’re sung"],
    ["again", "Just time it again", "time again", "Not timed, or wrong some other way: only this part of the song is heard again"]
  ];
  var SOURCE_ICONS = {
    lrclib: "https://lrclib.net/favicon.ico",
    unison: "https://unison.betterlyrics.org/logo.svg",
    better: "https://betterlyrics.org/icons/icon-512.png",
    amll: "https://avatars.githubusercontent.com/amll-dev?s=64",
    lrcred: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect x='6' y='6' width='20' height='20' fill='%23e30613'/%3E%3C/svg%3E"
  };
  var OWN_ICONS = {
    Automatic: '<path d="M5 20V11M12 20V4M19 20v-6"/>',
    "Your lyrics": '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
    "Your timing": '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/>',
    "The AI’s words": '<path d="M12 5l1.8 5.2L19 12l-5.2 1.8L12 19l-1.8-5.2L5 12l5.2-1.8z"/>'
  };
  var JOINED_ICON = '<path d="M4 6h9M4 10h9M11 14h9M11 18h9"/><path d="M18 4v5M15.8 7.2L18 9.5l2.2-2.3"/>';
  var AIS = ["AI", "Gemini", "Mistral", "DeepSeek"];
  var TR_ICON = '<svg class="tr-ic" viewBox="0 -960 960 960" aria-hidden="true"><path d="m603-202-34 97q-4 11-14 18t-22 7q-20 0-32.5-16.5T496-133l152-402q5-11 15-18t22-7h30q12 0 22 7t15 18l152 403q8 19-4 35.5T868-80q-13 0-22.5-7T831-106l-34-96H603ZM362-401 188-228q-11 11-27.5 11.5T132-228q-11-11-11-28t11-28l174-174q-35-35-63.5-80T190-640h84q20 39 40 68t48 58q33-33 68.5-92.5T484-720H80q-17 0-28.5-11.5T40-760q0-17 11.5-28.5T80-800h240v-40q0-17 11.5-28.5T360-880q17 0 28.5 11.5T400-840v40h240q17 0 28.5 11.5T680-760q0 17-11.5 28.5T640-720h-76q-21 72-63 148t-83 116l96 98-30 82-122-125Zm266 129h144l-72-204-72 204Z"/></svg>';
  var CANT_MARK = "That line can’t be matched to the lyrics the AI timed.";
  var ADJUST_STEP = 0.1;
  var MIN_ADJUSTED = 0.05;
  var MENU_ICONS = [
    // (The Translate button's menu. Ahead of the others: "…from the lyrics" isn't about editing them.)
    [/^Show translation|^Use the translation/, '<path d="M3 6h10M8 4v2M11 6c-1 4-4 7-7.5 8M5.5 9c1.2 2.5 3 4 5.5 5M12.5 20l4-9 4 9M14 17h5"/>'],
    [/^Show the original/, '<path d="M4 6h16M4 12h16M4 18h10"/>'],
    [/^Translate again/, '<path d="M20 11a8 8 0 10-2.3 5.7"/><path d="M20 4v7h-7"/>'],
    [/^Combine two|^Change the combined/, JOINED_ICON],
    [/^Shift the whole/, '<path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4"/>'],
    [/^Delete\b/, '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'],
    [/music part/, '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>'],
    [/^Explain/, '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>'],
    [/^Choose more/, '<path d="M4 7l2 2 3-3M4 15l2 2 3-3M13 8h7M13 16h7"/>'],
    [/with AI|^Write the words/, '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M18.5 15.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z"/>'],
    [/timed wrong/, '<circle cx="12" cy="13" r="8"/><path d="M12 9.5v4M12 16.5h.01M9 2h6"/>'],
    [/yourself/, '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/>'],
    [/^Save/, '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'],
    [/^Upload/, '<path d="M12 16V5M7 10l5-5 5 5M5 20h14"/>'],
    [/timing is right|^Done/, '<path d="M5 12.5l4.5 4.5L19 7.5"/>'],
    [/not checked/, '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/>'],
    [/^Link to/, '<path d="M10 14a4.5 4.5 0 006.4 0l3-3a4.5 4.5 0 00-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 00-6.4 0l-3 3a4.5 4.5 0 006.4 6.4l1-1"/>'],
    [/^Score|score of|^Check these lyrics|^Your check/, '<circle cx="5" cy="16" r="1.5"/><circle cx="11" cy="14" r="2.5"/><circle cx="18" cy="11" r="3.5"/>'],
    [/lyrics/, '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>'],
    [/^Open on/, '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5"/>'],
    [/^Search again/, '<path d="M20 11a8 8 0 10-2.3 5.7"/><path d="M20 4v7h-7"/>'],
    [/^Report/, '<path d="M5 21V4M5 4h12l-2 4 2 4H5"/>'],
    [/without timing/, '<path d="M4 6h16M4 12h16M4 18h10"/>'],
    [/^Cancel/, '<path d="M6 6l12 12M18 6L6 18"/>']
  ];
  var tr = (s) => {
    try {
      const i = window.parent.I18N;
      return i ? i.tr(s) : s;
    } catch {
      return s;
    }
  };
  var el2 = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  var LyricsView = class {
    root;
    stage;
    track;
    credit;
    /** Earlier lines still being sung, which stay lit beside the current one. */
    held = [];
    /** The break the song has just come through, whose circles may still be falling. */
    leavingGap = -1;
    /** The break whose bars are on screen. They're drawn in their own loop, more often than the lines. */
    barsOf = -1;
    barsQueued = false;
    barsDrawnAt = 0;
    // (ms)
    barsTime = 0;
    // the song time they're drawn for
    barsTold = false;
    barNear = new Float64Array(GAP_BARS);
    // each bar on its way to its level, in two steps
    barShown = new Float64Array(GAP_BARS);
    np;
    npTitle;
    npArtist;
    npStatus;
    trbtn;
    latbtn;
    rpbtn;
    gnbtn;
    aiWriteBtn;
    giveBtn;
    toastEl;
    nodes = [];
    idx = -2;
    geoKey = 0;
    jumping = false;
    fadeNext = false;
    toastTimer = 0;
    frameQueued = false;
    lastWork = 0;
    lastKind = null;
    // Where the lyrics are when following the song, and where they are when they aren't.
    followY = 0;
    freeY = 0;
    free = false;
    returnTimer = 0;
    // The small menu on a line, choosing more lines, and the explanation.
    menu;
    menuLine = -1;
    menuBack = null;
    // gives the focus back to the button that opened it
    picker;
    pickerCount;
    pickerGo;
    pickerMark;
    pickerSpeaker;
    choosing = false;
    lastChosen = -1;
    // (the line clicked last while choosing: Shift+click chooses from there)
    // Marking lines timed wrong (while choosing): for which song and how many lines, each shown line's line
    // for the AI, the marks, the lines picked now, and whether the next click starts a new pick.
    // (notes: by line, for the pick they were written for; song: the note with nothing picked.)
    marking = null;
    marker;
    // Adjusting a line's word timing by hand: its words to pick from, Earlier / Later, and whether the
    // words after the one picked move with it. Each change is kept and shown at once; Undo puts the line
    // back as it was.
    adjuster;
    adjText;
    adjWords;
    adjAfter;
    adjEarlier;
    adjLater;
    adjUndo;
    adjusting = null;
    markCount;
    markChips;
    markNote;
    markGo;
    chosen = /* @__PURE__ */ new Set();
    expl;
    explLines;
    explText;
    explTurn = 0;
    explSong = "";
    swallowClick = false;
    /** Set by the host: called with a line's start time (seconds) when the line is clicked. */
    onSeek = null;
    /** Set by the host: called when the Latin letters button is pressed, so the choice can be remembered. */
    onLatinChange = null;
    /** Set by the host when it can open a Genius search in the browser (song title and artist, cleaned up). */
    onGenius = null;
    /** Set by the host: opens this page of Unison's (a path such as "song/<video>") in the browser. */
    onUnison = null;
    /** Set by the host: opens this upload's page on LRCLIB in the browser. */
    onLrclib = null;
    /** Set by the host: opens the Better Lyrics site in the browser. */
    onBetterLyrics = null;
    /** Opens the song's page on lrc.red (given its ISRC). */
    onLrcRed = null;
    /** Opens AMLL TTML DB's page (no login), or the GitHub page of the person who timed the lyrics. */
    onAmll = null;
    /** Saves a timing file (no lyrics in it) where the person chooses. */
    onSaveTiming = null;
    /** Set by the host when it can time words by AI: given what engine.aiRequest() says, it listens to the
     *  song and hands back the starts (engine.saveAiTiming). */
    onAiTime = null;
    /** Set by the host: the AI's timing of this song was deleted (it stops timing it, if it still is). */
    onAiForget = null;
    /** Set by the host: asks the AI to write a song's words down (no source has lyrics for it), with a hint. */
    onAiWrite = null;
    /** Uploads lyrics to LRCLIB (the app does it): what LRCLIB's publish takes, as JSON. */
    onUpload = null;
    /** Opens the person's score card (t✓) for the song's lyrics. */
    onReview = null;
    /** Opens the window that ties the AI's timing of the person's own words to an LRCLIB upload. */
    onLinkLrclib = null;
    uploading = false;
    /** Set by the host when it holds telnes.de's write key: sends a song's timing there (engine.telnesDeDraft). */
    onTelnesDe = null;
    /** The app's answer after sending to telnes.de. */
    telnesDeSent(ok) {
      this.toast(ok ? "Sent to telnes.de. It shows there once you approve it on telnes.de/admin." : "Couldn’t send it to telnes.de. Try again later.", 4e3);
    }
    /** Set by the host: plays (true) or pauses (false) the song. */
    onPlaying = null;
    // Timing the words by hand (see engine.startTiming): pick a line, click a word, mark Start and End.
    timingBox;
    timingHint;
    timingLines;
    timingPop;
    timingStart;
    timingEnd;
    timingPos;
    timingCount;
    timingSave;
    timingKeys;
    timingKeysBtn;
    timingNudges = [];
    timingStepBtns = [];
    // How far − and + (and [ ]) move a word's start or end, in seconds.
    timingStep = 0.05;
    timingFor = null;
    timingRows = [];
    timingWords = [];
    timingCentered = -1;
    timingCloseAt = 0;
    timingTicker = 0;
    // → plays this far and then pauses (0: not doing that).
    previewUntil = 0;
    // (Until then the song may still report where it was before a seek: not a reason to stop yet.)
    previewFrom = 0;
    // ("Search again" pressed in the menu, for this song: it opens again by itself once every source has answered.)
    reopenFor = "";
    /** Whenever a break's bars start or stop moving with the music, so the host can send the levels more often meanwhile. */
    onBars = null;
    /** Whenever what the buttons can do might have changed. */
    onButtons = null;
    // Six levels from 0 to 1 while the host has live ones: instrumental breaks then show bars, not dots.
    levels = null;
    setLevels(levels) {
      this.levels = levels;
    }
    engine;
    // Windows' "Animation effects" being off stops the movement that isn't needed to follow the song.
    calm = matchMedia("(prefers-reduced-motion: reduce)");
    constructor(root, engine) {
      this.root = root;
      this.engine = engine;
      root.classList.add("lyrics-root");
      this.np = el2("div", "np");
      this.npTitle = el2("div", "np-title");
      this.npArtist = el2("div", "np-artist");
      this.npStatus = el2("div", "np-status");
      this.aiWriteBtn = this.button("trbtn aiwrite", "Write the words with AI (test)", () => this.aiWrite(null));
      this.aiWriteBtn.title = "Play the whole song: the AI writes down what it hears, and times it";
      this.giveBtn = this.button("trbtn aiwrite", "Add the lyrics yourself", () => this.openYourWords(this.giveBtn.getBoundingClientRect()));
      this.giveBtn.title = "Paste the song’s lyrics: they show for it from then on, and the AI can time them";
      const btns = el2("div", "np-btns");
      btns.append(this.giveBtn, this.aiWriteBtn);
      this.np.append(this.npTitle, this.npArtist, this.npStatus, btns);
      this.stage = el2("div", "stage");
      this.track = el2("div", "track");
      this.stage.appendChild(this.track);
      this.trbtn = el2("button", "trbtn", "Translate");
      this.trbtn.type = "button";
      this.trbtn.setAttribute("aria-haspopup", "menu");
      this.trbtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.translate(void 0, () => this.trbtn.focus());
      });
      this.latbtn = el2("button", "trbtn", "Latin letters");
      this.latbtn.type = "button";
      this.latbtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.latin();
      });
      this.rpbtn = this.button("trbtn rpbtn", "", () => this.openReport());
      this.rpbtn.setAttribute("aria-label", "Report wrong lyrics");
      this.rpbtn.title = "Report wrong lyrics";
      const flag = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      flag.setAttribute("viewBox", "0 -960 960 960");
      flag.setAttribute("aria-hidden", "true");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", "M280-400v240q0 17-11.5 28.5T240-120q-17 0-28.5-11.5T200-160v-600q0-17 11.5-28.5T240-800h287q14 0 25 9t14 23l10 48h184q17 0 28.5 11.5T800-680v320q0 17-11.5 28.5T760-320H553q-14 0-25-9t-14-23l-10-48H280Z");
      flag.appendChild(path);
      this.rpbtn.appendChild(flag);
      this.gnbtn = this.button("trbtn", "Genius", () => this.genius());
      this.gnbtn.title = "Look this song up on Genius, in your browser";
      const buttons = el2("div", "lbtns");
      buttons.append(this.rpbtn, this.gnbtn, this.latbtn, this.trbtn);
      this.credit = el2("div", "credit");
      this.credit.hidden = true;
      if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => this.root.style.setProperty("--credit", this.credit.offsetWidth + "px")).observe(this.credit);
      this.toastEl = el2("div", "toast");
      this.menu = el2("div", "lmenu");
      this.menu.addEventListener("keydown", (ev) => ev.stopPropagation());
      this.menu.setAttribute("role", "menu");
      this.menu.hidden = true;
      this.picker = el2("div", "lpicker");
      this.picker.hidden = true;
      this.pickerCount = el2("span", "lpicker-count");
      this.pickerGo = this.button("lpicker-go", "Explain", () => this.explainChosen());
      this.pickerMark = this.button("lpicker-mark", "Timed wrong…", () => this.markChosen());
      this.pickerSpeaker = this.button("lpicker-speaker", "Speaker…", () => this.openSpeakerMenu([...this.chosen].sort((a, b) => a - b), this.picker.getBoundingClientRect()));
      this.picker.append(this.pickerCount, this.pickerGo, this.pickerSpeaker, this.pickerMark, this.button("lpicker-no", "Cancel", () => this.stopChoosing()));
      this.marker = el2("div", "lmark");
      this.marker.hidden = true;
      this.markCount = el2("span", "lmark-count");
      this.markCount.setAttribute("aria-live", "polite");
      this.markChips = FIX_LABELS.map(([fix, label, , detail]) => {
        const b = this.button("lmark-chip", label, () => this.toggleMark(fix));
        b.dataset.fix = fix;
        b.title = detail;
        return b;
      });
      this.markNote = document.createElement("input");
      this.markNote.className = "lmark-note";
      this.markNote.maxLength = 400;
      this.markNote.placeholder = "A note about the whole song";
      this.markNote.spellcheck = false;
      this.markNote.setAttribute("aria-label", "A note about the lines picked, or with none picked, the whole song");
      this.markNote.addEventListener("input", () => this.noteTyped());
      this.markNote.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" && !this.markGo.disabled) {
          ev.preventDefault();
          this.timeMarked();
        }
      });
      this.markGo = this.button("lmark-go", "Time again with AI", () => this.timeMarked());
      const markTop = el2("div", "lmark-row"), markChips = el2("div", "lmark-chips"), markBottom = el2("div", "lmark-row");
      markChips.append(...this.markChips);
      markTop.append(this.markCount);
      markBottom.append(this.markNote, this.button("lmark-no", "Cancel", () => this.stopChoosing()), this.markGo);
      this.marker.append(markTop, markChips, markBottom);
      this.adjuster = el2("div", "lmark ladj");
      this.adjuster.hidden = true;
      this.adjuster.setAttribute("role", "group");
      this.adjuster.setAttribute("aria-label", "Adjust the timing of a line");
      this.adjText = el2("span", "lmark-count");
      this.adjText.setAttribute("aria-live", "polite");
      this.adjWords = el2("div", "lmark-chips ladj-words");
      this.adjAfter = document.createElement("input");
      this.adjAfter.type = "checkbox";
      this.adjAfter.checked = true;
      this.adjAfter.addEventListener("change", () => {
        if (this.adjusting) {
          this.adjusting.after = this.adjAfter.checked;
          this.drawAdjust();
        }
      });
      const after = el2("label", "ladj-after");
      after.append(this.adjAfter, el2("span", "", "The words after it too"));
      this.adjEarlier = this.button("ladj-move", "Earlier", () => this.nudge(-ADJUST_STEP));
      this.adjLater = this.button("ladj-move", "Later", () => this.nudge(ADJUST_STEP));
      this.adjEarlier.title = "Starts " + ADJUST_STEP + " s sooner (←)";
      this.adjLater.title = "Starts " + ADJUST_STEP + " s later (→)";
      this.adjUndo = this.button("lmark-no", "Undo", () => this.undoAdjust());
      const adjTop = el2("div", "lmark-row"), adjMove = el2("div", "lmark-row"), adjBottom = el2("div", "lmark-row");
      adjTop.append(this.adjText);
      adjMove.append(this.adjEarlier, this.adjLater, after);
      adjBottom.append(this.button("lmark-no", "Play the line", () => this.playAdjusted()), el2("span", "sm-gap"), this.adjUndo, this.button("lmark-go", "Done", () => this.stopAdjust(true)));
      this.adjuster.append(adjTop, this.adjWords, adjMove, adjBottom);
      this.expl = el2("div", "expl");
      this.expl.hidden = true;
      const head = el2("div", "expl-head");
      const close = this.button("expl-close", "", () => this.closeExplanation());
      close.setAttribute("aria-label", "Close");
      head.append(el2("span", "expl-title", "Explanation"), close);
      this.explLines = el2("div", "expl-lines");
      this.explText = el2("div", "expl-text");
      this.expl.append(head, this.explLines, this.explText, el2("div", "expl-note", "From Gemini, which can be wrong."));
      this.timingBox = el2("div", "ltiming");
      this.timingBox.hidden = true;
      this.timingHint = el2("div", "ltiming-hint");
      this.timingLines = el2("div", "ltiming-lines");
      this.timingPop = el2("div", "ltiming-pop");
      this.timingStart = this.button("ltiming-mark", "Start", () => this.markTiming("start"));
      this.timingEnd = this.button("ltiming-mark", "End", () => this.markTiming("end"));
      this.timingStart.title = "The word starts where the song is now";
      this.timingEnd.title = "The word ends where the song is now";
      const clear = this.button("ltiming-clear", "Clear", () => this.engine.clearWord());
      clear.title = "Forget this word’s start and end";
      const nudge = (which, dir) => {
        const b = this.button("ltiming-nudge", dir < 0 ? "−" : "+", () => this.nudgeTiming(which, dir));
        b.setAttribute("aria-label", `${which === "start" ? "Start" : "End"} ${dir < 0 ? "earlier" : "later"}`);
        b.title = `Move the ${which} ${dir < 0 ? "earlier" : "later"} (${which === "start" ? dir < 0 ? "[" : "]" : dir < 0 ? "Shift [" : "Shift ]"})`;
        this.timingNudges.push(b);
        return b;
      };
      const startGroup = el2("div", "ltiming-group"), endGroup = el2("div", "ltiming-group");
      startGroup.append(nudge("start", -1), this.timingStart, nudge("start", 1));
      endGroup.append(nudge("end", -1), this.timingEnd, nudge("end", 1));
      const marks = el2("div", "ltiming-row");
      marks.append(startGroup, endGroup, clear);
      const steps = el2("div", "ltiming-row ltiming-steps");
      steps.appendChild(el2("span", "ltiming-steplabel", "Move by"));
      try {
        const v = Number(localStorage.getItem("lyrics.timingStep"));
        if ([0.01, 0.05, 0.1, 0.25].includes(v)) this.timingStep = v;
      } catch {
      }
      for (const v of [0.01, 0.05, 0.1, 0.25]) {
        const b = this.button("ltiming-step", v + " s", () => {
          this.timingStep = v;
          try {
            localStorage.setItem("lyrics.timingStep", String(v));
          } catch {
          }
          this.placeTimingPop();
        });
        b.dataset.step = String(v);
        this.timingStepBtns.push(b);
        steps.appendChild(b);
      }
      this.timingPop.append(marks, steps);
      this.timingPos = el2("span", "ltiming-pos");
      this.timingCount = el2("span", "ltiming-count");
      this.timingSave = this.button("ltiming-save", "Save", () => this.saveTiming());
      this.timingKeys = el2("div", "ltiming-keys");
      this.timingKeys.id = "ltiming-keys";
      const keyGroups = [
        ["Listen", [
          [["Space"], "Play or pause"],
          [["→"], "Play the next 5 s"],
          [["←"], "Back 5 s"],
          [["Shift", "←"], "Back 30 s"],
          [["Shift", "→"], "Ahead 5 s"],
          [["."], "Play the next 0.5 s"],
          [[","], "Back 0.5 s"],
          [["Shift", ", ."], "The same by 0.1 s"]
        ]],
        ["Mark the word", [[["S"], "It starts here"], [["E"], "It ends here"], [["↑", "↓"], "Word before or after"]]],
        ["Fine-tune", [[["[", "]"], "Start earlier or later"], [["Shift", "[ ]"], "End earlier or later"]]]
      ];
      for (const [head2, rows] of keyGroups) {
        this.timingKeys.appendChild(el2("div", "ltiming-keyhead", head2));
        for (const [ks, what] of rows) {
          const k = el2("span", "ltiming-keycaps");
          ks.forEach((x) => k.appendChild(el2("kbd", "", x)));
          this.timingKeys.append(k, el2("span", "ltiming-keywhat", what));
        }
      }
      this.useLayoutLabels();
      let keysOpen = true;
      try {
        keysOpen = localStorage.getItem("lyrics.timingKeys") !== "0";
      } catch {
      }
      this.timingKeys.hidden = !keysOpen;
      this.timingKeysBtn = this.button("ltiming-keysbtn", "Keys", () => {
        this.timingKeys.hidden = !this.timingKeys.hidden;
        this.timingKeysBtn.setAttribute("aria-expanded", String(!this.timingKeys.hidden));
        try {
          localStorage.setItem("lyrics.timingKeys", this.timingKeys.hidden ? "0" : "1");
        } catch {
        }
      });
      this.timingKeysBtn.setAttribute("aria-controls", "ltiming-keys");
      this.timingKeysBtn.setAttribute("aria-expanded", String(keysOpen));
      this.timingKeysBtn.title = "Show or hide the keys";
      const bar = el2("div", "ltiming-bar");
      bar.append(this.timingPos, this.timingCount, el2("span", "ltiming-spacer"), this.timingKeysBtn, this.timingSave, this.button("", "Close", () => this.cancelTiming()));
      this.timingBox.append(this.timingHint, this.timingLines, this.timingKeys, bar);
      this.timingBox.addEventListener("mousedown", (ev) => {
        if (ev.target.closest("button")) ev.preventDefault();
      });
      root.append(this.stage, this.np, this.credit, buttons, this.toastEl, this.picker, this.marker, this.adjuster, this.expl, this.timingBox, this.menu);
      root.addEventListener("wheel", (ev) => this.onWheel(ev), { passive: false });
      root.addEventListener("mousemove", () => {
        if (this.free && this.returnTimer) this.armReturn();
      });
      this.track.addEventListener("contextmenu", (ev) => this.onLineMenu(ev));
      this.np.addEventListener("contextmenu", (ev) => this.onSongMenu(ev));
      this.stage.addEventListener("contextmenu", (ev) => this.onSongMenu(ev));
      this.track.addEventListener("click", (ev) => {
        if (!this.choosing) return;
        ev.stopPropagation();
        const i = this.lineAt(ev.target);
        if (i < 0) return;
        if (this.marking) this.toggleMarkLine(i);
        else if (ev.shiftKey && this.lastChosen >= 0 && this.lastChosen !== i) {
          window.getSelection()?.removeAllRanges();
          this.chooseRange(this.lastChosen, i);
        } else this.toggleChosen(i);
      }, true);
      window.addEventListener("mousedown", (ev) => this.onAnyMouseDown(ev), true);
      window.addEventListener("click", (ev) => {
        if (this.swallowClick) {
          this.swallowClick = false;
          ev.stopPropagation();
          ev.preventDefault();
        }
      }, true);
      window.addEventListener("blur", () => {
        if (!this.menu.querySelector("textarea, input") && !this.menu.classList.contains("joinmenu")) this.closeMenu();
      });
      window.addEventListener("keydown", (ev) => this.onKey(ev), true);
      window.addEventListener("resize", () => {
        this.geoKey++;
        if (engine.model.kind === "synced") this.layoutTo(this.idx);
        if (engine.timing) this.placeTimingPop();
        if (this.menu.classList.contains("srcmenu") || this.menu.classList.contains("joinmenu")) this.placeSourceMenu();
      });
      if (document.fonts && document.fonts.ready) void document.fonts.ready.then(() => {
        this.geoKey++;
      });
    }
    /** Something in the engine changed. */
    update(what) {
      if (what === "lyrics") this.engine.autoSharedTiming();
      if (what === "lyrics" || what === "translation") {
        if (what === "lyrics" && this.lastKind === "synced" && this.engine.model.kind === "synced" && !this.adjusting && !this.shifting) this.fadeNext = true;
        this.lastKind = this.engine.model.kind;
        const choicesOpen = !this.menu.hidden && this.menu.classList.contains("srcmenu");
        this.render();
        if (choicesOpen) this.openChoices();
        else this.reopenWhenDone();
        if (this.adjusting) this.drawAdjust();
      }
      if (what === "track") {
        this.markLonger();
        if (this.nodes.length && !this.jumping) this.layoutTo(this.idx);
      }
      if (what === "timing") this.showTiming();
      if (what === "choices") {
        this.showCredit();
        if (!this.menu.hidden && this.menu.classList.contains("srcmenu")) this.openChoices();
        else this.reopenWhenDone();
      }
      this.updateChrome();
    }
    reopenWhenDone() {
      const e = this.engine;
      if (!this.reopenFor || this.reopenFor !== e.key || e.gathering || e.model.kind === "loading") return;
      this.reopenFor = "";
      this.openChoices();
    }
    button(cls, text, run) {
      const b = el2("button", cls, text);
      b.type = "button";
      b.addEventListener("click", (ev) => {
        ev.stopPropagation();
        run();
      });
      return b;
    }
    toast(msg, ms3 = 2600) {
      this.toastEl.textContent = msg;
      this.toastEl.classList.add("on");
      if (this.toastTimer) clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => this.toastEl.classList.remove("on"), ms3);
    }
    /** The host turned the AI word timing on or off (onAiTime, onAiWrite): its buttons and menus follow. */
    aiChanged() {
      if (!this.onAiTime && this.marking) this.stopChoosing();
      this.closeMenu();
      this.showCredit();
      this.updateChrome();
    }
    /* ---------- the buttons, for a host that draws them itself (see useOwnButtons) ---------- */
    /** Hides the buttons in the lyrics; the host shows its own, reads buttonState() and calls these. */
    useOwnButtons(on) {
      this.root.classList.toggle("ownbtns", on);
    }
    buttonState() {
      const e = this.engine, m = e.model, has = !!e.key;
      const showLyrics = m.kind === "synced" || m.kind === "plain";
      return {
        translate: { can: has && showLyrics && e.canTranslate(), showing: e.translationVisible(), busy: e.translating },
        latin: { can: has && e.canLatinize(), on: e.options.latinLetters },
        report: { can: has && showLyrics && e.canReport() },
        genius: { can: has && !!this.onGenius }
      };
    }
    /** The Translate button: a small menu beside `near` (see report), or away with it when it's up. With only one thing
     *  to choose, as on a song not translated yet, that's done at once.
     *  `back` puts the focus on the button again, after a choice or Esc. */
    translate(near, back) {
      const open = this.translateMenuOpen(), list = this.engine.trChoices();
      this.closeMenu();
      if (open || !list.length) return;
      if (list.length === 1) {
        this.engine.chooseTr(list[0].id);
        if (back) back();
        return;
      }
      const from = this.translationInfo();
      this.menu.replaceChildren(...from ? [el2("div", "lmenu-note", from.label)] : [], ...list.map((c) => this.menuEntry(c.label, () => {
        this.engine.chooseTr(c.id);
        if (back) back();
      })));
      this.menu.classList.add("trmenu");
      this.menuBack = back || null;
      this.menu.hidden = false;
      this.placeMenu(near || this.trbtn.getBoundingClientRect());
      this.menu.querySelector("button").focus({ preventScroll: true });
    }
    translateMenuOpen() {
      return !this.menu.hidden && this.menu.classList.contains("trmenu");
    }
    latin() {
      this.engine.toggleLatin();
      if (this.onLatinChange) this.onLatinChange(this.engine.options.latinLetters);
    }
    genius() {
      const m = this.engine.media, c = candidates(m.title, m.artist)[0];
      if (this.onGenius) this.onGenius(c ? c.t : m.title, c ? c.a : m.artist);
    }
    /** Asks about reporting the lyrics, beside `near`: a box in this page's coordinates, which may lie outside it. */
    report(near) {
      this.openReport(near);
    }
    updateChrome() {
      const e = this.engine, m = e.model;
      const has = !!e.key;
      this.root.classList.toggle("idle", !has);
      const showLyrics = m.kind === "synced" || m.kind === "plain";
      this.root.classList.toggle("has-lyrics", showLyrics);
      const title = e.shownName(e.media.title), artist = e.shownName(e.media.artist);
      if (this.npTitle.textContent !== title) this.npTitle.textContent = title;
      if (this.npArtist.textContent !== artist) this.npArtist.textContent = artist;
      const st = has ? e.statusText() : "Nothing playing";
      if (this.npStatus.textContent !== st) this.npStatus.textContent = st;
      this.stage.classList.toggle("on", showLyrics);
      const can = has && showLyrics && e.canTranslate();
      this.trbtn.classList.toggle("on", can);
      const showing = e.translationVisible();
      this.trbtn.classList.toggle("active", showing && !e.translating);
      this.trbtn.classList.toggle("busy", e.translating);
      const label = e.translating ? "Translating…" : "Translate";
      if (this.trbtn.textContent !== label) this.trbtn.textContent = label;
      this.rpbtn.classList.toggle("on", has && showLyrics && e.canReport());
      this.gnbtn.classList.toggle("on", has && !!this.onGenius);
      this.latbtn.classList.toggle("on", has && e.canLatinize());
      this.latbtn.classList.toggle("active", e.options.latinLetters);
      this.latbtn.setAttribute("aria-pressed", String(e.options.latinLetters));
      this.aiWriteBtn.classList.toggle("on", has && m.kind === "none" && !!this.onAiWrite && !!e.aiWriteRequest());
      this.giveBtn.classList.toggle("on", has && m.kind === "none" && e.canGiveWords());
      if (this.onButtons) this.onButtons();
    }
    /* ---------- lines ---------- */
    render() {
      const e = this.engine, m = e.model;
      this.geoKey++;
      if (this.shifting && this.shifting.song === e.key && e.canShift()) this.shifting.draw();
      else this.closeMenu();
      const marking = this.marking;
      if (marking) queueMicrotask(() => this.resumeMarking(marking));
      this.stopChoosing();
      this.stopFree();
      if (this.explSong !== e.key) this.closeExplanation();
      this.track.textContent = "";
      this.nodes = [];
      this.idx = -2;
      this.held = [];
      this.showBars(-1);
      this.track.classList.toggle("plain", m.kind === "plain");
      this.showCredit();
      const trOn = e.trShown();
      if (m.kind === "plain") {
        for (const it of m.plain) {
          const lat = e.latinLine(it.text);
          const n = el2("div", "line plain-line", (lat ? lat.look === "above" ? it.text : lat.latin : e.shown(it.text)) || " ");
          if (lat && lat.look !== "only") n.appendChild(el2("span", "latline", lat.look === "above" ? lat.latin : it.text));
          const trText = trOn ? e.trOf(it) : "";
          if (trText && it.text) n.appendChild(el2("span", "tr", e.shown(trText)));
          this.track.appendChild(n);
          this.nodes.push(n);
        }
        return;
      }
      if (m.kind !== "synced") return;
      const bsides = e.bracketSides(m.items.map((_, k) => k));
      let ix = -1;
      for (const it of m.items) {
        ix++;
        it.show = it.gap ? null : it.words ? inSyllables(it.words, !e.options.syllables) : it.est && !e.options.lineByLine ? it.est : null;
        const lat = it.gap ? null : e.latinLine(it.show ? it.show.map((w) => w.text).join("") : it.text, it.text);
        const asIs = lat?.look === "above", say = (s) => asIs ? s : e.shown(s);
        it.latin = null;
        if (lat && it.show) {
          const said = lat.pieces ? latinWords(it.show, lat.pieces) : asIs ? it.show.map((w) => ({ ...w, text: e.shown(w.text) })) : it.show;
          if (asIs) it.latin = said;
          else it.show = said;
        }
        const n = el2("div");
        if (it.gap) {
          n.className = "line gap";
          for (let i = 0; i < 3; i++) n.appendChild(el2("span", "dot"));
          for (let i = 0; i < GAP_BARS; i++) n.appendChild(el2("span", "gb"));
        } else if (it.show) {
          n.className = "line words";
          let whole = null;
          const inBr = (w) => !!(w.bg || w.bgTimed);
          const under = it.show.some((w) => !inBr(w) && w.text.trim()) && it.show.some(inBr) ? el2("span", "bgline") : null;
          if (under && bsides[ix]) under.classList.add("bg-" + bsides[ix]);
          const shownText = [], groups = [];
          for (const [j, w] of it.show.entries()) {
            w.letters = void 0;
            w.held = void 0;
            w.under = !!under && inBr(w);
            const host = w.under ? under : n;
            if (whole && whole.parentNode !== host) whole = null;
            const mm = say(w.text).match(/^(\s*)(.*?)(\s*)$/s);
            if (mm[1]) {
              host.appendChild(document.createTextNode(" "));
              whole = null;
            }
            const next = it.show[j + 1];
            const loose = unspaced(w.text) || !!next && unspaced(next.text);
            if (loose && whole && unspaced(w.text)) whole = null;
            if (!whole && !loose && !mm[3] && next && !/^\s/.test(next.text)) {
              whole = el2("span", "wg");
              host.appendChild(whole);
            }
            if (mm[2]) {
              const plain3 = w.bg && !w.under;
              const s = el2("span", plain3 ? "bgv" : w.bg || w.bgTimed ? "w bgs" : "w", mm[2]);
              (whole || host).appendChild(s);
              if (!plain3) w.el = s;
              shownText[j] = mm[2];
              groups[j] = whole;
            }
            if (mm[3]) {
              host.appendChild(document.createTextNode(" "));
              whole = null;
            } else if (whole && /[-‐‑–]$/.test(mm[2])) whole = null;
          }
          if (under) n.appendChild(under);
          if (it.words) heldWords(it.show).forEach((h, j) => {
            if (!h || h.from !== j) return;
            const ws = it.show.slice(h.from, h.to + 1), texts = ws.map((_, k) => shownText[h.from + k]);
            const box = ws.length > 1 ? groups[h.from] : ws[0].el;
            if (!box || ws.some((w, k) => !w.el || !texts[k] || groups[h.from + k] !== groups[h.from]) || !this.lettersApart(texts)) return;
            const held = { t: h.t, end: h.end, el: box, first: ws[0] };
            ws.forEach((w, k) => {
              w.letters = this.splitLetters(w.el, texts[k]);
              w.held = held;
            });
            if (ws.length > 1) box.classList.add("held");
          });
          const fx = e.options.letterEffect;
          if (fx !== "off") {
            n.classList.add("fx-" + fx);
            it.show.forEach((w, j) => {
              if (w.letters || !w.el || w.under || w.bg || !shownText[j] || !this.lettersApart([shownText[j]])) return;
              w.letters = this.splitLetters(w.el, shownText[j]);
            });
          }
        } else {
          n.className = "line";
          n.textContent = lat && !asIs ? lat.latin : say(it.text || "");
        }
        if (it.fill) n.classList.add("fill");
        if (it.side) n.classList.add("side-" + it.side);
        if (it.sc != null && it.sc >= 0 && !it.gap && e.options.speakerColours) {
          n.style.setProperty("--hi", SINGER_COLOURS[it.sc]);
          n.style.setProperty("--fill", SINGER_COLOURS[it.sc]);
          n.style.setProperty("--lo", SINGER_COLOURS[it.sc].replace("1)", ".34)"));
        }
        if (it.who && !it.gap) {
          const who = n.insertBefore(el2("span", "who", e.shown(it.who)), n.firstChild);
          if (it.who === "Not timed on LRCLIB") who.dataset.tr = "";
        }
        if (lat && lat.look !== "only") n.appendChild(this.latinRow(asIs ? it.latin || lat.latin : it.text || ""));
        const trText = trOn ? e.trOf(it) : "";
        if (trText && !it.gap) n.appendChild(el2("span", "tr", e.shown(trText)));
        if (!it.gap && (lat && !asIs ? lat.latin : say(it.text || "")).length > 46) n.classList.add("long");
        if (!it.gap) {
          n.classList.add("seekable");
          n.addEventListener("click", () => {
            this.stopFree();
            if (this.onSeek) this.onSeek(it.t);
          });
        }
        this.track.appendChild(n);
        this.nodes.push(n);
      }
      this.markLonger();
    }
    // The small line under a line: the original's letters, or the Latin ones, word by word when they're timed.
    latinRow(what) {
      const row = el2("span", "latline", typeof what === "string" ? what : "");
      row.setAttribute("data-notr", "");
      if (typeof what === "string") return row;
      let whole = null;
      what.forEach((w, i) => {
        const [, a, word, b] = w.text.match(/^(\s*)(.*?)(\s*)$/s), next = what[i + 1];
        w.letters = void 0;
        w.held = void 0;
        w.el = void 0;
        w.under = true;
        if (a) {
          row.append(" ");
          whole = null;
        }
        if (!whole && !b && next && !/^\s/.test(next.text)) row.append(whole = el2("span", "wg"));
        if (word) (whole || row).append(w.el = el2("span", "w", word));
        if (b) {
          row.append(" ");
          whole = null;
        } else if (whole && /[-‐‑–]$/.test(word)) whole = null;
      });
      return row;
    }
    // Can this word (its timed pieces) be taken apart into letters?
    lettersApart(pieces) {
      const nfc = pieces.join("").normalize("NFC"), most = pieces.length > 1 ? MOST_LETTERS_SPLIT : MOST_LETTERS;
      return Array.from(nfc).length <= most && new RegExp("\\p{L}", "u").test(nfc) && !new RegExp("\\p{M}", "u").test(nfc) && LETTERS_APART.test(nfc);
    }
    // Each letter its own element.
    splitLetters(word, text) {
      const letters = Array.from(text.normalize("NFC")).map((c) => el2("span", "l", c));
      word.textContent = "";
      word.classList.add("lettered");
      word.append(...letters);
      return letters;
    }
    // Where the lyrics shown come from, always in view in the corner, as the lyrics wallpaper has it: the
    // source's own icon and name. A click opens a small menu above it, written as the credit: "Lyrics from
    // Unison · submitted by …" (Unison asks for both; LRCLIB's uploads carry no name), the names as links,
    // then every source's lyrics for the song to choose from (once "Search again" has them), the lyrics'
    // page, and "Search again".
    sourceInfo() {
      const e = this.engine, m = e.model, c = m.credit, id = Number(m.trackId), mine = m.mine;
      const yours = e.yourWordsShown(), ais = e.aiWordsShown(), both = e.joinedShown();
      if (both && m.kind === "synced") {
        const [x, y] = both.joined.parts.map((p) => this.creditOf(p.credit, Number(p.id)));
        return {
          name: joinedName(both),
          icon: "",
          page: null,
          pages: [x, y].map((p) => [p.name, ...p.page]),
          text: [...x.text.slice(0, 2), " up to " + (lengthText(both.joined.at) || "0:00"), ...x.text.slice(2), " · then from ", ...y.text.slice(1), ...e.ownPick ? [" · your pick"] : []]
        };
      }
      if (!(m.kind === "synced" || m.kind === "plain") || !c && !(id > 0) && !mine && !yours && !ais) return null;
      const b = (t) => el2("b", "", t);
      let out;
      if (yours) out = { name: "Your lyrics", icon: "", text: [b("Your lyrics"), yours.timed ? " · words timed by AI" : " · kept on this PC"], page: null };
      else if (ais) out = { name: "The AI’s words", icon: "", text: [b("Words written by AI"), " · a test, may be wrong"], page: null };
      else if (mine) out = {
        name: "LRCLIB",
        icon: SOURCE_ICONS.lrclib,
        page: ["Open on LRCLIB", () => {
          if (this.onLrclib) this.onLrclib(mine);
        }],
        text: [e.ownTimingMade(e.key) === "ai" ? e.handFixedLines() ? "Timed by AI and you" : "Timed by AI" : "Timed by you", " · words from ", b("LRCLIB")]
      };
      else out = this.creditOf(c, id);
      if (e.ownPick) out.text.push(" · your pick");
      return out;
    }
    // A source's own credit (id: LRCLIB's upload, when it's not one of the others).
    creditOf(c, id) {
      const b = (t) => el2("b", "", t);
      const link = (text, title, open) => {
        const x = this.button("sm-link", text, () => {
          this.closeMenu();
          open();
        });
        x.title = title;
        return x;
      };
      const unison = (page) => () => {
        if (this.onUnison) this.onUnison(page);
      };
      const lrclib = (n) => () => {
        if (this.onLrclib) this.onLrclib(n);
      };
      let out;
      if (c && c.amll != null) {
        const who = c.amll;
        out = {
          name: "AMLL TTML DB",
          icon: SOURCE_ICONS.amll,
          page: ["Open AMLL TTML DB", () => {
            if (this.onAmll) this.onAmll("");
          }],
          text: ["Lyrics from ", b("AMLL TTML DB"), ...who ? [" · timed by ", link(who, "Open their page on GitHub", () => {
            if (this.onAmll) this.onAmll(who);
          })] : []]
        };
      } else if (c && c.lrcred) {
        const red2 = c.lrcred;
        out = { name: "lrc.red", icon: SOURCE_ICONS.lrcred, page: ["Open on lrc.red", () => {
          if (this.onLrcRed) this.onLrcRed(red2);
        }], text: ["Lyrics from ", b("lrc.red")] };
      } else if (c && c.api) out = { name: "Better Lyrics", icon: SOURCE_ICONS.better, page: ["Open betterlyrics.org", () => {
        if (this.onBetterLyrics) this.onBetterLyrics();
      }], text: ["Lyrics from ", b("Better Lyrics")] };
      else if (c) out = {
        name: "Unison",
        icon: SOURCE_ICONS.unison,
        page: ["Open on Unison", unison(unisonPage(c))],
        text: ["Lyrics from ", b("Unison"), ...c.name && c.key ? [" · submitted by ", link(c.name, "Open this person’s page on Unison", unison(unisonCurator(c)))] : []]
      };
      else out = { name: "LRCLIB", icon: SOURCE_ICONS.lrclib, page: ["Open on LRCLIB", lrclib(id)], text: ["Lyrics from ", b("LRCLIB")] };
      return out;
    }
    // Whose translation is on screen: in words ("Translated by Gemini", "Translation from LRCLIB"), and each one's
    // part of it, as what's said before the name; null when none is.
    translationInfo() {
      const t = this.engine.translationFrom();
      if (!t) return null;
      if (!t.source) return { label: "Translated by " + t.ai, by: [["Translated by ", t.ai]] };
      return {
        label: "Translation from " + t.source + (t.ai ? ", the rest by " + t.ai : ""),
        by: [["Translation from ", t.source], ...t.ai ? [["The rest translated by ", t.ai]] : []]
      };
    }
    /** The lyrics' source for the score card: its name, its icon ('' for none), the credit line as text,
     *  and its page (the link's words and what opens it), or null with no lyrics. */
    creditCard() {
      const i = this.sourceInfo();
      if (!i) return null;
      return {
        name: i.name,
        icon: i.icon,
        label: i.text.map((t) => typeof t === "string" ? t : t.textContent || "").join(""),
        openLabel: i.page ? i.page[0] : "",
        open: i.page ? i.page[1] : null
      };
    }
    showCredit() {
      const box = this.credit, info = this.sourceInfo();
      const open = !this.menu.hidden && this.menu.classList.contains("srcmenu");
      box.textContent = "";
      box.hidden = !info;
      if (!info) {
        if (open) this.closeMenu();
        return;
      }
      const tr2 = this.translationInfo();
      const label = info.text.map((t) => typeof t === "string" ? t : t.textContent).join("") + (tr2 ? " · " + tr2.label : "");
      const btn = this.button("srclogo", "", () => this.toggleSourceMenu());
      btn.title = label + " (other lyrics, search again)";
      btn.setAttribute("aria-label", label);
      btn.setAttribute("aria-haspopup", "true");
      btn.setAttribute("aria-expanded", String(open));
      btn.classList.toggle("open", open);
      btn.append(this.sourceIcon(info.name, info.icon, "sl-icon"));
      btn.append(el2("span", "sl-name", this.engine.aiWordsShown() ? "Written by AI, may be wrong" : info.name));
      if (tr2) {
        btn.insertAdjacentHTML("beforeend", TR_ICON);
        for (const [, name] of tr2.by) if (name !== info.name || tr2.by.length > 1) btn.append(this.sourceIcon(name, "", "sl-icon"), el2("span", "sl-name sl-by", name));
      }
      btn.insertAdjacentHTML("beforeend", '<svg viewBox="0 -960 960 960" aria-hidden="true"><path d="M480-528 296-344l-56-56 240-240 240 240-56 56-184-184Z"/></svg>');
      box.append(btn);
    }
    // A source's icon (from its site), or a drawn one for the person's own and "Automatic".
    sourceIcon(name, icon, cls) {
      const src = icon || { LRCLIB: SOURCE_ICONS.lrclib, Unison: SOURCE_ICONS.unison, "Better Lyrics": SOURCE_ICONS.better, "AMLL TTML DB": SOURCE_ICONS.amll, "lrc.red": SOURCE_ICONS.lrcred }[name];
      if (src) {
        const img = el2("img", cls);
        img.alt = "";
        img.referrerPolicy = "no-referrer";
        img.addEventListener("error", () => {
          if (cls === "sl-icon") img.remove();
          else img.style.visibility = "hidden";
        });
        img.src = src;
        return img;
      }
      const drawn = el2("span", cls + " drawn");
      drawn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + (OWN_ICONS[AIS.includes(name) ? "The AI’s words" : name] || (name.includes(" + ") ? JOINED_ICON : OWN_ICONS.Automatic)) + "</svg>";
      return drawn;
    }
    toggleSourceMenu() {
      if (!this.menu.hidden && this.menu.classList.contains("srcmenu")) this.closeMenu();
      else this.openSourceMenu();
    }
    // Just above the icon and name, from the side of the window they're on (again when the window's size changes).
    placeSourceMenu() {
      const r = this.credit.getBoundingClientRect(), left = r.left + r.width / 2 < innerWidth / 2;
      this.menu.style.top = "auto";
      this.menu.style.left = left ? Math.max(8, r.left) + "px" : "auto";
      this.menu.style.right = left ? "auto" : Math.max(8, innerWidth - r.right) + "px";
      this.menu.style.bottom = Math.max(8, innerHeight - r.top + 8) + "px";
      this.menu.style.maxHeight = Math.max(0, r.top - 16) + "px";
    }
    // (Opened by itself once "Search again" has every answer, and again after each pick.)
    openChoices() {
      this.openSourceMenu();
    }
    // Picking lyrics shows them at once and keeps the menu open, so they can be compared; the pick stays
    // for this song ("Automatic" goes back to the usual order).
    openSourceMenu() {
      const e = this.engine, info = this.sourceInfo();
      if (!info) return;
      this.drawSourceMenu(e, info);
    }
    // The menu: where the lyrics come from; every lyrics found for the song (each source's, as it answers);
    // the person's own (their lyrics, the AI writing them, the word timing); the source's site, and searching again.
    drawSourceMenu(e, info) {
      const again = !this.menu.hidden && this.menu.classList.contains("srcmenu");
      const scrolled = again ? this.menu.querySelector(".sm-list")?.scrollTop ?? 0 : 0;
      this.closeMenu();
      const head = el2("div", "sm-head");
      head.append(this.sourceIcon(info.name, info.icon, "sm-head-ic"));
      const text = el2("div", "sm-text");
      text.append(...info.text);
      text.title = info.text.map((t) => typeof t === "string" ? t : t.textContent).join("");
      head.append(text);
      for (const [said, name] of this.translationInfo()?.by || []) {
        const by = el2("div", "sm-text", said);
        by.append(el2("b", "", name));
        head.append(this.sourceIcon(name, "", "sm-head-ic"), by);
      }
      const parts = [head];
      const list = e.choices;
      const listBox = el2("div", "sm-list");
      listBox.setAttribute("role", "group");
      listBox.setAttribute("aria-label", "Lyrics for this song");
      for (const ch of list || []) {
        const b = this.button("smItem" + (ch.doubt ? " doubt" : ""), "", () => e.choose(ch.key));
        b.setAttribute("role", "menuitemradio");
        b.setAttribute("aria-checked", String(ch.current));
        b.title = [ch.source, ch.detail, ch.length].filter(Boolean).join(" · ");
        const both = ch.source.includes(" + ");
        b.append(this.sourceIcon(ch.source, "", "sm-ic"), el2("b", "", both ? "Combined" : ch.source), el2("i", "", both ? ch.source : ch.detail));
        if (ch.length) b.append(el2("span", "sm-len", ch.length));
        b.insertAdjacentHTML("beforeend", '<svg class="sm-tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>');
        listBox.append(b);
      }
      if (e.gathering) listBox.append(el2("div", "sm-wait", list ? "Still asking the other sources…" : "Asking every source…"));
      else if (!list) listBox.append(el2("div", "sm-wait", "No other lyrics found for this song."));
      parts.push(listBox);
      if (e.siteSilent()) parts.push(el2("div", "sm-wait sm-site", "telnes.de isn’t answering right now, so word timing and checks from there can be missing. telnes asks again by itself."));
      const row = el2("div", "sm-row");
      for (const [name, label, go] of info.pages || []) {
        const site = this.button("sm-icbtn", "", () => {
          this.closeMenu();
          go();
        });
        site.title = label;
        site.setAttribute("aria-label", label);
        site.append(this.sourceIcon(name, "", "sm-ic"));
        row.append(site);
      }
      if (info.page) {
        const [label, go] = info.page;
        const site = this.button("sm-btn", "", () => {
          this.closeMenu();
          go();
        });
        site.title = label;
        site.insertAdjacentHTML("beforeend", '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 010 18M12 3a14 14 0 000 18"/></svg>');
        site.append("Website");
        row.append(site);
      }
      if (e.canJoin()) {
        const both = this.button("sm-btn", "", () => this.openJoin());
        both.title = e.joinedKept() ? "Change the combined lyrics…" : "Combine two sources…";
        both.insertAdjacentHTML("beforeend", '<svg viewBox="0 0 24 24" aria-hidden="true">' + JOINED_ICON + "</svg>");
        both.append("Combine");
        row.append(both);
      }
      row.append(el2("span", "sm-gap"));
      const icon = (label, title, svg, open) => {
        const b = this.button("sm-icbtn" + (e.gathering && label === "Lyrics" ? " busy" : ""), "", () => open(b.getBoundingClientRect()));
        b.title = title;
        b.setAttribute("aria-label", label);
        b.setAttribute("aria-haspopup", "menu");
        b.insertAdjacentHTML("beforeend", '<svg viewBox="0 0 24 24" aria-hidden="true">' + svg + "</svg>");
        return b;
      };
      if (this.lyricsEntries(new DOMRect()).length) row.append(icon(
        "Lyrics",
        e.gathering ? "Lyrics (asking every source…)" : "Lyrics: add your own, have the AI write them, or search again",
        '<path d="M4 6h10M4 10h10M4 14h6"/><path d="M18 5v10.5"/><circle cx="16" cy="16" r="2.5"/>',
        (near) => this.openSmallMenu(this.lyricsEntries(near), near)
      ));
      if (this.timingEntries(() => new DOMRect()).length) row.append(icon(
        "Word timing",
        "Word timing: time the words, save or upload the timing, or delete it",
        '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/>',
        (near) => this.openTimingMenu(near)
      ));
      parts.push(row);
      this.menu.replaceChildren(...parts);
      this.menu.classList.add("srcmenu");
      this.menu.classList.toggle("again", again);
      this.placeSourceMenu();
      this.menu.hidden = false;
      const logo = this.credit.querySelector(".srclogo");
      if (logo) {
        logo.classList.add("open");
        logo.setAttribute("aria-expanded", "true");
      }
      listBox.scrollTop = scrolled;
      const focus = this.menu.querySelector('[aria-checked="true"]') || this.menu.querySelector("button:not(:disabled)");
      if (focus) focus.focus({ preventScroll: true });
    }
    /* ---------- timing the words by hand ---------- */
    // Asks the AI to write the words down: with the hint given (null: the one it had before, if any).
    aiWrite(hint, over = false) {
      const e = this.engine, req = e.aiWriteRequest(over);
      if (!req || !this.onAiWrite) return;
      if (over) e.writeOverShown();
      this.onAiWrite({ ...req, hint: hint == null ? req.hint : hint.trim() });
    }
    // Writing the words of a song that has lyrics: a box for words it might get wrong, if any.
    openAiWrite(near) {
      const req = this.engine.aiWriteRequest(true);
      if (!req) return;
      this.textMenu(near, {
        note: "The AI listens to the song as it plays, then writes its words down. Names or made-up words it might get wrong help it, if you like.",
        value: req.hint,
        rows: 3,
        max: 600,
        placeholder: "Names, made-up words (optional)",
        label: "Words for the AI to listen for",
        go: "Write the words",
        onGo: (h) => this.aiWrite(h, true)
      });
    }
    // Writing the words again: a box for words the AI got wrong or missed, given to it as a hint.
    openAiHint(near) {
      const req = this.engine.aiWriteRequest();
      if (!req) return;
      this.textMenu(near, {
        note: "Words the AI got wrong or missed: it listens for them when it writes the song down again.",
        value: req.hint,
        rows: 4,
        max: 600,
        placeholder: "Names, made-up words or whole lines it got wrong",
        label: "Words for the AI to listen for",
        go: "Write again",
        onGo: (h) => this.aiWrite(h)
      });
    }
    // Giving the song's lyrics: a box to paste them in (or change those given before).
    openYourWords(near) {
      const e = this.engine;
      if (!e.canGiveWords()) return;
      const before = e.yourWordsText(), draft = e.yourWordsDraft();
      this.textMenu(near, {
        note: (draft && !before ? "These are the lyrics shown: put right what’s wrong, or paste others. " : "Paste the song’s lyrics, a line of the song per line. ") + "Lines that start with a time, like [01:23.45], show timed. Press Enter inside a line to split it: words already timed keep their times. They stay on this PC and show for this song from then on.",
        value: draft,
        rows: 12,
        max: 2e4,
        wide: true,
        placeholder: "The song’s lyrics",
        label: "The song’s lyrics",
        go: before ? "Save the lyrics" : "Add the lyrics",
        onGo: (text) => {
          if (!text.trim()) {
            if (before) {
              e.deleteYourWords();
              this.toast("Your lyrics for this song are deleted.", 4e3);
            }
            return;
          }
          if (!e.saveYourWords(text)) {
            this.toast("Those lyrics couldn’t be kept: no lines in them.", 4e3);
            return;
          }
          this.toast(this.onAiTime && e.aiCanTime() ? "Lyrics saved on this PC. Right-click a line to time the words with AI." : "Lyrics saved on this PC.", 5e3);
        }
      });
    }
    // Uploading to LRCLIB: the names to check, what goes, and a last word before it's public.
    openUpload(near) {
      const d = this.engine.uploadDraft();
      if (!d || !this.onUpload) return;
      if (this.uploading) {
        this.toast("An upload to LRCLIB is still on its way.", 3e3);
        return;
      }
      this.closeMenu();
      const field = (label, value, max) => {
        const box = document.createElement("input");
        box.className = "lmenu-field";
        box.value = value;
        box.maxLength = max;
        box.spellcheck = false;
        box.setAttribute("aria-label", label);
        const row = el2("label", "lmenu-row");
        row.append(el2("span", "lmenu-label", label), box);
        return { row, box };
      };
      const title = field("Title", d.trackName, 200), artist = field("Artist", d.artistName, 200), album = field("Album", d.albumName, 200);
      const n = d.plain.split("\n").filter((l) => l.trim()).length;
      const len = lengthText(d.duration) || "unknown";
      const withTimes = document.createElement("input");
      withTimes.type = "checkbox";
      withTimes.checked = d.timing !== "none";
      const timesRow = el2("label", "lmenu-check");
      timesRow.append(withTimes, el2("span", "", "Upload the timing too"));
      const how = () => !withTimes.checked ? "not timed" : d.timing === "word" ? "every word timed" : "timed by line";
      const summary = el2("div", "lmenu-note");
      const sum = () => {
        summary.textContent = n + " lines, " + how() + ", " + len + " long.";
      };
      withTimes.addEventListener("change", sum);
      sum();
      const go = this.button("lmenu-item lmenu-go", "Upload to LRCLIB", () => {
        const names = { trackName: title.box.value, artistName: artist.box.value, albumName: album.box.value };
        if (!names.trackName.trim() || !names.artistName.trim()) {
          this.toast("The title and the artist are needed.", 3e3);
          return;
        }
        this.closeMenu();
        this.uploading = true;
        this.onUpload(JSON.stringify(uploadBody(d, names, withTimes.checked)));
        this.toast("Uploading to LRCLIB. It first gives a small puzzle to solve, which can take a minute.", 6e3);
      });
      const enter = (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          go.click();
        }
      };
      [title, artist, album].forEach((f) => f.box.addEventListener("keydown", enter));
      this.menu.replaceChildren(
        el2("div", "lmenu-note", (d.update ? "LRCLIB has lyrics for this song: these go in as a new version, and it keeps the ones before. " : "") + "Everyone who uses LRCLIB will see them, and an upload can’t be taken back. Check the names match the song as it was released."),
        title.row,
        artist.row,
        album.row,
        ...d.timing !== "none" ? [timesRow] : [],
        summary,
        go,
        this.menuEntry("Cancel", () => {
        })
      );
      this.menu.hidden = false;
      const r = this.menu.getBoundingClientRect();
      this.menu.style.left = Math.max(8, Math.min(near.left, innerWidth - r.width - 8)) + "px";
      this.menu.style.top = Math.max(8, Math.min(near.bottom + 6, innerHeight - r.height - 8)) + "px";
      title.box.focus({ preventScroll: true });
    }
    /** The app's answer about an upload. */
    uploaded(ok, wait) {
      this.uploading = false;
      this.toast(ok ? "Uploaded to LRCLIB. Thanks! It’s listed in Settings, under Lyrics." : wait > 0 ? "LRCLIB is busy: try again in " + Math.ceil(wait / 60) + " min." : "The upload to LRCLIB didn’t go through. Nothing was published.", 5e3);
    }
    // Moving every line of the lyrics shown at once, a tenth of a second a press, heard as it plays. Kept for
    // this song and these lyrics only (another source of the song keeps its own timing).
    shifting = null;
    // (its menu is open)
    openShift(near) {
      const e = this.engine;
      if (!e.canShift()) return;
      this.closeMenu();
      const say = (ms3) => ms3 === 0 ? "Not moved" : (Math.abs(ms3) / 1e3).toFixed(1).replace(/\.0$/, "") + " s " + (ms3 > 0 ? "later" : "earlier");
      const now = el2("div", "lshift-now");
      now.setAttribute("aria-live", "polite");
      const from = el2("div", "lmenu-note lshift-from");
      const draw = () => {
        const h = e.handShift();
        now.textContent = say(h.ms);
        from.textContent = h.site ? "As telnes.de has it for these lyrics." : "";
        from.hidden = !h.site;
        reset.disabled = h.site || h.ms === 0;
      };
      const by = (d) => {
        e.setHandShift(e.handShift().ms + d);
        draw();
      };
      let timer = 0, held = false;
      const stop = () => {
        if (timer) clearTimeout(timer);
        timer = 0;
      };
      const step = (label, d) => {
        const b = this.button("lmenu-item lshift-btn", label, () => {
          if (held) held = false;
          else by(d);
        });
        const again = () => {
          held = true;
          by(d);
          timer = setTimeout(again, SHIFT_REPEAT_MS);
        };
        b.title = "Hold to keep going";
        b.addEventListener("pointerdown", (ev) => {
          stop();
          held = false;
          if (ev.button === 0) timer = setTimeout(again, SHIFT_HOLD_MS);
        });
        for (const end of ["pointerup", "pointerleave", "pointercancel"]) b.addEventListener(end, stop);
        return b;
      };
      const earlier = step("Earlier", -100), later = step("Later", 100);
      const reset = this.button("lmenu-item", "Reset", () => {
        e.setHandShift(null);
        draw();
      });
      const done = this.button("lmenu-item lmenu-go", "Done", () => this.closeMenu());
      const row = el2("div", "lshift-row");
      row.append(earlier, now, later);
      row.addEventListener("keydown", (ev) => {
        if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") {
          ev.preventDefault();
          ev.stopPropagation();
          by(ev.key === "ArrowLeft" ? -100 : 100);
        }
      });
      this.menu.replaceChildren(
        el2("div", "lmenu-note", "Moves every line of these lyrics. Kept for this song and these lyrics only."),
        row,
        from,
        reset,
        done
      );
      draw();
      this.shifting = { song: e.key, draw, stop };
      this.menu.hidden = false;
      const r = this.menu.getBoundingClientRect();
      this.menu.style.left = Math.max(8, Math.min(near.left, innerWidth - r.width - 8)) + "px";
      this.menu.style.top = Math.max(8, Math.min(near.bottom + 6, innerHeight - r.height - 8)) + "px";
      later.focus({ preventScroll: true });
    }
    // A box to type in, in the small menu, with a button that takes what's in it.
    textMenu(near, o) {
      const single = o.rows === 1;
      this.closeMenu();
      const box = document.createElement("textarea");
      box.className = "lmenu-hint" + (o.wide ? " wide" : "");
      box.rows = o.rows;
      box.maxLength = o.max;
      box.value = o.value;
      box.placeholder = o.placeholder;
      box.spellcheck = false;
      box.setAttribute("aria-label", o.label);
      const go = this.button("lmenu-item lmenu-go", o.go, () => {
        const t = box.value;
        this.closeMenu();
        o.onGo(t);
      });
      box.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" && (single || ev.ctrlKey || ev.metaKey)) {
          ev.preventDefault();
          go.click();
        }
      });
      this.menu.replaceChildren(el2("div", "lmenu-note", o.note), box, go, this.menuEntry("Cancel", () => {
      }));
      this.menu.hidden = false;
      const r = this.menu.getBoundingClientRect();
      this.menu.style.left = Math.max(8, Math.min(near.left, innerWidth - r.width - 8)) + "px";
      this.menu.style.top = Math.max(8, Math.min(near.bottom + 6, innerHeight - r.height - 8)) + "px";
      box.focus({ preventScroll: true });
    }
    // What can be done with the timing of the lyrics shown (near: where a window that asks first opens).
    // (item: the line right-clicked, where timing by hand starts.)
    timingEntries(near, item) {
      const e = this.engine, mine = !!e.model.mine, yours = e.yourWordsShown(), byAi = mine && e.ownTimingMade(e.key) === "ai";
      const again = mine || !!(yours && yours.timed), local = e.localSync();
      return [
        local && !local.checked ? this.menuEntry("The timing is right", () => {
          e.checkLocalSync(true);
          this.toast("Timing checked: telnes-sync", 2500);
        }) : null,
        this.onAiTime && e.aiCanTime() ? this.menuEntry(again ? "Time the words with AI again" : "Time the words with AI", () => this.aiTime()) : null,
        e.canTimeWords() ? this.menuEntry(mine ? "Time the words again yourself" : "Time the words yourself", () => this.startTiming(item)) : null,
        mine && this.onSaveTiming ? this.menuEntry("Save timing file…", () => this.exportTiming()) : null,
        e.canShift() ? this.menuEntry("Shift the whole timing…", () => this.openShift(near())) : null,
        this.onUpload && e.uploadDraft() ? this.menuEntry("Upload to LRCLIB…", () => this.openUpload(near())) : null,
        this.onTelnesDe && e.telnesDeDraft() ? this.menuEntry("Send to telnes.de", () => {
          const d = e.telnesDeDraft();
          if (d && this.onTelnesDe) this.onTelnesDe(d);
        }) : null,
        mine ? this.menuEntry(byAi ? "Delete the AI’s timing" : "Delete your timing", () => this.deleteTiming(byAi, () => e.deleteOwnTiming())) : null,
        this.onLinkLrclib && e.canLinkLrclib() ? this.menuEntry("Link to an LRCLIB entry…", () => this.onLinkLrclib()) : null,
        yours && yours.timed ? this.menuEntry("Delete the AI’s timing", () => this.deleteTiming(true, () => e.deleteYourTiming())) : null,
        local && local.checked ? this.menuEntry("Mark the timing as not checked", () => e.checkLocalSync(false)) : null,
        this.onReview && e.shownSource() ? this.menuEntry(e.review() ? "Your check…" : "Check these lyrics…", () => this.onReview()) : null
      ].filter((b) => !!b);
    }
    // Who sings these lines: a speaker the lyrics name (or set before), someone else, no one in particular
    // (the middle), or as the lyrics say. Kept for this song; the first speaker goes on the left, the others
    // on the right.
    openSpeakerMenu(lines, near) {
      const e = this.engine, its = lines.map((i) => e.model.items[i]).filter((it) => it && !it.gap && it.text);
      if (!its.length) return;
      this.closeMenu();
      const had = e.placesSet(lines), all = (place) => had.every((p) => p === place);
      const rights = new Set(e.placesSet(e.model.items.map((_, k) => k)).filter((p) => !!p && /^v[2-9]$/.test(p)));
      const more = [3, 4].filter((n) => rights.has("v" + n));
      const nextRight = [3, 4].find((n) => !rights.has("v" + n));
      const where = (p) => p === "v1" ? "on the left" : p === "v1000" ? "in the middle" : p === "v2" ? "on the right" : "on the right, as singer " + p.slice(1);
      const set = (place) => {
        this.stopChoosing();
        if (!e.setSpeaker(lines, place)) return;
        const them = its.length === 1 ? "That line" : "Those lines";
        this.toast(place == null ? "Where the lyrics put them." : them + " now show " + where(place) + ".", 3e3);
      };
      const pick4 = (label, on, run) => {
        const b = this.button("lmenu-item lmenu-choice", "", () => {
          this.closeMenu();
          run();
        });
        b.setAttribute("role", "menuitemradio");
        b.setAttribute("aria-checked", String(on));
        b.append(el2("span", "lmenu-tick"), el2("span", "lmenu-src", label));
        return b;
      };
      const brLines = lines.filter((i) => {
        const it = e.model.items[i], ws = it && (it.words || it.est);
        return !!ws && ws.some((w) => w.bg || w.bgTimed) && ws.some((w) => !w.bg && !w.bgTimed && w.text.trim());
      });
      const bHad = e.bracketSides(brLines), bAll = (s) => bHad.every((x) => x === s);
      const setB = (side) => {
        this.stopChoosing();
        if (!e.setBracketSide(brLines, side)) return;
        this.toast(side == null ? "Words in brackets show under the line." : "Words in brackets show under the line, on the " + side + ".", 3e3);
      };
      const brackets = brLines.length ? [
        this.sep(),
        el2("div", "lmenu-note", "Words in brackets"),
        pick4("Under the line", bAll(void 0), () => setB(null)),
        pick4("Under, on the left", bAll("left"), () => setB("left")),
        pick4("Under, on the right", bAll("right"), () => setB("right"))
      ] : [];
      const lastText = e.model.items.reduce((a, it, k) => !it.gap && it.text ? k : a, -1);
      const musicAt = lines.length !== 1 || !e.model.items[lines[0]] || e.model.items[lines[0]].gap ? null : lines[0] === lastText ? "end" : lines[0];
      const music = musicAt == null ? [] : [
        this.sep(),
        (() => {
          const on = e.musicPartSet(musicAt);
          const b = this.button("lmenu-item lmenu-choice", "", () => {
            this.closeMenu();
            if (e.setMusicPart(musicAt, !on)) this.toast(on ? "The music part is gone." : "A music part is added.", 2500);
          });
          b.setAttribute("role", "menuitemcheckbox");
          b.setAttribute("aria-checked", String(on));
          b.append(el2("span", "lmenu-tick"), el2("span", "lmenu-src", musicAt === "end" ? "Music part at the end of the song" : "Music part after this line"));
          return b;
        })()
      ];
      this.menu.replaceChildren(
        el2("div", "lmenu-note", its.length === 1 ? "Where does this line go?" : "Where do these " + its.length + " lines go?"),
        pick4("Left", all("v1"), () => set("v1")),
        pick4("Right", all("v2"), () => set("v2")),
        ...more.map((n) => pick4("Right, singer " + n, all("v" + n), () => set("v" + n))),
        pick4("Middle", all("v1000"), () => set("v1000")),
        this.sep(),
        ...nextRight != null ? [this.menuEntry("Right, another singer", () => set("v" + nextRight))] : [],
        this.menuEntry("As the lyrics say", () => set(null)),
        ...brackets,
        ...music,
        this.sep(),
        this.menuEntry("Cancel", () => {
        })
      );
      this.menu.hidden = false;
      const r = this.menu.getBoundingClientRect();
      this.menu.style.left = Math.max(8, Math.min(near.left, innerWidth - r.width - 8)) + "px";
      this.menu.style.top = Math.max(8, Math.min(near.top - r.height - 6, innerHeight - r.height - 8)) + "px";
      const focus = this.menu.querySelector('[aria-checked="true"]') || this.menu.querySelector("button");
      focus.focus({ preventScroll: true });
    }
    /** The word timing menu, by a place on the page (also opened from the t-sync label by the cover). */
    // What a song with no lyrics offers, for the lyrics shown: the person's own, the AI writing them, and
    // asking every source again (forgetting what was saved: for lyrics added or fixed since).
    lyricsEntries(near) {
      const e = this.engine, yours = e.yourWordsText();
      const written = !!(e.model.kind !== "none" && e.aiWriteRequest() && !e.showsSourceLyrics());
      return [
        e.canGiveWords() ? this.menuEntry(yours ? "Change your lyrics…" : e.showsSourceLyrics() ? "Add the lyrics yourself…" : "Correct the lyrics…", () => this.openYourWords(near)) : null,
        e.canGiveWords() && yours ? this.menuEntry("Delete your lyrics", () => e.deleteYourWords()) : null,
        e.canJoin() ? this.menuEntry(e.joinedKept() ? "Change the combined lyrics…" : "Combine two sources…", () => this.openJoin()) : null,
        e.joinedKept() ? this.menuEntry("Delete the combined lyrics", () => {
          e.deleteJoined();
          this.toast("The combined lyrics are deleted.", 2500);
        }) : null,
        this.onAiWrite && e.aiWriteRequest(true) ? this.menuEntry(written ? "Write the words again with AI…" : "Write the words with AI…", () => written ? this.openAiHint(near) : this.openAiWrite(near)) : null,
        e.canSearchAgain() ? this.menuEntry("Search again on every source", () => {
          e.searchAgain();
          this.reopenFor = e.key;
        }) : null
      ].filter((b) => !!b);
    }
    // Combining two sources' lyrics (see joinmenu.ts), in the lyrics menu's place.
    openJoin() {
      this.closeMenu();
      this.menu.classList.add("joinmenu");
      if (!drawJoinMenu({ engine: this.engine, menu: this.menu, icon: (name, cls) => this.sourceIcon(name, "", cls), close: () => this.closeMenu(), toast: (msg, ms3) => this.toast(msg, ms3) })) {
        this.closeMenu();
        return;
      }
      this.placeSourceMenu();
    }
    openTimingMenu(near) {
      this.openSmallMenu(this.timingEntries(() => near), near);
    }
    // A short menu just above a button (by its right edge), with Cancel.
    openSmallMenu(entries, near) {
      if (!entries.length) return;
      this.closeMenu();
      this.menu.replaceChildren(...entries, this.sep(), this.menuEntry("Cancel", () => {
      }));
      this.menu.hidden = false;
      const r = this.menu.getBoundingClientRect();
      this.menu.style.left = Math.max(8, Math.min(near.right - r.width, innerWidth - r.width - 8)) + "px";
      this.menu.style.top = Math.max(8, Math.min(near.top - r.height - 6, innerHeight - r.height - 8)) + "px";
      this.menu.firstElementChild.focus({ preventScroll: true });
    }
    // Deletes the timing made here; the AI's: it stops timing the song if it still is (its answer would
    // bring the timing back), and doesn't time it again by itself.
    deleteTiming(byAi, run) {
      const key = this.engine.key;
      run();
      if (byAi && this.onAiForget) this.onAiForget(key);
      this.toast(byAi ? "The AI’s timing is deleted, with what it heard of the song. It won’t time this song again unless you ask it." : "Your timing is deleted.", byAi ? 6e3 : 3e3);
    }
    aiTime() {
      const req = this.engine.aiRequest();
      if (!req || !this.onAiTime) return;
      this.onAiTime(req);
    }
    // Marking lines the AI timed wrong: a mode like choosing lines, with its own bar at the bottom. Click
    // lines to pick them, then say what's wrong with them; pick other lines for something else. Each line
    // keeps its own marks (shown above it) while the lyrics scroll and other things are clicked; then the AI
    // times the song again, the marked lines differently. A note goes with the lines picked (with none, the
    // whole song): Gemini reads the notes first, for what to time again and who sings which lines.
    startMarking(lines) {
      const e = this.engine;
      if (!this.onAiTime || !e.canMarkWrong()) return;
      const of = e.aiLinesOfItems();
      this.closeMenu();
      this.stopChoosing();
      this.choosing = true;
      this.marking = { key: e.key, count: this.nodes.length, of, marks: /* @__PURE__ */ new Map(), notes: /* @__PURE__ */ new Map(), song: "", sel: /* @__PURE__ */ new Set(), fresh: false };
      this.startFree(true);
      this.root.classList.add("choosing", "marking");
      this.marker.hidden = false;
      const ok = lines.filter((i) => of[i] != null);
      if (lines.length && !ok.length) this.toast(CANT_MARK, 4e3);
      ok.forEach((i) => this.marking.sel.add(i));
      this.drawMarks();
    }
    // After the lyrics are drawn again (the same song, the same lines), marking goes on where it was.
    resumeMarking(m) {
      const e = this.engine;
      if (this.choosing || e.key !== m.key || this.nodes.length !== m.count || !this.onAiTime || !e.canMarkWrong()) return;
      this.choosing = true;
      this.marking = m;
      this.startFree(true);
      this.root.classList.add("choosing", "marking");
      this.marker.hidden = false;
      this.drawMarks();
    }
    toggleMarkLine(i) {
      const m = this.marking;
      if (!m || !this.lineText(i).trim()) return;
      if (m.of[i] == null) {
        this.toast(CANT_MARK, 3e3);
        return;
      }
      if (m.fresh && !m.sel.has(i)) {
        m.sel.clear();
        m.fresh = false;
      }
      if (m.sel.has(i)) m.sel.delete(i);
      else m.sel.add(i);
      this.drawMarks();
    }
    toggleMark(fix) {
      const m = this.marking;
      if (!m || !m.sel.size) return;
      const all = [...m.sel].every((i) => m.marks.get(i)?.has(fix));
      for (const i of m.sel) {
        const s = m.marks.get(i) || /* @__PURE__ */ new Set();
        if (all) s.delete(fix);
        else {
          s.add(fix);
          if (fix === "early") s.delete("late");
          if (fix === "late") s.delete("early");
        }
        if (s.size) m.marks.set(i, s);
        else m.marks.delete(i);
      }
      m.fresh = true;
      this.drawMarks();
    }
    // A note typed: it goes with the lines picked (and the next line clicked starts a new pick), or with
    // none picked, the whole song.
    noteTyped() {
      const m = this.marking;
      if (!m) return;
      const v = this.markNote.value;
      if (m.sel.size) {
        for (const i of m.sel) {
          if (v.trim()) m.notes.set(i, v);
          else m.notes.delete(i);
        }
        m.fresh = true;
      } else m.song = v;
      this.drawMarks();
    }
    // The lines picked and marked, and the bar.
    drawMarks() {
      const m = this.marking;
      if (!m) return;
      this.nodes.forEach((n2, i) => {
        n2.classList.toggle("chosen", m.sel.has(i));
        const s = m.marks.get(i), note = m.notes.has(i);
        n2.classList.toggle("marked", !!s || note);
        if (s || note) n2.dataset.marks = tr("Marked:") + " " + [...FIX_LABELS.filter(([id]) => s && s.has(id)).map(([, , short]) => short), ...note ? ["note"] : []].map(tr).join(", ");
        else delete n2.dataset.marks;
      });
      const n = m.sel.size, marked = (/* @__PURE__ */ new Set([...m.marks.keys(), ...m.notes.keys()])).size;
      const notes = [...m.sel].map((i) => m.notes.get(i) || "");
      const shown = n ? notes.every((x) => x === notes[0]) ? notes[0] : "" : m.song;
      if (this.markNote.value !== shown) this.markNote.value = shown;
      this.markNote.placeholder = n ? n === 1 ? "A note about this line" : "A note about these lines" : "A note about the whole song";
      this.markCount.textContent = n ? n === 1 ? "1 line picked: what’s wrong with it?" : `${n} lines picked: what’s wrong with them?` : marked ? marked === 1 ? "1 line marked. Pick more, or time again." : `${marked} lines marked. Pick more, or time again.` : "Click the lines that are timed wrong.";
      this.markChips.forEach((b) => {
        const fix = b.dataset.fix;
        b.disabled = !n;
        b.setAttribute("aria-pressed", String(!!n && [...m.sel].every((i) => m.marks.get(i)?.has(fix))));
      });
      this.markGo.disabled = !marked && !m.song.trim();
    }
    async timeMarked() {
      const m = this.marking, e = this.engine;
      if (!m || !this.onAiTime) return;
      const marks = [...m.marks].sort((a, b) => a[0] - b[0]).map(([item, s]) => ({ item, fix: [...s] }));
      const byText = /* @__PURE__ */ new Map();
      for (const [i, t] of [...m.notes].sort((a, b) => a[0] - b[0])) {
        const k = t.trim();
        if (k) byText.set(k, [...byText.get(k) || [], i]);
      }
      const notes = [...byText].map(([text, items]) => ({ items, text }));
      if (m.song.trim()) notes.push({ items: [], text: m.song.trim() });
      if (!marks.length && !notes.length) return;
      const noteText = notes.map((x) => x.text).join(" | ").slice(0, 1e3);
      this.stopChoosing();
      const time = (fixes) => {
        const req = e.aiRequest(fixes);
        if (req && this.onAiTime) this.onAiTime({ ...req, fixes, ...noteText ? { note: noteText } : {} });
        if (!req && fixes.length) this.toast("The AI couldn’t be asked to time these lines again. To fix them yourself, right-click a line and choose “Adjust the timing…”.", 8e3);
        return !!req;
      };
      if (!notes.length) {
        time(marks);
        return;
      }
      if (!e.gemini.enabled) {
        if (marks.length) {
          time(marks);
          this.toast("Timing again with your marks. Your notes weren’t read: that needs an AI key (in Settings).", 6e3);
        } else this.toast("Your notes need an AI key to be read (in Settings).", 5e3);
        return;
      }
      const key = e.key;
      this.toast("Reading your notes…", 6e4);
      const out = await e.readTimingNotes(marks, notes);
      if (e.key !== key) return;
      if ("problem" in out) {
        if (marks.length) {
          time(marks);
          this.toast(`Your notes couldn’t be read (${out.problem}). Timing again with your marks only.`, 6e3);
        } else this.toast(`Your notes couldn’t be read: ${out.problem}.`, 5e3);
        return;
      }
      const timed2 = out.fixes.length ? time(out.fixes) : false;
      if (out.speakers.length) {
        const named = [...new Set(out.speakers.map((s) => norm(s.name)).filter(Boolean))];
        e.setSpeakers(out.speakers.map((s) => ({ items: s.items, name: norm(s.name) ? "v" + Math.min(4, named.indexOf(norm(s.name)) + 1) : "v1000" })));
      }
      const said = out.summary ? "Understood: " + out.summary : "Understood.";
      const at = out.unread.map((i) => e.model.items[i]).filter(Boolean).map((it) => Math.floor(it.t / 60) + ":" + String(Math.floor(it.t % 60)).padStart(2, "0"));
      const left = at.length ? ` Your notes on the line${at.length > 1 ? "s" : ""} at ${at.slice(0, 6).join(", ")}${at.length > 6 ? "…" : ""} asked for something the AI can’t do (it can only move lines or words, or slow them down): fix ${at.length > 1 ? "those" : "that"} with “Adjust the timing…”.` : "";
      this.toast(said + (timed2 ? " Timing again…" : out.speakers.length ? "" : " Nothing to change.") + left, left ? 12e3 : 7e3);
    }
    // The keys for fine-tuning are the two right of P, wherever they are: [ and ] on an English keyboard,
    // Ü and + on a German one (which has no keys of their own for brackets). Their names are shown as this
    // keyboard has them.
    useLayoutLabels() {
      const show = (l, r) => {
        if (l === "[" && r === "]") return;
        const swap = (t) => t.replace("[", l).replace("]", r);
        this.timingKeys.querySelectorAll("kbd").forEach((k) => {
          if (/[[\]]/.test(k.textContent || "")) k.textContent = swap(k.textContent || "");
        });
        this.timingNudges.forEach((b) => {
          b.title = swap(b.title);
        });
      };
      const kb = navigator.keyboard;
      const guess = () => {
        if (/^de(-|$)/i.test(navigator.language || "")) show("Ü", "+");
      };
      if (!kb || !kb.getLayoutMap) {
        guess();
        return;
      }
      kb.getLayoutMap().then((map) => {
        const l = map.get("BracketLeft"), r = map.get("BracketRight");
        if (l && r) show(l.toUpperCase(), r.toUpperCase());
        else guess();
      }).catch(guess);
    }
    /* ---------- adjusting a line's word timing by hand ---------- */
    startAdjust(item) {
      const e = this.engine, lt = e.lineTiming(item);
      if (!lt) return;
      this.closeMenu();
      this.stopChoosing();
      const first = lt.t.findIndex((x) => x != null);
      this.adjusting = { key: e.key, item, sel: first, after: this.adjAfter.checked, t0: lt.t.slice(), end0: lt.end.slice() };
      this.adjuster.hidden = false;
      this.root.classList.add("adjusting");
      this.drawAdjust();
      this.adjWords.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
    }
    stopAdjust(said) {
      const a = this.adjusting;
      if (!a) return;
      this.adjusting = null;
      this.adjuster.hidden = true;
      this.root.classList.remove("adjusting");
      this.nodes.forEach((n) => n.classList.remove("adjusted"));
      const lt = this.engine.key === a.key ? this.engine.lineTiming(a.item) : null;
      if (said && lt && lt.t.some((t, j) => t !== a.t0[j] || lt.end[j] !== a.end0[j])) this.toast("The new timing is kept.", 2500);
    }
    // The words of the line, the one picked pressed, each with when it starts.
    drawAdjust() {
      const a = this.adjusting, e = this.engine;
      const lt = a && e.key === a.key ? e.lineTiming(a.item) : null;
      if (!a || !lt) {
        this.stopAdjust(false);
        return;
      }
      this.nodes.forEach((n, i) => n.classList.toggle("adjusted", i === a.item));
      const btns = lt.words.map((w2, j) => {
        const t = lt.t[j], on = j === a.sel || a.after && a.sel >= 0 && j > a.sel && t != null;
        const b = this.button("lmark-chip ladj-word", "", () => {
          a.sel = j;
          this.drawAdjust();
        });
        b.append(el2("span", "ladj-w", e.shown(w2.trim())), el2("span", "ladj-t", t == null ? "–" : t.toFixed(2)));
        b.disabled = t == null;
        b.setAttribute("aria-pressed", String(j === a.sel));
        if (on && j !== a.sel) b.classList.add("ladj-with");
        return b;
      });
      const had = this.adjuster.contains(document.activeElement) && document.activeElement.classList.contains("ladj-word");
      this.adjWords.replaceChildren(...btns);
      if (had) this.adjWords.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
      const w = a.sel >= 0 ? lt.words[a.sel].trim() : "";
      this.adjText.textContent = w ? "“" + e.shown(w) + "”" + (a.after ? " and the words after it: " : ": ") + "move it earlier or later." : "Click a word, then move it earlier or later.";
      this.adjEarlier.disabled = this.adjLater.disabled = a.sel < 0;
      this.adjUndo.disabled = lt.t.every((t, j) => t === a.t0[j] && lt.end[j] === a.end0[j]);
    }
    // Moves the word picked (and the words after it, if so) by d seconds: never before the word before
    // it, and alone, never past the next one. The word before ends by then.
    nudge(d) {
      const a = this.adjusting, e = this.engine;
      const lt = a && e.key === a.key ? e.lineTiming(a.item) : null;
      if (!a || !lt || a.sel < 0 || lt.t[a.sel] == null) return;
      const t = lt.t.slice(), end = lt.end.slice(), j = a.sel, n = t.length;
      let p = j - 1;
      while (p >= 0 && t[p] == null) p--;
      let q4 = j + 1;
      while (q4 < n && t[q4] == null) q4++;
      const to = a.after ? n - 1 : j;
      let by = d;
      if (p >= 0 && t[j] + by < t[p] + MIN_ADJUSTED) by = t[p] + MIN_ADJUSTED - t[j];
      if (t[j] + by < 0) by = -t[j];
      if (!a.after && q4 < n && t[j] + by > t[q4] - MIN_ADJUSTED) by = t[q4] - MIN_ADJUSTED - t[j];
      by = Math.round(by * 100) / 100;
      if (Math.abs(by) < 0.01) {
        this.toast(d < 0 ? "It can’t start before the word before it." : "It can’t start after the next word.", 2500);
        return;
      }
      for (let k = j; k <= to; k++) {
        if (t[k] != null) t[k] = Math.round((t[k] + by) * 100) / 100;
        if (end[k] != null) end[k] = Math.round((end[k] + by) * 100) / 100;
      }
      if (p >= 0 && end[p] != null && end[p] > t[j]) end[p] = end[p] - t[p] > 0.05 && t[j] > t[p] ? t[j] : null;
      if (!a.after && q4 < n && end[j] != null && end[j] > t[q4]) end[j] = t[q4];
      if (!e.setLineTiming(a.item, t, end)) {
        this.toast("That timing couldn’t be kept.", 2500);
        return;
      }
      this.drawAdjust();
    }
    undoAdjust() {
      const a = this.adjusting;
      if (!a || this.engine.key !== a.key) return;
      if (this.engine.setLineTiming(a.item, a.t0, a.end0)) {
        this.toast("The line is back as it was.", 2500);
        this.drawAdjust();
      }
    }
    // Plays the line from a moment before it.
    playAdjusted() {
      const a = this.adjusting, lt = a ? this.engine.lineTiming(a.item) : null;
      const first = lt ? lt.t.find((x) => x != null) : null;
      if (first == null) return;
      this.seekTo(Math.max(0, first - 1.5));
      if (this.onPlaying) this.onPlaying(true);
    }
    // "Timed wrong…" on lines chosen: they become the lines picked for marking.
    markChosen() {
      this.startMarking([...this.chosen].sort((a, b) => a - b));
    }
    async startTiming(item) {
      await this.engine.fetchTimedUpload();
      if (!this.engine.startTiming()) {
        this.toast("LRCLIB's lyrics for this song couldn't be loaded, so they can't be timed now. Try again.", 5e3);
        return;
      }
      const q4 = item != null ? this.engine.timingLineOf(item) : null;
      if (q4 != null) this.pickedLine(q4);
      this.toast(q4 != null ? "Click a word to mark where it starts and ends" : "Pick a line, then click a word to mark where it starts and ends", 5e3);
    }
    seekTo(t) {
      const d = this.engine.media.duration;
      if (this.onSeek) this.onSeek(Math.max(0, d > 0 ? Math.min(t, d - 0.05) : t));
    }
    pickedLine(i) {
      const to = this.engine.pickLine(i);
      if (to != null) this.seekTo(to);
    }
    pickedWord(i, j) {
      const to = this.engine.pickWord(i, j);
      if (to != null) this.seekTo(to);
    }
    markTiming(which) {
      const p = which === "start" ? this.engine.markStart() : this.engine.markEnd();
      const n = p ? "" : this.engine.takeTimingNote();
      if (p || n) this.toast(p || n, 7e3);
    }
    // Moves the picked word's start or end by the step, then plays that bit: from the new start, or up to
    // the new end, so the change is heard at once.
    nudgeTiming(which, dir) {
      const p = this.engine.nudgeWord(which, dir * this.timingStep);
      const n = p ? "" : this.engine.takeTimingNote();
      if (p || n) {
        this.toast(p || n, 7e3);
        if (p) return;
      }
      const s = this.engine.timing;
      if (!s || s.word < 0) return;
      const st = s.starts[s.line][s.word], en = s.ends[s.line][s.word];
      if (which === "start" && st != null) this.playBit(st, 0.8);
      else if (which === "end" && en != null) this.playBit(Math.max(st ?? 0, en - 0.8), en - Math.max(st ?? 0, en - 0.8));
    }
    playBit(from, seconds2) {
      this.seekTo(from);
      this.previewUntil = from + seconds2;
      this.previewLand = null;
      this.previewSeen = false;
      this.previewFrom = performance.now() + 300;
      if (this.onPlaying) this.onPlaying(true);
    }
    saveTiming() {
      if (this.engine.saveTiming()) this.toast("Timing saved. It shows for this song from now on.");
    }
    // Close (or Esc): with marks not saved yet, a second press within a few seconds throws them away.
    cancelTiming() {
      const s = this.engine.timing;
      if (s && s.changed && performance.now() - this.timingCloseAt > 3e3) {
        this.timingCloseAt = performance.now();
        this.toast("Not saved yet. Press Close again to throw away what you marked.");
        return;
      }
      this.previewUntil = 0;
      this.engine.stopTiming();
    }
    exportTiming() {
      const f = this.engine.ownTimingFile();
      if (f && this.onSaveTiming) this.onSaveTiming(f.name, f.text);
    }
    /** The keys while timing; the host passes them on too when its own window has the focus. True: used. */
    timingKey(ev) {
      if (!this.engine.timing || !this.menu.hidden || ev.ctrlKey || ev.metaKey || ev.altKey) return false;
      const pos = this.engine.position();
      if (ev.key === "ArrowLeft") {
        this.previewUntil = 0;
        this.seekTo(pos - (ev.shiftKey ? 30 : 5));
        return true;
      }
      if (ev.key === "ArrowRight") {
        if (ev.shiftKey) {
          this.previewUntil = 0;
          this.seekTo(pos + 5);
        } else if (!ev.repeat) this.playFor(5);
        return true;
      }
      if (ev.code === "Comma" || ev.code === "Period") {
        const step = ev.shiftKey ? 0.1 : 0.5;
        if (ev.code === "Period") {
          this.playFor(step, pos + step);
          return true;
        }
        this.previewUntil = 0;
        if (this.onPlaying) this.onPlaying(false);
        this.seekTo(pos - step);
        return true;
      }
      if (ev.key === "Escape") {
        if (!ev.repeat) this.cancelTiming();
        return true;
      }
      if (ev.code === "BracketLeft" || ev.code === "BracketRight") {
        this.nudgeTiming(ev.shiftKey ? "end" : "start", ev.code === "BracketLeft" ? -1 : 1);
        return true;
      }
      if (ev.code === "KeyS" && !ev.shiftKey) {
        if (!ev.repeat) this.markTiming("start");
        return true;
      }
      if (ev.code === "KeyE" && !ev.shiftKey) {
        if (!ev.repeat) this.markTiming("end");
        return true;
      }
      if (ev.key === "ArrowUp" || ev.key === "ArrowDown") {
        if (this.engine.stepWord(ev.key === "ArrowUp" ? -1 : 1)) {
          const s = this.engine.timing, st = s.starts[s.line][s.word];
          if (st != null) this.seekTo(Math.max(0, st - 0.5));
        }
        return true;
      }
      return false;
    }
    // →: plays from here for a few seconds, then pauses (and with .: lands exactly where the step ends,
    // as the pause comes a moment late). Pausing (or moving) meanwhile ends that.
    previewSeen = false;
    previewLand = null;
    playFor(seconds2, landAt = null) {
      this.previewUntil = this.engine.position() + seconds2;
      this.previewLand = landAt;
      this.previewSeen = false;
      if (this.onPlaying) this.onPlaying(true);
      this.tickTiming();
    }
    tickTiming() {
      const pos = this.engine.position(), playing = this.engine.clock.playing;
      if (this.previewUntil) {
        if (playing) this.previewSeen = true;
        else if (this.previewSeen) this.previewUntil = 0;
        if (playing && pos >= this.previewUntil && performance.now() >= this.previewFrom) {
          this.previewUntil = 0;
          if (this.onPlaying) this.onPlaying(false);
          if (this.previewLand != null) this.seekTo(this.previewLand);
        }
      }
      this.timingPos.textContent = clockText(pos);
      this.timingPos.classList.toggle("playing", playing);
    }
    // The song's lines; the picked one stands out, with its picked word's Start and End under that word.
    showTiming() {
      const s = this.engine.timing;
      this.root.classList.toggle("timing", !!s);
      this.timingBox.hidden = !s;
      if (!s) {
        this.timingFor = null;
        this.timingLines.textContent = "";
        this.timingCentered = -1;
        this.previewUntil = 0;
        if (this.timingTicker) {
          clearInterval(this.timingTicker);
          this.timingTicker = 0;
        }
        return;
      }
      this.closeMenu();
      if (!this.timingTicker) this.timingTicker = window.setInterval(() => this.tickTiming(), 20);
      if (this.timingFor !== s) {
        this.timingFor = s;
        this.timingRows = [];
        this.timingWords = [];
        this.timingLines.replaceChildren(...s.lines.map((_, i) => {
          const row = el2("div", "tl");
          row.addEventListener("click", () => this.pickedLine(i));
          const t = s.lineTimes[i];
          row.appendChild(el2("span", "tl-time", t != null ? clockText(t, false) : ""));
          const words4 = el2("span", "tl-words");
          this.timingWords.push(s.words[i].map((w, j) => {
            const b = el2("button", "tw", this.engine.shown(w).trim());
            b.type = "button";
            b.addEventListener("click", (ev) => {
              ev.stopPropagation();
              this.pickedWord(i, j);
            });
            words4.appendChild(b);
            return b;
          }));
          row.appendChild(words4);
          this.timingRows.push(row);
          return row;
        }));
        this.timingCentered = -1;
      }
      s.lines.forEach((_, i) => {
        this.timingRows[i].classList.toggle("cur", i === s.line);
        this.timingRows[i].classList.toggle("timed", s.starts[i].some((t) => t != null));
        this.timingWords[i].forEach((b, j) => {
          const picked = i === s.line && j === s.word;
          b.classList.toggle("set", s.starts[i][j] != null);
          b.classList.toggle("ended", s.ends[i][j] != null);
          b.classList.toggle("picked", picked);
          b.setAttribute("aria-pressed", String(picked));
        });
      });
      const { done, total } = this.engine.timingProgress();
      this.timingCount.textContent = `${done} of ${total} words timed`;
      this.timingSave.disabled = !this.engine.canSaveTiming();
      this.timingHint.textContent = s.line < 0 ? "Pick a line to time" : s.word < 0 ? "Click a word in it" : "Find where the word starts and press Start, then where it ends and press End. − and + fine-tune them";
      this.placeTimingPop();
      this.tickTiming();
      if (s.line >= 0 && s.line !== this.timingCentered) {
        this.timingCentered = s.line;
        const box = this.timingLines, at = box.getBoundingClientRect(), row = this.timingRows[s.line].getBoundingClientRect();
        box.scrollTo({ top: box.scrollTop + row.top - at.top - (box.clientHeight - row.height) / 2, behavior: this.calm.matches ? "auto" : "smooth" });
      }
    }
    placeTimingPop() {
      const s = this.engine.timing, pop = this.timingPop;
      const w = s && s.line >= 0 && s.word >= 0 ? this.timingWords[s.line][s.word] : null;
      if (!s || !w) {
        pop.remove();
        return;
      }
      const st = s.starts[s.line][s.word], en = s.ends[s.line][s.word];
      this.timingStart.textContent = st != null ? "Start " + clockText(st) : "Start";
      this.timingEnd.textContent = en != null ? "End " + clockText(en) : "End";
      const marked = s.marked[s.line][s.word];
      this.timingStart.classList.toggle("next", st == null || !marked);
      this.timingEnd.classList.toggle("next", st != null && marked && en == null);
      this.timingEnd.disabled = st == null;
      for (const b of this.timingNudges) b.disabled = st == null;
      for (const b of this.timingStepBtns) {
        const on = Number(b.dataset.step) === this.timingStep;
        b.classList.toggle("on", on);
        b.setAttribute("aria-pressed", String(on));
      }
      if (pop.parentNode !== this.timingLines) this.timingLines.appendChild(pop);
      const box = this.timingLines.getBoundingClientRect(), r = w.getBoundingClientRect();
      const half = pop.offsetWidth / 2, x = r.left + r.width / 2 - box.left;
      pop.style.left = Math.max(half + 8, Math.min(box.width - half - 8, x)) + "px";
      pop.style.top = r.bottom - box.top + this.timingLines.scrollTop + 8 + "px";
    }
    // Lyrics timed for a longer version: their lines run past this song's end. The first line that
    // can't come any more gets a small "Lyrics from a longer version" label, and from there on the
    // lines are quieter, so the end of the song doesn't look like the lyrics broke off.
    markLonger() {
      const e = this.engine, on = e.longerVersion(), D = e.media.duration;
      if (e.model.kind !== "synced") return;
      let first = true;
      e.model.items.forEach((it, i) => {
        const n = this.nodes[i];
        if (!n) return;
        const beyond = on && !it.gap && it.t >= D - 0.5;
        n.classList.toggle("beyond", beyond);
        const old = n.querySelector(":scope > .endnote");
        if (beyond && first) {
          first = false;
          if (!old) n.insertBefore(el2("span", "who endnote", "Lyrics from a longer version"), n.firstChild).dataset.tr = "";
        } else if (old) old.remove();
      });
    }
    layoutTo(idx, staggered = false) {
      this.idx = idx;
      const focus = Math.max(0, idx), light = document.documentElement.classList.contains("light");
      this.nodes.forEach((n2, i) => {
        const d = i - focus, ad = Math.abs(d);
        const isActive = idx >= 0 && (d === 0 || this.held.includes(i));
        n2.classList.toggle("active", isActive);
        n2.classList.toggle("far", ad > 5);
        let op;
        if (isActive) op = 1;
        else if (idx < 0 && d === 0) op = 0.55;
        else op = Math.max(0, (d < 0 ? 0.42 : 0.52) - (ad - 1) * 0.08);
        if (!isActive && n2.classList.contains("beyond") && !n2.querySelector(":scope > .endnote")) op *= 0.55;
        n2.style.opacity = String(op);
        n2.style.filter = isActive || op < 0.12 ? "none" : light ? ad >= 3 ? `blur(${Math.min(2.5, (ad - 2) * 0.9)}px)` : "none" : `blur(${Math.min(MOST_BLUR_EM, ad * BLUR_EM).toFixed(3)}em)`;
        if (!isActive) n2.style.scale = "";
        if (!isActive && n2.classList.contains("words")) {
          for (const s of Array.from(n2.querySelectorAll(".w"))) {
            s.classList.remove("sung", "glow");
            s.style.transform = "";
            s.lwLift = "";
          }
          for (const s of Array.from(n2.querySelectorAll(".wg.glow"))) s.classList.remove("glow");
          for (const s of Array.from(n2.querySelectorAll(".l"))) {
            s.style.transform = "";
            s.classList.remove("lg");
            s.lwWave = "";
          }
        }
      });
      const n = this.nodes[focus];
      if (!n) return;
      const y = this.stage.clientHeight * 0.47 - (n.offsetTop + n.offsetHeight / 2), shift = y - this.followY;
      this.followY = y;
      if (this.free) return;
      if (staggered && !this.calm.matches && Math.abs(shift) >= 1) this.scrollInTurn(focus, y, shift);
      else this.track.style.transform = `translateY(${y}px)`;
    }
    // The list as a whole goes to its new place at once, and each line in view starts from where it
    // was and follows, the lower ones a moment later. A line that comes quickly after the last one
    // adds to the movement still running ('add'), so nothing jumps.
    scrollInTurn(focus, y, shift) {
      this.track.style.transition = "none";
      this.track.style.transform = `translateY(${y}px)`;
      void this.track.offsetHeight;
      this.track.style.transition = "";
      for (let i = Math.max(0, focus - SCROLL_LINES); i <= Math.min(this.nodes.length - 1, focus + SCROLL_LINES); i++) {
        const behind = Math.max(0, (shift < 0 ? i - focus : focus - i) + 1);
        this.nodes[i].animate([{ translate: `0 ${-shift}px` }, { translate: "0 0" }], {
          duration: SCROLL_MS,
          delay: behind * SCROLL_STAGGER_MS,
          easing: SCROLL_EASE,
          fill: "backwards",
          composite: "add"
        });
      }
    }
    /* ---------- scrolling through the lyrics ---------- */
    startFree(browsing) {
      if (!this.free) {
        this.free = true;
        this.freeY = this.followY;
      }
      if (browsing) this.root.classList.add("browsing");
      if (this.returnTimer) clearTimeout(this.returnTimer);
      this.returnTimer = 0;
    }
    stopFree() {
      if (this.returnTimer) clearTimeout(this.returnTimer);
      this.returnTimer = 0;
      if (!this.free) return;
      this.free = false;
      this.root.classList.remove("browsing");
      this.track.classList.remove("scrolling");
      this.track.style.transform = `translateY(${this.followY}px)`;
    }
    armReturn() {
      if (this.returnTimer) clearTimeout(this.returnTimer);
      this.returnTimer = 0;
      if (this.choosing || !this.menu.hidden) return;
      this.returnTimer = setTimeout(() => this.stopFree(), RETURN_AFTER_MS);
    }
    onWheel(ev) {
      if (!this.nodes.length || this.expl.contains(ev.target) || this.engine.timing) return;
      if (!this.menu.hidden && this.menu.contains(ev.target)) return;
      ev.preventDefault();
      if (!this.menu.querySelector("textarea, input") && !this.menu.classList.contains("joinmenu")) this.closeMenu();
      this.startFree(true);
      this.track.classList.add("scrolling");
      const middle2 = this.stage.clientHeight * 0.47;
      const first = this.nodes[0], last = this.nodes[this.nodes.length - 1];
      const top = middle2 - (first.offsetTop + first.offsetHeight / 2), bottom = middle2 - (last.offsetTop + last.offsetHeight / 2);
      const moved2 = ev.deltaMode === 1 ? ev.deltaY * 40 : ev.deltaY;
      this.freeY = Math.min(top, Math.max(bottom, this.freeY - moved2));
      this.track.style.transform = `translateY(${this.freeY}px)`;
      this.armReturn();
    }
    /* ---------- explaining lines ---------- */
    lineAt(target) {
      const n = target?.closest?.(".line");
      if (!n || n.classList.contains("gap")) return -1;
      return this.nodes.indexOf(n);
    }
    // The words of a line as Gemini should read them: the original, never the Latin letters.
    lineText(i) {
      const m = this.engine.model;
      return String((m.kind === "plain" ? m.plain[i]?.text : m.items[i]?.text) || "");
    }
    onLineMenu(ev) {
      ev.preventDefault();
      ev.stopPropagation();
      if (this.choosing) return;
      const i = this.lineAt(ev.target);
      if (i < 0 || !this.lineText(i).trim()) return;
      this.closeMenu();
      this.menuLine = i;
      this.startFree(false);
      this.nodes[i].classList.add("picked");
      const e = this.engine;
      const groups = [
        [
          this.menuEntry("Explain line", () => this.explainLines([i])),
          this.menuEntry("Choose more lines", () => this.startChoosing(i)),
          e.model.kind === "synced" ? this.menuEntry("Speaker…", () => this.openSpeakerMenu([i], this.nodes[i].getBoundingClientRect())) : null,
          this.musicEntry(i)
        ],
        [
          this.onAiTime && e.canMarkWrong() ? this.menuEntry("Mark as timed wrong…", () => this.startMarking([i])) : null,
          e.lineTiming(i) ? this.menuEntry("Adjust the timing…", () => this.startAdjust(i)) : null,
          ...this.timingEntries(() => this.nodes[i].getBoundingClientRect(), i)
        ],
        [
          this.onAiWrite && e.aiWriteRequest() ? this.menuEntry("Write the words again with AI…", () => this.openAiHint(this.nodes[i].getBoundingClientRect())) : null,
          this.onAiWrite && e.aiWriteRequest() ? this.menuEntry("Delete the AI’s words", () => e.deleteAiWritten()) : null,
          e.canGiveWords() ? this.menuEntry(e.yourWordsText() ? "Change your lyrics…" : e.showsSourceLyrics() ? "Correct the lyrics…" : "Use your own lyrics instead…", () => this.openYourWords(this.nodes[i].getBoundingClientRect())) : null,
          e.canGiveWords() && e.yourWordsText() ? this.menuEntry("Delete your lyrics", () => e.deleteYourWords()) : null
        ],
        [this.menuEntry("Cancel", () => {
        })]
      ];
      const kept = groups.map((g) => g.filter((b) => !!b)).filter((g) => g.length);
      this.menu.replaceChildren(...kept.flatMap((g, n) => n ? [this.sep(), ...g] : g));
      this.menu.hidden = false;
      const r = this.menu.getBoundingClientRect();
      this.menu.style.left = Math.max(8, Math.min(ev.clientX, innerWidth - r.width - 8)) + "px";
      this.menu.style.top = Math.max(8, Math.min(ev.clientY, innerHeight - r.height - 8)) + "px";
      this.menu.firstElementChild.focus({ preventScroll: true });
    }
    // Right-click where there's no line: what the song itself offers (its lyrics and its timing, such as
    // sending it to telnes.de), none of the entries that need a line.
    onSongMenu(ev) {
      ev.preventDefault();
      if (this.choosing || !this.engine.key) return;
      const near = new DOMRect(ev.clientX, ev.clientY, 0, 0);
      const lyrics = this.lyricsEntries(near), timing = this.timingEntries(() => near);
      if (!lyrics.length && !timing.length) return;
      this.closeMenu();
      const groups = [lyrics, timing].filter((g) => g.length);
      this.menu.replaceChildren(...groups.flatMap((g, n) => n ? [this.sep(), ...g] : g), this.sep(), this.menuEntry("Cancel", () => {
      }));
      this.menu.hidden = false;
      const r = this.menu.getBoundingClientRect();
      this.menu.style.left = Math.max(8, Math.min(ev.clientX, innerWidth - r.width - 8)) + "px";
      this.menu.style.top = Math.max(8, Math.min(ev.clientY, innerHeight - r.height - 8)) + "px";
      this.menu.firstElementChild.focus({ preventScroll: true });
    }
    // Asks first, in the same small menu, above the flag. A timing fitted here from another version
    // isn't LRCLIB's mistake, so that's offered without its timing instead of reported.
    openReport(near) {
      const e = this.engine, m = e.model;
      this.closeMenu();
      const fitted = m.kind === "synced" && m.fit, credit = m.credit;
      this.menu.replaceChildren(
        el2("div", "lmenu-note", credit ? "These lyrics come from Unison. Wrong lines can be reported or fixed on their page there." : fitted ? "This timing was fitted here from another version of the song, so LRCLIB’s lyrics aren’t wrong." : "Report these lyrics as wrong to LRCLIB? They’re hidden for the rest of this play."),
        credit ? this.menuEntry("Open on Unison", () => {
          if (this.onUnison) this.onUnison(unisonPage(credit));
        }) : fitted ? this.menuEntry("Show without timing", () => e.unsync()) : this.menuEntry("Report", () => void e.report()),
        this.menuEntry("Cancel", () => {
        })
      );
      this.menu.hidden = false;
      this.placeMenu(near || this.rpbtn.getBoundingClientRect());
      this.menu.querySelector("button").focus({ preventScroll: true });
    }
    // Beside a button: above it, or below it when there's no room above (a host's button over the lyrics).
    placeMenu(b) {
      const r = this.menu.getBoundingClientRect();
      this.menu.style.left = Math.max(8, Math.min(b.right - r.width, innerWidth - r.width - 8)) + "px";
      const above = b.top - r.height - 8;
      this.menu.style.top = (above >= 8 ? above : Math.max(8, Math.min(b.bottom + 8, innerHeight - r.height - 8))) + "px";
    }
    /** "Add a music part after this line" (or, on the last line, at the end of the song), or "Remove" it. */
    musicEntry(i) {
      const e = this.engine, items = e.model.items;
      if (e.model.kind !== "synced" || !items[i] || items[i].gap) return null;
      const last = items.reduce((a, it, k) => !it.gap && it.text ? k : a, -1);
      const at = i === last ? "end" : i;
      const on = e.musicPartSet(at), where = at === "end" ? "at the end of the song" : "after this line";
      const gaps = () => e.model.items.filter((it) => it.gap).length;
      return this.menuEntry((on ? "Remove the music part " : "Add a music part ") + where, () => {
        const before = gaps();
        if (!e.setMusicPart(at, !on)) return;
        if (on) this.toast("The music part is gone.", 2500);
        else if (gaps() > before) this.toast("A music part is added.", 2500);
        else this.toast("Kept for this song, but there isn’t room for a music part there (or one is already shown).", 4e3);
      });
    }
    menuEntry(label, run) {
      const b = this.button("lmenu-item", "", () => {
        this.closeMenu();
        run();
      });
      b.setAttribute("role", "menuitem");
      const icon = MENU_ICONS.find(([re]) => re.test(label));
      if (icon) {
        const ic = el2("span", "lmenu-ic");
        ic.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icon[1]}</svg>`;
        b.append(ic);
      }
      b.append(el2("span", "lmenu-text", label));
      if (/^Delete\b/.test(label)) b.classList.add("lmenu-danger");
      return b;
    }
    sep() {
      const s = el2("div", "lmenu-sep");
      s.setAttribute("role", "separator");
      return s;
    }
    closeMenu() {
      this.menu.classList.remove("lmenu-panel", "again", "srcmenu", "trmenu", "joinmenu");
      this.menuBack = null;
      if (this.shifting) {
        this.shifting.stop();
        this.shifting = null;
      }
      this.menu.style.right = this.menu.style.bottom = this.menu.style.maxHeight = "";
      const logo = this.credit.querySelector(".srclogo");
      if (logo) {
        logo.classList.remove("open");
        logo.setAttribute("aria-expanded", "false");
      }
      if (this.menu.hidden) return;
      this.menu.hidden = true;
      if (this.nodes[this.menuLine]) this.nodes[this.menuLine].classList.remove("picked");
      this.menuLine = -1;
      if (!this.choosing) {
        if (this.root.classList.contains("browsing")) this.armReturn();
        else this.stopFree();
      }
    }
    startChoosing(first) {
      this.choosing = true;
      this.chosen.clear();
      this.lastChosen = -1;
      this.startFree(true);
      this.root.classList.add("choosing");
      this.picker.hidden = false;
      this.pickerMark.hidden = !(this.onAiTime && this.engine.canMarkWrong());
      this.pickerSpeaker.hidden = this.engine.model.kind !== "synced";
      this.toggleChosen(first);
    }
    toggleChosen(i) {
      if (!this.lineText(i).trim()) return;
      if (this.chosen.has(i)) this.chosen.delete(i);
      else this.chosen.add(i);
      this.nodes[i].classList.toggle("chosen", this.chosen.has(i));
      this.lastChosen = i;
      this.chosenCount();
    }
    // Every line with words from a to b (either way round) chosen.
    chooseRange(a, b) {
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) {
        if (!this.nodes[i] || !this.lineText(i).trim()) continue;
        this.chosen.add(i);
        this.nodes[i].classList.add("chosen");
      }
      this.lastChosen = b;
      this.chosenCount();
    }
    chosenCount() {
      const n = this.chosen.size;
      this.pickerCount.textContent = n === 1 ? "1 line chosen. Shift+click another to choose the lines between" : `${n} lines chosen`;
      this.pickerGo.disabled = this.pickerMark.disabled = this.pickerSpeaker.disabled = !n;
    }
    stopChoosing() {
      if (!this.choosing) return;
      this.choosing = false;
      this.chosen.forEach((i) => {
        if (this.nodes[i]) this.nodes[i].classList.remove("chosen");
      });
      this.chosen.clear();
      if (this.marking) this.nodes.forEach((n) => {
        n.classList.remove("chosen", "marked");
        delete n.dataset.marks;
      });
      this.marking = null;
      this.marker.hidden = true;
      this.root.classList.remove("choosing", "marking");
      this.picker.hidden = true;
      this.stopFree();
    }
    explainChosen() {
      const order = [...this.chosen].sort((a, b) => a - b);
      this.stopChoosing();
      this.explainLines(order);
    }
    explainLines(indexes) {
      const lines = indexes.map((i) => this.lineText(i)).filter((l) => l.trim());
      if (!lines.length) return;
      if (!this.engine.gemini.enabled) {
        this.toast("Add an AI key in Settings to explain lyrics.");
        return;
      }
      const turn = ++this.explTurn, song = this.explSong = this.engine.key;
      this.explLines.replaceChildren(...lines.map((l) => el2("div", "", this.engine.shown(l))));
      this.explText.textContent = "Asking Gemini…";
      this.expl.classList.add("busy");
      this.expl.hidden = false;
      void this.engine.explain(lines).then((out) => {
        if (turn !== this.explTurn || song !== this.engine.key) return;
        this.expl.classList.remove("busy");
        this.explText.textContent = "text" in out ? out.text : out.problem;
      });
    }
    closeExplanation() {
      this.explTurn++;
      this.expl.hidden = true;
    }
    // A click that only closes something shouldn't also move the song to the line under it.
    onAnyMouseDown(ev) {
      this.swallowClick = false;
      const target = ev.target;
      if (!this.menu.hidden && !this.menu.contains(target)) {
        this.closeMenu();
        this.swallowClick = ev.button === 0;
      } else if (!this.expl.hidden && !this.expl.contains(target) && !this.choosing) {
        this.closeExplanation();
        this.swallowClick = ev.button === 0;
      }
    }
    onKey(ev) {
      const stop = () => {
        ev.preventDefault();
        ev.stopImmediatePropagation();
      };
      if (this.timingKey(ev)) {
        stop();
        return;
      }
      if (!this.menu.hidden) {
        if (!(ev.target instanceof Node && this.menu.contains(ev.target))) ev.stopImmediatePropagation();
        if (ev.key === "Escape") {
          stop();
          const back = this.menuBack;
          this.closeMenu();
          if (back) back();
          return;
        }
        if ((ev.key === "ArrowDown" || ev.key === "ArrowUp") && !(ev.target instanceof HTMLTextAreaElement) && !(ev.target instanceof HTMLInputElement)) {
          stop();
          const items = Array.from(this.menu.querySelectorAll("button"));
          const at = items.indexOf(document.activeElement);
          items[(at + (ev.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus();
        }
        return;
      }
      if (this.adjusting && ev.target instanceof Node && this.adjuster.contains(ev.target)) {
        if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") {
          stop();
          this.nudge(ev.key === "ArrowLeft" ? -ADJUST_STEP : ADJUST_STEP);
          return;
        }
        if (ev.key === " " || ev.key === "Enter") {
          ev.stopImmediatePropagation();
          return;
        }
      }
      if (ev.key !== "Escape") return;
      if (this.adjusting) {
        stop();
        this.stopAdjust(true);
      } else if (this.choosing) {
        stop();
        this.stopChoosing();
      } else if (!this.expl.hidden) {
        stop();
        this.closeExplanation();
      }
    }
    // A big jump: fade the lyrics out, move without the scroll animation, fade back in.
    jumpTo() {
      if (this.jumping) return;
      this.fadeNext = false;
      this.jumping = true;
      this.track.classList.add("fade");
      setTimeout(() => {
        this.jumping = false;
        const now = this.engine.model.kind === "synced" ? this.engine.indexAt(this.engine.lyricTime() + LINE_LEAD) : this.idx;
        this.track.style.transition = "none";
        this.layoutTo(now);
        void this.track.offsetHeight;
        this.track.style.transition = "";
        this.track.classList.remove("fade");
      }, 190);
    }
    // The fill's soft edge sweeps along the line as one, from word to word: each word filling on its
    // own, its edge entering it slowly and leaving it slowly, made the highlight seem to stop for a
    // moment between two words sung straight on. Where the singer does pause (a comma, a gap in real
    // word timing) the word is finished first and the next one starts fresh. Positions are measured
    // once per line, along the words as if they stood in one row.
    fillGeo(cur) {
      const old = cur.geo;
      if (old && old.key === this.geoKey) return old.ok ? old : null;
      const ws = (cur.show || []).filter((w) => w.el && !w.under);
      let ok = ws.length > 0;
      for (let i = 1; i < ws.length && ok; i++) if (ws[i].t < ws[i - 1].t || ws[i].t < ws[i - 1].end - 0.08) ok = false;
      const geo = { key: this.geoKey, ok };
      cur.geo = geo;
      if (!ok) return null;
      const fs = parseFloat(getComputedStyle(ws[0].el).fontSize) || 40, h = 0.4 * fs;
      const at = /* @__PURE__ */ new Map();
      let L2 = 0;
      ws.forEach((w, i) => {
        const pad2 = parseFloat(getComputedStyle(w.el).paddingLeft) || 0;
        const W = Math.max(1, w.el.offsetWidth), tw = Math.max(1, W - 2 * pad2);
        const before = i > 0 && w.t - ws[i - 1].end <= 0.06, after = i < ws.length - 1 && ws[i + 1].t - w.end <= 0.06;
        at.set(w, { L: L2, W, a: L2 - (before ? 0 : h), b: L2 + tw + (after ? 0 : h), pad: pad2 });
        w.el.style.setProperty("--h", (100 * h / W).toFixed(1) + "%");
        L2 += tw + (after ? 0 : 2 * h);
      });
      geo.edge = (t) => {
        let j = -1;
        for (let i = 0; i < ws.length; i++) if (ws[i].t <= t) j = i;
        if (j < 0) return -Infinity;
        const w = ws[j], g = at.get(w), d = w.end - w.t;
        return t >= w.end || d <= 0 ? g.b : g.a + (g.b - g.a) * (t - w.t) / d;
      };
      geo.x = (w, t) => {
        const g = at.get(w);
        if (!g) return -14;
        if (geo.t !== t) {
          geo.t = t;
          geo.e = geo.edge(t);
        }
        const hp = 100 * h / g.W;
        return Math.max(-hp - 1, Math.min(100 + hp + 1, 100 * (geo.e - g.L + g.pad) / g.W));
      };
      geo.inWord = (w, t) => {
        const g = at.get(w);
        if (!g) return 0;
        if (geo.t !== t) {
          geo.t = t;
          geo.e = geo.edge(t);
        }
        return geo.e - g.L;
      };
      return geo;
    }
    /** Draws the lyrics at lyric time t (seconds). */
    tick(t) {
      const m = this.engine.model;
      if (m.kind === "plain") {
        const dur = this.engine.media.duration || 0;
        const H = this.stage.clientHeight, h = this.track.scrollHeight;
        const p = dur > 0 ? Math.min(1, Math.max(0, (t - 8) / Math.max(1, dur - 20))) : 0;
        this.followY = H * 0.32 - p * Math.max(0, h - H * 0.36);
        if (!this.free) this.track.style.transform = `translateY(${this.followY}px)`;
        return;
      }
      if (m.kind !== "synced" || !m.items.length) return;
      const idx = this.engine.indexAt(t + LINE_LEAD);
      const held = [];
      const circlesFall = (!!this.levels || this.barsOf === this.leavingGap) && !this.calm.matches;
      for (let i = idx - 1; i >= 0 && i >= idx - MOST_HELD; i--) {
        const until = this.staysOver(i) ? m.items[i + 2].t - LINE_LEAD : i === this.leavingGap && circlesFall ? m.items[i].end + BARS_AFTER_S + CIRCLES_GONE_S : m.items[i].until;
        if (until != null && t < until) held.push(i);
      }
      if (m.items[idx]?.gap) this.leavingGap = idx;
      else if (!held.includes(this.leavingGap)) this.leavingGap = -1;
      const heldChanged = held.join() !== this.held.join();
      this.held = held;
      if (idx !== this.idx) {
        if (this.fadeNext || this.idx >= 0 && Math.abs(idx - this.idx) > 2) this.jumpTo();
        else if (!this.jumping) this.layoutTo(idx, this.idx >= 0);
      } else if (heldChanged && !this.jumping) this.layoutTo(idx);
      let bars = -1;
      for (const i of held) {
        if (m.items[i].show) this.fillWords(m.items[i], t);
        else if (m.items[i].gap) bars = i;
      }
      const cur = m.items[idx];
      if (cur && cur.gap) {
        const p = (t - cur.t) / Math.max(0.1, cur.end - cur.t);
        const parts = this.nodes[idx].children;
        const asBars = !!this.levels || this.barsOf === idx;
        this.nodes[idx].classList.toggle("bars", asBars);
        if (asBars) bars = idx;
        else for (let i = 0; i < 3; i++) parts[i].style.opacity = (0.25 + 0.75 * Math.min(1, Math.max(0, p * 3 - i))).toFixed(3);
        const left = (cur.end - (t + LINE_LEAD)) / GAP_LEAVES_S;
        this.nodes[idx].style.scale = !asBars && left < 1 && !this.calm.matches ? Math.max(0.5, 0.5 + 0.5 * left).toFixed(3) : "";
      } else if (cur && cur.show) this.fillWords(cur, t);
      this.showBars(bars);
    }
    /* ---------- an instrumental break's bars ---------- */
    // A break followed by one short line and then another break, shown as bars: its bars stay where
    // they are over the line (no circles leaving) until the next break's bars take over.
    staysOver(i) {
      const m = this.engine.model;
      if (m.kind !== "synced") return false;
      const a = m.items[i], line = m.items[i + 1], b = m.items[i + 2];
      return !!a && !!a.gap && !!line && !line.gap && !!b && !!b.gap && line.end - line.t <= SHORT_LINE_S && (!!this.levels || this.barsOf === i);
    }
    showBars(i) {
      if (i < 0) {
        if (this.barsOf >= 0) {
          this.barsOf = -1;
          this.tellBars(false);
        }
        return;
      }
      if (i !== this.barsOf) {
        if (this.barsOf < 0) {
          this.barNear.fill(0);
          this.barShown.fill(0);
        }
        this.barsOf = i;
        this.barsDrawnAt = 0;
      }
      this.queueBars();
    }
    queueBars() {
      if (this.barsQueued) return;
      this.barsQueued = true;
      requestAnimationFrame(this.barsFrame);
    }
    tellBars(moving) {
      if (moving === this.barsTold) return;
      this.barsTold = moving;
      if (this.onBars) this.onBars(moving);
    }
    barsFrame = (now) => {
      this.barsQueued = false;
      if (this.resting) return;
      const m = this.engine.model, i = this.barsOf, gap = i >= 0 && m.kind === "synced" ? m.items[i] : null, node = this.nodes[i];
      if (!gap || !gap.gap || !node) {
        this.showBars(-1);
        return;
      }
      const playing = this.engine.clock.playing;
      const stays = this.staysOver(i);
      const circles = !stays && gap.end + BARS_AFTER_S - this.barsTime < BARS_LEAVE_S && !this.calm.matches;
      if (playing && !circles && this.barsDrawnAt && now - this.barsDrawnAt < 1e3 / BARS_FPS - 3) {
        this.queueBars();
        return;
      }
      const dt = this.barsDrawnAt ? Math.min(0.1, (now - this.barsDrawnAt) / 1e3) : 0;
      this.barsDrawnAt = now;
      const t = this.engine.lyricTime(), off = t - this.barsTime;
      if (!playing || !dt || Math.abs(off) > 0.3) this.barsTime = t;
      else this.barsTime += dt + Math.max(-0.35 * dt, Math.min(0.35 * dt, off * dt * 4));
      let moving = false;
      try {
        moving = this.drawGapBars(gap, node.children, this.barsTime, dt, stays);
      } catch (err) {
        console.error(err);
      }
      this.tellBars(playing && !!this.levels);
      if (playing || moving) this.queueBars();
    };
    // The break's bars follow the music, and near its end become circles that jump and fall one after
    // another. Says whether a bar is still on its way to its level.
    drawGapBars(gap, parts, t, dt, stays = false) {
      const left = gap.end + BARS_AFTER_S - t, done = (BARS_LEAVE_S - left) / BARS_LEAVE_S;
      const ending = !stays && left < BARS_LEAVE_S && !this.calm.matches;
      const part = (x) => Math.min(1, Math.max(0, x));
      const smooth = (x) => x * x * (3 - 2 * x);
      const round = smooth(part(done / BARS_ROUND_UNTIL));
      const own = 1 - BARS_ROUND_UNTIL - BARS_TURN;
      const top = 1 / (1 + Math.sqrt(1 + FALL_EM / JUMP_EM));
      let moving = false;
      for (let i = 0; i < GAP_BARS; i++) {
        const b = parts[3 + i], goal = this.levels ? this.levels[i] || 0 : 0;
        const k = dt ? 1 - Math.exp(-dt / (goal > this.barShown[i] ? BAR_UP_S : BAR_DOWN_S)) : 0;
        this.barNear[i] += (goal - this.barNear[i]) * k;
        this.barShown[i] += (this.barNear[i] - this.barShown[i]) * k;
        if (Math.abs(goal - this.barShown[i]) > 3e-3) moving = true;
        const tall = BAR_LOW_EM + (1 - BAR_LOW_EM) * this.barShown[i];
        if (!ending) {
          b.style.height = tall.toFixed(3) + "em";
          if (b.style.transform) {
            b.style.transform = "";
            b.style.opacity = "";
          }
          continue;
        }
        const c = part((done - BARS_ROUND_UNTIL - BARS_TURN * (GAP_BARS - 1 - i) / (GAP_BARS - 1)) / own);
        const grown = smooth(part(c / CIRCLE_GROW_PART)), flown = part((c - CIRCLE_GROW_PART) / (1 - CIRCLE_GROW_PART));
        const p = (flown < JUMP_START ? flown * flown / (2 * JUMP_START) : flown - JUMP_START / 2) / (1 - JUMP_START / 2);
        const q4 = part((p - top) / (1 - top));
        const size = p > 0 ? CIRCLE_BIG + (CIRCLE_GONE - CIRCLE_BIG) * smooth(q4) : 1 + (CIRCLE_BIG - 1) * grown;
        const y = JUMP_EM * ((p - top) * (p - top) / (top * top) - 1);
        b.style.height = (tall + (CIRCLE_EM - tall) * round).toFixed(3) + "em";
        b.style.transform = "translateY(" + (p > 0 ? y : 0).toFixed(3) + "em) scale(" + size.toFixed(3) + ")";
        b.style.opacity = (1 - q4 * q4 * q4).toFixed(2);
      }
      return moving;
    }
    fillWords(item, t) {
      const geo = this.fillGeo(item), over = item.until ?? item.end;
      for (const w of item.latin ? [...item.show, ...item.latin] : item.show) {
        const s = w.el;
        if (!s) continue;
        const p = Math.min(1, Math.max(0, (t - w.t) / (w.end - w.t)));
        const sung = p > 0 && t < over + 0.2;
        if (w.letters) this.fillLetters(w, t, p, sung, t < over + 0.2, geo);
        else if (geo && !w.under) s.style.setProperty("--x", geo.x(w, t).toFixed(1) + "%");
        else {
          if (s.style.getPropertyValue("--h")) s.style.removeProperty("--h");
          s.style.setProperty("--x", (p * 128 - 14).toFixed(1) + "%");
        }
        s.classList.toggle("sung", sung);
        const k = sung ? 1 - Math.pow(1 - Math.min(1, (t - w.t) / 0.45), 3) : 0;
        const lift = k > 0 ? `translateY(${(-0.035 * k).toFixed(4)}em)` : "";
        if (s.lwLift !== lift) {
          s.lwLift = lift;
          s.style.transform = lift;
        }
      }
    }
    lettersOf(w) {
      const old = w.letterGeo;
      if (old && old.key === this.geoKey) return old;
      const ls = w.letters, cs = getComputedStyle(ls[0]), first = ls[0].offsetLeft;
      const pad2 = parseFloat(cs.paddingLeft) || 0, h = 0.4 * (parseFloat(cs.fontSize) || 40);
      const lefts = ls.map((l) => l.offsetLeft - first), widths = ls.map((l) => Math.max(1, l.offsetWidth));
      ls.forEach((l, i) => l.style.setProperty("--h", (100 * h / widths[i]).toFixed(1) + "%"));
      const last = ls.length - 1;
      return w.letterGeo = { key: this.geoKey, pad: pad2, h, lefts, widths, total: lefts[last] + widths[last] - 2 * pad2 };
    }
    // A held word: the fill runs through its letters as it does through a word, a wave lifts each letter
    // as the fill reaches it, and the word glows while it's held. Timed in syllables, each syllable's
    // letters go at that syllable's time, and the wave and the glow are the whole word's.
    // With a letter effect on, every word's letters also go one by one: 'pop' (as Unison does, seen on its
    // page 2026-12-11: as it's sung each letter lifts 0.04 em over 0.3 s, then settles 0.015 em up and stays
    // there for the rest of the line; 0.75 s in all) or 'trail' (each letter glows as it's sung and fades,
    // so a soft trail follows the fill).
    fillLetters(w, t, p, sung, lineOn, geo) {
      const g = this.lettersOf(w), d = w.end - w.t, n = w.letters.length;
      const held = w.held, whole = held ? held.end - held.t : 0, fx = this.engine.options.letterEffect;
      const edge = geo && !w.under ? geo.inWord(w, t) : -g.h + p * (g.total + 2 * g.h);
      const moving = sung && !this.calm.matches, reach = Math.max(0.16, Math.min(0.42, whole * 0.3));
      w.letters.forEach((el22, i) => {
        const l = el22;
        const hp = 100 * g.h / g.widths[i];
        const x = Math.max(-hp - 1, Math.min(100 + hp + 1, 100 * (edge - g.lefts[i] + g.pad) / g.widths[i]));
        l.style.setProperty("--x", x.toFixed(1) + "%");
        const since = t - (w.t + d * (i + 0.5) / n);
        const u = since / reach, b = held && moving ? Math.exp(-u * u) : 0;
        let y = b > 0.01 ? -0.06 * b : 0;
        if (fx === "pop" && lineOn && since > 0 && !this.calm.matches) {
          const s = since / 0.75, up = 0.4;
          if (s < up) {
            const a = s / up;
            y -= 0.04 * (a < 0.5 ? 2 * a * a : 1 - Math.pow(-2 * a + 2, 2) / 2);
          } else {
            const a = Math.min(1, (s - up) / (1 - up));
            y -= 0.04 - 0.025 * (1 - Math.pow(1 - a, 3));
          }
        }
        const wave = (y ? `translateY(${y.toFixed(4)}em)` : "") + (b > 0.01 ? ` scale(${(1 + 0.07 * b).toFixed(3)})` : "");
        const lg = fx === "trail" && lineOn && since >= 0 ? Math.min(1, since / 0.06) * Math.exp(-since / 0.45) : 0;
        const key = wave + "|" + lg.toFixed(2);
        if (l.lwWave !== key) {
          l.lwWave = key;
          l.style.transform = wave;
          l.classList.toggle("lg", lg > 0.02);
          if (lg > 0.02) l.style.setProperty("--lg", lg.toFixed(2));
        }
      });
      if (!held || held.first !== w) return;
      const rise = Math.min(1, Math.max(0, (t - held.t) / 0.25)), fall = Math.min(1, Math.max(0, (held.end + 0.35 - t) / 0.6));
      const glow = lineOn && t > held.t && !this.calm.matches ? rise * fall * Math.min(1, (whole - 0.3) / 0.6) : 0;
      held.el.classList.toggle("glow", glow > 0.01);
      if (glow > 0.01) held.el.style.setProperty("--g", glow.toFixed(2));
    }
    /* ---------- frame loop ---------- */
    // 30 updates a second while music plays, 10 otherwise. In between the page sleeps.
    start() {
      const frame = (now) => {
        this.frameQueued = false;
        if (!this.inSight()) {
          this.resting = true;
          this.frameQueued = true;
          this.restTimer = setTimeout(() => frame(performance.now()), 500);
          return;
        }
        if (this.resting) {
          this.resting = false;
          this.placeAnew();
        }
        const playing = !!this.engine.key && this.engine.clock.playing;
        const step = 1e3 / (playing ? 30 : 10);
        if (now - this.lastWork < step - 4) {
          this.queue(step - (now - this.lastWork) - 3, frame);
          return;
        }
        this.lastWork = now;
        this.queue(step - 9, frame);
        try {
          if (this.engine.key) this.tick(this.engine.lyricTime());
        } catch (err) {
          console.error(err);
        }
      };
      this.queue(0, frame);
      const look = () => {
        if (!this.resting || !this.inSight()) return;
        clearTimeout(this.restTimer);
        frame(performance.now());
      };
      const seen = typeof MutationObserver === "undefined" ? null : new MutationObserver(look);
      for (let e = this.frameEl(); e && seen; e = e.parentElement) seen.observe(e, { attributes: true, attributeFilter: ["class", "style", "hidden"] });
    }
    /* ---------- out of sight ---------- */
    // The app keeps the lyrics laid out behind its other screens (they measure their lines). Drawing them
    // there cost as much as in front, for as long as a song played, so nothing moves while they can't be
    // seen. Back in sight, they stand where the song is now before anything is painted.
    resting = false;
    restTimer;
    frameEl() {
      try {
        return window.frameElement;
      } catch {
        return null;
      }
    }
    inSight() {
      const f = this.frameEl();
      return !f || !f.checkVisibility || f.checkVisibility({ visibilityProperty: true });
    }
    placeAnew() {
      const m = this.engine.model;
      if (m.kind !== "synced" || !m.items.length || !this.engine.key || this.jumping) return;
      const t = this.engine.lyricTime(), idx = this.engine.indexAt(t + LINE_LEAD);
      this.fadeNext = false;
      this.leavingGap = m.items[idx - 1]?.gap ? idx - 1 : -1;
      this.barsDrawnAt = 0;
      if (this.levels) for (let i = 0; i < GAP_BARS; i++) this.barNear[i] = this.barShown[i] = this.levels[i] || 0;
      this.root.classList.add("placing");
      this.layoutTo(idx);
      this.tick(t);
      void this.track.offsetHeight;
      this.root.classList.remove("placing");
    }
    queue(delay, frame) {
      if (this.frameQueued) return;
      this.frameQueued = true;
      if (delay > 2) setTimeout(() => requestAnimationFrame(frame), delay);
      else requestAnimationFrame(frame);
    }
  };

  // src/app.ts
  function createLyricsApp(root, opts = {}) {
    let view = null;
    const engine = new LyricsEngine({
      ...opts,
      onChange: (what) => {
        if (view) view.update(what);
      },
      onNotice: (msg) => {
        if (view) view.toast(msg);
      }
    });
    view = new LyricsView(root, engine);
    view.update("lyrics");
    view.start();
    return {
      engine,
      view,
      setTrack: (t) => engine.setTrack(t),
      setPlayback: (p) => engine.setPlayback(p),
      setGeminiKey: (k) => engine.setGeminiKey(k),
      setMistralKey: (k) => engine.setChatKey("mistral", k),
      setDeepseekKey: (k) => engine.setChatKey("deepseek", k),
      setAiFirst: (who) => {
        engine.gemini.first = AI_NAMES.includes(who) ? who : "gemini";
      },
      setOptions: (o) => engine.setOptions(o),
      toggleTranslation: () => engine.toggleTranslation()
    };
  }

  // demo/songs.ts
  var pad = (n) => String(n).padStart(2, "0");
  function lrcTime2(t) {
    const m = Math.floor(t / 60), s = t - m * 60;
    return `[${pad(m)}:${s.toFixed(2).padStart(5, "0")}]`;
  }
  function toLRC(lines) {
    return lines.map(([t, x]) => lrcTime2(t) + x).join("\n");
  }
  function toPlain(lines) {
    return lines.map(([, x]) => x).join("\n");
  }
  var q2 = (s) => JSON.stringify(s);
  function toLyricsfile2(lines, title, artist) {
    let y = `version: "1.0"
metadata:
  title: ${q2(title)}
  artist: ${q2(artist)}
  instrumental: false
lines:
`;
    lines.forEach(([t, text], i) => {
      const words4 = text.split(" ");
      const end = lines[i + 1] ? Math.min(lines[i + 1][0] - 0.2, t + 3.4) : t + 3.4;
      const per = (end - t - 0.2) / words4.length;
      y += `  - text: ${q2(text)}
    start_ms: ${Math.round(t * 1e3)}
    end_ms: ${Math.round(end * 1e3)}
    words:
`;
      words4.forEach((w, j) => {
        y += `      - text: ${q2(w + (j < words4.length - 1 ? " " : ""))}
        start_ms: ${Math.round((t + j * per) * 1e3)}
        end_ms: ${Math.round((t + (j + 1) * per) * 1e3)}
`;
      });
    });
    return y;
  }
  var PAPER_LANTERNS = [
    [3, "Paper lanterns on the water"],
    [6.6, "Drifting slowly past the pier"],
    [10.2, "Every light a little louder"],
    [13.8, "Every wish a little clear"],
    [19.5, "Hold the string and let it wander"],
    [23.1, "Let the evening carry on"],
    [26.7, "Paper lanterns on the water"],
    [30.3, "Shining after we are gone"]
  ];
  var NORTHBOUND = [
    [2, "Northbound static on the radio"],
    [5.2, "Counting mile markers, one by one"],
    [8.8, "The road keeps humming (humming low)"],
    [12.2, "And I keep driving to the sun"],
    [15.6, "Ohhh, the night is sooo long"],
    [19.4, "Turn the dial, find a song"],
    [22.6, "Northbound static, carry me home"],
    [26, "(Carry me) I was never alone"],
    [41, "Back again to the open road"],
    [44.4, "Every sign a story told"],
    [47.8, "Northbound static, carry me home"],
    [51.4, "I was never, never alone"]
  ];
  var PAPER_SUN = [
    [2, "Sol de papel sobre la mesa / Paper sun upon the table"],
    [5.6, "Una ventana sin cristal / A window with no glass"],
    [9.2, "Canto bajito mientras pasa / I sing softly as it passes"],
    [12.8, "La tarde lenta del portal / The slow afternoon at the door"],
    [16.4, "Sol de papel, no te apagues / Paper sun, do not go out"],
    [20, "Quédate un rato más aquí / Stay a little longer here"]
  ];
  var QUIET_HARBOR_FULL = [
    [14, "Quiet harbor, keep the boats in line"],
    [18, "Ropes are singing in the evening wind"],
    [22, "Gulls are counting every hour of mine"],
    [26, "Waiting for the tide to turn again"],
    [34, "Lights along the jetty, one, two, three"],
    [38, "Someone on the water calls for me"],
    [42, "Quiet harbor, keep the boats in line"],
    [46, "I will be home before the morning time"]
  ];
  var LETTERS_UNSENT = [
    "Letters I never sent",
    "Folded in a drawer",
    "Words that came and went",
    "Like waves along the shore",
    "",
    "Maybe one day I will",
    "Read them out to you",
    "Until then they are still",
    "Waiting to be true"
  ].join("\n");
  var TWO_BREAKS = [
    [2, "Count the lights along the station"],
    [5.5, "Every window passing slow"],
    [9, ""],
    [17, "Only one line in between"],
    [20.5, ""],
    [28, "Then the singing comes back home"],
    [31.5, "And the night is short and low"]
  ];
  var PAPER_LAMP = [
    [2, "작은 종이 등을 만들어"],
    [5.6, "같이 강가에 놓는 밤 (yeah)"],
    [9.2, "독립한 바람이 좋아"],
    [12.8, "Paper lamp, 멀리 가"]
  ];
  var PAPER_BOAT = [
    [2, "ちいさなふねをつくって"],
    [5.6, "みずのうえにそっとおく"],
    [9.2, "きっとどこかへとどくよ、Paper boat"]
  ];
  var DEMO_SONGS = [
    {
      id: "lanterns",
      title: "Paper Lanterns",
      artist: "The Placeholders",
      album: "Demo Tapes",
      duration: 36,
      note: "Word-by-word timing from a Lyricsfile.",
      records: [{
        id: 101,
        trackName: "Paper Lanterns",
        artistName: "The Placeholders",
        albumName: "Demo Tapes",
        duration: 36,
        instrumental: false,
        hasWordSync: true,
        plainLyrics: toPlain(PAPER_LANTERNS),
        syncedLyrics: toLRC(PAPER_LANTERNS),
        lyricsfile: toLyricsfile2(PAPER_LANTERNS, "Paper Lanterns", "The Placeholders")
      }]
    },
    {
      id: "northbound",
      title: "Northbound Static",
      artist: "Demo Avenue",
      album: "Mile Markers",
      duration: 56,
      note: "Line timing only: estimated word fill, comma pauses, drawn-out words, background vocals, an instrumental break.",
      records: [{
        id: 201,
        trackName: "Northbound Static",
        artistName: "Demo Avenue",
        albumName: "Mile Markers",
        duration: 56,
        instrumental: false,
        plainLyrics: toPlain(NORTHBOUND),
        syncedLyrics: toLRC(NORTHBOUND),
        lyricsfile: null
      }]
    },
    {
      id: "papersun",
      title: "Sol de Papel",
      artist: "Demo Avenue",
      album: "Mile Markers",
      duration: 25,
      note: "A translation included in the lyrics, shown small under each line.",
      records: [{
        id: 301,
        trackName: "Sol de Papel",
        artistName: "Demo Avenue",
        duration: 25,
        instrumental: false,
        plainLyrics: toPlain(PAPER_SUN),
        syncedLyrics: toLRC(PAPER_SUN),
        lyricsfile: null
      }]
    },
    {
      id: "harbor",
      title: "Quiet Harbor (Radio Size)",
      artist: "Harbor Lights Demo",
      album: "",
      duration: 46,
      note: "Only unsynced words for this length; the full version’s timing is fitted to them.",
      records: [
        {
          id: 401,
          trackName: "Quiet Harbor (Radio Size)",
          artistName: "Harbor Lights Demo",
          duration: 46,
          instrumental: false,
          plainLyrics: toPlain(QUIET_HARBOR_FULL),
          syncedLyrics: null,
          lyricsfile: null
        },
        {
          id: 402,
          trackName: "Quiet Harbor",
          artistName: "Harbor Lights Demo",
          duration: 58,
          instrumental: false,
          plainLyrics: toPlain(QUIET_HARBOR_FULL),
          syncedLyrics: toLRC(QUIET_HARBOR_FULL.map(([t, x]) => [t + 10, x])),
          lyricsfile: null
        }
      ]
    },
    {
      id: "letters",
      title: "Letters Unsent",
      artist: "The Placeholders",
      album: "Demo Tapes",
      duration: 40,
      note: "Unsynced lyrics only: they scroll slowly through the song.",
      records: [{ id: 501, trackName: "Letters Unsent", artistName: "The Placeholders", duration: 40, instrumental: false, plainLyrics: LETTERS_UNSENT, syncedLyrics: null, lyricsfile: null }]
    },
    {
      id: "interlude",
      title: "Interlude for Nobody",
      artist: "Demo Avenue",
      album: "",
      duration: 30,
      note: "Instrumental.",
      records: [{ id: 601, trackName: "Interlude for Nobody", artistName: "Demo Avenue", duration: 30, instrumental: true, plainLyrics: null, syncedLyrics: null, lyricsfile: null }]
    },
    {
      id: "twobreaks",
      title: "Two Breaks",
      artist: "Demo Avenue",
      album: "Demo Tapes",
      duration: 36,
      note: "A short line between two instrumental breaks.",
      records: [{
        id: 701,
        trackName: "Two Breaks",
        artistName: "Demo Avenue",
        albumName: "Demo Tapes",
        duration: 36,
        instrumental: false,
        plainLyrics: toPlain(TWO_BREAKS.filter(([, x]) => x)),
        syncedLyrics: toLRC(TWO_BREAKS),
        lyricsfile: null
      }]
    },
    {
      id: "lamp",
      title: "종이 등",
      artist: "데모 밴드",
      album: "",
      duration: 18,
      note: "Korean, by word: the Latin letters button.",
      records: [{
        id: 801,
        trackName: "종이 등",
        artistName: "데모 밴드",
        duration: 18,
        instrumental: false,
        hasWordSync: true,
        plainLyrics: toPlain(PAPER_LAMP),
        syncedLyrics: toLRC(PAPER_LAMP),
        lyricsfile: toLyricsfile2(PAPER_LAMP, "종이 등", "데모 밴드")
      }]
    },
    {
      id: "boat",
      title: "かみのふね",
      artist: "デモバンド",
      album: "",
      duration: 15,
      note: "Japanese kana, by line: the Latin letters button.",
      records: [{
        id: 811,
        trackName: "かみのふね",
        artistName: "デモバンド",
        duration: 15,
        instrumental: false,
        plainLyrics: toPlain(PAPER_BOAT),
        syncedLyrics: toLRC(PAPER_BOAT),
        lyricsfile: null
      }]
    },
    {
      id: "missing",
      title: "A Song Nobody Uploaded",
      artist: "Nobody Yet",
      album: "",
      duration: 30,
      note: "Nothing on LRCLIB.",
      records: []
    }
  ];

  // demo/fake-lrclib.ts
  function response(r) {
    const h = new Map(Object.entries(r.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    return {
      status: r.status,
      ok: r.status >= 200 && r.status < 300,
      headers: { get: (n) => h.get(n.toLowerCase()) ?? null },
      json: async () => r.body,
      text: async () => typeof r.body === "string" ? r.body : JSON.stringify(r.body ?? null)
    };
  }
  var words3 = (s) => norm(s).split(" ").filter(Boolean);
  function answerLrclib(records2, url) {
    const u = new URL(url);
    const p = u.searchParams;
    const path = u.pathname.replace(/^.*\/api\//, "");
    const artistOk = (r, a) => !a || norm(r.artistName) === norm(a) || norm(r.artistName).includes(norm(a));
    if (path === "get") {
      const t = p.get("track_name"), a = p.get("artist_name"), d = Number(p.get("duration")) || 0;
      const hit = records2.find((r) => norm(r.trackName) === norm(t) && norm(r.artistName) === norm(a) && (!d || Math.abs((r.duration || 0) - d) <= 2));
      return hit ? { status: 200, body: hit } : { status: 404, body: { code: 404, name: "TrackNotFound", message: "Failed to find specified track" } };
    }
    if (path === "search") {
      const qq = p.get("q");
      let list;
      if (qq) {
        const want = words3(qq);
        list = records2.filter((r) => {
          const have = new Set(words3([r.trackName, r.artistName, r.albumName].filter(Boolean).join(" ")));
          return want.every((w) => have.has(w));
        });
      } else {
        const want = words3(searchTitle(p.get("track_name") || ""));
        list = records2.filter((r) => {
          const have = new Set(words3(r.trackName));
          return want.every((w) => have.has(w)) && artistOk(r, p.get("artist_name"));
        });
      }
      return { status: 200, body: list };
    }
    return { status: 404, body: null };
  }
  function answerGemini(body) {
    let lines = [];
    try {
      const text = JSON.parse(body || "{}").contents[0].parts[0].text;
      lines = JSON.parse(text.slice(text.lastIndexOf("\n") + 1));
    } catch {
    }
    const out = { language: "Placeholder", lines: lines.map((l) => ({ n: l.n, translation: "(demo translation) " + l.text.toLowerCase() })) };
    return { status: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }] } };
  }
  function fakeFetch(records2, o = {}) {
    return async (url, init) => {
      if (url.startsWith("https://unison.betterlyrics.org/")) return response({ status: 404, body: { success: false } });
      if (url.startsWith("https://api.betterlyrics.org/")) return response({ status: 404, body: {} });
      if (o.onRequest) o.onRequest(url, init);
      if (o.delayMs) await new Promise((r) => setTimeout(r, o.delayMs));
      if (init && init.signal && init.signal.aborted) throw new DOMException("Aborted", "AbortError");
      if (url.startsWith("https://generativelanguage.googleapis.com/")) return response(answerGemini(init && init.body));
      return response(answerLrclib(records2, url));
    };
  }

  // demo/demo.ts
  var q3 = new URLSearchParams(location.search);
  var live = q3.get("live") === "1";
  var $ = (id) => document.getElementById(id);
  var records = DEMO_SONGS.flatMap((s) => s.records);
  var app = createLyricsApp($("lyrics"), {
    // A fresh cache each time (the real view keeps its cache in local storage).
    storage: new MemoryStorage(),
    fetch: live ? void 0 : fakeFetch(records, { delayMs: 120 })
  });
  window.lyrics = app;
  if (!live) app.setGeminiKey("demo-only-not-a-real-key");
  var player = {
    song: null,
    base: 0,
    baseAt: 0,
    playing: false,
    position(now = performance.now()) {
      const p = this.base + (this.playing ? (now - this.baseAt) / 1e3 : 0);
      return this.song && this.song.duration > 0 ? Math.min(p, this.song.duration) : p;
    },
    set(pos, playing) {
      this.base = Math.max(0, pos);
      this.baseAt = performance.now();
      this.playing = playing;
    }
  };
  var lastSent = 0;
  var sends = 0;
  function report() {
    const err = Number($("err").value) || 0;
    const pos = player.position() + (err ? (Math.random() * 2 - 1) * err : 0);
    app.setPlayback({ position: Math.max(0, pos), playing: player.playing, at: Date.now() });
    lastSent = performance.now();
    sends++;
  }
  function interval() {
    return Number($("interval").value) * 1e3;
  }
  function play(song, from = 0) {
    player.song = song;
    if (!song) {
      app.setTrack(null);
      return;
    }
    app.setTrack({ title: song.title, artist: song.artist, album: song.album, duration: song.duration });
    player.set(from, true);
    report();
    $("note").textContent = song.note;
  }
  var pick3 = $("song");
  for (const s of DEMO_SONGS) {
    const o = document.createElement("option");
    o.value = s.id;
    o.textContent = `${s.title} — ${s.artist}`;
    pick3.appendChild(o);
  }
  pick3.addEventListener("change", () => play(DEMO_SONGS.find((s) => s.id === pick3.value) || null));
  $("playpause").addEventListener("click", () => {
    player.set(player.position(), !player.playing);
    report();
  });
  $("back").addEventListener("click", () => {
    player.set(player.position() - 10, player.playing);
    report();
  });
  $("fwd").addEventListener("click", () => {
    player.set(player.position() + 10, player.playing);
    report();
  });
  $("restart").addEventListener("click", () => {
    player.set(0, true);
    report();
  });
  setInterval(() => {
    const s = player.song;
    if (s && player.playing && s.duration > 0 && player.position() >= s.duration - 0.05) {
      app.setTrack(null);
      play(s, 0);
      return;
    }
    if (s && player.playing && performance.now() - lastSent >= interval()) report();
  }, 100);
  setInterval(() => {
    const real = player.position(), shown = app.engine.position();
    $("readout").textContent = `player ${real.toFixed(2)} s · view ${shown.toFixed(2)} s · off ${(shown - real >= 0 ? "+" : "") + (shown - real).toFixed(2)} s · reports sent ${sends} · next in ${Math.max(0, (interval() - (performance.now() - lastSent)) / 1e3).toFixed(0)} s`;
    $("playpause").textContent = player.playing ? "Pause" : "Play";
  }, 200);
  if (live && q3.get("title")) {
    play({ title: q3.get("title") || "", artist: q3.get("artist") || "", album: q3.get("album") || "", duration: Number(q3.get("duration")) || 0, note: "Live LRCLIB lookup." }, Number(q3.get("t")) || 0);
  } else {
    const first = DEMO_SONGS.find((s) => s.id === q3.get("song")) || DEMO_SONGS[0];
    pick3.value = first.id;
    play(first, Number(q3.get("t")) || 0);
  }
})();
/*! Bundled license information:

js-yaml/dist/js-yaml.mjs:
  (*! js-yaml 5.5.0 https://github.com/nodeca/js-yaml @license MIT *)
*/
