"use strict";
(() => {
  // src/text.ts
  function cleanText(s) {
    return String(s ?? "").replace(/\s+/g, " ").trim();
  }
  function norm(s) {
    return String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/&/g, "and").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  }
  var NOISE = /\s*[\(\[\{][^\)\]\}]*\b(official|video|audio|lyrics?|visuali[sz]er|music\s*video|mv|hd|hq|4k|remaster(ed)?|explicit|clean|color\s*coded|full\s*album|topic|live\s*performance|performance\s*video)\b[^\)\]\}]*[\)\]\}]/gi;
  var FEAT = /\s*[\(\[]\s*(feat\.?|ft\.?|featuring|with)\s+[^\)\]]*[\)\]]/gi;
  function core(s) {
    return norm(String(s || "").replace(/\s*[\(\[\{][^\)\]\}]*[\)\]\}]/g, " "));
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
  function versionTag(t) {
    const s = String(t || "").replace(NOISE, " ").replace(FEAT, " ");
    return norm((s.match(/[\(\[\{][^\)\]\}]*[\)\]\}]/g) || []).join(" "));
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
    const words = extra.join(" ").replace(NOISE, " ").match(VARIANT) || [];
    return [...new Set(words.map((w) => w.toLowerCase().replace(/ed$/, "").replace("versión", "version")))].sort().join(" ");
  }
  function sameLine(line, tr) {
    const a = norm(line).split(" ").filter(Boolean), b = norm(tr).split(" ").filter(Boolean);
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

  // wallpaper/.jsyaml-shim.mjs
  var load = (...a) => globalThis.jsyaml.load(...a);
  var CORE_SCHEMA = void 0;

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
      let words = null;
      const wRe = /<(\d+):(\d{1,2})(?:[.:](\d{1,3}))?>([^<]*)/g;
      if (/<\d+:\d{1,2}/.test(body)) {
        words = [];
        let wm;
        while (wm = wRe.exec(body)) {
          const frac = wm[3] ? parseInt(wm[3].padEnd(3, "0"), 10) / 1e3 : 0;
          const t = parseInt(wm[1], 10) * 60 + parseInt(wm[2], 10) + frac;
          if (wm[4] !== "") words.push({ t, text: wm[4] });
        }
        body = words.map((w) => w.text).join("");
        if (!words.length) words = null;
      }
      for (const t of stamps) out.push({ t: t - offset, text: cleanText(body), words: stamps.length === 1 ? words : null });
    }
    out.sort((a, b) => a.t - b.t);
    return out;
  }
  var isObj = (x) => !!x && typeof x === "object" && !Array.isArray(x);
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
      let words = null;
      const lw = Array.isArray(ln.words) ? ln.words.filter((w) => isObj(w) && w.text != null) : [];
      const timed = lw.filter((w) => typeof w.start_ms === "number").length;
      if (lw.length && timed >= Math.ceil(lw.length / 2)) {
        const ws = lw.map((w) => ({
          t: typeof w.start_ms === "number" ? w.start_ms / 1e3 - offset : null,
          end: typeof w.end_ms === "number" ? w.end_ms / 1e3 - offset : null,
          text: String(w.text)
        }));
        for (let i = 0; i < ws.length; i++) {
          if (ws[i].t != null) continue;
          let j = i;
          while (j < ws.length && ws[j].t == null) j++;
          const a = i > 0 ? ws[i - 1].end ?? ws[i - 1].t : t;
          const b = j < ws.length ? ws[j].t : end ?? a + 0.4 * (j - i + 1);
          for (let k = i; k < j; k++) ws[k].t = a + (b - a) * (k - i + 1) / (j - i + 1);
          i = j - 1;
        }
        words = ws;
      }
      const text = words ? cleanText(words.map((w) => w.text).join("")) : cleanText(ln.text);
      out.push({ t, end, text, words, ...typeof ln.agent === "string" && /^v\d{1,4}$/.test(ln.agent) ? { agent: ln.agent } : {} });
    }
    out.sort((a, b) => a.t - b.t);
    const plain = typeof doc.plain === "string" ? doc.plain : null;
    return { lines: out, plain };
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
      if (l.words) l.words = l.words.map((w) => ({ ...w, t: w.t + d, end: w.end != null ? w.end + d : w.end }));
    }
    return out.sort((a, b) => a.t - b.t);
  }
  function timingEnd(r) {
    const T = lineTimes(r);
    return T.length ? T[T.length - 1] + (r.shift || 0) : 0;
  }
  function overruns(r, dur) {
    const d = dur > 0 ? dur : r && r.duration || 0;
    return !!(r && d > 0 && hasSynced(r) && timingEnd(r) > d + 2);
  }

  // src/match.ts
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
    const t1 = title.replace(NOISE, "").replace(/\s*\|.*$/, "").trim();
    add(t1, a0);
    const t2 = t1.replace(FEAT, "").replace(/\s+[-–]\s+.*(remaster|version|edit|mix|live).*$/i, "").trim();
    add(t2, a0);
    const firstArtist = a0.split(/\s*(?:,|&|\bx\b|\bfeat\.?|\bft\.?|\bfeaturing\b|\band\b)\s*/i)[0];
    add(t2, firstArtist);
    const dash = t2.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    if (dash) {
      add(dash[2], dash[1]);
      add(dash[2].replace(FEAT, ""), dash[1].split(/\s*(?:,|&|feat\.?|ft\.?)\s*/i)[0]);
    }
    return list;
  }
  function scoreResult(r, c, duration) {
    if (!hasAny(r)) return -Infinity;
    const tq = core(c.t) || norm(c.t), tr = core(r.trackName) || norm(r.trackName);
    const named = !!c.a && inBrackets(c.t, r.trackName);
    let s;
    if (tq === tr || norm(c.t) === norm(r.trackName)) s = 60;
    else if (named) s = 54;
    else {
      const j = Math.max(jaccard(tq, tr), jaccardCore(tq, tr));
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
    if (hasWordTiming(r)) s += 10;
    const sung = named ? norm(r.trackName) : tq;
    if (!r.instrumental && sung.length >= 3) {
      const lt = lyricsText(r);
      if (lt.includes(sung)) s += 15;
      else if ([...tokens(sung)].every((w) => w.length < 3 || lt.includes(w))) s += 8;
      else s -= 10;
    }
    if (duration > 0 && r.duration) {
      const d = Math.abs(r.duration - duration);
      s += d <= 2 ? 15 : d <= 5 ? 5 : d <= 15 ? -15 : -45;
    }
    if (overruns(r, duration)) s -= 60;
    return s;
  }
  function inBrackets(asked, trackName) {
    const want = norm(trackName);
    if (want.length < 2) return false;
    return [...String(asked || "").matchAll(/[\(\[]([^\(\)\[\]]+)[\)\]]/g)].some((m) => norm(m[1]) === want && !variantOf(`x (${m[1]})`) && !m[0].match(NOISE) && !m[0].match(FEAT));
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
  function parseTTML(src, lineOnly = false) {
    const at = src.search(/<body[\s>]/i);
    const out = [];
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
          const agent = attr(m[0], "ttm:agent");
          line = t == null ? null : { t, end: seconds(attr(m[0], "end")), pieces: [], ...agent && /^v\d{1,4}$/.test(agent) ? { agent } : {} };
          open = [];
          spaceNext = false;
          bgOpen = false;
          if (selfClosed) line = null;
        } else if (line) {
          const text = cleanText(line.pieces.map((p) => p.text).join(""));
          const timed = line.pieces.filter((p) => p.t != null);
          const words = !lineOnly && timed.length && !(line.pieces.length === 1 && /\s/.test(line.pieces[0].text.trim())) ? line.pieces.map((p) => ({ t: p.t, end: p.end, text: p.text })) : null;
          if (text) out.push({ t: line.t, end: line.end, text, words, ...line.agent ? { agent: line.agent } : {} });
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
        ...l.words ? { words: l.words.map((w) => ({ text: w.text, start_ms: ms(w.t), end_ms: ms(w.end) })) } : {}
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
    const singers = new Set(lines.map((l) => l.agent).filter((a) => a && a !== "v1000"));
    credit.detailed = credit.timing === "syllable" || singers.size > 1 || /ttm:role=["']x-bg/.test(d.lyrics);
    return { ...base, lyricsfile: toLyricsfile(lines), hasWordSync: credit.timing !== "line" };
  }
  var uni = (r) => !!r.unison && !r.unison.api;
  var api = (r) => !!r.unison && !!r.unison.api;
  var vetted = (r) => r.unison.confidence !== "low";
  var LYRICS_PRIORITY = [
    ["Unison: timed by word or syllable", (r) => uni(r) && hasWordTiming(r) && vetted(r)],
    ["Unison: few votes so far, but timed by syllable, or marking the singers or background vocals", (r) => uni(r) && hasWordTiming(r) && !!r.unison.detailed],
    ["Better Lyrics: timed by word or syllable", (r) => api(r) && hasWordTiming(r)],
    ["LRCLIB: timed by word", (r) => !r.unison && hasWordTiming(r) && !r.fit],
    ["Unison: timed by word or syllable, few votes so far", (r) => uni(r) && hasWordTiming(r)],
    ["Unison: timed by line", (r) => uni(r) && hasSynced(r) && vetted(r)],
    ["Better Lyrics: timed by line", (r) => api(r) && hasSynced(r)],
    ["LRCLIB: timed by line", (r) => !r.unison && hasSynced(r) && !r.fit],
    ["Unison: timed by line, few votes so far", (r) => uni(r) && hasSynced(r)],
    ["LRCLIB: another version’s timing, fitted to this one", (r) => !r.unison && hasSynced(r)],
    ["LRCLIB: not timed, or instrumental", (r) => !r.unison && hasAny(r)],
    ["Unison: not timed", (r) => uni(r) && hasAny(r)]
  ];
  var FIRST_API = LYRICS_PRIORITY.findIndex(([name]) => name.startsWith("Better Lyrics"));
  var FIRST_LRCLIB = LYRICS_PRIORITY.findIndex(([name]) => name.startsWith("LRCLIB"));
  function rankOf(r) {
    const i = r ? LYRICS_PRIORITY.findIndex(([, fits]) => fits(r)) : -1;
    return i < 0 ? Infinity : i;
  }
  function chooseLyrics(u, l, duration) {
    const usable = (r) => r && !(r.unison && overruns(r, duration)) ? r : null;
    const a = usable(u), b = usable(l);
    return rankOf(a) < rankOf(b) ? a : b;
  }
  var unisonPage = (c) => "song/" + encodeURIComponent(c.video) + (c.id ? "?variantId=" + c.id : "");
  var unisonCurator = (c) => "curator/" + encodeURIComponent(c.key);
  function nameToAsk(m) {
    const lead = cleanText(m.artist).replace(/\s*-\s*topic$/i, "").replace(/vevo$/i, "").trim().split(/\s*(?:,|&|\bfeat\.?|\bft\.?|\bfeaturing\b)\s*/i)[0];
    const all = candidates(m.title, m.artist).filter((c) => c.a);
    return all.filter((c) => norm(c.a) === norm(lead)).pop() || all[0] || null;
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
      const m = { ...media }, key = "unison3|" + (m.videoId || norm(m.artist) + "|" + norm(m.title));
      const saved = this.store.get(key);
      if (saved && saved.r) {
        if (this.now() - saved.at > RECHECK_MS) void this.look(m, media, key, saved, new AbortController().signal).catch(() => null);
        return saved.r;
      }
      return this.look(m, media, key, null, signal).catch(() => null);
    }
    async look(m, live, key, saved, signal) {
      if (m.videoId) {
        const a2 = await this.get({ v: m.videoId }, saved && saved.by === "video" ? saved.etag : "", signal);
        const r2 = this.keep(a2, "video", key, saved, null);
        if (r2) return r2;
      }
      if (!(live.duration > 0)) await lengthKnown(live, signal, this.durationWaitMs, this.now);
      const duration = live.duration > 0 ? Math.round(live.duration) : 0;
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
    const timing = timingOf(lines);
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
      unison: credit
    };
  }
  var LOOK_VERSION = 2;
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
    /** Set by the host: how to ask, when something other than this page has to. */
    useFetch(fetch) {
      this.fetchFn = fetch;
    }
    /** Its lyrics for this song, or null. Never fails: without it, the other sources' answers stand. */
    async find(media, signal) {
      if (!media.title || !media.artist) return null;
      const m = { ...media }, key = "betterapi|" + (m.videoId || norm(m.artist) + "|" + norm(m.title));
      const saved = this.store.get(key);
      if (saved && (saved.r || saved.v === LOOK_VERSION) && this.now() - saved.at < (saved.r ? KEEP_MS : MISS_MS)) return saved.r;
      try {
        return await this.look(m, media, key, signal, saved);
      } catch {
        return saved ? saved.r : null;
      }
    }
    async look(m, live, key, signal, saved) {
      if (this.now() < this.pauseUntil) return saved ? saved.r : null;
      if (!(live.duration > 0)) await lengthKnown(live, signal, this.durationWaitMs, this.now);
      const duration = live.duration > 0 ? Math.round(live.duration) : 0;
      const c = duration && !signal.aborted ? nameToAsk(m) : null;
      if (!c) return saved ? saved.r : null;
      const params = { s: c.t, a: c.a, d: String(duration) };
      let r = await this.ask(m.album ? { ...params, al: m.album } : params, m, duration, signal);
      if (!r && m.album && !signal.aborted && this.now() >= this.pauseUntil) r = await this.ask(params, m, duration, signal);
      this.store.set(key, { at: this.now(), r, v: LOOK_VERSION });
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

  // src/gemini.ts
  var AI_MODELS = ["gemini-flash-lite-latest", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-flash-latest"];
  var AI_BIG_MODELS = ["gemini-flash-latest", "gemini-3.6-flash", "gemini-3.5-flash", "gemini-pro-latest"];
  var TR_MODELS = ["gemini-flash-lite-latest", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-flash-latest", "gemini-3.6-flash", "gemini-3.5-flash"];
  var EXPLAIN_MODELS = ["gemini-flash-latest", "gemini-3.6-flash", "gemini-3.5-flash", "gemini-flash-lite-latest", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
  var ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models/";
  var NAME_LIMIT_MS = 15e3;
  var TRANSLATE_LIMIT_MS = 45e3;
  var EXPLAIN_LIMIT_MS = 2e4;
  var BUSY_REST_MS = 30 * 60 * 1e3;
  var DAY_LIMIT_REST_MS = 60 * 60 * 1e3;
  var MINUTE_LIMIT_REST_MS = 60 * 1e3;
  var Gemini = class {
    key = "";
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
    get enabled() {
      return !!this.key;
    }
    // An overloaded model can take over a minute just to say so, so each gets a time limit, and one
    // that was just overloaded goes to the back of the line for a while.
    async call(body, models, limitMs, signal) {
      if (!this.key) return { problem: "No Gemini key" };
      if (this.now() < this.cooldownUntil) return { problem: this.problem || "Gemini is resting" };
      let limited = false, busy = false;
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
            this.busyUntil.set(m, this.now() + (/per ?day/i.test(txt) ? DAY_LIMIT_REST_MS : MINUTE_LIMIT_REST_MS));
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
        return { problem: this.problem = "Gemini rate limit, try again in a minute" };
      }
      return { problem: this.problem = busy ? "Gemini is overloaded, try again in a moment" : "No Gemini model available" };
    }
    /** Titles like "Artist - Song (Official Video)": up to 3 likely songs, best first. */
    async identify(meta, signal) {
      if (!this.key || this.now() < this.cooldownUntil) return [];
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
      if (out.model) this.model = out.model;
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
otherWords lists the words of that one line that are not ${lang}, judged word by word and not by the lines around it. Any variety or spelling of ${lang} (such as British or American English), slang, contractions and informal spellings are ${lang}, so they aren't listed, and neither are names or sounds like "oh oh". If otherWords is empty the translation is an empty string: never reword a line that is in ${lang}, even in a verse in another language. Don't skip, merge or move lines.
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
      }, models, TRANSLATE_LIMIT_MS);
      const want = norm(lang).split(" ")[0];
      const inLang = (name) => {
        const parts = String(name || "").split(/,|\/|&|\band\b|\bor\b/i).map((p) => norm(p).split(" ")[0]).filter(Boolean);
        return parts.length > 0 && parts.every((p) => p === want);
      };
      const build = (list, data) => {
        const m = { t: {}, language: String(data && data.language || ""), already: /* @__PURE__ */ new Set() };
        for (const e of data && Array.isArray(data.lines) ? data.lines : []) {
          const l = e && list[Number(e.n) - 1];
          if (!l) continue;
          const other = Array.isArray(e.otherWords) ? e.otherWords.filter((w) => norm(w) && norm(l).includes(norm(w))) : null;
          if (inLang(e.language) || other && !other.length) {
            m.already.add(l);
            continue;
          }
          const x = cleanText(e.translation || "");
          if (x && !sameLine(l, x)) m.t[l] = x;
        }
        return m;
      };
      const sameLang = (m) => norm(m.language).split(" ").includes(want);
      const out = await ask(lines, TR_MODELS);
      if (!out.data) return { problem: out.problem || "Translation failed" };
      let map = build(lines, out.data);
      if (!sameLang(map) && Object.keys(map.t).length < lines.length * 0.3) {
        const out2 = await ask(lines, AI_BIG_MODELS);
        if (out2.data) {
          const m2 = build(lines, out2.data);
          if (Object.keys(m2.t).length > Object.keys(map.t).length) map = m2;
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
      const wordsOf = (l) => norm(l).split(" ").filter(Boolean);
      const known = new Set([...map.already].flatMap(wordsOf));
      for (const l of Object.keys(map.t)) {
        const w = wordsOf(l);
        if (w.length && w.filter((x) => known.has(x)).length >= w.length * 0.8) delete map.t[l];
      }
      return { t: map.t, language: map.language };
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

  // src/held.ts
  var LONG_WORD_S = 1;
  var HELD_SHORT_S = 0.75;
  var HELD_SYLLABLE_S = 0.6;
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

  // wallpaper/sources.ts
  var api2 = {
    /** The two lookups, saving what they find in the wallpaper's cache. */
    create(store, o = {}) {
      return {
        unison: new Unison(store, { fetch: o.fetch, durationWaitMs: o.durationWaitMs }),
        betterApi: new BetterLyricsApi(store, { fetch: o.fetch, durationWaitMs: o.durationWaitMs })
      };
    },
    /** The app's translator: the same request to Gemini and the same reading of its answer.
        (The key is given with setKey and kept in memory only.) */
    translator(store, o = {}) {
      return new Gemini(store, { fetch: o.fetch });
    },
    chooseLyrics,
    rankOf,
    FIRST_API,
    FIRST_LRCLIB,
    priority: LYRICS_PRIORITY.map(([name]) => name),
    unisonPage,
    unisonCurator,
    UNISON_SITE: UNISON_API,
    heldWords
  };
  globalThis.LyricsSources = api2;
})();
