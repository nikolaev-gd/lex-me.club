// lex-message.js — the common parts of every chat where messages come without the person:
// the feeds of Extended Mind, the chats of its questions, the order chats of Profi.ru, the
// letter of a news chat. One file for the extension and the page lex-me.club/app (the Mac
// app shows that page); the iPhone has the same parts in ios/Lex/Lex/Parts/.
//
//   message({ name, at | timeText, body | text, tail, cls })   a message of a person or a
//                       program: no bubble, no frame; the sender's name in bold and the time
//                       beside it, the text under them. `body` is a ready node, `text` plain text.
//   dayLine(at)         the day in the middle, between two days: «Today», «Yesterday», the day of the week within
//                       six days, then «November 20» («November 20, 2025» in another year) — dayName(at, now)
//   newLine(n)          one line «N new messages» over the first unread message («New messages» without n)
//   mark(host, since)   put the day lines and the «N new messages» line among the turns of a chat:
//                       every turn with data-at counts for the days; a turn with data-in
//                       (it came without the person) newer than `since` is unread
//   entry(view, turnAt) a record of «Разбор» or «Обращения к базе» as a message, from the
//                       view the server built of its data (em_entry, lex_em_entry_view)
//   entry(view, turnAt, o)   a record of «Разбор» whose view has its look (`lane`, 2026-11-14,
//                       ios/Lex/STANDARD.md В7.28) is one bubble — intake() below
//   intake(view, o)     a record of «Разбор» as one message: the mark of the channel and who it is
//                       about, the time; the line of sense; the facts as plain lines, more than
//                       three folded under «Ещё N фактов»; yellow lines for a number over its limit;
//                       the numbers of an unfolded record; what the database dropped; «База задала
//                       тебе вопрос». No facts — one thin line. o = { timeText, open, onToggle(),
//                       onQuestion(texts) }
//   task(look, o)       a task of «Обращения к базе» as one message (В7.30, 2026-11-15): who asked, the
//                       time of the last request, the task, what was not right in words (yellow, soft,
//                       red), how many requests; a press shows them in words, five and «Ещё N». The look
//                       comes from the server (the key `task` of em_entry). o = { open, all, onToggle(),
//                       onMore() }; taskWords(text, at) — a text of the look with the device's times
//
// A chat drawn as in Telegram (2026-11-13, the order chats of Profi.ru first; its list of turns
// carries the class `lex-bubbles`, which also turns the day line into a plate in the middle):
//   bubble({ side, tone, label, body | text, stamp })   a message in a bubble: side 'in' on the
//                       left (the other person), 'out' on the right (what went to them); tone
//                       'self' (a word of the person to the model) and 'bot' (the model's
//                       answer, a dashed frame) change only the colour
//   stamp({ channel, at | timeText, tail })   the line under the text: the icon of the
//                       channel the message came by (its name on hover), the time, then `tail` (ticks)
//   channel(id)         the icon of a channel, 14 px: profi, max, telegram, whatsapp,
//                       instagram, facebook, threads, linkedin, x (CHANNELS has their names)
//   photos(list)        the photos of a message (2026-11-14, a photo the client sent on Profi.ru):
//                       [{ url, width, height }] → a node for `media` of bubble(); a press opens the
//                       photo whole in a new tab. Only https addresses; the server lets through only
//                       Profi's picture server (profi_client_photos.sql). None — null
//   files(list, io)     the stored files of a message (2026-11-14, files a client sent in Telegram,
//                       Max, WhatsApp or on Profi.ru, supabase/migrations/chat_files.sql):
//                       [{ kind, path, mime, bytes, name, duration, width, height, missing }] → a node
//                       for `media` of bubble(): photos as photos() draws them, a voice message as a
//                       row with a play button, its wave of bars across its room, its time and its speed (1×–2.5×, one for
//                       the device; a press — the next one, a hold — the menu) and, with `transcript` on the file,
//                       the button of its text under it, a video as a tile that plays in place, a document as a
//                       card that opens it; a file that did not come — the card with the reason. The
//                       parts know no server: io = { blob(path) → Promise<object URL | null>,
//                       link(path, { download }) → Promise<address | null> } comes from the page. None — null
//   files(list, io, { free: true })   the same files outside a bubble: the person's own message in a
//                       chat of Lex (2026-11-17), over his bubble at the right edge; an item with `busy` and no
//                       path is a file of a message that waits for it (27.11.2026): its card from name, type and
//                       size, no link, paler, the common ring on its mark after 500 ms
//   fileChip({ name, mime, bytes }, { busy, onRemove })   a file over the composer before the
//                       message goes (В7.49): the card of a document, the common ring after 500 ms while busy, a cross 44
//   bubble({ …, media })   `media` (photos, files) stands over the text, as in Telegram; a bubble of
//                       photos without words has no line of text
//   bubble({ …, copy })   `copy` → Promise<bool>: a Copy mark inside, top right, the text flows
//                       round it (В7.22); a tick for 1,5 s once it copied
//   digest(words, markdown)   the text of a bubble whose file the database read (В7.21, 21.11.2026, the
//                       agent «Разбор вложений»): the person's own words as any text, then the digest in
//                       Markdown (WcMarkdown: lists, tables, bold, strikethrough); a wide table scrolls
//                       sideways inside the bubble. → a node for `body` of bubble()
//   editField({ value, label, onInput, onKey })   words as a field that grows with them (В7.20, Edit → Save of
//                       the card of a message to a person, lex-draft-box.js): body, the field, grow(), focus().
//                       A message to a person that has not gone is never a bubble: it is that card (07.12.2026).
//   sendHold({ channel, words, label, onSend, items, fit, main })   the button that sends a text to a
//                       person (В7.23): a second button with the mark of the place and «Hold to send
//                       to Dmitry»; a tap sends nothing, a hold of 480 ms sends; «⋯» by it opens
//                       items() → { send, more }; main — the main look of the card of the page («Да»,
//                       В7.51): no mark of the place, the fill of the hold
//   notice({ channel, body | text, at, live, line })   a notice of a service as a plate in the middle; live —
//                       'reading' (a pulsing yellow dot: «Lex is reading the chat…») or 'call' (a green dot: a call
//                       going on); line — a thin line over the whole lane with the words in its middle («Model
//                       changed to Opus 5.5», the chat with the model)
//   fold({ text, action, onClick, icon })   one line in the middle for what is kept off the screen;
//                       icon 'check' — a tick in place of the eye (tasks without remarks, В7.30)
//   talkMark({ count, open, onClick }), setTalkMark(node, o | null)   the mark of the talk with Lex in the line of the time
//                       of a message that went to the person (В7.4, 02.12.2026): a press shows and hides that talk
//                       (FoldLine.discussion)
//   avatar(name, { photo, io, size })   the photo or the letter of a person (В7.12): the stored
//                       photo (chat-files/…) in a circle, the letter on a colour from the name until it
//                       came and when there is none; io = { blob(path) } as files() takes; size 40
//                       (default), 48 (the line of a chat) or 96 (the card of a person)
//   avatarMark(channel, size)   the mark of a channel 28 on a round ground in place of a person
//                       (the line of New orders)
//   avatarBrand(size)   the Lex mark (lex-brand-mark.js) on the same round ground, in place of a person: the
//                       line of the bot's service chat «Агент Профи» (19.11.2026)
//   order({ … })        the message of an order in the chat of new orders of Profi.ru (В7.29): the grey
//                       part of the client, the blue part of the bot's reply with the buttons, a yellow
//                       band «Not sure» on top; a done order folded in three lines that open in place
//   countdown(button)   Cancel with the countdown on it: the seconds and a ground that melts → { set }
//   eyeOff(size), sparkle(size)   the crossed eye (seen by the person alone) and the mark of
//                       the model
//
// Buttons (В7.6, В7.7) and the questions of the database (2026-11-14, the feed «Questions» of
// Extended Mind, ios/Lex/STANDARD.md В7.24–В7.26):
//   button({ label, note, main, danger, left })   the chip (Gennady 08.12.2026): the main (main: true), the dangerous
//                       (danger: true) or the second one, 32 high in a zone of 44, radius 8, 14/500; `left` — the words
//                       at the left, the height grows with them (a variant of a question); `note` — a second line 12/400
//                       under the words
//   unsent({ note, money, gateRaw, sending, onRetry, onTopUp, onEdit, copy, onDelete })   under the
//                       person's bubble when Lex did not take the message (В7.47, 2026-11-16): the red
//                       «Not sent» and the reason, «Top up» (money only), «Retry», «⋯» with «Edit», «Copy»
//                       (copy() — its words) and «Delete»; `sending` — a retry on its way. The person's row carries `lex-unsent`.
//   taskStop({ onStop })   Stop of a development task under its row mac:<N> while it runs (В7.77,
//                       2026-11-23): the second button of its own width, a square and «Stop»; a press turns the
//                       ring at once, onStop() → Promise: resolved — the button goes (the row comes back
//                       «остановлено» by the signal), rejected — it is back and the caller says why.
//                       devTaskOf(uid, state) — the number N of a row mac:<N> that is «streaming», else null
//                       el.update(o) redraws it in place
//   question(v, o)      a question of the database as one message: v is its view from the server
//                       (lex_em_question_view: text, choices, state, answer, reason). Waiting — the
//                       bubble with its variants inside and the quiet «Пропустить» under them;
//                       answered or withdrawn — one line, a press unfolds it. o = { at, pending,
//                       open, onChoice(i), onToggle() }
//   whois(o)            the message of the agent «Кто это» (В7.54, 21.11.2026, no buttons): o.message — the bubble of
//                       the other side, 86 %: the mark (sparkle, «Lex», o.mark; o.attention —
//                       an attach that stands: the mark, the ground and a rim of `--attention`), o.headline,
//                       o.rows [{ caption, name, sub, face: { name, photo, io, deal }, href | onPress }] — the lines of
//                       who is who (a link where it opens something), the words (Markdown the caller drew into `body`,
//                       links of Lex go to onGo), o.ask under a line, o.note { error }, the time. Without o.message —
//                       a word of an agent in its task chat (В7.50): the mark of Lex over the words, the time; with
//                       o.task and o.author (the agent's name, boards AgChat, AgChatWaiting) — a word with no bubble:
//                       the sparkle and the name, the words, the time on the left.
//                       o = { message, task, author, mark, wait, headline, rows, body | text, ask, note, at, onGo(place) }
//   questionPack(p, o)  the waiting questions with the same variants as one message: a title, a row
//                       per question, one button for all and «По одному». p = { members:
//                       [{ uid, at, view }], all, openRow, recording, errors, pending }, o = { onAll(),
//                       onOneByOne(), onMore(), onRow(uid), onChoice(uid, i) }
//   packTitle(members), packRows(members)   the words of a pack: what all its questions share, and
//                       what each says of its own
//
// News (2026-11-15, ios/Lex/STANDARD.md В7.31–В7.32):
//   newsCard(o)         a card of the feed of News, one button: the dot of a news not read, the mark
//                       of the kind of source, its name, the author, the time; the title, the subtitle,
//                       the line of a long read. o = { kind, source, author, at | timeText, title, sub,
//                       foot, unread, onOpen }; newsCardRead(card) — read now
//   newsKind(id, size), newsKindName(id), NEWS_KINDS   the mark and the word of a kind of source
//   newsSource(o)       the source of a news in the head of its screen: the mark and the name, the date
//                       and the time under them. o = { kind, source, at | timeText }; newsWhen(at) — the
//                       words of that date
//   talkLine(text)      a line with words in the middle — «Обсуждение с Lex» under the text of a news
// News in its new look (15.12.2026, the feed A2 and the article A; the iPhone's Parts/News.swift, part for part):
//   newsRow(o)          a row of the feed: no bubble, no line, no dot; three looks by the kind (newsRowLook) — a letter,
//                       a headline (3DNews), a picture at the left (Point.md). o = { kind | look, title, sub, picture,
//                       time, read, onOpen }; newsRowRead(row) — read now; newsAgo(at) — «2 часа назад», «Вчера»
//   newsArticleParts(text, lead)  { pictures, text }: the pictures `![caption](url)` of a site out of its text (and its
//                       first paragraph when it is the lead word for word)
//   newsArticleTop(o, node) the title 28, the author line 15, the lead 20, the gallery (newsGallery(pictures))
//   newsArticleText(node, text)  the text of an article in its own look (never the body of an answer)
//   newsTranslating()   «Перевожу на русский» with the sign «Lex thinks»
//   newsSourcePill(o)   the source in the head of an article: the face 32 with the site's icon (newsFavicon) and the name
//   newsWhenRu(at), newsDayRu(at)   «Сегодня, 18:33», «12 ноября»
//   replyBar({ head, text, edit, ask, onClose })   the line of a reply, the top row inside the message box: the
//                       message the next one answers (Reply), the one being edited, the one Lex is asked about
//
// The look of a message as in Telegram (2026-11-16, ios/Lex/STANDARD.md В7.35–В7.40; what a message
// carries is `looks` of profi_open):
//   quote(q, o)         the quote of the message a reply answers, inside its bubble: a bar, the name and
//                       one line; a press opens its sheet. q = { uid, who, name, text, kind, seconds,
//                       photo }, o = { io, onPress(q) }
//   bubble({ …, forwarded, quote, big, reactions, after, faded })   «Forwarded from …» on top, the
//                       quote over the text, emoji alone at 22, the reactions left of the stamp, the
//                       earlier text under it, a deleted message paler
//   stamp({ …, edited, deleted })   «edited», or a bin and «deleted», before the time
//   emojiOnly(text)     the text is emoji alone
//   reactions(list, o), forwarded(name), earlier(edits)   the pills of reactions, the line of a
//                       forward, the earlier versions of an edited message
//   sticker(o)          a sticker without a bubble and the pill «Sticker · time» under it
//   ticks(status), setTicks(svg, status)   the ticks under what went, in every channel (В7.2): the step of the
//                       ladder sent | delivered | read | played (`status` from the server; true — read)
//   messageSheet({ nodes, lit, onShow, onReply })   the insides of the sheet of a message: the
//                       message in a frame with its neighbours, «Show in chat» and «Reply»
//   messageIcon(name, size)   the marks of the menu of a message: 'reply', 'copy', 'earlier'
//
// A chat or a section is built only from these parts and from lex-section.js (CLAUDE.md,
// docs/spec/27-sections.md, «Сообщения»). What is missing becomes a part here, for all.
(function (global) {
  'use strict';

  // A text with its links (lex-links.js): an address, a mail, a phone in it opens, as in a message.
  function linked(tag, cls, text, o) {
    const n = make(tag, cls);
    if (global.LexLinks) global.LexLinks.into(n, text || '', null, o); else n.textContent = text || '';
    return n;
  }
  function make(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  // A face that opens or folds on a press and whose words still select (block 2, 2026-11-18): a <button> lets no
  // selection begin in it, so a card of News, a record of a feed, a folded question are this instead — the role of a
  // button, Tab, Enter and Space; a click that ends a selection in it is the selection, not a press.
  function pressFace(tag, cls) {
    const n = make(tag || 'div', cls);
    n.setAttribute('role', 'button');
    n.tabIndex = 0;
    n.classList.add('lex-press');
    n.addEventListener('click', (e) => {
      const sel = global.getSelection && global.getSelection();
      if (sel && !sel.isCollapsed && sel.rangeCount && sel.getRangeAt(0).intersectsNode(n) && String(sel).trim()) {
        e.stopImmediatePropagation();
        e.preventDefault();
      }
    }, true);
    n.addEventListener('keydown', (e) => {
      if (e.target !== n || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      n.click();
    });
    return n;
  }

  function toDate(at) {
    if (at == null || at === '') return null;
    const d = at instanceof Date ? at : new Date(at);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const pad = (n) => String(n).padStart(2, '0');
  function timeOf(at) {
    const d = toDate(at);
    return d ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : '';
  }

  // A day of the device's calendar — one set of words for the day lines and for the times of messages
  // («Yesterday, 18:02», «November 12, 21:08», newsWhen, the row of one's own message): dayName below.
  function dayKey(d) { return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; }
  const dayOf = (at, now) => dayName(at, now);

  // ── The body of a message (07.12.2026, «одно тело сообщения»; ios/Lex/STANDARD.md В7.1) ──────────────────────────
  // ONE body for every message of every chat: one's own message, the answer of a model, a message of a person and what
  // went to him, the word of an agent, a news, a record of Extended Mind, a task of an agent, the mini-feed of a tile. One
  // parser and one dialect (lex-markdown.js): links, dates, bold, lists, every line break. Where it stands decides its look
  // — in a bubble 16/21 (`.lex-bubble`), across the lane 15/21 (`.lex-md`) — not a parser of its own (as Element lays one
  // event body by the layout of its timeline). What a kind of chat has of its own comes by a parameter:
  //   format   'markdown' (default) — the text with its marks; 'plain' — a text that has none (one's own word to Lex in
  //            every chat, 08.12.2026; what a person typed in a messenger without formatting, a draft that goes out as
  //            typed): every mark stays a sign, the links, dates and line breaks are found the same way
  //   people   the words of a person from a messenger: no rule (---) and no formula
  //   lex      false — the links to the things of Lex (lex://…, https://lex-me.club/app/?go=…) stay words; by default they
  //            are links in every text but the words of a person (lex-markdown.js goOf)
  //   role     'news' — a letter: «• » is a point of a list, a paragraph that is one bold run is a subheading
  //   streaming, fadeMs, cites, inPlace — of a text still coming (LexMarkdown.into)
  // node — the node the words go into (its children are replaced); none — a new div. Returns the node.
  const PLAIN_MARKS = /[\\`*_~|<>]/g;
  function literal(text) {
    return String(text).replace(PLAIN_MARKS, '\\$&').replace(/^(\s*)([#+-])/gm, '$1\\$2').replace(/^(\s*\d+)\./gm, '$1\\.');
  }
  // A letter of News is words as they are (docs/spec/25-news.md): only its bold runs («**…**»), its links and its points
  // («• ») are marks; a lone asterisk, «# », «1.», «_» stay letters. «\*» is an asterisk the server kept inside bold.
  function newsText(text) {
    return String(text)
      .replace(/\\(?!\*)/g, '\\\\')
      .replace(/[`_~|<>]/g, '\\$&')
      .replace(/(?<![\\*])\*(?!\*)/g, '\\*')
      .replace(/^(\s*)([#+-])/gm, '$1\\$2')
      .replace(/^(\s*\d+)\./gm, '$1\\.')
      .replace(/^• /gm, '- ');
  }
  function body(node, text, o) {
    o = o || {};
    const n = node || make('div', '');
    let src = String(text == null ? '' : text);
    if (o.format === 'plain') src = literal(src);
    if (o.role === 'news') src = newsText(src);
    const md = global.LexMarkdown;
    if (!md || typeof md.into !== 'function') { n.textContent = String(text == null ? '' : text); return n; }
    const opts = {};
    for (const k of ['streaming', 'fadeMs', 'cites', 'inPlace']) if (k in o) opts[k] = o[k];
    opts.people = !!o.people;
    if (typeof o.lex === 'boolean') opts.lex = o.lex;
    // A block of text of Lex or of an agent is a field where the page says so (В7.81); the words of a person are his.
    if (md.fields && !o.people) opts.fields = true;
    md.into(n, src, opts);
    n.classList.add('lex-body');
    if (o.role === 'news') {
      n.classList.add('is-news');
      // A paragraph that is one bold run and nothing else is a subheading of the letter (В7.32).
      for (const p of n.querySelectorAll(':scope > p')) {
        const kids = [...p.childNodes].filter((c) => c.nodeType !== 3 || c.nodeValue.trim());
        p.classList.toggle('is-head', kids.length === 1 && kids[0].nodeName === 'STRONG');
      }
    }
    return n;
  }

  function message(o) {
    const root = make('div', `lex-msg${o.cls ? ` ${o.cls}` : ''}`);
    const head = make('div', 'lex-msg-head');
    // A mark before the name (o.mark, a node): the sparkle of Lex at the model's word in an order chat.
    if (o.mark) head.appendChild(o.mark);
    head.appendChild(make('span', 'lex-msg-name', o.name || ''));
    const time = o.timeText != null ? o.timeText : timeOf(o.at);
    if (time) head.appendChild(make('span', 'lex-msg-time', time));
    if (o.tail) head.appendChild(o.tail);
    root.appendChild(head);
    // The words are the one body of a message (body above); `body` — a node drawn by its caller.
    let words = o.body;
    if (!words) words = body(make('div', 'lex-msg-text'), o.text || '', { format: o.format });
    else words.classList.add('lex-msg-body');
    root.appendChild(words);
    return root;
  }

  // The words of the day line (the canvas «Служебное ленты», 29.11.2026, as in Telegram): «Today», «Yesterday», the day
  // of the week within six days, then «November 20», with the year when it is not this one.
  const DAY_WORDS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MONTH_WORDS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
    'November', 'December'];
  function dayName(at, now) {
    const d = toDate(at);
    if (!d) return '';
    const today = now ? new Date(now) : new Date();
    const a = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const b = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const back = Math.round((a - b) / 864e5);
    if (back === 0) return 'Today';
    if (back === 1) return 'Yesterday';
    if (back > 1 && back < 7) return DAY_WORDS[d.getDay()];
    const base = `${MONTH_WORDS[d.getMonth()]} ${d.getDate()}`;
    return d.getFullYear() === today.getFullYear() ? base : `${base}, ${d.getFullYear()}`;
  }
  // The day line carries its day (data-day) for the floating date of the chat (webchat/wc-thread.js, paintDays).
  const dayLine = (at) => {
    const n = make('div', 'lex-msg-day', '');
    n.appendChild(make('span', 'lex-msg-day-text', dayName(at)));
    const d = toDate(at);
    if (d) n.dataset.day = dayKey(d);
    return n;
  };
  const newLine = (n) => {
    const count = Number(n) > 0 ? Math.floor(Number(n)) : 0;
    const line = make('div', 'lex-msg-new', count ? `${count} new message${count === 1 ? '' : 's'}` : 'New messages');
    if (count) line.dataset.count = String(count);
    return line;
  };

  // Walk the turns in order. A day line goes over the first turn of every day; the «Новые»
  // line over the first turn that came without the person after `since`. Lines from an
  // earlier pass go first, so the pass is safe to repeat after every change of the chat.
  // A day line that stands already stays the same node where it stands (03.12.2026: a chat opened from its copy marks its
  // turns again when its «seen» comes, and the line «Today» was taken out and put back in one frame — the motion check).
  function mark(host, since) {
    if (!host) return;
    const old = new Map();
    for (const n of host.querySelectorAll(':scope > .lex-msg-day')) {
      const k = `${n.dataset.day || ''}|${n.textContent}`;
      if (old.has(k)) n.remove(); else old.set(k, n);
    }
    // the line over an answer of the model not read stays: its chat keeps it for the visit (wc-thread.js answerCheck)
    for (const n of host.querySelectorAll(':scope > .lex-msg-new:not(.is-answer)')) n.remove();
    const from = toDate(since);
    let day = null;
    let newDone = !from;
    // How many came since: the number of the line «N new messages».
    const unread = from ? [...host.children].filter((t) => !t.hidden && t.dataset && t.dataset.in === '1'
      && toDate(t.dataset.at) && toDate(t.dataset.at) > from).length : 0;
    for (const t of [...host.children]) {
      // A message off the screen (the other tab of «Разбор») gets no line over it.
      if (t.hidden) continue;
      const at = toDate(t.dataset ? t.dataset.at : null);
      if (!at) continue;
      if (!newDone && t.dataset.in === '1' && at > from) {
        host.insertBefore(newLine(unread), t);
        newDone = true;
      }
      const k = dayKey(at);
      if (k !== day) {
        const before = t.previousElementSibling && t.previousElementSibling.classList.contains('lex-msg-new') ? t.previousElementSibling : t;
        const was = old.get(`${k}|${dayName(at)}`);
        if (was) {
          old.delete(`${k}|${dayName(at)}`);
          if (was.nextSibling !== before) host.insertBefore(was, before);
        } else host.insertBefore(dayLine(at), before);
        day = k;
      }
    }
    for (const n of old.values()) n.remove();
  }

  // ── a record of the database as a message ──────────────────────────────────
  // The server builds it from the record's data (lex_em_entry_view): the sender line, small
  // lines under it, the facts or the task, one plain note, one grey line of numbers. Here it
  // is only drawn. A number over its limit is yellow, failures are red.
  function stats(list) {
    const line = make('div', 'lex-msg-stats');
    (list || []).forEach((x, i) => {
      if (i) line.appendChild(document.createTextNode(' · '));
      line.appendChild(make('span', x.failed ? 'is-failed' : x.heavy ? 'is-heavy' : '', x.t || ''));
    });
    return line;
  }

  function entryBody(v) {
    const body = make('div', 'lex-msg-entry');
    for (const l of v.lines || []) body.appendChild(make('div', 'lex-msg-line', l));
    if (v.text) body.appendChild(global.LexMessage.body(make('div', 'lex-msg-text'), v.text));
    for (const f of v.facts || []) {
      const p = make('div', 'lex-msg-fact');
      const t = make('div', 'lex-msg-text');
      if (f.kind) t.appendChild(make('span', 'lex-msg-tag', f.kind));
      t.appendChild(document.createTextNode(f.text || ''));
      p.appendChild(t);
      if (f.about) p.appendChild(make('div', 'lex-msg-line', `Куда: ${f.about}`));
      body.appendChild(p);
    }
    if (v.note) body.appendChild(linked('div', 'lex-msg-note', v.note));
    if (v.stats && v.stats.length) body.appendChild(stats(v.stats));
    return body;
  }

  // The time beside the name: the moment the message came; with its day when that is not
  // the day the record stands under.
  function entryTime(v, turnAt) {
    const at = toDate(v.at) || toDate(turnAt);
    const under = toDate(turnAt);
    if (!at) return '';
    if (under && dayKey(at) !== dayKey(under)) return `${dayOf(at)}, ${timeOf(at)}`;
    return timeOf(at);
  }

  function entry(v, turnAt, o) {
    if (v && v.lane) return intake(v, Object.assign({ timeText: entryTime(v, turnAt) }, o || {}));
    return message({ name: v.name, timeText: entryTime(v, turnAt), body: entryBody(v) });
  }

  // ── A record of «Разбор» (В7.28, 2026-11-14) ─────────────────────────────────
  // One record — one message: the bubble of the other side across the whole lane, the corner 6
  // bottom left. Everything in it comes ready from the server (lex_em_intake_look): who it is about,
  // the line of sense the database wrote, how many facts to show, the yellow lines, the numbers. The
  // facts are plain lines: no kind, no «Куда:», no dots. A record without facts, without a question
  // and with every number in the norm is one thin line; a press shows it whole.
  const INTAKE_MARKS = {
    code: [['path', { d: 'M4 17l6-5-6-5' }], ['path', { d: 'M12 19h8' }]],
    notion: [['rect', { x: 5, y: 3, width: 14, height: 18, rx: 2 }], ['path', { d: 'M9 8h6' }], ['path', { d: 'M9 12h6' }],
      ['path', { d: 'M9 16h4' }]],
    call: [['path', { d: 'M6.6 3h2.8l1.4 4.2-2 1.4a12 12 0 0 0 5.6 5.6l1.4-2 4.2 1.4v2.8a2 2 0 0 1-2.2 2A16.6 16.6 0 0 1 4.6 5.2 2 2 0 0 1 6.6 3z' }]],
    mail: [['rect', { x: 3, y: 5, width: 18, height: 14, rx: 2 }], ['path', { d: 'M3.5 7l8.5 6 8.5-6' }]],
    calendar: [['rect', { x: 3.5, y: 5, width: 17, height: 15.5, rx: 2 }], ['path', { d: 'M3.5 10h17' }], ['path', { d: 'M8 3v4' }],
      ['path', { d: 'M16 3v4' }]],
  };
  const INTAKE_CHEVRON = { down: 'M6 9l6 6 6-6', up: 'M6 15l6-6 6 6', right: 'M9 6l6 6-6 6' };

  // The mark at the name, 14: a service's own (CHANNELS), or a line icon in the soft colour.
  function intakeMark(id) {
    if (CHANNELS[id]) return channel(id);
    const parts = INTAKE_MARKS[id];
    if (!parts) return null;
    const n = svg('0 0 24 24', 14);
    n.setAttribute('class', `lex-intake-mark is-${id}`);
    for (const [tag, attrs] of parts) {
      n.appendChild(shape(tag, Object.assign({ fill: 'none', stroke: 'currentColor', 'stroke-width': 2.2,
        'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, attrs)));
    }
    return n;
  }

  function chevron(way) {
    const n = svg('0 0 24 24', 16);
    n.appendChild(shape('path', { d: INTAKE_CHEVRON[way], fill: 'none', stroke: 'currentColor', 'stroke-width': 2,
      'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    return n;
  }

  // A quiet button of the record: 13/600, a chevron 16, a zone 44 high.
  function intakeAct(cls, words, way, label, onPress) {
    const b = make('button', `lex-intake-act ${cls}`);
    b.type = 'button';
    if (label) b.setAttribute('aria-label', label);
    b.append(make('span', '', words), chevron(way));
    b.addEventListener('click', (e) => {
      e.preventDefault();
      if (onPress) onPress();
    });
    return b;
  }

  function intakeHead(v, o) {
    const head = make('div', 'lex-intake-head');
    const mark = intakeMark(v.icon);
    if (mark) head.appendChild(mark);
    head.append(make('span', 'lex-intake-name', v.title || ''), make('span', 'lex-intake-time', o.timeText || ''));
    return head;
  }

  function intakeThin(v, o) {
    const b = pressFace('div', 'lex-intake-thin');
    const words = v.line || (v.summary ? `${v.title}: ${v.summary}` : (v.title || ''));
    b.setAttribute('aria-label', `${words}. Show the details`);
    b.setAttribute('aria-expanded', 'false');
    const mark = intakeMark(v.icon);
    if (mark) b.appendChild(mark);
    b.append(make('span', 'lex-intake-thin-text', words), make('span', 'lex-intake-time', o.timeText || ''));
    b.addEventListener('click', () => { if (o.onToggle) o.onToggle(); });
    return b;
  }

  function intake(v, o) {
    o = o || {};
    const open = !!o.open;
    if (v.thin && !open) return intakeThin(v, o);
    const root = make('div', `lex-intake${open ? ' is-open' : ''}`);
    root.appendChild(intakeHead(v, o));
    if (v.summary) root.appendChild(linked('div', 'lex-intake-summary', v.summary));
    const facts = (v.facts || []).map((f) => (f && f.text) || '').filter(Boolean);
    if (facts.length && (v.show === 'all' || (v.show === 'fold' && open))) {
      const list = make('div', 'lex-intake-facts');
      for (const f of facts) list.appendChild(make('div', 'lex-intake-fact', f));
      root.appendChild(list);
    }
    if (v.aside) root.appendChild(make('div', 'lex-intake-aside', v.aside));
    for (const a of v.alerts || []) root.appendChild(make('div', 'lex-intake-alert', a));
    if (open && v.numbers) root.appendChild(make('div', 'lex-intake-numbers', v.numbers));
    let tail = false;
    if (v.ask) {
      root.appendChild(intakeAct('lex-intake-ask', v.ask, 'right', null, () => o.onQuestion && o.onQuestion(v.asked || [])));
      tail = true;
    }
    // Folded: «Ещё N фактов» and a chevron down; unfolded (a long record, or a thin line shown
    // whole): «Свернуть» and a chevron up.
    if (v.show === 'fold' || (v.thin && open)) {
      const b = open
        ? intakeAct('lex-intake-more', 'Свернуть', 'up', null, o.onToggle)
        : intakeAct('lex-intake-more', v.more || 'Ещё', 'down', `Show ${facts.length} facts`, o.onToggle);
      b.setAttribute('aria-expanded', String(open));
      root.appendChild(b);
      tail = true;
    }
    if (tail) root.classList.add('ends-with-act');
    return root;
  }

  // ── A task of «Обращения к базе» (В7.30, 2026-11-15) ─────────────────────────
  // One task — one message (Gennady, 15.11.2026, the canvas «Обращения к базе: 3 варианта», board 3
  // «Сначала то, что не так»): the records of the database with the same who and what for, gathered by the
  // server (lex_em_request_task). The bubble of the other side across the lane. The head 13 in the muted
  // colour — the mark 14 and who asked, the time of the last request 12 at the right; 2 under it the task in
  // the text of the chat; 6 under it what was not right, 14, a line each: yellow — too much at once or a
  // long wait, the soft colour — requests with an error, red — every request failed; the count 12 under
  // them. The whole face is the button that shows the requests in words: the first five, «Ещё N» the rest.
  // Words and thresholds come ready from the server; here only the times go in where a text says {0}.
  const TASK_MARKS = {
    code: INTAKE_MARKS.code,
    chat: [['path', { d: 'M21 12a8 8 0 0 1-11.6 7.1L4 20l.9-5.4A8 8 0 1 1 21 12z' }]],
  };
  const TASK_SHOWN = 5;

  // A text of the look with its times: «в {0} и в {1}» → «в 20:15 и в 23:57», the device's time.
  function taskWords(text, at) {
    return String(text || '').replace(/\{(\d+)\}/g, (_, i) => timeOf((at || [])[Number(i)]));
  }

  // The mark at who asked, 14 in the soft colour: Claude Code — a terminal, a chat of Claude — a cloud of
  // talk, Lex — its sparkle.
  function taskMark(icon) {
    if (icon === 'lex') {
      const s = sparkle(14);
      s.classList.add('lex-task-mark');
      return s;
    }
    const parts = TASK_MARKS[icon];
    if (!parts) return null;
    const n = svg('0 0 24 24', 14);
    n.setAttribute('class', 'lex-task-mark');
    for (const [tag, attrs] of parts) {
      n.appendChild(shape(tag, Object.assign({ fill: 'none', stroke: 'currentColor', 'stroke-width': 2.2,
        'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, attrs)));
    }
    return n;
  }

  // task(look, { open, all, onToggle, onMore }) — open: the requests under the face; all: every one of
  // them, not the first five.
  function task(v, o) {
    o = o || {};
    const open = !!o.open;
    const root = make('article', `lex-task${open ? ' is-open' : ''}`);
    const face = pressFace('div', 'lex-task-face');
    face.setAttribute('aria-expanded', String(open));
    const head = make('span', 'lex-task-head');
    const mark = taskMark(v.icon);
    if (mark) head.appendChild(mark);
    head.append(make('span', 'lex-task-who', v.who || ''), make('span', 'lex-task-time', timeOf(v.last)));
    face.append(head, make('span', 'lex-task-why', v.why || ''));
    for (const n of v.notes || []) {
      face.appendChild(make('span', `lex-task-note is-${n.tone === 'danger' || n.tone === 'attention' ? n.tone : 'soft'}`,
        taskWords(n.t, v.at)));
    }
    if (v.count_line) face.appendChild(make('span', 'lex-task-count', taskWords(v.count_line, v.at)));
    face.addEventListener('click', (e) => {
      e.preventDefault();
      if (o.onToggle) o.onToggle();
    });
    root.appendChild(face);
    if (!open) return root;
    const calls = Array.isArray(v.calls) ? v.calls : [];
    const shown = o.all ? calls : calls.slice(0, TASK_SHOWN);
    const list = make('div', 'lex-task-calls');
    for (const c of shown) {
      const row = make('div', 'lex-task-call');
      row.append(make('span', 'lex-task-call-words', c.t || ''), make('span', 'lex-task-call-time', timeOf(c.at)));
      list.appendChild(row);
    }
    root.appendChild(list);
    const rest = calls.length - shown.length + (Number(v.more) || 0);
    if (!o.all && rest > 0) {
      const b = intakeAct('lex-intake-more', `Ещё ${rest}`, 'down', `Show ${rest} more requests`, o.onMore);
      b.setAttribute('aria-expanded', 'false');
      root.appendChild(b);
      root.classList.add('ends-with-act');
    } else if (o.all && calls.length > TASK_SHOWN) {
      if (Number(v.more) > 0) list.appendChild(make('div', 'lex-task-call-more', `Ещё ${v.more} — в базе`));
      const b = intakeAct('lex-intake-more', 'Свернуть', 'up', null, o.onToggle);
      b.setAttribute('aria-expanded', 'true');
      root.appendChild(b);
      root.classList.add('ends-with-act');
    }
    return root;
  }

  // ── a chat as in Telegram ───────────────────────────────────────────────────
  // Where a message came from: its name, the colour of the name (null — the main colour of the
  // text, readable in both themes) and the outline of its mark from Simple Icons (CC0); the
  // icons are drawn by channel() below.
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const MAX_MARK = 'M50.76 .26C78.29 .26 99.89 22.6 99.89 50.15S77.61 99.49 51.02 99.49c-9.43 0-14-1.33-21.37-6.54-.51-.36-1.2-.27-1.63.19-5.66 6.05-20.17 10.29-20.84 2.04C7.19 80.79 0 71.45 0 49.88 0 21.55 23.22.26 50.76.26ZM51.53 24.81C38.46 24.13 28.26 33.2 26.01 47.38c-1.86 11.75 1.44 26.07 4.27 26.8 1.2.31 4.08-1.9 6.18-3.88.39-.37.99-.44 1.45-.15 3.27 2 6.97 3.5 11.05 3.71 13.41.7 25.3-9.8 26.01-23.21.7-13.41-10.02-25.14-23.44-25.84Z';
  const CHANNELS = {
    profi: { name: 'Профи.ру', color: null },
    max: { name: 'Max', color: 'gradient' },
    telegram: { name: 'Telegram', color: '#2AABEE',
      d: 'M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z' },
    whatsapp: { name: 'WhatsApp', color: '#25D366',
      d: 'M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z' },
    // Gmail (31.12.2026): the mark in its red on a white square, the name plain.
    gmail: { name: 'Gmail', color: null,
      d: 'M24 5.457v13.909c0 .904-.732 1.636-1.636 1.636h-3.819V11.73L12 16.64l-6.545-4.91v9.273H1.636A1.636 1.636 0 0 1 0 19.366V5.457c0-2.023 2.309-3.178 3.927-1.964L5.455 4.64 12 9.548l6.545-4.91 1.528-1.145C21.69 2.28 24 3.434 24 5.457z' },
    // The places of a call (В7.42, 2026-11-16): the mark of the service, the name plain. A call of the iPhone
    // through the Mac comes as FaceTime and is shown as Phone; FaceTime has no mark of its own (Gennady).
    zoom: { name: 'Zoom', color: null },
    meet: { name: 'Google Meet', color: null,
      d: 'M5.53 2.13 0 7.75h5.53zm.398 0v5.62h7.608v3.65l5.47-4.45c-.014-1.22.031-2.25-.025-3.46-.148-1.09-1.287-1.47-2.236-1.36zM23.1 4.32c-.802.295-1.358.995-2.047 1.49-2.506 2.05-4.982 4.12-7.468 6.19 3.025 2.59 6.04 5.18 9.065 7.76 1.218.671 1.428-.814 1.328-1.64v-13a.828.828 0 0 0-.877-.825zM.038 8.15v7.7h5.53v-7.7zm13.577 8.1H6.008v5.62c3.864-.006 7.737.011 11.58-.009 1.02-.07 1.618-1.12 1.468-2.07v-2.51l-5.47-4.68v3.65zm-13.577 0c.02 1.44-.041 2.88.033 4.31.162.948 1.158 1.43 2.047 1.31h3.464v-5.62z' },
    telemost: { name: 'Telemost', color: null },
    phone: { name: 'Phone', color: null,
      d: 'M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z' },
    instagram: { name: 'Instagram', color: '#FF6B9A',
      d: 'M7.0301.084c-1.2768.0602-2.1487.264-2.911.5634-.7888.3075-1.4575.72-2.1228 1.3877-.6652.6677-1.075 1.3368-1.3802 2.127-.2954.7638-.4956 1.6365-.552 2.914-.0564 1.2775-.0689 1.6882-.0626 4.947.0062 3.2586.0206 3.6671.0825 4.9473.061 1.2765.264 2.1482.5635 2.9107.308.7889.72 1.4573 1.388 2.1228.6679.6655 1.3365 1.0743 2.1285 1.38.7632.295 1.6361.4961 2.9134.552 1.2773.056 1.6884.069 4.9462.0627 3.2578-.0062 3.668-.0207 4.9478-.0814 1.28-.0607 2.147-.2652 2.9098-.5633.7889-.3086 1.4578-.72 2.1228-1.3881.665-.6682 1.0745-1.3378 1.3795-2.1284.2957-.7632.4966-1.636.552-2.9124.056-1.2809.0692-1.6898.063-4.948-.0063-3.2583-.021-3.6668-.0817-4.9465-.0607-1.2797-.264-2.1487-.5633-2.9117-.3084-.7889-.72-1.4568-1.3876-2.1228C21.2982 1.33 20.628.9208 19.8378.6165 19.074.321 18.2017.1197 16.9244.0645 15.6471.0093 15.236-.005 11.977.0014 8.718.0076 8.31.0215 7.0301.0839m.1402 21.6932c-1.17-.0509-1.8053-.2453-2.2287-.408-.5606-.216-.96-.4771-1.3819-.895-.422-.4178-.6811-.8186-.9-1.378-.1644-.4234-.3624-1.058-.4171-2.228-.0595-1.2645-.072-1.6442-.079-4.848-.007-3.2037.0053-3.583.0607-4.848.05-1.169.2456-1.805.408-2.2282.216-.5613.4762-.96.895-1.3816.4188-.4217.8184-.6814 1.3783-.9003.423-.1651 1.0575-.3614 2.227-.4171 1.2655-.06 1.6447-.072 4.848-.079 3.2033-.007 3.5835.005 4.8495.0608 1.169.0508 1.8053.2445 2.228.408.5608.216.96.4754 1.3816.895.4217.4194.6816.8176.9005 1.3787.1653.4217.3617 1.056.4169 2.2263.0602 1.2655.0739 1.645.0796 4.848.0058 3.203-.0055 3.5834-.061 4.848-.051 1.17-.245 1.8055-.408 2.2294-.216.5604-.4763.96-.8954 1.3814-.419.4215-.8181.6811-1.3783.9-.4224.1649-1.0577.3617-2.2262.4174-1.2656.0595-1.6448.072-4.8493.079-3.2045.007-3.5825-.006-4.848-.0608M16.953 5.5864A1.44 1.44 0 1 0 18.39 4.144a1.44 1.44 0 0 0-1.437 1.4424M5.8385 12.012c.0067 3.4032 2.7706 6.1557 6.173 6.1493 3.4026-.0065 6.157-2.7701 6.1506-6.1733-.0065-3.4032-2.771-6.1565-6.174-6.1498-3.403.0067-6.156 2.771-6.1496 6.1738M8 12.0077a4 4 0 1 1 4.008 3.9921A3.9996 3.9996 0 0 1 8 12.0077' },
    facebook: { name: 'Facebook', color: '#5B9DFF',
      d: 'M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z' },
    threads: { name: 'Threads', color: null,
      d: 'M12.186 24h-.007c-3.581-.024-6.334-1.205-8.184-3.509C2.35 18.44 1.5 15.586 1.472 12.01v-.017c.03-3.579.879-6.43 2.525-8.482C5.845 1.205 8.6.024 12.18 0h.014c2.746.02 5.043.725 6.826 2.098 1.677 1.29 2.858 3.13 3.509 5.467l-2.04.569c-1.104-3.96-3.898-5.984-8.304-6.015-2.91.022-5.11.936-6.54 2.717C4.307 6.504 3.616 8.914 3.589 12c.027 3.086.718 5.496 2.057 7.164 1.43 1.783 3.631 2.698 6.54 2.717 2.623-.02 4.358-.631 5.8-2.045 1.647-1.613 1.618-3.593 1.09-4.798-.31-.71-.873-1.3-1.634-1.75-.192 1.352-.622 2.446-1.284 3.272-.886 1.102-2.14 1.704-3.73 1.79-1.202.065-2.361-.218-3.259-.801-1.063-.689-1.685-1.74-1.752-2.964-.065-1.19.408-2.285 1.33-3.082.88-.76 2.119-1.207 3.583-1.291a13.853 13.853 0 0 1 3.02.142c-.126-.742-.375-1.332-.75-1.757-.513-.586-1.308-.883-2.359-.89h-.029c-.844 0-1.992.232-2.721 1.32L7.734 7.847c.98-1.454 2.568-2.256 4.478-2.256h.044c3.194.02 5.097 1.975 5.287 5.388.108.046.216.094.321.142 1.49.7 2.58 1.761 3.154 3.07.797 1.82.871 4.79-1.548 7.158-1.85 1.81-4.094 2.628-7.277 2.65Zm1.003-11.69c-.242 0-.487.007-.739.021-1.836.103-2.98.946-2.916 2.143.067 1.256 1.452 1.839 2.784 1.767 1.224-.065 2.818-.543 3.086-3.71a10.5 10.5 0 0 0-2.215-.221z' },
    linkedin: { name: 'LinkedIn', color: '#70B5F9',
      d: 'M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z' },
    x: { name: 'X', color: null,
      d: 'M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z' },
    // The pages of Lex: the tab Notion of the iPhone (STANDARD.md В7.143, 09.12.2026), the same mark as `LexChannel.notion`.
    notion: { name: 'Notion', color: null,
      d: 'M4.459 4.208c.746.606 1.026.56 2.428.466l13.215-.793c.28 0 .047-.28-.046-.326L17.86 1.968c-.42-.326-.981-.7-2.055-.607L3.01 2.295c-.466.046-.56.28-.374.466zm.793 3.08v13.904c0 .747.373 1.027 1.214.98l14.523-.84c.841-.046.935-.56.935-1.167V6.354c0-.606-.233-.933-.748-.887l-15.177.887c-.56.047-.747.327-.747.933zm14.337.745c.093.42 0 .84-.42.888l-.7.14v10.264c-.608.327-1.168.514-1.635.514-.748 0-.935-.234-1.495-.933l-4.577-7.186v6.952L12.21 19s0 .84-1.168.84l-3.222.186c-.093-.186 0-.653.327-.746l.84-.233V9.854L7.822 9.76c-.094-.42.14-1.026.793-1.073l3.456-.233 4.764 7.279v-6.44l-1.215-.139c-.093-.514.28-.887.747-.933zM1.936 1.035l13.31-.98c1.634-.14 2.055-.047 3.082.7l4.249 2.986c.7.513.934.653.934 1.213v16.378c0 1.026-.373 1.634-1.68 1.726l-15.458.934c-.98.047-1.448-.093-1.962-.747l-3.129-4.06c-.56-.747-.793-1.306-.793-1.96V2.667c0-.839.374-1.54 1.447-1.632z' },
  };

  function svg(viewBox, size) {
    const n = document.createElementNS(SVG_NS, 'svg');
    n.setAttribute('viewBox', viewBox);
    n.setAttribute('width', String(size));
    n.setAttribute('height', String(size));
    n.setAttribute('aria-hidden', 'true');
    return n;
  }
  function shape(tag, attrs) {
    const n = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    return n;
  }

  // Every icon in a box of 24, the way the service's own app icon looks at this size: its
  // ground and its mark in white. Профи.ру is the app «Для профи», measured off its icon
  // (2026-11-13): a dark square, a white circle above with a trail fading to the left, a wide
  // white pill below. Max is the mark of max.ru in a dark square. A dark square gets a faint
  // rim, so that it does not melt into a dark bubble.
  let gradients = 0;
  const WHITE = '#F3F4F9';
  const RIM = { x: .5, y: .5, width: 23, height: 23, rx: 5.3, fill: 'none', stroke: '#FFFFFF', 'stroke-opacity': '.16', 'stroke-width': 1 };
  function gradient(stops, x1, y1, x2, y2, user) {
    const id = `lex-ch-g${++gradients}`;
    const g = shape('linearGradient', Object.assign({ id, x1, y1, x2, y2 }, user ? { gradientUnits: 'userSpaceOnUse' } : {}));
    for (const [offset, color, opacity] of stops) {
      g.appendChild(shape('stop', Object.assign({ offset, 'stop-color': color }, opacity != null ? { 'stop-opacity': opacity } : {})));
    }
    return { id, g };
  }
  const glyph = (d, scale, fill) => shape('path', { d, fill, transform: `translate(${(24 - 24 * scale) / 2} ${(24 - 24 * scale) / 2}) scale(${scale})` });

  function channel(id) {
    const c = CHANNELS[id];
    if (!c) return null;
    const n = svg('0 0 24 24', 14);
    n.setAttribute('class', `lex-channel-icon is-${id}`);
    const defs = shape('defs', {});
    n.appendChild(defs);
    const square = (fill) => shape('rect', { width: 24, height: 24, rx: 5.8, fill });
    if (id === 'profi') {
      const trail = gradient([[0, '#FFFFFF', 0], [1, '#FFFFFF', .5]], 1.9, 0, 11.9, 0, true);
      defs.appendChild(trail.g);
      n.append(square('#25272F'), shape('rect', RIM),
        shape('rect', { x: 1.9, y: 3.84, width: 10, height: 7.2, fill: `url(#${trail.id})` }),
        shape('circle', { cx: 11.88, cy: 7.44, r: 3.6, fill: WHITE }),
        shape('rect', { x: 5.04, y: 13.2, width: 13.92, height: 7.08, rx: 3.54, fill: WHITE }));
    } else if (id === 'max') {
      // The mark of max.ru: a ring of a speech bubble, cyan on the left to violet on the right.
      const g = gradient([[0, '#00C4FF'], [.5, '#1E52FF'], [1, '#8114FF']], 0, .7, 1, .3);
      defs.appendChild(g.g);
      const s = 17.14 / 104;
      n.append(square('#1C1D22'), shape('rect', RIM),
        shape('path', { d: MAX_MARK, fill: `url(#${g.id})`, 'fill-rule': 'evenodd',
          transform: `translate(${(24 - 17.14) / 2 + 2 * s} ${(24 - 17.14) / 2}) scale(${s})` }));
    } else if (id === 'telegram') {
      // The round logo: the plane is a hole in the blue, white shows through it.
      const g = gradient([[0, '#2AABEE'], [1, '#229ED9']], 0, 0, 0, 1);
      defs.appendChild(g.g);
      n.append(shape('circle', { cx: 12, cy: 12, r: 11.5, fill: '#FFFFFF' }), shape('path', { d: c.d, fill: `url(#${g.id})` }));
    } else if (id === 'facebook') {
      n.append(shape('circle', { cx: 12, cy: 12, r: 11.5, fill: '#FFFFFF' }), shape('path', { d: c.d, fill: '#0866FF' }));
    } else if (id === 'linkedin') {
      n.append(shape('rect', { x: 1.5, y: 1.5, width: 21, height: 21, fill: '#FFFFFF' }), shape('path', { d: c.d, fill: '#0A66C2' }));
    } else if (id === 'whatsapp') {
      n.append(square('#25D366'), glyph(c.d, .62, '#FFFFFF'));
    } else if (id === 'gmail') {
      n.append(square('#FFFFFF'), glyph(c.d, .66, '#EA4335'));
    } else if (id === 'zoom') {
      // The icon of Zoom: a white camera on its blue.
      n.append(square('#0B5CFF'), shape('rect', { x: 4, y: 7.5, width: 11, height: 9, rx: 2.2, fill: '#FFFFFF' }),
        shape('path', { d: 'M16 10.6l3.1-2.1c.4-.3.9 0 .9.5v6c0 .5-.5.8-.9.5L16 13.4z', fill: '#FFFFFF' }));
    } else if (id === 'meet') {
      n.append(square('#FFFFFF'), glyph(c.d, .65, '#00897B'));
    } else if (id === 'telemost') {
      // The icon of Yandex Telemost (yastatic.net, 2020): a dark square, a white ring with its light, a green dot.
      const g = gradient([[0, '#000000'], [1, '#31404E']], -2.45, 26.73, 24, 0, true);
      defs.appendChild(g.g);
      n.append(square(`url(#${g.id})`), shape('rect', RIM),
        shape('circle', { cx: 10.63, cy: 10.13, r: 1.13, fill: '#FFFFFF', opacity: .6 }),
        shape('circle', { cx: 9, cy: 12, r: 5.25, fill: 'none', stroke: '#FFFFFF', 'stroke-width': 1.13 }),
        shape('circle', { cx: 18.75, cy: 12, r: 2.25, fill: '#00FF00' }));
    } else if (id === 'phone') {
      n.append(square('#34C759'), glyph(c.d, .55, '#FFFFFF'));
    } else if (id === 'instagram') {
      const g = gradient([[0, '#FEDA75'], [.25, '#FA7E1E'], [.5, '#D62976'], [.75, '#962FBF'], [1, '#4F5BD5']], 0, 1, 1, 0);
      defs.appendChild(g.g);
      n.append(square(`url(#${g.id})`), glyph(c.d, .6, '#FFFFFF'));
    } else if (id === 'threads') {
      n.append(square('#000000'), shape('rect', RIM), glyph(c.d, .56, '#FFFFFF'));
    } else if (id === 'x') {
      n.append(square('#000000'), shape('rect', RIM), glyph(c.d, .5, '#FFFFFF'));
    } else if (id === 'notion') {
      n.append(square('#FFFFFF'), glyph(c.d, .72, '#000000'));
    }
    return n;
  }

  function channelName(id) {
    const c = CHANNELS[id];
    const n = make('span', `lex-channel-name${c && !c.color ? ' is-plain' : ''}${c && c.color === 'gradient' ? ' is-max' : ''}`,
      c ? c.name : '');
    if (c && c.color && c.color !== 'gradient') n.style.color = c.color;
    return n;
  }

  function stamp(o) {
    const root = make('div', 'lex-stamp');
    if (o.channel && CHANNELS[o.channel]) {
      // The icon alone (Gennady, 01.12.2026); the name is its words for a screen reader and for the pointer.
      const words = o.label || CHANNELS[o.channel].name;
      const mark = make('span', 'lex-stamp-channel');
      mark.setAttribute('role', 'img');
      mark.setAttribute('aria-label', words);
      mark.title = words;
      mark.appendChild(channel(o.channel));
      root.appendChild(mark);
    } else if (o.label) {
      root.append(make('span', 'lex-channel-name is-plain', o.label), make('span', 'lex-stamp-dot', '·'));
    }
    // В7.39: a message the person deleted at his side — a bin 12 and «deleted»; an edited one — «edited»;
    // both before the time.
    if (o.deleted) {
      const gone = make('span', 'lex-stamp-deleted');
      gone.append(strokes(TRASH_D, 12), make('span', '', 'deleted'));
      root.appendChild(gone);
    } else if (o.edited) root.appendChild(make('span', 'lex-stamp-edited', 'edited'));
    const time = o.timeText != null ? o.timeText : timeOf(o.at);
    if (time) root.appendChild(make('span', 'lex-stamp-time', time));
    if (o.tail) root.appendChild(o.tail);
    return root;
  }

  // The look of a message as in Telegram (В7.35–В7.40) rides on the same bubble:
  //   forwarded   «Forwarded from <name>» over everything (В7.39); true — «Forwarded», the author not known
  //   quote       the quote of the message it answers, over the text (В7.35, quote() below)
  //   big         the text is emoji alone: 22 (В7.40, emojiOnly())
  //   reactions   the pills of the reactions (reactions()): at the bottom left, the stamp right of them
  //   after       what opens under the stamp: the earlier text of an edited message (earlier())
  //   faded       the person deleted it at his side: paler (В7.39); its stamp says so (stamp({ deleted }))
  function bubble(o) {
    const corner = o.copy ? copyCorner(o.copy) : null;
    const root = make('div', `lex-bubble is-${o.side === 'out' ? 'out' : 'in'}${o.tone ? ` is-${o.tone}` : ''}${o.media ? ' has-media' : ''}${o.faded ? ' is-deleted' : ''}${corner && o.quote ? ' has-quote-copy' : ''}`);
    if (o.label) root.appendChild(typeof o.label === 'string' ? make('div', 'lex-bubble-label', o.label) : o.label);
    // Copy of a message (В7.22) stands in the top right corner of the bubble: over a quote it is the
    // first thing of the bubble and the quote stands beside it, as narrow as the corner leaves it; without
    // a quote it is in the text, which flows round it.
    if (corner && o.quote) root.appendChild(corner);
    if (o.forwarded) root.appendChild(forwarded(o.forwarded === true ? '' : o.forwarded));
    if (o.quote) root.appendChild(o.quote);
    if (o.media) root.appendChild(o.media);
    let body = o.body;
    if (!body) {
      // The words are the one body of a message (body() above): `format` 'markdown' (the mini-feed of a tile) or, by
      // default, 'plain' — one's own word to Lex, a draft, a quote, a message that goes out as it was typed.
      body = global.LexMessage.body(make('div', 'lex-bubble-text'), o.text || '', { format: o.format || 'plain' });
    } else body.classList.add('lex-bubble-text');
    if (o.big) body.classList.add('is-emoji');
    // Emoji alone, nothing over them: no bubble, larger (В7.40, the canvas «Лента Lex», «Текст», Д).
    if (o.big && !o.media && !o.quote && !o.forwarded && !o.label && !o.tone) root.classList.add('is-bare');
    // Copy of a message (В7.22): inside, top right; the text flows round it.
    if (corner && !o.quote) body.prepend(corner);
    // The body of a digest stands even empty (its button opens the digest into it); hidden while empty.
    if (!o.media || body.lexDigest || (body.textContent || '').trim()) root.appendChild(body);
    // A text that may fold (Show more, В7.82): its word stands on the line of the time, at the left, the reactions after
    // it through 8; the stamp stays at the right, on the last line when the reactions wrap. The word is hidden until the
    // measure says the text folds (readMore), so the line is the same either way.
    const more = body.lexMore;
    const dg = body.lexDigest;
    if (dg && o.stamp) {
      // The button of the digest of a file (digestFold) stands on the line of the time, at the left, before the reactions;
      // the stamp stays at the right.
      const foot = make('div', 'lex-bubble-foot has-digest');
      const start = make('div', 'lex-bubble-foot-start');
      start.appendChild(dg.btn);
      if (o.reactions) start.appendChild(o.reactions);
      foot.append(start, o.stamp);
      root.appendChild(foot);
    } else if (more && (more.maybe || more.over) && o.stamp) {
      const row = more.btn.parentNode;
      const foot = make('div', 'lex-bubble-foot has-more');
      const start = make('div', 'lex-bubble-foot-start');
      start.appendChild(more.btn);
      if (o.reactions) start.appendChild(o.reactions);
      if (row && row !== start) row.remove();
      foot.append(start, o.stamp);
      root.appendChild(foot);
      // A text that turns out not to fold, with no reactions under it, keeps its time in its last line (В7.1): the stamp
      // leaves the line of the word for the corner — in the same measure, before the frame is painted.
      if (!o.reactions) {
        const stamp = o.stamp;
        more.onFit = (over) => {
          if (over) {
            if (stamp.parentNode !== foot) foot.appendChild(stamp);
            foot.hidden = false;
            root.classList.remove('has-inline-stamp');
            return;
          }
          foot.hidden = true;
          if (stamp.parentNode !== root) foot.after(stamp);
          const words = body.querySelector(':scope > .lex-more-text > *') || body;
          if (!root.classList.contains('is-bare') && !o.after && !root.classList.contains('has-inline-stamp') && stampRoom(words, stamp)) root.classList.add('has-inline-stamp');
        };
        if (more.known) more.onFit(more.over);
      }
    } else if (o.reactions) {
      const foot = make('div', 'lex-bubble-foot');
      foot.appendChild(o.reactions);
      if (o.stamp) foot.appendChild(o.stamp);
      root.appendChild(foot);
    } else if (o.stamp) {
      // A photo or an album with nothing under it (the board «Вложения»): the time stands over its bottom right corner.
      const pics = !root.contains(body) && !o.after && o.media && o.media.querySelector
        ? (o.media.matches('.lex-album') ? o.media : o.media.querySelector('.lex-album')) : null;
      if (pics && o.media.lastElementChild === (pics.parentNode === o.media ? pics : pics.parentNode)) {
        o.stamp.classList.add('is-over');
        pics.appendChild(o.stamp);
      } else {
        root.appendChild(o.stamp);
        // A block after the words (the earlier text of an edit) takes the stamp onto its own line: inline it would lie on that block.
        if (!root.classList.contains('is-bare') && !o.after && stampRoom(body, o.stamp)) root.classList.add('has-inline-stamp');
      }
    }
    if (o.after) root.appendChild(o.after);
    if (o.media && o.media.querySelector && (o.media.matches('.lex-album') || o.media.querySelector('.lex-album'))) root.classList.add('has-album');
    return root;
  }

  // The time in the last line of the words (В7.1, as in Telegram): an unseen copy of the stamp at the end of the last
  // line keeps the room the stamp takes in the corner. The last line is the end of the words, or of the last paragraph,
  // item or quote of a Markdown text; after a block of code, a table or a formula the stamp keeps a line of its own.
  function stampRoom(body, stampNode) {
    if (!body || !stampNode || !(body.textContent || '').trim()) return false;
    let at = body;
    if (body.classList.contains('lex-md')) {
      for (;;) {
        const last = at.lastElementChild;
        if (!last) break;
        if (last.matches('.lex-md-code, .lex-md-table, .lex-md-math.is-block, hr, .lex-md-img')) return false;
        if (last.matches('ul, ol, li, blockquote')) { at = last; continue; }
        if (last.matches('p, h1, h2, h3')) at = last;
        break;
      }
      if (at.matches('ul, ol, blockquote')) return false;
    }
    const room = stampNode.cloneNode(true);
    room.className = 'lex-stamp-room';
    room.setAttribute('aria-hidden', 'true');
    at.appendChild(room);
    return true;
  }

  // Copy inside a message (В7.22): a mark 16 in the colour of the bubble's line, in the top right
  // corner; the text flows round it, so only its first line is shorter. The zone of the press is 44
  // and unseen. run() → true once the text is on the clipboard: a tick then stands for 1,5 s. The same mark
  // stands at the right end of the head of a card of a message to a person (lex-draft-box.js headOf, 31.12.2026).
  const COPY_D = ['M9 9h10v10H9z', 'M5 15V5h10'];
  const TICK_D = ['M4 12l5 5L20 6'];
  function strokes(ds, size) {
    const n = svg('0 0 24 24', size);
    for (const d of ds) {
      n.appendChild(shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    }
    return n;
  }
  function copyCorner(run) {
    const b = make('button', 'lex-bubble-copy');
    b.type = 'button';
    b.title = 'Copy';
    b.setAttribute('aria-label', 'Copy');
    b.appendChild(strokes(COPY_D, 16));
    let timer = null;
    b.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      let ok = false;
      try { ok = !!(await run()); } catch (_) { ok = false; }
      if (!ok) return;
      b.replaceChildren(strokes(TICK_D, 16));
      b.classList.add('is-copied');
      clearTimeout(timer);
      timer = setTimeout(() => {
        b.replaceChildren(strokes(COPY_D, 16));
        b.classList.remove('is-copied');
      }, 1500);
    });
    return b;
  }

  // The words of a bubble changed in place (В7.20, Edit → Save, Gennady 2026-11-18): the text of the bubble
  // becomes a field inside the same bubble — the bubble's own edge is the only frame, no second one, the
  // letters and the colour are the bubble's — and the field grows with the words.
  //   editField({ value, label, onInput(value), onKey(event) }) → { body, field, grow, focus }
  //     body — for `body` of bubble(); label — what is read from the screen; focus() — the caret at the
  //     end: at once when the bubble stands in the page, else in the frame that shows it (it grows then, too).
  function editField(o) {
    const body = make('div', 'lex-edit-body');
    const field = make('textarea', 'lex-bubble-edit');
    field.value = (o && o.value) || '';
    field.rows = 1;
    if (o && o.label) field.setAttribute('aria-label', o.label);
    // The field is measured by letting it fall to one line for a moment. The bubble around it keeps its
    // height meanwhile: else the feed loses that height for the moment of the measure, the browser pulls
    // the feed down to its new end, and every letter typed throws the feed and the caret down
    // (Gennady 2026-11-27).
    const grow = () => {
      const was = body.style.minHeight;
      if (body.isConnected) body.style.minHeight = `${body.offsetHeight}px`;
      field.style.height = 'auto';
      field.style.height = `${field.scrollHeight}px`;
      body.style.minHeight = was;
    };
    field.addEventListener('input', () => {
      grow();
      if (o && o.onInput) o.onInput(field.value);
    });
    if (o && o.onKey) field.addEventListener('keydown', o.onKey);
    body.appendChild(field);
    // The bubble is built before it stands in the page, and a field out of the page has no height yet.
    const settle = (left) => {
      if (field.isConnected) { grow(); return; }
      if (left > 0) global.requestAnimationFrame(() => settle(left - 1));
    };
    settle(20);
    // The field stands in the page: the caret is in it at once, in the task of the press that opened it. Until 30.12.2026 it
    // came a frame later, and the browser gives the keys before the frame: what was typed meanwhile went nowhere — on a page
    // busy for half a second the first three letters of a person, and all of them where nothing waited (the budget
    // card-edit-scheduled). The place is the lane's (`holdNode`): no scroll of the browser's own. A field that cannot take
    // it yet (not in the page, or in a part of it that is not shown) gets it in the next frame, as before.
    const caret = (o) => {
      grow();
      field.focus(o);
      field.setSelectionRange(field.value.length, field.value.length);
    };
    const focus = () => {
      if (field.isConnected) caret({ preventScroll: true });
      if (document.activeElement === field) return;
      global.requestAnimationFrame(() => { if (field.isConnected) caret({ preventScroll: false }); });
    };
    return { body, field, grow, focus };
  }

  // ── A message to a person in pieces (В7.51, Gennady 14.12.2026, the canvas «Отправка сообщения кусками», boards 1, 1а–1г) ──
  // The owner cuts a long message of the card into several in Edit, with the scissors between its paragraphs, and sends
  // them with one hold: the pieces go one after another, each its own message. The pieces live in ONE text — a line of
  // one form feed (U+000C) between them, `piece1 + "\n\f\n" + piece2` (the contract with the base, KONTRAKT-kuski.md):
  // the doors of the card keep the text as they did, and the base cuts it by the sign. A person never sees the sign:
  // no field, no bubble, no copy has it. A line «---» cuts nothing. A text without the sign is one piece, as it was.
  const CUT = '\f';
  function piecesOf(text) {
    const t = String(text == null ? '' : text);
    if (!t.includes(CUT)) return t.trim() ? [t] : [];
    return t.split(CUT).map((p) => p.trim()).filter(Boolean);
  }
  const joinPieces = (list) => (Array.isArray(list) ? list : []).map((p) => String(p || '').trim()).filter(Boolean).join(`\n${CUT}\n`);
  // The words of the pieces for a place that shows them as one text (Copy, the sheet of the time): paragraphs.
  const plainPieces = (text) => piecesOf(text).join('\n\n');
  // «3 сообщения» — the head of the card names how many messages go (the head is Russian in every place of Lex).
  function piecesWord(n) {
    const a = n % 10;
    const b = n % 100;
    const w = a === 1 && b !== 11 ? 'сообщение' : a >= 2 && a <= 4 && (b < 12 || b > 14) ? 'сообщения' : 'сообщений';
    return `${n} ${w}`;
  }

  // The rule between two pieces of a card (В7.51): a dashed line 1, --attention 45 % (grey on a grey card — the card's
  // own style), 10 over it and 10 under it; a screen reader hears «Next message». It is the only dashed line of a card.
  function pieceRule() {
    const rule = make('div', 'lex-piece-rule');
    rule.setAttribute('role', 'separator');
    rule.setAttribute('aria-label', 'Next message');
    return rule;
  }

  // The scissors 16 (the mark of «Split here»).
  function scissors() {
    const m = svg('0 0 24 24', 16);
    for (const cy of [6, 18]) m.appendChild(shape('circle', { cx: 6, cy, r: 3, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8 }));
    m.appendChild(shape('path', { d: 'M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round' }));
    return m;
  }

  // The blank lines that part two paragraphs of a piece (not one before the first or after the last): where the
  // scissors stand. at — the start of the blank line, head/tail — where the two pieces end and begin.
  function cutsOf(text) {
    const out = [];
    const re = /\n(?:[ \t]*\n)+/g;
    let m;
    while ((m = re.exec(text))) {
      const tail = m.index + m[0].length;
      if (text.slice(0, m.index).trim() && text.slice(tail).trim()) out.push({ at: m.index + 1, head: m.index, tail });
    }
    return out;
  }

  // Edit of a card in pieces (В7.51, board 1): one field per piece (editField — its caret, undo, dictation stay the
  // browser's own), each where its piece stands on the card, no frame of its own (14.12.2026: Edit in place, nothing
  // moves or wraps anew). Between paragraphs of a piece — the scissors: a row of 20
  // over the blank line, unseen until the pointer is over it or it has the focus of the keyboard: a dashed line
  // (--line-strong), the scissors 16 and «Split here» 13 --fg-soft, a dashed line; it shows by opacity in 120 ms. A press
  // cuts the field in two there. Between two fields — the rule of the pieces with «Join» (the second chip, В7.7) in its
  // middle. A finger has no pointer over anything (hover: none): the pale scissors 16 at the right end of the blank line,
  // --fg-muted 0.7, no words and no line, a zone of 44 (the iPhone's look).
  // The row stands over the blank line of the textarea, measured by a mirror of its words (the mirror-div measure of
  // textarea-caret-position): again on every input and every change of the width.
  //   editPieces({ value, label, onInput(text), onKey, onCount(n) }) → { body, field, fields(), grow(), focus() }
  //     value and onInput — the whole text, the pieces joined by the sign; field — the field with the caret, else the
  //     last; onCount — the number of pieces changed (the head of the card says it).
  function editPieces(o) {
    const body = make('div', 'lex-edit-pieces');
    const list = [];
    const say = () => { if (o.onInput) o.onInput(joinPieces(list.map((p) => p.ed.field.value))); };
    const told = { n: 0 };
    const count = () => {
      if (told.n === list.length) return;
      told.n = list.length;
      if (o.onCount) o.onCount(list.length);
    };
    const watch = typeof global.ResizeObserver === 'function'
      ? new global.ResizeObserver((all) => { for (const e of all) { const p = list.find((x) => x.wrap === e.target); if (p) measure(p); } })
      : null;

    function measure(p) {
      const field = p.ed.field;
      if (!field.isConnected) return;
      const text = field.value;
      const cuts = cutsOf(text);
      const mirror = p.mirror;
      mirror.replaceChildren();
      const marks = [];
      let from = 0;
      // two marks a cut: the end of the paragraph over the blank line (how far its last line goes) and the blank line
      const ends = [];
      for (const c of cuts) {
        mirror.append(document.createTextNode(text.slice(from, c.head)));
        const e = make('span', '', '​');
        mirror.append(e);
        ends.push(e);
        mirror.append(document.createTextNode(text.slice(c.head, c.at)));
        const s = make('span', '', '​');
        mirror.append(s);
        marks.push(s);
        from = c.at;
      }
      mirror.append(document.createTextNode(`${text.slice(from)}​`));
      const box = mirror.getBoundingClientRect();
      const top = box.top;
      const lh = parseFloat(getComputedStyle(field).lineHeight) || 21.75;
      const touch = !!(global.matchMedia && global.matchMedia('(hover: none)').matches);
      const rows = cuts.map((c, i) => {
        const r = marks[i].getBoundingClientRect();
        return { cut: c, y: Math.round(r.top - top + r.height / 2 - 10), free: Math.max(0, box.right - ends[i].getBoundingClientRect().right) };
      });
      // The rows are laid onto the ones that stand (a press of the keyboard on a row keeps its focus while typing goes on).
      const old = [...p.layer.children];
      rows.forEach((r, i) => {
        const b = old[i] || cutButton(p);
        b.style.top = `${r.y}px`;
        b.lexCut = r.cut;
        // A finger: the zone of 44 never lies on a letter (14.12.2026) — the blank line on its whole width, over it only
        // past the end of the line above, under it only past the words (12 to the right of them); a tap at the end of a
        // neighbouring line puts the caret there.
        b.style.clipPath = touch ? cutZone(r.free, lh) : '';
        if (!old[i]) p.layer.append(b);
      });
      for (const b of old.slice(rows.length)) b.remove();
    }

    // The zone of the scissors on a finger (44 × 44, its middle on the blank line, 12 past the words): a polygon by the
    // free width at the end of the line over the blank line and the height of a line.
    function cutZone(free, lh) {
      const text = 32;
      const ax = Math.max(0, Math.min(text, text - free + 4));
      const a = 22 - lh / 2;
      const b = 22 + lh / 2;
      return `polygon(${ax}px 0, 44px 0, 44px 44px, ${text}px 44px, ${text}px ${b}px, 0 ${b}px, 0 ${a}px, ${ax}px ${a}px)`;
    }

    function cutButton(p) {
      const b = make('button', 'lex-edit-cut');
      b.type = 'button';
      b.setAttribute('aria-label', 'Split here');
      b.append(make('span', 'lex-edit-cut-line'), scissors(), make('span', 'lex-edit-cut-words', 'Split here'), make('span', 'lex-edit-cut-line'));
      // the field keeps its caret when the pointer presses the row: the press is the click, not a focus
      b.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') e.preventDefault(); });
      b.addEventListener('click', () => { if (b.lexCut) split(p, b.lexCut); });
      return b;
    }

    function piece(text) {
      const wrap = make('div', 'lex-edit-piece');
      const p = { wrap, ed: null, layer: make('div', 'lex-edit-cuts'), mirror: make('div', 'lex-edit-mirror') };
      p.mirror.setAttribute('aria-hidden', 'true');
      p.ed = editField({
        value: text,
        label: o.label,
        onInput: () => { measure(p); say(); },
        onKey: o.onKey,
      });
      p.ed.body.append(p.mirror, p.layer);
      wrap.append(p.ed.body);
      if (watch) watch.observe(wrap);
      const settle = (left) => {
        if (wrap.isConnected) { measure(p); return; }
        if (left > 0) global.requestAnimationFrame(() => settle(left - 1));
      };
      settle(20);
      return p;
    }

    // The fields and the «Join» between them, in their order; a field that stands is never taken out.
    function lay() {
      const kids = [];
      list.forEach((p, i) => {
        if (i) kids.push(p.joinRow || (p.joinRow = make('div', 'lex-edit-join')));
        kids.push(p.wrap);
      });
      // «Join» of the field i joins it with the one before it
      list.forEach((p, i) => {
        if (!i || !p.joinRow) return;
        if (!p.joinRow.firstChild) {
          // «Join» — the quiet word in the middle of the rule of the pieces, the rule of its height (21): the fields stand
          // where the pieces stood on the card, nothing under it moves as Edit opens (Gennady 14.12.2026). The whole row is
          // its press.
          const b = button({ label: 'Join', quiet: true });
          b.dataset.role = 'join';
          const press = () => { const k = list.indexOf(p); if (k > 0) join(k - 1); };
          b.addEventListener('click', (e) => { e.stopPropagation(); press(); });
          p.joinRow.addEventListener('click', press);
          const rules = [pieceRule(), pieceRule()];
          for (const r of rules) r.setAttribute('aria-hidden', 'true');
          p.joinRow.append(rules[0], b, rules[1]);
        }
      });
      const want = new Set(kids);
      for (const n of [...body.children]) if (!want.has(n)) n.remove();
      kids.forEach((n, i) => { if (body.children[i] !== n) body.insertBefore(n, body.children[i] || null); });
      count();
    }

    function split(p, c) {
      const k = list.indexOf(p);
      if (k < 0) return;
      const text = p.ed.field.value;
      const head = text.slice(0, c.head).replace(/\s+$/, '');
      const tail = text.slice(c.tail).replace(/^\s+/, '');
      const next = piece(tail);
      // What stands over the cut stands still, only what is under it moves (Gennady 29.12.2026: the page went down at «Split
      // here» and flew away at «Join»). Both fields are laid and measured in one go: the new one stood a frame one line high,
      // the feed got shorter, the browser cut its scroll — and the lane took that for the reader's own.
      holdNode(p.wrap, () => {
        p.ed.field.value = head;
        list.splice(k + 1, 0, next);
        lay();
        p.ed.grow();
        next.ed.grow();
        measure(p);
        measure(next);
      }, 'pieces', { follows: true });
      // the caret goes to the start of the new message, where the owner goes on
      next.ed.field.focus({ preventScroll: true });
      next.ed.field.setSelectionRange(0, 0);
      say();
    }

    function join(k) {
      const a = list[k];
      const b = list[k + 1];
      if (!a || !b) return;
      const left = a.ed.field.value.replace(/\s+$/, '');
      if (watch) watch.unobserve(b.wrap);
      // as at `split`: the field over the rule stands still while it takes the words under it
      holdNode(a.wrap, () => {
        a.ed.field.value = `${left}\n\n${b.ed.field.value.replace(/^\s+/, '')}`;
        list.splice(k + 1, 1);
        lay();
        a.ed.grow();
        measure(a);
      }, 'pieces', { follows: true });
      a.ed.field.focus({ preventScroll: true });
      a.ed.field.setSelectionRange(left.length, left.length);
      say();
    }

    for (const t of (piecesOf(o.value).length ? piecesOf(o.value) : [''])) list.push(piece(t));
    lay();
    const active = () => list.map((p) => p.ed.field).find((f) => f === global.document.activeElement) || list[list.length - 1].ed.field;
    return {
      body,
      get field() { return active(); },
      fields: () => list.map((p) => p.ed.field),
      grow: () => { for (const p of list) { p.ed.grow(); measure(p); } },
      focus: () => list[list.length - 1].ed.focus(),
      count: () => list.length,
    };
  }

  // The button that sends a text to a person (В7.23, Gennady's decision of 2026-11-16: «пусть это
  // просто будет обычное долгое нажатие … коснувшись, оно не уходило»). The second button (В7.7): 44
  // high, radius 12, --bg-hover, the words 15/650; in the middle the mark 18 of the place it goes to
  // and the words in one line («Hold to send to Dmitry»). A tap and a click send nothing — only the
  // press shows; a hold of 480 ms sends: the common hold of Lex (lex-long-press.js), a finger that went
  // more than 10 is a scroll. No hint, no countdown, no fill, no question. A white arrow is the send of
  // the field to the model only: this is not it.
  //
  // items() — the menu of «⋯» by it (the icon button В7.11, zone 44): the common menu of a held button
  // without the dim (lex-send-later.js, `plain`), nothing leaves by opening it; the right button of a
  // mouse on the send opens the same menu. A long touch is the hold, never the menu.
  //   sendHold({ channel, words, label, onSend, items, fit, main }) → { send, more }
  //     words — what the button says; label — what is read from the screen («Send to Dmitry on
  //     Профи.ру. Hold to send»); fit — its own width (one's own text at the end of the chat), else it
  //     takes what the row leaves; more — null without items. The caller disables send (0.5) while the
  //     text is on its way. main — the main button (В7.6) of the card of a message on the page (В7.51,
  //     28.11.2026: «Да»): its own width, no mark of the place (the head of the card names the
  //     messenger), and while it is held a fill runs across it for the 480 ms of the hold (CSS only:
  //     the hold itself is the same LexLongPress, a tap sends nothing).
  const DOTS = [5, 12, 19];
  // «⋯» — the icon button В7.11 (a round zone 44, three dots 20) that opens the common menu of a held
  // button without the dim (`plain`): the menu of a draft's send (В7.23) and of a message that was
  // not sent (В7.47). items() → the items of LexSendLater.menu. → { more, open(), isOpen() }
  function moreMenu(items) {
    const more = make('button', 'lex-send-more');
    more.type = 'button';
    more.title = 'More';
    more.setAttribute('aria-label', 'More');
    more.setAttribute('aria-haspopup', 'menu');
    more.setAttribute('aria-expanded', 'false');
    const dots = svg('0 0 24 24', 20);
    for (const cx of DOTS) dots.appendChild(shape('circle', { cx, cy: 12, r: 1.8, fill: 'currentColor' }));
    more.appendChild(dots);
    let shown = false;
    const open = () => {
      if (shown || more.disabled || !global.LexSendLater) return;
      const list = items();
      if (!list || !list.length) return;
      shown = true;
      more.classList.add('is-open');
      more.setAttribute('aria-expanded', 'true');
      global.LexSendLater.menu({
        anchor: more, align: 'right', plain: true, items: list,
        onClose: () => {
          shown = false;
          more.classList.remove('is-open');
          more.setAttribute('aria-expanded', 'false');
          // The focus was on an item of the menu, which is gone: back to «⋯», for the keyboard.
          const f = document.activeElement;
          if ((!f || f === document.body) && more.isConnected) more.focus({ preventScroll: true });
        },
      });
    };
    more.addEventListener('click', open);
    return { more, open, isOpen: () => shown };
  }

  function sendHold(o) {
    const id = CHANNELS[o && o.channel] ? o.channel : 'profi';
    const send = make('button', `lex-send-hold${o.fit || o.main ? ' is-fit' : ''}${o.main ? ' is-main' : ''}`);
    send.type = 'button';
    send.setAttribute('aria-label', o.label || o.words || 'Hold to send');
    if (!o.main) send.append(channel(id));
    send.append(make('span', 'lex-send-hold-words', o.words || 'Hold to send'));
    const m = typeof o.items === 'function' ? moreMenu(o.items) : null;
    const more = m ? m.more : null;
    // Ctrl and the button of a Mac's mouse is its right button: the menu opens at once, and the hold
    // under it must not send while the button is still down.
    let ctrl = false;
    send.addEventListener('pointerdown', (e) => { ctrl = !!e.ctrlKey; });
    const hold = global.LexLongPress
      ? global.LexLongPress.attach(send, () => {
        if (send.disabled || (m && m.isOpen()) || typeof o.onSend !== 'function') return;
        if (global.WcHaptics) global.WcHaptics.press();
        o.onSend();
      }, { when: () => !ctrl && !send.disabled })
      : null;
    // A tap or a click: nothing goes. The press only shows (:active).
    send.addEventListener('click', (e) => { e.preventDefault(); });
    send.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (e.pointerType === 'touch' || e.pointerType === 'pen' || (hold && hold.didFire())) return;
      if (m) m.open();
    });
    return { send, more };
  }

  // ── Photos: one, or an album of 2–10 (В7.19; Gennady's decision 03.12.2026, «без скачков») ─────────────────────────
  // Every photo bubble has ONE outer shape: a vertical 3:4 rectangle at the width of 320 — one photo or an album, its
  // size known or not, its file come or still on its way («[фото]»). The cells are cut to fill (cover, centre); a part
  // that comes later only divides the inside again, the bubble never changes its size and the feed never moves. Inside,
  // gaps 2, the corners round only outside: 1 — whole; 2 — top and bottom halves; 3 — the top whole width half the
  // height, the bottom two side by side; 4 — 2×2; 5–10 — 2×2, the fourth dimmed with «+N». A press opens all of them.
  const ALBUM_W = 320;
  const ALBUM_H = Math.round((ALBUM_W * 4) / 3);
  const ALBUM_GAP = 2;
  const ALBUM_MAX = 10;
  const ALBUM_CELLS = 4;
  const clampTo = (v, a, b) => Math.max(a, Math.min(b, v));
  function albumLayout(n) {
    const W = ALBUM_W;
    const H = ALBUM_H;
    const G = ALBUM_GAP;
    const half = (a) => Math.floor((a - G) / 2);
    const cells = [];
    if (n <= 1) cells.push({ x: 0, y: 0, w: W, h: H });
    else if (n === 2) cells.push({ x: 0, y: 0, w: W, h: half(H) }, { x: 0, y: half(H) + G, w: W, h: H - half(H) - G });
    else {
      const top = half(H);
      const bottom = H - top - G;
      const left = half(W);
      const right = W - left - G;
      if (n === 3) cells.push({ x: 0, y: 0, w: W, h: top });
      else cells.push({ x: 0, y: 0, w: left, h: top }, { x: left + G, y: 0, w: right, h: top });
      cells.push({ x: 0, y: top + G, w: left, h: bottom }, { x: left + G, y: top + G, w: right, h: bottom });
    }
    return { w: W, h: H, cells };
  }
  const share = (a, b) => `${((a / b) * 100).toFixed(4)}%`;
  // The picture of an item: { src } as it is (an address of Profi's picture server, an object URL of this page), or
  // { path } fetched with the person's pass (io.blob) once, kept on the item for the viewer.
  function srcOf(p, io) {
    if (p.src) return Promise.resolve(p.src);
    if (!p.path || !io || typeof io.blob !== 'function') return Promise.resolve(null);
    if (!p.srcWait) {
      p.srcWait = Promise.resolve(io.blob(p.path)).then((u) => { if (u) p.src = u; else p.srcWait = null; return u || null; },
        () => { p.srcWait = null; return null; });
    }
    return p.srcWait;
  }
  // A plain press on a photo opens the viewer (В7.107) and never leaves the page: in the Mac app an address with
  // target=_blank goes to the system browser (macos WebHost.swift). Cmd, Ctrl, Shift and the middle button keep the
  // browser's own new tab by the link.
  function opensViewer(a, items, i, o) {
    a.addEventListener('click', (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      viewer(items, i, o);
    });
  }
  // A part that changed its height in place — a row of reactions came or went (03.12.2026, as Telegram has it): it goes
  // from the height it had to its new one in 180 ms instead of at once. The lane (wc-lane.js) keeps the reader through
  // every frame of it: at the end the end stays, higher up what he reads stays. Nothing is drawn anew.
  function grow(node, from, o) {
    if (!node || !(from > 0) || !node.isConnected || typeof node.animate !== 'function') return null;
    const to = node.getBoundingClientRect().height;
    if (Math.abs(to - from) < 1) return null;
    if (global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
    if (node.__lexGrow) node.__lexGrow.cancel();
    const a = node.animate([
      { height: `${from}px`, boxSizing: 'border-box', overflow: 'hidden' },
      { height: `${to}px`, boxSizing: 'border-box', overflow: 'hidden' },
    ], { duration: (o && o.ms) || 180, easing: 'cubic-bezier(.2, 0, 0, 1)' });
    node.__lexGrow = a;
    const done = () => { if (node.__lexGrow === a) node.__lexGrow = null; };
    a.onfinish = done; a.oncancel = done;
    return a;
  }

  // items: [{ src | path, width, height, name, coming }]; o = { io, who, at, caption } — the viewer's head and caption.
  // A photo the message names before its file came (`coming`, «[фото]») is its cell, empty: the file fills that very cell.
  function album(items, o) {
    const opt = o || {};
    const list = items.slice(0, ALBUM_MAX);
    const lay = albumLayout(list.length);
    const root = make('div', `lex-photos lex-album${list.length > 1 ? ' is-many' : ''}`);
    // Its width outside a bubble (the photos of a press); in a bubble it takes the bubble's width (lex-message.css).
    root.style.setProperty('--lex-album-w', `${lay.w}px`);
    root.style.aspectRatio = `${lay.w} / ${lay.h}`;
    root.dataset.albumW = String(lay.w);
    list.forEach((p, i) => {
      // past the fourth cell the photos are not drawn: the fourth says «+N», the viewer has all of them
      if (i >= ALBUM_CELLS) return;
      const c = lay.cells[i];
      const a = make('a', 'lex-photo');
      if (i === ALBUM_CELLS - 1 && list.length > ALBUM_CELLS) {
        a.classList.add('has-more');
        a.dataset.more = `+${list.length - ALBUM_CELLS}`;
      }
      a.style.left = share(c.x, lay.w);
      a.style.top = share(c.y, lay.h);
      a.style.width = share(c.w, lay.w);
      a.style.height = share(c.h, lay.h);
      a.setAttribute('aria-label', list.length > 1 ? `Photo ${i + 1} of ${list.length}` : (p.name ? `Photo ${p.name}` : 'Photo'));
      if (p.coming) { a.classList.add('is-coming'); root.appendChild(a); return; }
      const img = document.createElement('img');
      img.alt = '';
      img.decoding = 'async';
      img.draggable = false;
      if (p.width > 0 && p.height > 0) { img.width = p.width; img.height = p.height; }
      // A picture that does not come leaves its plate, not the browser's broken mark.
      img.addEventListener('error', () => { img.style.visibility = 'hidden'; });
      a.appendChild(img);
      opensViewer(a, list, i, opt);
      if (p.src) {
        a.href = p.src;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        img.src = p.src;
      } else {
        srcOf(p, opt.io).then((u) => { if (u) img.src = u; });
        liveLink(a, p, opt.io);
      }
      root.appendChild(a);
    });
    return root;
  }

  // The photos of Profi's picture server: [{ url, width, height }]; o — the viewer's head and caption.
  function photos(list, o) {
    const items = (Array.isArray(list) ? list : []).filter((p) => p && typeof p.url === 'string' && /^https:\/\//.test(p.url))
      .map((p) => ({ src: p.url, width: p.width, height: p.height }));
    if (!items.length) return null;
    return album(items, o);
  }

  // ── The pictures one sends to the model (В7.21, the board «Вложения»): squares 96 over one's bubble ──
  // items: [{ src | path, width, height, name }] → a row at the right edge; a press opens the viewer.
  const TILE = 96;
  function tiles(items, o) {
    const opt = o || {};
    const root = make('div', 'lex-tiles');
    items.forEach((p, i) => {
      const a = make('a', 'lex-tile');
      a.setAttribute('aria-label', items.length > 1 ? `Photo ${i + 1} of ${items.length}` : 'Photo');
      const img = document.createElement('img');
      img.alt = '';
      img.decoding = 'async';
      img.draggable = false;
      img.width = TILE;
      img.height = TILE;
      a.appendChild(img);
      opensViewer(a, items, i, opt);
      if (p.src) { a.href = p.src; img.src = p.src; } else { srcOf(p, opt.io).then((u) => { if (u) img.src = u; }); liveLink(a, p, opt.io); }
      root.appendChild(a);
    });
    return root;
  }

  // The top edge a card put over a chat keeps clear of (a menu, a list of models, the card of a price): `pad` from the
  // window's top — and in a tile of the board the bottom of the tile's head, which lies over the top of the chat's frame
  // with its buttons and the strip it is dragged by (wc-board-live.js headIn: --lex-head-over). A card above that line has
  // its first row out of the mouse's reach (28.12.2026). Floating UI says the same as `padding: { top }` of detectOverflow.
  function topEdge(pad) {
    const over = parseFloat(document.documentElement.style.getPropertyValue('--lex-head-over'));
    return Math.max(pad || 0, over > 0 ? over : 0);
  }

  // ── The viewer of photos over the whole window (В7.107, the board «Вложения») ─────────────────────────────────────
  // On the ground of the theme, as PhotoViewer.swift on the iPhone. At the top: close, who sent it and when, «2 of 7», download. The photo in the middle; at
  // the sides the arrows (← → too); under it the caption and the strip of the photos of the album. Esc and a swipe
  // down close it, a swipe sideways goes to the next, a double press zooms 2.2× (a drag then moves it). One at a time.
  // A chat in a tile is a frame of the page of the board (wc-board-live.js, &embed=1), and the head of the tile with the
  // strip it is dragged by lies over the top of that frame: a viewer drawn in the frame had its cross and its download
  // under them, out of the mouse's reach (28.12.2026). So the tile hands its photos to the viewer of the page.
  const DOWNLOAD_D = ['M12 4v11', 'M7 10.5l5 5 5-5', 'M5 20h14'];
  const LEFT_D = ['M15 5l-7 7 7 7'];
  const RIGHT_D = ['M9 5l7 7-7 7'];
  const EXPAND_D = ['M4 9V4h5', 'M20 9V4h-5', 'M4 15v5h5', 'M20 15v5h-5'];
  let viewerNow = null;
  function openAddress(url, name) {
    if (!url) return;
    const a = make('a');
    a.href = url;
    a.rel = 'noopener noreferrer';
    // A file of this page (an object URL) is saved under its name; an address of the storage downloads by itself
    // (its `download=`), in a new tab of a browser or in the system browser of the Mac app.
    if (name && /^blob:/.test(url)) a.download = name; else a.target = '_blank';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  function saveItem(p, io) {
    const name = p.name || 'photo.jpg';
    if (p.path && io && typeof io.link === 'function') { Promise.resolve(io.link(p.path, { download: name })).then((u) => openAddress(u), () => {}); return; }
    if (p.src) openAddress(p.src, /^blob:/.test(p.src) ? name : '');
  }
  function viewerButton(cls, ds, label, size) {
    const b = make('button', cls);
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.title = label;
    b.appendChild(strokes(ds, size));
    return b;
  }
  function pageOfTile() {
    try {
      if (global.parent === global || !document.documentElement.dataset.lexEmbed) return null;
      const M = global.parent.LexMessage;
      return M && typeof M.viewer === 'function' ? M : null;
    } catch (_) { return null; }
  }
  function viewer(items, start, o) {
    const page = pageOfTile();
    if (page) return page.viewer(items, start, o);
    const opt = o || {};
    const io = opt.io || null;
    const all = Array.isArray(items) ? items : [];
    const list = all.filter((p) => p && (p.src || p.path));
    if (!list.length) return null;
    if (viewerNow) viewerNow.close();
    // `start` counts in the whole album: a cell whose file has not come yet stands before it, not in the viewer
    let at = clampTo(Math.max(0, list.indexOf(all[Number(start) || 0])), 0, list.length - 1);
    let zoom = false;
    let pan = { x: 0, y: 0 };
    const back = document.activeElement;
    const many = list.length > 1;
    const root = make('div', 'lex-viewer');
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'Photo');
    root.dataset.lexBusy = 'off';
    root.dataset.lexSkip = '';
    const top = make('div', 'lex-viewer-top');
    const close = viewerButton('lex-viewer-btn', CLOSE_D, 'Close', 22);
    const who = make('div', 'lex-viewer-who');
    if (opt.who) who.appendChild(make('b', '', opt.who));
    const when = opt.at && !Number.isNaN(Date.parse(opt.at)) ? `${dayOf(opt.at)}, ${timeOf(opt.at)}` : String(opt.at || '');
    if (when) who.appendChild(make('span', '', when));
    const count = make('span', 'lex-viewer-count');
    const save = viewerButton('lex-viewer-btn', DOWNLOAD_D, 'Download', 20);
    top.append(close, who);
    if (many) top.appendChild(count);
    top.appendChild(save);
    const stage = make('div', 'lex-viewer-stage');
    const img = document.createElement('img');
    img.className = 'lex-viewer-img';
    img.alt = '';
    img.draggable = false;
    stage.appendChild(img);
    let prev = null;
    let next = null;
    if (many) {
      prev = viewerButton('lex-viewer-arrow is-prev', LEFT_D, 'Previous photo', 22);
      next = viewerButton('lex-viewer-arrow is-next', RIGHT_D, 'Next photo', 22);
      stage.append(prev, next);
    }
    root.append(top, stage);
    if (opt.caption) root.appendChild(make('div', 'lex-viewer-caption', opt.caption));
    const thumbs = [];
    if (many) {
      const strip = make('div', 'lex-viewer-thumbs');
      list.forEach((p, i) => {
        const t = make('button', 'lex-viewer-thumb');
        t.type = 'button';
        t.setAttribute('aria-label', `Photo ${i + 1}`);
        const ti = document.createElement('img');
        ti.alt = '';
        ti.draggable = false;
        srcOf(p, io).then((u) => { if (u) ti.src = u; });
        t.appendChild(ti);
        t.addEventListener('click', () => show(i));
        thumbs.push(t);
        strip.appendChild(t);
      });
      root.appendChild(strip);
    }
    const place = () => {
      img.style.transform = zoom ? `translate(${pan.x}px, ${pan.y}px) scale(2.2)` : '';
      img.classList.toggle('is-zoom', zoom);
    };
    function show(i) {
      at = clampTo(i, 0, list.length - 1);
      zoom = false;
      pan = { x: 0, y: 0 };
      place();
      const want = at;
      const p = list[at];
      if (p.src) img.src = p.src; else img.removeAttribute('src');
      srcOf(p, io).then((u) => { if (u && at === want) img.src = u; });
      count.textContent = `${at + 1} of ${list.length}`;
      if (prev) prev.disabled = at === 0;
      if (next) next.disabled = at === list.length - 1;
      thumbs.forEach((t, k) => {
        t.classList.toggle('is-on', k === at);
        if (k === at) { t.setAttribute('aria-current', 'true'); t.scrollIntoView({ block: 'nearest', inline: 'center' }); } else t.removeAttribute('aria-current');
      });
    }
    const step = (d) => { if (at + d >= 0 && at + d < list.length) show(at + d); };
    function done() {
      document.removeEventListener('keydown', onKey, true);
      root.remove();
      if (viewerNow === api) viewerNow = null;
      if (back && typeof back.focus === 'function' && back.isConnected) back.focus({ preventScroll: true });
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(); return; }
      if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); step(-1); return; }
      if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); step(1); }
    }
    close.addEventListener('click', done);
    save.addEventListener('click', () => saveItem(list[at], io));
    if (prev) prev.addEventListener('click', () => step(-1));
    if (next) next.addEventListener('click', () => step(1));
    // A swipe: sideways — the next photo, down — close; a press on the ground around the photo closes; two presses on
    // the photo within 300 ms zoom it, a drag of a zoomed photo moves it.
    let drag = null;
    let lastTap = 0;
    stage.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      drag = { x: e.clientX, y: e.clientY, dx: 0, dy: 0, from: { x: pan.x, y: pan.y }, onImg: e.target === img };
      try { stage.setPointerCapture(e.pointerId); } catch (_) { /* a synthetic pointer */ }
    });
    stage.addEventListener('pointermove', (e) => {
      if (!drag) return;
      drag.dx = e.clientX - drag.x;
      drag.dy = e.clientY - drag.y;
      if (zoom) { pan = { x: drag.from.x + drag.dx, y: drag.from.y + drag.dy }; img.style.transition = 'none'; place(); return; }
      const down = Math.abs(drag.dy) > Math.abs(drag.dx);
      img.style.transition = 'none';
      img.style.transform = down ? `translateY(${drag.dy}px) scale(${1 - Math.min(0.3, Math.abs(drag.dy) / 800)})` : `translateX(${drag.dx}px)`;
      root.style.opacity = down ? String(1 - Math.min(0.5, Math.abs(drag.dy) / 500)) : '';
    });
    const release = () => {
      if (!drag) return;
      const d = drag;
      drag = null;
      img.style.transition = '';
      root.style.opacity = '';
      const moved = Math.abs(d.dx) > 10 || Math.abs(d.dy) > 10;
      if (zoom) { if (!moved) tap(d); return; }
      place();
      if (!moved) { tap(d); return; }
      if (Math.abs(d.dy) > 90 && Math.abs(d.dy) > Math.abs(d.dx)) done();
      else if (d.dx < -60) step(1);
      else if (d.dx > 60) step(-1);
    };
    function tap(d) {
      if (!d.onImg) { if (!zoom) done(); return; }
      const now = Date.now();
      if (now - lastTap < 300) { zoom = !zoom; pan = { x: 0, y: 0 }; place(); lastTap = 0; return; }
      lastTap = now;
    }
    stage.addEventListener('pointerup', release);
    stage.addEventListener('pointercancel', release);
    // The ground beside the caption and the strip closes as the ground round the photo does; a drag begun on the photo
    // and let go there does not (its click comes to the root too).
    let pressed = null;
    root.addEventListener('pointerdown', (e) => { pressed = e.target; });
    root.addEventListener('click', (e) => { if (e.target === root && pressed === root && !zoom) done(); });
    document.addEventListener('keydown', onKey, true);
    const api = { close: done, show, get index() { return at; }, root };
    viewerNow = api;
    document.body.appendChild(root);
    show(at);
    close.focus({ preventScroll: true });
    return api;
  }

  // ── The stored files of a message (В7.21) ────────────────────────────────────
  // The bytes come through `io` of the page: blob(path) gives an object URL fetched with the person's
  // pass (a photo, a voice message), link(path) — an address that opens the file in a new tab and
  // lives an hour (a video, a document, a photo whole). An address is asked before the press, so a
  // press opens it at once: in a browser a new tab, in the Mac app the system browser.
  const LINK_FRESH_MS = 40 * 60 * 1000;
  const MISSING = {
    too_big: 'Larger than 50 MB: it stayed where it was sent',
    no_file: 'The file did not come here',
  };

  // A file without a name of its own (a photo, a voice message) is called by what it is.
  const KIND_NAME = { voice: 'Voice message', audio: 'Audio', video: 'Video', image: 'Photo' };

  function sizeText(bytes) {
    const b = Number(bytes);
    if (!Number.isFinite(b) || b <= 0) return '';
    if (b >= 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1).replace(/\.0$/, '')} MB`;
    if (b >= 1024) return `${Math.round(b / 1024)} KB`;
    return `${b} B`;
  }
  function durationText(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    return `${Math.floor(s / 60)}:${pad(s % 60)}`;
  }
  // What a document is, in the words on its card: its extension, as people call files.
  function typeText(f) {
    const ext = (/\.([A-Za-z0-9]{1,6})$/.exec(String(f.name || ''))?.[1] || '').toUpperCase();
    if (ext) return ext;
    const m = String(f.mime || '');
    if (m === 'application/pdf') return 'PDF';
    return m.startsWith('video/') ? 'Video' : m.startsWith('audio/') ? 'Audio' : 'File';
  }
  // The kind of a document by its extension (or its type when it has none): the colour of its mark and the word of its
  // card (the board «Вложения»: a PDF red, a document blue, a spreadsheet green). The colours are the document
  // colours --doc-* (lex-doc-editor.css over the palette), as LexTheme.file* on the iPhone.
  const FILE_KINDS = [
    ['pdf', /^pdf$/, /^application\/pdf$/, 'PDF'],
    ['doc', /^(docx?|odt|rtf|txt|md|pages)$/, /(wordprocessing|msword|opendocument\.text|rtf|^text\/plain$)/, 'Document'],
    ['xls', /^(xlsx?|xlsm|csv|tsv|ods|numbers)$/, /(spreadsheet|ms-excel|^text\/csv$)/, 'Spreadsheet'],
    ['img', /^(jpe?g|png|gif|webp|heic|heif|bmp|svg|tiff?)$/, /^image\//, 'Picture'],
    ['zip', /^(zip|rar|7z|gz|tgz|tar|bz2)$/, /(zip|rar|7z|compressed|x-tar)/, 'Archive'],
  ];
  function fileKind(f) {
    const ext = (/\.([A-Za-z0-9]{1,6})$/.exec(String(f.name || ''))?.[1] || '').toLowerCase();
    const mime = String(f.mime || '');
    for (const [k, byExt, byMime, word] of FILE_KINDS) if (ext && byExt.test(ext)) return { k, word };
    for (const [k, byExt, byMime, word] of FILE_KINDS) if (byMime.test(mime)) return { k, word };
    return { k: 'other', word: mime.startsWith('video/') ? 'Video' : mime.startsWith('audio/') ? 'Audio' : 'File' };
  }

  // An <a> that holds a fresh address of the file: asked once when drawn, again when the address is
  // older than 40 minutes and the pointer comes near.
  function liveLink(a, f, io, opts) {
    if (!io || typeof io.link !== 'function' || !f.path) return;
    let at = 0;
    const ask = () => {
      if (Date.now() - at < LINK_FRESH_MS) return;
      at = Date.now();
      Promise.resolve(io.link(f.path, opts || {})).then((url) => {
        if (url) a.href = url;
        else at = 0;
      }, () => { at = 0; });
    };
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.addEventListener('pointerenter', ask);
    a.addEventListener('focus', ask);
    a.addEventListener('touchstart', ask, { passive: true });
    // No address yet: the press waits for it instead of opening nothing.
    a.addEventListener('click', (e) => {
      if (a.getAttribute('href')) return;
      e.preventDefault();
      at = 0;
      ask();
    });
    ask();
  }

  // The photos among the stored files of a message: the album above; o — the viewer's head and caption.
  function storedPhotos(list, io, o) {
    return album(list.map((f) => ({ path: f.path, width: f.width, height: f.height, name: f.name || '', coming: !!f.coming && !f.path })),
      Object.assign({}, o || {}, { io }));
  }

  const PLAY = 'M8 5.5v13l11-6.5z';
  const PAUSE = 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z';
  function playIcon(d, size) {
    const n = svg('0 0 24 24', size);
    n.appendChild(shape('path', { d, fill: 'currentColor' }));
    return n;
  }

  // ── The speed of a voice message (В7.21) ──
  // One speed for every voice message and audio on this device: the browser keeps it (the Mac app
  // shows this page and keeps it the same way), so it stays after a restart and a new voice message
  // plays at it at once. A press takes the next speed round, as in Telegram and WhatsApp; a hold
  // opens the menu of the speeds — the common menu of a held button (lex-send-later.js, В7.9). The
  // speed changes under the playing sound without a pause, and the voice keeps its pitch. The
  // iPhone has the same speeds and words (LexVoiceSpeeds in ios/Lex/Lex/Parts/StoredFiles.swift).
  const SPEEDS = [1, 1.25, 1.5, 2, 2.5];
  const SPEED_KEY = 'lexVoiceSpeed';
  const speedText = (s) => `${s}×`;
  let speedNow = null;
  let speedHeard = false;
  function voiceSpeed() {
    if (speedNow == null) {
      let v = 1;
      try { v = Number(global.localStorage.getItem(SPEED_KEY)) || 1; } catch (_) { /* no storage: 1× */ }
      speedNow = SPEEDS.includes(v) ? v : 1;
    }
    // Another tab of the page changed it: the rows here show it too.
    if (!speedHeard) {
      speedHeard = true;
      try {
        global.addEventListener('storage', (e) => { if (e.key === SPEED_KEY) { speedNow = null; paintSpeed(); } });
      } catch (_) { /* not a window */ }
    }
    return speedNow;
  }
  // `preservesPitch` is on by itself; it is set here on purpose, so a faster voice never sounds higher.
  function playAt(audio, s) {
    audio.preservesPitch = true;
    if ('webkitPreservesPitch' in audio) audio.webkitPreservesPitch = true;
    audio.defaultPlaybackRate = s;
    audio.playbackRate = s;
  }
  function showSpeed(b, s) {
    b.firstChild.textContent = speedText(s);
    b.setAttribute('aria-label', `Playback speed ${speedText(s)}. Press for the next speed, hold to choose`);
  }
  function paintSpeed() {
    const s = voiceSpeed();
    for (const b of document.querySelectorAll('.lex-voice-speed')) showSpeed(b, s);
    sound.speedNow(s);
  }
  function setVoiceSpeed(s) {
    if (!SPEEDS.includes(s)) return;
    speedNow = s;
    try { global.localStorage.setItem(SPEED_KEY, String(s)); } catch (_) { /* kept for this page only */ }
    paintSpeed();
  }
  function speedMenu(b) {
    if (b.classList.contains('is-open') || !global.LexSendLater) return;
    if (global.WcHaptics) global.WcHaptics.press();
    const now = voiceSpeed();
    b.classList.add('is-open');
    b.setAttribute('aria-expanded', 'true');
    global.LexSendLater.menu({
      anchor: b, align: 'right', head: 'Playback speed', choice: true,
      items: SPEEDS.map((s) => ({ label: speedText(s), checked: s === now, run: () => setVoiceSpeed(s) })),
      onClose: () => {
        b.classList.remove('is-open');
        b.setAttribute('aria-expanded', 'false');
        // The focus was on an item of the menu, which is gone: back to the button, for the keyboard.
        const f = document.activeElement;
        if (!f || f === document.body) b.focus({ preventScroll: true });
      },
    });
  }
  function speedButton() {
    const b = make('button', 'lex-voice-speed');
    b.type = 'button';
    b.setAttribute('aria-haspopup', 'menu');
    b.setAttribute('aria-expanded', 'false');
    b.appendChild(make('span', 'lex-voice-speed-pill'));
    showSpeed(b, voiceSpeed());
    const hold = global.LexLongPress
      ? global.LexLongPress.attach(b, () => speedMenu(b), { when: () => !!global.LexSendLater })
      : null;
    b.addEventListener('click', () => {
      if (hold && hold.didFire()) return;
      const i = SPEEDS.indexOf(voiceSpeed());
      setVoiceSpeed(SPEEDS[(i + 1) % SPEEDS.length]);
    });
    // The right button of a mouse and the menu key of a keyboard choose too.
    b.addEventListener('contextmenu', (e) => {
      if (!global.LexSendLater) return;
      e.preventDefault();
      speedMenu(b);
    });
    return b;
  }

  // ── Voice messages one after another (В7.21; Gennady 14.12.2026: «одно слушаю, следующее сразу пускается, как в
  // Телеграме») ──
  // A voice message that plays to its end starts the voice message of the next message of the chat by itself — from
  // anyone, in any messenger, at the one speed — and the chain goes on through voice messages in a row and stops at the
  // first message that is not one (a text, a photo, a call). The next one plays whether it was heard or not and loses its
  // dot as it starts; the feed does not scroll after it (Telegram-iOS: PeerMessagesMediaPlaylist.swift,
  // ChatHistoryListNode.swift — unlike Telegram, which jumps over texts to the next voice message anywhere later, the chain
  // stops at a text: Gennady's rule). Only a voice message (`kind` voice) chains: an audio file plays alone, a recording of
  // a call never chains. A pause, another sound, or a chat that left the page (its row is gone) ends it. «The next message»
  // is the next drawn turn of the feed (`.wc-turn`), past day lines and other marks between turns. The iPhone has the same
  // rule (ios/Lex/Lex/Parts/VoiceChain.swift).
  const voiceRows = new Map();   // path → { f, io } of its last drawing: what the next row plays
  function voiceBoxOf(path, near) {
    if (near && near.isConnected && near.dataset.path === path) return near;
    for (const b of document.querySelectorAll('.lex-voice-box[data-path]')) if (b.dataset.path === path) return b;
    return null;
  }
  function voiceAfter(near, path) {
    const box = voiceBoxOf(path, near);
    if (!box) return null;
    const turn = box.closest('.wc-turn');
    const own = turn ? [...turn.querySelectorAll('.lex-voice-box[data-kind="voice"]')] : [box];
    const k = own.indexOf(box);
    if (k >= 0 && k + 1 < own.length) return own[k + 1];
    if (!turn) return null;
    let n = turn.nextElementSibling;
    while (n && !(n.classList.contains('wc-turn') && n.getClientRects().length)) n = n.nextElementSibling;
    return n ? n.querySelector('.lex-voice-box[data-kind="voice"]') : null;
  }

  // ── The one sound of the page (В7.21, В7.42) ───────────────────────────────
  // One sound plays at a time on the whole page, as in a messenger: a voice message, an audio, the recording of a call.
  // It lives here, by the path of its file, not in the row that shows it: a chat draws its rows again (an order chat
  // every few seconds, a call at every press of «Show more»), and a new row of the same file shows the same sound —
  // playing, where it is, at its speed. A voice message is fetched whole (`io.blob`); the recording of a call (30–60
  // minutes) streams by a signed link (`io.link`, 6 hours): it starts at once and a press on its line moves it without
  // fetching what lies before. A stream that fails (its link ran out, the network went) takes a new link and goes on
  // from the same place, twice at most. A stream another sound paused keeps its place and goes on from it; a voice
  // message starts again from its beginning, as before.
  //   sound.state(path)                → { mine, playing, loading, waiting, failed, time, total }
  //   sound.toggle(f, io, { stream, row })  — play or pause; `row` — the box of the voice message pressed: when it plays to
  //                                          its end, the voice message of the next message plays (`voiceAfter`)
  //   sound.seek(f, io, share, { stream, row }) — to that share of the sound; not playing yet — it starts there
  //   sound.watch(root, paint)         — paint() at every change while root stands in the page
  const STREAM_S = 6 * 3600;
  const sound = (() => {
    let cur = null;
    const kept = new Map();
    const watchers = new Set();
    const emit = () => {
      for (const w of watchers) {
        if (w.root.isConnected) { w.seen = true; w.paint(); } else if (w.seen) watchers.delete(w);
      }
    };
    const total = (f) => {
      const a = cur && cur.path === f.path ? cur.audio : null;
      if (a && Number.isFinite(a.duration) && a.duration > 0) return a.duration;
      return Number(f.duration) > 0 ? Number(f.duration) : 0;
    };
    function state(f) {
      if (!cur || cur.path !== f.path) {
        return { mine: false, playing: false, loading: false, waiting: false, failed: false, time: kept.get(f.path) || 0, total: total(f) };
      }
      const a = cur.audio;
      return {
        mine: true, playing: !!a && !a.paused, loading: !a && !cur.failed, waiting: !!a && !a.paused && cur.waiting,
        failed: !!cur.failed, time: a ? a.currentTime || cur.at || 0 : cur.at || 0, total: total(f),
      };
    }
    function release() {
      if (!cur) return;
      const a = cur.audio;
      if (a) {
        if (cur.stream && a.currentTime > 0 && !a.ended) kept.set(cur.path, a.currentTime); else kept.delete(cur.path);
        a.pause();
        a.removeAttribute('src');
        try { a.load(); } catch (_) { /* nothing to stop */ }
      }
      cur = null;
    }
    async function source(c) {
      if (c.stream) return c.io && typeof c.io.link === 'function' ? c.io.link(c.path, { expiresIn: STREAM_S }) : null;
      return c.io && typeof c.io.blob === 'function' ? c.io.blob(c.path) : null;
    }
    function open(f, io, o, at) {
      release();
      const c = { path: f.path, f, io, stream: !!(o && o.stream), row: (o && o.row) || null, audio: null, at: at || 0, failed: false, waiting: false, tries: 0 };
      cur = c;
      emit();
      Promise.resolve(source(c)).then((url) => {
        if (cur !== c) return;
        if (!url) { c.failed = true; emit(); return; }
        const a = new Audio();
        a.preload = 'auto';
        c.audio = a;
        const on = (name, fn) => a.addEventListener(name, (e) => { if (cur === c) fn(e); });
        on('play', emit);
        on('pause', emit);
        on('timeupdate', emit);
        on('loadedmetadata', emit);
        on('waiting', () => { c.waiting = true; emit(); });
        on('playing', () => { c.waiting = false; emit(); });
        on('ended', () => {
          kept.delete(c.path);
          release();
          emit();
          // The voice message of the next message plays on by itself, at the same speed.
          const next = !c.stream && f.kind === 'voice' ? voiceAfter(c.row, c.path) : null;
          const v = next && voiceRows.get(next.dataset.path);
          if (v && !cur) open(v.f, v.io, { row: next }, 0);
        });
        on('error', () => {
          // A stream gets a new link and goes on where it was; a file the page cannot play stops.
          if (!c.stream || c.tries >= 2) { c.failed = true; c.audio = null; emit(); return; }
          c.tries += 1;
          const from = a.currentTime || c.at;
          Promise.resolve(source(c)).then((u) => {
            if (cur !== c) return;
            if (!u) { c.failed = true; emit(); return; }
            c.at = from;
            a.src = u;
            start(c);
          });
        });
        a.src = url;
        start(c);
      }, () => { if (cur === c) { c.failed = true; emit(); } });
    }
    function start(c) {
      const a = c.audio;
      if (c.at > 0) {
        const go = () => { try { a.currentTime = c.at; } catch (_) { /* not seekable yet */ } };
        if (a.readyState >= 1) go(); else a.addEventListener('loadedmetadata', go, { once: true });
      }
      playAt(a, voiceSpeed());
      a.play().catch(() => emit());
    }
    function toggle(f, io, o) {
      if (cur && cur.path === f.path) {
        if (cur.audio) { if (cur.audio.paused) { playAt(cur.audio, voiceSpeed()); cur.audio.play().catch(() => emit()); } else cur.audio.pause(); return; }
        if (!cur.failed) return;
      }
      open(f, io, o, o && o.stream ? kept.get(f.path) || 0 : 0);
    }
    function seek(f, io, share, o) {
      const s = Math.max(0, Math.min(1, share));
      if (cur && cur.path === f.path && cur.audio) {
        const t = total(f);
        if (t > 0) { cur.audio.currentTime = s * t; emit(); }
        return;
      }
      open(f, io, o, s * (Number(f.duration) || 0));
    }
    function watch(root, paint) { watchers.add({ root, paint, seen: false }); }
    function speedNow(s) { if (cur && cur.audio) playAt(cur.audio, s); }
    return { state, toggle, seek, watch, speedNow };
  })();

  // ── The wave of a voice message (В7.21; the canvas «Лента Lex: голос», «Чат с Лизой», 29.11.2026) ──
  // Bars instead of a line, as in Telegram: the loudness of 100 pieces of the sound, read off the file itself
  // (decodeAudioData, the RMS of each piece, the loudest piece — the full bar); a bar is the loudest of its pieces. A file is read when its message first
  // comes near the screen, two at a time, and kept by its path for the page (and for the tab in sessionStorage, 100
  // letters): a chat that draws its rows again draws the same wave at once. Until then — and for good for a file over
  // 10 minutes or 8 MB, or one the browser cannot decode — a quiet wave drawn from the path, the same at every draw,
  // so nothing jumps when the real one comes. The bars already heard are bright (`--lex-plain-fg`), the rest muted.
  // The wave is kept as 100 shares of the sound; a bubble draws as many bars as its width holds (2 wide through 1.5,
  // `waveBars`), each the loudest of its shares, so the wave fills the room between the circle and the buttons.
  const WAVE_LEVELS = 100;
  const WAVE_PITCH = 3.5;
  const WAVE_LOW = 2;
  const WAVE_HIGH = 20;
  const WAVE_MAX_BYTES = 8 * 1024 * 1024;
  const WAVE_MAX_S = 600;
  const WAVE_KEY = 'lexVoiceWave100:';
  const waveKept = new Map();
  const waveAsked = new Map();
  const waveQueue = [];
  let waveBusy = 0;
  function quietWave(path) {
    let h = 2166136261;
    for (const ch of String(path || '')) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
    const seed = ((h >>> 0) % 997) + 1;
    let r = seed * 97 + 13;
    const out = [];
    for (let i = 0; i < WAVE_LEVELS; i++) {
      r = (r * 9301 + 49297) % 233280;
      out.push((0.3 + 0.7 * Math.abs(Math.sin(i * 0.17 + seed))) * (0.3 + 0.7 * (r / 233280)));
    }
    return out;
  }
  function keptWave(path) {
    if (!path) return null;
    if (waveKept.has(path)) return waveKept.get(path);
    let s = null;
    try { s = global.sessionStorage.getItem(WAVE_KEY + path); } catch (_) { /* no storage: read the file again */ }
    if (typeof s !== 'string' || s.length !== WAVE_LEVELS || !/^[0-9a-z]+$/.test(s)) return null;
    const w = [...s].map((c) => parseInt(c, 36) / 35);
    waveKept.set(path, w);
    return w;
  }
  function keepWave(path, w) {
    waveKept.set(path, w);
    try { global.sessionStorage.setItem(WAVE_KEY + path, w.map((v) => Math.round(v * 35).toString(36)).join('')); } catch (_) { /* the page keeps it */ }
  }
  // The loudness of 100 equal pieces of the sound, the loudest 1; a piece is sampled at no more than 4000 points.
  function peaksOf(buf) {
    const chans = [];
    for (let c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c));
    const n = buf.length;
    const out = [];
    for (let i = 0; i < WAVE_LEVELS; i++) {
      const a = Math.floor((i * n) / WAVE_LEVELS);
      const b = Math.max(a + 1, Math.floor(((i + 1) * n) / WAVE_LEVELS));
      const step = Math.max(1, Math.floor((b - a) / 4000));
      let sum = 0;
      let count = 0;
      for (let j = a; j < b && j < n; j += step) {
        let x = 0;
        for (const d of chans) x += d[j];
        x /= chans.length || 1;
        sum += x * x;
        count += 1;
      }
      out.push(count ? Math.sqrt(sum / count) : 0);
    }
    const max = Math.max(...out);
    return out.map((v) => (max > 0 ? Math.max(0.04, v / max) : 0.04));
  }
  function waveNext() {
    while (waveBusy < 2 && waveQueue.length) {
      waveBusy += 1;
      waveQueue.shift()().then(() => { waveBusy -= 1; waveNext(); });
    }
  }
  // → Promise<[100 shares] | null>; one reading per file for the life of the page.
  function readWave(f, io) {
    if (waveAsked.has(f.path)) return waveAsked.get(f.path);
    const p = new Promise((done) => {
      waveQueue.push(async () => {
        try {
          const Ctx = global.OfflineAudioContext || global.webkitOfflineAudioContext;
          const url = Ctx ? await io.blob(f.path) : null;
          // No bytes yet (no pass, the network): a later draw asks again; a file that does not decode is not asked again.
          if (!url) { waveAsked.delete(f.path); done(null); return; }
          const bytes = await (await fetch(url)).arrayBuffer();
          let ctx;
          try { ctx = new Ctx(1, 1, 8000); } catch (_) { ctx = new Ctx(1, 1, 44100); }
          const buf = await new Promise((ok, no) => {
            const r = ctx.decodeAudioData(bytes, ok, no);
            if (r && typeof r.then === 'function') r.then(ok, no);
          });
          const w = peaksOf(buf);
          keepWave(f.path, w);
          done(w);
        } catch (_) { done(null); }
      });
      waveNext();
    });
    waveAsked.set(f.path, p);
    return p;
  }
  // The bars of a wave `width` wide, and their shares: each bar the loudest of its part of the levels.
  function waveBars(width) { return Math.max(8, Math.floor((width + WAVE_PITCH - 2) / WAVE_PITCH)); }
  function waveBins(levels, n) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const a = Math.floor((i * levels.length) / n);
      const b = Math.max(a + 1, Math.floor(((i + 1) * levels.length) / n));
      let v = 0;
      for (let j = a; j < b && j < levels.length; j++) v = Math.max(v, levels[j]);
      out.push(v);
    }
    return out;
  }
  // How many bars each wave had when last measured, by its file: a row drawn again starts with them, so the fresh drawing
  // is the same as the one on the screen (morph keeps it). A wave never measured starts with none: the watcher of its width
  // lays its bars before the frame is painted, so they never come in one count and stand in another.
  const waveCounts = new Map();
  // One watcher of the width of every wave: a wave that is wider or narrower now (the lane, the window) is drawn anew
  // with the bars that fill it — before the frame is painted.
  let waveFit = null;
  const waveFits = new Map();
  function whenSized(el, fn) {
    if (typeof global.ResizeObserver !== 'function') return;
    if (!waveFit) {
      waveFit = new global.ResizeObserver((list) => {
        for (const e of list) {
          const go = waveFits.get(e.target);
          if (go && e.contentRect.width > 0) go.fn(e.contentRect.width);
        }
      });
    }
    const now = Date.now();
    for (const [t, w] of waveFits) {
      if (!t.isConnected && now - w.at > 5000) { waveFit.unobserve(t); waveFits.delete(t); }
    }
    waveFits.set(el, { fn, at: now });
    waveFit.observe(el);
  }
  // One watcher of the screen for every wave still to read; a wave whose row was drawn again before it came near
  // the screen is let go.
  let waveEye = null;
  const waveWaiting = new Map();
  function whenNear(el, fn) {
    if (typeof global.IntersectionObserver !== 'function') { fn(); return; }
    if (!waveEye) {
      waveEye = new global.IntersectionObserver((list) => {
        for (const e of list) {
          if (!e.isIntersecting) continue;
          const go = waveWaiting.get(e.target);
          waveEye.unobserve(e.target);
          waveWaiting.delete(e.target);
          if (go) go.fn();
        }
      }, { rootMargin: '300px 0px' });
    }
    const now = Date.now();
    for (const [t, w] of waveWaiting) {
      if (!t.isConnected && now - w.at > 5000) { waveEye.unobserve(t); waveWaiting.delete(t); }
    }
    waveWaiting.set(el, { fn, at: now });
    waveEye.observe(el);
  }

  // ── Not heard yet (В7.21) ──
  // A voice message that came to Gennady and that he has not played on this device: its bars a step brighter
  // (`--lex-plate-fg`) and a dot 6 `--attention` under its time, as in Telegram. The first play takes both away for
  // good: the paths played are kept in the browser with when their message came (the last 400). A message that came
  // before the first voice message this device ever showed counts as heard — a new device does not light the whole
  // history; a played one that falls off the 400 moves that line up to its time, so it stays heard.
  const PLAYED_KEY = 'lexVoicePlayed';
  const SINCE_KEY = 'lexVoiceHeardSince';
  const PLAYED_MAX = 400;
  let played = null;
  let heardSince = 0;
  function playedSet() {
    if (played) return played;
    played = new Map();
    try {
      const a = JSON.parse(global.localStorage.getItem(PLAYED_KEY) || '[]');
      if (Array.isArray(a)) for (const e of a) if (Array.isArray(e) && typeof e[0] === 'string') played.set(e[0], Number(e[1]) || 0);
    } catch (_) { /* nothing kept */ }
    try {
      heardSince = Number(global.localStorage.getItem(SINCE_KEY)) || 0;
      if (!heardSince) { heardSince = Date.now(); global.localStorage.setItem(SINCE_KEY, String(heardSince)); }
    } catch (_) { heardSince = heardSince || Date.now(); }
    return played;
  }
  function unheard(f) {
    if (!f.incoming || !f.path || playedSet().has(f.path)) return false;
    const at = Date.parse(f.at || '');
    return !(Number.isFinite(at) && at < heardSince);
  }
  function markPlayed(f) {
    const set = playedSet();
    if (!f.path || set.has(f.path)) return;
    set.set(f.path, Date.parse(f.at || '') || 0);
    while (set.size > PLAYED_MAX) {
      const [old, at] = set.entries().next().value;
      set.delete(old);
      if (at > heardSince) heardSince = at + 1;
    }
    try {
      global.localStorage.setItem(PLAYED_KEY, JSON.stringify([...set]));
      global.localStorage.setItem(SINCE_KEY, String(heardSince));
    } catch (_) { /* heard for this page only */ }
  }

  // ── The text of a voice message (В7.21) ──
  // What the agent «Разбор вложений» of the database heard in it (`look.attachment` of the message, the page passes it as
  // `f.transcript` = { state, text, reason }). It stands folded under the button «→A» at the right of the row, as in
  // Telegram (Gennady 07.12.2026, the board «Голосовое как у Telegram», variant 1): nothing of it shows in the bubble
  // until it is pressed. Opened — ready words as the text of a message (15, the chat dialect; a long one folds by Read
  // more, В7.82); while the database hears it the button turns the common ring (В7.74) and, opened, the line «Lex is
  // listening to the voice message…»; `failed` «Could not hear the voice message»; `silent` (or ready with no words) «No
  // words in the voice message». Open or shut is kept by the path while the page lives (`voicetext:<path>`).
  function transcriptOf(f) {
    const t = f.transcript && typeof f.transcript === 'object' && f.path ? f.transcript : null;
    const words = t && typeof t.text === 'string' ? t.text.trim() : '';
    const state = !t ? '' : t.state === 'ready' ? (words ? 'ready' : 'silent') : /^(working|failed|silent)$/.test(t.state) ? t.state : '';
    return state ? { state, words, reason: t.reason || '' } : null;
  }
  function transcriptPart(f, t, box) {
    if (t.state !== 'ready') {
      box.appendChild(digestLine(t.words, { state: t.state, media: 'voice', reason: t.reason, first: true }));
      return;
    }
    // The words as a person's message in the bubble: the one body of a message (body, the one dialect of lex-markdown.js) —
    // bold of an older text stays bold, every line break stays.
    const text = body(make('div', 'lex-voice-words'), t.words, { people: true });
    box.appendChild(readMore(text, { key: `voice:${f.path}` }));
  }
  // «→A»: the arrow and the letter, 24 — the sign of «the sound to text» of Telegram.
  function toTextIcon() {
    const n = svg('0 0 24 24', 18);
    const line = { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
    n.appendChild(shape('path', Object.assign({ d: 'M2.5 12h7.5M7.2 9.2 10 12l-2.8 2.8' }, line)));
    n.appendChild(shape('path', Object.assign({ d: 'M12.5 18.5 16.75 5.5 21 18.5M14.1 14h5.3' }, line)));
    return n;
  }
  // The text of the voice messages as their last drawing has it, by path: the button of a row a chat keeps when it draws
  // its rows again (morph) opens what the database says now, not what it said when the button was made.
  const voiceTexts = new Map();
  function voiceTextId(path) {
    let h = 2166136261;
    for (const ch of String(path)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
    return `lex-voice-text-${(h >>> 0).toString(36)}`;
  }
  // The button and the text under the row as they stand for `path` now: open — the text in the box under the row (made
  // anew from what the database says); shut — none. The face of the button has its three signs; its class shows one.
  function paintVoiceText(box, b, path) {
    const now = voiceTexts.get(path);
    const open = !!now && unfolded.has(`voicetext:${path}`);
    const wait = !!now && now.t.state === 'working' && !open;
    b.classList.toggle('is-open', open);
    b.classList.toggle('is-waiting', wait);
    b.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) b.setAttribute('aria-controls', voiceTextId(path)); else b.removeAttribute('aria-controls');
    b.setAttribute('aria-label', open ? 'Hide the text of the voice message'
      : wait ? 'Lex is listening to the voice message. Show the text' : 'Show the text of the voice message');
    if (!box) return;
    const was = box.querySelector(':scope > .lex-voice-text');
    if (!open) { if (was) was.remove(); return; }
    const pane = make('div', 'lex-voice-text');
    pane.id = voiceTextId(path);
    transcriptPart(now.f, now.t, pane);
    if (was) was.replaceWith(pane); else box.appendChild(pane);
  }
  function voiceTextButton(f, box) {
    const b = make('button', 'lex-voice-totext');
    b.type = 'button';
    const face = make('span', 'lex-voice-tool-face');   // the face 32 × 28 in the zone of 44
    const up = chevron('up');
    up.classList.add('is-up');
    const ring = make('span', 'lex-busy-ring is-inline');
    ring.setAttribute('aria-hidden', 'true');
    face.append(toTextIcon(), up, ring);
    b.appendChild(face);
    b.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const now = b.closest('.lex-voice-box');
      holdTop(now || b, () => {
        const key = `voicetext:${f.path}`;
        if (unfolded.has(key)) unfolded.delete(key); else unfolded.add(key);
        paintVoiceText(now, b, f.path);
      });
    });
    paintVoiceText(box, b, f.path);
    return b;
  }

  // A voice message or an audio (В7.21; Gennady 07.12.2026, «как у Telegram», variant 1): the round play button 44, at its
  // right a column of its height cut in two by the line through the middle of the circle — over it the wave of bars across the room up to the buttons
  // that grow up from the line (a press or a drag along the column moves the sound; on a message not playing yet a press
  // starts it there), under it the time and the dot while it is not heard; at the top right the speed and, when the
  // database heard it, the button of its text «→A» (the text opens under the row). f: a stored file with, from the
  // page, `incoming` (a message that came to Gennady), `at` (when it was sent) and `transcript` ({ state, text }).
  function voice(f, io) {
    const root = make('div', 'lex-voice');
    const btn = make('button', 'lex-voice-play');
    btn.type = 'button';
    const col = make('div', 'lex-voice-col');
    const wave = make('div', 'lex-voice-wave');
    wave.tabIndex = 0;
    wave.setAttribute('role', 'slider');
    wave.setAttribute('aria-label', 'Position in the voice message');
    wave.setAttribute('aria-valuemin', '0');
    const bars = [];
    const known = keptWave(f.path);
    let levels = known || quietWave(f.path || f.name);
    const shape = () => {
      waveBins(levels, bars.length).forEach((v, i) => {
        bars[i].style.height = `${Math.round(WAVE_LOW + Math.max(0, Math.min(1, v)) * (WAVE_HIGH - WAVE_LOW))}px`;
      });
    };
    const lay = (n) => {
      while (bars.length < n) bars.push(wave.appendChild(make('i', 'lex-voice-bar')));
      while (bars.length > n) bars.pop().remove();
      shape();
    };
    const draw = (w, from) => { levels = w; wave.dataset.from = from; shape(); };
    const countKey = f.path || f.name || '';
    lay(waveCounts.get(countKey) || 0);
    wave.dataset.from = known ? 'file' : 'quiet';
    if (!known && f.path && io && typeof io.blob === 'function'
      && !(Number(f.bytes) > WAVE_MAX_BYTES) && !(Number(f.duration) > WAVE_MAX_S)) {
      whenNear(wave, () => readWave(f, io).then((w) => { if (w) draw(w, 'file'); }));
    }
    whenSized(wave, (width) => {
      const n = waveBars(width);
      waveCounts.set(countKey, n);
      if (n === bars.length) return;
      lay(n);
      lit = -1;
      paint();
    });
    const meta = make('div', 'lex-voice-meta');
    const time = make('span', 'lex-voice-time', durationText(f.duration));
    const dot = make('span', 'lex-voice-dot');
    dot.setAttribute('aria-hidden', 'true');
    meta.append(time, dot);
    col.append(wave, meta);
    const tools = make('div', 'lex-voice-tools');
    tools.appendChild(speedButton());
    root.append(btn, col);
    let shown = null;
    let lit = -1;
    let drag = null;
    const paint = () => {
      const s = sound.state(f);
      if (shown !== s.playing) {
        shown = s.playing;
        btn.replaceChildren(playIcon(s.playing ? PAUSE : PLAY, 18));
        btn.setAttribute('aria-label', s.playing ? 'Pause' : 'Play the voice message');
      }
      if (s.playing) markPlayed(f);
      root.classList.toggle('is-playing', s.playing);
      root.classList.toggle('is-loading', s.loading);
      root.classList.toggle('is-failed', s.failed);
      root.classList.toggle('is-unplayed', unheard(f));
      const total = s.total || Number(f.duration) || 0;
      const going = drag != null || (s.mine && s.time > 0);
      const share = drag != null ? drag : going && total > 0 ? Math.min(1, s.time / total) : 0;
      const on = going ? Math.min(bars.length, Math.floor(share * bars.length) + 1) : 0;
      if (on !== lit) {
        lit = on;
        bars.forEach((b, i) => b.classList.toggle('is-on', i < on));
      }
      const at = going ? share * total : 0;
      time.textContent = durationText(going ? at : f.duration);
      wave.setAttribute('aria-valuemax', String(Math.round(total)));
      wave.setAttribute('aria-valuenow', String(Math.round(at)));
      wave.setAttribute('aria-valuetext', `${durationText(at)} of ${durationText(total)}`);
    };
    paint();
    sound.watch(root, paint);
    btn.addEventListener('click', () => { if (f.path) sound.toggle(f, io, { row: box }); });
    // A press or a drag along the column (the wave over the line, the time under it: the zone 44 of В5) shows the place
    // at once and moves the sound there when let go.
    const shareAt = (e) => {
      const a = bars[0].getBoundingClientRect();
      const b = bars[bars.length - 1].getBoundingClientRect();
      return b.right > a.left ? Math.max(0, Math.min(1, (e.clientX - a.left) / (b.right - a.left))) : 0;
    };
    col.addEventListener('pointerdown', (e) => {
      if (!f.path || e.button !== 0) return;
      e.stopPropagation();
      try { col.setPointerCapture(e.pointerId); } catch (_) { /* not a pointer of this page */ }
      drag = shareAt(e);
      paint();
    });
    col.addEventListener('pointermove', (e) => { if (drag != null) { drag = shareAt(e); paint(); } });
    col.addEventListener('pointerup', (e) => {
      if (drag == null) return;
      const s = shareAt(e);
      drag = null;
      sound.seek(f, io, Math.min(s, 0.999), { row: box });
      paint();
    });
    col.addEventListener('pointercancel', () => { drag = null; paint(); });
    wave.addEventListener('keydown', (e) => {
      const s = sound.state(f);
      const total = s.total || Number(f.duration) || 0;
      if (!s.mine || !total || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      e.preventDefault();
      sound.seek(f, io, (s.time + (e.key === 'ArrowRight' ? 5 : -5)) / total);
    });
    // The row of the sound and its tools side by side in one box, the text under both: a new drawing of the message
    // with another state of the text (heard → ready) leaves the row of the sound as it stands.
    const box = make('div', 'lex-voice-box');
    box.append(root, tools);
    if (f.path) {
      box.dataset.path = f.path;
      box.dataset.kind = f.kind === 'voice' ? 'voice' : 'audio';
      voiceRows.set(f.path, { f, io });
    }
    const t = transcriptOf(f);
    if (t) {
      voiceTexts.set(f.path, { f, t });
      tools.appendChild(voiceTextButton(f, box));
    }
    return box;
  }

  // ── A video and a round video (В7.21, the board «Вложения») ──────────────────────────────────────────────────────
  // A video: a tile in the proportions of its frame (16:9 without them), its first frame once its address is known, its
  // length on a plate at the top left, a round play button 56 in the middle; a press plays it in place (no player of
  // its own around it), a thin line of its course at the bottom and the time that is left; a press again pauses. A
  // round video (Telegram's video message: `round`, which the caller sets from the «[кружок]» the database puts into the
  // text of such a message — a square frame alone is not enough, an ordinary video may be square) is a circle 200 with a ring of
  // its course, its length under the middle; it grows to 240 while it plays.
  function video(f, io) {
    const round = !!f.round;
    const root = make('div', `lex-video${round ? ' is-round' : ''}`);
    root.dataset.lexBusy = 'off';
    if (!round && f.width > 0 && f.height > 0) root.style.aspectRatio = `${f.width} / ${f.height}`;
    const btn = make('button', 'lex-video-play');
    btn.type = 'button';
    btn.setAttribute('aria-label', round ? 'Play the video message' : 'Play the video');
    btn.appendChild(playIcon(PLAY, 26));
    const length = f.duration ? durationText(f.duration) : sizeText(f.bytes);
    const time = make('span', 'lex-video-meta', length);
    const bar = make('span', 'lex-video-bar');
    const fill = make('i');
    bar.appendChild(fill);
    let ring = null;
    let ringC = 0;
    if (round) {
      const s = svg('0 0 100 100', 100);
      s.setAttribute('class', 'lex-video-ring');
      ringC = 2 * Math.PI * 48;
      ring = shape('circle', { cx: 50, cy: 50, r: 48, 'stroke-dasharray': ringC.toFixed(2), 'stroke-dashoffset': ringC.toFixed(2) });
      s.appendChild(ring);
      root.appendChild(s);
    }
    root.append(btn, time, bar);
    let v = null;
    let url = null;
    let at = 0;
    const ask = () => {
      if (!io || typeof io.link !== 'function' || !f.path || Date.now() - at < LINK_FRESH_MS) return Promise.resolve(url);
      at = Date.now();
      return Promise.resolve(io.link(f.path, {})).then((u) => { url = u || url; if (!u) at = 0; return url; }, () => { at = 0; return url; });
    };
    const paint = () => {
      const on = !!v && !v.paused && !v.ended;
      root.classList.toggle('is-on', on);
      btn.setAttribute('aria-label', on ? 'Pause' : (round ? 'Play the video message' : 'Play the video'));
      const total = v && Number.isFinite(v.duration) && v.duration > 0 ? v.duration : Number(f.duration) || 0;
      const now = v ? v.currentTime || 0 : 0;
      const p = total > 0 ? Math.min(1, now / total) : 0;
      fill.style.width = `${(p * 100).toFixed(2)}%`;
      if (ring) ring.setAttribute('stroke-dashoffset', (ringC * (1 - p)).toFixed(2));
      if (total > 0) time.textContent = durationText(now > 0 ? (round ? now : total - now) : total);
    };
    // The video stands from its address on: the browser shows its first frame (preload of its head only).
    const mount = (u) => {
      if (v || !u) return;
      v = document.createElement('video');
      v.playsInline = true;
      v.setAttribute('playsinline', '');
      v.preload = 'metadata';
      v.src = u;
      for (const name of ['play', 'pause', 'timeupdate', 'ended', 'loadedmetadata']) v.addEventListener(name, paint);
      v.addEventListener('ended', () => { v.currentTime = 0; paint(); });
      v.addEventListener('error', () => root.classList.add('is-failed'));
      root.prepend(v);
    };
    ask().then(mount);
    const toggle = (e) => {
      if (e) { e.preventDefault(); e.stopPropagation(); }
      const go = (u) => {
        if (!u) { root.classList.add('is-failed'); return; }
        mount(u);
        if (!v.paused) { v.pause(); return; }
        // One sound at a time: another video of the page stops.
        for (const o of document.querySelectorAll('.lex-video video')) if (o !== v && !o.paused) o.pause();
        v.play().catch(() => paint());
      };
      if (url && Date.now() - at < LINK_FRESH_MS) go(url); else ask().then(go);
    };
    btn.addEventListener('click', toggle);
    root.addEventListener('click', (e) => { if (v && !v.paused && e.target !== btn) toggle(e); });
    return root;
  }

  // ── The ring of a file on its way (В7.111, the board «Вложения», 29.11.2026) ─────────────────────────────────────
  // One ring for a file going up (an upload: over the field, in one's own message) and coming down (a download of a
  // file of a message): a thin track and its filled share, a cross in the middle when it can be stopped. No share
  // known yet — a sliver of it stands still (the standard: no ring turns but the common one of a wait, В7.74).
  // el.set(share | null). `onCancel` makes it a button (outside a link only).
  function fileRing(size, o) {
    const opt = o || {};
    const r = make(opt.onCancel ? 'button' : 'span', `lex-ring${opt.onCancel || opt.cross ? ' has-cross' : ''}`);
    if (opt.onCancel) {
      r.type = 'button';
      r.setAttribute('aria-label', opt.label || 'Cancel');
      r.title = opt.label || 'Cancel';
      r.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); opt.onCancel(); });
    }
    const s = svg(`0 0 ${size} ${size}`, size);
    s.setAttribute('class', 'lex-ring-svg');
    const rad = size / 2 - 2.5;
    const C = 2 * Math.PI * rad;
    s.appendChild(shape('circle', { class: 'lex-ring-track', cx: size / 2, cy: size / 2, r: rad }));
    const arc = shape('circle', { class: 'lex-ring-fill', cx: size / 2, cy: size / 2, r: rad, 'stroke-dasharray': C.toFixed(2), 'stroke-dashoffset': C.toFixed(2) });
    s.appendChild(arc);
    r.appendChild(s);
    if (opt.onCancel || opt.cross) r.appendChild(strokes(CLOSE_D, Math.round(size * 0.36)));
    r.set = (p) => {
      const known = p != null && Number.isFinite(Number(p));
      arc.setAttribute('stroke-dashoffset', (C * (1 - (known ? clampTo(Number(p), 0.04, 1) : 0.04))).toFixed(2));
    };
    r.set(opt.progress);
    return r;
  }

  // ── A document (В7.21) ──
  // The mark 44 in the colour of its kind with its extension, the name in one line, under it the size and the kind
  // («1.2 MB · PDF»). A file of a message that came to Gennady stands with an arrow on its mark until this page has
  // it: the press downloads it with the ring (its cross — the same press again — stops it), then opens it: a PDF, a
  // picture, a text, a sound or a video in a new tab, anything else saved under its name; the next press opens it at
  // once. The Mac app opens the file by its address of an hour in the system browser, as before. `busy` — a file of
  // one's own message on its way up: the ring with a cross (an event `lex-file-cancel` that bubbles, the page stops the
  // message), `progress` — function(cb) that tells its share; `local` — such a file that did not get there: the alert
  // on its mark, «Did not upload».
  const fetchedFiles = new Map();   // path → the object URL of a file this page downloaded whole
  const inShell = () => !!(global.webkit && global.webkit.messageHandlers && global.webkit.messageHandlers.lexshell);
  const SHOWS = /^(application\/pdf|image\/|video\/|audio\/|text\/plain)/;
  const ALERT_MARK = ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 7.5v5', 'M12 16.5v.01'];
  async function fetchWhole(f, io, onShare, signal) {
    const url = await io.link(f.path, {});
    if (!url) throw new Error('no address');
    const r = await fetch(url, { signal });
    if (!r.ok) throw new Error(`http ${r.status}`);
    const total = Number(r.headers.get('content-length')) || Number(f.bytes) || 0;
    if (!r.body || typeof r.body.getReader !== 'function') return r.blob();
    const reader = r.body.getReader();
    const parts = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
      onShare(total ? got / total : null, got, total);
    }
    return new Blob(parts, { type: f.mime || r.headers.get('content-type') || '' });
  }
  function fileMark(f, kind) {
    const icon = make('span', `lex-file-icon is-${kind.k}`);
    icon.paint = (what, ring) => {
      icon.replaceChildren();
      if (what === 'ring') icon.appendChild(ring);
      else if (what === 'down') icon.appendChild(strokes(DOWNLOAD_D, 20));
      else if (what === 'alert') icon.appendChild(strokes(ALERT_MARK, 20));
      else icon.appendChild(make('span', 'lex-file-ext', typeText(f)));
    };
    return icon;
  }
  function fileCard(f, io, o) {
    const opt = o || {};
    const missing = f.missing && MISSING[f.missing];
    const busy = !missing && !!f.busy && !f.path;
    const here = busy || (!missing && !!f.local && !f.path);
    // A file the message names and the server has not stored yet (03.12.2026): its card at its size from the first frame,
    // the stored one takes its place.
    const coming = !missing && !here && !!f.coming && !f.path;
    const kind = fileKind(f);
    const root = make(missing || here || coming ? 'div' : 'a', `lex-file${missing ? ' is-missing' : ''}${busy ? ' is-busy' : ''}${here && !busy ? ' is-local' : ''}${coming ? ' is-coming' : ''}`);
    root.dataset.lexBusy = 'off';
    if (busy) root.setAttribute('aria-busy', 'true');
    const icon = fileMark(f, kind);
    const body = make('span', 'lex-file-body');
    body.appendChild(make('span', 'lex-file-name', f.name || KIND_NAME[f.kind] || typeText(f)));
    const meta = make('span', 'lex-file-meta');
    const idle = missing ? [sizeText(f.bytes), missing].filter(Boolean).join(' · ')
      : here && !busy ? ['Not sent', sizeText(f.bytes)].filter(Boolean).join(' · ')
        : [sizeText(f.bytes), kind.word].filter(Boolean).join(' · ');
    meta.textContent = idle;
    body.appendChild(meta);
    root.append(icon, body);
    const share = (p, got, total) => {
      meta.textContent = total ? `${sizeText(got) || '0 KB'} of ${sizeText(total)}` : idle;
    };
    if (busy) {
      const ring = fileRing(44, {
        label: `Stop sending ${f.name || 'the file'}`,
        onCancel: () => root.dispatchEvent(new CustomEvent('lex-file-cancel', { bubbles: true })),
      });
      icon.paint('ring', ring);
      if (typeof f.progress === 'function') {
        f.progress((p) => { ring.set(p); share(p, (Number(f.bytes) || 0) * (p || 0), Number(f.bytes) || 0); });
      }
      return root;
    }
    if (here) { icon.paint('alert'); return root; }
    if (missing) { icon.paint('ext'); return root; }
    if (coming) { icon.paint(inShell() ? 'ext' : 'down'); return root; }
    const shows = SHOWS.test(String(f.mime || '')) || ['pdf', 'img'].includes(kind.k);
    const mine = !!(opt.mine || opt.free);
    icon.paint(mine || fetchedFiles.has(f.path) || inShell() ? 'ext' : 'down');
    root.setAttribute('aria-label', `Open ${f.name || 'the file'}`);
    let job = null;
    const openHere = (u) => {
      if (shows) {
        const w = global.open(u, '_blank');
        if (w) return;
      }
      openAddress(u, f.name || 'file');
    };
    root.addEventListener('click', (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (!io || typeof io.link !== 'function' || inShell()) return;   // the link of liveLink opens it
      e.preventDefault();
      e.stopImmediatePropagation();
      if (job) { job.abort(); return; }
      const have = fetchedFiles.get(f.path);
      if (have) { openHere(have); return; }
      const stop = new AbortController();
      job = stop;
      const ring = fileRing(44, { cross: true });
      icon.paint('ring', ring);
      root.classList.add('is-loading');
      fetchWhole(f, io, (p, got, total) => { ring.set(p); share(p, got, total); }, stop.signal).then((blob) => {
        job = null;
        root.classList.remove('is-loading');
        const u = URL.createObjectURL(blob);
        fetchedFiles.set(f.path, u);
        icon.paint('ext');
        meta.textContent = idle;
        openHere(u);
      }, () => {
        job = null;
        root.classList.remove('is-loading');
        icon.paint('down');
        meta.textContent = idle;
      });
    });
    liveLink(root, f, io, shows ? {} : { download: f.name || '' });
    return root;
  }

  // opts: { free } — outside a bubble (one's own message in a chat of Lex, over the bubble at the right edge: the
  // pictures as squares 96, the files as plates); { mine } — what Gennady sent (no arrow to download); { view } — the
  // head and caption of the viewer of the photos ({ who, at, caption }); { round } — the message is a video note
  // («[кружок]» or «[кружок, 0:12]» in its text): its video draws as a circle.
  function files(list, io, opts) {
    const opt = opts || {};
    const items = (Array.isArray(list) ? list : []).filter((f) => f && typeof f === 'object'
      && ((typeof f.path === 'string' && f.path) || (f.missing && MISSING[f.missing]) || f.busy || f.local || f.coming));
    if (!items.length) return null;
    // `free` — the files stand outside a bubble (the person's own message in a chat of Lex, over
    // his bubble at the right edge).
    const root = make('div', `lex-files${opt.free ? ' lex-files-free' : ''}`);
    const shots = items.filter((f) => f.kind === 'image' && ((f.path && !f.missing) || (f.coming && !opt.free)));
    if (shots.length) {
      root.appendChild(opt.free
        ? tiles(shots.map((f) => ({ path: f.path, width: f.width, height: f.height, name: f.name || '' })), Object.assign({}, opt.view || {}, { io }))
        : storedPhotos(shots, io, opt.view));
    }
    for (const f of items) {
      if (shots.includes(f)) continue;
      if (f.missing || ((f.busy || f.local || f.coming) && !f.path)) root.appendChild(fileCard(f, io, opt));
      else if (f.kind === 'voice' || f.kind === 'audio') root.appendChild(voice(f, io));
      else if (f.kind === 'video') root.appendChild(video(opt.round ? Object.assign({}, f, { round: true }) : f, io));
      else root.appendChild(fileCard(f, io, opt));
    }
    return root;
  }

  // ── A file over the composer (В7.49, 2026-11-17; the board «Вложения», 29.11.2026) ─────────────────────────────
  // A plate 64 high on --bg-surface with a frame: the mark 36 in the colour of the kind with its extension, the name
  // in one line, under it the size and the kind («300 KB of 1.2 MB» while it goes up), and a cross 44 that takes it off. While the file goes
  // to the server the ring of a file on its way (В7.111) stands on its mark with its share (el.setProgress(share)),
  // turning while no share is known. The bytes are not read here: the card is drawn from { name, mime, bytes }.
  function fileChip(f, opts) {
    const o = opts || {};
    const kind = fileKind(f);
    const root = make('div', `lex-file-chip${o.busy ? ' is-busy' : ''}`);
    root.dataset.lexBusy = 'off';
    const card = make('div', 'lex-file');
    const icon = fileMark(f, kind);
    const ring = fileRing(36, { progress: o.progress });
    icon.paint(o.busy ? 'ring' : 'ext', ring);
    const body = make('span', 'lex-file-body');
    body.appendChild(make('span', 'lex-file-name', f.name || typeText(f)));
    const meta = make('span', 'lex-file-meta', [sizeText(f.bytes), kind.word].filter(Boolean).join(' · '));
    body.appendChild(meta);
    if (o.busy) root.setAttribute('aria-busy', 'true');
    card.append(icon, body);
    root.appendChild(card);
    root.setProgress = (p) => {
      ring.set(p);
      const total = Number(f.bytes) || 0;
      if (p != null && total) meta.textContent = `${sizeText(total * p) || '0 KB'} of ${sizeText(total)}`;
    };
    if (typeof o.onRemove === 'function') {
      const x = make('button', 'lex-file-chip-x');
      x.type = 'button';
      x.setAttribute('aria-label', `Remove ${f.name || 'the file'}`);
      x.title = 'Remove';
      const cross = svg('0 0 24 24', 18);
      cross.appendChild(shape('path', { d: 'M6 6l12 12M18 6L6 18', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round' }));
      x.appendChild(cross);
      x.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); o.onRemove(); });
      root.appendChild(x);
    }
    return root;
  }

  // ── Files in an answer of the model (В7.112, the board «Вложения») ──────────────────────────────────────────────
  // Under the words of the answer: a file — a card on --bg-surface with a frame: its mark, its name, the size and the
  // kind, «Open» (a second button) and download (an icon button); a picture — up to 300 wide in its proportions with
  // «full screen» and download over its top right corner (seen with the mouse over it, always on a touch screen),
  // under it its name and size. list — the records of the turn ({ kind, path, mime, bytes, name, width, height }, or a
  // picture { src, width, height, name }). None — null.
  function answerFiles(list, io) {
    const items = (Array.isArray(list) ? list : []).filter((f) => f && typeof f === 'object' && ((typeof f.path === 'string' && f.path) || f.src));
    if (!items.length) return null;
    const root = make('div', 'lex-answer-files');
    const pics = items.filter((f) => f.src || f.kind === 'image' || /^image\//.test(String(f.mime || '')));
    for (const f of items) {
      if (pics.includes(f)) {
        const p = { src: f.src || '', path: f.path || '', width: f.width, height: f.height, name: f.name || 'picture.png' };
        const box = make('div', 'lex-answer-pic');
        const a = make('a', 'lex-answer-img');
        a.setAttribute('aria-label', 'Open the picture');
        if (p.width > 0 && p.height > 0) a.style.aspectRatio = `${p.width} / ${p.height}`;
        const img = document.createElement('img');
        img.alt = '';
        img.decoding = 'async';
        img.draggable = false;
        a.appendChild(img);
        const at = pics.indexOf(f);
        const view = pics.map((x) => ({ src: x.src || '', path: x.path || '', width: x.width, height: x.height, name: x.name || 'picture.png' }));
        view[at] = p;
        opensViewer(a, view, at, { io, who: 'Lex' });
        if (p.src) { a.href = p.src; img.src = p.src; } else { srcOf(p, io).then((u) => { if (u) img.src = u; }); liveLink(a, p, io); }
        const acts = make('div', 'lex-answer-pic-acts');
        const full = viewerButton('lex-answer-pic-btn', EXPAND_D, 'Full screen', 18);
        full.addEventListener('click', () => viewer(view, at, { io, who: 'Lex' }));
        const down = viewerButton('lex-answer-pic-btn', DOWNLOAD_D, 'Download', 18);
        down.addEventListener('click', () => saveItem(p, io));
        acts.append(full, down);
        box.append(a, acts, make('div', 'lex-answer-pic-name', [p.name, p.width > 0 && p.height > 0 ? `${p.width} × ${p.height}` : sizeText(f.bytes)].filter(Boolean).join(' · ')));
        root.appendChild(box);
        continue;
      }
      const kind = fileKind(f);
      const card = make('div', 'lex-answer-file');
      const icon = fileMark(f, kind);
      icon.paint('ext');
      const body = make('span', 'lex-file-body');
      body.append(make('span', 'lex-file-name', f.name || typeText(f)),
        make('span', 'lex-file-meta', [sizeText(f.bytes), kind.word].filter(Boolean).join(' · ')));
      const shows = SHOWS.test(String(f.mime || '')) || ['pdf', 'img'].includes(kind.k);
      const open = button({ label: 'Open' });
      open.addEventListener('click', () => {
        Promise.resolve(io && io.link ? io.link(f.path, shows ? {} : { download: f.name || '' }) : null).then((u) => openAddress(u), () => {});
      });
      const down = viewerButton('lex-answer-file-down', DOWNLOAD_D, 'Download', 20);
      down.addEventListener('click', () => {
        Promise.resolve(io && io.link ? io.link(f.path, { download: f.name || 'file' }) : null).then((u) => openAddress(u), () => {});
      });
      card.append(icon, body, open, down);
      root.appendChild(card);
    }
    return root;
  }

  // ── Files dragged into the window (В7.113, the board «Вложения») ─────────────────────────────────────────────────
  // A layer over the chat while files are dragged over the window: a dashed zone with the mark of a file, the title
  // and a line under it. One zone everywhere: what is dropped is added to the message on the field, as the paperclip
  // adds it. → { root, hot(bool) }; the page puts it in place and takes it off.
  function dropZone(o) {
    const opt = o || {};
    const root = make('div', 'lex-drop');
    root.setAttribute('aria-hidden', 'true');
    const zone = make('div', 'lex-drop-zone');
    const mark = make('span', 'lex-drop-mark');
    const doc = svg('0 0 24 24', 30);
    for (const d of ['M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z', 'M14 3v5h5', 'M12 11v6', 'M9 14l3 3 3-3']) {
      doc.appendChild(shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    }
    mark.appendChild(doc);
    zone.append(mark, make('b', '', opt.title || 'Add to the message'), make('span', '', opt.note || ''));
    root.appendChild(zone);
    return { root, hot: (on) => zone.classList.toggle('is-hot', !!on) };
  }

  function notice(o) {
    const root = make('div', `lex-notice${o.line ? ' is-line' : ''}${o.live ? ` is-live is-${o.live === 'call' ? 'call' : 'reading'}` : ''}`);
    // The thin line over the whole lane (a change of the model): the words in its middle, nothing else.
    if (o.line) {
      root.appendChild(make('span', 'lex-notice-words', o.text || ''));
      return root;
    }
    if (o.channel && CHANNELS[o.channel]) {
      const head = make('span', 'lex-notice-from');
      head.append(channel(o.channel), channelName(o.channel));
      root.append(head, document.createTextNode(' · '));
    }
    const body = o.body || global.LexLinks.into(document.createDocumentFragment(), o.text || '');
    root.appendChild(body);
    const time = o.timeText != null ? o.timeText : timeOf(o.at);
    if (time) root.appendChild(make('span', 'lex-notice-time', ` · ${time}`));
    return root;
  }

  // An eye crossed out: what stands here is kept off the screen, or seen by the person alone.
  function eyeOff(size) {
    const n = svg('0 0 24 24', size);
    n.setAttribute('class', 'lex-eye-off');
    for (const d of ['M3 3l18 18', 'M10.6 5.1A9.8 9.8 0 0 1 12 5c6 0 10 7 10 7a17.6 17.6 0 0 1-3.2 3.9',
      'M6.6 6.6C3.7 8.5 2 12 2 12s4 7 10 7a9.6 9.6 0 0 0 5.4-1.6', 'M9.9 9.9a3 3 0 0 0 4.2 4.2']) {
      n.appendChild(shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    }
    return n;
  }

  // The mark of the model: two stars. It stands at what the person wrote to the model and at
  // the model's answers in a chat of bubbles.
  function sparkle(size) {
    const n = svg('0 0 24 24', size);
    n.setAttribute('class', 'lex-sparkle');
    for (const d of ['M11 3l1.9 5.1L18 10l-5.1 1.9L11 17l-1.9-5.1L4 10l5.1-1.9z', 'M19 14l.8 2.2L22 17l-2.2.8L19 20l-.8-2.2L16 17l2.2-.8z']) {
      n.appendChild(shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    }
    return n;
  }

  // icon: 'check' — what is folded has nothing wrong (the tasks of «Обращения к базе» without remarks,
  // В7.30): a tick 14 in place of the crossed eye.
  function fold(o) {
    const b = make('button', 'lex-fold');
    b.type = 'button';
    let mark = eyeOff(14);
    if (o.icon === 'check') {
      mark = svg('0 0 24 24', 14);
      mark.setAttribute('class', 'lex-fold-check');
      mark.appendChild(shape('path', { d: CHECK_D[0], fill: 'none', stroke: 'currentColor', 'stroke-width': 2.4,
        'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    }
    b.append(mark, make('span', '', `${o.text} · `), make('span', 'lex-fold-action', o.action));
    if (o.onClick) b.addEventListener('click', o.onClick);
    return b;
  }

  // The mark of the talk with Lex in the line of the time (В7.4, 02.12.2026; docs/spec/21-chat-canvas.md, «Разговор с моделью
  // в чате человека»): the talk that stood before a message which went to the person is off the screen, and the mark of Lex
  // 12 stands first in the line of the time of that message, before the channel. It takes the colour of the line, shown —
  // the colour of the text. A press shows the talk of this one message where it was said, and hides it again.
  //   talkMark({ count, open, onClick }) → button;   setTalkMark(node, o) — put on, changed or (null) taken off the message
  // that stands: the bubble or the sticker keeps its node, its focus and its sound. The unseen copy of the line in the last
  // line of the words (stampRoom) keeps the room of the mark.
  function talkMark(o) {
    const b = make('button', 'lex-talk-mark');
    b.type = 'button';
    b.appendChild(sparkle(12));
    b.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (b._lexTalk && b._lexTalk.onClick) b._lexTalk.onClick(b);
    });
    // A press on the mark is not a press on the message: no hold menu, no selection.
    for (const k of ['pointerdown', 'mousedown', 'touchstart', 'dblclick']) b.addEventListener(k, (e) => e.stopPropagation(), { passive: true });
    tellTalkMark(b, o);
    return b;
  }
  function tellTalkMark(b, o) {
    b._lexTalk = o;
    const n = Math.max(0, Number(o && o.count) || 0);
    const words = `Discussion with Lex, ${n} ${n === 1 ? 'message' : 'messages'}`;
    if (b.getAttribute('aria-label') !== words) { b.setAttribute('aria-label', words); b.title = words; }
    b.setAttribute('aria-expanded', o && o.open ? 'true' : 'false');
  }
  // A message on the screen becomes what a fresh drawing of it says, where it stands (03.12.2026, «сообщение целиком»; as
  // morphdom and idiomorph do): the same node keeps its place, its size until the words change, its listeners, an open
  // «Show more», a playing sound; only what differs changes — a tick, a reaction, the time, an edited word, the digest
  // of a file. A part that says the same is not touched; a part of another kind is put in its place.
  //   own   the classes of the outer node its drawer sets (the rest of them are put by others: the run, the talk)
  //   keep  the classes of the parts others put into the node (the price, the mark of the talk): they stay
  // → the node that stands now (old, or fresh when the two are not the same kind of thing).
  const MORPH_MEDIA = /^(IMG|VIDEO|AUDIO|SOURCE|IFRAME|CANVAS|OBJECT|EMBED)$/;
  const MORPH_LATE = ['src', 'href', 'poster', 'srcset'];
  // The row of a message (Copy and «⋯», attachMenu) is the node's own: its buttons serve the node they were made for.
  const MORPH_KEEP = ['lex-answer-row-price', 'lex-talk-mark', 'lex-talk-mark-room', 'wc-turn-foot', 'wc-turn-price', 'lex-msg-foot'];
  // Parts whose buttons serve the part itself (the digest line, Show more, a sound, a video, a file, a quote): one that says
  // otherwise is put in place whole — its room is the same, and its buttons are its own.
  const MORPH_WHOLE = ['lex-dg', 'lex-dg-text', 'lex-voice', 'lex-video', 'lex-file', 'lex-quote'];
  function morph(old, fresh, o) {
    if (!old || !fresh || old === fresh) return fresh || old;
    // «Show more» stands in the foot of the bubble, apart from its words: it goes with them.
    const freshMore = fresh.querySelector ? fresh.querySelector('.lex-more-btn') : null;
    // The outer node is the one the caller says it is (the bubble of a press has no uid yet): only its kind is asked.
    if (old.nodeType !== 1 || old.tagName !== fresh.tagName) { old.replaceWith(fresh); return fresh; }
    const keep = (o && o.keep) || MORPH_KEEP;
    const own = new Set((o && o.own) || []);
    // The outer node: what its drawer says, the classes of the others stay.
    for (const a of [...fresh.attributes]) {
      if (a.name === 'class') continue;
      if (old.getAttribute(a.name) !== a.value) old.setAttribute(a.name, a.value);
    }
    for (const d of Object.keys(old.dataset)) if (!(d in fresh.dataset) && (o && o.data || []).includes(d)) delete old.dataset[d];
    for (const c of [...old.classList]) if (own.has(c) && !fresh.classList.contains(c)) old.classList.remove(c);
    for (const c of fresh.classList) if (!old.classList.contains(c)) old.classList.add(c);
    const gone = { more: false };
    morphKids(old, fresh, keep, gone);
    if (gone.more && freshMore) {
      const btn = old.querySelector('.lex-more-btn');
      if (btn && btn !== freshMore) btn.replaceWith(freshMore);
    }
    return old;
  }
  function morphSame(a, b) {
    if (a.nodeType !== b.nodeType) return false;
    if (a.nodeType !== 1) return true;
    if (a.tagName !== b.tagName) return false;
    for (const k of ['data-uid', 'data-key', 'data-path']) if ((a.getAttribute(k) || '') !== (b.getAttribute(k) || '')) return false;
    // The first class names the part (lex-bubble, lex-stamp, lex-reactions …): another part is put in place.
    const ca = a.classList && a.classList[0];
    const cb = b.classList && b.classList[0];
    return (ca || '') === (cb || '');
  }
  function morphInto(old, fresh, keep, gone) {
    if (old.nodeType !== 1) { if (old.nodeValue !== fresh.nodeValue) old.nodeValue = fresh.nodeValue; return; }
    if (old.isEqualNode(fresh)) return;
    // A picture keeps what it loaded: the fresh one has its address only a moment later.
    if (MORPH_MEDIA.test(old.tagName)) return;
    if (MORPH_WHOLE.some((c) => old.classList.contains(c))) {
      if (old.classList.contains('lex-more')) gone.more = true;
      old.replaceWith(fresh);
      return;
    }
    for (const a of [...old.attributes]) {
      if (fresh.hasAttribute(a.name)) continue;
      if (MORPH_LATE.includes(a.name) || a.name === 'style') continue;
      old.removeAttribute(a.name);
    }
    for (const a of [...fresh.attributes]) if (old.getAttribute(a.name) !== a.value) old.setAttribute(a.name, a.value);
    morphKids(old, fresh, keep, gone);
  }
  function morphKids(old, fresh, keep, gone) {
    const foreign = (n) => n.nodeType === 1 && keep.some((k) => n.classList.contains(k));
    const want = [...fresh.childNodes].filter((n) => !foreign(n));
    let at = old.firstChild;
    const skip = () => { while (at && foreign(at)) at = at.nextSibling; };
    skip();
    for (const f of want) {
      if (at && morphSame(at, f)) {
        const next = at.nextSibling;
        morphInto(at, f, keep, gone);
        at = next;
        skip();
        continue;
      }
      // The old one of the same kind a little further (a part came before it): the parts between go.
      let ahead = at ? at.nextSibling : null;
      while (ahead && !(morphSame(ahead, f) && ahead.nodeType === 1)) ahead = ahead.nextSibling;
      if (ahead && f.nodeType === 1) {
        while (at && at !== ahead) { const next = at.nextSibling; if (!foreign(at)) at.remove(); at = next; }
        const next = ahead.nextSibling;
        morphInto(ahead, f, keep, gone);
        at = next;
        skip();
        continue;
      }
      old.insertBefore(f, at);
    }
    while (at) { const next = at.nextSibling; if (!foreign(at)) at.remove(); at = next; }
  }

  // The line of the time of a message: its own, not the one of a message quoted or nested in it.
  function stampOf(node) {
    return node && node.querySelector ? node.querySelector('.lex-stamp, .lex-sticker-stamp') : null;
  }
  function setTalkMark(node, o) {
    const line = stampOf(node);
    if (!line) return null;
    let b = line.querySelector(':scope > .lex-talk-mark');
    const room = node.querySelector('.lex-stamp-room');
    const kept = room && room.querySelector(':scope > .lex-talk-mark-room');
    if (!o) {
      if (b) b.remove();
      if (kept) kept.remove();
      return null;
    }
    if (b) tellTalkMark(b, o);
    else { b = talkMark(o); line.prepend(b); }
    if (room && !kept) room.prepend(make('span', 'lex-talk-mark-room'));
    return b;
  }

  // ── Show more (В7.82; Gennady's decision of 14.12.2026, «как в приложении Claude») ──────────────────────────────────
  // A long text stands folded by its lines, as in the app Claude (docs/spec/21-chat-canvas.md, «Длинный текст: «Show
  // more»»): a text taller than FOLD_LINES.over lines shows its first FOLD_LINES.show, the last of them fading out, and
  // the small grey word «Show more»; a press shows it whole on its place, «Show less» folds it back. A text that would hide
  // one or two lines stands whole. The text stays whole in the page — clipped, not cut — so a search of the page, a
  // selection and a copy find all of it (the complaint against ChatGPT's folds, community.openai.com 1380477).
  // The line «who is this» in the bar over a chat folds at three lines (BAR_LINES): its work is to keep the bar low.
  //   readMore(body, { lines: 'text' | 'bar', key, open, onToggle(open) }) → the element; its word is `element.lexMore.btn`
  //   body      the text, a node; its own look stays (`pre-wrap`, Markdown, links).
  //   key       the message the state belongs to (its uid): an unfolded text stays so while the page lives — every
  //             repaint of the chat draws it unfolded again. No key — the node alone keeps it.
  //   open, onToggle — the caller keeps the state itself: onToggle gets the new state and the caller draws again.
  // Only a text that may be that long (mayFold: FOLD_LINES.chars a line in the narrowest bubble) is measured — by one
  // ResizeObserver, after the layout and before the paint — and it stands clamped at FOLD_LINES.show lines from the
  // start, so a long text never stands tall for a frame. `element.lexMore.maybe` says it may fold: `bubble()` then puts
  // the word on its line of the time, at the left (the stamp stays at the right), hidden until the measure says it folds.
  // Elsewhere the word stands on a line of its own under the text, 2 below it. The press holds the top of the bubble
  // where it stands (holdTop).
  const FOLD_LINES = { show: 14, over: 17, chars: 24 };
  const BAR_LINES = 3;
  const unfolded = new Set();
  // What the last measure of a text said, by its key: a repaint of the message draws it the same at once (morph keeps the
  // old node and takes the classes of the fresh one — a fresh one that forgot the fold would unfold the old).
  const foldOver = new Map();
  // Whether the words may be taller than FOLD_LINES.over lines in the narrowest bubble: each line of the text takes at
  // least one line, and one line of the bubble per FOLD_LINES.chars code points (as `LexFold.mayFold` on the iPhone).
  function mayFold(text) {
    const s = String(text || '');
    if (s.length <= FOLD_LINES.over) return false;
    let lines = 0;
    for (const part of s.split('\n')) {
      lines += Math.max(1, Math.ceil(Array.from(part).length / FOLD_LINES.chars));
      if (lines > FOLD_LINES.over) return true;
    }
    return false;
  }
  // One ResizeObserver for every text that may fold: its call comes after the layout and before the paint.
  let foldSeen = null;
  const foldFits = new WeakMap();
  function watchFold(node, fit) {
    if (typeof ResizeObserver !== 'function') return;
    if (!foldSeen) {
      foldSeen = new ResizeObserver((list) => {
        for (const e of list) { const f = foldFits.get(e.target); if (f) f(e); }
      });
    }
    foldFits.set(node, fit);
    foldSeen.observe(node);
  }
  // The feed holds the top of what opens or folds (В7.82: «Лента держит верх пузыря и не прыгает»): its scroller moves by
  // as much as the top moved.
  function holdTop(node, change) {
    holdNode((node.closest && node.closest('.lex-bubble, .lex-call-card, .lex-order, .lex-brief')) || node, change, 'fold');
  }
  // `box` stands where it stood while `change` runs (synchronous: every height is measured in it, not a frame later). A text
  // made low for a moment lets the browser cut the scroll of the feed; here the place is put back in the same task.
  // o.follows — a reader at the end of the lane stays there by the lane's own rule and goes on following new messages (a held
  // node takes the follow away when the feed gets shorter by it: right for a list folded under its chip, wrong for Edit).
  function holdNode(box, change, why, o) {
    let scroller = box.parentElement;
    while (scroller && scroller !== document.body) {
      const oy = getComputedStyle(scroller).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && scroller.scrollHeight > scroller.clientHeight) break;
      scroller = scroller.parentElement;
    }
    // The lane of a chat has an owner of its scroll (webchat/wc-lane.js): it holds the node.
    if (global.WcLane && global.WcLane.owns(scroller)) { global.WcLane.change(why, change, o && o.follows && global.WcLane.following ? null : { node: box }); return; }
    const before = box.getBoundingClientRect().top;
    change();
    if (!box.isConnected) return;
    if (!scroller || scroller === document.body) scroller = document.scrollingElement;
    if (!scroller) return;
    const moved = box.getBoundingClientRect().top - before;
    if (Math.abs(moved) > 0.5) scroller.scrollTop += moved;
  }
  // The word of a fold: «Show more», «Show less» — small and grey, 13/18 600 in `--fg-muted` (on the blue of what went
  // out — the colour of its stamp); no ground, no frame; its zone is 44, unseen.
  function moreWord(label) {
    const btn = make('button', 'lex-more-btn', label || 'Show more');
    btn.type = 'button';
    // A press on the word is not a press on what holds it (the line «who is this» opens the card).
    btn.addEventListener('pointerdown', (e) => e.stopPropagation());
    return btn;
  }
  function readMore(body, o) {
    o = o || {};
    const bar = o.lines === 'bar';
    const root = make('div', `lex-more${bar ? ' is-bar' : ''}`);
    const box = make('div', 'lex-more-text');
    box.appendChild(body);
    root.appendChild(box);
    const key = o.key != null && o.key !== '' ? String(o.key) : null;
    let open = o.open != null ? !!o.open : !!(key && unfolded.has(key));
    const btn = moreWord('Show more');
    const row = make('div', 'lex-more-row');
    row.appendChild(btn);
    const may = !bar && mayFold(body.textContent);
    const more = { btn, over: false, maybe: may };
    root.lexMore = more;
    let measured = false;
    const known = may && key ? foldOver.get(key) : undefined;
    if (known !== undefined) { more.over = known; measured = true; more.known = true; }
    const paint = () => {
      root.classList.toggle('is-folded', more.over && !open);
      root.classList.toggle('is-open', more.over && open);
      // Clamped from the start, until the measure says the text is short.
      root.classList.toggle('is-clamped', may && (more.over || !measured));
      btn.textContent = open ? 'Show less' : 'Show more';
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      btn.hidden = !more.over;
      if (btn.parentNode === row || !btn.parentNode) {
        if (more.over && !row.parentNode) root.appendChild(row);
        if (!more.over) row.remove();
      }
    };
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      holdTop(root, () => {
        open = !open;
        if (key) { if (open) unfolded.add(key); else unfolded.delete(key); }
        if (o.onToggle) o.onToggle(open); else paint();
      });
    });
    paint();
    if (bar) {
      // Three lines are measured, not guessed: the words are clamped, and they are longer when they do not fit. Fitted
      // again when the width changes; without ResizeObserver (a page with no layout) nothing is folded.
      const fit = () => {
        if (!root.isConnected || !root.getClientRects().length) return;
        root.classList.add('is-folded');
        more.over = body.scrollHeight > body.clientHeight + 1;
        paint();
      };
      let width = -1;
      if (typeof ResizeObserver === 'function') {
        new ResizeObserver((list) => {
          const w = Math.round(list[list.length - 1].contentRect.width);
          if (w === width) return;
          width = w;
          fit();
        }).observe(root);
      }
    } else if (may) {
      // Taller than FOLD_LINES.over lines of its own line height: folded. Read after the layout (the observer), so the
      // read costs no layout of its own; measured again when the width or the words change.
      watchFold(root, () => {
        if (!root.isConnected || !root.getClientRects().length) return;
        const cs = getComputedStyle(body);
        const lh = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 16) * 1.3;
        const over = body.scrollHeight > lh * FOLD_LINES.over + 1;
        if (key) foldOver.set(key, over);
        if (measured && over === more.over) return;
        measured = true;
        more.over = over;
        more.known = true;
        paint();
        if (more.onFit) more.onFit(over);
      });
    }
    return root;
  }

  // ── A call in a chat (В7.42; its own card since 27.11.2026) ────────────────
  // Gennady's decision of 27.11.2026 (the canvas «Read more», page «Созвон: дорожка и выжимка: утверждено», boards 1–4):
  // a call is not a message of the person, nor Gennady's, nor the model's — it is a card of its own over the whole lane of
  // the chat. On top, one row: the play button 44, «Call with <name>» and under it the place in its colour with the start
  // («WhatsApp · today 18:00»), at the right the length («32:14»; playing — «8:12 / 32:14» and the speed of the voice
  // messages). Under it the line of the sound over the whole width — a press or a drag moves the recording — and the short
  // summary with «Show more» always on a line of its own: it opens the detailed summary in place (under a line from edge
  // to edge), «Show less» at its end folds it; the recording plays on. No transcript anywhere. The sound is the one sound
  // of the page (`sound`, shared with the voice messages), streamed by its link. No recording (`audio` absent, every call
  // before 27.11.2026) — a quiet circle with a receiver, no line, «32 min». While the summary is written — a ring and
  // «Lex is writing the summary…»; failed — «Lex could not write the summary.» in grey; both without the word.
  // A missed call and a call without a recording are a plate (notice, В7.3, callNode in lex-profi.js).
  // o: { key, channel, at, seconds, name, full, state: writing | done | failed | none, short, sections: [{title,
  //      items | text}], audio: { kind: 'audio', path, mime, bytes, duration } | null, io }
  function chevronIcon(d, size) {
    const n = svg('0 0 24 24', size);
    n.setAttribute('class', 'lex-call-chevron');
    n.appendChild(shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round',
      'stroke-linejoin': 'round' }));
    return n;
  }
  // «42 min», «1 h 35 min»; a call shorter than a minute is «1 min».
  function callLength(sec) {
    const m = Math.max(1, Math.round((Number(sec) || 0) / 60));
    return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
  }
  // «32:14», from an hour «1:05:12» (as `LexCallView` on the iPhone).
  function clockText(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    return h ? `${h}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`;
  }
  // The start of a call under its name: «today 18:00», «yesterday 18:00», «26 Nov 18:00», another year «26 Nov 2025 18:00».
  const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function callWhen(at, now) {
    const d = toDate(at);
    if (!d) return '';
    const today = now ? new Date(now) : new Date();
    const y = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    const day = dayKey(d) === dayKey(today) ? 'today' : dayKey(d) === dayKey(y) ? 'yesterday'
      : `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}${d.getFullYear() === today.getFullYear() ? '' : ` ${d.getFullYear()}`}`;
    return `${day} ${timeOf(d)}`;
  }
  const PHONE_D = 'M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z';
  function call(o) {
    const audio = o.audio && typeof o.audio === 'object' && typeof o.audio.path === 'string' && o.audio.path ? o.audio : null;
    const f = audio ? Object.assign({}, audio, { duration: Number(audio.duration) > 0 ? Number(audio.duration) : Number(o.seconds) || 0 }) : null;
    const name = String(o.name || '').trim();
    const root = make('section', `lex-call-card${f ? ' has-audio' : ''}`);
    root.setAttribute('aria-label', `Call with ${String(o.full || name || 'the client').trim()}`);
    const head = make('div', 'lex-call-head');
    let btn = null;
    if (f) {
      btn = make('button', 'lex-call-play');
      btn.type = 'button';
    } else {
      btn = make('span', 'lex-call-quiet');
      btn.setAttribute('aria-hidden', 'true');
      const icon = svg('0 0 24 24', 18);
      icon.appendChild(shape('path', { d: PHONE_D, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      btn.appendChild(icon);
    }
    const who = make('div', 'lex-call-who');
    who.appendChild(make('div', 'lex-call-name', name ? `Call with ${name}` : 'Call'));
    const sub = make('div', 'lex-call-sub');
    if (o.channel && CHANNELS[o.channel]) sub.appendChild(channelName(o.channel));
    else sub.appendChild(make('span', 'lex-channel-name is-plain', 'Call'));
    const when = callWhen(o.at);
    if (when) sub.appendChild(document.createTextNode(` · ${when}`));
    who.appendChild(sub);
    const len = make('span', 'lex-call-len', f ? clockText(f.duration) : callLength(o.seconds));
    head.append(btn, who, len);
    root.appendChild(head);
    if (f) {
      const speed = speedButton();
      head.appendChild(speed);
      const track = make('div', 'lex-call-track');
      track.setAttribute('role', 'slider');
      track.setAttribute('aria-label', 'Position in the call');
      track.tabIndex = 0;
      const line = make('div', 'lex-call-line');
      const fill = make('div', 'lex-call-fill');
      const knob = make('span', 'lex-call-knob');
      line.append(fill, knob);
      track.appendChild(line);
      root.appendChild(track);
      let shown = null;
      const paint = () => {
        const s = sound.state(f);
        const on = s.playing;
        const busy = s.loading || s.waiting;
        const look = busy ? 'busy' : on ? 'pause' : 'play';
        if (shown !== look) {
          shown = look;
          btn.replaceChildren(busy ? make('span', 'lex-busy-ring is-inline') : playIcon(on ? PAUSE : PLAY, 18));
          btn.setAttribute('aria-label', on ? 'Pause' : 'Play the call');
        }
        // The time, the knob and the speed stand while this recording is the sound of the page, paused too.
        const live = s.mine || s.time > 0;
        const total = s.total || f.duration;
        root.classList.toggle('is-playing', on);
        root.classList.toggle('is-live', live);
        root.classList.toggle('is-failed', s.failed);
        speed.hidden = !live;
        knob.hidden = !live;
        const share = total > 0 ? Math.min(1, s.time / total) : 0;
        fill.style.width = `${share * 100}%`;
        knob.style.left = `${share * 100}%`;
        track.setAttribute('aria-valuenow', String(Math.round(share * 100)));
        len.textContent = live ? `${clockText(s.time)} / ${clockText(total)}` : clockText(total);
      };
      paint();
      sound.watch(root, paint);
      btn.addEventListener('click', () => sound.toggle(f, o.io, { stream: true }));
      // A press or a drag along the line moves the recording; before it plays, a press starts it there.
      const at = (e) => {
        const r = line.getBoundingClientRect();
        return r.width > 0 ? (e.clientX - r.left) / r.width : 0;
      };
      let dragging = false;
      track.addEventListener('pointerdown', (e) => {
        dragging = true;
        try { track.setPointerCapture(e.pointerId); } catch (_) { /* not a pointer of this page */ }
        sound.seek(f, o.io, at(e), { stream: true });
      });
      track.addEventListener('pointermove', (e) => { if (dragging && sound.state(f).mine) sound.seek(f, o.io, at(e), { stream: true }); });
      const stop = () => { dragging = false; };
      track.addEventListener('pointerup', stop);
      track.addEventListener('pointercancel', stop);
      track.addEventListener('keydown', (e) => {
        const s = sound.state(f);
        const total = s.total || f.duration;
        if (!total || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
        e.preventDefault();
        sound.seek(f, o.io, (s.time + (e.key === 'ArrowRight' ? 15 : -15)) / total, { stream: true });
      });
    }
    if (o.state === 'writing' && !o.short) {
      const wait = make('div', 'lex-call-wait');
      const ring = make('span', 'lex-busy-ring is-inline');   // the common ring (lex-busy.css, В7.74)
      ring.setAttribute('aria-hidden', 'true');
      wait.append(ring, document.createTextNode('Lex is writing the summary…'));
      root.appendChild(wait);
      return root;
    }
    // A call from before the summaries (`none`) has no summary and no failure to tell of: the player alone.
    if (!o.short && o.state === 'none') return root;
    if (!o.short) {
      root.appendChild(make('div', 'lex-call-short is-failed', 'Lex could not write the summary.'));
      return root;
    }
    root.appendChild(linked('div', 'lex-call-short', o.short));
    // «Show more» always: it opens the detailed summary, not the rest of the words (В7.42).
    const details = make('div', 'lex-call-details');
    const sections = Array.isArray(o.sections) ? o.sections : [];
    if (sections.length) {
      details.appendChild(make('div', 'lex-call-rule'));
      for (const s of sections) {
        details.appendChild(make('div', 'lex-call-sec', String(s.title || '')));
        if (Array.isArray(s.items) && s.items.length) {
          for (const it of s.items) {
            const row = make('div', 'lex-call-item');
            const dot = make('span', 'lex-call-dot', '•');
            dot.setAttribute('aria-hidden', 'true');
            row.append(dot, linked('span', '', String(it)));
            details.appendChild(row);
          }
        } else if (s.text) {
          details.appendChild(linked('div', 'lex-call-text', String(s.text)));
        }
      }
    }
    const key = o.key ? `call:${o.key}` : null;
    let open = key && unfolded.has(key) ? true : !!o.open;
    const word = moreWord('Show more');
    const row = make('div', 'lex-call-more');
    row.appendChild(word);
    root.append(details, row);
    const paintOpen = () => {
      details.hidden = !open;
      row.classList.toggle('is-open', open);
      word.textContent = open ? 'Show less' : 'Show more';
      word.setAttribute('aria-expanded', open ? 'true' : 'false');
    };
    paintOpen();
    word.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      holdTop(root, () => {
        open = !open;
        if (key) { if (open) unfolded.add(key); else unfolded.delete(key); }
        paintOpen();
        if (typeof o.onToggle === 'function') o.onToggle(open);
      });
    });
    return root;
  }

  // ── The message of an order (В7.29) ─────────────────────────────────────────
  // One order — one message, as the Profi agent writes it in Telegram (Gennady, 14.11.2026, the
  // canvas «New orders: 3 варианта», board 2). The grey part is what the client sent, the blue part
  // what the bot answers; a band in the yellow of «look here» on top when the order waits for a
  // decision the bot is not sure of. A done order stands folded in three lines; the whole of it is the
  // button that opens it. The lane around it is `lex-bubbles` (its colours). What the parts know is
  // given to them: the buttons come made (the main and the second button of the page, В7.6–В7.7), the
  // words of the states are the caller's.
  const ORDER_ICONS = {
    tick: ['M5 12l5 5L20 7'],
    cross: ['M6 6l12 12', 'M18 6L6 18'],
    reply: ['M9 17l-5-5 5-5', 'M20 18v-2a4 4 0 0 0-4-4H4'],
    out: ['M7 17L17 7', 'M8 7h9v9'],
    down: ['M6 9l6 6 6-6'],
    up: ['M18 15l-6-6-6 6'],
  };
  function orderIcon(name, size, width) {
    const n = svg('0 0 24 24', size);
    for (const d of ORDER_ICONS[name] || []) {
      n.appendChild(shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': width || 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    }
    return n;
  }
  // The question in a circle of the band «Not sure».
  function askIcon() {
    const n = svg('0 0 24 24', 18);
    n.append(shape('circle', { cx: 12, cy: 12, r: 9, fill: 'none', stroke: 'currentColor', 'stroke-width': 2 }));
    for (const d of ['M9.6 9.2a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.4v.6', 'M12 16.8h.01']) {
      n.appendChild(shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    }
    return n;
  }
  // «<client> · <budget> · <what the reply costs>»: what is missing is left out (the cost — Gennady,
  // 18.11.2026: «Комиссия 130 ₽», «Оплата 31 ₽», «Цена отклика — в форме»).
  const orderWho = (o) => [o.client, o.budget, o.pay].map((x) => String(x || '').trim()).filter(Boolean).join(' · ');
  // What Copy of the menu of an order takes (the same o as order()): the title, «client · budget · what the reply costs»,
  // what the order is, its text and blocks, the line when it was left, the reply of the bot — an empty line between. The
  // iPhone takes the same (LexOrderMessage.copyWords).
  function orderWords(o) {
    const parts = [o.title, orderWho(o), o.facts, o.text];
    for (const sec of (Array.isArray(o.sections) ? o.sections : [])) {
      if (!sec || (Array.isArray(sec.links) && sec.links.some((l) => l && l.url))) continue;
      parts.push([sec.title, sec.text].map((x) => String(x || '').trim()).filter(Boolean).join('\n'));
    }
    parts.push(o.note, o.reply);
    return parts.map((x) => String(x || '').trim()).filter(Boolean).join('\n\n');
  }

  // order({ order, title, url, at | timeText, client, budget, pay, links, facts, text, sections, note, fold, side,
  //         reply, state, foot, ask, folded, onOpen, onFold })
  //   links   [{ text, url }] — after «client · budget» on the same line («Chat on Profi»), each a link of its own
  //   facts   one line 13 under it (what the order is: «Оплата 64 ₽ · Дистанционно · Санкт-Петербург»)
  //   sections [{ title, text, links: [{ name, url }] }] — the blocks of the order as Profi shows them: a title 13/600
  //           and its text (or its files, each name a link), after `text`
  //   note    the last line 12 (when the order was left, its reviews: the server's words)
  //   fold    a key: the text and the blocks fold at their lines (Show more, В7.82) under this key
  //   side    'in' — the first message of the client in an order chat (25.11.2026): as wide as a bubble of the
  //           other person, not the whole lane
  //   pay     what the reply costs, after the client and the budget
  //   state   { text, icon: 'tick' | 'cross' | 'reply' | null, danger } — on the right above the reply
  //           (no word «Reply» — Gennady, 18.11.2026): the price before the reply leaves, how it ended after
  //   foot    the row of buttons, made by the caller
  //   ask     { title, text } — the band on top
  //   folded  true — the three lines; onOpen() — a press on them; onFold() — the chevron up of a
  //           done order shown whole (none — no chevron)
  // A link inside the grey part of an order: «Chat on Profi», a file of the order — opens in a new tab.
  function orderLink(text, url) {
    const a = make('a', 'lex-order-link', text || '');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }
  function order(o) {
    const time = o.timeText != null ? o.timeText : timeOf(o.at);
    const who = orderWho(o);
    const st = o.state || {};
    if (o.folded) {
      const b = make('button', 'lex-order is-folded');
      b.type = 'button';
      b.setAttribute('aria-expanded', 'false');
      b.setAttribute('aria-label', `${[o.title, o.client].filter(Boolean).join(', ')}. ${st.text || ''} Show the order`.replace(/\s+/g, ' ').trim());
      if (o.order != null) b.dataset.order = o.order;
      const head = make('span', 'lex-order-head');
      head.append(make('span', 'lex-order-title', o.title || ''), make('span', 'lex-order-time', time));
      b.appendChild(head);
      if (who) b.appendChild(make('span', 'lex-order-who', who));
      const end = make('span', 'lex-order-end');
      if (st.icon) end.appendChild(orderIcon(st.icon, 14, 2.4));
      end.append(make('span', '', st.text || ''), orderIcon('down', 16));
      b.appendChild(end);
      if (o.onOpen) b.addEventListener('click', o.onOpen);
      return b;
    }
    const root = make('article', `lex-order${o.side === 'in' ? ' is-in' : ''}`);
    if (o.order != null) root.dataset.order = o.order;
    if (o.ask) {
      const band = make('div', 'lex-order-ask');
      band.setAttribute('role', 'note');
      const words = make('div', '');
      words.append(make('div', 'lex-order-ask-title', o.ask.title || ''), linked('div', 'lex-order-ask-text', o.ask.text));
      band.append(askIcon(), words);
      root.appendChild(band);
    }
    const inPart = make('div', 'lex-order-in');
    const head = make('div', 'lex-order-head');
    let title;
    if (o.url) {
      title = make('a', 'lex-order-title', o.title || '');
      title.href = o.url;
      title.target = '_blank';
      title.rel = 'noopener noreferrer';
      title.setAttribute('aria-label', `${o.title || 'The order'}. Open the order on Profi`);
      title.appendChild(orderIcon('out', 14, 2.4));
    } else {
      title = make('span', 'lex-order-title', o.title || '');
    }
    head.append(title, make('span', 'lex-order-time', time));
    if (o.onFold) {
      const fold = make('button', 'lex-order-fold');
      fold.type = 'button';
      fold.setAttribute('aria-expanded', 'true');
      fold.setAttribute('aria-label', 'Fold the order');
      fold.title = 'Fold the order';
      fold.appendChild(orderIcon('up', 16));
      fold.addEventListener('click', o.onFold);
      head.appendChild(fold);
    }
    inPart.appendChild(head);
    const links = (Array.isArray(o.links) ? o.links : []).filter((l) => l && l.url);
    if (who || links.length) {
      const line = make('div', 'lex-order-who', who);
      for (const l of links) {
        if (line.childNodes.length) line.appendChild(document.createTextNode(' · '));
        line.appendChild(orderLink(l.text, l.url));
      }
      inPart.appendChild(line);
    }
    if (o.facts) inPart.appendChild(linked('div', 'lex-order-facts', o.facts));
    // The decision of the agent on an order that fits (29.11.2026, the board of the cards of the base): «Fits» and the
    // reason in one line, as the band «Не уверен…» tells the reason of a doubt.
    const fit = o.fit && String(o.fit.text || '').trim();
    if (fit) {
      const line = make('div', 'lex-order-fit');
      line.append(make('span', 'lex-order-fit-pill', 'Fits'), make('span', 'lex-order-fit-why', fit));
      inPart.appendChild(line);
    }
    const fold = o.fold != null && o.fold !== '' ? String(o.fold) : null;
    const folded = (node, i) => (fold ? readMore(node, { key: `${fold}:${i}` }) : node);
    if (o.text) inPart.appendChild(folded(linked('div', 'lex-order-text', o.text), 'text'));
    (Array.isArray(o.sections) ? o.sections : []).forEach((sec, i) => {
      if (!sec) return;
      if (sec.title) inPart.appendChild(make('div', 'lex-order-sec', String(sec.title)));
      const files = (Array.isArray(sec.links) ? sec.links : []).filter((l) => l && l.url);
      if (files.length) {
        const box = make('div', 'lex-order-files');
        for (const l of files) box.appendChild(orderLink(String(l.name || 'File'), l.url));
        inPart.appendChild(box);
      } else if (sec.text) {
        inPart.appendChild(folded(linked('div', 'lex-order-text is-sec', String(sec.text)), i));
      }
    });
    if (o.note) inPart.appendChild(linked('div', 'lex-order-note', o.note));
    root.appendChild(inPart);
    if (o.reply || o.foot) {
      const out = make('div', 'lex-order-out');
      if (st.text || st.icon) {
        const meta = make('div', 'lex-order-meta');
        const state = make('span', `lex-order-meta-state${st.danger ? ' is-danger' : ''}`);
        if (st.icon) state.appendChild(orderIcon(st.icon, 14, 2.4));
        state.appendChild(make('span', '', st.text || ''));
        meta.appendChild(state);
        out.appendChild(meta);
      }
      if (o.reply) out.appendChild(linked('div', 'lex-order-reply', o.reply));
      if (o.foot) out.appendChild(o.foot);
      root.appendChild(out);
    }
    return root;
  }

  // Cancel with the countdown on it (В7.29): «Cancel» on the left, the seconds on the right, under
  // them a ground of --danger that melts from the right as the time goes. button — a button of the
  // caller (the second button with the words in --danger); set(left, share) — the seconds left and
  // the share of the time left, 0…1.
  function countdown(button) {
    // A button that counts down already (an order drawn again in place, LexMessage.morph): its parts are taken as they are.
    const had = button.classList.contains('lex-order-countdown') ? button.querySelector(':scope > .lex-order-countdown-fill') : null;
    let fill = had;
    let word = had ? had.nextElementSibling : null;
    let left = had ? button.querySelector(':scope > .lex-order-countdown-left') : null;
    if (!fill || !word || !left) {
      button.classList.add('lex-order-countdown');
      fill = make('span', 'lex-order-countdown-fill');
      fill.setAttribute('aria-hidden', 'true');
      word = make('span', '', button.textContent || 'Cancel');
      left = make('span', 'lex-order-countdown-left', '');
      left.setAttribute('aria-hidden', 'true');
      button.replaceChildren(fill, word, left);
    }
    const set = (secs, share) => {
      const s = Math.max(0, Math.ceil(secs));
      left.textContent = `${s} s`;
      fill.style.width = `${Math.round(Math.max(0, Math.min(1, share)) * 1000) / 10}%`;
      button.setAttribute('aria-label', `${word.textContent}. The reply leaves in ${s} s`);
    };
    return { set };
  }

  // The photo or the letter of a person (В7.12, 2026-11-16): the photo the server keeps of the person
  // (taken in Telegram, WhatsApp, Max or on Profi.ru; the database chooses one) in a circle; until it
  // came, and when there is none, the first letter of the name on one of seven colours — the same name
  // always gets the same colour. One part everywhere: the line of a chat 48, the bar over a chat 40,
  // a line of the message of «Кто это» 36, the card of a person 96, a row of the menu «Add block» 28. The photo is a stored file (chat-files/…), fetched by the page's io as the
  // files of a message are; a photo once fetched stands at once in every new copy of the part, so a
  // list painted anew does not blink through the letters.
  const AVATAR_COLORS = ['#A85F2C', '#2F7D6D', '#3F6CB3', '#8A4FA8', '#A8433F', '#4F8A3A', '#9A7A22'];
  const AVATAR_SIZES = [24, 28, 36, 40, 48, 96];
  const avatarUrls = new Map();   // path of a photo → its object URL, once fetched
  function avatarSize(n, size) {
    const s = Number(size) || 40;
    if (s !== 40 && AVATAR_SIZES.includes(s)) n.classList.add(`is-${s}`);
  }
  // Which of the seven a name gets: one hash for the letter and for the name of a group (nameTint).
  function avatarIndex(name) {
    let h = 0;
    for (const ch of String(name || '').trim()) h = (h * 31 + ch.codePointAt(0)) >>> 0;
    return h % AVATAR_COLORS.length;
  }
  // A member of a group the messenger gave no name of: the base writes a Russian word in its place, the screen is English.
  const memberName = (name) => { const s = String(name || '').trim(); return /^участник( группы)?$/i.test(s) ? 'Member' : s; };
  // The colour of the name of who wrote in a group (В7.1): the letter's colour in the light theme, a light tint of it
  // in the dark (--lex-dark-name-<index>, lex-palette.css), so it reads on a dark bubble. Put on a node as two custom
  // properties: { base, dark } — the rule chooses (.lex-bubble-author, lex-message.css).
  function nameTint(name) {
    const i = avatarIndex(name);
    return { index: i, base: AVATAR_COLORS[i], dark: `var(--lex-dark-name-${i})` };
  }
  // The name of who wrote over his message in a group (В7.1): 15/600 in the colour of his letter (nameTint).
  function authorName(name) {
    const n = make('div', 'lex-bubble-label lex-bubble-author', String(name || '').trim());
    const t = nameTint(name);
    n.style.setProperty('--lex-author', t.base);
    n.style.setProperty('--lex-author-dark', t.dark);
    return n;
  }
  function avatar(name, o) {
    // The photo is fetched with the person's own pass; a caller with no io of its own has the page's (LexFileAttach.webIo).
    const opt = { ...o };
    if (!opt.io && global.LexFileAttach) opt.io = global.LexFileAttach.webIo;
    const s = String(name || '').trim();
    const n = make('span', 'lex-avatar', s ? [...s][0].toUpperCase() : '?');
    // quiet — the letter in grey on the raised ground (the line of a chat, В7.34: a list of coloured circles shouts); elsewhere —
    // on the colour of the name
    if (opt.quiet) n.classList.add('is-quiet'); else n.style.background = AVATAR_COLORS[avatarIndex(s)];
    n.setAttribute('aria-hidden', 'true');
    avatarSize(n, opt.size);
    const path = typeof opt.photo === 'string' && opt.photo.indexOf('chat-files/') === 0 ? opt.photo : '';
    if (!path || !opt.io || typeof opt.io.blob !== 'function') return n;
    n.dataset.photo = path;
    const img = document.createElement('img');
    img.alt = '';
    img.decoding = 'async';
    img.addEventListener('load', () => n.classList.add('has-photo'));
    img.addEventListener('error', () => { n.classList.remove('has-photo'); img.remove(); });
    n.appendChild(img);
    const known = avatarUrls.get(path);
    if (known) {
      img.src = known;
      n.classList.add('has-photo');
      return n;
    }
    Promise.resolve(opt.io.blob(path)).then((url) => {
      if (!url) { img.remove(); return; }
      avatarUrls.set(path, url);
      img.src = url;
    }, () => img.remove());
    return n;
  }
  // A channel in place of a person (the line of New orders): the mark of the channel 28 on a round
  // ground --bg-hover, the same circle as a person's.
  function avatarMark(id, size) {
    const n = make('span', 'lex-avatar is-mark');
    n.setAttribute('aria-hidden', 'true');
    avatarSize(n, size);
    const m = channel(id);
    if (m) n.appendChild(m);
    return n;
  }

  // The Lex mark in place of a person (the line of the bot's service chat): the mark 26 high on the round
  // ground --bg-hover, as the mark of a channel is. The letter L stands in if the mark's file is not loaded.
  function avatarBrand(size) {
    const n = make('span', 'lex-avatar is-mark is-brand');
    n.setAttribute('aria-hidden', 'true');
    avatarSize(n, size);
    if (global.LexBrandMark && typeof global.LexBrandMark.svgMarkup === 'function') {
      n.insertAdjacentHTML('beforeend', global.LexBrandMark.svgMarkup(26));
    } else {
      n.textContent = 'L';
    }
    return n;
  }

  // ── Buttons (В7.6, В7.7) ─────────────────────────────────────────────────────
  // The chip (Gennady 08.12.2026, lex-message.css «Buttons — the chip»): the main — the frame and the words of
  // --attention, one in a row; the second — the frame of the message box, the words --fg; `danger` — --danger. 32 high
  // in a zone of 44, radius 8, 14/500. `left` — the words at the left and
  // the height growing with them: a variant of a question. `note` — a second line 12/400 under the
  // words. `quiet` — the quiet word at the end of a row (13/600 --fg-muted, no ground, 44
  // high): «Отменить» of the card of a message to a person (В7.51).
  function button(o) {
    const b = make('button', `lex-btn${o.main ? ' is-main' : ''}${o.danger ? ' is-danger' : ''}${o.quiet ? ' is-quiet' : ''}${o.left ? ' is-left' : ''}${o.icon || o.trail ? ' has-icon' : ''}`);
    b.type = 'button';
    // `icon` — a mark 16 before the words, through 8: the arrow of a reply on «Reply» (В7.37); `trail` — a
    // mark after the words (a chevron).
    if (o.icon) b.appendChild(o.icon);
    b.appendChild(make('span', 'lex-btn-words', o.label || ''));
    if (o.note) b.appendChild(make('span', 'lex-btn-note', o.note));
    if (o.trail) b.appendChild(o.trail);
    return b;
  }

  // ── Stop of a development task (В7.77, 2026-11-23) ───────────────────────────
  // A row mac:<N> of a chat of Lex is the work of Claude Code on a task from this chat — in the cloud or on the Mac
  // (supabase/migrations/dev_tasks.sql). While it runs (state «streaming») it has Stop under its words, on every
  // surface; the press asks the database (lex_dev_stop), and the cloud or the Mac stops before its next step.
  function devTaskOf(uid, state) {
    const m = /^mac:(\d+)$/.exec(String(uid || ''));
    return m && state === 'streaming' ? Number(m[1]) : null;
  }
  // Is a development task of these turns still running? A chat whose copy on the device equals the server's read stays
  // as the copy drew it — and a copy draws no Stop; such a chat is drawn again from the read (wc-app.js
  // openConversation; 24.11.2026: the second opening of a chat on the same device showed its running task without Stop).
  function devTaskRunning(turns) {
    return (Array.isArray(turns) ? turns : []).some((t) => !!t && devTaskOf(t.uid, t.state) !== null);
  }
  function taskStop(o) {
    const wrap = make('div', 'lex-task-stop');
    const mark = svg('0 0 24 24', 16);
    mark.appendChild(shape('path', { d: 'M7 7h10v10H7z', fill: 'currentColor' }));   // the square of Stop, as in the field
    const b = button({ label: 'Stop', icon: mark });
    b.classList.add('lex-task-stop-btn');
    b.setAttribute('aria-label', 'Stop the task');
    b.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (b.disabled) return;
      b.disabled = true;
      b.classList.add('is-busy');
      why.hidden = true;
      Promise.resolve().then(() => o.onStop()).then(() => { wrap.hidden = true; }, (err) => {
        b.disabled = false;
        b.classList.remove('is-busy');
        // The refusal in words under the button, the words of every Stop (LexStop.refusal, lex-stop.js; a place
        // that does not load it — the extension — says the same without the server's JSON taken apart).
        why.textContent = global.LexStop ? global.LexStop.refusal(err) : 'Not stopped. ' + ((err && err.message) || 'Try again.');
        why.hidden = false;
      });
    });
    const why = make('div', 'lex-task-stop-why');
    why.hidden = true;
    wrap.append(b, why);
    return wrap;
  }

  // ── «Who is this» under the bar of a chat (В7.52, 2026-11-20) ────────────────
  // One or two phrases about the person the chat is with — his post, his company, what he does, where he came
  // from. The database of Lex writes them (the cards of people kept up to date after a message and a call); the
  // part shows them as they came: 13 `--fg-muted`, three lines, then «… Show more» (В7.82). It stands under the bar
  // of the chat on a line of its own, as wide as the thread, and does not scroll with it; no words — no line (the
  // caller draws nothing: null). `onOpen` — a press opens the card of the person (an order chat, В7.41): the line
  // is then a button with a zone of 44. The card shows the same words whole as its first block (lex-person.js).
  function brief(text, o) {
    const words = String(text == null ? '' : text).trim();
    if (!words) return null;
    const open = o && o.onOpen;
    // The words fold at three lines with «Show more» under them (В7.82, 25.11.2026): a press on the word shows them
    // whole in the bar, anywhere else on the line — the card. The line is a press face then, not a <button>: the word
    // inside it is a button of its own.
    const n = open ? pressFace('div', 'lex-brief') : make('div', 'lex-brief');
    if (open) {
      n.setAttribute('aria-label', words + '. Open the card of the person');
      n.addEventListener('click', open);
    }
    n.title = words;
    n.appendChild(readMore(make('div', 'lex-brief-words', words), { lines: 'bar', key: `brief:${words}` }));
    return n;
  }

  // ── A message that was not sent (В7.47, 2026-11-16) ─────────────────────────
  // The person sent a word to Lex and Lex did not take it: no connection, not enough money, the server
  // busy, the model refused before its first word. As in ChatGPT and Telegram the message stays in the
  // chat as the person's own bubble; this note stands under it, at its right edge:
  //   - a line 13: the alert mark 14 and «Not sent» 600 in the red of errors, then «· <the reason>» in
  //     grey. With the numbers of a refusal for money the reason says what is needed and what there is
  //     (the words of lex-billing-gate.js); without them it is the caller's phrase;
  //   - 6 under it the buttons of their own width, 6 apart, at the right: «Top up» — the main button,
  //     only when the reason is money; «Retry» — the main button, the second one by «Top up»; «⋯» with
  //     «Edit» (the text back into the message box) and «Delete» (red, asks first).
  // While a retry is on its way the line says «Sending…» in grey, a ring turns on Retry, every button
  // is off (0.5). The caller puts the class `lex-unsent` on the person's row: the note goes under the
  // bubble, not beside it; the bubble keeps its look — the person's words stay as they were written.
  //   unsent({ note, money, gateRaw, sending, retryHold, onRetry, onTopUp, onEdit, copy, onDelete }) → the element;
  //   el.update(o) redraws it in place (the options not given stay as they were). One part for every
  //   chat (17.11.2026): a word to Lex in the main chat, a text to a person in a chat of a folder (Retry)
  //   and in an order chat (retryHold: «Hold to retry»). No onEdit — no «Edit» in «⋯»; no onRetry — no
  //   Retry; copy() → its words: «Copy» in «⋯» between Edit and Delete.
  const ALERT_D = ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 7.5v5', 'M12 16.5v.01'];
  function unsentWhy(o) {
    const gate = global.LexBillingGate;
    if (o.money && o.gateRaw && gate && typeof gate.message === 'function') {
      const words = gate.message(o.gateRaw);
      // No numbers in the refusal: the gate says only «Please top up», the caller's phrase says more.
      if (words && words !== gate.message(null)) return words;
    }
    return o.note || '';
  }
  function unsent(opts) {
    const root = make('div', 'lex-unsent-note');
    root.setAttribute('role', 'group');
    root.setAttribute('aria-label', 'Not sent');
    let o = Object.assign({}, opts);
    const run = (name) => () => { if (!o.sending && typeof o[name] === 'function') o[name](); };
    const ask = async () => {
      if (o.sending || typeof o.onDelete !== 'function') return;
      const ui = global.WcUI;
      if (ui && typeof ui.confirm === 'function') {
        const yes = await ui.confirm('Delete this message?', 'It was not sent. Its words will be gone from the chat.',
          { okText: 'Delete', danger: true });
        if (!yes) return;
      }
      o.onDelete();
    };
    const paint = () => {
      const line = make('div', `lex-unsent-line${o.sending ? ' is-sending' : ''}`);
      line.setAttribute('role', 'status');
      if (o.sending) line.textContent = 'Sending…';
      else {
        const mark = strokes(ALERT_D, 14);
        mark.setAttribute('class', 'lex-unsent-mark');
        mark.setAttribute('aria-hidden', 'true');
        line.append(mark, make('span', 'lex-unsent-word', 'Not sent'));
        const why = unsentWhy(o);
        if (why) line.append(make('span', 'lex-unsent-why', ` · ${why}`));
      }
      const acts = make('div', 'lex-unsent-acts');
      if (o.money) {
        const top = button({ label: 'Top up', main: true });
        top.disabled = !!o.sending;
        top.addEventListener('click', run('onTopUp'));
        acts.appendChild(top);
      }
      // retryHold — a text to a person in an order chat: there a tap sends nothing to the client (В7.23),
      // so «Hold to retry» goes by a hold only, as «Hold to send» does.
      const retry = button({ label: o.retryHold ? 'Hold to retry' : 'Retry', main: !o.money });
      retry.disabled = !!o.sending;
      if (o.sending) retry.classList.add('is-busy');
      const fire = () => {
        if (o.sending || typeof o.onRetry !== 'function') return;
        // A retry is a sending, as by the arrow of the field.
        if (global.WcHaptics) global.WcHaptics[o.retryHold ? 'press' : 'tap']();
        o.onRetry();
      };
      if (o.retryHold && global.LexLongPress) {
        global.LexLongPress.attach(retry, fire, { when: () => !retry.disabled });
        retry.addEventListener('click', (e) => { e.preventDefault(); });
      } else {
        retry.addEventListener('click', fire);
      }
      // No onRetry — no Retry: the place it went to did not say a second sending is safe.
      if (typeof o.onRetry === 'function') acts.appendChild(retry);
      const more = moreMenu(() => (o.sending ? [] : [
        ...(typeof o.onEdit === 'function' ? [{ label: 'Edit', icon: 'pencil', run: run('onEdit') }] : []),
        // Copy (29.11.2026): the words of the message that did not go, as the menu of any message copies them.
        ...(typeof o.copy === 'function' ? [{ label: 'Copy', icon: messageIcon('copy', 16), confirm: 'Copied', run: () => copyText(String(o.copy() || '')) }] : []),
        { label: 'Delete', icon: 'trash', danger: true, run: ask },
      ]));
      more.more.disabled = !!o.sending;
      acts.appendChild(more.more);
      // Painted again (Retry pressed, «Sending…»): in place — its buttons read `o` when pressed (03.12.2026).
      if (!root.childElementCount) { root.replaceChildren(line, acts); return; }
      const fresh = make('div');
      fresh.append(line, acts);
      morphKids(root, fresh, MORPH_KEEP, { more: false });
    };
    root.update = (next) => { o = Object.assign({}, o, next); paint(); };
    paint();
    return root;
  }

  // ── A question of the database (В7.24) ──────────────────────────────────────
  // One message: the bubble of the other side across the whole lane, the question's words, its
  // variants under them — the one the database put first is the main button (no line under it: not an
  // advice of a model, 17.12.2026), the others are second buttons; the variant «Пропустить» is a quiet button at the left
  // of the bottom line, the time at its right. Answered or withdrawn — one line of the question, under
  // it what was answered; a press unfolds it in place.
  const CHECK_D = ['M5 12l5 5L20 7'];
  const DOWN_D = ['M6 9l6 6 6-6'];
  const UP_D = ['M6 15l6-6 6 6'];
  const REPLY_D = ['M9 14L4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'];
  const CLOSE_D = ['M6 6l12 12', 'M18 6L6 18'];

  function pendingNote(pending) {
    if (!pending) return null;
    const n = make('div', `lex-q-note${pending.error ? ' is-error' : ''}`,
      pending.error ? `Not recorded: ${pending.error}` : pending.sent ? 'Sent to Extended Mind. Waiting for it to record…' : 'Sending…');
    return n;
  }

  // The variants of a waiting question: a column of buttons; the quiet «Пропустить» goes apart.
  function choices(v, pending, onChoice) {
    const box = make('div', 'lex-q-choices');
    let quiet = null;
    const busy = !!(pending && !pending.error);
    (v.choices || []).forEach((c, i) => {
      if (c.quiet) { quiet = { c, i }; return; }
      // the base's first variant is the main button with no line under it: it is not an advice of a model (17.12.2026)
      const b = button({ label: c.label, main: !!c.suggested, left: true });
      if (busy && pending.choice === i) b.classList.add('is-busy');
      b.disabled = busy;
      b.addEventListener('click', () => onChoice && onChoice(i));
      box.appendChild(b);
    });
    return { box, quiet, busy };
  }

  function questionFoot(at, quiet, busy, pending, onChoice) {
    const foot = make('div', `lex-q-foot${quiet ? ' has-quiet' : ''}`);
    if (quiet) {
      const q = make('button', 'lex-q-quiet', quiet.c.label);
      q.type = 'button';
      if (busy && pending.choice === quiet.i) q.classList.add('is-busy');
      q.disabled = busy;
      q.addEventListener('click', () => onChoice && onChoice(quiet.i));
      foot.appendChild(q);
    }
    foot.appendChild(make('span', 'lex-q-time', timeOf(at)));
    return foot;
  }

  function question(v, o) {
    o = o || {};
    if (!v || v.state !== 'open') return doneQuestion(v || {}, o);
    const root = make('div', 'lex-q is-open');
    const text = global.LexMessage.body(make('div', 'lex-q-text'), v.text || '', { format: 'plain' });
    root.appendChild(text);
    const { box, quiet, busy } = choices(v, o.pending, o.onChoice);
    if (box.childElementCount) root.appendChild(box);
    const note = pendingNote(o.pending);
    if (note) root.appendChild(note);
    root.appendChild(questionFoot(o.at, quiet, busy, o.pending, o.onChoice));
    if (quiet) root.classList.add('has-quiet');
    return root;
  }

  // «Answered: <the answer in the words of its variant>», «Withdrawn: <why>».
  function doneLine(v) {
    if (v.state === 'withdrawn') return v.reason ? `Withdrawn: ${v.reason}` : 'Withdrawn';
    const c = (v.choices || []).find((x) => v.answer && String(x.answer).toLowerCase() === String(v.answer).toLowerCase());
    const said = c ? c.label : v.answer;
    return said ? `Answered: ${said}` : 'Answered';
  }

  function doneQuestion(v, o) {
    const open = !!o.open;
    const root = open ? make('div', `lex-q is-done is-unfolded`) : pressFace('div', 'lex-q is-done');
    if (!open) {
      root.setAttribute('aria-expanded', 'false');
      root.setAttribute('aria-label', `${v.state === 'withdrawn' ? 'Withdrawn' : 'Answered'} question. Show it`);
    }
    const head = make('span', 'lex-q-head');
    head.append(open ? linked('span', 'lex-q-text', v.text) : make('span', 'lex-q-line', v.text || ''), make('span', 'lex-q-time', timeOf(o.at)));
    const state = make(open ? 'button' : 'span', 'lex-q-state');
    if (open) {
      state.type = 'button';
      state.setAttribute('aria-expanded', 'true');
    }
    state.append(strokes(CHECK_D, 14), make('span', 'lex-q-state-words', doneLine(v)), strokes(open ? UP_D : DOWN_D, 16));
    root.append(head, state);
    (open ? state : root).addEventListener('click', () => o.onToggle && o.onToggle());
    return root;
  }

  // ── The message of the agent «Кто это» (В7.50, В7.54) ──────────────────────────────────────────────────
  // Gennady's decision of 19.11.2026: the messages of a person the database does not know stand in his chat at once,
  // and the agent «Кто это» writes in that chat as Lex. Gennady's decision of 21.11.2026: no buttons under it — he tells
  // the agent in words; the message shows the whole situation — who writes, whom the agent takes him for (with a link),
  // what the agent waits for — and is an ordinary message of the other side, as in Telegram (boards WhoisW1, WhoisW2).
  //
  // whois({ message: true, …}) — the message of the agent in a chat of a person, a group, an order, a new person: the
  // bubble of the other side (`--lex-bubble-in`, 18 18 18 6, inside 8 12 6, 86 % of the lane), from top to bottom:
  //   the mark — the sparkle 14, «Lex», and through «·» what it is (`mark`: «присоединил сам», «привязал сам»), 12/600,
  //   `--fg` with a mark, `--fg-muted` without one, 4 to the words (no word of the agent waits for Gennady: 09.12.2026);
  //   an attach of the agent that still stands (`attention`, 25.11.2026: «ярко, жёлтым — чтобы я увидел, что он
  //   соединил») — the mark `--attention`, the bubble on `--attention-wash` over `--lex-bubble-in` with a rim 2
  //   `--attention`;
  //   the conclusion (`headline`) 16, plain (16.12.2026); the lines (`rows`: [{ caption, name, sub, face: { name, photo, deal },
  //   href | onPress }]) through 6 at 8 — the face 36, the caption 12 `--fg-muted`, the name 15/600, the second line 13
  //   `--fg-muted`, a chevron 16 where the line opens something (`href` — a site in a new tab, `onPress` — a place of
  //   Lex), on `--bg-raised`, radius 12, at least 52 high; the words (`body`) at 8 — 15 `--fg-soft` under a conclusion,
  //   15 `--fg` without one (an old turn); over a line `--line`, at 8, the last — what the agent waits for (`ask`) 15
  //   `--fg`; a word the server refused (`note`: { error }) 13 `--danger`; the time 12 at the right foot.
  // An old turn (no headline, no lines) is the same bubble with «Lex» and its words. No buttons at all.
  // whois({ body | text, at, onGo }) without `message` — a word of an agent of the base in its task chat (the section
  // «Agents», 21.11.2026): the bubble of a question across the lane with the sparkle and «Lex» over the words.
  // whois({ task: true, author, body | text, at, onGo }) — the same word under the agent's name with no bubble (boards
  // AgChat, AgChatWaiting, 22.11.2026), as an answer of the model: no ground; the mark 12/600 `--fg-muted` — the sparkle
  // 14 and the name through 6; 4 below the words (Markdown, 15); 4 below them the time 12 `--fg-muted` on the left. A
  // blank `author` — the bubble with «Lex». Whether it waits for Gennady the head of the chat says, not the word.
  // onGo(place) — a press on a link of Lex inside the words (lex://…, drawn with data-lex-go): the screen opens it.
  function whoisGo(text, onGo) {
    if (typeof onGo !== 'function') return;
    text.addEventListener('click', (e) => {
      // The page opens it already (lex-markdown.js onPress → global.__lexGo): one press, one opening.
      if (e.defaultPrevented) return;
      const a = e.target && e.target.closest ? e.target.closest('a[data-lex-go]') : null;
      if (!a || !text.contains(a)) return;
      e.preventDefault();
      onGo(a.dataset.lexGo);
    });
  }
  function whoisWords(o) {
    let text = o.body;
    if (!text) text = global.LexMessage.body(make('div', '', ''), o.text || '', { format: 'plain' });
    text.classList.add('lex-q-text');
    whoisGo(text, o.onGo);
    return text;
  }
  // One line of the message: the face, the caption, the name, the second line; a link where it opens something.
  function whoisRow(r) {
    const link = !!(r.href || typeof r.onPress === 'function');
    const row = make(link ? 'a' : 'div', `lex-whois-row${link ? ' is-link' : ''}`);
    if (r.href) {
      row.href = r.href;
      row.target = '_blank';
      row.rel = 'noopener noreferrer';
    } else if (link) {
      row.href = '#';
      row.addEventListener('click', (e) => { e.preventDefault(); r.onPress(); });
    }
    const f = r.face || {};
    const face = avatar(f.name || r.name, { size: 36, photo: f.photo, io: f.io });
    if (f.square) face.classList.add('is-square');
    if (f.deal) face.classList.add('is-square', 'is-deal');
    const words = make('span', 'lex-whois-row-words');
    words.appendChild(make('span', 'lex-whois-row-caption', r.caption || ''));
    words.appendChild(make('span', 'lex-whois-row-name', r.name || ''));
    if (r.sub) words.appendChild(make('span', 'lex-whois-row-sub', r.sub));
    row.append(face, words);
    if (link) {
      const go = chevronIcon('M9 6l6 6-6 6', 16);
      go.setAttribute('class', 'lex-whois-row-go');
      row.appendChild(go);
    }
    row.setAttribute('aria-label', [r.caption, r.name, r.sub].filter(Boolean).join(', '));
    return row;
  }
  function whois(o) {
    o = o || {};
    const author = String(o.author || '').trim();
    if (!o.message && o.task && author) {
      // a word of an agent in its task chat: no bubble and no head (the chat itself says whose it is, 20-chat.md
      // «Шапки агента над ответом нет»), the time on the left under the words
      const root = make('div', 'lex-whois-agent');
      root.setAttribute('role', 'article');
      root.setAttribute('aria-label', author);
      const time = make('div', 'lex-whois-agent-time', timeOf(o.at));
      root.append(whoisWords(o), time);
      return root;
    }
    if (!o.message) {
      // a word of an agent in its task chat: the bubble of a question with the mark of Lex over the words
      const root = make('div', 'lex-q lex-whois is-open');
      const head = make('div', 'lex-whois-head');
      head.append(sparkle(14), make('span', 'lex-whois-name', 'Lex'));
      root.append(head, whoisWords(o), questionFoot(o.at, null, false, null, null));
      return root;
    }
    const lit = !!o.attention;
    const root = make('div', `lex-whois-msg${lit ? ' is-attention' : o.mark ? '' : ' is-plain'}`);
    root.setAttribute('role', 'article');
    const mark = make('div', 'lex-whois-mark');
    mark.append(sparkle(14), make('span', '', 'Lex'));
    if (o.mark) mark.append(make('span', '', '·'), make('span', '', String(o.mark)));
    root.appendChild(mark);
    const headline = String(o.headline || '').trim();
    if (headline && o.headlineBody) {
      // a conclusion with a link in it, drawn by the caller (`headlineBody`)
      o.headlineBody.classList.add('lex-whois-headline');
      whoisGo(o.headlineBody, o.onGo);
      root.appendChild(o.headlineBody);
    } else if (headline) root.appendChild(make('div', 'lex-whois-headline', headline));
    const rows = (o.rows || []).filter((r) => r && r.name);
    if (rows.length) {
      const box = make('div', 'lex-whois-rows');
      for (const r of rows) box.appendChild(whoisRow(r));
      root.appendChild(box);
    }
    const text = whoisWords(o);
    if (String(text.textContent || '').trim()) {
      if (headline) text.classList.add('is-why');
      root.appendChild(text);
    }
    const ask = String(o.ask || '').trim();
    if (ask) root.appendChild(make('div', 'lex-whois-ask', ask));
    if (o.note && o.note.error) {
      const note = make('div', 'lex-whois-note', `Не отправлено: ${o.note.error}`);
      note.setAttribute('role', 'status');
      root.appendChild(note);
    }
    const foot = make('div', 'lex-whois-foot');
    foot.appendChild(make('span', 'lex-q-time', timeOf(o.at)));
    root.appendChild(foot);
    // A word of an agent about a thing (`thread`, agent_in_chat.sql): the whole message opens its thread — the task chat
    // of the agent. A link inside, the button of the menu, a selection made by the press: theirs, not the thread's.
    if (typeof o.thread === 'function') {
      root.classList.add('is-thread');
      root.tabIndex = 0;
      root.setAttribute('role', 'link');
      root.setAttribute('aria-label', `${String(o.mark || 'Lex')}: ${headline || String(text.textContent || '').trim()}`);
      root.addEventListener('click', (e) => {
        if (e.defaultPrevented || e.button) return;
        const t = e.target;
        if (t && t.closest && t.closest('a[href], button, [data-lex-go], .lex-msg-more, .lex-selecting')) return;
        const sel = global.getSelection && global.getSelection();
        if (sel && !sel.isCollapsed && root.contains(sel.anchorNode)) return;
        o.thread();
      });
      root.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.target !== root) return;
        e.preventDefault();
        o.thread();
      });
    }
    return root;
  }

  // ── A pack of questions (В7.25) ─────────────────────────────────────────────
  // The waiting questions the server put in one group (the same variants, the same one the database
  // thinks right) stand as one message: what they share as the title, a row per question with what it
  // says of its own, the first three rows and «N more», one button that answers every question with
  // its variant of the pack, and «По одному», which lays them out as single questions. The words
  // come from the questions themselves: the words all of them start and end with make the title, the
  // words between are the row.
  const words = (t) => String(t || '').split('\n')[0].trim().split(/\s+/).filter(Boolean);
  function packSplit(members) {
    const ws = members.map((m) => words(m.view && m.view.text));
    const min = Math.min(...ws.map((w) => w.length));
    let head = 0;
    while (head < min - 1 && ws.every((w) => w[head] === ws[0][head])) head++;
    let tail = 0;
    while (head + tail < min - 1 && ws.every((w) => w[w.length - 1 - tail] === ws[0][ws[0].length - 1 - tail])) tail++;
    return { ws, head, tail };
  }
  // The same words in every question (one question asked again): the title is the question, the rows
  // are what each says beyond its first line.
  const sameWords = (ws) => ws.every((w) => w.join(' ') === ws[0].join(' '));
  function packTitle(members) {
    const { ws, head, tail } = packSplit(members);
    // the question itself, without «N questions:» (the quiet system, 17.12.2026): a pack holds only the same question about
    // the same thing (lex_em_question_group), its number is on the main button
    if (sameWords(ws)) return ws[0].join(' ');
    const frame = [ws[0].slice(0, head).join(' '), '…', ws[0].slice(ws[0].length - tail).join(' ')].filter(Boolean).join(' ');
    return head || tail ? frame : 'Вопросы с одинаковыми ответами';
  }
  function packRows(members) {
    const { ws, head, tail } = packSplit(members);
    if (sameWords(ws)) {
      return members.map((m) => String((m.view && m.view.text) || '').split('\n').slice(1).join(' ').trim() || ws[0].join(' '));
    }
    return ws.map((w) => w.slice(head, w.length - tail).join(' '));
  }
  const ROWS_SHOWN = 3;

  function questionPack(p, o) {
    o = o || {};
    const members = p.members || [];
    const first = members[0] && members[0].view;
    const choice = first && first.choices && first.choices[first.packChoice];
    const root = make('div', 'lex-q is-pack');
    root.appendChild(make('div', 'lex-q-title', packTitle(members)));
    const rows = make('div', 'lex-q-rows');
    const said = packRows(members);
    const recording = !!p.recording;
    members.forEach((m, i) => {
      if (!p.all && i >= ROWS_SHOWN && members.length > ROWS_SHOWN + 1) return;
      const one = !/\s/.test(said[i]);
      const row = make('button', `lex-q-row${one ? ' is-one' : ''}${p.openRow === m.uid ? ' is-open' : ''}`);
      row.type = 'button';
      row.setAttribute('aria-expanded', p.openRow === m.uid ? 'true' : 'false');
      row.appendChild(make('span', 'lex-q-row-text', said[i] || (m.view && m.view.text) || ''));
      if (one && choice) row.appendChild(make('span', 'lex-q-pill', choice.label));
      row.disabled = recording;
      row.addEventListener('click', () => o.onRow && o.onRow(m.uid));
      rows.appendChild(row);
      const err = p.errors && p.errors.get(m.uid);
      if (err) rows.appendChild(make('div', 'lex-q-note is-error', `Not recorded: ${err}`));
      // The row pressed: the variants of this one question under it.
      if (p.openRow === m.uid && !recording) {
        const pending = p.pending ? p.pending.get(m.uid) : null;
        const inner = make('div', 'lex-q-row-open');
        inner.appendChild(global.LexMessage.body(make('div', 'lex-q-text'), (m.view && m.view.text) || '', { format: 'plain' }));
        const { box, quiet, busy } = choices(m.view || {}, pending, (k) => o.onChoice && o.onChoice(m.uid, k));
        if (box.childElementCount) inner.appendChild(box);
        const note = pendingNote(pending);
        if (note) inner.appendChild(note);
        if (quiet) {
          const q = make('button', 'lex-q-quiet', quiet.c.label);
          q.type = 'button';
          q.disabled = busy;
          q.addEventListener('click', () => o.onChoice && o.onChoice(m.uid, quiet.i));
          inner.appendChild(q);
        }
        rows.appendChild(inner);
      }
    });
    if (!p.all && members.length > ROWS_SHOWN + 1) {
      const more = make('button', 'lex-q-more');
      more.type = 'button';
      more.append(make('span', '', `ещё ${members.length - ROWS_SHOWN}`), strokes(DOWN_D, 16));
      more.addEventListener('click', () => o.onMore && o.onMore());
      rows.appendChild(more);
    }
    root.appendChild(rows);
    const pair = make('div', 'lex-q-pair');
    const all = button({ label: choice ? `${choice.label} — все ${members.length}` : `Все ${members.length}`, main: true });
    const each = button({ label: 'По одному' });
    all.disabled = recording || !choice;
    each.disabled = recording;
    if (recording) all.classList.add('is-busy');
    all.addEventListener('click', () => o.onAll && o.onAll());
    each.addEventListener('click', () => o.onOneByOne && o.onOneByOne());
    pair.append(all, each);
    root.appendChild(pair);
    if (recording) root.appendChild(make('div', 'lex-q-note', `Recording ${p.recording.done + 1} of ${p.recording.total}…`));
    const foot = make('div', 'lex-q-foot');
    foot.appendChild(make('span', 'lex-q-time', timeOf(members.length ? members[members.length - 1].at : null)));
    root.appendChild(foot);
    return root;
  }

  // ── The line of a reply, the top row inside the message box (В7.26) ──────────
  // Reply on a message: the next message answers it. The arrow of a reply, «Reply to …» and one line
  // of the message, the cross that takes the line away. o.edit — the line of Edit (19.11.2026): the message being
  // edited, the pencil instead of the arrow, the cross cancels the edit. o.ask — the line of Ask Lex (29.11.2026): a
  // question to the model about one message or several, seen by Gennady alone — the sparkle, the bar and the head in --attention,
  // the frame of the box in --attention too (lex-composer-box.css).
  function replyBar(o) {
    const root = make('div', `lex-reply${o.edit ? ' is-edit' : o.ask ? ' is-ask' : ''}${o.note ? ' has-note' : ''}`);
    const icon = o.ask ? sparkle(20) : strokes(o.edit ? EDIT_D : REPLY_D, 20);
    icon.classList.add('lex-reply-icon');
    const words = make('span', 'lex-reply-words');
    words.append(make('span', 'lex-reply-head', o.head || (o.edit ? 'Edit message' : o.ask ? 'Ask Lex about this message · only you see it' : 'Reply')), make('span', 'lex-reply-text', String(o.text || '').split('\n')[0]));
    if (o.note) words.appendChild(make('span', 'lex-reply-note', o.note));
    const close = make('button', 'lex-reply-close');
    close.type = 'button';
    const cancel = o.edit ? 'Cancel the edit' : o.ask ? 'Cancel the question' : 'Cancel the reply';
    close.title = cancel;
    close.setAttribute('aria-label', cancel);
    close.appendChild(strokes(CLOSE_D, 20));
    close.addEventListener('click', () => o.onClose && o.onClose());
    root.append(icon, make('span', 'lex-reply-bar'), words, close);
    return root;
  }

  // The arrow of a reply, 16: for the item «Reply» of a menu.
  const replyIcon = (size) => strokes(REPLY_D, size || 16);

  // ── The look of a message as in Telegram (В7.35–В7.40) ───────────────────────
  // Gennady's decision of 2026-11-16 (the canvas «Разделы Lex по стандарту», the page «Ответы на сообщения:
  // утверждено»): a reply carries the quote of the message it answers inside its bubble; a press on the
  // quote opens a sheet with that message and the chat does not move; every message has its menu by a long
  // press — Reply, Copy, and Show the earlier text of an edited one; reactions, the forwarded, both versions
  // of the edited, the deleted, a message of emoji alone, a sticker, the ticks of what went in every
  // channel. What a message carries comes from the server (`looks` of profi_open); these parts only draw.
  const FORWARD_D = ['M15 17l5-5-5-5', 'M4 18v-2a4 4 0 0 1 4-4h12'];
  const MIC_D = ['M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z', 'M19 11a7 7 0 0 1-14 0', 'M12 18v3'];
  const TRASH_D = ['M4 7h16', 'M10 11v6', 'M14 11v6', 'M6 7l1 13h10l1-13', 'M9 7V4h6v3'];
  const EARLIER_D = ['M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8', 'M3 3v5h5', 'M12 7v5l4 2'];
  const MESSAGE_ICONS = { reply: REPLY_D, copy: COPY_D, earlier: EARLIER_D };
  // The marks of the items of a message's menu (В7.36): 'reply', 'copy', 'earlier'.
  const messageIcon = (name, size) => strokes(MESSAGE_ICONS[name] || COPY_D, size || 16);

  // Who said the quoted message: mine — «You» (Gennady's word on the canvas); the bot's — its name or «Agent»,
  // as «Agent:» in the line of a chat (В7.34); the other person — his name.
  function quoteName(q) {
    if (q.who === 'me') return 'You';
    const name = memberName(q.name);
    return name || (q.who === 'bot' ? 'Agent' : 'Client');
  }
  // The second line of a quote: the start of the message in one line, or what it was.
  const QUOTE_KINDS = { voice: 'Voice message', photo: 'Photo', video: 'Video', file: 'File', sticker: 'Sticker' };
  function quoteWords(q) {
    const text = String(q.text || '').replace(/\s+/g, ' ').trim();
    const kind = q.kind || 'text';
    const long = Number(q.seconds) > 0 ? `, ${durationText(q.seconds)}` : '';
    if (kind === 'voice') return `Voice message${long}`;
    if (kind === 'sticker') return text ? `${text} Sticker` : 'Sticker';
    if (kind === 'video' && !text) return `Video${long}`;
    return text || QUOTE_KINDS[kind] || '';
  }
  // The photo of a quoted message, small, by its two lines: an address of Profi's picture server, or a
  // stored file the window fetches (io.blob, as files() does).
  function quotePhoto(p, io) {
    if (!p || typeof p !== 'object') return null;
    const img = make('img', 'lex-quote-photo');
    img.alt = '';
    img.decoding = 'async';
    if (typeof p.url === 'string' && /^https:\/\//.test(p.url)) img.src = p.url;
    else if (typeof p.path === 'string' && io && typeof io.blob === 'function') {
      io.blob(p.path).then((u) => { if (u) img.src = u; else img.remove(); }, () => img.remove());
    } else return null;
    return img;
  }

  // A quote (В7.35): over the text of a reply, the message it answers — a bar 2 (radius 1), through 8 the
  // name 600 and one line of the message with an ellipsis, 4 over the text; a voice message — the
  // microphone 16 and «Voice message, 0:42», a photo — the photo small. In a bubble that went to the client
  // and in a draft its colours are those of the bubble's line. The whole quote is one button with a zone of
  // 44: a press opens the sheet of that message (В7.37), the chat does not move.
  //   quote(q, o) — q as the server gives it: { uid, who: 'client'|'me'|'bot', name, text, kind, seconds,
  //   photo: { url } | { path } }; o = { io, onPress(q) }
  function quote(q, o) {
    const opts = o || {};
    const b = make('button', q.piece === true ? 'lex-quote is-piece' : 'lex-quote');
    b.type = 'button';
    const name = quoteName(q);
    b.setAttribute('aria-label', `Quote: ${name}. Show the message`);
    b.appendChild(make('span', 'lex-quote-bar'));
    const pic = quotePhoto(q.photo, opts.io);
    if (pic) b.appendChild(pic);
    const words = make('span', 'lex-quote-words');
    const line = make('span', 'lex-quote-line');
    if (q.kind === 'voice') {
      const mic = strokes(MIC_D, 16);
      mic.classList.add('lex-quote-mark');
      line.appendChild(mic);
    }
    line.appendChild(make('span', 'lex-quote-text', quoteWords(q)));
    words.append(make('span', 'lex-quote-name', name), line);
    b.appendChild(words);
    // A quote that leads nowhere (a copy of a message in its sheet) is not pressed.
    if (typeof opts.onPress !== 'function') b.disabled = true;
    b.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (typeof opts.onPress === 'function') opts.onPress(q);
    });
    return b;
  }

  // A message of emoji alone (В7.40) is 22 in its usual bubble. One rule with the iPhone (`LexEmoji.only`,
  // ios/Lex/Lex/Parts/): every letter of it, spaces aside, is a picture — its first sign is drawn as an
  // emoji by itself, or is an emoji followed by more signs (❤️, 1️⃣, 👍🏽, a flag, a family).
  const EMOJI_SELF = /\p{Emoji_Presentation}/u;
  const EMOJI_ANY = /\p{Emoji}/u;
  let graphemes = null;
  // The text of a bubble with the digest of its file (В7.21): the person's words over a hairline, the digest under it.
  // The digest is Markdown the database wrote; it is built into nodes, never into HTML (lex-markdown.js). Without the
  // Markdown module (the extension has no chats of people) the digest stands as plain text.
  function digest(words, markdown) {
    const body = make('div', 'lex-bubble-text has-digest');
    if (words) body.appendChild(global.LexMessage.body(make('div', 'lex-digest-words'), words, { format: 'plain' }));
    const md = make('div', `lex-digest${words ? ' is-after' : ''}`);
    // The digest is written in Russian: the language lets a narrow table cell break a long word at a syllable.
    md.lang = 'ru';
    const W = global.WcMarkdown;
    if (W && typeof W.into === 'function') W.into(md, markdown); else md.textContent = markdown;
    body.appendChild(md);
    return body;
  }

  // ── The digest of a file under its button (В7.21; Gennady 07.12.2026, «как у голосового») ───────────────────────────
  // For a photo, a scan, a video and a document (a voice message keeps its «→A», voiceTextButton). The digest is folded
  // by default and has no line of its own — no sparkle, no «Lex digest», no start of it: in the line of the time of the
  // bubble, at the left (before the reactions), stands a button 32 × 28, radius 9, on `--bg-hover`, as «→A» — a chevron
  // down while folded, up while open; while the database reads the file — the common ring (В7.74). A press opens the
  // digest under the file and the person's words, inside the bubble, as plain text 15 `--fg` in Markdown; the bubble keeps
  // its width and grows down only; the time stays at the bottom right. Read with nothing to say (`silent`), failed, or
  // still being read — opened, it says so in one muted line. There is no Retry: the server has no door to ask again. The
  // open state is `unfolded` «digest:<uid>» while the page lives (an order chat draws its messages again every few seconds;
  // the iPhone keeps the same key).
  //   digestFold(words, markdown, { state, media, many, reason, at, key }) → the body for bubble(); its button is
  //   body.lexDigest.btn, which bubble() puts into the line of the time.
  const DIGEST_WHAT = { image: 'photo', video: 'video', file: 'file' };
  // What the digest of each message says now, by its key: the button of a bubble a chat keeps when it draws its rows again
  // (morph) opens what the database says now, not what it said when the button was made.
  const digestNow = new Map();
  function digestId(key) {
    let h = 2166136261;
    for (const ch of String(key)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
    return `lex-dg-text-${(h >>> 0).toString(36)}`;
  }
  // The open digest: Markdown, or one muted line while it is read, when it failed or has nothing to say.
  function digestPane(now) {
    const pane = make('div', `lex-dg-text is-${now.state}`);
    if (now.state !== 'ready') {
      const what = now.many ? 'album' : (DIGEST_WHAT[now.media] || 'file');
      const why = String(now.reason || '').trim();
      pane.textContent = now.state === 'working' ? `Lex is reading the ${what}…`
        : now.state === 'failed' ? `Could not read the ${what}${why ? `: ${why}` : ''}` : `Nothing to read in the ${what}`;
      if (now.state === 'silent' && why) pane.title = why;
      return pane;
    }
    const md = make('div', 'lex-digest');
    // The digest is written in Russian: the language lets a narrow table cell break a long word at a syllable.
    md.lang = 'ru';
    const W = global.WcMarkdown;
    if (W && typeof W.into === 'function') W.into(md, now.markdown); else md.textContent = now.markdown;
    pane.appendChild(md);
    return pane;
  }
  // The button and the pane as they stand for `key` now: open — the digest at the end of `body`; shut — none.
  function paintDigest(body, b, key) {
    const now = digestNow.get(key);
    const open = !!now && unfolded.has(`digest:${key}`);
    const wait = !!now && now.state === 'working' && !open;
    b.classList.toggle('is-open', open);
    b.classList.toggle('is-waiting', wait);
    b.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) b.setAttribute('aria-controls', digestId(key)); else b.removeAttribute('aria-controls');
    b.setAttribute('aria-label', open ? 'Hide the digest' : wait ? 'Lex is reading the file. Show the digest' : 'Show the digest');
    if (!body) return;
    const was = body.querySelector(':scope > .lex-dg-text');
    if (!open) { if (was) was.remove(); return; }
    const pane = digestPane(now);
    pane.id = digestId(key);
    if (was) was.replaceWith(pane); else body.appendChild(pane);
  }
  function digestButton(key) {
    const b = make('button', 'lex-dg-btn');
    b.type = 'button';
    const face = make('span', 'lex-voice-tool-face');   // the face 32 × 28 of «→A», in the zone of 44
    const down = chevron('down');
    const up = chevron('up');
    up.classList.add('is-up');
    const ring = make('span', 'lex-busy-ring is-inline');
    ring.setAttribute('aria-hidden', 'true');
    face.append(down, up, ring);
    b.appendChild(face);
    b.addEventListener('pointerdown', (e) => e.stopPropagation());
    b.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const bub = b.closest('.lex-bubble');
      const body = bub && bub.querySelector(':scope > .lex-bubble-text.has-digest');
      holdTop(bub || b, () => {
        const k = `digest:${key}`;
        if (unfolded.has(k)) unfolded.delete(k); else unfolded.add(k);
        paintDigest(body, b, key);
      });
    });
    return b;
  }
  function digestFold(words, markdown, o) {
    const opt = o || {};
    const state = /^(working|failed|silent)$/.test(opt.state) ? opt.state : 'ready';
    const key = String(opt.key || '');
    digestNow.set(key, { state, markdown: String(markdown || ''), media: opt.media, many: !!opt.many, reason: opt.reason });
    const body = make('div', 'lex-bubble-text has-digest');
    if (words) body.appendChild(global.LexMessage.body(make('div', 'lex-digest-words'), words, { format: 'plain' }));
    const btn = digestButton(key);
    paintDigest(body, btn, key);
    body.lexDigest = { btn };
    return body;
  }
  // The line of a voice message or an audio still being heard, opened under its «→A» (transcriptPart; 03.12.2026: one
  // height in every state): `working` — «Lex is listening to the voice message…» shimmering; `failed` — the alert and
  // why; `silent` — «No words in the voice message», still (why — its hint).
  // o: { state, reason, first }.
  const VOICE_LINES = { working: 'Lex is listening to the voice message…', failed: 'Could not hear the voice message', silent: 'No words in the voice message' };
  function digestLine(markdown, o) {
    const opt = o || {};
    const state = /^(failed|silent)$/.test(opt.state) ? opt.state : 'working';
    const fold = make('div', `lex-dg is-${state}${opt.first ? ' is-first' : ''}`);
    fold.dataset.lexSkip = '';
    const mark = (ds) => { const m = make('span', 'lex-dg-mark'); m.appendChild(ds ? strokes(ds, 16) : sparkle(16)); return m; };
    if (state === 'working') {
      fold.append(mark(null), make('span', 'lex-dg-shim', VOICE_LINES.working));
      return fold;
    }
    const why = String(opt.reason || '').trim();
    if (state === 'failed') {
      fold.append(mark(ALERT_MARK), make('span', 'lex-dg-lead', `${VOICE_LINES.failed}${why ? `: ${why}` : ''}`));
      return fold;
    }
    const line = make('span', 'lex-dg-lead', VOICE_LINES.silent);
    if (why) line.title = why;
    fold.append(mark(null), line);
    return fold;
  }

  function emojiOnly(text) {
    const s = String(text || '').replace(/\s+/g, '');
    if (!s) return false;
    if (graphemes === null) {
      graphemes = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
        ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : false;
    }
    const letters = graphemes ? Array.from(graphemes.segment(s), (g) => g.segment) : [...s];
    return letters.every((g) => {
      const signs = [...g];
      return EMOJI_SELF.test(signs[0]) || (signs.length > 1 && EMOJI_ANY.test(signs[0]));
    });
  }

  // Reactions (В7.38): a pill 24 (radius 12) on --bg-hover, the emoji 15, one a reaction, at the bottom left
  // of the bubble; the stamp stays at the right of the same row (bubble({ reactions })).
  //   reactions(list, o) — list [{ emoji, who: 'client'|'me', at }]; o = { client } — the other person's
  //   name for the words read from the screen; o.onMine(emoji) — pressing one's own pill takes the reaction off
  //   (a zone 44 round a pill 24); the pill of my reaction is marked: ground --bg-active and a ring --line-strong.
  //   o.group — several people react: the same emoji is one pill with the number of people over one, who put it is named
  //   by a hover, a press (a pill not mine), a hold or a right click (groupReactions). None — null.
  function reactions(list, o) {
    const items = (Array.isArray(list) ? list : []).filter((r) => r && typeof r.emoji === 'string' && r.emoji.trim());
    if (!items.length) return null;
    if (o && o.group) return groupReactions(items, o);
    const row = make('div', 'lex-reacts');
    for (const r of items) {
      const e = r.emoji.trim();
      const mine = r.who === 'me';
      const pill = make('span', mine ? 'lex-react is-mine' : 'lex-react', e);
      const said = `${mine ? 'You' : ((o && o.client) || 'The client')} reacted ${e}`;
      if (mine && o && typeof o.onMine === 'function') {
        const zone = make('button', 'lex-react-mine');
        zone.type = 'button';
        zone.setAttribute('data-lex-skip', '');
        zone.setAttribute('aria-label', `${said}. Press to take it off`);
        zone.setAttribute('aria-pressed', 'true');
        zone.appendChild(pill);
        zone.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); reactCount(e, -1); o.onMine(e); });
        zone.addEventListener('pointerdown', (ev) => ev.stopPropagation());
        row.appendChild(zone);
        continue;
      }
      pill.setAttribute('role', 'img');
      pill.setAttribute('aria-label', said);
      row.appendChild(pill);
    }
    return row;
  }

  // The reactions of several people: [{ emoji, who, by?, n? }] folded by the emoji, in the order they came — `by` the name
  // of a member, `n` how many people where the messenger gave no names (one otherwise).
  function foldReactions(items) {
    const out = new Map();
    for (const r of items) {
      const e = r.emoji.trim();
      const key = canonEmoji(e);
      const p = out.get(key) || { emoji: e, mine: false, count: 0, names: [], nameless: 0 };
      const n = Number.isInteger(r.n) && r.n > 0 ? r.n : 1;
      p.count += n;
      if (r.who === 'me') p.mine = true;
      else if (typeof r.by === 'string' && r.by.trim()) p.names.push(memberName(r.by));
      else p.nameless += n;
      out.set(key, p);
    }
    return [...out.values()].map((p) => {
      // Two people of one name are two names: the number on the pill counts both.
      const named = [...(p.mine ? ['You'] : []), ...p.names];
      const rest = p.nameless ? (named.length ? `${p.nameless} more` : p.nameless === 1 ? '1 person' : `${p.nameless} people`) : '';
      return { emoji: p.emoji, mine: p.mine, count: p.count, who: [...named, ...(rest ? [rest] : [])].join(', ') };
    });
  }
  function groupReactions(items, o) {
    const row = make('div', 'lex-reacts');
    for (const p of foldReactions(items)) {
      const takesOff = p.mine && typeof o.onMine === 'function';
      const zone = make('button', 'lex-react-mine');
      zone.type = 'button';
      zone.setAttribute('data-lex-skip', '');
      zone.title = p.who;
      zone.setAttribute('aria-label', `${p.emoji}${p.count > 1 ? ` ${p.count}` : ''}: ${p.who}${takesOff ? '. Press to take yours off' : ''}`);
      if (takesOff) zone.setAttribute('aria-pressed', 'true');
      const pill = make('span', p.mine ? 'lex-react is-mine' : 'lex-react', p.emoji);
      if (p.count > 1) pill.appendChild(make('span', 'lex-react-n', String(p.count)));
      zone.appendChild(pill);
      // Who put it: the card of a menu (В7.8) with the names for its head.
      const names = () => {
        if (global.LexSendLater) global.LexSendLater.menu({ anchor: zone, below: true, align: 'left', plain: true, head: `${p.emoji} ${p.who}`, wrapHead: true, items: [] });
      };
      let held = false;
      zone.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (held) { held = false; return; }
        if (takesOff) { reactCount(p.emoji, -1); o.onMine(p.emoji); } else names();
      });
      zone.addEventListener('contextmenu', (ev) => { ev.preventDefault(); ev.stopPropagation(); names(); });
      zone.addEventListener('pointerdown', (ev) => { held = false; ev.stopPropagation(); });
      if (global.LexLongPress) {
        global.LexLongPress.attach(zone, () => { held = true; names(); }, { when: () => coarse() });
      }
      row.appendChild(zone);
    }
    return row;
  }

  // The bar of reactions in the menu of a message (В7.38, В7.36): over the items, one row of buttons 44 — the first seven
  // emoji of the channel in the order of Gennady's use (reactOrder) — and «+» that opens the rest in place: the row becomes
  // the first line of one grid, the seven stay where they stood, «+» goes, the items under it hide; no emoji twice. A press
  // on an emoji is Gennady's «yes» to it: it goes to the messenger of the person at once (no hold, no preview); the same
  // emoji again takes it off.
  //   reactBar({ channel: 'telegram'|'whatsapp'|'max'|'profi', emoji: [..]|null, mine: emoji|null, pick(emoji|'') })
  //   → the node, or null — '' means «take off». `emoji` — the list of the channel (lex-chat-profile.js, react.emoji): the
  //   bar and the grid hold it and nothing else. The menu (LexSendLater.menu) closes on a press of [data-lex-close], a
  //   press past the card and Escape.
  // The common set: emoji that Telegram's standard reactions hold (WhatsApp takes any emoji, so these pass there too). A
  // channel with its own list (Max, Profi.ru — react.emoji) gives that one. Either list is sorted by his use, unused ones
  // after in this standard order; the bar is the first seven, «+» opens all of them once.
  const REACT_QUICK = ['👍', '❤', '🔥', '🤣', '😱', '😢', '🙏'];
  const REACT_SHEET = [...REACT_QUICK, '👎', '🥰', '👏', '😁', '🤔', '🤯', '🎉', '🤩', '👌', '😍', '💯', '👀', '🤝', '😎', '😭', '😡', '🤗'];
  const canonEmoji = (e) => String(e == null ? '' : e).replace(/\uFE0F/g, '').trim();
  // A one-sign symbol shows as a picture, not as a letter, with the selector of emoji after it.
  const shownEmoji = (e) => { const c = canonEmoji(e); return /^[\u00A9\u00AE\u203C\u2049\u2122\u2139\u2190-\u2BFF]$/.test(c) ? `${c}\uFE0F` : c; };

  // The order of reactions by Gennady's use (08.12.2026; the server's count — lex_model_defaults(true).react,
  // supabase/migrations/react_order.sql): canon emoji → { n — messages that carry his reaction of it, at — when he put it
  // last }. One holder for a page and its frames (a frame takes its page's holder), so a press in one tile reorders all.
  //   reactOrder([{ emoji, n, at }], { save, server }) — the count from the server (server: true) or this device's copy;
  //                                               save(list) keeps it
  //   reactOrder(holder)                          — a frame shares its page's holder
  //   reactOrder()                                → the holder ({ map, save, list() })
  let reactRank = { map: new Map(), save: null, list() { return [...this.map].map(([emoji, r]) => ({ emoji, n: r.n, at: r.at })); } };
  function reactOrder(v, o) {
    if (v && typeof v === 'object' && !Array.isArray(v) && v.map && typeof v.map.get === 'function') { reactRank = v; return reactRank; }
    if (Array.isArray(v)) {
      const m = new Map();
      for (const r of v) {
        const c = canonEmoji(r && r.emoji);
        if (c && !m.has(c)) m.set(c, { n: Math.max(0, Math.floor(Number(r.n)) || 0), at: String((r && r.at) || '') });
      }
      reactRank.map = m;
    }
    if (o && typeof o.save === 'function') reactRank.save = o.save;
    // The server's count came: this device's copy, read later, does not take its place.
    if (o && o.server) reactRank.server = true;
    return reactRank;
  }
  // A press counts at once (no new question to the server): + for the emoji put, − for the one it replaces or takes off.
  function reactCount(e, d) {
    const c = canonEmoji(e);
    if (!c) return;
    const r = reactRank.map.get(c) || { n: 0, at: '' };
    r.n = Math.max(0, r.n + d);
    if (d > 0) r.at = new Date().toISOString();
    reactRank.map.set(c, r);
    if (typeof reactRank.save === 'function') { try { reactRank.save(reactRank.list()); } catch (_) { /* the copy waits */ } }
  }
  function reactPicked(mine, c) {
    if (mine && mine === c) { reactCount(c, -1); return; }
    if (mine) reactCount(mine, -1);
    reactCount(c, 1);
  }
  // The list sorted by his use: more messages first, a tie — the later first; unused ones after, in the list's own order.
  function byUse(list) {
    const m = reactRank.map;
    if (!m || !m.size) return list;
    const use = (c) => { const r = m.get(c); return r && r.n > 0 ? r : null; };
    return list.map((c, i) => ({ c, i, r: use(c) })).sort((a, b) => {
      const an = a.r ? a.r.n : 0;
      const bn = b.r ? b.r.n : 0;
      if (an !== bn) return bn - an;
      if (an && a.r.at !== b.r.at) return a.r.at < b.r.at ? 1 : -1;
      return a.i - b.i;
    }).map((x) => x.c);
  }
  function reactSet(channel, emoji) {
    if (Array.isArray(emoji) && emoji.length) {
      const own = emoji.map(canonEmoji);
      const list = byUse(own);
      return { quick: list.slice(0, REACT_QUICK.length), grid: list, out: (c) => emoji[own.indexOf(c)] || c };
    }
    const list = byUse(REACT_SHEET.map(canonEmoji));
    // What goes out: Telegram's own signs (without the selector), others — as shown.
    return { quick: list.slice(0, REACT_QUICK.length), grid: list, out: (c) => (channel === 'telegram' ? c : shownEmoji(c)) };
  }
  function reactBar(o) {
    if (!o || typeof o.pick !== 'function') return null;
    const set = reactSet(o.channel, o.emoji);
    const mine = canonEmoji(o.mine);
    const root = make('div', 'lex-reactbar');
    root.setAttribute('role', 'group');
    root.setAttribute('aria-label', 'React');
    const row = make('div', 'lex-reactbar-row');
    const emojiButton = (c) => {
      const b = make('button', 'lex-reactbar-btn', shownEmoji(c));
      b.type = 'button';
      b.setAttribute('data-lex-close', '');
      b.setAttribute('aria-label', mine === c ? `Take off ${shownEmoji(c)}` : `React ${shownEmoji(c)}`);
      b.setAttribute('aria-pressed', mine === c ? 'true' : 'false');
      if (mine === c) b.classList.add('is-mine');
      b.addEventListener('click', () => { reactPicked(mine, c); o.pick(mine === c ? '' : set.out(c)); });
      return b;
    };
    for (const c of set.quick) row.appendChild(emojiButton(c));
    const rest = set.grid.filter((c) => !set.quick.includes(c));
    if (rest.length) {
      const more = make('button', 'lex-reactbar-btn lex-reactbar-more');
      more.type = 'button';
      more.title = 'More emoji';
      more.setAttribute('aria-label', 'More emoji');
      more.setAttribute('aria-expanded', 'false');
      more.appendChild(strokes(['M12 5v14', 'M5 12h14'], 16));
      row.appendChild(more);
      // «+» opens the rest in place (Telegram's way): the row becomes the first line of one grid — the seven where they
      // stood, the eighth in the place of «+» — the items of the card hide, and the card is as high as the grid; a window
      // too low for it — the grid scrolls inside, and the card moves up to stay in the window. Closing is the menu's: a
      // press past the card, Escape, a press on an emoji.
      more.addEventListener('click', () => {
        const focused = document.activeElement === more;
        more.remove();
        for (const c of rest) row.appendChild(emojiButton(c));
        root.classList.add('is-open');
        const card = root.closest('.lex-sl-menu');
        if (card) {
          card.classList.add('is-react-grid');
          const edge = topEdge(8);
          const room = window.innerHeight - 8 - edge - (card.getBoundingClientRect().height - row.offsetHeight);
          if (row.scrollHeight > room) row.style.maxHeight = `${Math.max(88, room)}px`;
          const r = card.getBoundingClientRect();
          if (r.bottom > window.innerHeight - 8) card.style.top = `${Math.max(edge, window.innerHeight - 8 - r.height)}px`;
        }
        if (focused && row.children[set.quick.length]) row.children[set.quick.length].focus({ preventScroll: true });
      });
    }
    // The arrows go along the row; in the grid ↑ and ↓ go by its columns.
    row.addEventListener('keydown', (e) => {
      const grid = root.classList.contains('is-open');
      const along = e.key === 'ArrowRight' || e.key === 'ArrowLeft';
      if (!along && !(grid && (e.key === 'ArrowDown' || e.key === 'ArrowUp'))) return;
      const list = [...row.querySelectorAll('button')];
      const at = list.indexOf(document.activeElement);
      if (at < 0) return;
      e.preventDefault();
      e.stopPropagation();
      const cols = grid ? Math.max(1, getComputedStyle(row).gridTemplateColumns.split(' ').length) : 1;
      const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
      const next = along ? (at + step + list.length) % list.length : Math.min(list.length - 1, Math.max(0, at + step));
      list[next].focus({ preventScroll: true });
    });
    root.append(row);
    return root;
  }

  // Forwarded (В7.39): «Forwarded from <name>» over the text — the mark of a forward 16 --fg-muted and the
  // words 600 --fg-soft, through 6; the author not known (WhatsApp keeps no author of the original) —
  // «Forwarded» alone.
  function forwarded(name) {
    const n = make('div', 'lex-forward');
    const mark = strokes(FORWARD_D, 16);
    mark.classList.add('lex-forward-mark');
    n.append(mark, make('span', 'lex-forward-words', name ? `Forwarded from ${name}` : 'Forwarded'));
    return n;
  }

  // Both versions of an edited message (В7.39): Show the earlier text of its menu opens them in the bubble,
  // under a line --line across it: «Before the edit · 10:24» 12/600 --fg-muted and the earlier text
  // --fg-muted, the newest of them first. edits — [{ text, at }], the oldest first, as the server keeps
  // them; none — null.
  function earlier(edits) {
    const list = (Array.isArray(edits) ? edits : []).filter((e) => e && typeof e.text === 'string');
    if (!list.length) return null;
    const n = make('div', 'lex-earlier');
    n.appendChild(make('div', 'lex-earlier-line'));
    for (const e of list.slice().reverse()) {
      const time = timeOf(e.at);
      n.append(make('div', 'lex-earlier-head', time ? `Before the edit · ${time}` : 'Before the edit'),
        linked('div', 'lex-earlier-text', e.text));
    }
    return n;
  }

  // A sticker (В7.40): the picture 120 (radius 10) without a bubble; under it, through 4, the pill «Sticker ·
  // 10:31» 12 on --bg-hover, the ticks after it under what went. A sticker with no picture to draw (an
  // animated one, a file that did not come) — its emoji large on the same plate.
  //   sticker({ side, sticker: { emoji, path, url, mime }, at | timeText, tail, io })
  function sticker(o) {
    const s = (o && o.sticker) || {};
    const root = make('div', `lex-sticker is-${o.side === 'out' ? 'out' : 'in'}`);
    root.setAttribute('role', 'img');
    root.setAttribute('aria-label', s.emoji ? `Sticker ${s.emoji}` : 'Sticker');
    const pic = make('div', 'lex-sticker-pic');
    // The emoji of the sticker drawn as its picture, 56 in the middle of the 120 (as on the canvas).
    const face = () => {
      const drawing = svg('0 0 120 120', 120);
      if (s.emoji) {
        const t = shape('text', { x: 60, y: 78, 'text-anchor': 'middle', 'font-size': 56, fill: 'currentColor', stroke: 'none' });
        t.textContent = s.emoji;
        drawing.appendChild(t);
      }
      pic.replaceChildren(drawing);
    };
    const mime = String(s.mime || '');
    const drawn = !mime || /^(image|video)\//.test(mime);
    const show = (src) => {
      if (!src) { face(); return; }
      const media = /^video\//.test(mime) ? make('video') : make('img');
      if (media.tagName === 'VIDEO') {
        media.muted = true;
        media.loop = true;
        media.autoplay = true;
        media.playsInline = true;
        media.setAttribute('muted', '');
        media.setAttribute('playsinline', '');
      } else {
        media.alt = '';
        media.decoding = 'async';
      }
      media.addEventListener('error', face);
      media.src = src;
      pic.replaceChildren(media);
    };
    if (drawn && typeof s.url === 'string' && /^https:\/\//.test(s.url)) show(s.url);
    else if (drawn && typeof s.path === 'string' && o.io && typeof o.io.blob === 'function') o.io.blob(s.path).then(show, face);
    else face();
    const pill = make('div', 'lex-sticker-stamp');
    const time = o.timeText != null ? o.timeText : timeOf(o.at);
    pill.appendChild(make('span', '', time ? `Sticker · ${time}` : 'Sticker'));
    if (o.tail) pill.appendChild(o.tail);
    root.append(pic, pill);
    // The reactions under the sticker (В7.38, as in Telegram): the pills in a row through 4 under the plate.
    if (o.reactions) { o.reactions.classList.add('is-under'); root.appendChild(o.reactions); }
    return root;
  }

  // The ticks of what went (В7.2): the tick of Profi's own list of chats — the same drawing, colours and
  // size — under everything that went, in every channel (2026-11-16). The server says the step of the ladder
  // (`status` of a message and of a line, message_status_ladder.sql; docs/spec/60-server.md, «Галочки»):
  // sent — one grey stroke; delivered — two grey; read — two green; played — two green (Gennady 07.12.2026: the only
  // blue of the screen is the dot «Lex answered», В7.136; the green is the token --go, lex-message.css). The page draws the
  // step and keeps no list of what a messenger can say. A step it does not know is drawn as sent; a boolean
  // is the old call (true — read). setTicks(svg, status) — the same ticks change in place.
  // queued (27.11.2026, the system of loading): the message is in the queue and has not gone yet — a clock in the place
  // of the ticks, grey; the queue sent it — the tick. The page says it itself (the box of its text, lex-profi.js); the
  // server's ladder starts at sent.
  const TICK_GREY = '#838398';
  // the green of read when the page has no token (lex-message.css colours it --go in both themes)
  const TICK_READ = '#57C98A';
  const TICK_STEPS = {
    queued: { clock: true, two: false, blue: false, label: 'In the queue' },
    // did not go (a press the base could not send, 03.12.2026): a red «!» in the same box, so the time does not move
    failed: { mark: true, two: false, blue: false, label: 'Not sent' },
    sent: { two: false, blue: false, label: 'Sent' },
    delivered: { two: true, blue: false, label: 'Delivered' },
    read: { two: true, blue: true, label: 'Read' },
    played: { two: true, blue: true, label: 'Played' },
  };
  function tickStep(status) {
    if (status === true) return 'read';
    return typeof status === 'string' && Object.prototype.hasOwnProperty.call(TICK_STEPS, status) ? status : 'sent';
  }
  // The step to draw from what the server gave: `status` (the ladder) first, then the old two-valued field
  // (`delivery` of a message, `tick` of a line) of a server before the ladder; nothing — null, no ticks.
  function tickStatus(o, old) {
    if (!o) return null;
    if (typeof o.status === 'string' && o.status) return o.status;
    return typeof old === 'string' && old ? old : null;
  }
  function ticks(status) {
    const n = svg('0 -1 13 13', 16);
    n.removeAttribute('aria-hidden');
    n.setAttribute('role', 'img');
    n.setAttribute('fill', 'none');
    n.setAttribute('class', 'lex-ticks');
    for (const d of ['m.62 7.18 2.5 2.74L9.3 3.08', 'm6.21 9.92 6.17-6.84']) {
      n.appendChild(shape('path', { d, 'stroke-width': 1.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    }
    setTicks(n, status);
    return n;
  }
  function setTicks(n, status) {
    const step = tickStep(status);
    const s = TICK_STEPS[step];
    const [first, second] = [...n.querySelectorAll('path')].filter((p) => p.parentNode === n);
    // The clock of «in the queue»: a circle and two hands in the same box of 13, there only while it is in the queue.
    let clock = n.querySelector('.lex-ticks-clock');
    if (s.clock && !clock) {
      clock = shape('g', { class: 'lex-ticks-clock', stroke: TICK_GREY, 'stroke-width': 1.2, 'stroke-linecap': 'round' });
      clock.appendChild(shape('circle', { cx: 6.5, cy: 5.5, r: 4.9 }));
      clock.appendChild(shape('path', { d: 'M6.5 2.9v2.6l1.8 1.2' }));
      n.appendChild(clock);
    } else if (!s.clock && clock) clock.remove();
    let mark = n.querySelector('.lex-ticks-failed');
    if (s.mark && !mark) {
      mark = shape('g', { class: 'lex-ticks-failed', stroke: 'currentColor', 'stroke-width': 1.2, 'stroke-linecap': 'round' });
      mark.appendChild(shape('circle', { cx: 6.5, cy: 5.5, r: 4.9 }));
      mark.appendChild(shape('path', { d: 'M6.5 2.9v3.1M6.5 7.9v.1' }));
      n.appendChild(mark);
    } else if (!s.mark && mark) mark.remove();
    if (s.clock || s.mark) { first.setAttribute('display', 'none'); second.setAttribute('display', 'none'); } else {
      first.removeAttribute('display');
      second.removeAttribute('display');
    }
    first.setAttribute('stroke', s.blue ? TICK_READ : TICK_GREY);
    if (s.two) second.setAttribute('stroke', s.blue ? TICK_READ : TICK_GREY); else second.removeAttribute('stroke');
    second.setAttribute('stroke-dasharray', '10');
    second.setAttribute('stroke-dashoffset', s.two ? '0' : '10');
    n.dataset.read = s.blue ? '1' : '0';
    n.dataset.status = step;
    n.setAttribute('aria-label', s.label);
  }

  // The sheet of a message (В7.37): a press on a quote opens the common sheet В7.15 over the chat, which does
  // not move; its title is when the message was («Yesterday, 18:02», newsWhen). These are its insides: the
  // message itself in a frame 2 --line-strong and its neighbours, as bubbles; under them two buttons of
  // equal width through 6 — «Show in chat» (the second): the chat goes to the message and lights it for
  // 1,5 s; «Reply» (the main, with the arrow of a reply): the line of a reply over the field (В7.26).
  //   messageSheet({ nodes, lit, onShow, onReply }) — lit: the bubble of the message itself; no onShow —
  //   the message is not in this chat, «Show in chat» is off.
  function messageSheet(o) {
    const root = make('div', 'lex-msgsheet');
    const lane = make('div', 'lex-msgsheet-lane lex-bubbles');
    lane.append(...(o.nodes || []));
    if (o.lit) o.lit.classList.add('is-focus');
    const foot = make('div', 'lex-msgsheet-foot');
    const show = button({ label: 'Show in chat' });
    show.disabled = typeof o.onShow !== 'function';
    show.addEventListener('click', () => { if (typeof o.onShow === 'function') o.onShow(); });
    const reply = button({ label: 'Reply', main: true, icon: replyIcon(16) });
    reply.addEventListener('click', () => { if (typeof o.onReply === 'function') o.onReply(); });
    foot.append(show, reply);
    root.append(lane, foot);
    return root;
  }

  // ── The message a card answers and the part of it (В7.172, Gennady 29.12.2026) ──────────
  // «Reply to…» and «Edit quote» of a card of a message to a person (lex-draft-box.js) open the common sheet (В7.15) with the last
  // messages of the chat as bubbles, as Telegram lets a drafted reply change what it quotes: a press on a message — the whole
  // of it, words selected in it — that part. The message chosen has the frame of the lit one (2 --line-strong), its part is the
  // selection itself. Under the messages, always in sight: the line of what is chosen and the buttons — «No quote» (the card has
  // one now) and the main «Reply to this message» or «Quote selected».
  //   quotePick({ nodes, uid, piece, at, had, whole(uid), onPick(choice) }) → { body, start() }
  //     nodes — still copies of the messages, data-uid on each; uid, piece, at — what the card quotes now (none — nothing chosen)
  //     whole(uid) — the words why this message is quoted whole only (its messenger quotes no part, it has no words), or ''
  //     onPick({ uid, piece, at }) — piece null: the whole message; onPick(null) — no quote
  //     start() — once the sheet stands in the page: the chosen message in sight (none — the last one), its part selected
  function quotePick(o) {
    const body = make('div', 'lex-quotepick');
    const lane = make('div', 'lex-quotepick-lane lex-bubbles');
    lane.append(...(o.nodes || []));
    const foot = make('div', 'lex-quotepick-foot');
    const line = make('div', 'lex-quotepick-line');
    line.setAttribute('role', 'status');
    const acts = make('div', 'lex-quotepick-acts');
    const none = o.had ? button({ label: 'No quote' }) : null;
    const main = button({ label: 'Reply to this message', main: true, icon: replyIcon(16) });
    acts.append(main);   // from the left, as the row of the card: at the right end the button of Lex in the corner of the board stood over it (В7.171)
    if (none) acts.append(none);
    foot.append(line, acts);
    body.append(lane, foot);
    const nodeOf = (uid) => [...lane.children].find((n) => n.dataset && n.dataset.uid === uid) || null;
    const lit = (n) => n && (n.querySelector('.lex-bubble, .lex-sticker-pic') || n);
    const why = (uid) => (typeof o.whole === 'function' ? String(o.whole(uid) || '') : '');
    let pick = o.uid && nodeOf(o.uid) ? { uid: o.uid, piece: why(o.uid) ? null : o.piece || null, at: Number.isInteger(o.at) ? o.at : null } : null;
    function paint(said) {
      for (const n of lane.children) { const l = lit(n); if (l && l.classList) l.classList.toggle('is-focus', !!pick && n.dataset.uid === pick.uid); }
      const words = pick && pick.piece ? `«${pick.piece.replace(/\s+/g, ' ').trim()}»` : '';
      line.textContent = said || (!pick ? 'Press a message, or select a part of it' : words || why(pick.uid) || 'The whole message. Select words in it to quote a part');
      line.classList.toggle('is-piece', !said && !!words);
      main.querySelector('.lex-btn-words').textContent = words ? 'Quote selected' : 'Reply to this message';
      main.disabled = !pick;
    }
    // Where the selection lies: { uid, part, at }, 'many' — over several messages, null — nothing of a message.
    function selected() {
      const sel = global.getSelection && global.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount || !String(sel).trim()) return null;
      const range = sel.getRangeAt(0);
      const hit = [];
      for (const n of lane.children) if (n.dataset && n.dataset.uid && range.intersectsNode(n) && partIn(range, n)) hit.push(n);
      if (hit.length !== 1) return hit.length ? 'many' : null;
      return { uid: hit[0].dataset.uid, part: partIn(range, hit[0]), at: selectedAt(hit[0]) };
    }
    const hear = () => {
      if (!body.isConnected) { document.removeEventListener('selectionchange', hear); return; }
      const x = selected();
      if (!x) return;
      if (x === 'many') { paint('Select words of one message'); return; }
      pick = { uid: x.uid, piece: why(x.uid) ? null : x.part, at: x.at };
      paint();
    };
    // A press with nothing selected: the whole message. The words selected before go with the press (the browser's own).
    lane.addEventListener('click', (e) => {
      const n = e.target.closest && [...lane.children].find((x) => x.contains(e.target));
      if (!n || !n.dataset.uid || (e.target.closest('button, a, audio, video') && !e.target.closest('.lex-quote'))) return;
      if (selected()) return;
      pick = { uid: n.dataset.uid, piece: null, at: null };
      paint();
    });
    if (none) none.addEventListener('click', () => o.onPick(null));
    // the press keeps the selection it is about
    main.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') e.preventDefault(); });
    main.addEventListener('click', () => { if (pick) o.onPick(pick); });
    paint();
    return {
      body,
      start() {
        document.addEventListener('selectionchange', hear);
        const n = pick && nodeOf(pick.uid);
        const r = n && pick.piece ? rangeOfWords(n, pick.piece, pick.at) : null;
        const sel = r && global.getSelection && global.getSelection();
        if (sel) { sel.removeAllRanges(); sel.addRange(r); }
        // What is chosen in the middle of the room over the buttons — the part itself, however long its message is; a message taller than
        // the room — from its top; nothing chosen — the last message. The sheet scrolls by itself, never the lane under it.
        let sheet = body.parentElement;
        while (sheet && sheet !== document.body && !/auto|scroll/.test(getComputedStyle(sheet).overflowY)) sheet = sheet.parentElement;
        if (!sheet || sheet === document.body) return;
        if (!n) { sheet.scrollTop = sheet.scrollHeight; return; }
        const view = sheet.getBoundingClientRect();
        const at = (r || lit(n)).getBoundingClientRect();
        const room = view.height - foot.offsetHeight;
        sheet.scrollTop += at.top - view.top - Math.max(12, (room - at.height) / 2);
      },
    };
  }
  // The range of these words in a node, as they stand on the screen: any spaces and line breaks between them; met several times —
  // the nearest to `at` (UTF-16 units of the words of the message). null — they are not there word for word.
  function rangeOfWords(node, words, at) {
    const root = node.querySelector('.lex-bubble-text') || node;
    const spots = [];   // a sign of the text with no spaces → [its text node, its place]
    let flat = '';
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const t = walk.currentNode;
      if (t.parentElement && t.parentElement.closest(SKIP)) continue;
      for (let i = 0; i < t.data.length; i += 1) if (!/\s/.test(t.data[i])) { flat += t.data[i]; spots.push([t, i]); }
    }
    const want = String(words || '').replace(/\s+/g, '');
    if (!want) return null;
    let best = -1;
    for (let i = flat.indexOf(want); i >= 0; i = flat.indexOf(want, i + 1)) {
      if (best < 0 || (Number.isInteger(at) && Math.abs(i - at) < Math.abs(best - at))) best = i;
    }
    if (best < 0) return null;
    const r = document.createRange();
    r.setStart(...spots[best]);
    const [t, i] = spots[best + want.length - 1];
    r.setEnd(t, i + 1);
    return r;
  }

  // ── News: a card of the feed and the head of a news (В7.31, В7.32) ──────────
  // Gennady's choice of 15.11.2026 on the canvas «News: 3 + 3 варианта»: the feed — board «Лента 3.
  // Карточки по виду источника», a news — board «Новость 1. Текст, потом разговор».
  //
  // A kind of source is its mark and its word: what the server says in `kind` (the letter's own
  // `source`): the letters of newsletters ('email', the tab «AI») and the articles of two sites
  // ('3dnews', 'point', 15.12.2026), and the cards of Novostnik, the agent of the base that writes on AI in Russian
  // ('agent', 19.12.2026, news_agent.sql). A word over the feed is a theme, not a source (Gennady 19.12.2026: «"Новостник"
  // — это имя агента, а вкладки в News — это темы»): a card of Novostnik stands in the tab AI (newsTabOf), with the Lex mark
  // in the pill of its article and the word of its type over its title (newsBadge). Reddit (its section and the number of comments in the line under
  // the title) and a video (a frame 16:9 with the corners 10 over the top line, the play button 52,
  // the length on a plate) come with their sources, not before: nothing of them is drawn or made up
  // here. A kind this file does not know yet gets the mark of a page and its own id as the word. A
  // mark is a key of INTAKE_MARKS.
  const NEWS_KINDS = {
    agent: { name: 'Новостник', mark: 'notion', lex: true },
    email: { name: 'ai', mark: 'mail' },
    '3dnews': { name: '3DNews', mark: 'notion' },
    point: { name: 'Politics', mark: 'notion' },
    // N+1 (29.12.2026, news_nplus1.sql): its own tab, every article whole — its pages come through the Mac Kenneth
    nplus1: { name: 'N+1', mark: 'notion' },
  };
  const PAGE_MARK = [['path', { d: 'M7 3h7l5 5v13H7z' }], ['path', { d: 'M14 3v5h5' }]];
  function newsKind(id, size) {
    const k = NEWS_KINDS[id];
    // A card of Novostnik: Lex wrote it — the Lex mark (lex-brand-mark.js), the chat's mark where its file is not loaded. Grey,
    // in the colour of the marks of the kinds (currentColor): the yellow L stands once on a screen — the floating button L —
    // as the face of a chat of Lex in the heads of the blocks is grey (19.12.2026, the main chat's acceptance; check-states V).
    if (k && k.lex && global.LexBrandMark && typeof global.LexBrandMark.svgMarkup === 'function' && global.document) {
      const t = global.document.createElement('span');
      t.innerHTML = global.LexBrandMark.svgMarkup(size || 14);
      const m = t.firstElementChild;
      if (m) {
        m.setAttribute('class', 'lex-nkind is-lex');
        for (const p of m.querySelectorAll('path')) p.setAttribute('fill', 'currentColor');
        return m;
      }
    }
    const n = svg('0 0 24 24', size || 14);
    n.setAttribute('class', 'lex-nkind');
    for (const [tag, attrs] of (k ? INTAKE_MARKS[k.mark] : PAGE_MARK)) {
      n.appendChild(shape(tag, Object.assign({ fill: 'none', stroke: 'currentColor', 'stroke-width': 2,
        'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, attrs)));
    }
    return n;
  }
  const newsKindName = (id) => (NEWS_KINDS[id] ? NEWS_KINDS[id].name : String(id || ''));
  // The order of the big words over the feed — AI, 3DNews, Point.md, N+1, then a kind this file does not know; a word stands
  // when the feed holds a news of it. The page, the board and the iPhone's NewsKind.order read the same list. A kind of
  // source stands under the word of its theme: a card of Novostnik under AI (newsTabOf; the iPhone's NewsKind.tab).
  const NEWS_KIND_ORDER = ['email', '3dnews', 'point', 'nplus1'];
  const newsTabOf = (kind) => (kind === 'agent' ? 'email' : (kind || 'email'));
  function newsKindsOf(seen) {
    const tabs = [];
    for (const k of seen) if (!tabs.includes(newsTabOf(k))) tabs.push(newsTabOf(k));
    const all = NEWS_KIND_ORDER.filter((k) => tabs.includes(k)).concat(tabs.filter((k) => !NEWS_KIND_ORDER.includes(k)));
    return all.length ? all : ['email'];
  }
  // The type of a card of Novostnik (news_agent.sql `badge`; the iPhone's NewsKind.badges, NewsBadge): what the companies
  // and projects released themselves, what grows fast on Reddit, GitHub Trending and Hacker News, what the outlets and the
  // gatherers write. One word 12/16 600 --fg-muted over the title of its row and of its article, no ground and no colour of
  // its own: it does not argue with the pill of the source. null — no badge (a letter, an article of a site).
  const NEWS_BADGES = { update: 'Обновление', trend: 'Тренд', news: 'Новость' };
  function newsBadge(id) {
    const w = NEWS_BADGES[id];
    return w ? make('span', 'lex-nbadge', w) : null;
  }
  // The words of an empty tab (the common empty state of a section): «No news from 3DNews yet.» and how its news come.
  function newsEmptyWords(kind) {
    if (kind === 'all') return { title: 'Nothing here yet.', line: '' };
    return {
      title: `No news from ${newsKindName(kind)} yet.`,
      line: kind === 'email' ? 'News comes with the letters of newsletters.' : 'New articles come once an hour.',
    };
  }

  // A card of the feed: one news — one card, the bubble of the other side across the whole lane, the
  // corner 6 bottom left, 10 12 10 inside; the whole card is one button that opens the news. The top
  // line 12 in grey: the yellow dot 7 of a news not read yet, the mark of the kind 14, the name of the
  // source 600, the author when the letter names one, the time on the right in figures of one width;
  // 4 under it the title 16 (650 not read, 400 read); 2 under it the subtitle or the start of the text
  // 14 in the soft colour, two lines; 6 under it the line 12 in grey for a long read.
  //   o = { kind, source, author, at | timeText, title, sub, foot, unread, onOpen }
  function newsCard(o) {
    const b = pressFace('div', `lex-ncard${o.unread ? ' is-unread' : ''}`);
    const top = make('span', 'lex-ncard-top');
    if (o.unread) top.appendChild(make('span', 'lex-ncard-dot'));
    top.append(newsKind(o.kind, 14), make('span', 'lex-ncard-source', o.source || ''));
    if (o.author) top.appendChild(make('span', 'lex-ncard-author', o.author));
    top.appendChild(make('span', 'lex-ncard-time', o.timeText != null ? o.timeText : timeOf(o.at)));
    b.append(top, make('span', 'lex-ncard-title', o.title || ''));
    if (o.sub) b.appendChild(make('span', 'lex-ncard-sub', o.sub));
    if (o.foot) b.appendChild(make('span', 'lex-ncard-foot', o.foot));
    if (o.onOpen) b.addEventListener('click', o.onOpen);
    return b;
  }
  // Read: no dot, the title in the plain weight.
  function newsCardRead(card) {
    if (!card) return;
    card.classList.remove('is-unread');
    const dot = card.querySelector('.lex-ncard-dot');
    if (dot) dot.remove();
  }

  // The date and the time of a news in its head: «November 12, 18:31», «Today, 18:31».
  const newsWhen = (at) => (toDate(at) ? `${dayOf(at)}, ${timeOf(at)}` : '');

  // The source of a news in the head of its screen: the mark of the kind 16 in the soft colour and the
  // name 16/650, under it the date and the time 13 in grey. The window puts it in the bar of its
  // screen (the page, the iPhone) or over the title where its bar is full (the extension).
  //   o = { kind, source, at | timeText }
  function newsSource(o) {
    const root = make('div', 'lex-nsrc');
    const main = make('div', 'lex-nsrc-main');
    main.append(newsKind(o.kind, 16), make('span', 'lex-nsrc-name', o.source || ''));
    root.appendChild(main);
    const when = o.timeText != null ? o.timeText : newsWhen(o.at);
    if (when) root.appendChild(make('div', 'lex-nsrc-time', when));
    return root;
  }

  // A line with words in the middle: lines on both sides, the words 12 in grey. Under the text of a
  // news it says where the talk with the model starts: «Обсуждение с Lex».
  function talkLine(text) {
    const n = make('div', 'lex-talk-line');
    n.setAttribute('role', 'separator');
    n.appendChild(make('span', 'lex-talk-line-text', text));
    return n;
  }

  // ── News in its new look (15.12.2026, ios/Lex/STANDARD.md В7.31–В7.32) ──────────────────────
  // Gennady's choice on the canvas «Разделы Lex по стандарту», page «News: новый вид — варианты 15.12»: the feed A2
  // «Воздух без линий» and the article A, one look for every source. The same parts as the iPhone's Parts/News.swift
  // (LexNewsRow, NewsArticleParts, NewsArticleTop, NewsGallery, NewsArticleText, NewsTranslating, NewsSourcePill), with
  // the same numbers.
  //
  // The words of a time in Russian: «Сегодня», «Вчера», «12 ноября» (the year when it is not this one); a row of a site
  // says «2 часа назад» within a day (newsAgo), the head of an article «Сегодня, 18:33» (newsWhenRu).
  const RU_MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября',
    'ноября', 'декабря'];
  function newsDayRu(at, now) {
    const d = toDate(at);
    if (!d) return '';
    const n = now ? toDate(now) : new Date();
    const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const days = Math.round((start(n) - start(d)) / 86400000);
    if (days === 0) return 'Сегодня';
    if (days === 1) return 'Вчера';
    const base = `${d.getDate()} ${RU_MONTHS[d.getMonth()]}`;
    return d.getFullYear() === n.getFullYear() ? base : `${base} ${d.getFullYear()}`;
  }
  const newsWhenRu = (at) => (toDate(at) ? `${newsDayRu(at)}, ${timeOf(at)}` : '');
  function newsAgo(at, now) {
    const d = toDate(at);
    if (!d) return '';
    const n = now ? toDate(now) : new Date();
    const s = (n.getTime() - d.getTime()) / 1000;
    if (s < 60) return 'только что';
    if (s < 86400 && typeof Intl !== 'undefined' && Intl.RelativeTimeFormat) {
      const f = new Intl.RelativeTimeFormat('ru', { numeric: 'always' });
      return s < 3600 ? f.format(-Math.floor(s / 60), 'minute') : f.format(-Math.floor(s / 3600), 'hour');
    }
    return newsDayRu(d, n);
  }

  // A row of the feed (В7.31, the board A2): one news, no bubble, no line between rows, no time, sender, dot or red; the
  // whole row one button. Three looks by the kind of source:
  //   letter   (a letter of a newsletter) — the title 17/22 --fg, 6 under it the line 15/20 --fg-muted, two lines; 18 16
  //   headline (3DNews, N+1) — the title 20/26 alone; 16
  //   picture  (Point.md) — the picture at the left, 40 % of the row, 160:104, radius 10; 14 to the right the title 16/21
  //            (four lines), 6 under it the time 12/16 --fg-faint («2 часа назад»); 12 16
  // A news read: the title --fg-muted, the line --fg-faint.
  //   o = { kind | look, title, sub, picture, time, read, badge (a card of Novostnik: newsBadge over the title), onOpen }; newsRowRead(row) — read now
  const newsRowLook = (kind) => (kind === '3dnews' || kind === 'nplus1' ? 'headline' : kind === 'point' ? 'picture' : 'letter');
  function newsRow(o) {
    const look = o.look || newsRowLook(o.kind);
    const b = pressFace('div', `lex-nrow is-${look}${o.read ? ' is-read' : ''}`);
    if (look === 'picture') {
      const pic = make('span', 'lex-nrow-pic');
      if (o.picture) pic.appendChild(newsImage(o.picture));
      const words = make('span', 'lex-nrow-words');
      words.appendChild(make('span', 'lex-nrow-title', o.title || ''));
      if (o.time) words.appendChild(make('span', 'lex-nrow-time', o.time));
      b.append(pic, words);
    } else {
      const badge = look === 'letter' ? newsBadge(o.badge) : null;
      if (badge) b.appendChild(badge);
      b.appendChild(make('span', 'lex-nrow-title', o.title || ''));
      if (look === 'letter' && o.sub) b.appendChild(make('span', 'lex-nrow-sub', o.sub));
    }
    if (o.onOpen) b.addEventListener('click', o.onOpen);
    return b;
  }
  function newsRowRead(row) { if (row) row.classList.add('is-read'); }

  // A picture of a news from another site: lazy, no address of the page goes with it, gone when it does not load (the
  // place keeps its ground).
  function newsImage(src) {
    const img = make('img', 'lex-nimg');
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => img.remove(), { once: true });
    img.src = src;
    return img;
  }

  // What the text of an article holds besides its words: the pictures of a site stand in paragraphs of their own,
  // `![caption](url)` (news_sites.sql) — they go together into the gallery over the text, not in it. → { pictures:
  // [{ url, caption }], text } — the text without them, two empty lines where a picture stood become one.
  const PICTURE_LINE = /^\s*!\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)\)\s*$/;
  function newsArticleParts(text, lead) {
    const pictures = [];
    const kept = [];
    for (const line of String(text || '').split('\n')) {
      const m = PICTURE_LINE.exec(line);
      if (m) { if (!pictures.some((p) => p.url === m[2])) pictures.push({ url: m[2], caption: m[1] }); } else kept.push(line);
    }
    let out = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    // A site's text often starts with its lead word for word: the lead stands over the pictures as a level of its own (the
    // board A), so that first paragraph is not said twice. The same as `NewsArticleParts.split` of the iPhone.
    // A lead the first paragraph holds inside it (a letter's «Главное: …», a lead cut short with «…») is not drawn over the
    // pictures: `leadSaid` — the text says it already.
    const plain = (x) => String(x || '').replace(/\[([^\]\n]*)\]\([^)\s]*\)/g, '$1').replace(/[*_]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
    let leadSaid = false;
    const l = plain(lead).replace(/(…|\.\.\.)$/, '').trim();
    if (l) {
      const cut = out.indexOf('\n\n');
      const first = plain(cut < 0 ? out : out.slice(0, cut));
      if (first === l) out = cut < 0 ? '' : out.slice(cut + 2).trim();
      else if (first.includes(l) || (first && l.startsWith(first))) leadSaid = true;   // 3DNews: the lead is the start of its text
    }
    return { pictures, text: out, leadSaid };
  }

  // The top of an article (the board A): the title 28/600 on a line of 34; 12 under it the author, the reading time and the
  // time 15/20 --fg-muted in one line; 16 under it the lead — the subheading of the news, a level of its own — 20/28
  // --fg-soft; 24 under it every picture of the source in the gallery (newsGallery). o = { title, by, lead, pictures };
  // node — the node to draw into again (the switch EN/RU, the translation that came), none — a new one.
  function newsArticleTop(o, node) {
    const n = node || make('div', 'lex-narticle-top');
    const badge = newsBadge(o.badge);
    const kids = badge ? [badge, make('h2', 'lex-narticle-title', o.title || '')] : [make('h2', 'lex-narticle-title', o.title || '')];
    if (o.by) kids.push(make('div', 'lex-narticle-by', o.by));
    if (o.lead) kids.push(make('div', 'lex-narticle-lead', o.lead));
    if (o.pictures && o.pictures.length) kids.push(newsGallery(o.pictures));
    n.replaceChildren(...kids);
    return n;
  }

  // The pictures of an article across its block (the boards A, 3DNews, Point.md): one at a time, 440:248, swiped sideways
  // (a press on the right or left half of the picture with a mouse); with more than one — «1 / N» 13/600 in a plate 24
  // rgba(0,0,0,.55) at the bottom right, 12 from the edges, and the dots 6 (--fg-dim, the shown one --fg-soft) 10 under
  // it; the caption of the picture shown 14/20 --fg-muted 8 under it. pictures — [{ url, caption }].
  function newsGallery(pictures) {
    const root = make('div', 'lex-ngal');
    const frame = make('div', 'lex-ngal-frame');
    const track = make('div', 'lex-ngal-track');
    for (const p of pictures) {
      const cell = make('div', 'lex-ngal-cell');
      cell.appendChild(newsImage(p.url));
      track.appendChild(cell);
    }
    frame.appendChild(track);
    root.appendChild(frame);
    const many = pictures.length > 1;
    const count = many ? make('span', 'lex-ngal-count') : null;
    const dots = many ? make('div', 'lex-ngal-dots') : null;
    if (many) {
      frame.appendChild(count);
      for (let i = 0; i < pictures.length; i += 1) dots.appendChild(make('i', ''));
      dots.setAttribute('aria-hidden', 'true');
      root.appendChild(dots);
    }
    const cap = make('div', 'lex-ngal-cap');
    root.appendChild(cap);
    let shown = -1;
    const show = (i) => {
      if (i === shown) return;
      shown = i;
      if (many) {
        count.textContent = `${i + 1} / ${pictures.length}`;
        [...dots.children].forEach((d, k) => d.classList.toggle('is-on', k === i));
      }
      cap.textContent = pictures[i].caption || '';
      cap.hidden = !pictures[i].caption;
    };
    show(0);
    if (many) {
      track.addEventListener('scroll', () => {
        const w = track.clientWidth || 1;
        show(Math.max(0, Math.min(pictures.length - 1, Math.round(track.scrollLeft / w))));
      }, { passive: true });
      frame.addEventListener('click', (e) => {
        const r = frame.getBoundingClientRect();
        const next = e.clientX > r.left + r.width / 2 ? shown + 1 : shown - 1;
        if (next < 0 || next >= pictures.length) return;
        track.scrollTo({ left: next * track.clientWidth, behavior: 'smooth' });
      });
    }
    return root;
  }

  // The text of an article — its own look, not the body of an answer of a model (Gennady 15.12.2026: more air, less
  // bold): 17/26 --fg, paragraphs 20 apart; a paragraph that is one bold run (a subheading of the letter) 17/600 with 28
  // over it and 10 under it; lists with dots; links a word in --fg-soft, underlined. The one parser of lex-markdown.js
  // with the marks of a letter (only bold, links and points, newsText). node — the node (its children are replaced).
  function newsArticleText(node, text) {
    const n = node || make('div', '');
    const md = global.LexMarkdown;
    if (!md || typeof md.into !== 'function') n.textContent = String(text || '');
    else md.into(n, newsText(String(text == null ? '' : text)), { people: false });
    n.classList.add('lex-narticle-text');
    for (const p of n.querySelectorAll(':scope > p')) {
      const kids = [...p.childNodes].filter((c) => c.nodeType !== 3 || c.nodeValue.trim());
      p.classList.toggle('is-head', kids.length === 1 && kids[0].nodeName === 'STRONG');
    }
    return n;
  }

  // The translation of a letter is still on its way (the board «Перевод ещё идёт»): the sign «Lex thinks» (В7.137) and
  // «Перевожу на русский» 15/20 --fg-muted over the letter's own words.
  function newsTranslating() {
    const n = make('div', 'lex-ntranslating');
    n.setAttribute('role', 'status');
    if (global.LexBusy && global.LexBusy.thinkSign) n.appendChild(global.LexBusy.thinkSign());
    n.appendChild(make('span', 'lex-ntranslating-words', 'Перевожу на русский'));
    return n;
  }

  // The icon of a site, from the address of its article: https://<host>/favicon.ico; a letter of a newsletter has none.
  function newsFavicon(kind, urls) {
    // A letter has the envelope, a card of Novostnik the Lex mark: not the icon of the site it tells about.
    if (kind === 'email' || kind === 'agent') return null;
    for (const u of urls || []) {
      try { const h = u ? new URL(u).host : ''; if (h) return `https://${h}/favicon.ico`; } catch (_) { /* not an address */ }
    }
    return null;
  }

  // The source of an article in its head (the board A): the face 32, radius 10, on --bg-raised with the site's icon
  // (a letter of a newsletter — the envelope, the mark of its kind) and the name 16/600. o = { kind, name, icon }.
  function newsSourcePill(o) {
    const n = make('div', 'lex-nsrc-pill');
    const face = make('span', 'lex-nsrc-face');
    const mark = () => face.replaceChildren(newsKind(o.kind, 16));
    if (o.icon) {
      const img = newsImage(o.icon);
      img.addEventListener('error', mark, { once: true });
      face.appendChild(img);
    } else mark();
    n.append(face, make('span', 'lex-nsrc-pill-name', o.name || ''));
    return n;
  }

  // ── The one menu of a message, copy and selection (block 2, 2026-11-18) ─────────────────────
  // Gennady, 2026-11-17: «из чата нельзя скопировать вообще ничего» — every text of every chat is selected and
  // copied as in a messenger, and every message has one menu, the same on the page, in the Mac app and in the
  // extension (the iPhone has its own in ios/Lex/Lex/Parts/, item for item). docs/spec/20-chat.md, «Сообщения».
  //
  //   attachMenu(el, o)   the menu of the message `el` (a bubble, an answer, a record, a card). It opens by the
  //                       right button of a mouse (over a link, a picture or a video — the browser's own menu),
  //                       by a finger held 480 ms (lex-long-press.js), by the key of the menu or Shift+F10, and by
  //                       «⋯» of the row under the message, which a mouse sees when it is over the message. A mouse
  //                       held on the text selects.
  //     o = { text() — the plain text of the whole message; html() — its formatted text (a model's answer:
  //           Copy puts both kinds on the clipboard); body — the node of its text (default el); who(), at() —
  //           the name and the moment for a copy of several («Name, [17.11.2026 10:12]»); host — the list it
  //           stands in (Select); reply(part) — Reply, part: the words selected in it or null; edit() — Edit;
  //           earlier: { open, toggle() } — Show / Hide the earlier text; link() — Copy link; items() — the
  //           kind's own items after these (Process again); and the places the next block fills, in this
  //           order: react, editSent, deleteSent, forward (each a function; none — no item; react() →
  //           { channel, emoji, mine, pick(emoji|'') }: the bar of reactions over the items, В7.38, and 👍 by a double
  //           tap of a finger; editSent and deleteSent may be { note } instead — the item grey with the note, past the
  //           term of the messenger); ask(part) — Ask Lex about this message; askMany([{ who, text, out }]) — «Ask Lex» in
  //           the bar of Select; row — the row of
  //           actions under the message (В7.78, an element or a function that finds it): «⋯» is its last button;
  //           without it the part draws the row itself — Copy and «⋯» under the message; foot — the element the row
  //           stands under when the message is more than `el` (an agent's word with its files); select — the kind
  //           «answer» of the one rule of a long press (14.12.2026, an answer of Lex or an agent, a record of a feed): a
  //           finger held on it selects its words in place and opens no menu }
  //   placeMore(el)       «⋯» of `el` back to the end of its row (after the window painted or changed the row)
  //   copyText(plain, html)   onto the clipboard: both kinds when html is given → Promise<bool>
  //   plainOf(node)       the words of a formatted text without its marks: lists with «• » and «1. »
  //   selectMode(host, first)   choose several messages of a list: a ring on each, the bar «N selected · Copy ·
  //                       [Ask Lex] · Cancel»; Copy — «Name, [date time]» and the text, an empty line between; Ask Lex
  //                       — where the entry of `first` gives askMany
  //   isBusy(host)        a selection, a held mouse, an open menu or Select in the list: the frame that holds them does not
  //                       fall asleep, a new version of the page does not take them away
  //   isPressed(host)     the mouse is held down over the list, or somebody types in a block of it: a drawing waits the
  //                       moment it takes. Nothing else holds a drawing back (29.12.2026)
  //   heldIn(list)        → Set of its messages the hand holds: a selection goes through them, the menu of one is open. The
  //                       list read again leaves these very nodes and draws all the rest (wc-thread.js drawTurns)
  //   menuIn(list)        its message whose menu is open, or null
  //   letGo(host, fn)     fn once, when the hand holds nothing of the list any more → off()
  //   setSelfName(name)   the person's own name in a copy of several
  //   selectionReply(toolbar)   Reply over the words selected with a mouse in one message (the page gives WcUI.toolbar)
  const MENU = new WeakMap();
  // The element → its «⋯» and how to put it back in place (attachMenu, placeMore, openMenu).
  const MORE = new WeakMap();
  // What is not the words of a message: the line of the channel and the time, Copy, reactions, the head of a
  // record, the quote of another message, «Forwarded from», «⋯» and the rings of Select, the row under an answer.
  const SKIP = '.lex-md-slot, .lex-stamp, .lex-bubble-copy, .lex-reactions, .lex-bubble-foot, .lex-msg-head, .lex-msg-more, '
    + '.lex-quote, .lex-forwarded, .lex-bubble-label, .lex-answer-row, .lex-msg-foot, .wc-turn-foot, .lex-intake-head, .lex-intake-time, '
    + '.lex-intake-act, .lex-profi-lex-head, .lex-talk-line, button, [data-lex-skip]';
  const SELECT_D = ['M9 12l2 2 4-4', 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z'];
  const LINK_D = ['M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5', 'M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5'];
  const EDIT_D = ['M12 20h9', 'M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z'];
  const TEXT_D = ['M4 7V5h16v2', 'M12 5v14', 'M9 19h6'];
  // Retry: two arrows round a circle, as under an answer (lex-answer-row.js).
  Object.assign(MESSAGE_ICONS, { select: SELECT_D, link: LINK_D, edit: EDIT_D, text: TEXT_D, tick: TICK_D });
  let selfName = '';
  const setSelfName = (name) => { selfName = String(name || '').trim(); };
  const coarse = () => !!(global.matchMedia && global.matchMedia('(pointer: coarse)').matches);

  // The words of a node as they read, without what is not the message: a copy stands off the screen for its
  // line breaks (innerText needs a layout), list items get their marks back, the copy goes.
  function wordsOfFragment(frag) {
    const box = make('div', 'lex-copy-box');
    box.setAttribute('aria-hidden', 'true');
    box.appendChild(frag);
    for (const n of box.querySelectorAll(SKIP)) n.remove();
    for (const list of box.querySelectorAll('ol, ul')) {
      let i = Number(list.getAttribute('start')) || 1;
      for (const li of list.children) {
        if (li.tagName !== 'LI') continue;
        li.prepend(document.createTextNode(list.tagName === 'OL' ? `${i++}. ` : '• '));
      }
    }
    document.body.appendChild(box);
    const words = String(box.innerText || box.textContent || '').replace(/ /g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    box.remove();
    return words;
  }
  function plainOf(node) {
    if (!node) return '';
    const r = document.createRange();
    r.selectNodeContents(node);
    return wordsOfFragment(r.cloneContents());
  }
  // The formatted text of a node, without what is not the message: for the kind text/html of the clipboard.
  function htmlOf(node) {
    if (!node) return '';
    const box = make('div');
    const r = document.createRange();
    r.selectNodeContents(node);
    box.appendChild(r.cloneContents());
    for (const n of box.querySelectorAll(SKIP)) n.remove();
    // The spans of the words for the teacher are a tool of the screen, not the text.
    for (const n of box.querySelectorAll('.vocab-word, lex-w, lex-ln')) n.replaceWith(...n.childNodes);
    for (const n of box.querySelectorAll('[class]')) n.removeAttribute('class');
    // A block of text goes out as text, not as a field of ours (В7.81).
    for (const n of box.querySelectorAll('[data-lex-field]')) for (const k of n.getAttributeNames()) n.removeAttribute(k);
    for (const n of box.querySelectorAll('[data-lex-msg-id], [data-lex-src], [data-lex-kind]')) {
      n.removeAttribute('data-lex-msg-id'); n.removeAttribute('data-lex-src'); n.removeAttribute('data-lex-kind');
    }
    return box.innerHTML;
  }
  // The part of the range that falls in the message el, as words.
  function partIn(range, el) {
    const body = (MENU.get(el) && MENU.get(el).body) || el;
    const r = document.createRange();
    r.selectNodeContents(body);
    if (!range.intersectsNode(body)) return '';
    if (range.compareBoundaryPoints(Range.START_TO_START, r) > 0) r.setStart(range.startContainer, range.startOffset);
    if (range.compareBoundaryPoints(Range.END_TO_END, r) < 0) r.setEnd(range.endContainer, range.endOffset);
    return wordsOfFragment(r.cloneContents());
  }
  // The words selected in the message, or ''.
  function selectedIn(el) {
    const sel = global.getSelection && global.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return '';
    return partIn(sel.getRangeAt(0), el);
  }

  // About where the selected words start in the words of the message, in UTF-16 units (the words before the selection, as
  // they read): of the same words met several times in it the answer means the selected ones. null — nothing selected.
  function selectedAt(el) {
    const sel = global.getSelection && global.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    const body = (MENU.get(el) && MENU.get(el).body) || el;
    const r = document.createRange();
    r.selectNodeContents(body);
    if (range.compareBoundaryPoints(Range.START_TO_START, r) <= 0) return 0;
    if (!range.intersectsNode(body)) return null;
    r.setEnd(range.startContainer, range.startOffset);
    return wordsOfFragment(r.cloneContents()).length;
  }

  // Reply over the words selected with a mouse in one message (Gennady, 01.12.2026): the same Reply as in its menu, with
  // the same piece, one press away. The look is the bar over a selection (В7.91), given by the window: toolbar(rect, items)
  // → { el, close() } (WcUI.toolbar); without it there is no button (the extension). It comes when the mouse is let go over
  // a selection inside ONE message that has Reply — not over several, not in Select, not while a menu is open — and goes
  // with the selection, a scroll, a resize, Escape, a press elsewhere. A press on it keeps the selection.
  function selectionReply(toolbar) {
    if (typeof toolbar !== 'function' || !global.document) return;
    let bar = null;
    let mine = null;
    let words = '';
    let line = 0;             // the line the mouse was let go at
    let hand = -1e9;          // when his own hand could scroll last
    const close = () => {
      const b = bar;
      const own = mine;
      bar = null;
      mine = null;
      // The host of the bar is one for the window: another's bar drawn in it meanwhile stays.
      if (b && own && own.isConnected) b.close();
    };
    // The message the selection lies in and its piece; null — none, several, or one without Reply.
    const target = () => {
      const sel = global.getSelection && global.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount || !String(sel).trim()) return null;
      const range = sel.getRangeAt(0);
      const hit = [];
      for (const el of document.querySelectorAll('[data-lex-menu]')) {
        if (!MENU.has(el) || !range.intersectsNode(el)) continue;
        if (partIn(range, el)) hit.push(el);
        if (hit.length > 1) return null;
      }
      const el = hit[0];
      const o = el && MENU.get(el);
      if (!o || !o.reply || el.closest('.lex-selecting') || document.querySelector('[data-lex-menu].is-menu')) return null;
      return { el, o, range, part: partIn(range, el), at: selectedAt(el) };
    };
    // Over the selection; one that begins above what is seen — over the line the mouse was let go at.
    const rectOf = (range, y) => {
      const all = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
      if (!all.length) return null;
      const whole = range.getBoundingClientRect();
      if (whole.top >= 48) return { left: all[0].left, top: whole.top, bottom: whole.bottom };
      const line = all.reduce((a, b) => (Math.abs((b.top + b.bottom) / 2 - y) < Math.abs((a.top + a.bottom) / 2 - y) ? b : a));
      return { left: line.left, top: line.top, bottom: line.bottom };
    };
    const show = (y) => {
      line = y;
      const t = target();
      const rect = t && rectOf(t.range, y);
      if (!rect) { close(); return; }
      words = String(global.getSelection());
      bar = toolbar(rect, [{ svg: messageIcon('reply', 16), label: 'Reply', title: 'Reply', onSelect: () => {
        close();
        if (t.el.isConnected && t.o.reply) t.o.reply(t.part, t.at);
      } }]);
      mine = bar.el.firstElementChild;
    };
    document.addEventListener('pointerdown', (e) => { if (bar && !bar.el.contains(e.target)) close(); }, true);
    document.addEventListener('pointerup', (e) => {
      if (e.button !== 0 || (e.pointerType && e.pointerType !== 'mouse') || coarse() || (bar && bar.el.contains(e.target))) return;
      // After the browser settled the selection (a click on a selection takes it away only now).
      setTimeout(() => show(e.clientY), 0);
    }, true);
    document.addEventListener('selectionchange', () => { if (bar && String(global.getSelection()) !== words) close(); });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !bar) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    }, true);
    // A scroll of his own takes the button away; one the feed makes itself — a message came, the end goes up (29.12.2026: a
    // selection holds no message back any more) — takes the button along with the words.
    for (const t of ['wheel', 'touchmove', 'pointerdown', 'keydown']) document.addEventListener(t, () => { hand = Date.now(); }, { capture: true, passive: true });
    global.addEventListener('scroll', () => { if (bar && Date.now() - hand > 400) show(line); else close(); }, true);
    global.addEventListener('resize', close);
    global.addEventListener('blur', close);
  }

  // Onto the clipboard. Both kinds (the formatted text pastes as it looks, the plain one without the marks of
  // Markdown) in one item; a browser without ClipboardItem, or a refusal — the command copy with its own
  // handler, which needs no permission inside a press.
  function copyByCommand(plain, html) {
    let ok = false;
    const on = (e) => {
      e.clipboardData.setData('text/plain', plain);
      if (html) e.clipboardData.setData('text/html', html);
      e.preventDefault();
      ok = true;
    };
    document.addEventListener('copy', on, true);
    try { document.execCommand('copy'); } catch (_) { ok = false; }
    document.removeEventListener('copy', on, true);
    return ok;
  }
  // WebKit (Safari, the app for the Mac) writes formatted text with the computed styles of a page of its own, in
  // the theme of the system: in the dark that is white letters, white on white in a light document it is pasted
  // into. A box of the light scheme with black letters keeps it readable there; Chrome writes the words as they
  // are, so they are left alone.
  const UA = (global.navigator && global.navigator.userAgent) || '';
  const WEBKIT_STYLES = /AppleWebKit/.test(UA) && !/(Chrome|Chromium|CriOS|Edg)\//.test(UA);
  async function copyText(plain, html) {
    const words = String(plain == null ? '' : plain);
    if (html && WEBKIT_STYLES) html = `<div style="color-scheme: light; color: #000">${html}</div>`;
    try {
      const C = global.navigator && global.navigator.clipboard;
      if (html && C && C.write && global.ClipboardItem) {
        await C.write([new global.ClipboardItem({
          'text/plain': new Blob([words], { type: 'text/plain' }),
          'text/html': new Blob([html], { type: 'text/html' }),
        })]);
        return true;
      }
      if (!html && C && C.writeText) { await C.writeText(words); return true; }
    } catch (_) { /* the command below */ }
    return copyByCommand(words, html || '');
  }

  // «Name, [17.11.2026 10:12]» over a message in a copy of several, as Telegram puts it.
  function copyHead(o) {
    const who = String((o.who && o.who()) || '').trim() || selfName || 'Me';
    const d = toDate(o.at && o.at());
    return d ? `${who}, [${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${timeOf(d)}]` : who;
  }
  const wholeText = (o, el) => String((o.text ? o.text() : plainOf(o.body || el)) || '').trim();
  // The words of a copy of several: the head over each message — and only when there are several of them. One
  // message copies as its words, as in Telegram (19.11.2026: «Me, [19.11.2026 14:15]» went to a client in a text
  // pasted from one selected message). parts: [{ o, w }] — the menu entry of the message and its words.
  function copyOfSeveral(parts) {
    const list = parts.filter((p) => p && p.w);
    if (list.length === 1) return list[0].w;
    return list.map((p) => `${copyHead(p.o)}\n${p.w}`).join('\n\n');
  }

  // The items of the menu, in the one order of every chat (docs/spec/20-chat.md, «Меню сообщения»; the canvas «Действия с
  // сообщением», 29.11.2026): the bar of reactions, Reply, Copy, Ask Lex, Edit, the earlier text, Forward, Copy
  // link, the kind's own items, Select, Select text, Delete. Each item is there only where its place is filled.
  // part — the words selected in the message; at — about where they start in it (selectedAt): Reply takes both.
  function menuItems(el, o, part, at) {
    const items = [];
    // The bar of reactions (В7.38) stands first, over the items; the channel of the message sets its emoji.
    const react = o.react ? o.react() : null;
    const bar = react ? reactBar(react) : null;
    if (bar) items.push({ bar });
    if (o.reply) items.push({ label: 'Reply', icon: messageIcon('reply', 16), run: () => o.reply(part || null, at) });
    items.push({
      label: 'Copy', icon: messageIcon('copy', 16), confirm: 'Copied',
      run: () => (part ? copyText(part) : copyText(wholeText(o, el), o.html ? o.html() : '')),
    });
    // Ask Lex (29.11.2026): a question to the model about this message, seen by Gennady alone — the line «Ask Lex about
    // this message» over the field; the sparkle in --attention.
    if (o.ask) items.push({ label: 'Ask Lex', icon: sparkle(16), accent: true, run: () => o.ask(part || null) });
    if (o.edit) items.push({ label: 'Edit', icon: messageIcon('edit', 16), run: () => o.edit() });
    // Edit of a message that went to a person: a function — it may be edited now; { note } — the window of its messenger
    // is over: the item stands grey, not pressed, with the term of the window on the right («WhatsApp: 15 min»).
    const editSent = o.editSent;
    if (typeof editSent === 'function') items.push({ label: 'Edit', icon: messageIcon('edit', 16), run: () => editSent() });
    else if (editSent && editSent.note) items.push({ label: 'Edit', icon: messageIcon('edit', 16), disabled: true, note: editSent.note });
    const earlier = typeof o.earlier === 'function' ? o.earlier() : o.earlier;
    if (earlier) {
      items.push({ label: earlier.open ? 'Hide the earlier text' : 'Show the earlier text', icon: messageIcon('earlier', 16), run: () => earlier.toggle() });
    }
    if (o.forward) items.push({ label: 'Forward to…', icon: strokes(FORWARD_D, 16), run: () => o.forward() });
    if (o.link) {
      const url = o.link();
      if (url) items.push({ label: 'Copy link', icon: messageIcon('link', 16), confirm: 'Copied', run: () => copyText(url) });
    }
    for (const it of (o.items ? o.items() : []) || []) items.push(it);
    const host = typeof o.host === 'function' ? o.host() : o.host;
    if (host) items.push({ label: 'Select', icon: messageIcon('select', 16), run: () => selectMode(host, el) });
    if (coarse()) items.push({ label: 'Select text', icon: messageIcon('text', 16), run: () => selectTextOf(el) });
    // Delete of a message that went to a person: a function — it may be deleted now; { note } — the term of its messenger
    // is over: grey, with the term on the right («WhatsApp: 48 h»), as Edit.
    const deleteSent = o.deleteSent;
    if (typeof deleteSent === 'function') items.push({ label: 'Delete', icon: strokes(TRASH_D, 16), danger: true, run: () => deleteSent() });
    else if (deleteSent && deleteSent.note) items.push({ label: 'Delete', icon: strokes(TRASH_D, 16), disabled: true, note: deleteSent.note });
    return items;
  }

  // The menu of the message, now. how: { at: {x, y} } — at the pointer; { anchor } — by a button or the message.
  // A finger: the chat dims, the message stays lit, the menu stands over or under it and does not cover its
  // words. A mouse: at the pointer, the message lit — in a narrow window too (the side panel of Chrome).
  function openMenu(el, how) {
    const o = MENU.get(el);
    if (!o || !global.LexSendLater || !el.isConnected) return;
    // how.chosen — what was selected before the press of the right button (attachMenu).
    const part = how && how.chosen ? how.chosen.part : selectedIn(el);
    const items = menuItems(el, o, part, how && how.chosen ? how.chosen.at : part ? selectedAt(el) : null);
    // «⋯» in the row under the message (В7.78): it stays lit, and its row seen, while the menu is open.
    const more = (MORE.get(el) || {}).more;
    if (more) more.classList.add('is-open');
    if (el.tabIndex < 0 && !el.hasAttribute('tabindex') && how && how.anchor === el) el.setAttribute('tabindex', '-1');
    el.classList.add('is-menu');
    const onClose = () => {
      if (more) more.classList.remove('is-open');
      el.classList.remove('is-menu');
      document.dispatchEvent(new CustomEvent('lexmessagefree'));
      const f = document.activeElement;
      if (how && how.anchor && (!f || f === document.body) && how.anchor.isConnected && how.anchor.focus) how.anchor.focus({ preventScroll: true });
    };
    const lit = o.lit || el;
    // o.layer: the class of a surface that stands over the page (the windows of the extension).
    const layer = o.layer || null;
    if (coarse() || (how && how.finger)) {
      global.LexSendLater.menu({ anchor: lit, lit, around: true, items, onClose, layer });
    } else if (how && how.at) {
      global.LexSendLater.menu({ plain: true, lit, at: how.at, items, onClose, layer });
    } else {
      global.LexSendLater.menu({ plain: true, lit, anchor: (how && how.anchor) || el, align: 'right', below: true, items, onClose, layer });
    }
  }

  // Select text (a finger): the words of the message become selectable and all of them are selected; the
  // handles of the system narrow it to a word. A finger elsewhere ends it.
  function selectTextOf(el) {
    const o = MENU.get(el) || {};
    const body = o.body || el;
    el.classList.add('is-text-select');
    const sel = global.getSelection && global.getSelection();
    if (sel) { sel.removeAllRanges(); const r = document.createRange(); r.selectNodeContents(body); sel.addRange(r); }
    const end = () => {
      const s = global.getSelection && global.getSelection();
      if (s && !s.isCollapsed && s.rangeCount && s.getRangeAt(0).intersectsNode(body)) return;
      el.classList.remove('is-text-select');
      document.removeEventListener('selectionchange', end);
    };
    setTimeout(() => document.addEventListener('selectionchange', end), 300);
  }

  function attachMenu(el, o) {
    if (!el || !o) return null;
    MENU.set(el, o);
    el.setAttribute('data-lex-menu', '');
    if (o.side) el.setAttribute('data-lex-side', o.side);
    let finger = false;
    // «⋯» — the last button of the row of actions under the message (В7.78); a finger has the hold instead.
    const more = make('button', 'lex-msg-more lex-answer-row-btn is-in-row');
    more.type = 'button';
    more.title = 'More';
    more.setAttribute('aria-label', 'Message actions');
    more.setAttribute('aria-haspopup', 'menu');
    more.setAttribute('data-lex-skip', '');
    const dots = svg('0 0 24 24', 18);
    for (const cx of DOTS) dots.appendChild(shape('circle', { cx, cy: 12, r: 1.8, fill: 'currentColor' }));
    more.appendChild(dots);
    more.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openMenu(el, { anchor: more }); });
    more.addEventListener('pointerdown', (e) => e.stopPropagation());
    // Where the row is. o.row — the window's own row (the talk with Lex): an element or a function that finds it (null —
    // no row yet: no «⋯» until it comes; the menu still opens by the right button, a hold and the key). Without o.row
    // the row is this part's own, so no message of any chat stands without one (01.12.2026, Gennady: «Такое везде должно
    // быть… а остальное удали»): Copy and «⋯» under the message, in a place kept for them (.lex-msg-foot).
    let foot = null;
    const footHost = o.foot || el;
    const ownRow = () => {
      if (!foot) {
        foot = make('div', 'lex-msg-foot');
        foot.setAttribute('data-lex-skip', '');
        const A = global.LexAnswerRow;
        const r = A && A.create ? A.create({ copyLabel: 'Copy',
          copy: () => copyText(wholeText(o, el), o.html ? o.html() : '') }) : make('div', 'lex-answer-row');
        foot.appendChild(r);
        // A press in the row is never a press on the message (a card that opens, a bubble that is carried).
        for (const type of ['click', 'pointerdown']) foot.addEventListener(type, (e) => e.stopPropagation());
        footHost.setAttribute('data-lex-foot', '');
      }
      if (foot.parentNode !== footHost || footHost.lastElementChild !== foot) footHost.appendChild(foot);
      return foot.firstElementChild;
    };
    const home = () => {
      if (!o.row) return ownRow();
      const r = typeof o.row === 'function' ? o.row() : o.row;
      return r && r.isConnected !== false ? r : null;
    };
    // A message drawn again in place (a frame of an answer, the slicing into words) loses its row: it comes back when
    // the mouse or the focus comes. «⋯» stays the last button.
    const keepMore = () => {
      const h = home();
      if (!h) { if (more.parentNode) more.remove(); return; }
      // The price of the step (LexAnswerRow.setPrice) is the one thing after «⋯».
      const price = h.querySelector(':scope > .lex-answer-row-price:not(.is-start)');
      if (more.parentNode !== h || more.nextElementSibling !== price) h.insertBefore(more, price);
    };
    keepMore();
    MORE.set(el, { keep: keepMore, more });
    el.addEventListener('pointerenter', keepMore);
    el.addEventListener('focusin', keepMore);
    // What was selected in the message when the right button (or Ctrl and the left one) was pressed: the program for the
    // Mac selects the word under the pointer between the press and `contextmenu`, and that word is nobody's choice — Reply
    // would quote it and Copy would copy it alone (seen in the program, 01.12.2026).
    let pressed = null;
    el.addEventListener('pointerdown', (e) => {
      finger = e.pointerType === 'touch' || e.pointerType === 'pen';
      const sel = global.getSelection && global.getSelection();
      const part = selectedIn(el);
      pressed = e.button === 2 || (e.button === 0 && e.ctrlKey) ? { part, at: part ? selectedAt(el) : null, none: !sel || sel.isCollapsed } : null;
    }, true);
    el.addEventListener('contextmenu', (e) => {
      if (e.defaultPrevented) return;
      const host = el.closest('.lex-selecting');
      if (host) { e.preventDefault(); return; }
      const t = e.target;
      // A link, a picture, a video: the browser's own menu — Copy image, Copy link address, Save as.
      if (t && t.closest && t.closest('a[href], img, video, audio, input, textarea, [contenteditable]:not([contenteditable="false"]), [data-native-menu]')) return;
      e.preventDefault();
      // A long touch of a finger is the hold below, not this.
      if (finger || e.pointerType === 'touch' || e.pointerType === 'pen') return;
      e.stopPropagation();
      // The key of the menu (no pointer under it): by the message itself.
      if (!e.clientX && !e.clientY) openMenu(el, { anchor: more });
      else {
        const chosen = pressed;
        pressed = null;
        if (chosen && chosen.none && global.getSelection) global.getSelection().removeAllRanges();
        openMenu(el, { at: { x: e.clientX, y: e.clientY }, chosen });
      }
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
        e.preventDefault();
        e.stopPropagation();
        openMenu(el, { anchor: more });
      }
    });
    let hold = null;
    // An answer of Lex or of an agent, a record of a feed (`o.select`, the kind «answer» of the one rule of a long press,
    // Gennady 14.12.2026; the iPhone's LexMessageKind): a finger held on its words selects them in place — the browser's own
    // handles and menu — and no menu of ours opens; the right button, «⋯» and the key still open it.
    if (global.LexLongPress && !o.select) {
      hold = global.LexLongPress.attach(el, (e) => {
        if (el.closest('.lex-selecting') || el.classList.contains('is-text-select')) return;
        if (global.navigator && global.navigator.vibrate) { try { global.navigator.vibrate(8); } catch (_) { /* no vibration here */ } }
        openMenu(el, { anchor: el, finger: true, at: { x: e.clientX, y: e.clientY } });
      }, { when: () => finger && !el.classList.contains('is-text-select') });
    }
    // No swipe to Reply (taken off 12.12.2026, Gennady: on the iPhone the swipe to the right goes back; one way on both
    // surfaces): Reply is the menu's.
    // A double tap of a finger — 👍 (29.11.2026): a message that has the bar of reactions (`react`).
    if ('react' in o) doubleTapThumb(el, o, () => finger);
    return { open: (how) => openMenu(el, how || { anchor: more }), more,
      detach: () => { if (hold) hold.detach(); MENU.delete(el); more.remove(); if (foot) { foot.remove(); footHost.removeAttribute('data-lex-foot'); } } };
  }

  // What a touch or a press on it is not a gesture of the message: a link, a picture, a video, a field, a button, a quote.
  const NOT_A_GESTURE = 'a[href], img, video, audio, input, textarea, button, [contenteditable="true"], .lex-quote, [data-lex-skip], [data-native-menu]';
  const gestureFree = (el, e) => {
    const t = e && e.target;
    if (t && t.closest && t.closest(NOT_A_GESTURE)) return false;
    return !el.closest('.lex-selecting') && !el.classList.contains('is-text-select') && !el.classList.contains('is-menu');
  };

  // 👍 by a double tap of a finger: the same as a press on 👍 in the bar of reactions — it goes to the messenger at once;
  // 👍 already mine — it is taken off; another emoji of mine — 👍 in its place (one own reaction). A double click of a
  // mouse stays the selection of a word (the menu «Выделение текста»): a reaction to a real person by a habit of
  // selecting would go unasked.
  function thumbUp(spec) {
    if (!spec || typeof spec.pick !== 'function') return false;
    const set = reactSet(spec.channel, spec.emoji);
    if (!set.grid.includes(canonEmoji('👍'))) return false;   // the channel has no 👍 of its own
    const mine = canonEmoji(spec.mine);
    reactPicked(mine, canonEmoji('👍'));
    spec.pick(mine === canonEmoji('👍') ? '' : set.out(canonEmoji('👍')));
    return true;
  }
  function doubleTapThumb(el, o, fingerNow) {
    const go = (e) => {
      if (!gestureFree(el, e)) return false;
      const spec = o.react ? o.react() : null;
      if (!thumbUp(spec)) return false;
      const sel = global.getSelection && global.getSelection();
      if (sel && sel.removeAllRanges) sel.removeAllRanges();
      return true;
    };
    let last = null;
    el.addEventListener('click', (e) => {
      if (!fingerNow() || e.defaultPrevented) { last = null; return; }
      const now = Date.now();
      if (last && now - last.t < 320 && Math.abs(e.clientX - last.x) < 24 && Math.abs(e.clientY - last.y) < 24) {
        last = null;
        if (go(e)) e.preventDefault();
        return;
      }
      last = { t: now, x: e.clientX, y: e.clientY };
    });
  }

  // «⋯» of a message put in its row again (the window calls it after it painted the row: a row that came after the
  // message, a button that joined the row after «⋯»).
  function placeMore(el) {
    const m = el ? MORE.get(el) : null;
    if (m) m.keep();
  }

  // ── Select: several messages at once ──────────────────────────────────────────────────────
  let selecting = null;
  function selectMode(host, first) {
    if (!host) return;
    if (selecting) selecting.end();
    const chosen = new Set();
    const all = () => [...host.querySelectorAll('[data-lex-menu]')].filter((n) => MENU.has(n) && !n.closest('[hidden]'));
    host.classList.add('lex-selecting');
    const bar = make('div', 'lex-select-bar');
    const layer = first && MENU.get(first) && MENU.get(first).layer;
    if (layer) bar.classList.add(layer);
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Selected messages');
    const count = make('span', 'lex-select-count', '');
    const copy = make('button', 'lex-select-btn is-main');
    copy.type = 'button';
    const copyIcon = make('span', 'lex-select-icon');
    copyIcon.appendChild(messageIcon('copy', 16));
    const copyWords = make('span', '', 'Copy');
    copy.append(copyIcon, copyWords);
    // Ask Lex (29.11.2026): where the first message's entry gives askMany (a chat of a person) — the chosen messages go
    // into the line «Ask Lex about N messages» over the field: askMany([{ who, text, out }]) in the order of the chat.
    const askMany = first && MENU.get(first) && typeof MENU.get(first).askMany === 'function' ? MENU.get(first).askMany : null;
    let ask = null;
    if (askMany) {
      ask = make('button', 'lex-select-btn is-ask');
      ask.type = 'button';
      const askIcon = make('span', 'lex-select-icon');
      askIcon.appendChild(sparkle(16));
      ask.append(askIcon, make('span', '', 'Ask Lex'));
    }
    const cancel = make('button', 'lex-select-btn', 'Cancel');
    cancel.type = 'button';
    bar.append(...[count, copy, ask, cancel].filter(Boolean));
    document.body.appendChild(bar);
    const paint = () => {
      for (const n of all()) n.classList.toggle('is-picked', chosen.has(n));
      count.textContent = `${chosen.size} selected`;
      copy.disabled = !chosen.size;
      if (ask) ask.disabled = !chosen.size;
    };
    const toggle = (n) => { if (chosen.has(n)) chosen.delete(n); else chosen.add(n); paint(); };
    const onClick = (e) => {
      const n = e.target && e.target.closest ? e.target.closest('[data-lex-menu]') : null;
      if (!n || !host.contains(n) || !MENU.has(n)) return;
      e.preventDefault();
      e.stopPropagation();
      toggle(n);
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); end(); } };
    host.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
    let timer = null;
    copy.addEventListener('click', async () => {
      const list = all().filter((n) => chosen.has(n));
      const words = copyOfSeveral(list.map((n) => {
        const o = MENU.get(n);
        return { o, w: wholeText(o, n) };
      }));
      if (!words || !(await copyText(words))) return;
      copyIcon.replaceChildren(messageIcon('tick', 16));
      copyWords.textContent = 'Copied';
      clearTimeout(timer);
      timer = setTimeout(end, 900);
    });
    if (ask) {
      ask.addEventListener('click', () => {
        const list = all().filter((n) => chosen.has(n)).map((n) => {
          const o = MENU.get(n);
          return { who: String((o.who && o.who()) || '').trim(), text: wholeText(o, n), out: o.side === 'out' };
        });
        if (!list.length) return;
        end();
        askMany(list);
      });
    }
    cancel.addEventListener('click', () => end());
    function end() {
      if (selecting !== api) return;
      selecting = null;
      clearTimeout(timer);
      host.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKey, true);
      host.classList.remove('lex-selecting');
      for (const n of host.querySelectorAll('[data-lex-menu].is-picked')) n.classList.remove('is-picked');
      bar.remove();
      document.dispatchEvent(new CustomEvent('lexmessagefree'));
    }
    const api = { end };
    selecting = api;
    if (first && MENU.has(first)) chosen.add(first);
    paint();
  }

  // A selection dragged across several messages copies as a copy of several (and one message without its
  // line of the channel and the time): what is not the words never reaches the clipboard.
  function onCopy(e) {
    if (e.defaultPrevented || !e.clipboardData) return;
    const sel = global.getSelection && global.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    const t = range.commonAncestorContainer;
    const top = t.nodeType === 1 ? t : t.parentElement;
    if (top && top.closest && (top.closest('input, textarea, [contenteditable="true"]'))) return;
    const hit = [...document.querySelectorAll('[data-lex-menu]')]
      .filter((n) => MENU.has(n) && range.intersectsNode(n))
      .filter((n, i, a) => !a.some((m) => m !== n && m.contains(n)));
    if (!hit.length) return;
    // One message — its words alone, whatever else the selection touches (a triple click reaches the start of the
    // next block, a drag ends over a line of the date): the head belongs to a copy of several only.
    if (hit.length === 1) {
      const part = partIn(range, hit[0]);
      const raw = String(sel.toString() || '').replace(/\s+/g, ' ').trim();
      if (!part || part.replace(/\s+/g, ' ').trim() === raw) return;
      e.clipboardData.setData('text/plain', part);
      e.preventDefault();
      return;
    }
    const words = copyOfSeveral(hit.map((n) => ({ o: MENU.get(n), w: partIn(range, n) })));
    if (!words) return;
    e.clipboardData.setData('text/plain', words);
    e.preventDefault();
  }
  document.addEventListener('copy', onCopy);

  // A held mouse in a list: a selection is being made. A press ends with its pointerup, or without one: a native drag of
  // a word, a link or a picture (Chromium from 147 sends pointercancel at the drag start and no pointerup after it — the
  // Mac app's Electron is Chromium 156), the window losing focus during the press, a dragend. A press that ended so held
  // every redraw of the open chat while the mouse rested over the feed (08.12.2026: a voice message kept «Lex is
  // listening» with its text ready): any of these ends it, and so does a move of the mouse with no button down.
  let mouseDown = false;
  const mouseFree = () => {
    if (!mouseDown) return;
    mouseDown = false;
    setTimeout(() => document.dispatchEvent(new CustomEvent('lexmessagefree')), 0);
  };
  document.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse' && e.button === 0) mouseDown = true; }, true);
  for (const t of ['pointerup', 'pointercancel', 'dragstart', 'dragend']) document.addEventListener(t, mouseFree, true);
  document.addEventListener('pointermove', (e) => { if (mouseDown && e.pointerType === 'mouse' && !(e.buttons & 1)) mouseFree(); }, true);
  if (typeof global.addEventListener === 'function') global.addEventListener('blur', mouseFree);
  function isBusy(host) {
    if (!host) return false;
    // Typing in a block of text (lex-markdown.js, the fields).
    if (global.LexMarkdown && global.LexMarkdown.typingIn && global.LexMarkdown.typingIn(host)) return true;
    if (host.classList.contains('lex-selecting') || host.querySelector('.is-menu, .is-text-select')) return true;
    const sel = global.getSelection && global.getSelection();
    if (sel && !sel.isCollapsed && sel.rangeCount && sel.getRangeAt(0).intersectsNode(host)) return true;
    return mouseDown && host.matches(':hover');
  }
  function isPressed(host) {
    if (!host) return false;
    if (global.LexMarkdown && global.LexMarkdown.typingIn && global.LexMarkdown.typingIn(host)) return true;
    return mouseDown && host.matches(':hover');
  }
  function letGo(host, fn) {
    let timer = 0;
    const off = () => { clearTimeout(timer); document.removeEventListener('selectionchange', hear); document.removeEventListener('lexmessagefree', hear); };
    function hear() { clearTimeout(timer); timer = setTimeout(() => { if (isBusy(host)) return; off(); fn(); }, 150); }
    document.addEventListener('selectionchange', hear);
    document.addEventListener('lexmessagefree', hear);
    return off;
  }
  const childOf = (list, n) => { while (n && n.parentNode !== list) n = n.parentNode; return n || null; };
  function menuIn(list) {
    const n = list ? list.querySelector('.is-menu') : null;
    return n ? childOf(list, n) : null;
  }
  function heldIn(list) {
    const out = new Set();
    if (!list) return out;
    for (const n of list.querySelectorAll('.is-menu, .is-text-select')) { const c = childOf(list, n); if (c) out.add(c); }
    const sel = global.getSelection && global.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return out;
    const range = sel.getRangeAt(0);
    if (range.intersectsNode(list)) for (const c of list.children) if (range.intersectsNode(c)) out.add(c);
    return out;
  }

  // ── A card whose data changed in place (29.11.2026, the board of the cards of the base) ──────────────────────────────
  // The card is drawn again where it stands, never as a new message (as a bot edits its message in Telegram, Slack
  // chat.update); for 2.4 s it carries a ring of --attention, so the eye finds what changed. Reduced motion: the ring
  // without its fade.
  function flash(node) {
    if (!node || !node.classList) return;
    node.classList.remove('lex-changed');
    void node.offsetWidth;
    node.classList.add('lex-changed');
    clearTimeout(node.lexChangedTimer);
    node.lexChangedTimer = setTimeout(() => node.classList.remove('lex-changed'), 2400);
  }

  // ── One cell of a message (docs/spec/21-chat-canvas.md, «Одна ячейка сообщения», 26.11.2026) ─────────────────────
  // Every turn of every chat of the page is drawn here: the kind of the turn — its `origin` (none is `text`), one of the
  // table of the kinds of messages (MESSAGE_KINDS of lex-chat-money.js) — names its drawer. A drawer is given by the part
  // that holds what it draws from (a chat of a person, a group, an order, an agent — lex-profi.js; the feeds and the
  // main chat — webchat/wc-thread.js) and gets the turn and the context of the feed: draw(t, ctx) → a node to put at the
  // end of the feed, `null` (the turn has nothing to show, or the feed took it to lay out itself), or `undefined` (not
  // in this chat: the drawer of its look draws it — `look:answer`, `look:system`, `look:own`). A kind the table does not
  // know is a word of the system (`look:system`); with no drawer of that either — a plate with its words. The table is
  // read when a turn is drawn: lex-chat-money.js loads after this file, and the extension has no drawers at all.
  const cellDrawers = new Map();
  const cellKey = (origin) => (origin == null || origin === '' ? 'text' : String(origin));
  const cellKinds = () => (global.LexChatMoney && global.LexChatMoney.MESSAGE_KINDS) || null;
  const CELL_LOOKS = ['look:answer', 'look:system', 'look:own'];
  function registerCell(origins, draw) {
    for (const o of [].concat(origins)) cellDrawers.set(CELL_LOOKS.includes(o) ? o : cellKey(o), draw);
  }
  // The last word: a kind nobody draws is a plate of the system with its words, never lost.
  function cellPlate(t) {
    const root = make('div', 'wc-turn lex-cell-plate');
    root.appendChild(notice({ body: document.createTextNode(String((t && t.text) || '')), at: t && t.authoredAt }));
    if (t && t.uid) root.dataset.uid = String(t.uid);
    if (t && t.origin) root.dataset.origin = String(t.origin);
    if (t && t.authoredAt) root.dataset.at = t.authoredAt;
    return root;
  }
  function drawCell(t, ctx) {
    const key = cellKey(t && t.origin);
    const kinds = cellKinds();
    const known = !kinds || !!kinds[key];
    const c = ctx || {};
    const own = known ? cellDrawers.get(key) : null;
    if (own) {
      const node = own(t, c);
      if (node !== undefined) return node;
    }
    const look = known && global.LexChatMoney ? global.LexChatMoney.kindLook(key) : 'system';
    const byLook = cellDrawers.get(`look:${look}`) || cellDrawers.get('look:system');
    // An unknown kind is a word of the system whoever wrote it: never a bubble of the person, never an answer of a model.
    const node = byLook ? byLook(known ? t : Object.assign({}, t, { role: 'assistant' }), c) : undefined;
    return node === undefined ? cellPlate(t) : node;
  }
  // The origins of the table that nobody draws (a test reads it: every kind has its drawer).
  function missingCells() {
    const kinds = cellKinds();
    return kinds ? Object.keys(kinds).filter((k) => !cellDrawers.has(k)) : [];
  }
  // The origins drawn that the table does not know (the same test: a drawer only for a kind of the table).
  function strayCells() {
    const kinds = cellKinds();
    return kinds ? [...cellDrawers.keys()].filter((k) => !CELL_LOOKS.includes(k) && !kinds[k]) : [];
  }
  const cells = { register: registerCell, draw: drawCell, key: cellKey, has: (o) => cellDrawers.has(cellKey(o)),
    missing: missingCells, stray: strayCells };

  global.LexMessage = { grow, cells, cell: drawCell, body, message, entry, intake, task, taskWords, dayLine, newLine, mark, timeOf, dayOf, call, callLength,
    NEWS_KINDS, NEWS_KIND_ORDER, newsTabOf, newsKindsOf, newsEmptyWords, NEWS_BADGES, newsBadge, newsKind, newsKindName, newsCard, newsCardRead, newsWhen, newsSource, talkLine,
    newsRow, newsRowRead, newsRowLook, newsAgo, newsDayRu, newsWhenRu, newsArticleParts, newsArticleTop, newsGallery, newsArticleText,
    newsTranslating, newsFavicon, newsSourcePill,
    CHANNELS, channel, channelName, stamp, bubble, digest, digestFold, digestLine, photos, album, tiles, viewer, topEdge, fileKind, fileRing, answerFiles, dropZone, files, fileChip, sizeText, durationText, notice, fold, talkMark, setTalkMark, stampOf, eyeOff, sparkle,
    copyCorner, sendHold, editField, editPieces, holdNode, quotePick, piecesOf, joinPieces, plainPieces, piecesWord, pieceRule, avatar, nameTint, memberName, authorName, avatarMark, avatarBrand, button, brief, readMore, FOLD_LINES, mayFold, unsent, taskStop, devTaskOf, devTaskRunning, question, whois, questionPack, packTitle, packRows, replyBar, replyIcon, order, orderWords, countdown,
    quote, quoteName, quoteWords, emojiOnly, reactions, reactBar, reactOrder, forwarded, earlier, sticker, ticks, setTicks, tickStatus, messageSheet, messageIcon,
    flash, attachMenu, placeMore, openMenu, copyText, plainOf, htmlOf, selectMode, isBusy, isPressed, heldIn, menuIn, letGo, setSelfName, selectedIn, selectionReply, morph };
  // The words of a day (Today, Yesterday, a weekday, «November 20») — on a line of its own, apart from the list above.
  global['LexMessage'].dayName = dayName;
})(typeof window !== 'undefined' ? window : globalThis);
