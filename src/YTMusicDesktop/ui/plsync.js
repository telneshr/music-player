'use strict';
// Linking a YouTube Music playlist with a Spotify playlist, two ways (2026-12-10). This file only decides:
// it is given both playlists as they are now, the link's memory of the last sync and of which songs are the
// same, and answers with a plan (what to add or take away on each side, what needs the person's okay, what
// is only on one service). It never reaches either service: the plan is carried out elsewhere, so it can be
// tested without touching a real playlist (tests/plsync.test.cjs).
//
// Rules (the person's choice, from Gemini's ideas):
// - Two ways, from the last sync: a song added on one side since then is added on the other; a song taken
//   away on one side since then is taken away on the other.
// - The first sync only adds: nothing is ever taken away before there is a last sync to compare with.
// - A song with no twin on the other service gets an "only on YouTube Music / only on Spotify" badge and is
//   never deleted because of that.
// - An unsure twin (`compare` says why: another length, a guest named on one side only, only a video…) waits for
//   the person's okay instead of being added. Someone else's recording of the song isn't even offered.
// - Taking away 5 or more songs on one side in one sync waits for the person's okay too.
// - Every applied step can be undone: undoSteps gives the steps that reverse them.
(function (root) {
  const DELETE_GUARD = 5;
  const SURE_SECONDS = 3;

  // Names compared the way telnes compares them elsewhere (app.js: foldName, coreTitle, artistsOf).
  const foldName = (s) => String(s || '').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const coreTitle = (t) => foldName(String(t || '').replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/\s+-\s+.*$/, ''));
  const artistsOf = (a) => String(a || '').split(/\s*(?:,|&|\+|\bx\b|\bfeat\.?|\bft\.?|\bwith\b|\band\b)\s*/i).map(foldName).filter(Boolean);
  // Does a found song have a guest this one doesn't? (As app.js: hasOtherGuest, which says how it decides.)
  const TITLE_GUEST = /[([]\s*(?:feat\.?|ft\.?|featuring|with)\s+([^)\]]+)|[\s-](?:feat\.|ft\.|featuring)\s+([^()[\]|]+)|\s-\s+with\s+([^()[\]|]+)/gi;
  const FROM_WORDS = /(?:\s[-–—]\s+|[([]\s*)from\s+[^()[\]]*/i;
  const JOINING = /^(?:and|und|et|the|feat|ft|featuring|with|topic|music|official|video|vevo|channel)$/;
  function hasOtherGuest(s, artist, title) {
    const known = foldName((s.artist || '') + ' ' + (s.title || '')), from = foldName((FROM_WORDS.exec(title) || [''])[0]);
    const guests = [...String(title || '').matchAll(TITLE_GUEST)].map((m) => (m[1] || m[2] || m[3]).split(/\s+-\s+/)[0])
      .filter((g) => !/\b(?:lyrics?|subtitles?|video|audio|translation|prevod(?:om)?|tekst(?:om)?)\b/i.test(g));
    if (artistsOf(s.artist).length > 1) guests.push(String(artist || ''));
    return guests.join(' ').normalize('NFC').split(/[^\p{L}\p{N}]+/u).map(foldName)
      .some((w) => w.length > 1 && !JOINING.test(w) && !known.includes(w) && !from.includes(w));
  }
  // Either side may be the one with the guest: there's no song playing here.
  const guestDiffers = (a, b) => hasOtherGuest(a, b.artist, b.title) || hasOtherGuest(b, a.artist, a.title);

  // ---------- is it the same song? ----------
  // The rules a song's twin is found by. A higher number: songs that had no twin by older rules are looked for once
  // more (plan), and answers kept from older rules aren't used (plcopy.js).
  const RULES = 2;
  // Names without accents, in Latin letters: "Đorđe" is "Djordje" or "Dorde" elsewhere, "Луда за тобом" "Luda za tobom".
  const LETTERS = { đ: 'd', ð: 'd', ø: 'o', ł: 'l', ß: 'ss', æ: 'ae', œ: 'oe', ı: 'i', þ: 'th', λ: '',
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', ђ: 'd', е: 'e', ж: 'z', з: 'z', и: 'i', ј: 'j', й: 'j', к: 'k', л: 'l', љ: 'lj', м: 'm', н: 'n', њ: 'nj', о: 'o',
    п: 'p', р: 'r', с: 's', т: 't', ћ: 'c', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'c', џ: 'dz', ш: 's', щ: 'sc', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'ju', я: 'ja' };
  // (Two lists of 500 songs are 250000 comparisons: what's made of a name is kept.)
  const memo = (fn) => { const had = new Map(); return (s) => { let v = had.get(s); if (v === undefined) { if (had.size > 20000) had.clear(); v = fn(s); had.set(s, v); } return v; }; };
  const latin = (s) => String(s || '').normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replace(/[^\x00-\x7f]/g, (c) => (c in LETTERS ? LETTERS[c] : c));
  const flat = (s) => latin(s).replace(/(^|\s)(?:and|&|\+)(?=\s)/g, '$1').replace(/[^\p{L}\p{N}]/gu, '').replace(/dj/g, 'd');
  // "The Black Eyed Peas" and "Black Eyed Peas", "Roomie Video Music" and "Roomie".
  const nameOf = (a) => flat(latin(a).trim().replace(/^the\s+/, '').replace(/(?:\s+(?:official|video|music|vevo|channel|tv|topic)|\s+-\s+topic)+$/, '').replace(/(?<=\w)vevo$/, '')) || flat(a);
  const namesIn = memo((a) => String(a || '').split(/\s*(?:,|&|\+|\bx\b|\bfeat\.?|\bft\.?|\bwith\b|\band\b)\s*/i).map(nameOf).filter(Boolean));
  const whole = memo((a) => String(a || '').split(/\s*,\s*/).map(nameOf).filter(Boolean)); // ("Earth, Wind & Fire" in both ways)
  const guestsIn = (t) => [...String(t || '').matchAll(TITLE_GUEST)].map((m) => (m[1] || m[2] || m[3]).split(/\s+-\s+/)[0])
    .filter((g) => !/\b(?:lyrics?|subtitles?|video|audio|translation|prevod(?:om)?|tekst(?:om)?)\b/i.test(g));

  // What a title says beside the name itself: in brackets, or after " - ".
  const beside = (t) => [...String(t || '').replace(TITLE_GUEST, ' ').matchAll(/[([]([^)\]]*)[)\]]|\s[-–—]\s+([^([]*)/g)].map((m) => m[1] || m[2] || '').join(' ');
  // Words there that say nothing about which recording it is.
  const PLAIN = /^(?:official|video|audio|lyrics?|lyric|music|visuali[sz]er|remaster(?:ed)?|version|versao|single|album|original|radio|main|edit|mix|explicit|clean|mono|stereo|hd|hq|4k|\d{4}|from|the|of|and|a|series|with)$/;
  const wordsOf = (t) => latin(t).replace(/[’'`]/g, '').split(/[^\p{L}\p{N}]+/u).filter((w) => w && !PLAIN.test(w));
  // Other recordings of a song: never taken for it, nor offered. "Radio edit" and the like aren't: only their length differs.
  const OTHER = [['remix', /\b(?:remix(?:es|ed)?|rmx|bootleg|mash-?up|rework(?:ed)?|flip|re-?edit|hardstyle|hardcore|techno|reggaeton|drill|phonk|vip)\b/i],
    ['live', /\blive\b|\bunplugged\b|\bin concert\b/i], ['acoustic', /\bacoustic\b/i], ['instrumental', /\binstrumentals?\b/i], ['karaoke', /\bkaraoke\b|\bplayback\b/i],
    ['slowed', /\bslowed\b|\breverb\b/i], ['sped', /\bsped\b|\bspeed(?:ed)?\b/i], ['nightcore', /\bnightcore\b/i], ['cover', /\bcover(?:ed)?\b|\btribute\b/i], ['lofi', /\blo-?fi\b/i], ['8bit', /\b8-?bit\b/i]];
  // A mix with a name of its own ("ARTBAT x David Guetta Mix") is a remix; "Original Mix", "Radio Mix" aren't.
  const NAMED_MIX = /([\p{L}\p{N}.’'-]+)\s+mix\b/iu, OWN_MIX = /^(?:original|radio|single|album|main|video|extended|full|long|short|club|7|12|stereo|mono)$/i;
  // Still the song, but another take of it: offered, never taken by itself.
  const TAKES = [['extended', /\bextended\b|\bclub mix\b/i], ['demo', /\bdemo\b/i], ['stripped', /\bstripped\b|\bpiano\b|\borchestral\b|\bsymphonic\b|\ba ?cap+ella\b/i], ['size', /\b(?:anime|tv) size\b/i],
    ['again', /\bre-?record(?:ed|ing)\b/i],
    // ("Spanish Version", "Taylor's Version", "Eurovision Version": any that isn't just how it came out.)
    ['version', /(?<![\p{L}\p{N}’'-])(?!(?:single|album|radio|original|main|video|full|short|long|studio|explicit|clean|lyrics?|international|deluxe|remaster(?:ed)?|cd|lp|ep|mono|stereo|7|12)\b)[\p{L}\p{N}’'-]+\s+(?:version|verzija)\b|\bversi[oó]n en\b/iu]];
  const LIVE_ALBUM = /^live$|\blive (?:at|from)\b|^live (?:in|on)\b|[([:–—-]\s*live\b|\bunplugged\b|\bin concert\b/i;
  // Copies made to sing to, to study to or to sell under the song's name, by who made them or where they are.
  const COPY = /karaoke|tribute|\blo-?fi\b|nightcore|\b8-?bit\b|(?:made famous|originally performed|made popular) by|in the style of|\bcovers?\b|music box/i;
  function recording(s) {
    const said = beside(s.title), mix = NAMED_MIX.exec(said), others = new Set(OTHER.filter(([, re]) => re.test(said)).map(([k]) => k));
    if (mix && !OWN_MIX.test(mix[1])) others.add('remix');
    if (LIVE_ALBUM.test(s.album || '')) others.add('live');
    if (COPY.test(`${s.artist || ''} ${s.album || ''}`)) others.add('copy');
    return { others, takes: new Set(TAKES.filter(([, re]) => re.test(said)).map(([k]) => k)), said: new Set(wordsOf(said)) };
  }
  const equal = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

  // Another name the song has, in brackets: not a guest, what it's from, or which recording it is. (As app.js: secondNames.)
  const NOT_A_NAME = /^(?:feat|ft|featuring|with|w|from|by|prod|produced|inspired|theme)\b|\b(?:live|version|edit|mix|video|audio|visuali[sz]er|lyrics?|remaster(?:ed)?|soundtrack|ost|part|pt|vol|bonus|explicit|clean|mono|stereo)\b/i;
  const secondNames = (t) => [...String(t || '').matchAll(/[([]([^)\]]*)[)\]]/g)].map((m) => m[1].trim())
    .filter((n) => flat(n).length > 2 && wordsOf(n).length && !NOT_A_NAME.test(n) && !OTHER.some(([, re]) => re.test(n)) && !TAKES.some(([, re]) => re.test(n))).slice(0, 2);
  const bare = (t) => String(t || '').replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/\s+[-–—]\s+.*$/, '').trim();
  // A video is often called "Artist - Song": the name is what comes after.
  function titleIn(s, other) {
    const m = /^([^()[\]]{2,60}?)\s+[-–—|]\s+(.+)$/.exec(String(s.title || ''));
    const who = m && [...namesIn(m[1]), ...whole(m[1])], known = who && [...namesIn(s.artist), ...whole(s.artist), ...namesIn(other.artist), ...whole(other.artist)];
    return who && who.length && known.includes(who[0]) ? { title: m[2], by: m[1] } : { title: String(s.title || ''), by: '' };
  }
  const starred = (a, b) => new RegExp('^' + a.split(/\*+/).map(flat).join('\\p{L}{1,5}') + '$', 'u').test(flat(b)); // ("F**k")
  /** 'same', 'second' (one is the other's second name), 'script' (written in other letters, so nobody knows) or ''. */
  const nameParts = memo((t) => ({
    x: flat(bare(t)), all: flat(wordsOf(t.replace(TITLE_GUEST, ' ')).join(' ')), second: secondNames(t).map(flat), stars: /\p{L}\*+/u.test(bare(t)),
    other: /[^\x00-\x7f]/.test(bare(t).normalize('NFKD').replace(/[\p{M}\p{P}\p{S}]/gu, '')) && !/\p{Script=Latin}/u.test(bare(t)),
  }));
  function sameTitle(a, b) {
    const A = nameParts(a), B = nameParts(b), x = A.x, y = B.x;
    if ((x && x === y) || (A.all && A.all === B.all) || (A.stars && starred(bare(a), bare(b))) || (B.stars && starred(bare(b), bare(a)))) return 'same';
    if (!x && !y && flat(a) && flat(a) === flat(b)) return 'same';
    if (A.second.includes(y) || B.second.includes(x)) return 'second';
    return A.other !== B.other ? 'script' : '';
  }

  const SECOND_NAME_LONGER = 30; // (uploads named that way often have something spoken before or after the song)
  /**
   * How `cand` (on the other service) compares to `song`: null (another song), or { kind: 'sure' | 'unsure', why, score }.
   * `why` it isn't sure: 'video' (only the artist's video), 'take' (an extended one, another language…), 'length' (or it isn't known), 'guest',
   * 'artist' (someone else's, but it names the artist), 'name' (its name is written in other letters).
   */
  function compare(song, cand) {
    if (!song || !cand) return null;
    const A = titleIn(song, cand), B = titleIn(cand, song), name = sameTitle(A.title, B.title);
    if (!name) return null;
    const a = { ...song, title: A.title }, b = { ...cand, title: B.title };
    // Whose it is: the first artist of each has to be named by the other.
    // (A video's title says it: "Artist - Song" on a label's channel.)
    const whose = (s, by) => [...namesIn(by), ...whole(by), ...namesIn(s.artist), ...whole(s.artist)];
    const mine = whose(song, song.video ? A.by : ''), theirs = whose(cand, '');
    const said = (s, by) => [...namesIn(by), ...guestsIn(s.title).flatMap(namesIn)];
    const shared = mine.some((n) => theirs.includes(n)) || (!!A.by && namesIn(A.by).some((n) => theirs.includes(n)));
    const inAll = (n, list, s, by) => list.includes(n) || said(s, by).includes(n);
    const sameMain = shared && inAll(mine[0], theirs, b, B.by) && (inAll(theirs[0], mine, a, A.by));
    // ("TALI" and "Tali Golergant".)
    const part = (x, y) => { const n = latin(x).split(/[^\p{L}\p{N}]+/u).filter(Boolean), all = latin(y).split(/[^\p{L}\p{N}]+/u); return n.join('').length >= 4 && n.every((w) => all.includes(w)); };
    const one = (s) => String(s.artist || '').split(/\s*,\s*/)[0], alike = !shared && (part(one(song), one(cand)) || part(one(cand), one(song)));
    const named = shared || alike || inAll(mine[0], theirs, b, B.by) || inAll(theirs[0], mine, a, A.by);
    // A video has to be on a channel with the artist's name ("CharliePuthVEVO", "Baka Prase pesme"): anyone calls theirs official.
    const main = whole(song.artist)[0] || '', titled = !!B.by && [...namesIn(B.by), ...whole(B.by)].some((n) => mine.includes(n));
    const own = shared || (titled && main.length > 4 && theirs.some((n) => n.startsWith(main)));
    if (!named || (cand.video && !own)) return null;

    const known = song.dur > 0 && cand.dur > 0, off = known ? Math.abs(song.dur - cand.dur) : 0, near = known && off <= SURE_SECONDS;
    const sameAlbum = !!song.album && !!cand.album && flat(bare(song.album)) === flat(bare(cand.album));
    const otherAlbum = !OTHER.some(([, re]) => re.test(song.album || '')) && OTHER.some(([, re]) => re.test(cand.album || '')); // ("Happier (Slowed + Reverb)" has the song too)
    const r = recording(a), q = recording(b);
    if (!equal(r.others, q.others)) {
      // (One service leaves "Remix" out where the album has only that one: "Light It Up" on "Peace Is the Mission: Extended".)
      const apart = [...r.others, ...q.others].filter((x) => !(r.others.has(x) && q.others.has(x)));
      if (!(known && near && sameAlbum && sameMain && apart.every((x) => x === 'remix'))) return null;
    }
    // Each says something the other doesn't: two remixes, "Creative Ending" and "Destructive Ending".
    const onlyMine = [...r.said].filter((w) => !q.said.has(w)).length, onlyTheirs = [...q.said].filter((w) => !r.said.has(w)).length;
    const differ = onlyMine > 0 && onlyTheirs > 0 && name !== 'second';
    if (differ && r.others.has('remix') && q.others.has('remix')) return null;
    const nums = (s) => (beside(s.title).match(/\b(?:part|pt\.?|vol\.?|no\.?|#)\s*(\d+|[ivx]+)\b/i) || [])[1] || '';
    if (nums(a) && nums(b) && nums(a).toLowerCase() !== nums(b).toLowerCase()) return null;

    let why = '';
    if (cand.video) why = 'video';
    else if (!shared || !sameMain) why = shared && !hasOtherMain(mine, theirs) ? 'guest' : 'artist';
    else if (name === 'script') why = 'name';
    else if (!equal(r.takes, q.takes)) why = 'take';
    else if (!near) why = 'length';
    else if (guestDiffers(a, b)) why = 'guest';
    else if (differ) why = 'take';
    if (why === 'artist' && !(known && near)) return null;
    if (name === 'script' && !(known && off <= 2 && shared)) return null;
    // (A song isn't twice as long as itself. A second name's upload may be a little longer than the song.)
    if (off > 60 && Math.min(song.dur, cand.dur) * 2 < Math.max(song.dur, cand.dur)) return null;
    if (name === 'second' && !near && off > SECOND_NAME_LONGER) return null;
    const score = (why ? 0 : 200) + (sameMain ? 60 : alike ? 45 : 0) + (sameAlbum ? (flat(song.album) === flat(cand.album) ? 10 : 7) : 0) - (cand.video ? 45 : 0) - (why === 'guest' ? 15 : 0) - (why === 'take' ? 20 : 0)
      - (name === 'same' ? 0 : name === 'second' ? 15 : 50) - Math.min(onlyMine + onlyTheirs, 5) - (otherAlbum ? 4 : 0) - (known ? Math.min(off, 60) : 12) - (cand.video && !shared ? 8 : 0);
    return { kind: why ? 'unsure' : 'sure', why, score };
  }
  // The first artist of one isn't among the other's at all, while the other's first is: a guest left out, or someone else's song?
  const hasOtherMain = (mine, theirs) => !mine.includes(theirs[0]);

  /** How sure it is that `cand` is the same song as `song`: 'sure', 'unsure' or null. */
  function likeness(song, cand) {
    const c = compare(song, cand);
    return c && c.kind;
  }

  /** The best twin among candidates: { kind: 'sure'|'unsure'|'none', song, why, others } (others: what else could be it, the likeliest first). */
  function judge(song, cands) {
    const all = (cands || []).map((c, i) => ({ c, i, how: compare(song, c) })).filter((x) => x.how).sort((a, b) => b.how.score - a.how.score || a.i - b.i);
    if (!all.length) return { kind: 'none', song: null, why: '', others: [] };
    return { kind: all[0].how.kind, song: all[0].c, why: all[0].how.why, others: all.slice(1).map((x) => ({ ...x.c, why: x.how.why })) };
  }

  /**
   * What to look for, one after the other until it's found: the song's name without "Radio Edit", its guests and
   * the like (these bring other songs up), then a second name in brackets, or the bare name.
   */
  function wordsFor(song) {
    const first = String(song.artist || '').split(/\s*,\s*/)[0], { title, by } = titleIn(song, song);
    const r = recording({ title }), keep = r.others.size || r.takes.size;
    const name = title.replace(TITLE_GUEST, (m) => (/^\s-/.test(m) ? ' ' : ' ')).replace(/[([]\s*[)\]]|\s[)\]](?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
    const main = keep ? name : bare(title) || title;
    return [...new Set([main, ...secondNames(title), keep ? bare(title) : name].filter(Boolean).map((n) => `${n} ${by || first}`.trim().slice(0, 200)))].slice(0, 3);
  }

  /** Songs already on both sides, paired: first the pairs the link remembers, then sure look-alikes. */
  function pairUp(yt, sp, known) {
    const pairs = [], ytLeft = new Map(yt.map((s) => [s.id, s])), spLeft = new Map(sp.map((s) => [s.id, s]));
    for (const [y, s] of known || []) {
      if (ytLeft.has(y) && spLeft.has(s)) { pairs.push([y, s]); ytLeft.delete(y); spLeft.delete(s); }
    }
    for (const a of [...ytLeft.values()]) {
      const j = judge(a, [...spLeft.values()]);
      if (j.kind === 'sure') { pairs.push([a.id, j.song.id]); ytLeft.delete(a.id); spLeft.delete(j.song.id); }
    }
    return { pairs, ytOnly: [...ytLeft.values()], spOnly: [...spLeft.values()] };
  }

  /**
   * The plan for one sync.
   *   now:  { yt: [{id, setVideoId?, title, artist, album, dur}], sp: [{id, title, artist, album, dur}],
   *           gone: [videoId] (still in the YouTube Music one, but it can't be played any more; '': one whose id isn't known),
   *           nameless: how many entries of the Spotify one aren't songs telnes can name (own files, or songs Spotify took away) }
   *   link: { pairs: [[videoId, trackId]], last: { yt: [videoId], sp: [trackId] } | null,
   *           lonely: { yt: [videoId], sp: [trackId] } (looked for before, no twin), rules (which rules they were
   *           looked for with), skipped: { yt, sp } (the person said no to what was found), okayed: { remove: bool },
   *           again: true (look for all of those once more) }
   * Answers { steps, needTwin, okay, lonely, pairs }:
   *   steps:    sure steps to do now: {op: 'add'|'remove', side: 'yt'|'sp', song, because}
   *   needTwin: songs to look up on the other service before their add can be planned ({side, song}:
   *             side is where the twin is wanted); give the answers to withTwins.
   *   okay:     steps waiting for the person: {op, side, song, twinOf?, why: 'unsure'|'manyRemoved', about, others}
   *             (op 'pair': both are there already, only that they are the same song is to be remembered)
   *   lonely:   songs only on one service ({side, song}: side is where the song is).
   */
  function plan(now, link) {
    const yt = now.yt || [], sp = now.sp || [];
    const last = link && link.last ? link.last : null;
    const { pairs, ytOnly, spOnly } = pairUp(yt, sp, link && link.pairs), gone = now.gone || [];
    // (One that can't be played any more is still in the playlist, so its twin isn't alone.)
    for (const [y, s] of (link && link.pairs) || []) {
      const at = gone.includes(y) ? spOnly.findIndex((x) => x.id === s) : -1;
      if (at >= 0) { pairs.push([y, s]); spOnly.splice(at, 1); }
    }
    const steps = [], okay = [], needTwin = [], lonely = [];
    // (Songs without a twin by older rules are looked for once more; an older link has no `skipped` either, so
    // what was said no to then is offered again too.)
    const before = (side) => (link && !link.again ? [...(link.rules === RULES ? (link.lonely || {})[side] || [] : []), ...((link.skipped || {})[side] || [])] : []);
    const lonelyBefore = { yt: new Set(before('yt')), sp: new Set(before('sp')) };
    const pairOf = { yt: new Map(), sp: new Map() };
    for (const [y, s] of (link && link.pairs) || []) { pairOf.yt.set(y, s); pairOf.sp.set(s, y); }
    for (const [y, s] of pairs) { pairOf.yt.set(y, s); pairOf.sp.set(s, y); }

    // Taken away on one side since the last sync: take its twin away on the other (if it's still there).
    const removals = { yt: [], sp: [] };
    if (last) {
      const ytNow = new Set([...yt.map((s) => s.id), ...gone]), spNow = new Set(sp.map((s) => s.id));
      const spById = new Map(sp.map((s) => [s.id, s])), ytById = new Map(yt.map((s) => [s.id, s]));
      // (Another version of it is there instead: put there by the person, or YouTube Music gave the song a new id. Its twin stays.)
      const has = { yt: new Set(pairs.map(([y]) => y)), sp: new Set(pairs.map(([, s]) => s)) };
      for (const y of last.yt || []) {
        if (ytNow.has(y)) continue;
        const twin = pairOf.yt.get(y);
        if (twin && spById.has(twin) && !has.sp.has(twin)) removals.sp.push(spById.get(twin));
      }
      for (const s of last.sp || []) {
        if (spNow.has(s)) continue;
        const twin = pairOf.sp.get(s);
        if (twin && ytById.has(twin) && !has.yt.has(twin)) removals.yt.push(ytById.get(twin));
      }
    }
    // (A song removed on one side is not added back from the other.)
    const goneYt = new Set(removals.yt.map((s) => s.id)), goneSp = new Set(removals.sp.map((s) => s.id));
    for (const side of ['yt', 'sp']) {
      const list = removals[side];
      // (A playlist that shows no songs at all may not have been read right, and a song that can't be played any more and
      // has no id may be the one that looks taken away: then the person decides about each. The same with more entries on
      // Spotify than last time that have no name.)
      const doubt = side === 'sp' ? !yt.length || gone.includes('') : !sp.length || (now.nameless || 0) > ((last && last.nameless) || 0);
      const many = (list.length >= DELETE_GUARD || doubt) && !(link && link.okayed && link.okayed.remove);
      for (const song of list) {
        const step = { op: 'remove', side, song, because: 'removedOnOther' };
        if (many) okay.push({ ...step, why: 'manyRemoved' }); else steps.push(step);
      }
    }

    // On one side only: new since the last sync (or the first sync) → add its twin on the other side.
    // Older ones that were on one side only already stay lonely (looked for before, no twin).
    const lastSet = { yt: new Set((last && last.yt) || []), sp: new Set((last && last.sp) || []) };
    for (const [side, other, only] of [['yt', 'sp', ytOnly], ['sp', 'yt', spOnly]]) {
      for (const song of only) {
        if ((side === 'yt' ? goneYt : goneSp).has(song.id)) continue;
        // Its twin was on the other side and was taken away there since: this song goes too (planned above),
        // so it isn't added back.
        if (last && lastSet[side].has(song.id) && pairOf[side].has(song.id)) continue;
        if (lonelyBefore[side].has(song.id)) { lonely.push({ side, song }); continue; }
        needTwin.push({ side: other, song });
      }
    }
    // Neither is surely the other, but they look alike (the album's one here, the radio edit there): asked about,
    // so the other side doesn't get the song a second time.
    for (const n of needTwin.filter((x) => x.side === 'yt')) {
      const theirs = needTwin.filter((x) => x.side === 'sp').map((x) => x.song), j = judge(n.song, theirs);
      if (!j.song || j.why === 'artist') continue;
      okay.push({ op: 'pair', side: 'yt', song: j.song, twinOf: n.song, why: 'unsure', about: j.why, others: [] });
      needTwin.splice(needTwin.indexOf(n), 1);
      needTwin.splice(needTwin.findIndex((x) => x.song === j.song), 1);
    }
    const have = { yt: new Set(yt.map((s) => s.id)), sp: new Set(sp.map((s) => s.id)) };
    return { steps, needTwin, okay, lonely, pairs, have, skipped: (link && link.skipped) || { yt: [], sp: [] } };
  }

  /**
   * Adds the twins looked up to a plan: answers is a Map from the song's id to the candidates found on the
   * other service ([] for none). Sure twins become add steps, unsure ones wait for an okay, none: lonely.
   * A song already on that side is never added there again (the search finds it too), nor one found for two
   * songs: it goes to the one it's surely the same as.
   */
  function withTwins(p, answers) {
    const steps = p.steps.slice(), okay = p.okay.slice(), lonely = p.lonely.slice();
    const taken = { yt: new Set((p.have && p.have.yt) || []), sp: new Set((p.have && p.have.sp) || []) };
    const look = ({ side, song }) => {
      const j = judge(song, (answers.get(song.id) || []).filter((c) => !taken[side].has(c.id)));
      if (j.song) taken[side].add(j.song.id);
      return j;
    };
    const surely = new Map();
    for (const n of p.needTwin) {
      const free = (answers.get(n.song.id) || []).filter((c) => !taken[n.side].has(c.id));
      if (judge(n.song, free).kind === 'sure') surely.set(n, look(n));
    }
    for (const n of p.needTwin) {
      const { side, song } = n, j = surely.get(n) || look(n);
      const from = side === 'yt' ? 'sp' : 'yt';
      if (j.kind === 'sure') steps.push({ op: 'add', side, song: j.song, twinOf: song, because: 'addedOnOther' });
      else if (j.kind === 'unsure') okay.push({ op: 'add', side, song: j.song, twinOf: song, because: 'addedOnOther', why: 'unsure', about: j.why, others: j.others });
      else lonely.push({ side: from, song });
    }
    return { ...p, steps, okay, lonely, needTwin: [] };
  }

  /**
   * The link's memory after the steps done: what both sides hold now, the pairs and the lonely songs. `declined`:
   * the unsure ones the person didn't want; they aren't offered again unless asked for.
   */
  function remember(now, p, done, declined = []) {
    const yt = new Map((now.yt || []).map((s) => [s.id, s])), sp = new Map((now.sp || []).map((s) => [s.id, s]));
    const pairs = new Map(p.pairs.map(([y, s]) => [y, s]));
    for (const st of done) {
      const map = st.side === 'yt' ? yt : sp;
      if (st.op === 'pair') pairs.set(st.song.id, st.twinOf.id);
      else if (st.op === 'add') {
        map.set(st.song.id, st.song);
        if (st.twinOf) { if (st.side === 'yt') pairs.set(st.song.id, st.twinOf.id); else pairs.set(st.twinOf.id, st.song.id); }
      } else map.delete(st.song.id);
    }
    // (Pairs are kept for songs on either side, so a removal later still finds its twin.)
    const keep = [...pairs].filter(([y, s]) => yt.has(y) || sp.has(s));
    // (One the person found a twin for by hand isn't alone any more, nor skipped.)
    const paired = { yt: new Set(keep.map(([y]) => y)), sp: new Set(keep.map(([, s]) => s)) };
    const alone = (side, map, ids) => [...new Set(ids)].filter((id) => map.has(id) && !paired[side].has(id));
    const no = (side) => declined.filter((d) => d.why === 'unsure' && d.twinOf).flatMap((d) => (d.side !== side ? [d.twinOf.id] : d.op === 'pair' ? [d.song.id] : []));
    const skipped = { yt: alone('yt', yt, [...((p.skipped || {}).yt || []), ...no('yt')]), sp: alone('sp', sp, [...((p.skipped || {}).sp || []), ...no('sp')]) };
    const lonely = (side, map) => alone(side, map, p.lonely.filter((l) => l.side === side).map((l) => l.song.id)).filter((id) => !skipped[side].includes(id));
    return {
      pairs: keep,
      last: { yt: [...new Set([...yt.keys(), ...(now.gone || []).filter((id) => id && pairs.has(id))])], sp: [...sp.keys()], ...(now.nameless ? { nameless: now.nameless } : {}) },
      lonely: { yt: lonely('yt', yt), sp: lonely('sp', sp) }, skipped, rules: RULES,
    };
  }

  /** The steps that reverse the ones done, last first. */
  function undoSteps(done) {
    return done.filter((st) => st.op !== 'pair').reverse().map((st) => ({ ...st, op: st.op === 'add' ? 'remove' : 'add', because: 'undo' }));
  }

  const api = { plan, withTwins, remember, undoSteps, judge, likeness, compare, wordsFor, secondNames, bare, pairUp, RULES, coreTitle, artistsOf, hasOtherGuest, DELETE_GUARD };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PlSync = api;
})(typeof window !== 'undefined' ? window : globalThis);
