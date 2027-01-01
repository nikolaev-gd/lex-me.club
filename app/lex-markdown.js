// lex-markdown.js — the text of a message built from Markdown into DOM nodes. ONE module for every surface that
// draws such text (the page lex-me.club/app with the program for the Mac, and the extension): the answer of a model in
// every chat, the digest of a file and the words of Lex in a bubble. The iPhone has the same rules in
// `LexMarkdown.swift`. The look is lex-markdown.css: `.lex-md` is the answer of a model across the whole width,
// `.lex-bubble .lex-md` the same text inside a bubble (the canvas «Лента Lex», page «Текст», 28.11.2026).
//
// It builds nodes, never an HTML string, so there is no path from model output to the HTML parser at all. That is
// the whole security argument, and it is why this is a file of its own instead of a dependency: a sanitiser has to be
// right about every attribute in the language, while a builder only has to be right about the tags it creates.
//
// It also has to survive being called on a half-written document: during a stream the text ends mid-word, mid-fence
// and mid-list on every frame. No rule of the finished text depends on seeing a closing token — an unterminated ```
// renders as a code block in progress, an unterminated ** as literal asterisks. While the text is still coming
// (`{ streaming: true }`) its LAST line is mended first, as Vercel's Streamdown does: a marker that already has a word
// after it is closed («**Предлагаю нач» is bold at once), a marker with nothing after it is not shown («- **» is an
// empty item): raw marks are never seen in any frame. A link without its address is underlined words
// that press nowhere. The finished text is never mended.
//
// The global is `LexMarkdown`; `WcMarkdown` is the same object under its earlier name (the page calls it so).
(function (global) {
  'use strict';
  if (global.LexMarkdown) { global.WcMarkdown = global.LexMarkdown; return; }

  const el = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = unescaped(text);
    if (cls) n.className = cls;
    return n;
  };

  // ── Marks ────────────────────────────────────────────────────────────────
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const COPY_MARK = ['M9 9h10v10H9z', 'M5 15V5h10'];
  const TICK_MARK = ['M4 12l5 5L20 6'];
  function mark(paths) {
    if (typeof document.createElementNS !== 'function') return document.createTextNode('');
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of paths) {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', d);
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', 'currentColor');
      p.setAttribute('stroke-width', '2');
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('stroke-linejoin', 'round');
      svg.append(p);
    }
    return svg;
  }
  async function toClipboard(words) {
    const M = global.LexMessage;
    if (M && typeof M.copyText === 'function') return !!(await M.copyText(words));
    try { await global.navigator.clipboard.writeText(words); return true; } catch (_) { return false; }
  }
  // Copy of a block of text (В7.81): a mark 14 in the top right corner of the block, a tick for 1,5 s
  // once it copied. The words are taken at the press, from the button (`__lexWords`): a stream lays every frame onto the
  // button that stands (into → morph), and the frame gives it the words of the block as they are now. While the block is
  // still being written the button is off — a half block is no text to copy. A block mended in place (the fields below)
  // gives the words that stand in it now.
  function copyButton(label, words, off) {
    const b = el('button', null, 'lex-code-copy');
    b.type = 'button';
    b.title = 'Copy';
    b.setAttribute('aria-label', label);
    b.append(mark(COPY_MARK));
    b.__lexWords = words;
    if (off) b.disabled = true;
    if (typeof b.addEventListener !== 'function') return b;
    let timer = null;
    b.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!(await toClipboard(mendedIn(b) ?? (b.__lexWords || words)()))) return;
      b.replaceChildren(mark(TICK_MARK));
      b.classList.add('is-copied');
      clearTimeout(timer);
      timer = setTimeout(() => { b.replaceChildren(mark(COPY_MARK)); b.classList.remove('is-copied'); }, 1500);
    });
    return b;
  }

  // ── The block of text is a field (В7.81, 28.12.2026) ─────────────────────
  // Gennady: «нужно сделать его, чтобы оно редактировалось». A text for a person comes in a fence, and a word of it is
  // mended where it stands: the words are typed over in place and Copy takes them. Only a page that asks for it
  // (LexMarkdown.fields, webchat/wc-thread.js: a mouse and a keyboard), only a finished message (into: { fields: true },
  // LexMessage.body), never the words of a person. What was mended is kept on this device by the message and the number of
  // its block, so a drawing again — a signal, another chat and back, a reload — shows it; emptied or typed back to what it
  // was, the block is the message's own again.
  const FIELDS_KEY = 'lexTextFields';
  const FIELDS_KEPT = 100;
  const TYPING_MS = 3000;
  let typedAt = 0, typingTimer = null;
  function keptFields() {
    try { const v = JSON.parse(global.localStorage.getItem(FIELDS_KEY) || '[]'); return new Map(Array.isArray(v) ? v : []); } catch (_) { return new Map(); }
  }
  function keepField(key, words) {
    const kept = keptFields();
    kept.delete(key);
    if (words != null) kept.set(key, words);
    try { global.localStorage.setItem(FIELDS_KEY, JSON.stringify([...kept].slice(-FIELDS_KEPT))); } catch (_) { /* while the message stands */ }
  }
  function forgetFields() { try { global.localStorage.removeItem(FIELDS_KEY); } catch (_) { /* nothing kept */ } }
  function textKey(src) {
    const s = String(src).trim();
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return `${(h >>> 0).toString(36)}.${s.length}`;
  }
  // The words as they stand: an Enter is a line whatever node the browser made of it; the last line break only holds the
  // cursor on an empty last line.
  const fieldWords = (f) => String(f.innerText == null ? f.textContent : f.innerText).replace(/\n$/, '');
  function mendedIn(b) {
    const f = b.closest && b.closest('.lex-md-code') && b.closest('.lex-md-code').querySelector('[data-lex-field][data-lex-mended]');
    return f ? fieldWords(f) : null;
  }
  // The blocks of a fresh drawing become fields before it is laid on what stands, so a block in use keeps its node.
  function makeFields(frag, src) {
    const codes = frag.querySelectorAll('.lex-md-code code');
    if (!codes.length) return;
    const id = textKey(src);
    const kept = keptFields();
    codes.forEach((c, k) => {
      const key = `${id}:${k}`;
      c.setAttribute('data-lex-field', key);
      c.setAttribute('contenteditable', 'plaintext-only');
      c.setAttribute('spellcheck', 'false');
      c.setAttribute('role', 'textbox');
      c.setAttribute('aria-multiline', 'true');
      c.setAttribute('aria-label', 'Text to copy');
      if (kept.has(key)) { c.setAttribute('data-lex-mended', ''); c.textContent = kept.get(key); }
    });
  }
  const fieldOf = (n) => (n && n.closest ? n.closest('[data-lex-field]') : null);
  function onFieldInput(e) {
    const f = fieldOf(e.target);
    if (!f) return;
    const b = f.closest('.lex-md-code').querySelector('.lex-code-copy');
    const own = b && b.__lexWords ? b.__lexWords() : null;
    const words = fieldWords(f);
    const mended = words.trim() !== '' && words !== own;
    f.toggleAttribute('data-lex-mended', mended);
    keepField(f.getAttribute('data-lex-field'), mended ? words : null);
    typedAt = Date.now();
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => document.dispatchEvent(new CustomEvent('lexmessagefree')), TYPING_MS + 50);
  }
  // Somebody types in a block of `host` just now: LexMessage.isBusy holds a drawing again till he stops.
  function typingIn(host) {
    const f = Date.now() - typedAt < TYPING_MS ? fieldOf(document.activeElement) : null;
    return !!(f && host && host.contains(f));
  }

  // ── Inline ───────────────────────────────────────────────────────────────
  // A link inside Lex (19.11.2026, the question «who is this»): lex://chat/<ref of a person> and lex://order/<number>.
  // It is drawn only where the caller asks for it (render(src, { lex: true })): the words of the agent «Кто это»
  // are the one place that writes such links. The anchor carries the place in data-lex-go and leads nowhere by
  // itself — the part that holds the words opens the place (LexMessage.whois, onGo).
  // Since 08.12.2026 («ссылки на всё»): a link to any thing of Lex — lex://chat|order/… and the plain address
  // https://lex-me.club/app/?go=<kind>/<id>[&msg=…] (lex-links.js go) — is a link of Lex in every text that is not the
  // words of a person ({ people: true }): the answers of the models in every chat, the words of the agents. The anchor
  // keeps its address (it opens in a new tab with ⌘, and anywhere outside Lex) and carries the thing in data-lex-go
  // (data-lex-msg — the message in a chat); a plain press opens it in place: onPress below hands it to the page
  // (global.__lexGo). { lex: false } — a text that opens none (the page of a person's card, lex-person.js).
  let lexLinks = true;
  const goOf = (href) => (lexLinks && !people && global.LexLinks && typeof global.LexLinks.go === 'function' ? global.LexLinks.go(href) : null);
  function markGo(a, go) {
    a.dataset.lexGo = go.place;
    if (go.msg) a.dataset.lexMsg = go.msg;
    a.className = a.className ? `${a.className} is-lex-go` : 'is-lex-go';
    return a;
  }
  let streaming = false;
  // The sources of an answer (В7.105, LexTurnWork.citesOf): id («С123», «Д12», «Р45») → { n, title, sub }. Given, an id
  // the model wrote in brackets — «[С123]», «[С123, сообщение №5 в чате 7]», «[С1, С2]», «[Д12, кусок 3/10]» — is drawn
  // as its number (.lex-md-cite); an id the list does not know stays as written. The node remembers them (into), so a
  // redraw of the same bubble without the option (the cut of Tap words, wc-word-pick.js) keeps the numbers.
  let cites = null;
  // ONE dialect for every message of every chat (07.12.2026, «одно тело сообщения»; the body is LexMessage.body): the
  // answer of a model, one's own message, a message of a person, the word of an agent, a news, a record. Every line break
  // stays (a messenger keeps it), an empty line before a block is a line of room in a bubble (`lex-md-gap`), and a sign
  // escaped with a backslash is that sign (CommonMark) — the database of events writes the Markdown of Telegram, WhatsApp
  // and Max so (~/Dev/lex-lenta/razmetka/kontrakt.md). One thing is the source's, not the dialect's ({ people: true }):
  // the words of a person written in a messenger know no rule (---) and no formula — a person's «---» or «$x$» are his
  // words.
  let people = false;

  // ── Escapes ──────────────────────────────────────────
  // The literal signs of a person's text that a rule would take for a mark come as «\*», «\_», «\~», «\`», «\|»,
  // «\[», «\]», «\<», «\>», «\\», and at the start of a line «\#», «\-», «\+», «1\.». Before the rules of a line
  // read a text, each such pair becomes one sign of the private area (U+E000 + its code): no rule sees it as a mark, the
  // length of the text in UTF-16 stays the length of the decoded text, and every word the parser writes is decoded
  // back. Inside a span of code nothing is an escape (CommonMark): the span is copied as it is. The rules that find
  // what a chat detects itself (an address, mail, @name, #tag, a date) read the decoded text, so «a\_b@x.ru» stays
  // one address. The same signs and the same order as LexMarkdownInline.swift.
  const ESCAPABLE = '\\*_~`|[]<>#+-.';
  const PRIVATE = /[\uE000-\uE07F]/g;
  function escaped(s) {
    let out = '';
    for (let i = 0; i < s.length;) {
      const c = s[i];
      if (c === '\\' && i + 1 < s.length && ESCAPABLE.indexOf(s[i + 1]) >= 0) {
        out += String.fromCharCode(0xE000 + s.charCodeAt(i + 1));
        i += 2;
        continue;
      }
      if (c === '`') {
        const end = s.indexOf('`', i + 1);
        const line = s.indexOf('\n', i + 1);
        if (end > i + 1 && (line < 0 || end < line)) { out += s.slice(i, end + 1); i = end + 1; continue; }
      }
      out += c;
      i += 1;
    }
    return out;
  }
  const unescaped = (s) => String(s).replace(PRIVATE, (c) => String.fromCharCode(c.charCodeAt(0) - 0xE000));
  // A formula reads its backslashes as TeX, not as escapes: its words go back to what was written.
  const rawTex = (s) => String(s).replace(PRIVATE, (c) => `\\${String.fromCharCode(c.charCodeAt(0) - 0xE000)}`);

  // A formula (Г. «Формула в строке»): the words of the formula in a serif italic, the commands a model writes most
  // turned into their signs. No engine of TeX: Lex's formulas are sums of numbers.
  const TEX = { le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', cdot: '·', times: '×', div: '÷', pm: '±',
    approx: '≈', ldots: '…', dots: '…', cdots: '⋯', infty: '∞', to: '→', rightarrow: '→', leftarrow: '←', sum: '∑',
    sqrt: '√', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', pi: 'π', sigma: 'σ', mu: 'μ', lambda: 'λ', Delta: 'Δ',
    quad: ' ', qquad: '  ', ',': ' ', ';': ' ', '!': '', '%': '%', '$': '$' };
  function texWords(src) {
    return String(src)
      .replace(/\\text\{([^}]*)\}/g, '$1')
      .replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, '($1)/($2)')
      .replace(/\\([A-Za-z]+|[,;!%$])/g, (m, c) => (Object.prototype.hasOwnProperty.call(TEX, c) ? TEX[c] : m))
      .replace(/[{}]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }
  function formula(src, cls) {
    const n = el('span', null, cls);
    // Letters stand in italic, numbers and signs upright — the way a formula is set by hand.
    for (const part of texWords(src).split(/([A-Za-zα-ωΔ]+)/)) {
      if (!part) continue;
      n.append(/^[A-Za-zα-ωΔ]+$/.test(part) ? el('i', part) : document.createTextNode(part));
    }
    return n;
  }

  // Order matters: code first, so that `**` inside a span of code stays literal; links before emphasis, so a title
  // with an asterisk survives.
  const MAIL = /(?<![\p{L}\p{N}_.+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![\p{L}\p{N}_@-])/u;
  let inCaption = false; // the words of «[caption](address)» are being read
  const INLINE = [
    { re: /`([^`\n]+)`/, make: (m) => el('code', m[1]) },
    // <u>…</u> a model writes stays underlined (А. «Подчёркнутый»); right before the general rule of tags below.
    { re: /<u>([^<\n]+)<\/u>/i, make: (m) => nest('u', m[1]) },
    // An HTML tag a model wrote (lex-tags.js, one rule for every surface): «<br>» is a line break — in a cell of a
    // table too, where Markdown has none — any other tag of its list goes and leaves its words. Right after the
    // code, so «`<br>`» stays literal; nothing here is parsed as HTML.
    {
      re: { exec: (rest) => {
        const hit = global.LexTags ? global.LexTags.find(rest, 0) : null;
        return hit ? Object.assign([rest.slice(hit.index, hit.index + hit.length)], { index: hit.index, br: hit.br }) : null;
      } },
      make: (m) => (m.br ? el('br') : document.createTextNode('')),
    },
    // A tag of the model's own (<client_text reply_to="…">, </draft_reply>): a name with an underscore is never HTML.
    // It goes, its words stay (А. «Метки HTML»).
    { re: /<\/?[a-z][a-z0-9]*(?:_[a-z0-9]+)+(?:\s[^<>\n]*)?>/, make: () => document.createTextNode('') },
    // A person a message of Telegram names (text_mention): «[name](tg://user?id=…)» — the name as a name of Telegram
    // (soft, 500), Lex has no place it would open.
    { re: /\[([^\]\n]+)\]\(tg:\/\/user\?id=[0-9]{1,20}\)/,
      make: (m) => nest('span', m[1], 'lex-md-tag') },
    {
      re: /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+|lex:\/\/[^\s)]+|mailto:[^\s)]+)\)/,
      make: (m) => {
        m[2] = unescaped(m[2]);
        const a = el('a');
        // The words of a link are one link: an address, a mail or a phone among them is no link inside it.
        const was = inCaption;
        inCaption = true;
        try { inline(m[1], a); } finally { inCaption = was; }
        a.className = 'lex-link';
        // A thing of Lex (lex-links.js go): lex://… and https://lex-me.club/app/?go=… — in the words of Lex, never in the
        // words of a person (a link a person sent stays his ordinary link).
        const go = goOf(m[2]);
        if (m[2].startsWith('lex://')) {
          // A place of Lex: only where it may open and only a place that is named right; anything else stays as the words say.
          if (!go) return document.createTextNode(unescaped(m[1]));
          a.href = m[2];
          return markGo(a, go);
        }
        a.href = m[2];
        if (go) return markGo(a, go);
        if (!m[2].startsWith('mailto:')) {
          a.target = '_blank';
          // noopener is the one that matters (the opened page must not get a handle on ours); noreferrer follows it.
          a.rel = 'noopener noreferrer';
        }
        // Words that are not the address itself: the address is asked before it opens (А. «Вопрос у ссылки»).
        // «[claude.ai/code](https://claude.ai/code)» is the address itself, without its scheme.
        if (!m[2].startsWith('mailto:') && !(global.LexLinks ? global.LexLinks.same(unescaped(m[1]), m[2]) : m[1].trim() === m[2])) a.dataset.lexAsk = '1';
        return a;
      },
    },
    // An id of a source in brackets (В7.105): after the link, so «[С123](https://…)» stays a link.
    { re: { exec: (rest) => (cites && cites.size ? citeIn(rest) : null) }, make: (m) => citeNodes(m) },
    // A link still coming in a stream: its words underlined, no address yet, nothing to press (Е. «Ссылка на ходу»).
    {
      re: { exec: (rest) => {
        if (!streaming) return null;
        const m = /(!?)\[([^\]\n]+)(?:\]|\]\([^\s)]*)?$/.exec(rest);
        return m && !/\]\([^\s)]*\)/.test(m[0]) ? m : null;
      } },
      make: (m) => (m[1] ? el('span', null, 'lex-md-img is-loading') : el('span', m[2], 'lex-link is-pending')),
    },
    // A bare address («https://…», «www.site.tld», «site.ru/1») or a phone («+7 999 003-41-11»): a link shown as it is written. The rule of where it starts
    // and ends is lex-links.js, one for every text of Lex; it stands after the code and «[caption](address)»
    // and before the emphasis, so an underscore inside an address is no italic.
    {
      plain: true,
      re: { exec: (rest) => {
        const hit = global.LexLinks && !inCaption ? global.LexLinks.bare(rest) : null;
        return hit ? Object.assign([hit.text], { index: hit.index, href: hit.href }) : null;
      } },
      make: (m) => {
        const go = goOf(m.href);
        if (!go) return global.LexLinks.anchor(m[0], m.href);
        const a = el('a', m[0], 'lex-link');
        a.href = m.href;
        return markGo(a, go);
      },
    },
    // An address of mail opens the letter (А. «Теги и номера»).
    { plain: true, re: { exec: (rest) => (inCaption ? null : MAIL.exec(rest)) },
      make: (m) => { const a = el('a', m[0], 'lex-link'); a.href = 'mailto:' + m[0]; return a; } },
    // A spoiler of Telegram (||words||): hidden under a grain until it is pressed (А. «Скрытый текст»).
    { re: /\|\|([^|\n]+)\|\|/, make: (m) => {
      const s = nest('span', m[1]);
      s.className = 'lex-md-spoiler';
      s.setAttribute('role', 'button');
      s.setAttribute('tabindex', '0');
      s.setAttribute('aria-label', 'Hidden text, press to show');
      return s;
    } },
    // Bold and italic may hold each other — the teacher writes `*I **made** dinner*` — so each takes the other's pair
    // inside and renders its content through inline() again.
    { re: /\*\*((?:[^*\n]|\*[^*\n]+\*)+)\*\*/, make: (m) => nest('strong', m[1]) },
    { re: /__([^_\n]+)__/, make: (m) => nest('strong', m[1]) },
    { re: /(?<![\w*])\*((?:[^*\n]|\*\*[^*\n]+\*\*)+)\*(?![\w*])/, make: (m) => nest('em', m[1]) },
    { re: /(?<![\w_])_([^_\n]+)_(?![\w_])/, make: (m) => nest('em', m[1]) },
    { re: /~~([^~\n]+)~~/, make: (m) => nest('del', m[1]) },
    // A formula in a line: $…$ (no space inside its edges, no digit right after: «$5 and $10» is money) or \( … \).
    { re: { exec: (rest) => (people ? null : FORMULA.exec(rest)) }, make: (m) => formula(rawTex(m[1] || m[2]), 'lex-md-math') },
    // The names of Telegram in a text (А. «Упоминание», «Теги и номера»): @name, #tag, $TICKER, /command@bot. They
    // are marked, not linked: Lex has no place they would open. A phone is a link that calls (lex-links.js).
    // A time with its day, «16:00 по Москве, 3 декабря» (А. «Дата и время»): kept whole as plain text — no line under
    // it, no tap (15.12.2026). The same rule as the iPhone's (LexMarkdownInline.swift).
    { plain: true, re: /(?<![\d:])\d{1,2}:\d{2}(?: по [А-ЯЁ][а-яё]+)?(?:,? \d{1,2} (?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря))?(?![\d:])/,
      make: (m) => el('span', m[0], 'lex-md-date') },
    { plain: true, re: /(?<![\p{L}\p{N}_@.\/-])(?:@[A-Za-z][A-Za-z0-9_]{3,31}|#[\p{L}_][\p{L}\p{N}_]{1,63}|\$[A-Z]{3,8}(?![A-Za-z0-9])|\/[a-z][a-z0-9_]{1,31}(?:@[A-Za-z][A-Za-z0-9_]{3,31})?(?=$|[\s,.!?;:)]))(?![\p{L}\p{N}_])/u,
      make: (m) => el('span', m[0], 'lex-md-tag') },
  ];

  // The first pair of brackets with an id the sources know; its ids in order (a Latin C read as the Cyrillic one).
  const CITE_ID = /(?<![\p{L}\p{N}])([СCДР])(\d{1,18})(?![\p{L}\p{N}])/gu;
  function citeIn(rest) {
    const re = /\[([^\[\]\n]{1,400})\]/g;
    for (let b = re.exec(rest); b; b = re.exec(rest)) {
      const ids = [...b[1].matchAll(CITE_ID)].map((m) => (m[1] === 'C' ? 'С' : m[1]) + m[2]);
      if (ids.some((id) => cites.has(id))) return Object.assign([b[0]], { index: b.index, ids });
    }
    return null;
  }
  function citeNodes(m) {
    const f = document.createDocumentFragment();
    const seen = new Set();
    for (const id of m.ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      const c = cites.get(id);
      if (!c) { f.append(document.createTextNode(`[${id}]`)); continue; }
      // An anchor with no address: the cut of Tap words skips anchors, a press goes to the list (LexTurnWork.sources).
      const a = el('a', String(c.n), 'lex-md-cite');
      a.dataset.cite = String(c.n);
      if (typeof a.setAttribute === 'function') {
        a.setAttribute('role', 'button');
        a.setAttribute('tabindex', '0');
        a.setAttribute('title', c.sub ? `${c.title} — ${c.sub}` : c.title);
        a.setAttribute('aria-label', `Source ${c.n}: ${c.title}`);
      }
      f.append(a);
    }
    return f;
  }

  // A formula in a line: $…$ (no space inside its edges, no digit right after: «$5 and $10» is money) or \( … \).
  const FORMULA = /\\\((.+?)\\\)|(?<![\\$\w])\$(?![\s$])([^$\n]*?[^\s$\\])\$(?![\w$])/;

  function inline(text, into) {
    let rest = escaped(String(text));
    const words = (s) => {
      if (s.indexOf('\n') < 0) return document.createTextNode(unescaped(s));
      // Every line break of a paragraph and of an item stays, as a messenger keeps it; a break the model wrote as a tag
      // (<br>) with the line under it is one break.
      const f = document.createDocumentFragment();
      const lines = s.split('\n');
      const joined = !lines[0] && !!into.lastChild && into.lastChild.nodeName === 'BR';
      lines.forEach((line, k) => {
        if (k && !(k === 1 && joined)) f.append(el('br'));
        if (line) f.append(document.createTextNode(unescaped(line)));
      });
      return f;
    };
    while (rest) {
      let best = null;
      // The rules of what a chat detects itself read the decoded text (the escapes above); it is as long as `rest`.
      const plain = unescaped(rest);
      for (const rule of INLINE) {
        const m = rule.re.exec(rule.plain ? plain : rest);
        if (m && (!best || m.index < best.m.index)) best = { m, rule };
      }
      if (!best) { into.append(words(rest)); return; }
      if (best.m.index > 0) into.append(words(rest.slice(0, best.m.index)));
      into.append(best.rule.make(best.m));
      rest = rest.slice(best.m.index + best.m[0].length);
    }
  }

  function nest(tag, text, cls) {
    const n = el(tag, null, cls);
    inline(text, n);
    return n;
  }

  function para(tag, text) {
    const n = el(tag);
    inline(text, n);
    return n;
  }

  // ── Mending the last line of a stream ─────────────────────────────────────
  // Only the last line: every rule of emphasis here stops at the end of a line, so an unclosed marker on an earlier
  // line stays as written in the finished text too. A marker is closed only when a word already stands after it, and
  // cut while none does.
  function mendLine(line) {
    // A line that is only the start of a fence («`», «``») shows nothing until it is one.
    if (/^\s*`{1,2}$/.test(line)) return '';
    // The spans of code first: their insides are not looked into.
    const ticks = (line.match(/`/g) || []).length;
    let s = line;
    if (ticks % 2 === 1) {
      const at = s.lastIndexOf('`');
      if (/\S/.test(s.slice(at + 1))) return s + '`';
      return s.slice(0, at) + s.slice(at + 1);
    }
    const bare = s.replace(/`[^`]*`/g, (m) => ' '.repeat(m.length));
    const pairs = [['**', /\*\*/g], ['~~', /~~/g], ['||', /\|\|/g], ['__', /__/g]];
    let tail = '';
    const cuts = []; // [index, length] of a marker with no word after it: it is not shown at all
    for (const [mk, re] of pairs) {
      const hits = [...bare.matchAll(re)];
      if (hits.length % 2 === 1) {
        const at = hits[hits.length - 1].index;
        // A word, not just more marks («***» is still nothing to show).
        if (/[^\s*_~|]/.test(bare.slice(at + mk.length))) tail = mk + tail;
        else cuts.push([at, mk.length]);
      }
    }
    // A single star of italic: not a part of «**», not the mark of a list item at the start of the line.
    const singles = [...bare.replace(/\*\*/g, '  ').matchAll(/\*/g)].filter((h) => !(h.index === bare.search(/\S/) && /^\s*\*\s/.test(bare)));
    if (singles.length % 2 === 1) {
      const at = singles[singles.length - 1].index;
      if (/\S/.test(bare.slice(at + 1).replace(/\*/g, ''))) tail = '*' + tail;
      else cuts.push([at, 1]);
    }
    for (const [at, len] of cuts.sort((x, y) => y[0] - x[0])) s = s.slice(0, at) + s.slice(at + len);
    // Close the inner one first: «**bold *it» → «**bold *it***». The closing goes before a trailing space, so that
    // «**Предлагаю » is bold already and not «**Предлагаю **», which no rule would read as closed.
    return tail ? s.replace(/\s*$/, (sp) => tail + sp) : s;
  }

  // ── Block ────────────────────────────────────────────────────────────────
  const FENCE = /^\s*```+\s*([\w+-]*)\s*$/;
  const HEADING = /^(#{1,6})\s+(.*)$/;
  const QUOTE = /^\s*>\s?/;
  const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  const TASK = /^\[([ xX])\]\s+(.*)$/;
  const MATH_LINE = /^\s*\$\$(.+)\$\$\s*$/;
  const MATH_OPEN = /^\s*(\$\$|\\\[)\s*$/;
  const isRule = (line) => !people && /^\s*([-*_])\s*\1\s*\1[\s\1]*$/.test(line) && line.trim().length >= 3;
  // Pipe table: needs its separator row to be a table at all, so a lone pipe line stays a paragraph.
  const isTable = (lines, i) => lines[i].indexOf('|') >= 0 && i + 1 < lines.length
    && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1]) && lines[i + 1].indexOf('-') >= 0;
  // A line that opens a block of its own: it never continues a list item. The table counts twice — by the rule of
  // this file (a pipe line over a separator row) and, as on the iPhone, by a leading pipe, so that a table still
  // coming in a stream (its separator row not yet there) does not first glue onto the item above it.
  const opensBlock = (lines, i) => FENCE.test(lines[i]) || HEADING.test(lines[i]) || isRule(lines[i])
    || QUOTE.test(lines[i]) || ITEM.test(lines[i]) || isTable(lines, i) || /^\s*\|/.test(lines[i])
    || (!people && (MATH_LINE.test(lines[i]) || MATH_OPEN.test(lines[i])));

  function render(src, opts) {
    // The nested renderings (a quote) keep what the first call asked: the flags are set for the whole call.
    const before = [lexLinks, streaming, people, cites];
    if (opts && 'cites' in opts) cites = opts.cites instanceof Map ? opts.cites : null;
    if (opts && typeof opts.lex === 'boolean') lexLinks = opts.lex;
    if (opts && typeof opts.streaming === 'boolean') streaming = opts.streaming;
    if (opts && typeof opts.people === 'boolean') people = opts.people;
    try {
      let text = String(src == null ? '' : src);
      if (streaming && !(opts && opts.nested)) {
        const lines = text.split('\n');
        // Inside a fence that is still open nothing is mended: it is code.
        const fences = lines.filter((l) => FENCE.test(l) || /^\s*```+\s*$/.test(l)).length;
        if (fences % 2 === 0) lines[lines.length - 1] = mendLine(lines[lines.length - 1]);
        text = lines.join('\n');
      }
      return renderBlocks(text);
    } finally { [lexLinks, streaming, people, cites] = before; }
  }

  // A block of text (В7.81; Gennady, 28.12.2026, beside the app Claude: «сделай его таким, как у тебя в твоём
  // интерфейсе… только кнопка копировать там должно быть»): one plate with the words and Copy over its corner — no
  // name of the language, no numbers of the lines.
  function codeBlock(lang, body, closed) {
    const box = el('div', null, 'lex-md-code');
    const pre = el('pre');
    const code = el('code', body.join('\n'));
    if (lang) code.className = 'language-' + lang;
    pre.append(code);
    box.append(copyButton('Copy the text', () => body.join('\n'), streaming && !closed), pre);
    return box;
  }

  // A table (В7.92; Gennady, 28.12.2026, two shots of the app Claude: «таблички тоже сделай… вот такими лёгкими»): the
  // words with a hairline between the rows, no Copy over them (the Copy of the message takes the table). Its box goes sideways only when the columns, each as wide as its longest word
  // at least, do not fit (lex-markdown.css).
  function tableBlock(head, rows) {
    const box = el('div', null, 'lex-md-table');
    const scroll = el('div', null, 'lex-md-table-box');
    const table = el('table');
    const thead = el('thead');
    const hr = el('tr');
    head.forEach((c) => hr.append(para('th', c)));
    thead.append(hr);
    const tbody = el('tbody');
    for (const r of rows) {
      const tr = el('tr');
      r.forEach((c) => tr.append(para('td', c)));
      tbody.append(tr);
    }
    table.append(thead, tbody);
    scroll.append(table);
    box.append(scroll);
    return box;
  }

  function renderBlocks(src) {
    const frag = document.createDocumentFragment();
    const lines = String(src == null ? '' : src).split('\n');
    let i = 0;
    // The empty line as it was typed: a block after one carries `lex-md-gap` (a line of room in a bubble,
    // lex-markdown.css); in a bubble blocks with no empty line between them stand close, as the iPhone has them.
    let gap = false;
    const put = (n) => {
      const any = (frag.childNodes || frag.kids || []).length > 0;
      if (gap && any) n.className = `${n.className ? `${n.className} ` : ''}lex-md-gap`;
      gap = false;
      frag.append(n);
    };

    const flushParagraph = (buf) => {
      if (!buf.length) return;
      put(para('p', buf.join('\n')));
      buf.length = 0;
    };

    const buf = [];

    while (i < lines.length) {
      const line = lines[i];

      // Fenced code. An unclosed fence swallows the rest — correct, because that is exactly what the finished
      // document will look like.
      const fence = FENCE.exec(line);
      if (fence) {
        flushParagraph(buf);
        const body = [];
        i++;
        while (i < lines.length && !/^\s*```+\s*$/.test(lines[i])) { body.push(lines[i]); i++; }
        const closed = i < lines.length;
        i++; // the closing fence, or past the end
        put(codeBlock(fence[1], body, closed));
        continue;
      }

      // A formula as a block of its own: $$…$$ on one line, or $$ / \[ on a line, the formula, $$ / \] (Г.).
      const one = people ? null : MATH_LINE.exec(line);
      if (one) {
        flushParagraph(buf);
        put(formula(one[1], 'lex-md-math is-block'));
        i++;
        continue;
      }
      const open = people ? null : MATH_OPEN.exec(line);
      if (open) {
        flushParagraph(buf);
        const end = open[1] === '$$' ? /^\s*\$\$\s*$/ : /^\s*\\\]\s*$/;
        const body = [];
        i++;
        while (i < lines.length && !end.test(lines[i])) { body.push(lines[i]); i++; }
        i++;
        put(formula(body.join(' '), 'lex-md-math is-block'));
        continue;
      }

      const heading = HEADING.exec(line);
      if (heading) {
        flushParagraph(buf);
        put(para('h' + Math.min(3, heading[1].length), heading[2]));
        i++;
        continue;
      }

      if (isRule(line)) {
        flushParagraph(buf);
        put(el('hr'));
        i++;
        continue;
      }

      if (QUOTE.test(line)) {
        flushParagraph(buf);
        const body = [];
        while (i < lines.length && QUOTE.test(lines[i])) { body.push(lines[i].replace(QUOTE, '')); i++; }
        const q = el('blockquote');
        const inner = render(body.join('\n'), { nested: true });
        q.append(...Array.from(inner.childNodes || inner.kids || []));
        // A long quote carries the arrow that unfolds it; only a bubble folds it (lex-markdown.css).
        if (body.join(' ').length > 160) {
          q.className = 'is-long';
          const more = el('button', null, 'lex-md-quote-more');
          more.type = 'button';
          more.setAttribute('aria-label', 'Show the whole quote');
          more.append(mark(['M6 9l6 6 6-6']));
          q.append(more);
        }
        put(q);
        continue;
      }

      // A list. The same two rules as the iPhone (ios/Lex/Lex/LexMarkdown.swift) and CommonMark, ported here on
      // 22.11.2026: without them every item that had a line under it closed its own list, and each new <ol>
      // counted from one again — «1. … 1. … 1. …» in a reply of Lex, while the iPhone showed 1, 2, 3.
      const bullet = ITEM.exec(line);
      if (bullet) {
        flushParagraph(buf);
        put(list(lines, i, (next) => { i = next; }));
        continue;
      }

      if (isTable(lines, i)) {
        flushParagraph(buf);
        const cells = (row) => row.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim());
        const head = cells(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].indexOf('|') >= 0 && lines[i].trim()) { rows.push(cells(lines[i])); i++; }
        put(tableBlock(head, rows));
        continue;
      }

      if (!line.trim()) { flushParagraph(buf); gap = true; i++; continue; }

      buf.push(line);
      i++;
    }

    flushParagraph(buf);
    return frag;
  }

  // A list from line `at`; an item indented deeper than the one above opens a list inside it (Б. «Вложенный список»).
  function list(lines, at, done) {
    let i = at;
    const first = ITEM.exec(lines[i]);
    const ordered = /\d/.test(first[2]);
    const depth = first[1].replace(/\t/g, '    ').length;
    const node = el(ordered ? 'ol' : 'ul');
    // An ordered list counts from the number of its first item: «5. …» shows 5, 6, 7 (Б. «Нумерация с 5»).
    const start = ordered ? parseInt(first[2], 10) : 1;
    if (start !== 1) {
      node.setAttribute('start', String(start));
      // The number at the edge is drawn by lex-markdown.css from its own counter (one way in Chrome and Safari).
      node.setAttribute('style', `counter-reset: lex-md-n ${start - 1}`);
    }
    let tasks = 0;
    let count = 0;
    let last = null;
    let loose = false;
    while (i < lines.length) {
      // An empty line BETWEEN items does not end the list when the very next line is an item of the same kind
      // (models part long items with one); before an ordinary paragraph it does.
      if (!lines[i].trim()) {
        const next = i + 1 < lines.length ? ITEM.exec(lines[i + 1]) : null;
        if (!next || (/\d/.test(next[2]) !== ordered && next[1].replace(/\t/g, '    ').length <= depth)) break;
        // A loose list: in a bubble its items keep the empty line between them (Б. «Плотный и редкий»).
        loose = true;
        i++;
        continue;
      }
      const m = ITEM.exec(lines[i]);
      if (!m) break;
      const d = m[1].replace(/\t/g, '    ').length;
      if (d > depth && last) {
        // A list inside the item above.
        last.append(list(lines, i, (next) => { i = next; }));
        continue;
      }
      if (d < depth || /\d/.test(m[2]) !== ordered) break;
      const item = [m[3]];
      i++;
      // Continuation lines: ANY non-empty line right under the item that opens no block of its own — indented or not
      // (the «lazy» line of CommonMark). The lines join by a newline: where a paragraph breaks its lines, so does the item.
      while (i < lines.length && lines[i].trim() && !opensBlock(lines, i)) {
        item.push(lines[i].trim());
        i++;
      }
      const words = item.join('\n');
      count++;
      const task = TASK.exec(words);
      if (task) {
        // A task of GFM (Б. «Задачи»): a box that is ticked or not; it is read, not pressed.
        tasks++;
        const li = el('li', null, 'lex-md-task');
        const box = el('input');
        box.type = 'checkbox';
        box.disabled = true;
        box.checked = task[1] !== ' ';
        box.setAttribute('aria-label', box.checked ? 'done' : 'not done');
        li.append(box, document.createTextNode(' '));
        inline(task[2], li);
        node.append(li);
        last = li;
      } else {
        last = para('li', words);
        node.append(last);
      }
    }
    const cls = [tasks && 'lex-md-tasks', loose && 'is-loose'].filter(Boolean).join(' ');
    if (cls) node.className = cls;
    // A number of three signs and more needs a wider indent than the common one (lex-markdown.css).
    const signs = ordered ? String(start + count - 1).length : 0;
    if (signs > 2) node.setAttribute('data-n', String(Math.min(signs, 5)));
    done(i);
    return node;
  }

  // ── On a page ─────────────────────────────────────────────────────────────
  // Replace a node's children with the rendering of `src`. Every frame of a stream renders the WHOLE text again —
  // patching a partially written document by parsing only its tail is where a renderer goes wrong (a fence that opens on
  // frame 40 changes the meaning of frames 1–39) — but the page is not rebuilt from it (03.12.2026, Gennady: «пока модель
  // отвечает, что-то скачет»): the fresh rendering is laid onto what stands (`morph`), so a block that renders the same
  // stays the very node it was, and only what changed — as a rule the last, open block — is touched. The words of a
  // finished frame are exactly a full rendering of the text: the same nodes, attributes and words.
  //
  // While a text is coming ({ streaming: true }) one thing more (Е. «Печать»): what came in the last 150 ms shows from
  // 0,4 to full — each piece with its own age, so the fade does not start over on every frame. It is put on the fresh
  // rendering before it is laid on. No caret: the blinking ▋ at the end of the words is gone since 03.12.2026 (Gennady,
  // «черновик без шума»); the three dots of an answer with no word yet stay (wc-app.css).
  const FADE_MS = 150;
  // Places in the words for the parts of a turn that stand between them (16.12.2026, «ход как в Claude Code», вариант A
  // «Сводка словами»: words — a fold of steps — words). The owner of the node puts on it `__lexSlots` = { at(src) → [{ pos,
  // key }], mount(node) }: every drawing of the words (a frame of a stream, the end, a reload, the cut of Tap words) leaves
  // an empty `.lex-md-slot` at each place, between blocks, and mount() puts the owner's own node into it. A slot that
  // stands keeps its node through a frame laid on (morph keeps it), so a fold opened stays open while the words come.
  const SLOT_A = '\uE0A0', SLOT_B = '\uE0A1';
  const SLOT_RE = /^\s*\uE0A0([\w:-]+)\uE0A1\s*$/;
  // The place of a slot: the end of the block the place falls in (a step begins where a text block of the model ended, so
  // as a rule it is the place itself), never inside a fence of code.
  function slotPlace(src, pos) {
    const len = src.length;
    let p = Math.max(0, Math.min(len, Number(pos) || 0));
    const fences = (src.slice(0, p).match(/^\s*(```|~~~)/gm) || []).length;
    if (fences % 2 === 1) {
      const close = /^\s*(```|~~~)[^\n]*$/m.exec(src.slice(p));
      p = close ? p + close.index + close[0].length : len;
    }
    if (p >= len || /^\s*\n/.test(src.slice(p, p + 2))) return p;
    const q = src.indexOf('\n\n', p);
    return q < 0 ? len : q;
  }
  function withSlots(src, list) {
    const at = list.map((x) => ({ key: String(x.key), p: slotPlace(src, x.pos) })).sort((a, b) => a.p - b.p);
    let out = '';
    let from = 0;
    for (const x of at) {
      // the words after the place keep their own line break: no empty line more is made before them (lex-md-gap)
      const rest = src.slice(x.p);
      out += src.slice(from, x.p) + `\n\n${SLOT_A}${x.key}${SLOT_B}` + (/^\s*\n/.test(rest) || !rest ? '' : '\n\n');
      from = x.p;
    }
    return out + src.slice(from);
  }
  // The paragraphs of the marks become the empty slots; a mark that fell inside another block is only taken away.
  function markSlots(frag) {
    for (const p of Array.from(frag.querySelectorAll('p'))) {
      const m = SLOT_RE.exec(p.textContent || '');
      if (!m) continue;
      const d = document.createElement('div');
      d.className = 'lex-md-slot';
      d.setAttribute('data-slot', m[1]);
      p.replaceWith(d);
    }
    const walker = document.createTreeWalker(frag, 4 /* NodeFilter.SHOW_TEXT */);
    const stray = [];
    for (let t = walker.nextNode(); t; t = walker.nextNode()) if (t.data.indexOf(SLOT_A) >= 0) stray.push(t);
    for (const t of stray) t.data = t.data.replace(/\uE0A0[\w:-]*\uE0A1/g, '');
  }
  function into(node, src, opts) {
    // what was drawn last, for a drawing again with other slots (webchat/wc-thread.js reslot)
    if (node) node.__lexMdLast = { src, opts: opts || {} };
    const said = src;
    const slotter = node && node.__lexSlots && typeof node.__lexSlots.at === 'function' ? node.__lexSlots : null;
    const slots = slotter ? (slotter.at(String(src == null ? '' : src)) || []) : [];
    if (slots.length) src = withSlots(String(src), slots);
    const done = () => { if (slotter && typeof slotter.mount === 'function') slotter.mount(node); };
    // The sources of the bubble: given — kept on it; a frame of a stream — a text being written anew, the old numbers go;
    // neither — the ones it has.
    if (opts && 'cites' in opts) node.__lexCites = opts.cites instanceof Map ? opts.cites : null;
    else if (opts && opts.streaming) node.__lexCites = null;
    if (node.__lexCites) opts = Object.assign({}, opts, { cites: node.__lexCites });
    const frag = render(src, opts);
    if (slots.length) markSlots(frag);
    if (node.classList && !node.classList.contains('lex-md')) node.classList.add('lex-md');
    const live = !!(opts && opts.streaming);
    if (opts && opts.fields && !live) makeFields(frag, said == null ? '' : said);
    const state = node.__lexMd || (node.__lexMd = { shown: 0, marks: [], live: false });
    // Laid on in place: a frame of a stream, and the finished text right after one (its blocks are the stream's). Any
    // other drawing (history, a repaint, the words of a sheet) builds anew, as always.
    // { inPlace: true } — a finished text drawn again with something more (the numbers of its sources) is laid on too.
    // A block somebody has the cursor in keeps it: laid on too.
    const held = !live && fieldOf(document.activeElement);
    const onto = (live || state.live || !!(opts && opts.inPlace) || !!(held && node.contains(held))) && canMorph(node);
    state.live = live;
    if (!live) {
      state.shown = 0; state.marks = [];
      if (onto) morphOnto(node, frag); else node.replaceChildren(frag);
      done();
      return;
    }
    const now = (global.performance && performance.now) ? performance.now() : Date.now();
    // How long a piece fades in: the look of the pace says (LexTurnWork.FADE: a word 180 ms, a line 220, a paragraph 300).
    const fadeMs = opts && Number(opts.fadeMs) > 0 ? Number(opts.fadeMs) : FADE_MS;
    const total = (frag.textContent || '').length;
    if (total < state.shown) state.marks = [];
    const grew = total > state.shown;
    if (grew) state.marks.push({ from: state.shown, t: now });
    state.shown = total;
    state.marks = state.marks.filter((m) => now - m.t < fadeMs);
    if (state.marks.length) fade(frag, state.marks, now, fadeMs);
    if (onto) morphOnto(node, frag); else node.replaceChildren(frag);
    done();
  }

  // Lay `next` (a fresh rendering, not on the page) onto the children of `cur`: equal nodes stay, a node of the same tag
  // takes the other's attributes and children, the rest is replaced. A text node takes the new words. The result is
  // node for node what `next` was.
  const HTML_NS = 'http://www.w3.org/1999/xhtml';
  const canMorph = (n) => !!(n && n.childNodes && typeof n.replaceChild === 'function' && typeof n.isEqualNode === 'function');
  // The Copy buttons of the blocks get the words of this frame (a button that stayed has the words it was made with).
  function morphOnto(cur, next) {
    const words = next.querySelectorAll ? Array.from(next.querySelectorAll('.lex-code-copy'), (b) => b.__lexWords) : [];
    morphKids(cur, next);
    if (words.length) cur.querySelectorAll('.lex-code-copy').forEach((b, i) => { if (words[i]) b.__lexWords = words[i]; });
  }
  const isFading = (n) => n.nodeType === 1 && n.classList.contains('lex-md-new');
  function morphKids(cur, next) {
    const want = Array.from(next.childNodes);
    // the pieces still fading in the fresh rendering, by their place in the words (fade, data-key)
    const keyOf = (n) => (isFading(n) ? n.getAttribute('data-key') : null);
    const fadingKeys = new Set(want.map(keyOf).filter(Boolean));
    for (let i = 0; i < want.length; i++) {
      let have = i < cur.childNodes.length ? cur.childNodes[i] : null;
      const w = want[i];
      // A piece that finished fading is words of a text now (fade): it goes, and what follows it is matched.
      while (have && isFading(have) && !fadingKeys.has(keyOf(have))) { const nx = have.nextSibling; cur.removeChild(have); have = nx; }
      // Those words are a text of their own when no text stood before them — at the beginning of a line, after a bold: it goes
      // in before what stands (29.12.2026). Laid onto its neighbour it made that one and all after it anew: words that still
      // faded in began again.
      if (have && have.nodeType === 1 && w.nodeType === 3 && (isFading(have) || (want[i + 1] && want[i + 1].nodeName === have.nodeName))) { cur.insertBefore(w, have); continue; }
      // A slot of a part of the turn (into, __lexSlots) that is new here goes in before what stands; one that is gone
      // goes out: the blocks around it stay the nodes they are, never laid onto their neighbours.
      const slotW = w.nodeType === 1 && w.classList && w.classList.contains('lex-md-slot');
      const slotH = !!have && have.nodeType === 1 && have.classList && have.classList.contains('lex-md-slot');
      if (have && slotW && !slotH) { cur.insertBefore(w, have); continue; }
      if (have && slotH && !slotW) { const nx = have.nextSibling; cur.removeChild(have); have = nx; }
      if (!have) cur.appendChild(w);
      else if (!morph(have, w)) cur.replaceChild(w, have);
    }
    while (cur.childNodes.length > want.length) cur.removeChild(cur.childNodes[want.length]);
  }
  function morph(have, want) {
    if (have.nodeType !== want.nodeType) return false;
    // A slot of a part of the turn (into, __lexSlots) keeps the node its owner put in it.
    if (have.nodeType === 1 && have.classList && have.classList.contains('lex-md-slot')) {
      return !!(want.classList && want.classList.contains('lex-md-slot')) && want.getAttribute('data-slot') === have.getAttribute('data-slot');
    }
    if (have.nodeType === 3) { if (have.data !== want.data) have.data = want.data; return true; }
    if (have.nodeType !== 1 || have.nodeName !== want.nodeName) return have.isEqualNode(want);
    if (have.isEqualNode(want)) return true;
    // The field in use is the reader's: its words are kept already (keepField), the cursor stays where it is.
    if (have.hasAttribute('data-lex-field') && have === document.activeElement && have.getAttribute('data-lex-field') === want.getAttribute('data-lex-field')) return true;
    // A piece still fading in (fade) stays only as the same piece: its animation runs from its own birth, and a new
    // delay on a running one would count its age twice. Other words in its place — a new piece, a new animation.
    if (have.classList && have.classList.contains('lex-md-new')) return want.classList.contains('lex-md-new') && have.textContent === want.textContent && have.getAttribute('data-key') === want.getAttribute('data-key');
    // Copy of a block (copyButton) stays: it takes the words from itself, given on every frame (morphOnto), and goes from
    // off to on when its block is written. Another button, a box, a drawing — taken new.
    const copy = have.classList && have.classList.contains('lex-code-copy') && want.classList.contains('lex-code-copy');
    if (want.namespaceURI !== HTML_NS || (!copy && (want.nodeName === 'BUTTON' || want.nodeName === 'INPUT'))) return false;
    for (const a of Array.from(have.attributes)) if (!want.hasAttribute(a.name)) have.removeAttribute(a.name);
    for (const a of Array.from(want.attributes)) if (have.getAttribute(a.name) !== a.value) have.setAttribute(a.name, a.value);
    if (copy) { have.disabled = want.disabled; return true; }
    morphKids(have, want);
    return true;
  }

  function fade(node, marks, now, fadeMs) {
    const walker = document.createTreeWalker(node, 4 /* NodeFilter.SHOW_TEXT */);
    const texts = [];
    for (let t = walker.nextNode(); t; t = walker.nextNode()) texts.push(t);
    let pos = 0;
    for (const t of texts) {
      const len = t.data.length;
      const start = pos;
      pos += len;
      if (t.parentNode && t.parentNode.closest && t.parentNode.closest('.lex-code-copy')) continue;
      // The pieces of this text node that came in a mark still fading.
      let cut = [];
      marks.forEach((m, k) => {
        const end = k + 1 < marks.length ? marks[k + 1].from : Infinity;
        const a = Math.max(m.from, start) - start;
        const b = Math.min(end, pos) - start;
        if (b > a) cut.push({ a, b, age: now - m.t });
      });
      if (!cut.length) continue;
      const parts = [];
      let at = 0;
      for (const c of cut) {
        if (c.a > at) parts.push(document.createTextNode(t.data.slice(at, c.a)));
        const s = el('span', t.data.slice(c.a, c.b), 'lex-md-new');
        // its place in the words, as a key: a piece that faded in goes back into the words, and a new piece of the same
        // word («the») in the same frame is another node, not the old one drawn again
        s.setAttribute('data-key', `md:${start + c.a}`);
        s.style.animationDelay = `-${Math.round(c.age)}ms`;
        if (fadeMs && fadeMs !== FADE_MS) s.style.animationDuration = `${fadeMs}ms`;
        parts.push(s);
        at = c.b;
      }
      if (at < len) parts.push(document.createTextNode(t.data.slice(at)));
      t.replaceWith(...parts);
    }
  }

  // A press on a hidden text shows it; a press on a link whose words are not its address asks first (А. «Вопрос у
  // ссылки»: the dialog of Lex, В7.16, with the whole address). One listener for the document, so a text drawn
  // anywhere — a stream frame, a copy in a sheet — needs nothing of its own.
  function onPress(e) {
    const t = e.target && e.target.closest ? e.target : null;
    if (!t) return;
    // The press is answered once. On the page lex-me.club/app this file runs twice — in the page and in the extension's
    // own world (its content scripts are on every site) — and both listen on the one document: the first that answers
    // prevents the default, the second sees it and leaves the press alone (a quote would fold and unfold again, a link
    // would ask twice).
    if (e.defaultPrevented) return;
    const fold = t.closest('.lex-md-quote-more');
    if (fold) {
      e.preventDefault();
      e.stopPropagation();
      const q = fold.closest('blockquote');
      if (q) q.classList.toggle('is-open');
      return;
    }
    const sp = t.closest('.lex-md-spoiler');
    if (sp && !sp.classList.contains('is-open')) {
      e.preventDefault();
      e.stopPropagation();
      sp.classList.add('is-open');
      sp.removeAttribute('role');
      sp.removeAttribute('aria-label');
      return;
    }
    // A thing of Lex (markGo): the page opens it in place — the chat, the message in it, the order, the agent, the page of
    // Docs, the folder, the space (wc-app.js openLexLink). ⌘ / Ctrl / Shift / the middle button — the address, as any link;
    // no page to open it (the extension) — the address too.
    const goA = t.closest('a[data-lex-go]');
    if (goA && !(e.metaKey || e.ctrlKey || e.shiftKey || e.button > 0) && typeof global.__lexGo === 'function') {
      e.preventDefault();
      e.stopPropagation();
      global.__lexGo(goA.dataset.lexGo, goA.dataset.lexMsg || null, goA);
      return;
    }
    const a = t.closest('a.lex-link[data-lex-ask]');
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button > 0) return;
    // The dialog of the place: the page's (WcUI.confirm, В7.16) or the extension's (LexDialog). Neither — the link opens.
    const href = a.href;
    const W = global.WcUI;
    const D = global.LexDialog;
    let asked = null;
    if (W && typeof W.confirm === 'function' && document.getElementById('wc-modal')) {
      asked = W.confirm('Open link?', href, { okText: 'Open', cancelText: 'Cancel' });
    } else if (D && typeof D.ask === 'function') {
      asked = D.ask({ title: 'Open link?', text: href, options: [{ id: 'open', label: 'Open', primary: true }], cancelLabel: 'Cancel' })
        .then((id) => id === 'open');
    }
    if (!asked) return;
    e.preventDefault();
    e.stopPropagation();
    asked.then((yes) => { if (yes) global.open(href, '_blank', 'noopener,noreferrer'); });
  }
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('input', onFieldInput, true);
    // Escape leaves the field, and only that: the tile and the window keep theirs for the next one.
    document.addEventListener('keydown', (e) => {
      const f = e.key === 'Escape' && !e.isComposing && !e.defaultPrevented ? fieldOf(e.target) : null;
      if (!f) return;
      e.preventDefault();
      e.stopPropagation();
      f.blur();
    }, true);
    document.addEventListener('click', onPress, true);
    document.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.classList && e.target.classList.contains('lex-md-spoiler')) onPress(e);
    }, true);
  }

  // fields — the blocks of text are fields on this page (webchat/wc-thread.js); off everywhere else.
  global.LexMarkdown = { render, into, mendLine, fields: false, forgetFields, typingIn };
  global.WcMarkdown = global.LexMarkdown;
})(typeof self !== 'undefined' ? self : globalThis);
