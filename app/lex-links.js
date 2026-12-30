// lex-links.js — the addresses and the phones in a text of Lex become links. ONE module for every surface that
// draws words: a bubble of a message and a notice (lex-message.js), a chat of an order and of a
// person (lex-profi.js), a news (lex-news.js), an answer of the teacher on the page and in the
// extension (lex-markdown.js). The look of a link is
// lex-links.css; the iPhone has the same rules in `LexLinks.swift`.
//
// Three things are a link:
//   «[caption](https://…)»  — the caption opens the address (the Profi agent and the models write so);
//   a bare address          — «https://…», «http://…» or «www.site.tld…», as a person pastes it in
//                             Telegram. It is shown as it is written and opens itself;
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
// («(see https://a.b/c)»). An address without «http» or «www.» («site.ru») stays text: words with a
// dot («т.д», «file.txt») would turn into links.
//
// It builds nodes, never HTML, and has no need of a browser: `pieces` and `bare` are plain functions
// (dev-tools/test-lex-links.mjs).
(function (global) {
  'use strict';
  if (global.LexLinks) return;

  const LETTER = '\\p{L}\\p{N}';
  // Not after a letter, a digit or one of «_ @ . / : -»: «mail@www.site.ru» and «xhttps://» are no start.
  const BARE_SRC = `(?<![${LETTER}_@./:\\-])(?:https?:\\/\\/(?=[${LETTER}\\[])|www\\.(?=[${LETTER}\\-]+\\.[${LETTER}]))[^\\s<>]+`;
  const MD_SRC = '\\[([^\\]\\n]+)\\]\\((https?:\\/\\/[^\\s)]+)\\)';
  // A phone as it may be written: «+» or «7»/«8», then digits, one space (a no-break one too) or a hyphen
  // between them, a group in brackets. Whether it is a phone the digits decide (phoneAt).
  const PHONE_SRC = `(?<![${LETTER}_@./:+\\-])(?:\\+\\d|[78])(?:\\d|[ \\u00A0\\-]?\\(\\d{1,5}\\)|[ \\u00A0\\-](?=[\\d(]))*(?![${LETTER}_@/+%₽$€]|[.,\\-]\\d| ?[%₽$€])`;
  const BARE = new RegExp(BARE_SRC, 'u');
  const PHONE = new RegExp(PHONE_SRC, 'u');
  const BOTH = new RegExp(`${MD_SRC}|${BARE_SRC}|(${PHONE_SRC})`, 'gu');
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

  const hrefOf = (shown) => (/^www\./i.test(shown) ? `https://${shown}` : shown);

  function bareAt(m) {
    const text = trim(m[0]);
    // Nothing but the scheme is left («https://.»): not an address.
    if (!/^(?:https?:\/\/|www\.)[^\s]/i.test(text) || /^https?:\/\/$/i.test(text)) return null;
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

  // The first match of `re` in src the check takes, as { index, text, href }, or null.
  function first(re, check, src) {
    let from = 0;
    while (from < src.length) {
      const m = re.exec(src.slice(from));
      if (!m) return null;
      const hit = check(m);
      if (hit) return { index: from + hit.index, text: hit.text, href: hit.href };
      from += m.index + Math.max(m[0].length, 1);
    }
    return null;
  }

  // The first bare address or phone of the text: { index, text, href } or null.
  function bare(text) {
    const src = String(text == null ? '' : text);
    const a = first(BARE, bareAt, src);
    const p = first(PHONE, phoneAt, src);
    if (!a || !p) return a || p;
    return p.index < a.index ? p : a;
  }

  // The text as pieces in their order: { text } is words, { text, href } is a link.
  function pieces(text) {
    const src = String(text == null ? '' : text);
    const out = [];
    let at = 0;
    const words = (to) => { if (to > at) out.push({ text: src.slice(at, to) }); };
    BOTH.lastIndex = 0;
    for (let m; (m = BOTH.exec(src));) {
      if (m[1] !== undefined) {
        words(m.index);
        out.push({ text: m[1], href: m[2] });
        at = m.index + m[0].length;
        continue;
      }
      const hit = m[3] !== undefined ? phoneAt(m) : bareAt(m);
      if (!hit) continue;
      words(m.index);
      out.push({ text: hit.text, href: hit.href });
      at = m.index + hit.text.length;
      BOTH.lastIndex = at;
    }
    words(src.length);
    return out;
  }

  // A link of Lex: a page opens in a new tab, the opened page gets no handle on ours. A phone has no tab:
  // «tel:» goes to the system (a new tab would stay empty in Chrome), on the Mac app — to FaceTime.
  function anchor(text, href) {
    const a = document.createElement('a');
    a.className = 'lex-link';
    a.href = href;
    if (/^tel:/i.test(href)) a.classList.add('is-phone');
    else {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
    a.textContent = text;
    return a;
  }

  // Puts the text into the node: words as text, addresses as links. words(t) may change the words
  // shown (a news takes the backslash off «\*»); the address itself is never changed.
  function into(node, text, words) {
    const shown = typeof words === 'function' ? words : (t) => t;
    for (const p of pieces(text)) {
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

  global.LexLinks = { bare, pieces, anchor, into, trim, telOf, go, goHref, SCREENS };
})(typeof window !== 'undefined' ? window : globalThis);
