// lex-links.js — the addresses and the phones in a text of Lex become links. ONE module for every surface that
// draws words: a bubble of a message and a notice (lex-message.js), a chat of an order and of a
// person (lex-profi.js), a news (lex-news.js), an answer of the teacher on the page and in the
// extension (lex-markdown.js). The look of a link is
// lex-links.css; the iPhone has the same rules in `LexLinks.swift`.
//
// Five things are a link:
//   «[caption](https://…)»  — the caption opens the address (the Profi agent and the models write so);
//   a bare address          — «https://…», «http://…» or «www.site.tld…», as a person pastes it in
//                             Telegram. It is shown as it is written and opens itself;
//   an address by its name  — «nikolaev-mentor.ru/1», «vc.ru», «t.me/x», «дом.рф» (Gennady 01.01.2027: «ссылки должны быть
//                             ссылками везде»). Opens over https. What is a name of a site — below, isSite;
//   a mail                  — «a@site.ru» opens a letter («mailto:»);
//   a phone                 — «+7 999 003-41-11», «+373 69 123 456», «8 (999) 003-41-11», «89990034111».
//                             It is shown as it is written and calls: «tel:+79990034111» (RFC 3966, the
//                             world's form, digits only). A press on the Mac calls through the iPhone
//                             (FaceTime), on the iPhone — the call itself, in a browser — what the system
//                             has for «tel:».
//
// What a phone is (Gennady's decision 30.11.2026: a phone in a chat calls, as in Telegram):
//   «+» and 10–15 digits (E.164), split by one space, a hyphen or brackets around a group — any country;
//   no «+» — only the Russian form: «8» or «7», then a code from 3, 4, 8 or 9 and 11 digits in all, written
//   together or in the groups of a phone (3-3-2-2, 3-3-4; the code may stand in brackets). «8…» calls as
//   «+7…», so it works from abroad too. Not after or before a letter, a digit or one of «_ @ . / : + -»:
//   a sum («15 000», «84 000 000 000», «+15 000 000 ₽»), a date («30.11.2026»), a time, a number of an order and a piece of
//   an address stay text. A dot is no separator: «8.999.003.41.11» stays text, as a date would.
//
// Where a bare address ends is the rule of GitHub's Markdown (GFM, «Autolinks (extension)»): it runs
// to a space or «<», then the punctuation of the sentence is taken off its end («.», «,», «?», «!»,
// «:», «;», «*», «_», «~», quotes, «…»), and a closing bracket with no opening one inside the address
// («(see https://a.b/c)»).
//
// What is the name of a site (01.01.2027; before it «site.ru» stayed text). The last word is a zone of the internet, as in
// Telegram (tdlib, MessageEntity.cpp: a list of zones) — and not of every zone alone, as Atlassian does (should-auto-linkify-
// tld.js: a zone that is also an ending of a file is no link). Checked on 150 days of Gennady's own texts:
//   ZONES       a zone of sites: the name alone is a link — «vc.ru», «claude.ai», «intervals.icu»;
//   ZONES_PATH  a word of code or an ending of a file too («response.id», «chrome.storage», «README.md», «build.sh»): a link
//               only with a path after it — «taplink.at/x», «point.md/ru»; an ending of a file (ZONES_FILE) — when
//               the path is no file itself («README.md/CLAUDE.md»);
//   SITES       two names of sites in a zone of files Gennady reads: «point.md», «999.md».
// «т.д», «file.txt», «v1.672.0» have no zone. «it.It was» is two sentences: a zone with a capital is one only where all
// of the name is in capitals («ДОМ.РФ») or the zone is no word («Mail.Ru»).
//
// It builds nodes, never HTML, and has no need of a browser: `pieces` and `bare` are plain functions
// (dev-tools/test-lex-links.mjs).
(function (global) {
  'use strict';
  if (global.LexLinks) return;

  const LETTER = '\\p{L}\\p{N}';
  // Not after a letter, a digit or one of «_ @ . / : -»: «mail@www.site.ru» and «xhttps://» are no start.
  // An address ends before «](»: a text shown to the letter may hold «[https://a.b/c](https://a.b/c)».
  const PATH_SRC = '(?:(?!\\]\\()[^\\s<>])';
  const BARE_SRC = `(?<![${LETTER}_@./:\\-])(?:https?:\\/\\/(?=[${LETTER}\\[])|www\\.(?=[${LETTER}\\-]+\\.[${LETTER}]))${PATH_SRC}+`;
  // The name of a site: words with dots, the last one of letters, then a port and a path. Not inside a word, a mail, a path
  // or a longer name; a hyphen before it is the mark of a list («-site.ru»), not a part of a word. isSite decides.
  const SITE_SRC = `(?<![${LETTER}_@./\\\\]|[${LETTER}_@./\\\\-]-)(?:[${LETTER}][${LETTER}-]*\\.)+(?:xn--[a-z0-9]+|\\p{L}{2,})(?![${LETTER}_@-]|\\.[${LETTER}])(?::\\d{2,5}(?!\\d))?(?:(?:\\/|[?#](?=[A-Za-z0-9_%]))${PATH_SRC}*)?`;
  const MAIL_SRC = `(?<![${LETTER}_.+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}(?![${LETTER}_@-])`;
  const MD_SRC = '\\[([^\\]\\n]+)\\]\\((https?:\\/\\/[^\\s)]+)\\)';
  // A phone as it may be written: «+» or «7»/«8», then digits, one space (a no-break one too) or a hyphen
  // between them, a group in brackets. Whether it is a phone the digits decide (phoneAt).
  const PHONE_SRC = `(?<![${LETTER}_@./:+\\-])(?:\\+\\d|[78])(?:\\d|[ \\u00A0\\-]?\\(\\d{1,5}\\)|[ \\u00A0\\-](?=[\\d(]))*(?![${LETTER}_@/+%₽$€]|[.,\\-]\\d| ?[%₽$€])`;
  // «Https://» too: the keyboard of a phone writes the first letter of a message as a capital.
  const ADDRESS = new RegExp(`${BARE_SRC}|${SITE_SRC}`, 'giu');
  const PHONE = new RegExp(PHONE_SRC, 'gu');
  const allOf = (caption) => new RegExp(`${caption}|(${MAIL_SRC})|${BARE_SRC}|${SITE_SRC}|(${PHONE_SRC})`, 'giu');
  const ALL = allOf(MD_SRC);
  const LETTERS = allOf('(?!)()()');   // no captions: the same groups, the first two never filled
  // The Russian form without «+»: the groups of a phone, not of a sum.
  const RU_LOCAL = /^[78][ \u00A0-]?(?:\(\d{3}\)|\d{3})[ \u00A0-]?\d{3}(?:[ \u00A0-]?\d{2}[ \u00A0-]?\d{2}|[ \u00A0-]?\d{4})$/;

  const TAIL = /[?!.,:;*_~'"«»“”‘’…]$/;
  const ENTITY = /&[A-Za-z0-9]+;$/;
  const PAIRS = { ')': '(', ']': '[', '}': '{' };

  function count(s, ch) {
    let n = 0;
    for (let i = s.indexOf(ch); i >= 0; i = s.indexOf(ch, i + 1)) n++;
    return n;
  }

  // The address without the punctuation of the sentence at its end.
  function trim(raw) {
    let s = raw;
    for (;;) {
      const entity = ENTITY.exec(s);
      if (entity) { s = s.slice(0, entity.index); continue; }
      if (TAIL.test(s)) { s = s.slice(0, -1); continue; }
      const open = PAIRS[s[s.length - 1]];
      if (open && count(s, s[s.length - 1]) > count(s, open)) { s = s.slice(0, -1); continue; }
      return s;
    }
  }

  // ── The name of a site ──
  // The same words stand in LexLinks.swift; dev-tools/test-lex-links.mjs holds the lists equal.
  const ZONES = new Set((
    // countries
    'ac ad ae af ag ai al am ao aq ar as at au aw ax az ba bb bd be bf bg bh bi bj bm bn bo br bs bt bv bw by bz ca cc cd cf cg '
    + 'ch ci ck cl cm cn co cr cu cv cw cx cy cz de dj dk dm do dz ec ee eg er es et eu fi fj fk fm fo fr ga gb gd ge gf gg gh gi gl '
    + 'gn gp gq gr gt gu gw gy hk hm hn hr ht hu ie il im in io iq ir is it je jm jo jp ke kg kh ki km kp kr kw ky kz la lb lc li '
    + 'lk lr ls lt lu lv ly ma mc me mg mh mk mn mo mp mq mr mt mu mv mw mx my mz na nc ne nf ng ni nl no np nr nu nz om pa pe pf pg '
    + 'ph pk pl pn pr pt pw qa re ro ru rw sa sb sc sd se sg si sj sk sl sm sn so sr ss st su sv sx sy sz tc td tg th tj tk tl tm tn '
    + 'to tr tt tv tw tz ua ug uk us uy uz va vc ve vg vi vn vu wf ws ye yt za zm zw '
    // the rest of the world
    + 'com net org info biz edu gov mil int pro mobi aero asia coop museum travel academy accountants agency apartments art auction '
    + 'band bank bar beauty beer berlin best bid bike blog boats boutique builders business buzz cafe camera camp capital car care '
    + 'careers cars casa cash casino catering center charity cheap church city claims clinic clothing cloud club coach codes coffee '
    + 'college community company computer construction consulting cooking cool country courses credit cruises dance dating deals dental '
    + 'dentist design dev diamonds diet digital direct directory discount doctor dog domains earth eco education energy engineer '
    + 'engineering enterprises equipment estate eus exchange expert exposed farm fashion film finance financial fish fishing fit '
    + 'fitness flights florist flowers football foundation fun fund furniture fyi gallery game games garden gift gifts glass global '
    + 'gmbh gold golf graphics gratis green group guide guru hair health healthcare hiphop hockey holdings holiday homes horse hospital '
    + 'hosting hotel house icu inc industries ink institute insurance insure international investments jewelry kids kitchen kiwi land '
    + 'law lawyer legal life lighting limited limo live llc loans lol london love ltd luxury makeup management market marketing markets '
    + 'mba media memorial moda moe money moscow movie music network news ninja nyc one ong online ooo organic paris partners parts party '
    + 'pet pharmacy photo photography photos pics pictures pink pizza place plumbing poker press productions promo properties property '
    + 'pub quest racing realty recipes red rehab rent rentals repair restaurant review reviews rich rip rocks rodeo sale salon school '
    + 'science security services sex sexy shoes shop shopping site ski soccer social software solar solutions space sport sru store '
    + 'studio study surf surgery sydney systems tatar tattoo tax taxi team tech technology tennis theater tickets tips tires today tokyo '
    + 'top tours town toys trade trading training tube university vacations ventures vet viajes video villas vin vip vision vodka '
    + 'voyage watch webcam website wedding wiki win wine works world wtf xyz yachts yoga zone '
    + 'рф рус москва онлайн сайт дети бел укр мкд срб мон қаз').split(' '));
  const ZONES_PATH = new Set((
    'id kn ms gm app audible audio bot box build call cards cat center channel chat click contact data date day deal delivery docs download '
    + 'email events express fail family fan fans farm fast feedback final financial fire fly font foo forum free gal here host hot how '
    + 'immo jobs lat lease link locker map men menu meet mom name navy new next now observer open page phone pin play plus post prime '
    + 'prod prof protection read ren report rest room run safe save search select sh show singles skin spot storage stream style sucks '
    + 'supplies supply support tab talk target tel theatre tools total trust vote voting voto web work wow you zero орг ком').split(' '));
  const ZONES_FILE = new Set('md py sh rs ps gs pm mm ml tf zip mov'.split(' '));
  const ZONES_TITLE = new Set('ru com net org su io рф'.split(' '));
  // The program «Lex.app» is no site, «brief.web.app» is: three words and more, and not a name of a program written from its
  // end («club.lexme.app»).
  const ZONES_HOSTED = new Set('app host page'.split(' '));
  const SITES = new Set('point.md 999.md'.split(' '));

  function isSite(host, path) {
    const words = host.split('.');
    const shown = words[words.length - 1];
    const zone = shown.toLowerCase();
    if (words.length < 2 || words.some((w) => w.endsWith('-') || w.length > 63)) return false;
    if (/^\d$/.test(words[words.length - 2])) return false; // «v1.0.dev»
    if (SITES.has(host.toLowerCase())) return true;
    const file = ZONES_FILE.has(zone);
    if (path.length > 1) {
      if (file) return !/\p{L}\p{Lu}/u.test(host) && !/\.[a-z]{1,5}$/i.test(path);
      return ZONES.has(zone) || ZONES_PATH.has(zone) || zone.startsWith('xn--');
    }
    if (shown !== zone && /\p{Ll}/u.test(host) && !ZONES_TITLE.has(zone)) return false;
    if (words.length > 2 && /^(?:com|org|net)$/.test(words[0])) return false; // «com.bdgt.online» names a program
    if (ZONES.has(zone) || zone.startsWith('xn--')) return true;
    return ZONES_HOSTED.has(zone) && words.length > 2 && !/\p{Lu}/u.test(host) && !/^(?:club|io|me|ru|dev)$/.test(words[0]);
  }

  // Where a shown address leads: its own scheme, or https.
  const hrefOf = (shown) => (/^https?:\/\//i.test(shown) ? shown.replace(/^https?/i, (x) => x.toLowerCase()) : `https://${shown}`);
  // The caption of a link is the address itself, with or without its scheme: «[claude.ai/code](https://claude.ai/code)».
  const nameOf = (address) => String(address).trim().replace(/^https?:\/\//i, '').replace(/\/$/, '');
  const same = (caption, href) => nameOf(caption) === nameOf(href);

  function addressAt(m) {
    const text = trim(m[0]);
    if (/^https?:\/\//i.test(m[0]) || /^www\./i.test(m[0])) {
      // Nothing but the scheme is left («https://.»): not an address.
      if (!/^(?:https?:\/\/|www\.)[^\s]/i.test(text) || /^https?:\/\/$/i.test(text)) return null;
    } else {
      const at = /^([^/?#:]+)(?::\d+)?(.*)$/su.exec(text);
      if (!at || !isSite(at[1], at[2])) return null;
    }
    return { index: m.index, text, href: hrefOf(text) };
  }

  // Where a phone calls: «tel:» and the world's form, digits only; null when the text is no phone.
  function telOf(shown) {
    const s = String(shown == null ? '' : shown).trim();
    const digits = s.replace(/\D/g, '');
    if (s[0] === '+') return digits.length >= 10 && digits.length <= 15 ? `tel:+${digits}` : null;
    if (digits.length === 11 && /^[78][3489]/.test(digits) && RU_LOCAL.test(s)) return `tel:+7${digits.slice(1)}`;
    return null;
  }

  function phoneAt(m) {
    // A bracket of the sentence after the number is not the number: «(+7 999 003-41-11)».
    let text = m[0];
    while (text.endsWith(')') && count(text, ')') > count(text, '(')) text = text.slice(0, -1);
    const href = telOf(text);
    return href ? { index: m.index, text, href } : null;
  }

  // The first match of `re` in src the check takes, as { index, text, href }, or null. The search goes on along the same
  // text: what stands before a place is seen («a.txt/site.ru» is no start).
  function first(re, check, src) {
    re.lastIndex = 0;
    for (let m; (m = re.exec(src));) {
      const hit = check(m);
      if (hit) return hit;
    }
    return null;
  }

  // The first bare address or phone of the text: { index, text, href } or null.
  function bare(text) {
    const src = String(text == null ? '' : text);
    const a = first(ADDRESS, addressAt, src);
    const p = first(PHONE, phoneAt, src);
    if (!a || !p) return a || p;
    return p.index < a.index ? p : a;
  }

  // The text as pieces in their order: { text } is words, { text, href } is a link. { captions: false } — the text to the
  // letter («[caption](…)» stays as it is written): a draft that goes out as it is.
  function pieces(text, o) {
    const re = o && o.captions === false ? LETTERS : ALL;
    const src = String(text == null ? '' : text);
    const out = [];
    let at = 0;
    const words = (to) => { if (to > at) out.push({ text: src.slice(at, to) }); };
    re.lastIndex = 0;
    for (let m; (m = re.exec(src));) {
      if (m[1] !== undefined) {
        words(m.index);
        out.push({ text: m[1], href: m[2] });
        at = m.index + m[0].length;
        continue;
      }
      const hit = m[3] !== undefined ? { text: m[3], href: `mailto:${m[3]}` } : m[4] !== undefined ? phoneAt(m) : addressAt(m);
      if (!hit) continue;
      words(m.index);
      out.push({ text: hit.text, href: hit.href });
      at = m.index + hit.text.length;
      re.lastIndex = at;
    }
    words(src.length);
    return out;
  }

  // A link of Lex: a page opens in a new tab, the opened page gets no handle on ours. A phone and a mail have no tab:
  // «tel:» and «mailto:» go to the system (a new tab would stay empty in Chrome), on the Mac app — to FaceTime and Mail.
  function anchor(text, href) {
    const a = document.createElement('a');
    a.className = 'lex-link';
    a.href = href;
    if (/^tel:/i.test(href)) a.classList.add('is-phone');
    else if (!/^mailto:/i.test(href)) {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
    a.textContent = text;
    return a;
  }

  // Puts the text into the node: words as text, addresses as links. words(t) may change the words
  // shown (a news takes the backslash off «\*»); the address itself is never changed. o — as in pieces.
  function into(node, text, words, o) {
    const shown = typeof words === 'function' ? words : (t) => t;
    for (const p of pieces(text, o)) {
      node.appendChild(p.href ? anchor(shown(p.text), p.href) : document.createTextNode(shown(p.text)));
    }
    return node;
  }

  // ── A link to a thing of Lex (Gennady 08.12.2026, «ссылки на всё») ─────────────────────────────────────────────────
  // One plain https address, so that it opens outside Lex too (Claude Code, Telegram, a browser), and inside Lex it opens
  // the thing in place (docs/spec/20-chat.md, «Ссылка на вещь Lex»):
  //   https://lex-me.club/app/?go=chat/<key of a chat>[&msg=<message>]   a chat (p:…, g:…, n:…, a:<agent>-<n>, any key)
  //   …?go=order/<number> · agent/<id or name> · doc/<page> · folder/<id> · place/<key> (space/<id> — the same, of before)
  // place/<key> — a place of the sidebar (18.12.2026): today (Main), wait, people, agents, docs, news, an own space's id; the
  // Mac app opens a window of a place it remembered by it (window=space&key=X of before, macos/electron/blocks.js).
  // msg — the number of the event of the base (С123456 without the letter), or the key of its line in the journal
  // (brain.events.key, «telegram:…:…»), or the uid of the message in Lex («profi:<key>»). The key may come encoded
  // (encodeURIComponent) or not; «+» stays «+». The old lex://chat/… and lex://order/… are read the same.
  // go(href) → { kind, id, msg, place: '<kind>/<id>' } | null. iPhone: LexGoLink.swift, the same rules.
  const GO_KINDS = {
    chat: /^[^\s&#]{1,200}$/,
    order: /^[A-Za-z0-9_-]{1,40}$/,   // the orders of the test accounts have letters too (as LexGoLink.swift)
    agent: /^[^\n\r&#/]{1,80}$/,
    doc: /^[A-Za-z0-9_-]{1,64}$/,
    folder: /^[A-Za-z0-9:_-]{1,64}$/,
    space: /^[A-Za-z0-9:_-]{1,64}$/,
    place: /^[A-Za-z0-9:_-]{1,64}$/,
  };
  // The screens of Lex by a link (Gennady 30.12.2026: «ссылка на каждую единицу, на любой экран»): place/<key>, beside the
  // places of the sidebar above. One list for the page (wc-app.js LINK_SCREENS) and the iPhone (LexGoLink.screens);
  // dev-tools/test-lex-links-screens.mjs holds them equal.
  const SCREENS = Object.freeze({
    orders: 'New orders', 'profi-agent': 'Агент Профи', 'profi-settings': 'Profi.ru settings', calendar: 'Calendar',
    shopping: 'Shopping list', questions: 'Questions', settings: 'Settings',
  });
  // A screen named by the key of its line of «All»: the same screen, never an empty chat of that key.
  const SCREEN_KEYS = Object.freeze({ __lex_profi_orders__: 'orders', __lex_profi_bot__: 'profi-agent', __lex_calendar__: 'calendar' });
  const GO_HOST = /^https?:\/\/(?:www\.)?lex-me\.club\/app\/?\?([^#\s]*)(?:#.*)?$/i;
  const dec = (s) => { try { return decodeURIComponent(s); } catch (_) { return null; } };
  function go(href) {
    const s = String(href || '');
    let what = null;
    let msg = null;
    if (/^lex:\/\//i.test(s)) what = s.slice(6);
    else {
      const q = GO_HOST.exec(s);
      if (!q) return null;
      for (const pair of q[1].split('&')) {
        const eq = pair.indexOf('=');
        const k = eq < 0 ? pair : pair.slice(0, eq);
        const v = eq < 0 ? '' : pair.slice(eq + 1);
        if (k === 'go') what = dec(v);
        else if (k === 'msg') msg = dec(v);
      }
    }
    if (!what) return null;
    const slash = what.indexOf('/');
    if (slash < 1) return null;
    const kind = what.slice(0, slash).toLowerCase();
    const id = dec(what.slice(slash + 1));
    if (!GO_KINDS[kind] || id == null || !GO_KINDS[kind].test(id)) return null;
    // A person is a uuid (lex_folder_refs): «p:» with anything else names no one.
    if (kind === 'chat' && /^p:/.test(id) && !/^p:[0-9a-f-]{36}$/i.test(id)) return null;
    if (kind === 'chat' && Object.prototype.hasOwnProperty.call(SCREEN_KEYS, id)) {
      return { kind: 'place', id: SCREEN_KEYS[id], msg: null, place: `place/${SCREEN_KEYS[id]}` };
    }
    if (msg != null && !/^[^\s&#]{1,200}$/.test(msg)) msg = null;
    return { kind, id, msg: kind === 'chat' ? msg : null, place: `${kind}/${id}` };
  }
  // The address of a thing, as the base writes it (the stand and the checks build theirs by it).
  function goHref(place, msg) {
    const slash = String(place).indexOf('/');
    const kind = String(place).slice(0, slash);
    const id = String(place).slice(slash + 1);
    return `https://lex-me.club/app/?go=${kind}/${encodeURIComponent(id)}${msg ? `&msg=${encodeURIComponent(msg)}` : ''}`;
  }

  global.LexLinks = { bare, pieces, anchor, into, trim, telOf, same, go, goHref, SCREENS };
})(typeof window !== 'undefined' ? window : globalThis);
